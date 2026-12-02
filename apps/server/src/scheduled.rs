//! Mensagens agendadas (a pessoa escreve agora e ela sai sozinha na hora marcada) e lembretes
//! ("me lembre dessa mensagem amanhã às 9h"). Um laço em `App::run_scheduled` confere a cada
//! poucos segundos o que já venceu.
use crate::App;
use crate::errors::*;
use crate::ids::now_iso;
use crate::perms::{self, has};
use crate::routes::Me;
use crate::store::Q;
use crate::store::scheduled::{MAX_REMINDERS, MAX_SCHEDULED, ReminderRow, ScheduledRow};
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde_json::{Value, json};
use std::sync::Arc;

type S = State<Arc<App>>;
type Res = ApiResult<Response>;

fn ok<T: serde::Serialize>(v: T) -> Res {
    Ok(Json(v).into_response())
}

fn gone(what: &str) -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "not_found", what)
}

pub fn router() -> Router<Arc<App>> {
    Router::new()
        .route("/users/@me/scheduled", get(list_scheduled))
        .route("/channels/{id}/scheduled", post(create_scheduled))
        .route("/scheduled/{id}", patch(edit_scheduled).delete(cancel_scheduled))
        .route("/scheduled/{id}/send", post(send_now))
        .route("/users/@me/reminders", get(list_reminders))
        .route("/users/@me/reminders/seen", post(seen_reminders))
        .route("/messages/{id}/reminders", post(create_reminder))
        .route("/reminders/{id}", patch(snooze_reminder).delete(delete_reminder))
}

#[derive(serde::Deserialize)]
struct ScheduleBody {
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    at: Option<String>,
}

#[derive(serde::Deserialize)]
struct AtBody {
    at: String,
}

#[derive(serde::Deserialize)]
struct IdsBody {
    #[serde(default)]
    ids: Vec<String>,
}

fn parse<T: serde::de::DeserializeOwned>(b: &Bytes) -> ApiResult<T> {
    serde_json::from_slice(b).map_err(|_| bad_request("Corpo inválido"))
}

/// Hora no futuro (até um ano), já no formato que o banco guarda.
fn future_time(raw: &str) -> ApiResult<String> {
    let t = chrono::DateTime::parse_from_rfc3339(raw.trim())
        .map_err(|_| bad_request("Escolha um dia e uma hora válidos"))?
        .with_timezone(&chrono::Utc);
    let now = chrono::Utc::now();
    if t < now - chrono::Duration::seconds(30) {
        return Err(bad_request("Escolha uma hora que ainda não passou"));
    }
    if t > now + chrono::Duration::days(366) {
        return Err(bad_request("Dá para agendar até um ano para a frente"));
    }
    Ok(t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

fn check_content(raw: &str) -> ApiResult<String> {
    let content = raw.trim().to_string();
    if content.is_empty() {
        return Err(bad_request("Escreva a mensagem antes de agendar"));
    }
    if content.chars().count() > 4000 {
        return Err(bad_request("A mensagem passou de 4000 caracteres"));
    }
    Ok(content)
}

/// A pessoa pode mandar mensagem nesse canal agora? `Err` traz o motivo, para mostrar a ela.
fn can_post(q: &Q, user_id: &str, channel_id: &str) -> Result<crate::model::Channel, String> {
    let channel = q
        .channel(channel_id)
        .filter(|_| q.can_access(user_id, channel_id))
        .ok_or("Você não tem mais acesso a esse canal")?;
    if channel.kind == "voice" {
        return Err("Canais de voz não aceitam mensagens de texto".into());
    }
    if channel.kind == "dm"
        && q.recipient_ids(&channel.id)
            .iter()
            .any(|u| u != user_id && q.is_blocked(user_id, u))
    {
        return Err("Não é possível mandar mensagem para essa pessoa".into());
    }
    if !has(q.channel_permissions(user_id, &channel.id), perms::SEND_MESSAGES) {
        return Err("Você não tem permissão para enviar mensagens nesse canal".into());
    }
    Ok(channel)
}

/// Manda a agendada como uma mensagem normal da pessoa.
fn deliver(app: &App, q: &Q, row: &ScheduledRow) -> Result<crate::model::Message, String> {
    let channel = can_post(q, &row.user_id, &row.channel_id)?;
    let message = q.create_message_flagged(&channel.id, &row.user_id, &row.content, &[], &[], &[], &[]);
    q.ack(&row.user_id, &channel.id, &message.id);
    app.to_channel(q, &channel.id, "message:create", &message);
    if channel.kind == "thread" {
        crate::routes::refresh_thread_starter(app, q, &channel);
    }
    Ok(message)
}

fn mine(q: &Q, me: &str, id: &str) -> ApiResult<ScheduledRow> {
    q.scheduled(id)
        .filter(|r| r.user_id == me)
        .ok_or_else(|| gone("Essa mensagem agendada não existe mais"))
}

async fn list_scheduled(State(app): S, Me(me): Me) -> Res {
    let q = app.store.q();
    ok(q.scheduled_of(&me))
}

async fn create_scheduled(State(app): S, Me(me): Me, Path(id): Path<String>, b: Bytes) -> Res {
    let input: ScheduleBody = parse(&b)?;
    let content = check_content(input.content.as_deref().unwrap_or(""))?;
    let at = future_time(input.at.as_deref().unwrap_or(""))?;
    let q = app.store.q();
    let channel = can_post(&q, &me, &id).map_err(|e| forbidden(&e))?;
    if q.scheduled_count(&me) >= MAX_SCHEDULED {
        return Err(validation(format!(
            "Você já tem {MAX_SCHEDULED} mensagens agendadas. Envie ou cancele alguma antes."
        )));
    }
    let row = q.add_scheduled(&me, &channel.id, &content, &at);
    app.to_user(&me, "scheduled:update", &json!({ "item": row }));
    ok(row)
}

async fn edit_scheduled(State(app): S, Me(me): Me, Path(id): Path<String>, b: Bytes) -> Res {
    let input: ScheduleBody = parse(&b)?;
    let q = app.store.q();
    let row = mine(&q, &me, &id)?;
    let content = match &input.content {
        Some(c) => check_content(c)?,
        None => row.content.clone(),
    };
    let at = match &input.at {
        Some(a) => future_time(a)?,
        None => row.send_at.clone(),
    };
    q.update_scheduled(&row.id, &content, &at);
    let row = ScheduledRow { content, send_at: at, ..row };
    app.to_user(&me, "scheduled:update", &json!({ "item": row }));
    ok(row)
}

async fn cancel_scheduled(State(app): S, Me(me): Me, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    let row = mine(&q, &me, &id)?;
    q.delete_scheduled(&row.id);
    app.to_user(&me, "scheduled:update", &json!({ "removed": row.id }));
    ok(json!({ "id": row.id }))
}

async fn send_now(State(app): S, Me(me): Me, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    let row = mine(&q, &me, &id)?;
    let message = deliver(&app, &q, &row).map_err(|e| forbidden(&e))?;
    q.delete_scheduled(&row.id);
    app.to_user(&me, "scheduled:update", &json!({ "removed": row.id }));
    ok(message)
}

// ---------- lembretes ----------

/// Lembrete com a mensagem (se ainda existe e a pessoa vê) e onde ela está.
fn reminder_json(q: &Q, me: &str, row: &ReminderRow) -> Value {
    let access = q.can_access(me, &row.channel_id);
    let message = q.message(&row.message_id).filter(|m| access && !m.deleted);
    let channel = if access { q.channel(&row.channel_id) } else { None };
    let server = channel
        .as_ref()
        .and_then(|c| c.server_id.as_deref())
        .and_then(|id| q.server(id));
    json!({
        "id": row.id,
        "messageId": row.message_id,
        "channelId": row.channel_id,
        "remindAt": row.remind_at,
        "createdAt": row.created_at,
        "fired": row.fired,
        "seen": row.seen,
        "message": message,
        "channelName": channel.as_ref().map(|c| c.name.clone()),
        "serverId": server.as_ref().map(|s| s.id.clone()),
        "serverName": server.as_ref().map(|s| s.name.clone()),
    })
}

fn my_reminder(q: &Q, me: &str, id: &str) -> ApiResult<ReminderRow> {
    q.reminder(id)
        .filter(|r| r.user_id == me)
        .ok_or_else(|| gone("Esse lembrete não existe mais"))
}

async fn list_reminders(State(app): S, Me(me): Me) -> Res {
    let q = app.store.q();
    let items: Vec<Value> = q.reminders_of(&me).iter().map(|r| reminder_json(&q, &me, r)).collect();
    ok(items)
}

async fn create_reminder(State(app): S, Me(me): Me, Path(id): Path<String>, b: Bytes) -> Res {
    let input: AtBody = parse(&b)?;
    let at = future_time(&input.at)?;
    let q = app.store.q();
    let message = q
        .message(&id)
        .filter(|m| !m.deleted && q.can_access(&me, &m.channel_id))
        .ok_or_else(|| gone("Essa mensagem não existe mais"))?;
    if q.reminder_count(&me) >= MAX_REMINDERS {
        return Err(validation(format!(
            "Você já tem {MAX_REMINDERS} lembretes. Conclua algum antes."
        )));
    }
    let row = q.add_reminder(&me, &message.id, &message.channel_id, &at);
    let item = reminder_json(&q, &me, &row);
    app.to_user(&me, "reminder:update", &json!({ "item": item }));
    ok(item)
}

async fn snooze_reminder(State(app): S, Me(me): Me, Path(id): Path<String>, b: Bytes) -> Res {
    let input: AtBody = parse(&b)?;
    let at = future_time(&input.at)?;
    let q = app.store.q();
    let row = my_reminder(&q, &me, &id)?;
    q.snooze_reminder(&row.id, &at);
    let row = ReminderRow { remind_at: at, fired: false, seen: false, ..row };
    let item = reminder_json(&q, &me, &row);
    app.to_user(&me, "reminder:update", &json!({ "item": item }));
    ok(item)
}

async fn delete_reminder(State(app): S, Me(me): Me, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    let row = my_reminder(&q, &me, &id)?;
    q.delete_reminder(&row.id);
    app.to_user(&me, "reminder:update", &json!({ "removed": row.id }));
    ok(json!({ "id": row.id }))
}

async fn seen_reminders(State(app): S, Me(me): Me, b: Bytes) -> Res {
    let input: IdsBody = parse(&b)?;
    let ids: Vec<String> = input.ids.into_iter().take(200).collect();
    let q = app.store.q();
    q.mark_reminders_seen(&me, &ids);
    app.to_user(&me, "reminder:seen", &json!({ "ids": ids }));
    ok(json!({ "ids": ids }))
}

impl App {
    /// Manda as agendadas que venceram e avisa os lembretes. Roda a cada poucos segundos.
    pub fn run_scheduled(&self) {
        let q = self.store.q();
        let now = now_iso();
        for row in q.due_scheduled(&now, 50) {
            q.delete_scheduled(&row.id);
            self.to_user(&row.user_id, "scheduled:update", &json!({ "removed": row.id }));
            if let Err(reason) = deliver(self, &q, &row) {
                // Sem como mandar (perdeu acesso, bloqueio...): avisa a pessoa e devolve o texto.
                self.to_user(
                    &row.user_id,
                    "scheduled:failed",
                    &json!({ "item": row, "reason": reason }),
                );
                let preview: String = row.content.chars().take(300).collect();
                self.official_say(
                    &q,
                    &row.user_id,
                    &format!("Sua mensagem agendada não pôde ser enviada: {reason}.\n\n> {preview}"),
                );
            }
        }
        for row in q.take_due_reminders(&now, 100) {
            let access = q.can_access(&row.user_id, &row.channel_id);
            let alive = access && q.message(&row.message_id).is_some_and(|m| !m.deleted);
            if !alive {
                // Mensagem apagada (ou sem acesso): o lembrete perde o sentido.
                q.delete_reminder(&row.id);
                self.to_user(&row.user_id, "reminder:update", &json!({ "removed": row.id }));
                continue;
            }
            let row = ReminderRow { fired: true, ..row };
            let item = reminder_json(&q, &row.user_id, &row);
            self.to_user(&row.user_id, "reminder:fire", &item);
        }
    }
}

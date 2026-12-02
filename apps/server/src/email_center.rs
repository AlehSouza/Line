//! Central de email do painel admin (/api/admin/email/*): prévia, envio de teste e campanhas
//! para todos os usuários (ou um grupo), mandadas em segundo plano num ritmo que o SMTP aguenta.
//!
//! Ritmo: EMAIL_PER_MINUTE (padrão 20) e EMAIL_PER_DAY (padrão 0 = sem limite por dia).
//! A fila fica no banco: se o servidor reiniciar no meio, o envio continua de onde parou.
use crate::App;
use crate::admin::Admin;
use crate::errors::*;
use crate::mail::CampaignMail;
use crate::store::emails::Audience;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

type S = State<Arc<App>>;
type Res = ApiResult<Response>;

fn ok<T: serde::Serialize>(v: T) -> Res {
    Ok(Json(v).into_response())
}

fn env_num(key: &str, default: u64) -> u64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(default)
}

fn per_minute() -> u64 {
    env_num("EMAIL_PER_MINUTE", 20).clamp(1, 600)
}

fn per_day() -> u64 {
    env_num("EMAIL_PER_DAY", 0)
}

/// Falhas seguidas antes de pausar a campanha (senha errada, SMTP fora do ar...).
const MAX_STREAK: u32 = 5;
/// Tentativas por pessoa quando a falha é temporária.
const MAX_TRIES: i64 = 3;

pub fn router() -> Router<Arc<App>> {
    Router::new()
        .route("/admin/email", get(overview))
        .route("/admin/email/audience", post(audience))
        .route("/admin/email/preview", post(preview))
        .route("/admin/email/test", post(test))
        .route("/admin/email/campaigns", post(create))
        .route("/admin/email/campaigns/{id}", get(campaign))
        .route("/admin/email/campaigns/{id}/{action}", post(campaign_action))
}

fn no_smtp() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "NO_SMTP",
        "O envio de email não está configurado neste servidor (SMTP).",
    )
}

fn only_owner(app: &App, me: &str) -> ApiResult<()> {
    if app.is_owner(me) {
        Ok(())
    } else {
        Err(forbidden("Só o dono do painel pode disparar emails para os usuários"))
    }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Draft {
    subject: String,
    body: String,
    button_label: String,
    button_url: String,
    scope: String,
    verified: bool,
    user_ids: Vec<String>,
}

impl Draft {
    fn parse(b: &Bytes) -> ApiResult<Self> {
        let mut d: Draft = serde_json::from_slice(b).map_err(|_| bad_request("Dados inválidos"))?;
        d.subject = d.subject.trim().to_string();
        d.body = d.body.trim().to_string();
        d.button_label = d.button_label.trim().to_string();
        d.button_url = d.button_url.trim().to_string();
        if !matches!(d.scope.as_str(), "all" | "desktop" | "active30" | "selected") {
            d.scope = "all".into();
        }
        d.user_ids.sort();
        d.user_ids.dedup();
        if d.user_ids.len() > 1000 {
            return Err(validation("Dá para escolher até 1000 pessoas"));
        }
        Ok(d)
    }

    fn check_content(&self) -> ApiResult<()> {
        if self.subject.is_empty() {
            return Err(validation("Escreva o assunto"));
        }
        if self.subject.chars().count() > 150 {
            return Err(validation("O assunto pode ter no máximo 150 caracteres"));
        }
        if self.body.is_empty() {
            return Err(validation("Escreva o texto do email"));
        }
        if self.body.chars().count() > 10_000 {
            return Err(validation("O texto pode ter no máximo 10.000 caracteres"));
        }
        if self.button_label.is_empty() != self.button_url.is_empty() {
            return Err(validation("Para ter botão, preencha o texto e o link dele"));
        }
        if !self.button_url.is_empty() {
            if !self.button_url.starts_with("https://") || self.button_url.contains(char::is_whitespace) {
                return Err(validation("O link do botão precisa começar com https://"));
            }
            if self.button_url.len() > 500 || self.button_label.chars().count() > 40 {
                return Err(validation("Botão grande demais (texto até 40 caracteres, link até 500)"));
            }
        }
        Ok(())
    }

    fn mail<'a>(&'a self, name: &'a str) -> CampaignMail<'a> {
        CampaignMail {
            subject: &self.subject,
            body: &self.body,
            button_label: &self.button_label,
            button_url: &self.button_url,
            name,
        }
    }

    fn audience(&self) -> Audience<'_> {
        Audience {
            scope: &self.scope,
            verified: self.verified,
            user_ids: &self.user_ids,
        }
    }

    fn audience_label(&self) -> String {
        let base = match self.scope.as_str() {
            "desktop" => "quem usa o app de computador".to_string(),
            "active30" => "ativos nos últimos 30 dias".to_string(),
            "selected" => format!(
                "{} pessoa{} escolhida{}",
                self.user_ids.len(),
                if self.user_ids.len() == 1 { "" } else { "s" },
                if self.user_ids.len() == 1 { "" } else { "s" }
            ),
            _ => "todos os usuários".to_string(),
        };
        if self.verified {
            format!("{base} (só email confirmado)")
        } else {
            base
        }
    }
}

/// Se o SMTP está configurado, o ritmo de envio e as campanhas.
async fn overview(State(app): S, Admin(_): Admin) -> Res {
    let since = (chrono::Utc::now() - chrono::Duration::hours(24))
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string();
    let q = app.store.q();
    ok(json!({
        "smtp": app.mailer.is_some(),
        "from": app.mailer.as_ref().map(|m| m.from_label()),
        "perMinute": per_minute(),
        "perDay": per_day(),
        "sentToday": q.emails_sent_since(&since),
        "campaigns": q.email_campaigns(None),
    }))
}

/// Quantas pessoas recebem com esse filtro, e algumas delas.
async fn audience(State(app): S, Admin(_): Admin, b: Bytes) -> Res {
    let d = Draft::parse(&b)?;
    let list = app.store.q().email_audience(&d.audience());
    let sample: Vec<&Value> = list.iter().take(12).collect();
    ok(json!({ "count": list.len(), "sample": sample, "label": d.audience_label() }))
}

/// O email como vai chegar, com o nome de quem está no painel no lugar de {nome}.
async fn preview(State(app): S, Admin(me): Admin, b: Bytes) -> Res {
    let d = Draft::parse(&b)?;
    let name = app
        .store
        .q()
        .user_email(&me)
        .map(|(_, n)| n)
        .unwrap_or_else(|| "Fulano".into());
    let (text, html) = d.mail(&name).render();
    ok(json!({ "subject": d.subject.replace("{nome}", &name), "html": html, "text": text }))
}

/// Manda o email só para a conta de quem está no painel. Responde com o erro do SMTP, se houver.
async fn test(State(app): S, Admin(me): Admin, b: Bytes) -> Res {
    let d = Draft::parse(&b)?;
    d.check_content()?;
    let mailer = app.mailer.as_ref().ok_or_else(no_smtp)?;
    let (to, name) = app
        .store
        .q()
        .user_email(&me)
        .ok_or_else(|| validation("A sua conta não tem email cadastrado"))?;
    match mailer.send_campaign(&to, &d.mail(&name)).await {
        Ok(()) => ok(json!({ "to": to })),
        Err(err) => {
            tracing::warn!("central de email: teste falhou: {}", err.message);
            Err(ApiError::new(
                StatusCode::BAD_GATEWAY,
                "SMTP_ERROR",
                format!("O servidor de email recusou o envio: {}", err.message),
            ))
        }
    }
}

/// Cria a campanha e põe na fila. O envio acontece em segundo plano.
async fn create(State(app): S, Admin(me): Admin, b: Bytes) -> Res {
    only_owner(&app, &me)?;
    if app.mailer.is_none() {
        return Err(no_smtp());
    }
    let d = Draft::parse(&b)?;
    d.check_content()?;
    let q = app.store.q();
    let people = q.email_audience(&d.audience());
    if people.is_empty() {
        return Err(validation("Ninguém recebe com esse filtro"));
    }
    let label = d.audience_label();
    let id = q.create_email_campaign(
        &me,
        &d.subject,
        &d.body,
        &d.button_label,
        &d.button_url,
        &label,
        &people,
    );
    let preview: String = d.subject.chars().take(120).collect();
    q.log_admin(
        &me,
        "email_campaign",
        "",
        &format!("{} pessoa{} · {preview}", people.len(), if people.len() == 1 { "" } else { "s" }),
    );
    tracing::info!("central de email: campanha {id} para {} pessoas", people.len());
    ok(q.email_campaign(&id))
}

async fn campaign(State(app): S, Admin(_): Admin, Path(id): Path<String>) -> Res {
    ok(app
        .store
        .q()
        .email_campaign(&id)
        .ok_or_else(|| not_found("Campanha"))?)
}

/// pause | resume | cancel | retry (as que falharam voltam para a fila).
async fn campaign_action(
    State(app): S,
    Admin(me): Admin,
    Path((id, action)): Path<(String, String)>,
) -> Res {
    only_owner(&app, &me)?;
    let q = app.store.q();
    let status = q.email_campaign_status(&id).ok_or_else(|| not_found("Campanha"))?;
    match (action.as_str(), status.as_str()) {
        ("pause", "sending") => {
            q.set_email_campaign_status(&id, "paused", None);
        }
        ("resume", "paused") => {
            q.set_email_campaign_status(&id, "sending", None);
        }
        ("cancel", "sending" | "paused") => {
            q.set_email_campaign_status(&id, "canceled", None);
        }
        ("retry", "done" | "paused" | "sending") => {
            if q.retry_failed_emails(&id) == 0 {
                return Err(validation("Nenhum envio falhou nesta campanha"));
            }
            q.set_email_campaign_status(&id, "sending", None);
        }
        ("pause" | "resume" | "cancel" | "retry", _) => {
            return Err(validation("Essa campanha não está num estado que permite isso"));
        }
        _ => return Err(not_found("Ação")),
    }
    ok(q.email_campaign(&id))
}

/// Envia a fila em segundo plano, um email por vez, no ritmo de EMAIL_PER_MINUTE.
pub fn spawn(app: &Arc<App>) {
    if app.mailer.is_none() {
        return;
    }
    let weak = Arc::downgrade(app);
    tokio::spawn(async move {
        let gap = Duration::from_millis(60_000 / per_minute());
        let mut streak: u32 = 0;
        loop {
            let Some(app) = weak.upgrade() else { break };
            let wait = step(&app, &mut streak).await;
            drop(app);
            tokio::time::sleep(wait.unwrap_or(gap)).await;
        }
    });
}

/// Um envio da fila. Devolve quanto esperar antes do próximo (None = o ritmo normal).
async fn step(app: &App, streak: &mut u32) -> Option<Duration> {
    let Some(mailer) = app.mailer.as_ref() else {
        return Some(Duration::from_secs(3600));
    };
    let cap = per_day();
    if cap > 0 {
        let since = (chrono::Utc::now() - chrono::Duration::hours(24))
            .format("%Y-%m-%dT%H:%M:%S%.3fZ")
            .to_string();
        if app.store.q().emails_sent_since(&since) as u64 >= cap {
            return Some(Duration::from_secs(600));
        }
    }
    let next = app.store.q().next_email();
    let Some((c, r)) = next else {
        *streak = 0;
        return Some(Duration::from_secs(3));
    };
    let mail = CampaignMail {
        subject: &c.subject,
        body: &c.body,
        button_label: &c.button_label,
        button_url: &c.button_url,
        name: &r.name,
    };
    let result = mailer.send_campaign(&r.email, &mail).await;
    let q = app.store.q();
    // Pausada ou cancelada durante o envio: o resultado vale igual para essa pessoa.
    let mut wait = None;
    match result {
        Ok(()) => {
            *streak = 0;
            q.mark_email(&c.id, &r.user_id, "sent", None);
        }
        Err(err) => {
            *streak += 1;
            tracing::warn!("central de email: falha para {}: {}", r.user_id, err.message);
            let give_up = err.permanent || r.tries + 1 >= MAX_TRIES;
            q.mark_email(
                &c.id,
                &r.user_id,
                if give_up { "failed" } else { "pending" },
                Some(&err.message),
            );
            if !err.permanent {
                // Limite ou conexão: espera um pouco antes de insistir.
                wait = Some(Duration::from_secs(120));
            }
            if *streak >= MAX_STREAK {
                *streak = 0;
                q.set_email_campaign_status(
                    &c.id,
                    "paused",
                    Some(&format!(
                        "Pausada depois de {MAX_STREAK} falhas seguidas. Última: {}",
                        err.message
                    )),
                );
                tracing::warn!("central de email: campanha {} pausada por falhas seguidas", c.id);
            }
        }
    }
    wait
}

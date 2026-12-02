//! Emojis personalizados por servidor: quem tem "Gerenciar emojis" envia imagens (estáticas ou
//! animadas, com um som curto opcional) com um `:nome:`. Qualquer membro usa nas mensagens e
//! reações de qualquer lugar; quem não é do servidor só vê (GET /emojis/{id} é público).
use crate::App;
use crate::errors::*;
use crate::perms::{self, has};
use crate::routes::Me;
use crate::store::Q;
use crate::store::emojis::MAX_EMOJIS;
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

/// Imagem estática (já reduzida no app) e GIF animado.
const MAX_IMAGE_BYTES: u64 = 512 * 1024;
const MAX_GIF_BYTES: u64 = 1024 * 1024;
/// Som do emoji: WAV de até 3 segundos.
pub const MAX_SOUND_SECS: f64 = 3.0;
const MAX_SOUND_BYTES: u64 = 1024 * 1024;

pub fn router() -> Router<Arc<App>> {
    Router::new()
        .route("/emojis", get(list_my_emojis))
        .route("/emojis/{id}", get(emoji_info))
        .route("/servers/{id}/emojis", post(create_emoji))
        .route(
            "/servers/{id}/emojis/{emoji_id}",
            patch(update_emoji).delete(delete_emoji),
        )
}

/// `<:nome:id>` → id do emoji personalizado.
pub fn token_id(emoji: &str) -> Option<&str> {
    let inner = emoji.strip_prefix("<:")?.strip_suffix('>')?;
    let (name, id) = inner.split_once(':')?;
    (valid_name(name) && valid_id(id)).then_some(id)
}

fn valid_name(n: &str) -> bool {
    (2..=32).contains(&n.len())
        && n.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Reação nova com emoji personalizado: o emoji precisa existir e a pessoa ser do servidor dele.
pub fn check_reaction(q: &Q, me: &str, emoji: &str) -> ApiResult<()> {
    let Some(id) = token_id(emoji) else {
        return Ok(());
    };
    match q.custom_emoji(id) {
        Some(e) if q.is_member(&e.server_id, me) => Ok(()),
        Some(_) => Err(forbidden("Esse emoji é de um servidor de que você não participa")),
        None => Err(bad_request("Esse emoji não existe mais")),
    }
}

fn require_member(q: &Q, server_id: &str, me: &str) -> ApiResult<()> {
    if q.server(server_id).is_some() && q.is_member(server_id, me) {
        Ok(())
    } else {
        Err(not_found("Servidor"))
    }
}

fn can_manage(q: &Q, server_id: &str, me: &str) -> bool {
    has(q.permissions(server_id, me), perms::MANAGE_EMOJIS)
}

fn clean_name(v: &Value) -> ApiResult<String> {
    let name = v
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .trim_matches(':')
        .to_lowercase();
    if !valid_name(&name) {
        return Err(validation(
            "O nome precisa ter de 2 a 32 letras, números ou _ (sem espaços nem acentos)",
        ));
    }
    Ok(name)
}

/// Lê o arquivo enviado (antes de pegar o banco) e confere o tamanho.
async fn read_upload(app: &App, id: &str, max: u64) -> ApiResult<Vec<u8>> {
    if !valid_id(id) {
        return Err(validation("Arquivo inválido"));
    }
    let path = app.uploads_dir.join(id);
    let size = tokio::fs::metadata(&path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);
    if size == 0 {
        return Err(validation("Arquivo inválido"));
    }
    if size > max {
        return Err(validation("Arquivo grande demais"));
    }
    tokio::fs::read(&path)
        .await
        .map_err(|_| validation("Não deu para ler o arquivo"))
}

async fn check_sound(app: &App, id: &str) -> ApiResult<()> {
    let bytes = read_upload(app, id, MAX_SOUND_BYTES).await?;
    let secs =
        crate::routes::wav_duration(&bytes).ok_or_else(|| validation("Arquivo de som inválido"))?;
    if secs > MAX_SOUND_SECS + 0.05 {
        return Err(validation("O som do emoji pode ter no máximo 3 segundos"));
    }
    if secs < 0.05 {
        return Err(validation("O som está vazio"));
    }
    Ok(())
}

fn is_wav(ct: &str) -> bool {
    matches!(ct, "audio/wav" | "audio/x-wav" | "audio/wave")
}

async fn list_my_emojis(State(app): S, Me(me): Me) -> Res {
    ok(app.store.q().my_emojis(&me))
}

/// Público: para mostrar o emoji numa mensagem de quem não é do servidor.
async fn emoji_info(State(app): S, Path(id): Path<String>) -> Res {
    let e = app
        .store
        .q()
        .custom_emoji(&id)
        .ok_or_else(|| not_found("Emoji"))?;
    ok(json!({
        "id": e.id,
        "serverId": e.server_id,
        "name": e.name,
        "url": e.url,
        "animated": e.animated,
        "soundUrl": e.sound_url,
    }))
}

async fn create_emoji(State(app): S, Me(me): Me, Path(id): Path<String>, b: Bytes) -> Res {
    let input: Value = serde_json::from_slice(&b).map_err(|_| validation("Dados inválidos"))?;
    let name = clean_name(&input)?;
    let attachment_id = input
        .get("attachmentId")
        .and_then(Value::as_str)
        .ok_or_else(|| validation("Escolha uma imagem"))?
        .to_string();
    let sound_id = input
        .get("soundId")
        .and_then(Value::as_str)
        .map(str::to_string);
    // Arquivos primeiro, banco depois (uma vez só).
    let image = read_upload(&app, &attachment_id, MAX_GIF_BYTES).await?;
    if let Some(s) = &sound_id {
        check_sound(&app, s).await?;
    }
    let q = app.store.q();
    require_member(&q, &id, &me)?;
    if !can_manage(&q, &id, &me) {
        return Err(forbidden("Você não tem permissão para fazer isso"));
    }
    if q.emoji_count(&id) >= MAX_EMOJIS {
        return Err(validation("Este servidor já chegou no limite de emojis"));
    }
    if q.emoji_name_taken(&id, &name, "") {
        return Err(validation(format!("Já existe um emoji :{name}: neste servidor")));
    }
    let ct = q
        .loose_emoji_file(&attachment_id, &me)
        .ok_or_else(|| validation("Imagem inválida"))?;
    let animated = match ct.as_str() {
        "image/gif" => true,
        "image/png" | "image/jpeg" | "image/webp" => {
            if image.len() as u64 > MAX_IMAGE_BYTES {
                return Err(validation("Imagem grande demais"));
            }
            false
        }
        _ => return Err(validation("Use uma imagem PNG, JPG, WEBP ou GIF")),
    };
    if let Some(s) = &sound_id {
        if s == &attachment_id || !q.loose_emoji_file(s, &me).is_some_and(|ct| is_wav(&ct)) {
            return Err(validation("Arquivo de som inválido"));
        }
    }
    let emoji = q.create_emoji(&id, &me, &name, &attachment_id, animated, sound_id.as_deref());
    app.to_server(&id, "emojis:update", &json!({ "serverId": id }));
    Ok((StatusCode::CREATED, Json(emoji)).into_response())
}

/// Muda o nome e/ou o som (`soundId`: id de um WAV novo, ou null para tirar o som).
async fn update_emoji(
    State(app): S,
    Me(me): Me,
    Path((id, emoji_id)): Path<(String, String)>,
    b: Bytes,
) -> Res {
    let input: Value = serde_json::from_slice(&b).map_err(|_| validation("Dados inválidos"))?;
    let name = match input.get("name") {
        Some(_) => Some(clean_name(&input)?),
        None => None,
    };
    let sound = input.get("soundId").map(|v| v.as_str().map(str::to_string));
    if let Some(Some(s)) = &sound {
        check_sound(&app, s).await?;
    }
    let q = app.store.q();
    require_member(&q, &id, &me)?;
    let emoji = q
        .custom_emoji(&emoji_id)
        .filter(|e| e.server_id == id)
        .ok_or_else(|| not_found("Emoji"))?;
    if !can_manage(&q, &id, &me) {
        return Err(forbidden("Você não tem permissão para fazer isso"));
    }
    if let Some(n) = &name {
        if q.emoji_name_taken(&id, n, &emoji.id) {
            return Err(validation(format!("Já existe um emoji :{n}: neste servidor")));
        }
    }
    if let Some(Some(s)) = &sound {
        if !q.loose_emoji_file(s, &me).is_some_and(|ct| is_wav(&ct)) {
            return Err(validation("Arquivo de som inválido"));
        }
    }
    if let Some(n) = &name {
        q.rename_emoji(&emoji.id, n);
    }
    if let Some(s) = &sound {
        q.set_emoji_sound(&emoji.id, s.as_deref());
    }
    app.to_server(&id, "emojis:update", &json!({ "serverId": id }));
    ok(q.custom_emoji(&emoji.id))
}

async fn delete_emoji(
    State(app): S,
    Me(me): Me,
    Path((id, emoji_id)): Path<(String, String)>,
) -> Res {
    let q = app.store.q();
    require_member(&q, &id, &me)?;
    let emoji = q
        .custom_emoji(&emoji_id)
        .filter(|e| e.server_id == id)
        .ok_or_else(|| not_found("Emoji"))?;
    if !can_manage(&q, &id, &me) {
        return Err(forbidden("Você não tem permissão para fazer isso"));
    }
    q.delete_emoji(&emoji.id);
    app.to_server(&id, "emojis:update", &json!({ "serverId": id }));
    Ok(StatusCode::NO_CONTENT.into_response())
}

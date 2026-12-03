//! Figurinhas por servidor: quem gerencia o servidor envia, todo mundo usa no chat.
//! A figurinha vai na mensagem como `[[figurinha:<id>]] Figurinha: <nome>`; o app busca os
//! dados dela aqui (GET /stickers/{id}) para mostrar a imagem e tocar o áudio.
use crate::App;
use crate::errors::*;
use crate::perms::{self, has};
use crate::routes::{Me, require_perm, wav_duration};
use crate::store::stickers::MAX_STICKERS;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

type S = State<Arc<App>>;
type Res = ApiResult<Response>;

/// Tamanho máximo da imagem (parada ou animada).
const MAX_IMAGE_BYTES: i64 = 2 * 1024 * 1024;
/// Tamanho máximo do áudio (WAV gerado pelo app).
const MAX_AUDIO_BYTES: i64 = 2 * 1024 * 1024;
/// Duração máxima do áudio, em segundos.
const MAX_AUDIO_SECS: f64 = 10.0;

fn internal(message: &str) -> ApiError {
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "internal", message)
}

/// Imagens e os vídeos curtos sem som que o app gera a partir de um vídeo.
const IMAGE_TYPES: &[&str] = &[
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "video/webm",
    "video/mp4",
];
const AUDIO_TYPES: &[&str] = &["audio/wav", "audio/x-wav", "audio/wave"];

pub fn router() -> Router<Arc<App>> {
    Router::new()
        .route("/stickers", get(list_mine))
        .route("/stickers/{id}", get(one))
        .route("/servers/{id}/stickers", post(create))
        .route(
            "/servers/{id}/stickers/{sticker_id}",
            patch(update).delete(remove),
        )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StickerInput {
    #[serde(default)]
    image_id: Option<String>,
    #[serde(default)]
    audio_id: Option<String>,
    #[serde(default)]
    name: String,
    #[serde(default)]
    emoji: String,
}

impl StickerInput {
    fn clean(&self, app: &App) -> ApiResult<(String, String)> {
        let name: String = self.name.trim().chars().take(32).collect();
        if name.is_empty() {
            return Err(validation("Dê um nome para a figurinha"));
        }
        app.blocklist.check(&name, crate::blocklist::Field::Name)?;
        let emoji: String = self.emoji.trim().chars().take(16).collect();
        Ok((name, emoji))
    }
}

/// A imagem tem mais de um quadro? (GIF, WebP ou PNG animados.)
fn is_animated(b: &[u8]) -> bool {
    let find = |needle: &[u8]| b.windows(needle.len()).any(|w| w == needle);
    if b.starts_with(b"GIF8") {
        // Cada quadro começa com um bloco de controle gráfico (21 F9 04).
        return b.windows(3).filter(|w| *w == [0x21, 0xF9, 0x04]).take(2).count() > 1;
    }
    if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        return find(b"ANIM");
    }
    if b.starts_with(&[0x89, b'P', b'N', b'G']) {
        // APNG: o bloco acTL vem antes dos dados da imagem.
        let head = &b[..b.len().min(4096)];
        return head.windows(4).any(|w| w == b"acTL");
    }
    false
}

async fn list_mine(State(app): S, Me(me): Me) -> Res {
    Ok(Json(app.store.q().my_stickers(&me)).into_response())
}

/// Dados de uma figurinha para mostrar a mensagem (inclusive em conversa privada).
async fn one(State(app): S, Me(_me): Me, Path(id): Path<String>) -> Res {
    let sticker = app.store.q().sticker(&id).ok_or_else(|| not_found("Figurinha"))?;
    Ok(Json(sticker).into_response())
}

async fn create(
    State(app): S,
    Me(me): Me,
    Path(id): Path<String>,
    Json(input): Json<StickerInput>,
) -> Res {
    let (name, emoji) = input.clean(&app)?;
    let image_id = input
        .image_id
        .clone()
        .ok_or_else(|| validation("Escolha uma imagem"))?;
    let audio_id = input.audio_id.clone().filter(|a| !a.is_empty());
    // Confere tudo e solta o banco antes de ler os arquivos do disco.
    {
        let q = app.store.q();
        require_perm(&q, &id, &me, perms::MANAGE_SERVER)?;
        if q.sticker_count(&id) >= MAX_STICKERS {
            return Err(validation("Este servidor já chegou no limite de figurinhas"));
        }
        let size = q
            .loose_sticker_file(&image_id, &me, IMAGE_TYPES)
            .ok_or_else(|| validation("Imagem inválida. Use PNG, JPG, WebP ou GIF."))?;
        if size == 0 || size > MAX_IMAGE_BYTES {
            return Err(validation("A imagem pode ter no máximo 2 MB"));
        }
        if let Some(a) = &audio_id {
            let size = q
                .loose_sticker_file(a, &me, AUDIO_TYPES)
                .ok_or_else(|| validation("Áudio inválido"))?;
            if size == 0 || size > MAX_AUDIO_BYTES {
                return Err(validation("O áudio ficou grande demais"));
            }
        }
    }
    let image = tokio::fs::read(app.uploads_dir.join(&image_id))
        .await
        .map_err(|_| internal("Não deu para ler a imagem"))?;
    let is_video = image.len() > 8 && (image.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) || &image[4..8] == b"ftyp");
    let animated = is_video || is_animated(&image);
    let mut audio_duration = 0.0;
    if let Some(a) = &audio_id {
        let bytes = tokio::fs::read(app.uploads_dir.join(a))
            .await
            .map_err(|_| internal("Não deu para ler o áudio"))?;
        audio_duration = wav_duration(&bytes).ok_or_else(|| validation("Áudio inválido"))?;
        if audio_duration > MAX_AUDIO_SECS + 0.05 {
            return Err(validation("O áudio pode ter no máximo 10 segundos"));
        }
        if audio_duration < 0.05 {
            return Err(validation("O áudio está vazio"));
        }
    }
    let q = app.store.q();
    let sticker = q.create_sticker(
        &id,
        &me,
        &image_id,
        audio_id.as_deref(),
        audio_duration,
        animated,
        &name,
        &emoji,
    );
    app.to_server(&id, "stickers:update", &json!({ "serverId": id }));
    Ok((StatusCode::CREATED, Json(sticker)).into_response())
}

fn can_manage(q: &crate::store::Q, server_id: &str, me: &str, owner: Option<&str>) -> bool {
    owner == Some(me) || has(q.permissions(server_id, me), perms::MANAGE_SERVER)
}

async fn update(
    State(app): S,
    Me(me): Me,
    Path((id, sticker_id)): Path<(String, String)>,
    Json(input): Json<StickerInput>,
) -> Res {
    let (name, emoji) = input.clean(&app)?;
    let q = app.store.q();
    if !q.is_member(&id, &me) {
        return Err(not_found("Servidor"));
    }
    let sticker = q
        .sticker(&sticker_id)
        .filter(|s| s.server_id == id)
        .ok_or_else(|| not_found("Figurinha"))?;
    if !can_manage(&q, &id, &me, sticker.user_id.as_deref()) {
        return Err(forbidden("Você não tem permissão para fazer isso"));
    }
    q.update_sticker(&sticker_id, &name, &emoji);
    app.to_server(&id, "stickers:update", &json!({ "serverId": id }));
    Ok(Json(q.sticker(&sticker_id)).into_response())
}

async fn remove(
    State(app): S,
    Me(me): Me,
    Path((id, sticker_id)): Path<(String, String)>,
) -> Res {
    let q = app.store.q();
    if !q.is_member(&id, &me) {
        return Err(not_found("Servidor"));
    }
    let sticker = q
        .sticker(&sticker_id)
        .filter(|s| s.server_id == id)
        .ok_or_else(|| not_found("Figurinha"))?;
    if !can_manage(&q, &id, &me, sticker.user_id.as_deref()) {
        return Err(forbidden("Você não tem permissão para fazer isso"));
    }
    q.delete_sticker(&sticker_id);
    app.to_server(&id, "stickers:update", &json!({ "serverId": id }));
    Ok(StatusCode::NO_CONTENT.into_response())
}

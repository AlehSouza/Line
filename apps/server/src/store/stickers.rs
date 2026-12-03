//! Figurinhas de cada servidor (como as do WhatsApp): uma imagem parada ou animada e,
//! se quiser, um áudio curto que toca quando alguém clica na figurinha.
use super::{Q, ok, url_segment};
use crate::ids::{new_id, now_iso};
use rusqlite::{OptionalExtension, Row, params};
use serde::Serialize;

/// Quantas figurinhas cada servidor pode ter.
pub const MAX_STICKERS: i64 = 60;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sticker {
    pub id: String,
    pub server_id: String,
    pub server_name: String,
    pub name: String,
    pub emoji: String,
    pub animated: bool,
    /// A figurinha animada é um vídeo curto sem som (feito a partir de um vídeo).
    pub video: bool,
    pub url: String,
    pub audio_url: Option<String>,
    pub audio_duration: f64,
    pub user_id: Option<String>,
    pub created_at: String,
}

const SELECT: &str = "SELECT st.*, i.filename AS image_name, i.content_type AS image_type, a.filename AS audio_name, s.name AS server_name
     FROM server_stickers st
     JOIN attachments i ON i.id = st.image_id
     JOIN servers s ON s.id = st.server_id
     LEFT JOIN attachments a ON a.id = st.audio_id";

fn from_row(r: &Row) -> rusqlite::Result<Sticker> {
    let image: String = r.get("image_id")?;
    let image_name: String = r.get("image_name")?;
    let audio: Option<String> = r.get("audio_id")?;
    let audio_name: Option<String> = r.get("audio_name")?;
    Ok(Sticker {
        id: r.get("id")?,
        server_id: r.get("server_id")?,
        server_name: r.get("server_name")?,
        name: r.get("name")?,
        emoji: r.get("emoji")?,
        animated: r.get::<_, i64>("animated")? != 0,
        video: r.get::<_, String>("image_type")?.starts_with("video/"),
        url: format!("/api/attachments/{image}/{}", url_segment(&image_name)),
        audio_url: match (audio, audio_name) {
            (Some(a), Some(n)) => Some(format!("/api/attachments/{a}/{}", url_segment(&n))),
            _ => None,
        },
        audio_duration: r.get("audio_duration")?,
        user_id: r.get("user_id")?,
        created_at: r.get("created_at")?,
    })
}

impl Q<'_> {
    pub fn sticker(&self, id: &str) -> Option<Sticker> {
        ok(self
            .c
            .query_row(&format!("{SELECT} WHERE st.id = ?"), [id], from_row)
            .optional())
    }

    pub fn server_stickers(&self, server_id: &str) -> Vec<Sticker> {
        let mut st = ok(self.c.prepare_cached(&format!(
            "{SELECT} WHERE st.server_id = ? ORDER BY st.created_at DESC"
        )));
        ok(ok(st.query_map([server_id], from_row)).collect())
    }

    /// Figurinhas de todos os servidores de que a pessoa participa.
    pub fn my_stickers(&self, user_id: &str) -> Vec<Sticker> {
        self.server_ids_of(user_id)
            .into_iter()
            .flat_map(|sid| self.server_stickers(&sid))
            .collect()
    }

    pub fn sticker_count(&self, server_id: &str) -> i64 {
        ok(self.c.query_row(
            "SELECT COUNT(*) FROM server_stickers WHERE server_id = ?",
            [server_id],
            |r| r.get(0),
        ))
    }

    /// Anexo solto (fora de mensagem e de outra figurinha) enviado por `user_id` com um destes
    /// tipos. Devolve o tamanho em bytes.
    pub fn loose_sticker_file(&self, id: &str, user_id: &str, types: &[&str]) -> Option<i64> {
        let (kind, size): (String, i64) = ok(self
            .c
            .query_row(
                "SELECT content_type, size FROM attachments WHERE id = ? AND uploader_id = ? AND message_id IS NULL
                 AND id NOT IN (SELECT image_id FROM server_stickers)
                 AND id NOT IN (SELECT audio_id FROM server_stickers WHERE audio_id IS NOT NULL)",
                [id, user_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional())?;
        types.contains(&kind.as_str()).then_some(size)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_sticker(
        &self,
        server_id: &str,
        user_id: &str,
        image_id: &str,
        audio_id: Option<&str>,
        audio_duration: f64,
        animated: bool,
        name: &str,
        emoji: &str,
    ) -> Sticker {
        let id = new_id();
        ok(self.c.execute(
            "INSERT INTO server_stickers (id, server_id, user_id, image_id, audio_id, audio_duration, animated, name, emoji, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                id,
                server_id,
                user_id,
                image_id,
                audio_id,
                audio_duration,
                animated as i64,
                name,
                emoji,
                now_iso()
            ],
        ));
        self.sticker(&id).unwrap()
    }

    pub fn update_sticker(&self, id: &str, name: &str, emoji: &str) {
        ok(self.c.execute(
            "UPDATE server_stickers SET name = ?, emoji = ? WHERE id = ?",
            params![name, emoji, id],
        ));
    }

    /// Apaga a figurinha (os arquivos saem do disco na próxima limpeza de anexos).
    pub fn delete_sticker(&self, id: &str) {
        ok(self
            .c
            .execute("DELETE FROM server_stickers WHERE id = ?", [id]));
    }
}

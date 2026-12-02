//! Emojis personalizados de cada servidor (imagem estática ou animada, com um som curto opcional).
//! Nas mensagens e reações eles vão como `<:nome:id>`.
use super::{Q, ok, url_segment};
use crate::ids::{new_id, now_iso};
use crate::model::PublicUser;
use rusqlite::{OptionalExtension, Row, params};
use serde::Serialize;

/// Quantos emojis cada servidor pode ter.
pub const MAX_EMOJIS: i64 = 100;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomEmoji {
    pub id: String,
    pub server_id: String,
    pub name: String,
    pub url: String,
    pub animated: bool,
    pub sound_url: Option<String>,
    pub user_id: Option<String>,
    pub user: Option<PublicUser>,
    pub created_at: String,
}

const SELECT: &str = "SELECT e.*, a.filename, s.filename AS sound_filename FROM server_emojis e
     JOIN attachments a ON a.id = e.attachment_id
     LEFT JOIN attachments s ON s.id = e.sound_id";

fn from_row(r: &Row) -> rusqlite::Result<CustomEmoji> {
    let attachment: String = r.get("attachment_id")?;
    let filename: String = r.get("filename")?;
    let sound: Option<String> = r.get("sound_id")?;
    let sound_name: Option<String> = r.get("sound_filename")?;
    Ok(CustomEmoji {
        id: r.get("id")?,
        server_id: r.get("server_id")?,
        name: r.get("name")?,
        url: format!("/api/attachments/{attachment}/{}", url_segment(&filename)),
        animated: r.get::<_, i64>("animated")? != 0,
        sound_url: match (sound, sound_name) {
            (Some(id), Some(n)) => Some(format!("/api/attachments/{id}/{}", url_segment(&n))),
            _ => None,
        },
        user_id: r.get("user_id")?,
        user: None,
        created_at: r.get("created_at")?,
    })
}

impl Q<'_> {
    pub fn custom_emoji(&self, id: &str) -> Option<CustomEmoji> {
        ok(self
            .c
            .query_row(&format!("{SELECT} WHERE e.id = ?"), [id], from_row)
            .optional())
    }

    pub fn server_emojis(&self, server_id: &str) -> Vec<CustomEmoji> {
        let list: Vec<CustomEmoji> = {
            let mut st = ok(self.c.prepare_cached(&format!(
                "{SELECT} WHERE e.server_id = ? ORDER BY e.created_at DESC"
            )));
            ok(ok(st.query_map([server_id], from_row)).collect())
        };
        list.into_iter()
            .map(|mut e| {
                e.user = e.user_id.as_deref().and_then(|u| self.public_user(u));
                e
            })
            .collect()
    }

    /// Emojis de todos os servidores de que a pessoa participa.
    pub fn my_emojis(&self, user_id: &str) -> Vec<CustomEmoji> {
        self.server_ids_of(user_id)
            .into_iter()
            .flat_map(|sid| self.server_emojis(&sid))
            .collect()
    }

    pub fn emoji_count(&self, server_id: &str) -> i64 {
        ok(self.c.query_row(
            "SELECT COUNT(*) FROM server_emojis WHERE server_id = ?",
            [server_id],
            |r| r.get(0),
        ))
    }

    /// Já existe outro emoji com esse nome no servidor?
    pub fn emoji_name_taken(&self, server_id: &str, name: &str, except: &str) -> bool {
        ok(self
            .c
            .query_row(
                "SELECT 1 FROM server_emojis WHERE server_id = ? AND name = ? AND id != ?",
                [server_id, name, except],
                |_| Ok(()),
            )
            .optional())
        .is_some()
    }

    /// Anexo solto (fora de mensagem, de som e de outro emoji) enviado por `user_id`:
    /// devolve o tipo do arquivo.
    pub fn loose_emoji_file(&self, id: &str, user_id: &str) -> Option<String> {
        ok(self
            .c
            .query_row(
                "SELECT content_type FROM attachments WHERE id = ? AND uploader_id = ? AND message_id IS NULL
                 AND id NOT IN (SELECT attachment_id FROM soundboard_sounds)
                 AND id NOT IN (SELECT attachment_id FROM server_emojis)
                 AND id NOT IN (SELECT sound_id FROM server_emojis WHERE sound_id IS NOT NULL)",
                [id, user_id],
                |r| r.get(0),
            )
            .optional())
    }

    pub fn create_emoji(
        &self,
        server_id: &str,
        user_id: &str,
        name: &str,
        attachment_id: &str,
        animated: bool,
        sound_id: Option<&str>,
    ) -> CustomEmoji {
        let id = new_id();
        ok(self.c.execute(
            "INSERT INTO server_emojis (id, server_id, user_id, name, attachment_id, animated, sound_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            params![id, server_id, user_id, name, attachment_id, animated as i64, sound_id, now_iso()],
        ));
        self.custom_emoji(&id).unwrap()
    }

    pub fn rename_emoji(&self, id: &str, name: &str) {
        ok(self
            .c
            .execute("UPDATE server_emojis SET name = ? WHERE id = ?", [name, id]));
    }

    pub fn set_emoji_sound(&self, id: &str, sound_id: Option<&str>) {
        ok(self.c.execute(
            "UPDATE server_emojis SET sound_id = ? WHERE id = ?",
            params![sound_id, id],
        ));
    }

    /// Apaga o emoji (os arquivos saem do disco na próxima limpeza de anexos).
    pub fn delete_emoji(&self, id: &str) {
        ok(self
            .c
            .execute("DELETE FROM server_emojis WHERE id = ?", [id]));
    }
}

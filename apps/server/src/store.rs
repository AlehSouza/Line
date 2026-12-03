//! Camada de acesso a dados. Todo SQL do app mora aqui.
//!
//! O banco fica atrás de um `Mutex`: cada requisição pega a conexão (`store.q()`),
//! faz o que precisa e solta. Para uso pessoal isso é mais que suficiente e evita
//! qualquer problema de concorrência no SQLite.
use crate::ids::{new_id, new_invite_code, now_iso, random_color};
use crate::model::*;
use crate::perms;
use crate::presence::PresenceTracker;
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, Row, params, params_from_iter};
use std::collections::HashSet;
use std::sync::{Mutex, MutexGuard};

pub mod activity;
pub mod admin;
pub mod events;
pub mod forward;
pub mod notify;
pub mod onboarding;
pub mod profile;
pub mod patch_notes;
pub mod saved;
pub mod scheduled;
pub mod sounds;
pub mod emojis;
pub mod emails;
pub mod stickers;
pub mod stats;
pub use admin::{BAN_FOREVER, NewReport};
pub use patch_notes::NEWS_BASE;

pub struct Store {
    conn: Mutex<Connection>,
    pub presence: Mutex<PresenceTracker>,
}

impl Store {
    pub fn new(conn: Connection) -> Self {
        Self {
            conn: Mutex::new(conn),
            presence: Mutex::new(PresenceTracker::default()),
        }
    }

    /// Pega a conexão. Não segure o retorno durante um `.await`.
    pub fn q(&self) -> Q<'_> {
        Q {
            c: lock(&self.conn),
            presence: &self.presence,
        }
    }
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Erro de SQL aqui é bug (o esquema é nosso); vira 500 no handler.
fn ok<T>(r: rusqlite::Result<T>) -> T {
    r.unwrap_or_else(|e| panic!("erro no banco: {e}"))
}

pub struct UserRow {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub password_hash: String,
    pub avatar_color: String,
    pub bio: String,
    pub custom_status: Option<String>,
    pub status: String,
    /// Até quando o status escolhido vale (ISO); None = para sempre.
    pub status_until: Option<String>,
    pub created_at: String,
    /// Só vem nas consultas da própria tabela users (as junções não trazem).
    pub email: Option<String>,
    pub email_verified: bool,
    pub avatar_id: Option<String>,
    pub banner_id: Option<String>,
    pub pronouns: String,
    pub thought: Option<String>,
    /// Bot de música: o servidor a que ele pertence.
    pub bot_server_id: Option<String>,
    /// Servidor cuja tag a pessoa exibe.
    pub tag_server_id: Option<String>,
    pub bot_name_color: Option<String>,
    pub bot_tag_color: Option<String>,
    pub bot_tag_text: String,
    pub bot_ring_color: Option<String>,
    pub bot_now_playing: Option<String>,
    pub bot_command_notes: Option<String>,
    pub bot_audio: Option<String>,
    /// Estilo do nome exibido (JSON: font, effect, colors).
    pub name_style: Option<String>,
    /// Só vem nas consultas da própria tabela users.
    pub birth_date: Option<String>,
    pub blur_sensitive: bool,
    /// Conta oficial do Line (só manda avisos).
    pub official: bool,
}

/// Id fixo da conta oficial do Line (criada na migração).
pub const OFFICIAL_ID: &str = "line-oficial";

impl UserRow {
    fn from_row(r: &Row) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get("id")?,
            username: r.get("username")?,
            display_name: r.get("display_name")?,
            password_hash: r.get("password_hash")?,
            avatar_color: r.get("avatar_color")?,
            bio: r.get("bio")?,
            custom_status: r.get("custom_status")?,
            status: r.get("status")?,
            status_until: r.get("status_until").unwrap_or(None),
            created_at: r.get("created_at")?,
            email: r.get::<_, Option<String>>("email").unwrap_or(None),
            email_verified: r.get::<_, i64>("email_verified").unwrap_or(0) != 0,
            avatar_id: r.get("avatar_id").unwrap_or(None),
            banner_id: r.get("banner_id").unwrap_or(None),
            pronouns: r.get("pronouns").unwrap_or_default(),
            thought: r.get("thought").unwrap_or(None),
            bot_server_id: r.get("bot_server_id").unwrap_or(None),
            tag_server_id: r.get("tag_server_id").unwrap_or(None),
            bot_name_color: r.get("bot_name_color").unwrap_or(None),
            bot_tag_color: r.get("bot_tag_color").unwrap_or(None),
            bot_tag_text: r.get("bot_tag_text").unwrap_or_else(|_| "BOT".into()),
            bot_ring_color: r.get("bot_ring_color").unwrap_or(None),
            bot_now_playing: r.get("bot_now_playing").unwrap_or(None),
            bot_command_notes: r.get("bot_command_notes").unwrap_or(None),
            bot_audio: r.get("bot_audio").unwrap_or(None),
            name_style: r.get("name_style").unwrap_or(None),
            birth_date: r.get("birth_date").unwrap_or(None),
            blur_sensitive: r.get::<_, i64>("blur_sensitive").unwrap_or(1) != 0,
            official: r.get::<_, i64>("official").unwrap_or(0) != 0,
        })
    }
}

const USER_COLS: &str = "u.id, u.username, u.display_name, u.password_hash, u.avatar_color, u.bio, u.custom_status, u.status, u.created_at, u.avatar_id, u.banner_id, u.pronouns, u.thought, u.bot_server_id, u.tag_server_id, u.bot_name_color, u.bot_tag_color, u.bot_tag_text, u.bot_ring_color, u.bot_now_playing, u.bot_command_notes, u.bot_audio, u.name_style, u.official";
/// Canais base: (tipo, nome, descrição), na ordem em que aparecem.
pub const BASE_CHANNELS: [(&str, &str, &str); 4] = [
    ("rules", "Regras", "As regras do servidor."),
    (
        "announcements",
        "Anúncios",
        "Novidades e avisos importantes.",
    ),
    ("events", "Eventos", "O que vem por aí no servidor."),
    (
        "activity",
        "Atividades",
        "Quem está jogando agora e o que rolou nas últimas 24 h.",
    ),
];

const SERVER_SELECT: &str =
    "SELECT s.*, (SELECT COUNT(*) FROM members m WHERE m.server_id = s.id) AS member_count,
  (SELECT filename FROM attachments a WHERE a.id = s.icon_id) AS icon_filename,
  (SELECT filename FROM attachments a WHERE a.id = s.banner_id) AS banner_filename
  FROM servers s";

/// URL pública de uma imagem do servidor (ícone/banner), se ainda existir.
fn image_url(r: &Row, id_col: &str, name_col: &str) -> Option<String> {
    let id: Option<String> = r.get(id_col).ok().flatten();
    let name: Option<String> = r.get(name_col).ok().flatten();
    Some(format!("/api/attachments/{}/{}", id?, url_segment(&name?)))
}

fn message_select() -> String {
    format!(
        "SELECT {USER_COLS}, m.id AS m_id, m.channel_id, m.author_id, m.content, m.created_at AS m_created_at, m.edited_at,
                m.mention_everyone, m.mention_roles, m.requires, m.pinned_at, m.pinned_until, m.pinned_by, m.deleted_at, m.forwarded_from
         FROM messages m JOIN users u ON u.id = m.author_id"
    )
}

fn server_from_row(r: &Row) -> rusqlite::Result<Server> {
    Ok(Server {
        id: r.get("id")?,
        name: r.get("name")?,
        description: r.get("description")?,
        icon_color: r.get("icon_color")?,
        tag: r.get("tag").unwrap_or_default(),
        tag_icon: r.get("tag_icon").unwrap_or_default(),
        tag_style: r
            .get::<_, String>("tag_style")
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or(serde_json::Value::Null),
        icon_url: image_url(r, "icon_id", "icon_filename"),
        banner_url: image_url(r, "banner_id", "banner_filename"),
        owner_id: r.get("owner_id")?,
        is_public: r.get::<_, i64>("is_public")? != 0,
        invite_code: r.get("invite_code")?,
        member_count: r.get("member_count")?,
        created_at: r.get("created_at")?,
        suspended: r
            .get::<_, Option<String>>("suspended_at")
            .ok()
            .flatten()
            .is_some(),
        show_owner_badge: r.get::<_, i64>("show_owner_badge").unwrap_or(1) != 0,
        nsfw_level: r.get("nsfw_level").unwrap_or_else(|_| "moderate".into()),
        rating: r.get::<_, Option<String>>("rating").unwrap_or(None),
    })
}

fn category_from_row(r: &Row) -> rusqlite::Result<Category> {
    Ok(Category {
        id: r.get("id")?,
        server_id: r.get("server_id")?,
        name: r.get("name")?,
        position: r.get("position")?,
        is_private: r.get::<_, i64>("is_private")? != 0,
        base: r.get::<_, i64>("base").unwrap_or(0) != 0,
    })
}

struct ChannelRow {
    id: String,
    kind: String,
    server_id: Option<String>,
    category_id: Option<String>,
    name: String,
    topic: String,
    position: i64,
    owner_id: Option<String>,
    last_message_at: Option<String>,
    parent_id: Option<String>,
    thread_message_id: Option<String>,
    thread_attachment_id: Option<String>,
    is_private: bool,
    interact_restricted: bool,
    base: String,
    nsfw: bool,
    rating: Option<String>,
    look: Option<serde_json::Value>,
    user_limit: u32,
    forum_tags: Option<String>,
    tag_ids: String,
    stage: bool,
}

fn channel_row(r: &Row) -> rusqlite::Result<ChannelRow> {
    Ok(ChannelRow {
        id: r.get("id")?,
        kind: r.get("type")?,
        server_id: r.get("server_id")?,
        category_id: r.get("category_id")?,
        name: r.get("name")?,
        topic: r.get("topic")?,
        position: r.get("position")?,
        owner_id: r.get("owner_id")?,
        last_message_at: r.get("last_message_at")?,
        parent_id: r.get("parent_id")?,
        thread_message_id: r.get("thread_message_id")?,
        thread_attachment_id: r
            .get::<_, Option<String>>("thread_attachment_id")
            .unwrap_or(None),
        is_private: r.get::<_, i64>("is_private")? != 0,
        interact_restricted: r.get::<_, i64>("interact_restricted")? != 0,
        base: r.get("base").unwrap_or_default(),
        nsfw: r.get::<_, i64>("nsfw").unwrap_or(0) != 0,
        rating: r.get::<_, Option<String>>("rating").unwrap_or(None),
        look: r
            .get::<_, Option<String>>("look")
            .unwrap_or(None)
            .and_then(|s| serde_json::from_str(&s).ok())
            .filter(|v: &serde_json::Value| v.is_object()),
        user_limit: r.get::<_, i64>("user_limit").unwrap_or(0).clamp(0, 99) as u32,
        forum_tags: r.get::<_, Option<String>>("forum_tags").unwrap_or(None),
        tag_ids: r.get::<_, String>("tag_ids").unwrap_or_default(),
        stage: r.get::<_, i64>("stage").unwrap_or(0) != 0,
    })
}

fn attachment_from_row(r: &Row) -> rusqlite::Result<Attachment> {
    let id: String = r.get("id")?;
    let filename: String = r.get("filename")?;
    Ok(Attachment {
        url: format!("/api/attachments/{id}/{}", url_segment(&filename)),
        id,
        filename,
        content_type: r.get("content_type")?,
        size: r.get("size")?,
        spoiler: r.get::<_, i64>("spoiler").unwrap_or(0) != 0,
        nsfw: r.get::<_, i64>("nsfw").unwrap_or(0) != 0,
        nsfw_locked: r.get::<_, i64>("nsfw_locked").unwrap_or(0) != 0,
        width: r.get::<_, Option<i64>>("width").unwrap_or(None),
        height: r.get::<_, Option<i64>>("height").unwrap_or(None),
        preview: r.get::<_, Option<String>>("preview").unwrap_or(None).filter(|p| !p.is_empty()),
        reactions: Vec::new(),
    })
}

/// Codifica o nome do arquivo para caber num caminho de URL.
fn url_segment(name: &str) -> String {
    name.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[derive(Default)]
pub struct ProfilePatch {
    pub display_name: Option<String>,
    pub bio: Option<String>,
    pub avatar_color: Option<String>,
    pub custom_status: Option<Option<String>>,
    pub status: Option<String>,
    /// Junto com `status`: até quando ele vale (None = para sempre).
    pub status_until: Option<String>,
    pub pronouns: Option<String>,
    pub thought: Option<Option<String>>,
    pub avatar_id: Option<Option<String>>,
    pub banner_id: Option<Option<String>>,
    pub tag_server_id: Option<Option<String>>,
    pub bot_name_color: Option<Option<String>>,
    pub bot_tag_color: Option<Option<String>>,
    pub bot_tag_text: Option<String>,
    pub bot_ring_color: Option<Option<String>>,
    pub bot_now_playing: Option<Option<String>>,
    /// JSON já validado dos avisos por comando (None = não mexe).
    pub bot_command_notes: Option<String>,
    /// JSON já validado do som da música do agente (None = não mexe).
    pub bot_audio: Option<String>,
}

#[derive(Default)]
pub struct ServerPatch {
    pub name: Option<String>,
    pub description: Option<String>,
    pub is_public: Option<bool>,
    pub icon_color: Option<String>,
    pub tag: Option<String>,
    pub tag_icon: Option<String>,
    pub tag_style: Option<String>,
    pub icon_id: Option<Option<String>>,
    pub banner_id: Option<Option<String>>,
}

#[derive(Default)]
pub struct RolePatch {
    pub name: Option<String>,
    pub color: Option<Option<String>>,
    pub permissions: Option<i64>,
    pub mentionable: Option<bool>,
    pub hoist: Option<bool>,
}

#[derive(Default)]
pub struct ChannelPatch {
    pub name: Option<String>,
    pub topic: Option<String>,
    pub category_id: Option<Option<String>>,
    pub position: Option<i64>,
}

/// Quem vê e quem interage num canal de servidor (edição pelo modal "Editar canal").
pub struct ChannelAccess {
    /// Some = canal privado com essas pessoas / cargos.
    pub private: Option<(Vec<String>, Vec<String>)>,
    /// Some = só essas pessoas / cargos mandam mensagem (texto) ou falam (voz).
    pub interact: Option<(Vec<String>, Vec<String>)>,
}

pub enum SearchScope {
    Server(String),
    Channel(String),
}

#[derive(Default)]
pub struct SearchFilter {
    pub text: String,
    pub author_id: Option<String>,
    pub channel_id: Option<String>,
    pub mentions: Option<String>,
    pub has: Option<String>,
    /// Só mensagens a partir deste instante (mesmo formato do `created_at`).
    pub after: Option<String>,
    /// Só mensagens antes deste instante.
    pub before: Option<String>,
    /// Mais antigas primeiro.
    pub oldest_first: bool,
    /// Canais privados que quem busca não enxerga.
    pub hidden: Vec<String>,
}

pub enum FriendRequest {
    Created,
    Accepted,
    Exists,
    /// Uma das duas pessoas bloqueou a outra.
    Blocked,
}

pub struct Q<'a> {
    c: MutexGuard<'a, Connection>,
    presence: &'a Mutex<PresenceTracker>,
}

impl Q<'_> {
    pub fn ids(&self, sql: &str, p: impl rusqlite::Params) -> Vec<String> {
        let mut st = ok(self.c.prepare_cached(sql));
        ok(ok(st.query_map(p, |r| r.get::<_, String>(0))).collect())
    }

    fn tx<T>(&self, f: impl FnOnce() -> T) -> T {
        ok(self.c.execute_batch("BEGIN"));
        let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
        match out {
            Ok(v) => {
                ok(self.c.execute_batch("COMMIT"));
                v
            }
            Err(e) => {
                let _ = self.c.execute_batch("ROLLBACK");
                std::panic::resume_unwind(e)
            }
        }
    }

    // ---------- usuários ----------

    pub fn user_row(&self, id: &str) -> Option<UserRow> {
        ok(self
            .c
            .query_row("SELECT * FROM users WHERE id = ?", [id], UserRow::from_row)
            .optional())
    }

    pub fn user_by_username(&self, username: &str) -> Option<UserRow> {
        ok(self
            .c
            .query_row(
                "SELECT * FROM users WHERE username = ?",
                [username],
                UserRow::from_row,
            )
            .optional())
    }

    pub fn presence_of(&self, user_id: &str, status: &str) -> &'static str {
        lock(self.presence).resolve(user_id, status)
    }

    pub fn to_public_user(&self, row: &UserRow) -> PublicUser {
        // O agente (bot de música) fica online, a não ser que o dono escolha outro status para ele.
        let presence = if row.official {
            "online"
        } else if row.bot_server_id.is_some() {
            match row.status.as_str() {
                "idle" => "idle",
                "dnd" => "dnd",
                "invisible" => "offline",
                _ => "online",
            }
        } else {
            self.presence_of(&row.id, &row.status)
        };
        PublicUser {
            id: row.id.clone(),
            username: row.username.clone(),
            display_name: row.display_name.clone(),
            avatar_color: row.avatar_color.clone(),
            bio: row.bio.clone(),
            // Quem está invisível/offline não exibe status personalizado.
            custom_status: if presence == "offline" {
                None
            } else {
                row.custom_status.clone()
            },
            presence,
            avatar_url: row
                .avatar_id
                .as_deref()
                .map(|id| self.profile_image_url(id)),
            banner_url: row
                .banner_id
                .as_deref()
                .map(|id| self.profile_image_url(id)),
            pronouns: row.pronouns.clone(),
            thought: if presence == "offline" {
                None
            } else {
                row.thought.clone()
            },
            bot: row.bot_server_id.is_some(),
            tag: row
                .tag_server_id
                .as_deref()
                .and_then(|s| self.user_tag(&row.id, s)),
            bot_style: row.bot_server_id.as_ref().map(|_| BotStyle {
                name_color: row.bot_name_color.clone(),
                tag_color: row.bot_tag_color.clone(),
                tag_text: row.bot_tag_text.clone(),
                ring_color: row.bot_ring_color.clone(),
                now_playing: row.bot_now_playing.clone(),
                command_notes: row
                    .bot_command_notes
                    .as_deref()
                    .and_then(|s| serde_json::from_str(s).ok())
                    .unwrap_or_else(|| serde_json::json!({})),
                audio: row
                    .bot_audio
                    .as_deref()
                    .and_then(|s| serde_json::from_str(s).ok())
                    .unwrap_or_else(|| serde_json::json!({})),
            }),
            name_style: row
                .name_style
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok()),
            official: row.official,
        }
    }

    /// A tag do servidor, se ele ainda tem uma e a pessoa ainda é membro.
    fn user_tag(&self, user_id: &str, server_id: &str) -> Option<UserTag> {
        if !self.is_member(server_id, user_id) {
            return None;
        }
        let s = self.server(server_id).filter(|s| !s.tag.is_empty())?;
        Some(UserTag {
            server_id: s.id,
            text: s.tag,
            icon: (!s.tag_icon.is_empty()).then_some(s.tag_icon),
            icon_url: s.icon_url,
            style: s.tag_style,
        })
    }

    /// Quem exibe a tag deste servidor (para avisar quando ela muda).
    pub fn tag_users(&self, server_id: &str) -> Vec<String> {
        self.ids("SELECT id FROM users WHERE tag_server_id = ?", [server_id])
    }

    pub(crate) fn profile_image_url(&self, attachment_id: &str) -> String {
        self.attachment(attachment_id)
            .map(|a| a.url)
            .unwrap_or_default()
    }

    /// Imagem enviada por esta pessoa que pode virar foto ou banner do perfil.
    pub fn own_image(&self, user_id: &str, attachment_id: &str) -> bool {
        ok(self
            .c
            .query_row(
                "SELECT 1 FROM attachments WHERE id = ? AND uploader_id = ? AND content_type LIKE 'image/%' AND content_type != 'image/svg+xml'",
                [attachment_id, user_id],
                |_| Ok(()),
            )
            .optional())
        .is_some()
    }

    pub fn to_self_user(&self, row: &UserRow) -> SelfUser {
        let mut public = self.to_public_user(row);
        public.custom_status = row.custom_status.clone();
        SelfUser {
            public,
            status: row.status.clone(),
            status_until: row.status_until.clone(),
            created_at: row.created_at.clone(),
            email: row.email.clone(),
            has_password: !row.password_hash.is_empty() && row.password_hash != "google",
            email_verified: row.email_verified,
            birth_date: row.birth_date.clone(),
            blur_sensitive: row.blur_sensitive,
        }
    }

    pub fn set_birth_date(&self, id: &str, date: Option<&str>) {
        ok(self.c.execute(
            "UPDATE users SET birth_date = ? WHERE id = ?",
            params![date, id],
        ));
    }

    pub fn set_blur_sensitive(&self, id: &str, on: bool) {
        ok(self.c.execute(
            "UPDATE users SET blur_sensitive = ? WHERE id = ?",
            params![on as i64, id],
        ));
    }

    pub fn set_username(&self, id: &str, username: &str) {
        ok(self.c.execute(
            "UPDATE users SET username = ? WHERE id = ?",
            params![username, id],
        ));
    }

    pub fn set_email(&self, id: &str, email: Option<&str>) {
        ok(self.c.execute(
            "UPDATE users SET email = ?, email_verified = 0 WHERE id = ? AND email IS NOT ?",
            params![email, id, email],
        ));
    }

    pub fn email_verified(&self, id: &str) -> bool {
        ok(self
            .c
            .query_row("SELECT email_verified FROM users WHERE id = ?", [id], |r| {
                r.get::<_, i64>(0)
            })
            .optional())
        .is_some_and(|v| v != 0)
    }

    pub fn set_email_verified(&self, id: &str) {
        ok(self
            .c
            .execute("UPDATE users SET email_verified = 1 WHERE id = ?", [id]));
    }

    /// Novo link de confirmação de email (os anteriores da conta deixam de valer).
    pub fn create_email_verification(&self, user_id: &str, email: &str, token_hash: &str, hours: i64) {
        let now = now_iso();
        let expires = (chrono::Utc::now() + chrono::Duration::hours(hours))
            .format("%Y-%m-%dT%H:%M:%S%.3fZ")
            .to_string();
        ok(self.c.execute(
            "UPDATE email_verifications SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
            params![now, user_id],
        ));
        ok(self
            .c
            .execute("DELETE FROM email_verifications WHERE expires_at < ?", [&now]));
        ok(self.c.execute(
            "INSERT INTO email_verifications (token_hash, user_id, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
            params![token_hash, user_id, email, now, expires],
        ));
    }

    /// Já mandou um link de confirmação nos últimos `secs` segundos.
    pub fn email_verification_recent(&self, user_id: &str, secs: i64) -> bool {
        let since = (chrono::Utc::now() - chrono::Duration::seconds(secs))
            .format("%Y-%m-%dT%H:%M:%S%.3fZ")
            .to_string();
        ok(self
            .c
            .query_row(
                "SELECT 1 FROM email_verifications WHERE user_id = ? AND created_at > ? LIMIT 1",
                params![user_id, since],
                |_| Ok(()),
            )
            .optional())
        .is_some()
    }

    /// Usa o link (uma vez só, dentro da validade). Confirma a conta só se o email ainda for o
    /// mesmo para o qual o link foi mandado. Devolve (conta, email).
    pub fn consume_email_verification(&self, token_hash: &str) -> Option<(String, String)> {
        let now = now_iso();
        let row: Option<(String, String)> = ok(self
            .c
            .query_row(
                "SELECT user_id, email FROM email_verifications WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
                params![token_hash, now],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional());
        let (user_id, email) = row?;
        ok(self.c.execute(
            "UPDATE email_verifications SET used_at = ? WHERE token_hash = ?",
            params![now, token_hash],
        ));
        let current = self.user_row(&user_id)?.email?;
        if !current.eq_ignore_ascii_case(&email) {
            return None;
        }
        self.set_email_verified(&user_id);
        Some((user_id, email))
    }

    /// Momento (unix, segundos) a partir do qual os tokens valem. None = conta não existe.
    pub fn sessions_after(&self, id: &str) -> Option<u64> {
        ok(self
            .c
            .query_row("SELECT sessions_after FROM users WHERE id = ?", [id], |r| {
                r.get::<_, i64>(0)
            })
            .optional())
        .map(|v| v.max(0) as u64)
    }

    /// Derruba todas as sessões abertas da conta (tokens emitidos até agora).
    pub fn revoke_sessions(&self, id: &str) {
        let now = jsonwebtoken::get_current_timestamp() as i64;
        ok(self.c.execute(
            "UPDATE users SET sessions_after = ? WHERE id = ?",
            params![now, id],
        ));
    }

    pub fn set_password_hash(&self, id: &str, hash: &str) {
        ok(self.c.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            params![hash, id],
        ));
    }

    pub fn user_by_google(&self, google_id: &str) -> Option<UserRow> {
        ok(self
            .c
            .query_row(
                "SELECT * FROM users WHERE google_id = ?",
                [google_id],
                UserRow::from_row,
            )
            .optional())
    }

    pub fn set_google_id(&self, id: &str, google_id: &str) {
        ok(self.c.execute(
            "UPDATE users SET google_id = ? WHERE id = ?",
            params![google_id, id],
        ));
    }

    pub fn user_by_email(&self, email: &str) -> Option<UserRow> {
        ok(self
            .c
            .query_row(
                "SELECT * FROM users WHERE email = ?",
                [email],
                UserRow::from_row,
            )
            .optional())
    }

    /// Último pedido de recuperação do usuário foi há menos de `secs` segundos?
    pub fn reset_requested_recently(&self, user_id: &str, secs: i64) -> bool {
        let since = (chrono::Utc::now() - chrono::Duration::seconds(secs))
            .format("%Y-%m-%dT%H:%M:%S%.3fZ")
            .to_string();
        ok(self
            .c
            .query_row(
                "SELECT 1 FROM password_resets WHERE user_id = ? AND created_at > ? LIMIT 1",
                params![user_id, since],
                |_| Ok(()),
            )
            .optional())
        .is_some()
    }

    /// Novo token de recuperação (só o hash é guardado). Tokens antigos do usuário deixam de valer.
    pub fn create_password_reset(&self, user_id: &str, token_hash: &str, minutes: i64) {
        let now = now_iso();
        let expires = (chrono::Utc::now() + chrono::Duration::minutes(minutes))
            .format("%Y-%m-%dT%H:%M:%S%.3fZ")
            .to_string();
        ok(self.c.execute(
            "UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
            params![now, user_id],
        ));
        ok(self
            .c
            .execute("DELETE FROM password_resets WHERE expires_at < ?", [&now]));
        ok(self.c.execute(
            "INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            params![token_hash, user_id, now, expires],
        ));
    }

    /// Dono de um token ainda válido (não usado e não expirado).
    pub fn password_reset_user(&self, token_hash: &str) -> Option<String> {
        ok(self
            .c
            .query_row(
                "SELECT user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
                params![token_hash, now_iso()],
                |r| r.get(0),
            )
            .optional())
    }

    /// Gasta o token; devolve false se ele já tinha sido usado ou expirou.
    pub fn consume_password_reset(&self, token_hash: &str) -> bool {
        let now = now_iso();
        ok(self.c.execute(
            "UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
            params![now, token_hash, now],
        )) == 1
    }

    pub fn public_user(&self, id: &str) -> Option<PublicUser> {
        self.user_row(id).map(|r| self.to_public_user(&r))
    }

    /// Volta para Disponível quem tinha um status com duração que já venceu. Devolve os ids.
    pub fn expire_statuses(&self) -> Vec<String> {
        let now = now_iso();
        let ids = self.ids(
            "SELECT id FROM users WHERE status_until IS NOT NULL AND status_until <= ?",
            [&now],
        );
        if !ids.is_empty() {
            ok(self.c.execute(
                "UPDATE users SET status = 'online', status_until = NULL WHERE status_until IS NOT NULL AND status_until <= ?",
                [&now],
            ));
        }
        ids
    }

    pub fn self_user(&self, id: &str) -> Option<SelfUser> {
        self.user_row(id).map(|r| self.to_self_user(&r))
    }

    pub fn user_status(&self, id: &str) -> String {
        self.user_row(id)
            .map(|r| r.status)
            .unwrap_or_else(|| "online".into())
    }

    pub fn email_in_use(&self, email: &str) -> bool {
        ok(self
            .c
            .query_row("SELECT 1 FROM users WHERE email = ?", [email], |_| Ok(()))
            .optional())
        .is_some()
    }

    pub fn create_user(
        &self,
        username: &str,
        email: Option<&str>,
        display_name: &str,
        password_hash: &str,
    ) -> SelfUser {
        let id = new_id();
        ok(self.c.execute(
            "INSERT INTO users (id, username, email, display_name, password_hash, avatar_color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            params![id, username, email, display_name, password_hash, random_color(), now_iso()],
        ));
        self.self_user(&id).unwrap()
    }

    /// Bot de música do servidor (cria na primeira vez). O bool diz se ele acabou de virar membro.
    pub fn music_bot(&self, server_id: &str) -> (String, bool) {
        let existing: Option<String> = ok(self
            .c
            .query_row(
                "SELECT id FROM users WHERE bot_server_id = ?",
                [server_id],
                |r| r.get(0),
            )
            .optional());
        let id = existing.unwrap_or_else(|| {
            let id = new_id();
            let username = format!("musica-{}", &id[id.len().saturating_sub(8)..]).to_lowercase();
            ok(self.c.execute(
                "INSERT INTO users (id, username, display_name, password_hash, avatar_color, bio, created_at, bot_server_id)
                 VALUES (?, ?, 'Line Música', '!', '#7c6af2', 'Toco músicas do YouTube no canal de voz. Use /play [link] no chat.', ?, ?)",
                params![id, username, now_iso(), server_id],
            ));
            id
        });
        let joined = !self.is_member(server_id, &id);
        if joined {
            self.add_member(server_id, &id);
        }
        (id, joined)
    }

    /// Agente das chamadas privadas (um só para todas as conversas; cria na primeira vez).
    /// Fica marcado com `bot_server_id = 'dm'`, que não é id de nenhum servidor.
    pub fn dm_agent(&self) -> String {
        let existing: Option<String> = ok(self
            .c
            .query_row("SELECT id FROM users WHERE bot_server_id = 'dm'", [], |r| {
                r.get(0)
            })
            .optional());
        existing.unwrap_or_else(|| {
            let id = new_id();
            let username = format!("agente-{}", &id[id.len().saturating_sub(8)..]).to_lowercase();
            ok(self.c.execute(
                "INSERT INTO users (id, username, display_name, password_hash, avatar_color, bio, created_at, bot_server_id)
                 VALUES (?, ?, 'Agente', '!', '#7c6af2', 'Toco músicas do YouTube nas chamadas privadas. Use /play [link] na conversa.', ?, 'dm')",
                params![id, username, now_iso()],
            ));
            id
        })
    }

    /// Mensagem do bot de música quando a fila acaba ('' = a padrão).
    pub fn music_idle_message(&self, server_id: &str) -> String {
        ok(self
            .c
            .query_row(
                "SELECT music_idle_message FROM servers WHERE id = ?",
                [server_id],
                |r| r.get::<_, String>(0),
            )
            .optional())
        .unwrap_or_default()
    }

    /// Respostas inteligentes do agente: lista JSON [{"q": pergunta, "a": resposta}].
    pub fn bot_replies(&self, server_id: &str) -> serde_json::Value {
        ok(self
            .c
            .query_row(
                "SELECT bot_replies FROM servers WHERE id = ?",
                [server_id],
                |r| r.get::<_, String>(0),
            )
            .optional())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::json!([]))
    }

    pub fn set_bot_replies(&self, server_id: &str, list: &serde_json::Value) {
        ok(self.c.execute(
            "UPDATE servers SET bot_replies = ? WHERE id = ?",
            params![list.to_string(), server_id],
        ));
    }

    pub fn set_music_idle_message(&self, server_id: &str, message: &str) {
        ok(self.c.execute(
            "UPDATE servers SET music_idle_message = ? WHERE id = ?",
            params![message, server_id],
        ));
    }

    pub fn update_user(&self, id: &str, patch: ProfilePatch) -> SelfUser {
        let mut sets = Vec::new();
        let mut values: Vec<Value> = Vec::new();
        let mut set = |col: &str, v: Value| {
            sets.push(format!("{col} = ?"));
            values.push(v);
        };
        if let Some(v) = patch.display_name {
            set("display_name", v.into());
        }
        if let Some(v) = patch.bio {
            set("bio", v.into());
        }
        if let Some(v) = patch.avatar_color {
            set("avatar_color", v.into());
        }
        if let Some(v) = patch.custom_status {
            set(
                "custom_status",
                v.filter(|s| !s.is_empty())
                    .map(Value::from)
                    .unwrap_or(Value::Null),
            );
        }
        if let Some(v) = patch.status {
            set("status", v.into());
            set(
                "status_until",
                patch.status_until.map(Value::from).unwrap_or(Value::Null),
            );
        }
        if let Some(v) = patch.pronouns {
            set("pronouns", v.into());
        }
        let opt = |v: Option<String>| {
            v.filter(|s| !s.is_empty())
                .map(Value::from)
                .unwrap_or(Value::Null)
        };
        if let Some(v) = patch.thought {
            set("thought", opt(v));
        }
        if let Some(v) = patch.avatar_id {
            set("avatar_id", opt(v));
        }
        if let Some(v) = patch.banner_id {
            set("banner_id", opt(v));
        }
        if let Some(v) = patch.tag_server_id {
            set("tag_server_id", opt(v));
        }
        if let Some(v) = patch.bot_name_color {
            set("bot_name_color", opt(v));
        }
        if let Some(v) = patch.bot_tag_color {
            set("bot_tag_color", opt(v));
        }
        if let Some(v) = patch.bot_tag_text {
            set("bot_tag_text", v.into());
        }
        if let Some(v) = patch.bot_ring_color {
            set("bot_ring_color", opt(v));
        }
        if let Some(v) = patch.bot_now_playing {
            // "" fica salvo (desligado); null volta ao padrão.
            set("bot_now_playing", v.map(Value::from).unwrap_or(Value::Null));
        }
        if let Some(v) = patch.bot_command_notes {
            set("bot_command_notes", v.into());
        }
        if let Some(v) = patch.bot_audio {
            set("bot_audio", v.into());
        }
        if !sets.is_empty() {
            values.push(id.to_string().into());
            ok(self.c.execute(
                &format!("UPDATE users SET {} WHERE id = ?", sets.join(", ")),
                params_from_iter(values),
            ));
        }
        self.self_user(id).unwrap()
    }

    /// Quem recebe presença e status personalizado: como `audience_of`, mas pedido de amizade
    /// pendente não conta (só amizade aceita).
    pub fn presence_audience_of(&self, user_id: &str) -> Vec<String> {
        self.ids(
            "SELECT m2.user_id AS id FROM members m1 JOIN members m2 ON m1.server_id = m2.server_id WHERE m1.user_id = ?1
             UNION
             SELECT r2.user_id FROM channel_recipients r1 JOIN channel_recipients r2 ON r1.channel_id = r2.channel_id WHERE r1.user_id = ?1
             UNION
             SELECT addressee_id FROM friendships WHERE requester_id = ?1 AND status = 'accepted'
             UNION
             SELECT requester_id FROM friendships WHERE addressee_id = ?1 AND status = 'accepted'",
            [user_id],
        )
        .into_iter()
        .filter(|id| id != user_id)
        .collect()
    }

    /// Todo mundo que deve ser avisado quando a presença/perfil deste usuário mudar:
    /// membros de servidores em comum, participantes de DMs e amigos/pedidos.
    pub fn audience_of(&self, user_id: &str) -> Vec<String> {
        self.ids(
            "SELECT m2.user_id AS id FROM members m1 JOIN members m2 ON m1.server_id = m2.server_id WHERE m1.user_id = ?1
             UNION
             SELECT r2.user_id FROM channel_recipients r1 JOIN channel_recipients r2 ON r1.channel_id = r2.channel_id WHERE r1.user_id = ?1
             UNION
             SELECT addressee_id FROM friendships WHERE requester_id = ?1 AND status != 'blocked'
             UNION
             SELECT requester_id FROM friendships WHERE addressee_id = ?1 AND status != 'blocked'",
            [user_id],
        )
        .into_iter()
        .filter(|id| id != user_id)
        .collect()
    }

    // ---------- servidores ----------

    pub fn server(&self, id: &str) -> Option<Server> {
        ok(self
            .c
            .query_row(
                &format!("{SERVER_SELECT} WHERE s.id = ?"),
                [id],
                server_from_row,
            )
            .optional())
    }

    pub fn server_by_invite(&self, code: &str) -> Option<Server> {
        ok(self
            .c
            .query_row(
                &format!("{SERVER_SELECT} WHERE s.invite_code = ?"),
                [code],
                server_from_row,
            )
            .optional())
    }

    pub fn servers_of(&self, user_id: &str) -> Vec<Server> {
        let list: Vec<Server> = {
            let mut st = ok(self.c.prepare_cached(&format!(
                "{SERVER_SELECT} JOIN members me ON me.server_id = s.id AND me.user_id = ? ORDER BY me.rail_position IS NULL, me.rail_position, me.joined_at"
            )));
            ok(ok(st.query_map([user_id], server_from_row)).collect())
        };
        list.into_iter()
            .map(|s| self.for_viewer(s, user_id))
            .collect()
    }

    /// Esconde o código de convite de quem não tem "Criar convite".
    pub fn for_viewer(&self, mut server: Server, viewer: &str) -> Server {
        if !perms::has(self.permissions(&server.id, viewer), perms::CREATE_INVITE) {
            server.invite_code = String::new();
        }
        server
    }

    pub fn server_ids_of(&self, user_id: &str) -> Vec<String> {
        self.ids("SELECT server_id FROM members WHERE user_id = ?", [user_id])
    }

    /// Servidores públicos em que a pessoa ainda não está. Some o que tem classificação acima
    /// da idade dela (sem data de nascimento, some o 18) e todo servidor sem classificação.
    pub fn discover_servers(&self, user_id: &str, query: &str, age: Option<i32>) -> Vec<Server> {
        let like = format!("%{query}%");
        let mut st = ok(self.c.prepare_cached(&format!(
            "{SERVER_SELECT}
             WHERE s.is_public = 1 AND s.suspended_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM members m WHERE m.server_id = s.id AND m.user_id = ?1)
               AND (s.name LIKE ?2 OR s.description LIKE ?2)
             ORDER BY member_count DESC, s.created_at DESC LIMIT 50"
        )));
        let list: Vec<Server> =
            ok(ok(st.query_map(params![user_id, like], server_from_row)).collect());
        list.into_iter()
            .filter(|s| s.rating.is_some() && crate::validate::rating_allows(s.rating.as_deref(), age))
            .map(|s| Server {
                invite_code: String::new(),
                ..s
            })
            .collect()
    }

    pub fn create_server(
        &self,
        owner_id: &str,
        name: &str,
        description: &str,
        is_public: bool,
        rating: Option<&str>,
    ) -> Server {
        let id = new_id();
        self.tx(|| {
            ok(self.c.execute(
                "INSERT INTO servers (id, name, description, icon_color, owner_id, is_public, invite_code, created_at, rating)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![id, name, description, random_color(), owner_id, is_public as i64, new_invite_code(), now_iso(), rating],
            ));
            ok(self.c.execute(
                "INSERT INTO roles (id, server_id, name, permissions, position, created_at) VALUES (?, ?, '@everyone', ?, 0, ?)",
                params![id, id, perms::DEFAULT_EVERYONE, now_iso()],
            ));
            self.add_member(&id, owner_id);
            let text = self.create_category(&id, "Canais de texto");
            let voice = self.create_category(&id, "Canais de voz");
            self.create_channel(&id, "geral", "text", Some(&text.id), "Bem-vindo ao servidor!");
            self.create_channel(&id, "Geral", "voice", Some(&voice.id), "");
            self.ensure_base_channels(&id);
        });
        self.server(&id).unwrap()
    }

    pub fn update_server(&self, id: &str, patch: ServerPatch) -> Server {
        let s = self.server(id).unwrap();
        ok(self.c.execute(
            "UPDATE servers SET name = ?, description = ?, is_public = ?, icon_color = ?, tag = ? WHERE id = ?",
            params![
                patch.name.unwrap_or(s.name),
                patch.description.unwrap_or(s.description),
                patch.is_public.unwrap_or(s.is_public) as i64,
                patch.icon_color.unwrap_or(s.icon_color),
                patch.tag.unwrap_or(s.tag),
                id
            ],
        ));
        if let Some(v) = patch.tag_icon {
            ok(self.c.execute(
                "UPDATE servers SET tag_icon = ? WHERE id = ?",
                params![v, id],
            ));
        }
        if let Some(v) = patch.tag_style {
            ok(self.c.execute(
                "UPDATE servers SET tag_style = ? WHERE id = ?",
                params![v, id],
            ));
        }
        if let Some(v) = patch.icon_id {
            ok(self.c.execute(
                "UPDATE servers SET icon_id = ? WHERE id = ?",
                params![v, id],
            ));
        }
        if let Some(v) = patch.banner_id {
            ok(self.c.execute(
                "UPDATE servers SET banner_id = ? WHERE id = ?",
                params![v, id],
            ));
        }
        self.server(id).unwrap()
    }

    pub fn reset_invite(&self, id: &str) -> Server {
        ok(self.c.execute(
            "UPDATE servers SET invite_code = ? WHERE id = ?",
            params![new_invite_code(), id],
        ));
        self.server(id).unwrap()
    }

    pub fn delete_server(&self, id: &str) {
        ok(self.c.execute("DELETE FROM servers WHERE id = ?", [id]));
        ok(self.c.execute("DELETE FROM voice_sessions WHERE server_id = ?", [id]));
    }

    // ---------- membros ----------

    pub fn is_member(&self, server_id: &str, user_id: &str) -> bool {
        ok(self
            .c
            .query_row(
                "SELECT 1 FROM members WHERE server_id = ? AND user_id = ?",
                [server_id, user_id],
                |_| Ok(()),
            )
            .optional())
        .is_some()
    }

    /// Grava a ordem dos servidores na barra lateral desta pessoa (os que faltarem vão para o fim).
    pub fn reorder_my_servers(&self, user_id: &str, server_ids: &[String]) {
        self.tx(|| {
            ok(self.c.execute(
                "UPDATE members SET rail_position = NULL WHERE user_id = ?",
                [user_id],
            ));
            for (i, id) in server_ids.iter().enumerate() {
                ok(self.c.execute(
                    "UPDATE members SET rail_position = ? WHERE user_id = ? AND server_id = ?",
                    params![i as i64, user_id, id],
                ));
            }
        });
    }

    pub fn add_member(&self, server_id: &str, user_id: &str) -> Member {
        ok(self.c.execute(
            "INSERT OR IGNORE INTO members (server_id, user_id, joined_at) VALUES (?, ?, ?)",
            params![server_id, user_id, now_iso()],
        ));
        if self.c.changes() > 0 {
            self.log_activity("member_join", user_id, Some(server_id));
        }
        self.member(server_id, user_id).unwrap()
    }

    pub fn remove_member(&self, server_id: &str, user_id: &str) {
        ok(self.c.execute(
            "DELETE FROM members WHERE server_id = ? AND user_id = ?",
            [server_id, user_id],
        ));
        if self.c.changes() > 0 {
            self.log_activity("member_leave", user_id, Some(server_id));
        }
    }

    pub fn member(&self, server_id: &str, user_id: &str) -> Option<Member> {
        let row: Option<(Option<String>, String, Option<String>)> = ok(self
            .c
            .query_row(
                "SELECT nickname, joined_at, server_profile FROM members WHERE server_id = ? AND user_id = ?",
                [server_id, user_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional());
        let (nickname, joined_at, profile) = row?;
        Some(Member {
            server_id: server_id.into(),
            user: self.public_user(user_id)?,
            nickname,
            joined_at,
            role_ids: self.member_role_ids(server_id, user_id),
            profile: self.member_profile_json(profile.as_deref()),
        })
    }

    pub fn members(&self, server_id: &str) -> Vec<Member> {
        let mut st = ok(self.c.prepare_cached(&format!(
            "SELECT {USER_COLS}, m.nickname, m.joined_at AS member_joined_at, m.server_profile FROM members m JOIN users u ON u.id = m.user_id
             WHERE m.server_id = ? ORDER BY u.display_name COLLATE NOCASE"
        )));
        let rows: Vec<(UserRow, Option<String>, String, Option<String>)> =
            ok(ok(st.query_map([server_id], |r| {
                Ok((
                    UserRow::from_row(r)?,
                    r.get("nickname")?,
                    r.get("member_joined_at")?,
                    r.get("server_profile")?,
                ))
            }))
            .collect());
        let mut roles: std::collections::HashMap<String, Vec<String>> = Default::default();
        {
            let mut st = ok(self.c.prepare_cached(
                "SELECT mr.user_id, mr.role_id FROM member_roles mr JOIN roles r ON r.id = mr.role_id
                 WHERE mr.server_id = ? ORDER BY r.position DESC",
            ));
            let pairs: Vec<(String, String)> =
                ok(ok(st.query_map([server_id], |r| Ok((r.get(0)?, r.get(1)?)))).collect());
            for (u, r) in pairs {
                roles.entry(u).or_default().push(r);
            }
        }
        rows.into_iter()
            .map(|(u, nickname, joined_at, profile)| Member {
                server_id: server_id.into(),
                role_ids: roles.remove(&u.id).unwrap_or_default(),
                user: self.to_public_user(&u),
                nickname,
                joined_at,
                profile: self.member_profile_json(profile.as_deref()),
            })
            .collect()
    }

    // ---------- categorias ----------

    pub fn category(&self, id: &str) -> Option<Category> {
        ok(self
            .c
            .query_row(
                "SELECT * FROM categories WHERE id = ?",
                [id],
                category_from_row,
            )
            .optional())
    }

    pub fn categories(&self, server_id: &str) -> Vec<Category> {
        let mut st = ok(self
            .c
            .prepare_cached("SELECT * FROM categories WHERE server_id = ? ORDER BY position, id"));
        ok(ok(st.query_map([server_id], category_from_row)).collect())
    }

    pub fn create_category(&self, server_id: &str, name: &str) -> Category {
        self.create_category_ex(server_id, name, None)
    }

    /// `private_roles`: Some(lista) cria uma categoria visível só para esses cargos (e dono/admin).
    pub fn create_category_ex(
        &self,
        server_id: &str,
        name: &str,
        private_roles: Option<&[String]>,
    ) -> Category {
        let id = new_id();
        let n: i64 = ok(self.c.query_row(
            "SELECT COUNT(*) FROM categories WHERE server_id = ?",
            [server_id],
            |r| r.get(0),
        ));
        ok(self.c.execute(
            "INSERT INTO categories (id, server_id, name, position, is_private) VALUES (?, ?, ?, ?, ?)",
            params![id, server_id, name, n, private_roles.is_some() as i64],
        ));
        for role_id in private_roles.unwrap_or_default() {
            ok(self.c.execute(
                "INSERT OR IGNORE INTO category_roles (category_id, role_id) VALUES (?, ?)",
                params![id, role_id],
            ));
        }
        self.category(&id).unwrap()
    }

    /// Quem pode ver a categoria: aberta = todos; privada = dono/admin e quem tem um dos cargos.
    pub fn can_see_category(&self, user_id: &str, category_id: &str) -> bool {
        let Some(cat) = self.category(category_id) else {
            return true;
        };
        if !cat.is_private {
            return true;
        }
        if !self.is_member(&cat.server_id, user_id) {
            return false;
        }
        if perms::has(
            self.permissions(&cat.server_id, user_id),
            perms::ADMINISTRATOR,
        ) {
            return true;
        }
        ok(self
            .c
            .query_row(
                "SELECT 1 FROM category_roles cr JOIN member_roles mr ON mr.role_id = cr.role_id
                 WHERE cr.category_id = ?1 AND mr.user_id = ?2 LIMIT 1",
                [category_id, user_id],
                |_| Ok(()),
            )
            .optional())
        .is_some()
    }

    /// Quem vê a categoria, quando é privada (None = o servidor inteiro).
    pub fn category_audience(&self, category_id: &str) -> Option<Vec<String>> {
        let cat = self.category(category_id).filter(|c| c.is_private)?;
        Some(
            self.ids(
                "SELECT user_id FROM members WHERE server_id = ?",
                [cat.server_id.as_str()],
            )
            .into_iter()
            .filter(|u| self.can_see_category(u, category_id))
            .collect(),
        )
    }

    /// Grava a ordem (posição = índice) das categorias e dos canais e a categoria de cada canal.
    pub fn set_layout(&self, categories: &[String], channels: &[(String, Option<String>)]) {
        for (i, id) in categories.iter().enumerate() {
            ok(self.c.execute(
                "UPDATE categories SET position = ? WHERE id = ?",
                params![i as i64, id],
            ));
        }
        for (i, (id, cat)) in channels.iter().enumerate() {
            ok(self.c.execute(
                "UPDATE channels SET position = ?, category_id = ? WHERE id = ?",
                params![i as i64, cat, id],
            ));
        }
    }

    pub fn rename_category(&self, id: &str, name: &str) -> Category {
        ok(self
            .c
            .execute("UPDATE categories SET name = ? WHERE id = ?", [name, id]));
        self.category(id).unwrap()
    }

    pub fn delete_category(&self, id: &str) {
        ok(self.c.execute("DELETE FROM categories WHERE id = ?", [id]));
    }

    // ---------- canais base ("Notas e Atualizações") ----------

    /// Cria a categoria "Notas e Atualizações" com Regras, Anúncios, Eventos e Atividades,
    /// no topo da lista, se o servidor ainda não tem. Visível para todos por padrão.
    pub fn ensure_base_channels(&self, server_id: &str) {
        let has: bool = ok(self.c.query_row(
            "SELECT EXISTS (SELECT 1 FROM categories WHERE server_id = ? AND base = 1)",
            [server_id],
            |r| r.get(0),
        ));
        if has {
            self.ensure_welcome_channel(server_id);
            return;
        }
        let cat = new_id();
        let top: i64 = ok(self.c.query_row(
            "SELECT COALESCE(MIN(position), 0) - 1 FROM categories WHERE server_id = ?",
            [server_id],
            |r| r.get(0),
        ));
        ok(self.c.execute(
            "INSERT INTO categories (id, server_id, name, position, is_private, base) VALUES (?, ?, 'Notas e Atualizações', ?, 0, 1)",
            params![cat, server_id, top],
        ));
        for (i, (base, name, topic)) in BASE_CHANNELS.iter().enumerate() {
            // Posições altas: dentro da categoria a ordem é essa, e os canais comuns vêm antes na lista crua.
            ok(self.c.execute(
                "INSERT INTO channels (id, type, server_id, category_id, name, topic, position, base, created_at)
                 VALUES (?, 'text', ?, ?, ?, ?, ?, ?, ?)",
                params![new_id(), server_id, cat, name, topic, 1000 + i as i64, base, now_iso()],
            ));
        }
        self.ensure_welcome_channel(server_id);
    }

    /// Servidores que existiam antes dos canais base ganham os seus.
    pub fn ensure_all_base_channels(&self) {
        self.ensure_all_welcome_channels();
        let ids = self.ids(
            "SELECT id FROM servers s WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.server_id = s.id AND c.base = 1)",
            [],
        );
        if ids.is_empty() {
            return;
        }
        self.tx(|| {
            for id in &ids {
                self.ensure_base_channels(id);
            }
        });
    }

    /// Mostra ou esconde a categoria base ou um canal base. Escondido = só dono e
    /// administradores enxergam (vira privado sem ninguém na lista).
    pub fn set_base_visible(&self, table: &str, id: &str, visible: bool) {
        let (main, cond, key, links) = match table {
            "category" => (
                "categories",
                "base = 1",
                "category_id",
                ["category_roles", "category_roles"],
            ),
            _ => (
                "channels",
                "base != ''",
                "channel_id",
                ["channel_recipients", "channel_roles"],
            ),
        };
        ok(self.c.execute(
            &format!("UPDATE {main} SET is_private = ? WHERE id = ? AND {cond}"),
            params![(!visible) as i64, id],
        ));
        for t in links {
            ok(self
                .c
                .execute(&format!("DELETE FROM {t} WHERE {key} = ?"), [id]));
        }
    }

    pub fn set_server_nsfw_level(&self, server_id: &str, level: &str) {
        ok(self.c.execute(
            "UPDATE servers SET nsfw_level = ? WHERE id = ?",
            params![level, server_id],
        ));
    }

    pub fn set_server_rating(&self, server_id: &str, rating: &str) {
        ok(self.c.execute(
            "UPDATE servers SET rating = ? WHERE id = ?",
            params![rating, server_id],
        ));
    }

    /// Classificação do canal ("" = segue o servidor); 18 também liga o aviso de conteúdo sensível.
    pub fn set_channel_rating(&self, channel_id: &str, rating: &str) {
        ok(self.c.execute(
            "UPDATE channels SET rating = ?, nsfw = ? WHERE id = ?",
            params![(!rating.is_empty()).then_some(rating), (rating == "18") as i64, channel_id],
        ));
    }

    /// Fundo da chamada do canal de voz (None = volta ao padrão).
    pub fn set_channel_look(&self, channel_id: &str, look: Option<&serde_json::Value>) {
        ok(self.c.execute(
            "UPDATE channels SET look = ? WHERE id = ?",
            params![look.map(|v| v.to_string()), channel_id],
        ));
    }

    /// Limite de pessoas do canal de voz (0 = sem limite).
    pub fn set_channel_user_limit(&self, channel_id: &str, limit: u32) {
        ok(self.c.execute(
            "UPDATE channels SET user_limit = ? WHERE id = ?",
            params![limit.min(99) as i64, channel_id],
        ));
    }

    /// Liga ou desliga o modo palco do canal de voz.
    pub fn set_channel_stage(&self, channel_id: &str, on: bool) {
        ok(self.c.execute(
            "UPDATE channels SET stage = ? WHERE id = ?",
            params![on as i64, channel_id],
        ));
    }

    pub fn set_channel_nsfw(&self, channel_id: &str, on: bool) {
        ok(self.c.execute(
            "UPDATE channels SET nsfw = ? WHERE id = ?",
            params![on as i64, channel_id],
        ));
    }

    pub fn set_show_owner_badge(&self, server_id: &str, show: bool) {
        ok(self.c.execute(
            "UPDATE servers SET show_owner_badge = ? WHERE id = ?",
            params![show as i64, server_id],
        ));
    }

    // ---------- canais ----------

    fn to_channel(&self, row: ChannelRow) -> Channel {
        let is_dm = row.kind == "dm" || row.kind == "group_dm";
        let is_thread = row.kind == "thread";
        let in_server = row.server_id.is_some() && !is_thread;
        let private = (in_server && row.is_private).then(|| {
            (
                self.ids(
                    "SELECT user_id FROM channel_recipients WHERE channel_id = ?",
                    [&row.id],
                ),
                self.ids(
                    "SELECT role_id FROM channel_roles WHERE channel_id = ?",
                    [&row.id],
                ),
            )
        });
        let interact = (in_server && row.interact_restricted).then(|| {
            (
                self.ids(
                    "SELECT target_id FROM channel_interact WHERE channel_id = ? AND kind = 'user'",
                    [&row.id],
                ),
                self.ids(
                    "SELECT target_id FROM channel_interact WHERE channel_id = ? AND kind = 'role'",
                    [&row.id],
                ),
            )
        });
        let (member_ids, role_ids) = private.unzip();
        let (interact_member_ids, interact_role_ids) = interact.unzip();
        let forum_tags = (row.kind == "forum").then(|| {
            row.forum_tags
                .as_deref()
                .and_then(|s| serde_json::from_str::<Vec<ForumTag>>(s).ok())
                .unwrap_or_default()
        });
        let tag_ids: Vec<String> = if is_thread {
            row.tag_ids.split(',').filter(|t| !t.is_empty()).map(String::from).collect()
        } else {
            Vec::new()
        };
        Channel {
            forum_tags,
            tag_ids,
            member_ids,
            role_ids,
            interact_restricted: row.interact_restricted,
            nsfw: row.nsfw,
            rating: row.rating,
            look: row.look,
            user_limit: row.user_limit,
            stage: row.stage && row.kind == "voice",
            base: row.base,
            interact_member_ids,
            interact_role_ids,
            recipients: is_dm.then(|| self.recipients(&row.id)),
            message_count: is_thread.then(|| self.message_count(&row.id)),
            owner_id: (is_dm || is_thread).then_some(row.owner_id),
            parent_id: if is_thread { row.parent_id } else { None },
            thread_message_id: is_thread.then_some(row.thread_message_id),
            thread_attachment_id: if is_thread {
                row.thread_attachment_id
            } else {
                None
            },
            id: row.id,
            kind: row.kind,
            server_id: row.server_id,
            category_id: row.category_id,
            name: row.name,
            topic: row.topic,
            position: row.position,
            is_private: row.is_private,
            last_message_at: row.last_message_at,
        }
    }

    fn channel_rows(&self, sql: &str, p: impl rusqlite::Params) -> Vec<Channel> {
        let rows: Vec<ChannelRow> = {
            let mut st = ok(self.c.prepare_cached(sql));
            ok(ok(st.query_map(p, channel_row)).collect())
        };
        rows.into_iter().map(|r| self.to_channel(r)).collect()
    }

    pub fn channel(&self, id: &str) -> Option<Channel> {
        self.channel_rows("SELECT * FROM channels WHERE id = ?", [id])
            .pop()
    }

    pub fn channels(&self, server_id: &str) -> Vec<Channel> {
        self.channel_rows(
            "SELECT * FROM channels WHERE server_id = ? ORDER BY position, id",
            [server_id],
        )
    }

    pub fn create_channel(
        &self,
        server_id: &str,
        name: &str,
        kind: &str,
        category_id: Option<&str>,
        topic: &str,
    ) -> Channel {
        self.create_channel_ex(server_id, name, kind, category_id, topic, None, &[])
    }

    /// `private_members`: Some(lista) cria um canal privado visível só para eles (e o dono).
    pub fn create_channel_ex(
        &self,
        server_id: &str,
        name: &str,
        kind: &str,
        category_id: Option<&str>,
        topic: &str,
        private_members: Option<&[String]>,
        private_roles: &[String],
    ) -> Channel {
        let id = new_id();
        let n: i64 = ok(self.c.query_row(
            "SELECT COUNT(*) FROM channels WHERE server_id = ?",
            [server_id],
            |r| r.get(0),
        ));
        ok(self.c.execute(
            "INSERT INTO channels (id, type, server_id, category_id, name, topic, position, is_private, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![id, kind, server_id, category_id, name, topic, n, private_members.is_some() as i64, now_iso()],
        ));
        for user_id in private_members.unwrap_or_default() {
            ok(self.c.execute(
                "INSERT OR IGNORE INTO channel_recipients (channel_id, user_id) VALUES (?, ?)",
                params![id, user_id],
            ));
        }
        if private_members.is_some() {
            for role_id in private_roles {
                ok(self.c.execute(
                    "INSERT OR IGNORE INTO channel_roles (channel_id, role_id) VALUES (?, ?)",
                    params![id, role_id],
                ));
            }
        }
        self.channel(&id).unwrap()
    }

    pub fn update_channel(&self, id: &str, patch: ChannelPatch) -> Channel {
        let c = self.channel(id).unwrap();
        ok(self.c.execute(
            "UPDATE channels SET name = ?, topic = ?, category_id = ?, position = ? WHERE id = ?",
            params![
                patch.name.unwrap_or(c.name),
                patch.topic.unwrap_or(c.topic),
                patch.category_id.unwrap_or(c.category_id),
                patch.position.unwrap_or(c.position),
                id
            ],
        ));
        self.channel(id).unwrap()
    }

    /// Suspende (Some(agora)) ou reativa (None) um servidor. Os dados ficam guardados.
    pub fn set_server_suspended(&self, id: &str, suspended: bool) {
        let at = suspended.then(now_iso);
        ok(self.c.execute(
            "UPDATE servers SET suspended_at = ? WHERE id = ?",
            params![at, id],
        ));
    }

    /// Troca quem vê (privado) e quem interage no canal. Só para canais de servidor.
    pub fn set_channel_access(&self, id: &str, access: &ChannelAccess) -> Channel {
        ok(self.c.execute(
            "UPDATE channels SET is_private = ?, interact_restricted = ? WHERE id = ?",
            params![
                access.private.is_some() as i64,
                access.interact.is_some() as i64,
                id
            ],
        ));
        ok(self
            .c
            .execute("DELETE FROM channel_recipients WHERE channel_id = ?", [id]));
        ok(self
            .c
            .execute("DELETE FROM channel_roles WHERE channel_id = ?", [id]));
        ok(self
            .c
            .execute("DELETE FROM channel_interact WHERE channel_id = ?", [id]));
        if let Some((users, roles)) = &access.private {
            for u in users {
                ok(self.c.execute(
                    "INSERT OR IGNORE INTO channel_recipients (channel_id, user_id) VALUES (?, ?)",
                    params![id, u],
                ));
            }
            for r in roles {
                ok(self.c.execute(
                    "INSERT OR IGNORE INTO channel_roles (channel_id, role_id) VALUES (?, ?)",
                    params![id, r],
                ));
            }
        }
        if let Some((users, roles)) = &access.interact {
            for (kind, list) in [("user", users), ("role", roles)] {
                for t in list {
                    ok(self.c.execute(
                        "INSERT OR IGNORE INTO channel_interact (channel_id, kind, target_id) VALUES (?, ?, ?)",
                        params![id, kind, t],
                    ));
                }
            }
        }
        self.channel(id).unwrap()
    }

    /// Permissões de alguém dentro de um canal. Parte das do servidor e aplica as listas do canal:
    /// quem está em "Quem pode ver" (pessoa ou cargo) ganha ver, enviar e entrar/falar; quando o
    /// canal restringe quem interage, quem está na lista ganha enviar/falar e quem não está perde.
    /// Dono e administradores podem tudo. Threads seguem o canal pai. Fora de servidor = tudo.
    pub fn channel_permissions(&self, user_id: &str, channel_id: &str) -> i64 {
        let row: Option<(Option<String>, String, bool, bool, String)> = ok(self
            .c
            .query_row(
                "SELECT r.server_id, r.id, r.is_private, r.interact_restricted, r.base FROM channels r
                 WHERE r.id = (SELECT COALESCE(parent_id, id) FROM channels WHERE id = ?)",
                [channel_id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get::<_, i64>(2)? != 0,
                        r.get::<_, i64>(3)? != 0,
                        r.get(4)?,
                    ))
                },
            )
            .optional());
        if let Some((None, _, _, _, base)) = &row
            && base == NEWS_BASE
        {
            return if self.admin_flag(user_id) {
                perms::ALL & !perms::ADMINISTRATOR
            } else {
                perms::NEWS
            };
        }
        let Some((Some(server_id), root, is_private, restricted, base)) = row else {
            // Na conversa com a conta oficial só dá para ler (e reagir).
            if user_id != OFFICIAL_ID && crate::official::is_official_dm(self, channel_id) {
                return perms::ALL
                    & !(perms::SEND_MESSAGES
                        | perms::ATTACH_FILES
                        | perms::CREATE_POLLS
                        | perms::CONNECT);
            }
            return perms::ALL;
        };
        let mut p = self.permissions(&server_id, user_id);
        if perms::has(p, perms::ADMINISTRATOR) {
            return p;
        }
        if is_private && self.in_view_list(&root, &server_id, user_id) {
            p |= perms::VIEW_CHANNELS | perms::INTERACT | perms::CONNECT;
        }
        if restricted {
            if self.in_interact_list(&root, &server_id, user_id) {
                p |= perms::INTERACT | perms::CONNECT;
            } else {
                p &= !perms::INTERACT;
            }
        }
        // Canais base: Atividades não é chat; Regras/Anúncios/Eventos só para quem pode publicar.
        match base.as_str() {
            "" => p,
            "activity" => p & !perms::INTERACT,
            _ if perms::has(p, perms::POST_NOTES) => p,
            _ => p & !perms::INTERACT,
        }
    }

    /// A pessoa (ou um cargo dela) está em "Quem pode ver" do canal (raiz, não thread).
    fn in_view_list(&self, root: &str, server_id: &str, user_id: &str) -> bool {
        ok(self
            .c
            .query_row(
                "SELECT 1 WHERE EXISTS (SELECT 1 FROM channel_recipients WHERE channel_id = ?1 AND user_id = ?2)
                    OR EXISTS (SELECT 1 FROM channel_roles cr JOIN member_roles mr ON mr.role_id = cr.role_id
                               WHERE cr.channel_id = ?1 AND mr.user_id = ?2)
                    OR EXISTS (SELECT 1 FROM channel_roles WHERE channel_id = ?1 AND role_id = ?3)",
                params![root, user_id, server_id],
                |_| Ok(()),
            )
            .optional())
        .is_some()
    }

    /// A pessoa (ou um cargo dela, ou o @everyone) está em "Quem pode enviar mensagens / falar".
    fn in_interact_list(&self, root: &str, server_id: &str, user_id: &str) -> bool {
        ok(self
            .c
            .query_row(
                "SELECT 1 WHERE EXISTS (SELECT 1 FROM channel_interact WHERE channel_id = ?1 AND kind = 'user' AND target_id = ?2)
                    OR EXISTS (SELECT 1 FROM channel_interact ci JOIN member_roles mr ON mr.role_id = ci.target_id
                               WHERE ci.channel_id = ?1 AND ci.kind = 'role' AND mr.user_id = ?2)
                    OR EXISTS (SELECT 1 FROM channel_interact WHERE channel_id = ?1 AND kind = 'role' AND target_id = ?3)",
                params![root, user_id, server_id],
                |_| Ok(()),
            )
            .optional())
        .is_some()
    }

    pub fn delete_channel(&self, id: &str) {
        ok(self.c.execute("DELETE FROM channels WHERE id = ?", [id]));
    }

    /// Quem enxerga o canal. DM: os participantes. Servidor: canal privado só para quem foi
    /// escolhido (pessoa ou cargo); canal aberto para quem tem "Ver canais". Dono e
    /// administradores veem tudo. Threads seguem o canal pai.
    pub fn can_access(&self, user_id: &str, channel_id: &str) -> bool {
        type Row = (
            Option<String>,
            String,
            bool,
            bool,
            String,
            Option<String>,
            String,
        );
        let row: Option<Row> = ok(self
            .c
            .query_row(
                "SELECT r.server_id, r.id, r.is_private, r.interact_restricted, r.type, r.category_id, r.base FROM channels r
                 WHERE r.id = (SELECT COALESCE(parent_id, id) FROM channels WHERE id = ?)",
                [channel_id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get::<_, i64>(2)? != 0,
                        r.get::<_, i64>(3)? != 0,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                    ))
                },
            )
            .optional());
        match row {
            None => false,
            // Comentários das Novidades: qualquer conta.
            Some((None, _, _, _, _, _, base)) if base == NEWS_BASE => true,
            Some((None, ..)) => self.recipient_ids(channel_id).iter().any(|r| r == user_id),
            Some((Some(server_id), root, is_private, restricted, kind, category_id, base)) => {
                if !self.is_member(&server_id, user_id) {
                    return false;
                }
                let p = self.permissions(&server_id, user_id);
                if perms::has(p, perms::ADMINISTRATOR) {
                    return true;
                }
                // Canal dentro de categoria privada herda a restrição da categoria.
                if let Some(cat) = &category_id
                    && !self.can_see_category(user_id, cat)
                {
                    return false;
                }
                // Canal privado: só quem foi escolhido (pessoa ou cargo). Aberto: "Ver canais".
                let listed = is_private && self.in_view_list(&root, &server_id, user_id);
                if is_private && !listed {
                    return false;
                }
                if !is_private && !perms::has(p, perms::VIEW_CHANNELS) {
                    return false;
                }
                // Quem não pode interagir (mandar mensagem / entrar na voz) nem vê o canal, a não ser
                // que o canal libere para ela (está em "Quem pode ver" ou em "Quem pode enviar/falar").
                // Quem gerencia canais continua vendo para poder editar.
                // Canais base são para leitura: todo mundo vê, mesmo sem poder mandar mensagem.
                !base.is_empty()
                    || perms::has(p, perms::MANAGE_CHANNELS)
                    || perms::has(p, interact_perm(&kind))
                    || listed
                    || (restricted && self.in_interact_list(&root, &server_id, user_id))
            }
        }
    }

    /// Quem enxerga um canal de servidor, quando não é o servidor inteiro (canal privado ou
    /// @everyone sem "Ver canais" / sem poder interagir). None = todos os membros veem (pode usar a sala do servidor).
    pub fn private_audience(&self, channel_id: &str) -> Option<Vec<String>> {
        let (server_id, is_private, kind, category_private, base): (String, bool, String, bool, String) = ok(self
            .c
            .query_row(
                "SELECT r.server_id, r.is_private, r.type,
                        COALESCE((SELECT k.is_private FROM categories k WHERE k.id = r.category_id), 0), r.base
                 FROM channels r
                 WHERE r.server_id IS NOT NULL
                   AND r.id = (SELECT COALESCE(parent_id, id) FROM channels WHERE id = ?)",
                [channel_id],
                |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0, r.get(2)?, r.get::<_, i64>(3)? != 0, r.get(4)?)),
            )
            .optional())?;
        let everyone = self.everyone_permissions(&server_id);
        if !is_private
            && !category_private
            && perms::has(everyone, perms::VIEW_CHANNELS)
            && (!base.is_empty() || perms::has(everyone, interact_perm(&kind)))
        {
            return None;
        }
        Some(
            self.ids(
                "SELECT user_id FROM members WHERE server_id = ?",
                [server_id.as_str()],
            )
            .into_iter()
            .filter(|u| self.can_access(u, channel_id))
            .collect(),
        )
    }

    /// Canais (e threads) do servidor que essa pessoa não pode ver.
    pub fn hidden_channel_ids(&self, server_id: &str, user_id: &str) -> Vec<String> {
        self.ids("SELECT id FROM channels WHERE server_id = ?", [server_id])
            .into_iter()
            .filter(|id| !self.can_access(user_id, id))
            .collect()
    }

    // ---------- cargos e permissões ----------

    fn role_rows(&self, sql: &str, p: impl rusqlite::Params) -> Vec<Role> {
        let mut st = ok(self.c.prepare_cached(sql));
        ok(ok(st.query_map(p, |r| {
            Ok(Role {
                id: r.get("id")?,
                server_id: r.get("server_id")?,
                name: r.get("name")?,
                color: r.get("color")?,
                permissions: r.get("permissions")?,
                position: r.get("position")?,
                mentionable: r.get::<_, i64>("mentionable")? != 0,
                hoist: r.get::<_, i64>("hoist")? != 0,
                member_count: r.get("member_count")?,
            })
        }))
        .collect())
    }

    /// Cargos do servidor, do mais alto para o mais baixo (o @everyone por último).
    pub fn roles(&self, server_id: &str) -> Vec<Role> {
        self.role_rows(
            "SELECT r.*, CASE WHEN r.id = r.server_id THEN (SELECT COUNT(*) FROM members m WHERE m.server_id = r.server_id)
                    ELSE (SELECT COUNT(*) FROM member_roles mr WHERE mr.role_id = r.id) END AS member_count
             FROM roles r WHERE r.server_id = ? ORDER BY r.position DESC, r.created_at",
            [server_id],
        )
    }

    pub fn role(&self, id: &str) -> Option<Role> {
        self.role_rows(
            "SELECT r.*, (SELECT COUNT(*) FROM member_roles mr WHERE mr.role_id = r.id) AS member_count
             FROM roles r WHERE r.id = ?",
            [id],
        )
        .pop()
    }

    /// Novo cargo entra logo acima do @everyone (posição 1); os outros sobem uma casa.
    pub fn create_role(
        &self,
        server_id: &str,
        name: &str,
        color: Option<&str>,
        permissions: i64,
        mentionable: bool,
        hoist: bool,
    ) -> Role {
        let id = new_id();
        self.tx(|| {
            ok(self.c.execute(
                "UPDATE roles SET position = position + 1 WHERE server_id = ? AND position >= 1",
                [server_id],
            ));
            ok(self.c.execute(
                "INSERT INTO roles (id, server_id, name, color, permissions, position, mentionable, hoist, created_at)
                 VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)",
                params![id, server_id, name, color, permissions, mentionable as i64, hoist as i64, now_iso()],
            ));
        });
        self.role(&id).unwrap()
    }

    pub fn update_role(&self, id: &str, patch: RolePatch) -> Role {
        let r = self.role(id).unwrap();
        ok(self.c.execute(
            "UPDATE roles SET name = ?, color = ?, permissions = ?, mentionable = ?, hoist = ? WHERE id = ?",
            params![
                patch.name.unwrap_or(r.name),
                patch.color.unwrap_or(r.color),
                patch.permissions.unwrap_or(r.permissions),
                patch.mentionable.unwrap_or(r.mentionable) as i64,
                patch.hoist.unwrap_or(r.hoist) as i64,
                id
            ],
        ));
        self.role(id).unwrap()
    }

    pub fn delete_role(&self, id: &str) {
        ok(self.c.execute("DELETE FROM roles WHERE id = ?", [id]));
    }

    /// Grava a nova ordem: `top_first` lista os cargos (sem o @everyone) do mais alto ao mais baixo.
    pub fn reorder_roles(&self, server_id: &str, top_first: &[String]) {
        let n = top_first.len() as i64;
        self.tx(|| {
            for (i, id) in top_first.iter().enumerate() {
                ok(self.c.execute(
                    "UPDATE roles SET position = ? WHERE id = ? AND server_id = ? AND id != server_id",
                    params![n - i as i64, id, server_id],
                ));
            }
        });
    }

    pub fn member_role_ids(&self, server_id: &str, user_id: &str) -> Vec<String> {
        self.ids(
            "SELECT mr.role_id FROM member_roles mr JOIN roles r ON r.id = mr.role_id
             WHERE mr.server_id = ? AND mr.user_id = ? ORDER BY r.position DESC",
            [server_id, user_id],
        )
    }

    pub fn set_member_role(&self, server_id: &str, user_id: &str, role_id: &str, on: bool) {
        if on {
            ok(self.c.execute(
                "INSERT OR IGNORE INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)",
                [server_id, user_id, role_id],
            ));
        } else {
            ok(self.c.execute(
                "DELETE FROM member_roles WHERE role_id = ? AND user_id = ?",
                [role_id, user_id],
            ));
        }
    }

    /// Quem tem o cargo (para avisar sobre menções e mostrar em "Gerenciar membros").
    /// Perfil por servidor guardado (ids) → JSON com URLs para o app.
    fn member_profile_json(&self, raw: Option<&str>) -> Option<serde_json::Value> {
        let v: serde_json::Value = serde_json::from_str(raw?).ok()?;
        let mut out = serde_json::Map::new();
        if let Some(id) = v.get("avatarId").and_then(|x| x.as_str()) {
            out.insert("avatarUrl".into(), self.profile_image_url(id).into());
        }
        if let Some(id) = v.get("bannerId").and_then(|x| x.as_str()) {
            out.insert("bannerUrl".into(), self.profile_image_url(id).into());
        }
        if let Some(b) = v
            .get("bio")
            .and_then(|x| x.as_str())
            .filter(|b| !b.is_empty())
        {
            out.insert("bio".into(), b.into());
        }
        (!out.is_empty()).then(|| out.into())
    }

    /// Perfil por servidor cru (ids), para editar.
    pub fn member_profile_raw(&self, server_id: &str, user_id: &str) -> serde_json::Value {
        ok(self
            .c
            .query_row(
                "SELECT server_profile FROM members WHERE server_id = ? AND user_id = ?",
                [server_id, user_id],
                |r| r.get::<_, Option<String>>(0),
            )
            .optional())
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::json!({}))
    }

    pub fn set_member_profile(&self, server_id: &str, user_id: &str, v: &serde_json::Value) {
        let empty = v
            .as_object()
            .is_none_or(|o| o.values().all(|x| x.is_null()));
        ok(self.c.execute(
            "UPDATE members SET server_profile = ? WHERE server_id = ? AND user_id = ?",
            params![(!empty).then(|| v.to_string()), server_id, user_id],
        ));
    }

    pub fn set_nickname(&self, server_id: &str, user_id: &str, nickname: Option<&str>) {
        ok(self.c.execute(
            "UPDATE members SET nickname = ? WHERE server_id = ? AND user_id = ?",
            params![nickname, server_id, user_id],
        ));
    }

    pub fn member_ids(&self, server_id: &str) -> Vec<String> {
        self.ids(
            "SELECT user_id FROM members WHERE server_id = ?",
            [server_id],
        )
    }

    pub fn role_member_ids(&self, role_id: &str) -> Vec<String> {
        self.ids(
            "SELECT user_id FROM member_roles WHERE role_id = ?",
            [role_id],
        )
    }

    pub fn everyone_permissions(&self, server_id: &str) -> i64 {
        ok(self
            .c
            .query_row(
                "SELECT permissions FROM roles WHERE id = ?",
                [server_id],
                |r| r.get(0),
            )
            .optional())
        .unwrap_or(perms::DEFAULT_EVERYONE)
    }

    /// Permissões da pessoa no servidor (0 se não for membro).
    pub fn permissions(&self, server_id: &str, user_id: &str) -> i64 {
        let row: Option<(String, Option<String>)> = ok(self
            .c
            .query_row(
                "SELECT owner_id, suspended_at FROM servers WHERE id = ?",
                [server_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional());
        let owner = match row {
            // Suspenso pelo admin: ninguém (nem o dono) tem permissão nenhuma.
            Some((_, Some(_))) => return 0,
            Some((o, None)) => Some(o),
            None => None,
        };
        if owner.as_deref() == Some(user_id) {
            return perms::ALL;
        }
        if !self.is_member(server_id, user_id) {
            return 0;
        }
        let mut p = self.everyone_permissions(server_id);
        let list: Vec<i64> = {
            let mut st = ok(self.c.prepare_cached(
                "SELECT r.permissions FROM member_roles mr JOIN roles r ON r.id = mr.role_id
                 WHERE mr.server_id = ? AND mr.user_id = ?",
            ));
            ok(ok(st.query_map([server_id, user_id], |r| r.get::<_, i64>(0))).collect())
        };
        for x in list {
            p |= x;
        }
        if perms::has(p, perms::ADMINISTRATOR) {
            perms::ALL
        } else {
            p & perms::ALL
        }
    }

    /// Posição do cargo mais alto da pessoa (dono = acima de tudo).
    pub fn top_position(&self, server_id: &str, user_id: &str) -> i64 {
        if self
            .server(server_id)
            .is_some_and(|s| s.owner_id == user_id)
        {
            return i64::MAX;
        }
        ok(self.c.query_row(
            "SELECT COALESCE(MAX(r.position), 0) FROM member_roles mr JOIN roles r ON r.id = mr.role_id
             WHERE mr.server_id = ? AND mr.user_id = ?",
            [server_id, user_id],
            |r| r.get(0),
        ))
    }

    /// Quais menções da mensagem valem: @todos/@aqui (ou @everyone/@here) só com permissão; cargo só se for
    /// mencionável ou se quem mandou puder mencionar todos. Fora de servidor, nenhuma.
    fn resolve_mentions(&self, channel_id: &str, author_id: &str, content: &str) -> (bool, String) {
        let Some(server_id) = self.channel(channel_id).and_then(|c| c.server_id) else {
            return (false, String::new());
        };
        let p = self.permissions(&server_id, author_id);
        let can_all = perms::has(p, perms::MENTION_EVERYONE);
        let everyone = can_all
            && content
                .split(|c: char| !(c.is_alphanumeric() || c == '@'))
                .any(|w| matches!(w, "@everyone" | "@here" | "@todos" | "@aqui"));
        let mut roles: Vec<String> = Vec::new();
        for part in content.split("<@&").skip(1) {
            let Some((id, _)) = part.split_once('>') else {
                continue;
            };
            if roles.iter().any(|r| r == id) || id == server_id {
                continue;
            }
            if let Some(role) = self.role(id)
                && role.server_id == server_id
                && (role.mentionable || can_all)
            {
                roles.push(role.id);
            }
        }
        (everyone, roles.join(","))
    }

    // ---------- DMs ----------

    pub fn recipients(&self, channel_id: &str) -> Vec<PublicUser> {
        let rows: Vec<UserRow> = {
            let mut st = ok(self.c.prepare_cached(&format!(
                "SELECT {USER_COLS} FROM channel_recipients r JOIN users u ON u.id = r.user_id WHERE r.channel_id = ? ORDER BY u.display_name"
            )));
            ok(ok(st.query_map([channel_id], UserRow::from_row)).collect())
        };
        rows.iter().map(|r| self.to_public_user(r)).collect()
    }

    pub fn recipient_ids(&self, channel_id: &str) -> Vec<String> {
        self.ids(
            "SELECT user_id FROM channel_recipients WHERE channel_id = ?",
            [channel_id],
        )
    }

    pub fn dms_of(&self, user_id: &str) -> Vec<Channel> {
        self.channel_rows(
            "SELECT c.* FROM channels c JOIN channel_recipients r ON r.channel_id = c.id
             WHERE r.user_id = ? ORDER BY COALESCE(c.last_message_at, c.created_at) DESC",
            [user_id],
        )
    }

    /// Reaproveita a DM 1:1 se ela já existir.
    pub fn find_direct_dm(&self, a: &str, b: &str) -> Option<Channel> {
        self.channel_rows(
            "SELECT c.* FROM channels c
             JOIN channel_recipients r1 ON r1.channel_id = c.id AND r1.user_id = ?
             JOIN channel_recipients r2 ON r2.channel_id = c.id AND r2.user_id = ?
             WHERE c.type = 'dm' LIMIT 1",
            [a, b],
        )
        .pop()
    }

    pub fn create_dm(&self, owner_id: &str, user_ids: &[String], name: Option<&str>) -> Channel {
        let id = new_id();
        let mut seen = HashSet::new();
        let all: Vec<&str> = std::iter::once(owner_id)
            .chain(user_ids.iter().map(|s| s.as_str()))
            .filter(|u| seen.insert(*u))
            .collect();
        let kind = if all.len() > 2 { "group_dm" } else { "dm" };
        self.tx(|| {
            ok(self.c.execute(
                "INSERT INTO channels (id, type, name, owner_id, created_at) VALUES (?, ?, ?, ?, ?)",
                params![id, kind, if kind == "group_dm" { name.unwrap_or("") } else { "" }, owner_id, now_iso()],
            ));
            for u in &all {
                ok(self.c.execute("INSERT INTO channel_recipients (channel_id, user_id) VALUES (?, ?)", [&id, *u]));
            }
        });
        self.channel(&id).unwrap()
    }

    /// Remove do grupo; se ninguém sobrar, apaga a conversa.
    pub fn leave_group_dm(&self, channel_id: &str, user_id: &str) {
        ok(self.c.execute(
            "DELETE FROM channel_recipients WHERE channel_id = ? AND user_id = ?",
            [channel_id, user_id],
        ));
        if self.recipient_ids(channel_id).is_empty() {
            self.delete_channel(channel_id);
        }
    }

    // ---------- mensagens ----------

    fn message_rows(&self, sql: &str, p: impl rusqlite::Params) -> Vec<Message> {
        let rows: Vec<(UserRow, Message)> = {
            let mut st = ok(self.c.prepare_cached(sql));
            ok(ok(st.query_map(p, |r| {
                let user = UserRow::from_row(r)?;
                let msg = Message {
                    id: r.get("m_id")?,
                    channel_id: r.get("channel_id")?,
                    author: PublicUser {
                        id: String::new(),
                        username: String::new(),
                        display_name: String::new(),
                        avatar_color: String::new(),
                        bio: String::new(),
                        custom_status: None,
                        presence: "offline",
                        avatar_url: None,
                        banner_url: None,
                        pronouns: String::new(),
                        thought: None,
                        bot: false,
                        tag: None,
                        bot_style: None,
                        name_style: None,
                        official: false,
                    },
                    content: r.get("content")?,
                    created_at: r.get("m_created_at")?,
                    edited_at: r.get("edited_at")?,
                    attachments: Vec::new(),
                    thread: None,
                    threads: Vec::new(),
                    poll: None,
                    reactions: Vec::new(),
                    mention_everyone: r.get::<_, i64>("mention_everyone")? != 0,
                    mention_role_ids: r
                        .get::<_, String>("mention_roles")?
                        .split(',')
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                        .collect(),
                    requires: r
                        .get::<_, String>("requires")?
                        .split(',')
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                        .collect(),
                    pinned_at: r.get("pinned_at")?,
                    pinned_until: r.get("pinned_until")?,
                    pinned_by: r.get("pinned_by")?,
                    deleted: r.get::<_, Option<String>>("deleted_at")?.is_some(),
                    forwarded_from: r.get("forwarded_from")?,
                };
                Ok((user, msg))
            }))
            .collect())
        };
        let now = now_iso();
        rows.into_iter()
            .map(|(u, mut m)| {
                if m.pinned_until
                    .as_deref()
                    .is_some_and(|until| until <= now.as_str())
                {
                    (m.pinned_at, m.pinned_until, m.pinned_by) = (None, None, None);
                }
                m.author = self.to_public_user(&u);
                m.attachments = self.attachments_of(&m.id);
                m.threads = self.threads_of_message(&m.id);
                // Apps antigos só conhecem `thread`: a da mensagem inteira, ou a primeira.
                m.thread = m.threads.first().cloned();
                m.poll = self.poll_of(&m.id);
                if m.poll.is_some() && !m.requires.iter().any(|f| f == "poll") {
                    m.requires.push("poll".into());
                }
                m.reactions = self.reactions_of(&m.id);
                m
            })
            .collect()
    }

    /// Fixa (ou muda a duração). `until` None = sempre.
    pub fn pin_message(&self, id: &str, by: &str, until: Option<&str>) {
        ok(self.c.execute(
            "UPDATE messages SET pinned_at = ?, pinned_until = ?, pinned_by = ? WHERE id = ?",
            params![now_iso(), until, by, id],
        ));
    }

    pub fn unpin_message(&self, id: &str) {
        ok(self.c.execute(
            "UPDATE messages SET pinned_at = NULL, pinned_until = NULL, pinned_by = NULL WHERE id = ?",
            [id],
        ));
    }

    /// Fixadas que ainda valem, da mais recente para a mais antiga.
    pub fn pinned_messages(&self, channel_id: &str) -> Vec<Message> {
        self.message_rows(
            &format!(
                "{} WHERE m.channel_id = ? AND m.pinned_at IS NOT NULL AND (m.pinned_until IS NULL OR m.pinned_until > ?)
                 ORDER BY m.pinned_at DESC LIMIT 100",
                message_select()
            ),
            params![channel_id, now_iso()],
        )
    }

    pub fn message(&self, id: &str) -> Option<Message> {
        self.message_rows(&format!("{} WHERE m.id = ?", message_select()), [id])
            .pop()
    }

    /// Mensagens mais recentes primeiro no banco, devolvidas em ordem cronológica.
    pub fn messages(&self, channel_id: &str, before: Option<&str>, limit: i64) -> Vec<Message> {
        let mut rows = match before {
            Some(before) => self.message_rows(
                &format!(
                    "{} WHERE m.channel_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?",
                    message_select()
                ),
                params![channel_id, before, limit],
            ),
            None => self.message_rows(
                &format!(
                    "{} WHERE m.channel_id = ? ORDER BY m.id DESC LIMIT ?",
                    message_select()
                ),
                params![channel_id, limit],
            ),
        };
        rows.reverse();
        rows
    }

    /// Até `limit` mensagens logo depois de uma, em ordem cronológica.
    pub fn messages_after(&self, channel_id: &str, after: &str, limit: i64) -> Vec<Message> {
        self.message_rows(
            &format!(
                "{} WHERE m.channel_id = ? AND m.id > ? ORDER BY m.id ASC LIMIT ?",
                message_select()
            ),
            params![channel_id, after, limit],
        )
    }

    /// Mensagens em volta de uma (para pular até ela): 25 antes e até 500 depois.
    pub fn messages_around(&self, channel_id: &str, around: &str) -> Vec<Message> {
        let mut before = self.message_rows(
            &format!(
                "{} WHERE m.channel_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT 25",
                message_select()
            ),
            params![channel_id, around],
        );
        before.reverse();
        let after = self.message_rows(
            &format!(
                "{} WHERE m.channel_id = ? AND m.id >= ? ORDER BY m.id ASC LIMIT 500",
                message_select()
            ),
            params![channel_id, around],
        );
        before.extend(after);
        before
    }

    /// Busca nas mensagens de um servidor (canais e threads) ou de uma conversa.
    pub fn search_messages(
        &self,
        scope: &SearchScope,
        f: &SearchFilter,
        offset: i64,
    ) -> Vec<Message> {
        let mut sql = format!("{} WHERE ", message_select());
        let mut args: Vec<String> = Vec::new();
        match scope {
            SearchScope::Server(id) => {
                sql.push_str(
                    "m.channel_id IN (SELECT id FROM channels WHERE type != 'voice' AND (server_id = ? OR parent_id IN (SELECT id FROM channels WHERE server_id = ?)))",
                );
                args.push(id.clone());
                args.push(id.clone());
            }
            SearchScope::Channel(id) => {
                sql.push_str("m.channel_id = ?");
                args.push(id.clone());
            }
        }
        let like = |t: &str| {
            format!(
                "%{}%",
                t.replace('\\', "\\\\")
                    .replace('%', "\\%")
                    .replace('_', "\\_")
            )
        };
        for word in f.text.split_whitespace().take(8) {
            sql.push_str(" AND m.content LIKE ? ESCAPE '\\'");
            args.push(like(word));
        }
        for h in f.hidden.iter().take(500) {
            sql.push_str(" AND m.channel_id != ?");
            args.push(h.clone());
        }
        if let Some(a) = &f.author_id {
            sql.push_str(" AND m.author_id = ?");
            args.push(a.clone());
        }
        if let Some(c) = &f.channel_id {
            sql.push_str(" AND (m.channel_id = ? OR m.channel_id IN (SELECT id FROM channels WHERE parent_id = ?))");
            args.push(c.clone());
            args.push(c.clone());
        }
        if let Some(u) = &f.mentions {
            sql.push_str(" AND m.content LIKE ? ESCAPE '\\'");
            args.push(like(&format!("@{u}")));
        }
        match f.has.as_deref() {
            Some("link") => sql.push_str(" AND (m.content LIKE '%http://%' OR m.content LIKE '%https://%')"),
            Some("anexo") => sql.push_str(" AND EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id)"),
            Some("imagem") => sql.push_str(" AND EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id AND a.content_type LIKE 'image/%')"),
            Some("arquivo") => sql.push_str(
                " AND EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id AND a.content_type NOT LIKE 'image/%' AND a.content_type NOT LIKE 'video/%')",
            ),
            _ => {}
        }
        if let Some(a) = &f.after {
            sql.push_str(" AND m.created_at >= ?");
            args.push(a.clone());
        }
        if let Some(b) = &f.before {
            sql.push_str(" AND m.created_at < ?");
            args.push(b.clone());
        }
        sql.push_str(&format!(
            " ORDER BY m.id {} LIMIT 25 OFFSET {}",
            if f.oldest_first { "ASC" } else { "DESC" },
            offset.max(0)
        ));
        self.message_rows(&sql, rusqlite::params_from_iter(args))
    }

    pub fn create_message(
        &self,
        channel_id: &str,
        author_id: &str,
        content: &str,
        attachment_ids: &[String],
        requires: &[String],
    ) -> Message {
        self.create_message_flagged(
            channel_id,
            author_id,
            content,
            attachment_ids,
            requires,
            &[],
            &[],
        )
    }

    /// Igual a `create_message`, marcando anexos como spoiler ou +18.
    #[allow(clippy::too_many_arguments)]
    pub fn create_message_flagged(
        &self,
        channel_id: &str,
        author_id: &str,
        content: &str,
        attachment_ids: &[String],
        requires: &[String],
        spoiler_ids: &[String],
        nsfw_ids: &[String],
    ) -> Message {
        let id = new_id();
        let at = now_iso();
        let (everyone, roles) = self.resolve_mentions(channel_id, author_id, content);
        self.tx(|| {
            ok(self.c.execute(
                "INSERT INTO messages (id, channel_id, author_id, content, created_at, mention_everyone, mention_roles, requires)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                params![id, channel_id, author_id, content, at, everyone as i64, roles, requires.join(",")],
            ));
            ok(self.c.execute("UPDATE channels SET last_message_at = ? WHERE id = ?", [&at, channel_id]));
            for (pos, a) in attachment_ids.iter().enumerate() {
                ok(self.c.execute(
                    "UPDATE attachments SET message_id = ?, position = ?, spoiler = ?, nsfw = ? WHERE id = ? AND uploader_id = ? AND message_id IS NULL",
                    params![
                        id,
                        pos as i64,
                        spoiler_ids.contains(a) as i64,
                        nsfw_ids.contains(a) as i64,
                        a,
                        author_id
                    ],
                ));
            }
        });
        self.message(&id).unwrap()
    }

    // ---------- anexos ----------

    pub fn create_attachment(
        &self,
        id: &str,
        uploader_id: &str,
        filename: &str,
        content_type: &str,
        size: i64,
    ) -> Attachment {
        self.create_attachment_sized(id, uploader_id, filename, content_type, size, None)
    }

    /// Igual a create_attachment, guardando largura e altura da mídia.
    pub fn create_attachment_sized(
        &self,
        id: &str,
        uploader_id: &str,
        filename: &str,
        content_type: &str,
        size: i64,
        dims: Option<(i64, i64)>,
    ) -> Attachment {
        ok(self.c.execute(
            "INSERT INTO attachments (id, uploader_id, filename, content_type, size, created_at, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            params![id, uploader_id, filename, content_type, size, now_iso(), dims.map(|d| d.0), dims.map(|d| d.1)],
        ));
        self.attachment(id).unwrap()
    }

    pub fn attachment(&self, id: &str) -> Option<Attachment> {
        ok(self
            .c
            .query_row(
                "SELECT * FROM attachments WHERE id = ?",
                [id],
                attachment_from_row,
            )
            .optional())
    }

    /// Anexos enviados por `user_id` e ainda soltos (prontos para entrar numa mensagem).
    pub fn pending_attachments(&self, user_id: &str, ids: &[String]) -> usize {
        ids.iter()
            .filter(|id| {
                ok(self
                    .c
                    .query_row(
                        "SELECT 1 FROM attachments WHERE id = ? AND uploader_id = ? AND message_id IS NULL",
                        [id.as_str(), user_id],
                        |_| Ok(()),
                    )
                    .optional())
                .is_some()
            })
            .count()
    }

    fn attachments_of(&self, message_id: &str) -> Vec<Attachment> {
        let mut st = ok(self.c.prepare_cached(
            "SELECT * FROM attachments WHERE message_id = ? ORDER BY position, id",
        ));
        let mut list: Vec<Attachment> =
            ok(ok(st.query_map([message_id], attachment_from_row)).collect());
        for a in &mut list {
            a.reactions = self.attachment_reactions_of(&a.id);
        }
        list
    }

    fn attachment_reactions_of(&self, attachment_id: &str) -> Vec<Reaction> {
        let rows: Vec<(String, String)> = ok(self
            .c
            .prepare_cached(
                "SELECT emoji, user_id FROM attachment_reactions WHERE attachment_id = ? ORDER BY created_at, rowid",
            )
            .and_then(|mut st| st.query_map([attachment_id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()));
        let mut out: Vec<Reaction> = Vec::new();
        for (emoji, user_id) in rows {
            match out.iter_mut().find(|r| r.emoji == emoji) {
                Some(r) => r.user_ids.push(user_id),
                None => out.push(Reaction {
                    emoji,
                    user_ids: vec![user_id],
                }),
            }
        }
        out
    }

    /// (emojis diferentes na mídia, se já existe esse emoji nela)
    pub fn attachment_reaction_info(&self, attachment_id: &str, emoji: &str) -> (i64, bool) {
        ok(self.c.query_row(
            "SELECT COUNT(DISTINCT emoji), COALESCE(SUM(emoji = ?2), 0) > 0 FROM attachment_reactions WHERE attachment_id = ?1",
            params![attachment_id, emoji],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ))
    }

    pub fn set_attachment_reaction(
        &self,
        attachment_id: &str,
        user_id: &str,
        emoji: &str,
        on: bool,
    ) -> bool {
        let n = if on {
            ok(self.c.execute(
                "INSERT OR IGNORE INTO attachment_reactions (attachment_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)",
                params![attachment_id, user_id, emoji, now_iso()],
            ))
        } else {
            ok(self.c.execute(
                "DELETE FROM attachment_reactions WHERE attachment_id = ? AND user_id = ? AND emoji = ?",
                params![attachment_id, user_id, emoji],
            ))
        };
        n > 0
    }

    /// Ids dos arquivos de um canal inteiro (inclui threads), para apagar do disco.
    pub fn attachment_ids_in_channel(&self, channel_id: &str) -> Vec<String> {
        self.ids(
            "SELECT a.id FROM attachments a JOIN messages m ON m.id = a.message_id
             WHERE m.channel_id = ?1 OR m.channel_id IN (SELECT id FROM channels WHERE parent_id = ?1)",
            [channel_id],
        )
    }

    pub fn all_attachment_ids(&self) -> Vec<String> {
        self.ids("SELECT id FROM attachments", [])
    }

    /// Anexos enviados mas nunca colocados numa mensagem.
    pub fn prune_unused_attachments(&self) {
        let cutoff = (chrono::Utc::now() - chrono::Duration::days(1))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        ok(self.c.execute(
            "DELETE FROM attachments WHERE message_id IS NULL AND created_at < ?
             AND id NOT IN (SELECT avatar_id FROM users WHERE avatar_id IS NOT NULL)
             AND id NOT IN (SELECT banner_id FROM users WHERE banner_id IS NOT NULL)
             AND id NOT IN (SELECT icon_id FROM servers WHERE icon_id IS NOT NULL)
             AND id NOT IN (SELECT banner_id FROM servers WHERE banner_id IS NOT NULL)
             AND id NOT IN (SELECT attachment_id FROM report_attachments)
             AND id NOT IN (SELECT attachment_id FROM soundboard_sounds)
             AND id NOT IN (SELECT attachment_id FROM server_emojis)
             AND id NOT IN (SELECT sound_id FROM server_emojis WHERE sound_id IS NOT NULL)
             AND id NOT IN (SELECT image_id FROM server_stickers)
             AND id NOT IN (SELECT audio_id FROM server_stickers WHERE audio_id IS NOT NULL)
             AND NOT EXISTS (SELECT 1 FROM members mb WHERE json_valid(mb.server_profile)
                 AND (json_extract(mb.server_profile, '$.avatarId') = attachments.id
                   OR json_extract(mb.server_profile, '$.bannerId') = attachments.id))
             AND NOT EXISTS (SELECT 1 FROM users u WHERE json_valid(u.profile_games)
                 AND json_extract(u.profile_games, '$.call.image') LIKE '/api/attachments/' || attachments.id || '/%')
             AND NOT EXISTS (SELECT 1 FROM channels ch WHERE json_valid(ch.look)
                 AND json_extract(ch.look, '$.image') LIKE '/api/attachments/' || attachments.id || '/%')
             AND id NOT IN (SELECT json_extract(m.value, '$.id') FROM servers s, json_each(s.bot_replies) r, json_each(r.value, '$.media') m)",
            [cutoff],
        ));
    }

    /// Imagem/vídeo solto (fora de mensagem) que pode ir numa resposta inteligente: enviado por
    /// `me`, ou já salvo antes nas respostas (`kept`).
    pub fn loose_media(&self, id: &str, me: &str, kept: bool) -> Option<Attachment> {
        let ok_row: Option<String> = ok(self
            .c
            .query_row(
                "SELECT uploader_id FROM attachments WHERE id = ? AND message_id IS NULL
                 AND (content_type LIKE 'image/%' OR content_type LIKE 'video/%') AND content_type != 'image/svg+xml'",
                [id],
                |r| r.get(0),
            )
            .optional());
        ok_row
            .filter(|u| kept || u == me)
            .and_then(|_| self.attachment(id))
    }

    /// Copia um anexo (o arquivo é copiado por quem chama) para uma linha nova de `uploader`.
    pub fn clone_attachment(&self, src: &Attachment, new_id: &str, uploader: &str) -> Attachment {
        let dims = src.width.zip(src.height);
        let copy = self.create_attachment_sized(
            new_id,
            uploader,
            &src.filename,
            &src.content_type,
            src.size,
            dims,
        );
        match &src.preview {
            Some(p) => {
                self.set_attachment_preview(new_id, p);
                self.attachment(new_id).unwrap_or(copy)
            }
            None => copy,
        }
    }

    pub fn set_attachment_preview(&self, id: &str, preview: &str) {
        ok(self.c.execute("UPDATE attachments SET preview = ? WHERE id = ?", params![preview, id]));
    }

    /// Imagens ainda sem prévia borrada (anexos de antes da prévia), em lotes.
    pub fn attachments_without_preview(&self, limit: i64) -> Vec<(String, String)> {
        let mut st = ok(self.c.prepare(
            "SELECT id, content_type FROM attachments
             WHERE preview IS NULL AND content_type IN ('image/jpeg','image/png','image/gif','image/webp','image/bmp')
             ORDER BY created_at DESC LIMIT ?",
        ));
        ok(ok(st.query_map([limit], |r| Ok((r.get(0)?, r.get(1)?)))).collect())
    }

    pub fn attachment_ids_of_message(&self, message_id: &str) -> Vec<String> {
        self.ids(
            "SELECT id FROM attachments WHERE message_id = ?",
            [message_id],
        )
    }

    // ---------- enquetes ----------

    pub fn create_poll(
        &self,
        message_id: &str,
        question: &str,
        options: &[String],
        multi: bool,
        duration_secs: Option<i64>,
    ) {
        let ends_at = duration_secs.filter(|d| *d > 0).map(|d| {
            (chrono::Utc::now() + chrono::Duration::seconds(d))
                .format("%Y-%m-%dT%H:%M:%S%.3fZ")
                .to_string()
        });
        ok(self.c.execute(
            "INSERT INTO polls (message_id, question, multi, ends_at) VALUES (?, ?, ?, ?)",
            params![message_id, question, multi as i64, ends_at],
        ));
        for (i, text) in options.iter().enumerate() {
            ok(self.c.execute(
                "INSERT INTO poll_options (id, message_id, position, text) VALUES (?, ?, ?, ?)",
                params![new_id(), message_id, i as i64, text],
            ));
        }
    }

    fn poll_of(&self, message_id: &str) -> Option<Poll> {
        let (question, multi, ends_at): (String, i64, Option<String>) = ok(self
            .c
            .query_row(
                "SELECT question, multi, ends_at FROM polls WHERE message_id = ?",
                [message_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional())?;
        let opts: Vec<(String, String)> = ok(self
            .c
            .prepare_cached(
                "SELECT id, text FROM poll_options WHERE message_id = ? ORDER BY position",
            )
            .and_then(|mut st| {
                st.query_map([message_id], |r| Ok((r.get(0)?, r.get(1)?)))?
                    .collect()
            }));
        let options = opts
            .into_iter()
            .map(|(id, text)| {
                let voter_ids = ok(self
                    .c
                    .prepare_cached("SELECT user_id FROM poll_votes WHERE option_id = ?")
                    .and_then(|mut st| st.query_map([&id], |r| r.get(0))?.collect()));
                PollOption {
                    id,
                    text,
                    voter_ids,
                }
            })
            .collect();
        let ended = ends_at.as_deref().is_some_and(|e| e <= now_iso().as_str());
        Some(Poll {
            question,
            multi: multi != 0,
            options,
            ends_at,
            ended,
        })
    }

    /// Encerra a votação agora (se ainda estava aberta).
    pub fn end_poll(&self, message_id: &str) {
        let now = now_iso();
        ok(self.c.execute(
            "UPDATE polls SET ends_at = ? WHERE message_id = ? AND (ends_at IS NULL OR ends_at > ?)",
            params![now, message_id, now],
        ));
    }

    /// Marca ou desmarca o voto. Em enquete de escolha única, trocar de opção tira o voto anterior.
    /// Devolve false se a opção não for dessa enquete.
    pub fn toggle_vote(&self, message_id: &str, option_id: &str, user_id: &str) -> bool {
        let row: Option<(i64, Option<String>)> = ok(self
            .c
            .query_row(
                "SELECT p.multi, p.ends_at FROM poll_options o JOIN polls p ON p.message_id = o.message_id WHERE o.id = ? AND o.message_id = ?",
                [option_id, message_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional());
        let Some((multi, ends_at)) = row else { return false };
        // Prazo vencido: o voto não vale mais.
        if ends_at.is_some_and(|e| e.as_str() <= now_iso().as_str()) {
            return false;
        }
        let removed = ok(self.c.execute(
            "DELETE FROM poll_votes WHERE option_id = ? AND user_id = ?",
            [option_id, user_id],
        ));
        if removed == 0 {
            if multi == 0 {
                ok(self.c.execute(
                    "DELETE FROM poll_votes WHERE user_id = ? AND option_id IN (SELECT id FROM poll_options WHERE message_id = ?)",
                    [user_id, message_id],
                ));
            }
            ok(self.c.execute(
                "INSERT INTO poll_votes (option_id, user_id) VALUES (?, ?)",
                [option_id, user_id],
            ));
        }
        true
    }

    // ---------- reações ----------

    fn reactions_of(&self, message_id: &str) -> Vec<Reaction> {
        let rows: Vec<(String, String)> = ok(self
            .c
            .prepare_cached(
                "SELECT emoji, user_id FROM message_reactions WHERE message_id = ? ORDER BY created_at, rowid",
            )
            .and_then(|mut st| st.query_map([message_id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()));
        let mut out: Vec<Reaction> = Vec::new();
        for (emoji, user_id) in rows {
            match out.iter_mut().find(|r| r.emoji == emoji) {
                Some(r) => r.user_ids.push(user_id),
                None => out.push(Reaction {
                    emoji,
                    user_ids: vec![user_id],
                }),
            }
        }
        out
    }

    /// Quantos emojis diferentes a mensagem já tem.
    pub fn reaction_kinds(&self, message_id: &str) -> i64 {
        ok(self.c.query_row(
            "SELECT COUNT(DISTINCT emoji) FROM message_reactions WHERE message_id = ?",
            [message_id],
            |r| r.get(0),
        ))
    }

    pub fn has_reaction_emoji(&self, message_id: &str, emoji: &str) -> bool {
        ok(self.c.query_row(
            "SELECT EXISTS(SELECT 1 FROM message_reactions WHERE message_id = ? AND emoji = ?)",
            [message_id, emoji],
            |r| r.get(0),
        ))
    }

    /// Devolve true se mudou algo (já tinha reagido = nada muda).
    pub fn add_reaction(&self, message_id: &str, user_id: &str, emoji: &str) -> bool {
        ok(self.c.execute(
            "INSERT OR IGNORE INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)",
            params![message_id, user_id, emoji, now_iso()],
        )) > 0
    }

    pub fn remove_reaction(&self, message_id: &str, user_id: &str, emoji: &str) -> bool {
        ok(self.c.execute(
            "DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?",
            [message_id, user_id, emoji],
        )) > 0
    }

    // ---------- threads ----------

    fn message_count(&self, channel_id: &str) -> i64 {
        ok(self.c.query_row(
            "SELECT COUNT(*) FROM messages WHERE channel_id = ?",
            [channel_id],
            |r| r.get(0),
        ))
    }

    /// Ids das conversas que saíram da mensagem (inteira ou de uma mídia dela).
    pub fn thread_ids_of_message(&self, message_id: &str) -> Vec<String> {
        ok(self
            .c
            .prepare_cached("SELECT id FROM channels WHERE thread_message_id = ? AND type = 'thread'")
            .and_then(|mut st| {
                st.query_map([message_id], |r| r.get(0))?
                    .collect::<rusqlite::Result<Vec<String>>>()
            }))
    }

    /// Threads da mensagem (a da mensagem inteira primeiro, depois as de cada mídia).
    fn threads_of_message(&self, message_id: &str) -> Vec<ThreadSummary> {
        let rows: Vec<(String, String, Option<String>, Option<String>)> = ok(self
            .c
            .prepare_cached(
                "SELECT id, name, last_message_at, thread_attachment_id FROM channels
                 WHERE thread_message_id = ? AND type = 'thread'
                 ORDER BY thread_attachment_id IS NOT NULL, created_at",
            )
            .and_then(|mut st| {
                st.query_map([message_id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()
            }));
        rows.into_iter()
            .map(|(id, name, last, att)| self.thread_summary(id, name, last, att))
            .collect()
    }

    fn thread_summary(
        &self,
        id: String,
        name: String,
        last_message_at: Option<String>,
        attachment_id: Option<String>,
    ) -> ThreadSummary {
        let participant_ids = ok(self
            .c
            .prepare_cached(
                "SELECT author_id FROM messages WHERE channel_id = ? GROUP BY author_id ORDER BY MAX(created_at) DESC LIMIT 3",
            )
            .and_then(|mut st| st.query_map([&id], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()));
        let participant_count: i64 = ok(self.c.query_row(
            "SELECT COUNT(DISTINCT author_id) FROM messages WHERE channel_id = ?",
            [&id],
            |r| r.get(0),
        ));
        ThreadSummary {
            message_count: self.message_count(&id),
            id,
            name,
            last_message_at,
            participant_ids,
            participant_count,
            attachment_id,
        }
    }

    /// Thread da mensagem inteira (attachment None) ou de uma mídia dela.
    pub fn thread_for_message(
        &self,
        message_id: &str,
        attachment_id: Option<&str>,
    ) -> Option<Channel> {
        self.channel_rows(
            "SELECT * FROM channels WHERE thread_message_id = ? AND type = 'thread' AND thread_attachment_id IS ? LIMIT 1",
            params![message_id, attachment_id],
        )
        .pop()
    }

    pub fn threads_of(&self, parent_id: &str) -> Vec<Channel> {
        self.channel_rows(
            "SELECT * FROM channels WHERE parent_id = ? ORDER BY id",
            [parent_id],
        )
    }

    /// Tags que o canal fórum oferece (a lista inteira de uma vez).
    pub fn set_forum_tags(&self, channel_id: &str, tags: &[ForumTag]) {
        ok(self.c.execute(
            "UPDATE channels SET forum_tags = ? WHERE id = ?",
            params![serde_json::to_string(tags).unwrap_or_default(), channel_id],
        ));
    }

    /// Tags escolhidas num post do fórum.
    pub fn set_post_tags(&self, channel_id: &str, tag_ids: &[String]) {
        ok(self.c.execute(
            "UPDATE channels SET tag_ids = ? WHERE id = ?",
            params![tag_ids.join(","), channel_id],
        ));
    }

    /// Primeira mensagem do post (o texto dele) e a primeira imagem das mensagens iniciais
    /// (com vários anexos o texto vai sozinho e cada imagem numa mensagem), para o cartão do fórum.
    pub fn post_starter(&self, post_id: &str) -> (Option<Message>, Option<Attachment>) {
        let ids: Vec<String> = ok(self
            .c
            .prepare_cached("SELECT id FROM messages WHERE channel_id = ? ORDER BY created_at, id LIMIT 11")
            .and_then(|mut st| {
                st.query_map([post_id], |r| r.get(0))?
                    .collect::<rusqlite::Result<Vec<String>>>()
            }));
        let mut first: Option<Message> = None;
        let mut media: Option<Attachment> = None;
        for id in ids {
            let Some(m) = self.message(&id) else { continue };
            if first.is_some() && m.author.id != first.as_ref().unwrap().author.id {
                break;
            }
            if media.is_none() {
                media = m
                    .attachments
                    .iter()
                    .find(|a| a.content_type.starts_with("image/") && !a.spoiler && !a.nsfw)
                    .cloned();
            }
            if first.is_none() {
                first = Some(m);
            }
            if media.is_some() {
                break;
            }
        }
        (first, media)
    }

    pub fn create_thread(
        &self,
        parent: &Channel,
        owner_id: &str,
        name: &str,
        message_id: Option<&str>,
        attachment_id: Option<&str>,
    ) -> Channel {
        let id = new_id();
        ok(self.c.execute(
            "INSERT INTO channels (id, type, server_id, name, owner_id, parent_id, thread_message_id, thread_attachment_id, created_at)
             VALUES (?, 'thread', ?, ?, ?, ?, ?, ?, ?)",
            params![id, parent.server_id, name, owner_id, parent.id, message_id, attachment_id, now_iso()],
        ));
        self.channel(&id).unwrap()
    }

    pub fn edit_message(&self, id: &str, content: &str) -> Message {
        let old = self.message(id).unwrap();
        let (everyone, roles) = self.resolve_mentions(&old.channel_id, &old.author.id, content);
        ok(self.c.execute(
            "UPDATE messages SET content = ?, edited_at = ?, mention_everyone = ?, mention_roles = ? WHERE id = ?",
            params![content, now_iso(), everyone as i64, roles, id],
        ));
        self.message(id).unwrap()
    }

    pub fn delete_message(&self, id: &str) {
        ok(self.c.execute("DELETE FROM messages WHERE id = ?", [id]));
    }

    /// Respostas que não foram apagadas (a conversa some quando chega a zero).
    pub fn live_message_count(&self, channel_id: &str) -> i64 {
        ok(self.c.query_row(
            "SELECT COUNT(*) FROM messages WHERE channel_id = ? AND deleted_at IS NULL",
            [channel_id],
            |r| r.get(0),
        ))
    }

    /// Exclui só o conteúdo: a mensagem fica como "A mensagem foi excluída." para não
    /// perder a thread que tem respostas.
    pub fn soft_delete_message(&self, id: &str) {
        for table in ["attachments", "poll_options", "polls"] {
            ok(self
                .c
                .execute(&format!("DELETE FROM {table} WHERE message_id = ?"), [id]));
        }
        ok(self.c.execute(
            "UPDATE messages SET content = '', edited_at = NULL, mention_everyone = 0, mention_roles = '',
                requires = '', pinned_at = NULL, pinned_until = NULL, pinned_by = NULL, deleted_at = ?
             WHERE id = ?",
            params![now_iso(), id],
        ));
    }

    // ---------- amizades ----------

    /// (requester_id, addressee_id, status, created_at)
    fn friendship_row(&self, a: &str, b: &str) -> Option<(String, String, String, String)> {
        ok(self
            .c
            .query_row(
                "SELECT requester_id, addressee_id, status, created_at FROM friendships
                 WHERE (requester_id = ?1 AND addressee_id = ?2) OR (requester_id = ?2 AND addressee_id = ?1)",
                [a, b],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional())
    }

    /// Relação vista por `viewer_id`.
    pub fn friend(&self, viewer_id: &str, other_id: &str) -> Option<Friend> {
        let (requester, _, status, since) = self.friendship_row(viewer_id, other_id)?;
        let state = if status == "blocked" {
            // Quem foi bloqueado não fica sabendo.
            if requester != viewer_id {
                return None;
            }
            "blocked"
        } else if status == "accepted" {
            "friends"
        } else if requester == viewer_id {
            "outgoing"
        } else {
            "incoming"
        };
        let mut user = self.public_user(other_id)?;
        if state == "incoming" || state == "outgoing" {
            // Pedido pendente: sem presença nem status personalizado até aceitar.
            user.presence = "offline";
            user.custom_status = None;
        }
        Some(Friend { user, state, since })
    }

    pub fn friends(&self, user_id: &str) -> Vec<Friend> {
        self.ids(
            "SELECT CASE WHEN requester_id = ?1 THEN addressee_id ELSE requester_id END AS other
             FROM friendships WHERE requester_id = ?1 OR addressee_id = ?1",
            [user_id],
        )
        .iter()
        .filter_map(|other| self.friend(user_id, other))
        .collect()
    }

    pub fn request_friend(&self, from: &str, to: &str) -> FriendRequest {
        match self.friendship_row(from, to) {
            None => {
                ok(self.c.execute(
                    "INSERT INTO friendships (requester_id, addressee_id, status, created_at) VALUES (?, ?, 'pending', ?)",
                    params![from, to, now_iso()],
                ));
                FriendRequest::Created
            }
            // Se a outra pessoa já tinha pedido, aceitar na hora.
            Some((_, addressee, status, _)) if status == "pending" && addressee == from => {
                self.accept_friend(from, to);
                FriendRequest::Accepted
            }
            Some((_, _, status, _)) if status == "blocked" => FriendRequest::Blocked,
            Some(_) => FriendRequest::Exists,
        }
    }

    /// Bloqueia: desfaz amizade ou pedido e impede novos pedidos e mensagens diretas.
    pub fn block_user(&self, blocker: &str, other: &str) {
        if let Some((requester, _, status, _)) = self.friendship_row(blocker, other)
            && status == "blocked"
            && requester != blocker
        {
            // A outra pessoa já bloqueou; mantém o bloqueio dela.
            return;
        }
        self.remove_relation(blocker, other);
        ok(self.c.execute(
            "INSERT INTO friendships (requester_id, addressee_id, status, created_at) VALUES (?, ?, 'blocked', ?)",
            params![blocker, other, now_iso()],
        ));
    }

    pub fn unblock_user(&self, blocker: &str, other: &str) -> bool {
        ok(self.c.execute(
            "DELETE FROM friendships WHERE requester_id = ? AND addressee_id = ? AND status = 'blocked'",
            [blocker, other],
        )) > 0
    }

    /// Alguma das duas bloqueou a outra?
    pub fn is_blocked(&self, a: &str, b: &str) -> bool {
        matches!(self.friendship_row(a, b), Some((_, _, status, _)) if status == "blocked")
    }

    fn remove_relation(&self, a: &str, b: &str) -> bool {
        ok(self.c.execute(
            "DELETE FROM friendships WHERE (requester_id = ?1 AND addressee_id = ?2) OR (requester_id = ?2 AND addressee_id = ?1)",
            [a, b],
        )) > 0
    }

    pub fn accept_friend(&self, user_id: &str, requester_id: &str) -> bool {
        ok(self.c.execute(
            "UPDATE friendships SET status = 'accepted', created_at = ? WHERE requester_id = ? AND addressee_id = ? AND status = 'pending'",
            params![now_iso(), requester_id, user_id],
        )) > 0
    }

    /// Desfaz amizade, recusa ou cancela pedido. Bloqueios saem só por `unblock_user`.
    pub fn remove_friend(&self, a: &str, b: &str) -> bool {
        ok(self.c.execute(
            "DELETE FROM friendships WHERE ((requester_id = ?1 AND addressee_id = ?2) OR (requester_id = ?2 AND addressee_id = ?1)) AND status != 'blocked'",
            [a, b],
        )) > 0
    }
}

/// Permissão para interagir com um canal: mandar mensagens (texto) ou conectar (voz).
fn interact_perm(kind: &str) -> i64 {
    if kind == "voice" {
        perms::CONNECT
    } else {
        perms::SEND_MESSAGES
    }
}

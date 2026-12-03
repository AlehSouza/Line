//! Boas-vindas do servidor: perguntas que quem entra responde para ganhar cargos sozinho.
//! As tabelas ficam em `SCHEMA` (criadas na abertura do banco, sem depender da ordem das migrações).
use super::{Q, ok};
use crate::ids::now_iso;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

pub const SCHEMA: &str = r#"
  CREATE TABLE IF NOT EXISTS server_onboarding (
    server_id  TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
    enabled    INTEGER NOT NULL DEFAULT 0,
    welcome    TEXT NOT NULL DEFAULT '',
    questions  TEXT NOT NULL DEFAULT '[]',
    enabled_at TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS onboarding_answers (
    server_id   TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    option_ids  TEXT NOT NULL DEFAULT '[]',
    answered_at TEXT NOT NULL,
    PRIMARY KEY (server_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS server_greetings (
    server_id  TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
    join_on    INTEGER NOT NULL DEFAULT 1,
    join_text  TEXT NOT NULL DEFAULT '',
    leave_on   INTEGER NOT NULL DEFAULT 1,
    leave_text TEXT NOT NULL DEFAULT ''
  );
"#;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingOption {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub emoji: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub role_ids: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingQuestion {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    /// Pode marcar mais de uma opção.
    #[serde(default)]
    pub multiple: bool,
    /// Precisa responder para entrar.
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub options: Vec<OnboardingOption>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Onboarding {
    pub enabled: bool,
    pub welcome: String,
    pub questions: Vec<OnboardingQuestion>,
}

impl Onboarding {
    /// Todos os cargos que as opções entregam (são os que as respostas podem tirar ou dar).
    pub fn role_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self
            .questions
            .iter()
            .flat_map(|q| q.options.iter().flat_map(|o| o.role_ids.iter().cloned()))
            .collect();
        ids.sort();
        ids.dedup();
        ids
    }
}

impl Q<'_> {
    pub fn onboarding(&self, server_id: &str) -> Onboarding {
        let row: Option<(i64, String, String)> = ok(self
            .c
            .query_row(
                "SELECT enabled, welcome, questions FROM server_onboarding WHERE server_id = ?",
                [server_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional());
        match row {
            Some((enabled, welcome, questions)) => Onboarding {
                enabled: enabled != 0,
                welcome,
                questions: serde_json::from_str(&questions).unwrap_or_default(),
            },
            None => Onboarding::default(),
        }
    }

    pub fn set_onboarding(&self, server_id: &str, cfg: &Onboarding) {
        let now = now_iso();
        let questions = serde_json::to_string(&cfg.questions).unwrap_or_else(|_| "[]".into());
        // enabled_at marca quando ligou: só quem entrar depois disso vê as boas-vindas sozinho.
        ok(self.c.execute(
            "INSERT INTO server_onboarding (server_id, enabled, welcome, questions, enabled_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, CASE WHEN ?2 = 1 THEN ?5 END, ?5)
             ON CONFLICT(server_id) DO UPDATE SET
               enabled = ?2, welcome = ?3, questions = ?4, updated_at = ?5,
               enabled_at = CASE WHEN ?2 = 1 AND server_onboarding.enabled = 0 THEN ?5
                                 WHEN ?2 = 1 THEN server_onboarding.enabled_at END",
            params![server_id, cfg.enabled as i64, cfg.welcome, questions, now],
        ));
    }

    /// Opções que a pessoa marcou da última vez (vazio se nunca respondeu).
    pub fn onboarding_choices(&self, server_id: &str, user_id: &str) -> Vec<String> {
        let raw: Option<String> = ok(self
            .c
            .query_row(
                "SELECT option_ids FROM onboarding_answers WHERE server_id = ? AND user_id = ?",
                [server_id, user_id],
                |r| r.get(0),
            )
            .optional());
        raw.and_then(|r| serde_json::from_str(&r).ok()).unwrap_or_default()
    }

    /// Deve abrir as boas-vindas sozinho: está ligado, a pessoa entrou depois de ligar
    /// e ainda não respondeu desde que entrou (sair e voltar pergunta de novo).
    pub fn onboarding_pending(&self, server_id: &str, user_id: &str) -> bool {
        let n: i64 = ok(self.c.query_row(
            "SELECT COUNT(*) FROM server_onboarding o
             JOIN members m ON m.server_id = o.server_id AND m.user_id = ?2
             LEFT JOIN onboarding_answers a ON a.server_id = o.server_id AND a.user_id = ?2
             WHERE o.server_id = ?1 AND o.enabled = 1
               AND o.enabled_at IS NOT NULL AND m.joined_at >= o.enabled_at
               AND (a.answered_at IS NULL OR a.answered_at < m.joined_at)",
            [server_id, user_id],
            |r| r.get(0),
        ));
        n > 0
    }

    pub fn save_onboarding_choices(&self, server_id: &str, user_id: &str, option_ids: &[String]) {
        let raw = serde_json::to_string(option_ids).unwrap_or_else(|_| "[]".into());
        ok(self.c.execute(
            "INSERT INTO onboarding_answers (server_id, user_id, option_ids, answered_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(server_id, user_id) DO UPDATE SET option_ids = ?3, answered_at = ?4",
            params![server_id, user_id, raw, now_iso()],
        ));
    }
}

// ---------- canal Boas-vindas: o Agente recebe quem chega e se despede de quem sai ----------

pub const WELCOME_BASE: &str = "welcome";


pub const DEFAULT_JOIN: &str = "Bem-vindo(a), {membro}! 🎉 Que bom ter você no **{servidor}**.";
pub const DEFAULT_LEAVE: &str = "Tchauu, {nome}! 👋 Volte sempre.";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Greetings {
    pub join_on: bool,
    pub join_text: String,
    pub leave_on: bool,
    pub leave_text: String,
}

impl Default for Greetings {
    fn default() -> Self {
        Greetings {
            join_on: true,
            join_text: DEFAULT_JOIN.into(),
            leave_on: true,
            leave_text: DEFAULT_LEAVE.into(),
        }
    }
}

/// Troca as tags da mensagem: {membro} (menção), {nome}, {servidor} e {membros} (quantos agora).
pub fn fill_greeting(text: &str, mention: &str, name: &str, server: &str, count: i64) -> String {
    text.replace("{membro}", mention)
        .replace("{nome}", name)
        .replace("{servidor}", server)
        .replace("{membros}", &count.to_string())
}

impl Q<'_> {
    pub fn greetings(&self, server_id: &str) -> Greetings {
        let row: Option<(i64, String, i64, String)> = ok(self
            .c
            .query_row(
                "SELECT join_on, join_text, leave_on, leave_text FROM server_greetings WHERE server_id = ?",
                [server_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional());
        match row {
            Some((join_on, join_text, leave_on, leave_text)) => Greetings {
                join_on: join_on != 0,
                join_text: if join_text.trim().is_empty() { DEFAULT_JOIN.into() } else { join_text },
                leave_on: leave_on != 0,
                leave_text: if leave_text.trim().is_empty() { DEFAULT_LEAVE.into() } else { leave_text },
            },
            None => Greetings::default(),
        }
    }

    pub fn set_greetings(&self, server_id: &str, g: &Greetings) {
        ok(self.c.execute(
            "INSERT INTO server_greetings (server_id, join_on, join_text, leave_on, leave_text) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(server_id) DO UPDATE SET join_on = ?2, join_text = ?3, leave_on = ?4, leave_text = ?5",
            params![server_id, g.join_on as i64, g.join_text, g.leave_on as i64, g.leave_text],
        ));
    }

    pub fn welcome_channel_id(&self, server_id: &str) -> Option<String> {
        ok(self
            .c
            .query_row(
                "SELECT id FROM channels WHERE server_id = ? AND base = ?",
                params![server_id, WELCOME_BASE],
                |r| r.get(0),
            )
            .optional())
    }

    /// Põe o canal Boas-vindas no topo de Notas e Atualizações (servidores antigos ganham o seu).
    pub fn ensure_welcome_channel(&self, server_id: &str) {
        if self.welcome_channel_id(server_id).is_some() {
            return;
        }
        let cat: Option<String> = ok(self
            .c
            .query_row(
                "SELECT id FROM categories WHERE server_id = ? AND base = 1",
                [server_id],
                |r| r.get(0),
            )
            .optional());
        let Some(cat) = cat else {
            return;
        };
        ok(self.c.execute(
            "INSERT INTO channels (id, type, server_id, category_id, name, topic, position, base, created_at)
             VALUES (?, 'text', ?, ?, 'Boas-vindas', 'Quem chegou e quem saiu do servidor.', 999, ?, ?)",
            params![crate::ids::new_id(), server_id, cat, WELCOME_BASE, now_iso()],
        ));
    }

    pub fn ensure_all_welcome_channels(&self) {
        let ids = self.ids(
            "SELECT s.id FROM servers s
             WHERE EXISTS (SELECT 1 FROM categories c WHERE c.server_id = s.id AND c.base = 1)
               AND NOT EXISTS (SELECT 1 FROM channels ch WHERE ch.server_id = s.id AND ch.base = 'welcome')",
            [],
        );
        for id in &ids {
            self.ensure_welcome_channel(id);
        }
    }
}

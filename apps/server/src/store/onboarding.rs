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

//! Central de email do painel admin: campanhas e a fila de destinatários de cada uma.
//! As tabelas ficam em `SCHEMA` (criadas na abertura do banco, sem depender da ordem das migrações).
use super::{Q, ok};
use crate::ids::{new_id, now_iso};
use rusqlite::types::Value as Sql;
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};
use std::collections::HashSet;

pub const SCHEMA: &str = r#"
  CREATE TABLE IF NOT EXISTS email_campaigns (
    id           TEXT PRIMARY KEY,
    admin_id     TEXT NOT NULL,
    subject      TEXT NOT NULL,
    body         TEXT NOT NULL,
    button_label TEXT NOT NULL DEFAULT '',
    button_url   TEXT NOT NULL DEFAULT '',
    audience     TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL,
    error        TEXT,
    total        INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    finished_at  TEXT
  );
  CREATE TABLE IF NOT EXISTS email_recipients (
    campaign_id TEXT NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL,
    email       TEXT NOT NULL,
    name        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'pending',
    error       TEXT,
    tries       INTEGER NOT NULL DEFAULT 0,
    sent_at     TEXT,
    PRIMARY KEY (campaign_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS email_recipients_status ON email_recipients(campaign_id, status);
  CREATE INDEX IF NOT EXISTS email_recipients_sent ON email_recipients(sent_at);
"#;

/// Quem recebe: `scope` = all | desktop | active30 | selected; `verified` = só email confirmado.
pub struct Audience<'a> {
    pub scope: &'a str,
    pub verified: bool,
    pub user_ids: &'a [String],
}

/// Um destinatário da fila.
pub struct Recipient {
    pub user_id: String,
    pub email: String,
    pub name: String,
    pub tries: i64,
}

/// Uma campanha pronta para enviar.
pub struct Campaign {
    pub id: String,
    pub subject: String,
    pub body: String,
    pub button_label: String,
    pub button_url: String,
}

impl Q<'_> {
    /// Contas que podem receber: pessoas de verdade com email, sem bots, sem a conta oficial,
    /// sem contas apagadas, desativadas, com exclusão marcada ou suspensas. Um email por endereço.
    pub fn email_audience(&self, a: &Audience) -> Vec<Value> {
        let now = now_iso();
        let mut sql = String::from(
            "SELECT u.id, u.username, u.display_name, u.email, u.avatar_color, u.avatar_id, u.email_verified
             FROM users u
             WHERE u.bot_server_id IS NULL AND u.official = 0 AND u.password_hash <> 'deleted'
               AND u.delete_at IS NULL AND u.deactivated_at IS NULL
               AND (u.banned_until IS NULL OR u.banned_until <= ?)
               AND trim(COALESCE(u.email, '')) LIKE '%_@_%'",
        );
        let mut p: Vec<Sql> = vec![Sql::Text(now)];
        if a.verified {
            sql.push_str(" AND u.email_verified = 1");
        }
        match a.scope {
            "desktop" => sql.push_str(
                " AND EXISTS (SELECT 1 FROM user_clients c WHERE c.user_id = u.id AND c.client = 'desktop')",
            ),
            "active30" => {
                sql.push_str(
                    " AND EXISTS (SELECT 1 FROM user_clients c WHERE c.user_id = u.id AND c.last_seen >= ?)",
                );
                let since = (chrono::Utc::now() - chrono::Duration::days(30))
                    .format("%Y-%m-%dT%H:%M:%S%.3fZ")
                    .to_string();
                p.push(Sql::Text(since));
            }
            "selected" => {
                if a.user_ids.is_empty() {
                    return vec![];
                }
                sql.push_str(&format!(
                    " AND u.id IN ({})",
                    vec!["?"; a.user_ids.len()].join(",")
                ));
                p.extend(a.user_ids.iter().map(|id| Sql::Text(id.clone())));
            }
            _ => {}
        }
        sql.push_str(" ORDER BY u.created_at ASC");
        let mut seen = HashSet::new();
        self.rows(&sql, p)
            .into_iter()
            .filter(|u| {
                let email = u["email"].as_str().unwrap_or_default().trim().to_lowercase();
                seen.insert(email)
            })
            .collect()
    }

    /// Cria a campanha com a fila de destinatários já montada. Devolve o id.
    #[allow(clippy::too_many_arguments)]
    pub fn create_email_campaign(
        &self,
        admin_id: &str,
        subject: &str,
        body: &str,
        button_label: &str,
        button_url: &str,
        audience: &str,
        people: &[Value],
    ) -> String {
        let id = new_id();
        ok(self.c.execute(
            "INSERT INTO email_campaigns (id, admin_id, subject, body, button_label, button_url, audience, status, total, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'sending', ?, ?)",
            params![id, admin_id, subject, body, button_label, button_url, audience, people.len() as i64, now_iso()],
        ));
        for u in people {
            let name = u["displayName"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .or(u["username"].as_str())
                .unwrap_or_default();
            ok(self.c.execute(
                "INSERT OR IGNORE INTO email_recipients (campaign_id, user_id, email, name) VALUES (?, ?, ?, ?)",
                params![id, u["id"].as_str().unwrap_or_default(), u["email"].as_str().unwrap_or_default().trim(), name],
            ));
        }
        id
    }

    /// Campanhas com números de enviados, falhas e pendentes (mais novas primeiro).
    pub fn email_campaigns(&self, only: Option<&str>) -> Vec<Value> {
        let mut sql = String::from(
            "SELECT c.id, c.admin_id, c.subject, c.body, c.button_label, c.button_url, c.audience, c.status, c.error,
                    c.total, c.created_at, c.finished_at,
                    a.username AS admin_username,
                    (SELECT COUNT(*) FROM email_recipients r WHERE r.campaign_id = c.id AND r.status = 'sent') AS sent,
                    (SELECT COUNT(*) FROM email_recipients r WHERE r.campaign_id = c.id AND r.status = 'failed') AS failed,
                    (SELECT COUNT(*) FROM email_recipients r WHERE r.campaign_id = c.id AND r.status = 'pending') AS pending
             FROM email_campaigns c LEFT JOIN users a ON a.id = c.admin_id",
        );
        let mut p = vec![];
        if let Some(id) = only {
            sql.push_str(" WHERE c.id = ?");
            p.push(Sql::Text(id.into()));
        }
        sql.push_str(" ORDER BY c.created_at DESC LIMIT 50");
        self.rows(&sql, p)
    }

    /// Detalhe de uma campanha com quem falhou e os últimos enviados.
    pub fn email_campaign(&self, id: &str) -> Option<Value> {
        let mut c = self.email_campaigns(Some(id)).into_iter().next()?;
        c["failures"] = json!(self.rows(
            "SELECT user_id, email, name, error FROM email_recipients WHERE campaign_id = ? AND status = 'failed' ORDER BY email LIMIT 200",
            vec![Sql::Text(id.into())],
        ));
        Some(c)
    }

    pub fn set_email_campaign_status(&self, id: &str, status: &str, error: Option<&str>) -> bool {
        let finished = matches!(status, "done" | "canceled").then(now_iso);
        ok(self.c.execute(
            "UPDATE email_campaigns SET status = ?, error = ?, finished_at = COALESCE(?, finished_at) WHERE id = ?",
            params![status, error, finished, id],
        )) > 0
    }

    pub fn email_campaign_status(&self, id: &str) -> Option<String> {
        ok(self
            .c
            .query_row("SELECT status FROM email_campaigns WHERE id = ?", [id], |r| r.get(0))
            .optional())
    }

    /// A campanha em envio mais antiga e o próximo destinatário dela.
    /// Campanha sem ninguém pendente vira `done` aqui.
    pub fn next_email(&self) -> Option<(Campaign, Recipient)> {
        loop {
            let campaign = ok(self
                .c
                .query_row(
                    "SELECT id, subject, body, button_label, button_url FROM email_campaigns
                     WHERE status = 'sending' ORDER BY created_at ASC LIMIT 1",
                    [],
                    |r| {
                        Ok(Campaign {
                            id: r.get(0)?,
                            subject: r.get(1)?,
                            body: r.get(2)?,
                            button_label: r.get(3)?,
                            button_url: r.get(4)?,
                        })
                    },
                )
                .optional())?;
            let next = ok(self
                .c
                .query_row(
                    "SELECT user_id, email, name, tries FROM email_recipients
                     WHERE campaign_id = ? AND status = 'pending' ORDER BY rowid LIMIT 1",
                    [&campaign.id],
                    |r| {
                        Ok(Recipient {
                            user_id: r.get(0)?,
                            email: r.get(1)?,
                            name: r.get(2)?,
                            tries: r.get(3)?,
                        })
                    },
                )
                .optional());
            match next {
                Some(r) => return Some((campaign, r)),
                None => {
                    self.set_email_campaign_status(&campaign.id, "done", None);
                }
            }
        }
    }

    /// Resultado de um envio: `sent`, `failed` (com o erro) ou de volta para `pending` (tentar de novo).
    pub fn mark_email(&self, campaign_id: &str, user_id: &str, status: &str, error: Option<&str>) {
        let sent_at = (status == "sent").then(now_iso);
        ok(self.c.execute(
            "UPDATE email_recipients SET status = ?, error = ?, sent_at = ?, tries = tries + 1
             WHERE campaign_id = ? AND user_id = ?",
            params![status, error, sent_at, campaign_id, user_id],
        ));
    }

    /// Falhas de volta para a fila (botão "Tentar de novo as que falharam").
    pub fn retry_failed_emails(&self, campaign_id: &str) -> usize {
        ok(self.c.execute(
            "UPDATE email_recipients SET status = 'pending', error = NULL, tries = 0 WHERE campaign_id = ? AND status = 'failed'",
            [campaign_id],
        ))
    }

    /// Emails enviados desde `since` (ISO), somando todas as campanhas.
    pub fn emails_sent_since(&self, since: &str) -> i64 {
        ok(self.c.query_row(
            "SELECT COUNT(*) FROM email_recipients WHERE sent_at >= ?",
            [since],
            |r| r.get(0),
        ))
    }

    /// Email da própria conta (para o envio de teste).
    pub fn user_email(&self, id: &str) -> Option<(String, String)> {
        ok(self
            .c
            .query_row(
                "SELECT COALESCE(email, ''), CASE WHEN trim(COALESCE(display_name, '')) <> '' THEN display_name ELSE username END FROM users WHERE id = ?",
                [id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional())
        .filter(|(e, _)| !e.trim().is_empty())
    }
}

//! Mensagens agendadas (saem sozinhas na hora marcada) e lembretes de mensagens.
use super::{Q, ok};
use crate::ids::{new_id, now_iso};
use rusqlite::params;

/// Quantas mensagens agendadas cada pessoa pode ter esperando.
pub const MAX_SCHEDULED: i64 = 100;
/// Quantos lembretes cada pessoa pode ter (pendentes e já avisados).
pub const MAX_REMINDERS: i64 = 200;

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledRow {
    pub id: String,
    pub user_id: String,
    pub channel_id: String,
    pub content: String,
    pub send_at: String,
    pub created_at: String,
}

#[derive(Clone)]
pub struct ReminderRow {
    pub id: String,
    pub user_id: String,
    pub message_id: String,
    pub channel_id: String,
    pub remind_at: String,
    pub created_at: String,
    pub fired: bool,
    pub seen: bool,
}

fn scheduled_row(r: &rusqlite::Row) -> rusqlite::Result<ScheduledRow> {
    Ok(ScheduledRow {
        id: r.get(0)?,
        user_id: r.get(1)?,
        channel_id: r.get(2)?,
        content: r.get(3)?,
        send_at: r.get(4)?,
        created_at: r.get(5)?,
    })
}

fn reminder_row(r: &rusqlite::Row) -> rusqlite::Result<ReminderRow> {
    Ok(ReminderRow {
        id: r.get(0)?,
        user_id: r.get(1)?,
        message_id: r.get(2)?,
        channel_id: r.get(3)?,
        remind_at: r.get(4)?,
        created_at: r.get(5)?,
        fired: r.get::<_, i64>(6)? != 0,
        seen: r.get::<_, i64>(7)? != 0,
    })
}

const SCHEDULED_COLS: &str = "id, user_id, channel_id, content, send_at, created_at";
const REMINDER_COLS: &str = "id, user_id, message_id, channel_id, remind_at, created_at, fired, seen";

impl Q<'_> {
    // ---------- mensagens agendadas ----------

    pub fn scheduled_count(&self, user_id: &str) -> i64 {
        ok(self.c.query_row(
            "SELECT COUNT(*) FROM scheduled_messages WHERE user_id = ?",
            [user_id],
            |r| r.get(0),
        ))
    }

    pub fn add_scheduled(&self, user_id: &str, channel_id: &str, content: &str, send_at: &str) -> ScheduledRow {
        let row = ScheduledRow {
            id: new_id(),
            user_id: user_id.into(),
            channel_id: channel_id.into(),
            content: content.into(),
            send_at: send_at.into(),
            created_at: now_iso(),
        };
        ok(self.c.execute(
            "INSERT INTO scheduled_messages (id, user_id, channel_id, content, send_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            params![row.id, row.user_id, row.channel_id, row.content, row.send_at, row.created_at],
        ));
        row
    }

    pub fn scheduled(&self, id: &str) -> Option<ScheduledRow> {
        self.c
            .query_row(
                &format!("SELECT {SCHEDULED_COLS} FROM scheduled_messages WHERE id = ?"),
                [id],
                scheduled_row,
            )
            .ok()
    }

    /// Agendadas da pessoa, da que sai primeiro para a última.
    pub fn scheduled_of(&self, user_id: &str) -> Vec<ScheduledRow> {
        let mut st = ok(self.c.prepare_cached(&format!(
            "SELECT {SCHEDULED_COLS} FROM scheduled_messages WHERE user_id = ? ORDER BY send_at"
        )));
        ok(ok(st.query_map([user_id], scheduled_row)).collect())
    }

    pub fn update_scheduled(&self, id: &str, content: &str, send_at: &str) {
        ok(self.c.execute(
            "UPDATE scheduled_messages SET content = ?, send_at = ? WHERE id = ?",
            params![content, send_at, id],
        ));
    }

    pub fn delete_scheduled(&self, id: &str) {
        ok(self.c.execute("DELETE FROM scheduled_messages WHERE id = ?", [id]));
    }

    /// Agendadas cuja hora já chegou (no máximo `limit` por vez).
    pub fn due_scheduled(&self, now: &str, limit: i64) -> Vec<ScheduledRow> {
        let mut st = ok(self.c.prepare_cached(&format!(
            "SELECT {SCHEDULED_COLS} FROM scheduled_messages WHERE send_at <= ? ORDER BY send_at LIMIT ?"
        )));
        ok(ok(st.query_map(params![now, limit], scheduled_row)).collect())
    }

    // ---------- lembretes ----------

    pub fn reminder_count(&self, user_id: &str) -> i64 {
        ok(self.c.query_row(
            "SELECT COUNT(*) FROM reminders WHERE user_id = ?",
            [user_id],
            |r| r.get(0),
        ))
    }

    pub fn add_reminder(&self, user_id: &str, message_id: &str, channel_id: &str, remind_at: &str) -> ReminderRow {
        let row = ReminderRow {
            id: new_id(),
            user_id: user_id.into(),
            message_id: message_id.into(),
            channel_id: channel_id.into(),
            remind_at: remind_at.into(),
            created_at: now_iso(),
            fired: false,
            seen: false,
        };
        ok(self.c.execute(
            "INSERT INTO reminders (id, user_id, message_id, channel_id, remind_at, created_at, fired, seen) VALUES (?, ?, ?, ?, ?, ?, 0, 0)",
            params![row.id, row.user_id, row.message_id, row.channel_id, row.remind_at, row.created_at],
        ));
        row
    }

    pub fn reminder(&self, id: &str) -> Option<ReminderRow> {
        self.c
            .query_row(
                &format!("SELECT {REMINDER_COLS} FROM reminders WHERE id = ?"),
                [id],
                reminder_row,
            )
            .ok()
    }

    /// Lembretes da pessoa: os já avisados primeiro (mais recente no topo), depois os próximos.
    pub fn reminders_of(&self, user_id: &str) -> Vec<ReminderRow> {
        let mut st = ok(self.c.prepare_cached(&format!(
            "SELECT {REMINDER_COLS} FROM reminders WHERE user_id = ?
             ORDER BY fired DESC, CASE WHEN fired = 1 THEN remind_at END DESC, remind_at"
        )));
        ok(ok(st.query_map([user_id], reminder_row)).collect())
    }

    /// Muda a hora (adiar) e volta a esperar.
    pub fn snooze_reminder(&self, id: &str, remind_at: &str) {
        ok(self.c.execute(
            "UPDATE reminders SET remind_at = ?, fired = 0, seen = 0 WHERE id = ?",
            params![remind_at, id],
        ));
    }

    pub fn mark_reminders_seen(&self, user_id: &str, ids: &[String]) {
        for id in ids {
            ok(self.c.execute(
                "UPDATE reminders SET seen = 1 WHERE id = ? AND user_id = ? AND fired = 1",
                [id, user_id],
            ));
        }
    }

    pub fn delete_reminder(&self, id: &str) {
        ok(self.c.execute("DELETE FROM reminders WHERE id = ?", [id]));
    }

    /// Lembretes que venceram e ainda não avisaram; já ficam marcados como avisados.
    pub fn take_due_reminders(&self, now: &str, limit: i64) -> Vec<ReminderRow> {
        let rows: Vec<ReminderRow> = {
            let mut st = ok(self.c.prepare_cached(&format!(
                "SELECT {REMINDER_COLS} FROM reminders WHERE fired = 0 AND remind_at <= ? ORDER BY remind_at LIMIT ?"
            )));
            ok(ok(st.query_map(params![now, limit], reminder_row)).collect())
        };
        for r in &rows {
            ok(self.c.execute("UPDATE reminders SET fired = 1 WHERE id = ?", [&r.id]));
        }
        rows
    }
}

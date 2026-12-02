//! Estatísticas do servidor para o dono: entradas e saídas, mensagens, tempo de voz,
//! horários de pico e canais mais usados. Tudo calculado na hora a partir do que já existe
//! (mensagens, `members`, `activity`) e da tabela `voice_sessions`.
use super::{Q, ok};
use crate::voice::VoiceState;
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};

/// Tabela do tempo de voz, criada se faltar. A linha 'stats_start' marca desde quando saídas
/// e tempo de voz começaram a ser contados (entra só na primeira vez).
pub const SCHEMA: &str = "
  CREATE TABLE IF NOT EXISTS voice_sessions (
    server_id  TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at   TEXT NOT NULL,
    seconds    INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS voice_sessions_server ON voice_sessions(server_id, started_at);
  CREATE INDEX IF NOT EXISTS activity_server ON activity(server_id, kind, created_at);
  INSERT INTO activity (kind, created_at)
    SELECT 'stats_start', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE NOT EXISTS (SELECT 1 FROM activity WHERE kind = 'stats_start');
";

/// Membros que não são o Agente (bot) do servidor.
const NOT_BOT: &str = "(SELECT bot_server_id FROM users WHERE id = {col}) IS NULL";

fn not_bot(col: &str) -> String {
    NOT_BOT.replace("{col}", col)
}

/// Canal da mensagem dentro do servidor (Conversas contam no canal de onde saíram).
const MSG_FROM: &str = "FROM messages m
     JOIN channels c ON c.id = m.channel_id
     LEFT JOIN channels p ON p.id = c.parent_id
     WHERE COALESCE(c.server_id, p.server_id) = ?1
       AND m.deleted_at IS NULL";

impl Q<'_> {
    /// Guarda quanto tempo alguém ficou num canal de voz do servidor (chamadas privadas não contam).
    pub fn log_voice_session(&self, state: &VoiceState) {
        let Some(server_id) = state.server_id.as_deref() else { return };
        let Ok(start) = chrono::DateTime::parse_from_rfc3339(&state.joined_at) else { return };
        let now = chrono::Utc::now();
        let seconds = (now - start.with_timezone(&chrono::Utc)).num_seconds();
        if seconds < 5 {
            return;
        }
        // Registro de estatística: se falhar, não derruba nada.
        let _ = self.c.execute(
            "INSERT INTO voice_sessions (server_id, channel_id, user_id, started_at, ended_at, seconds)
             SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT bot_server_id FROM users WHERE id = ?3) IS NULL",
            params![
                server_id,
                state.channel_id,
                state.user_id,
                state.joined_at,
                crate::ids::now_iso(),
                seconds
            ],
        );
    }

    /// Números do servidor nos últimos `days` dias. `tz` é o fuso de quem olha, em minutos
    /// (ex.: -180 para Brasília), para os dias e horários saírem no horário dele.
    pub fn server_stats(&self, server_id: &str, days: i64, tz: i64) -> Value {
        let now = chrono::Utc::now();
        let iso = |d: chrono::DateTime<chrono::Utc>| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
        let since = iso(now - chrono::Duration::days(days));
        let prev = iso(now - chrono::Duration::days(days * 2));
        let until = iso(now + chrono::Duration::minutes(1));
        let shift = format!("{tz:+} minutes");
        // Quando o servidor começou a contar saídas e tempo de voz (antes disso só há entradas
        // pelos membros atuais).
        let started: Option<String> = ok(self
            .c
            .query_row("SELECT MIN(created_at) FROM activity WHERE kind = 'stats_start'", [], |r| r.get(0))
            .optional())
        .flatten();
        let cutoff = started.clone().unwrap_or_else(|| until.clone());

        let count = |sql: &str, from: &str, to: &str| -> i64 {
            ok(self.c.query_row(sql, params![server_id, from, to, cutoff], |r| r.get::<_, Option<i64>>(0)))
                .unwrap_or(0)
        };
        let joins_sql = format!(
            "SELECT (SELECT COUNT(*) FROM activity WHERE server_id = ?1 AND kind = 'member_join'
                       AND created_at >= ?2 AND created_at < ?3 AND {nb1})
                  + (SELECT COUNT(*) FROM members WHERE server_id = ?1 AND joined_at >= ?2
                       AND joined_at < ?3 AND joined_at < ?4 AND {nb2})",
            nb1 = not_bot("activity.user_id"),
            nb2 = not_bot("members.user_id"),
        );
        let leaves_sql = format!(
            "SELECT COUNT(*) FROM activity WHERE server_id = ?1 AND kind = 'member_leave'
               AND created_at >= ?2 AND created_at < ?3 AND ?4 IS NOT NULL AND {}",
            not_bot("activity.user_id")
        );
        let msgs_sql = format!(
            "SELECT COUNT(*) {MSG_FROM} AND m.created_at >= ?2 AND m.created_at < ?3 AND ?4 IS NOT NULL AND {}",
            not_bot("m.author_id")
        );
        let voice_sql = "SELECT SUM(seconds) FROM voice_sessions WHERE server_id = ?1
               AND started_at >= ?2 AND started_at < ?3 AND ?4 IS NOT NULL";
        let active_sql = format!(
            "SELECT COUNT(*) FROM (
               SELECT m.author_id AS u {MSG_FROM} AND m.created_at >= ?2 AND m.created_at < ?3 AND ?4 IS NOT NULL AND {}
               UNION
               SELECT user_id FROM voice_sessions WHERE server_id = ?1 AND started_at >= ?2 AND started_at < ?3)",
            not_bot("m.author_id")
        );
        let period = |from: &str, to: &str| {
            json!({
                "joins": count(&joins_sql, from, to),
                "leaves": count(&leaves_sql, from, to),
                "messages": count(&msgs_sql, from, to),
                "voiceSeconds": count(voice_sql, from, to),
                "activeMembers": count(&active_sql, from, to),
            })
        };
        let members: i64 = ok(self.c.query_row(
            &format!("SELECT COUNT(*) FROM members WHERE server_id = ? AND {}", not_bot("members.user_id")),
            [server_id],
            |r| r.get(0),
        ));

        // Dia a dia, no fuso de quem olha.
        let mut daily: std::collections::BTreeMap<String, [i64; 4]> = Default::default();
        let mut add_daily = |sql: String, idx: usize| {
            let mut st = ok(self.c.prepare(&sql));
            let rows = ok(st.query_map(params![server_id, since, until, cutoff, shift], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?.unwrap_or(0)))
            }));
            for (day, n) in rows.flatten() {
                daily.entry(day).or_default()[idx] += n;
            }
        };
        add_daily(
            format!(
                "SELECT date(created_at, ?5), COUNT(*) FROM activity WHERE server_id = ?1 AND kind = 'member_join'
                   AND created_at >= ?2 AND created_at < ?3 AND {} GROUP BY 1",
                not_bot("activity.user_id")
            ),
            0,
        );
        add_daily(
            format!(
                "SELECT date(joined_at, ?5), COUNT(*) FROM members WHERE server_id = ?1 AND joined_at >= ?2
                   AND joined_at < ?3 AND joined_at < ?4 AND {} GROUP BY 1",
                not_bot("members.user_id")
            ),
            0,
        );
        add_daily(
            format!(
                "SELECT date(created_at, ?5), COUNT(*) FROM activity WHERE server_id = ?1 AND kind = 'member_leave'
                   AND created_at >= ?2 AND created_at < ?3 AND ?4 IS NOT NULL AND {} GROUP BY 1",
                not_bot("activity.user_id")
            ),
            1,
        );
        add_daily(
            format!(
                "SELECT date(m.created_at, ?5), COUNT(*) {MSG_FROM} AND m.created_at >= ?2 AND m.created_at < ?3
                   AND ?4 IS NOT NULL AND {} GROUP BY 1",
                not_bot("m.author_id")
            ),
            2,
        );
        add_daily(
            "SELECT date(started_at, ?5), SUM(seconds) FROM voice_sessions WHERE server_id = ?1
               AND started_at >= ?2 AND started_at < ?3 AND ?4 IS NOT NULL GROUP BY 1"
                .into(),
            3,
        );
        let daily: Vec<Value> = daily
            .into_iter()
            .map(|(day, [joins, leaves, messages, voice])| {
                json!({ "day": day, "joins": joins, "leaves": leaves, "messages": messages, "voiceSeconds": voice })
            })
            .collect();

        // Horários de pico: mensagens + entradas na voz por dia da semana (0 = domingo) e hora.
        let mut heat = vec![vec![0i64; 24]; 7];
        let heat_sql = format!(
            "SELECT CAST(strftime('%w', t, ?5) AS INTEGER), CAST(strftime('%H', t, ?5) AS INTEGER), COUNT(*) FROM (
               SELECT m.created_at AS t {MSG_FROM} AND m.created_at >= ?2 AND m.created_at < ?3 AND ?4 IS NOT NULL AND {}
               UNION ALL
               SELECT started_at FROM voice_sessions WHERE server_id = ?1 AND started_at >= ?2 AND started_at < ?3)
             GROUP BY 1, 2",
            not_bot("m.author_id")
        );
        {
            let mut st = ok(self.c.prepare(&heat_sql));
            let rows = ok(st.query_map(params![server_id, since, until, cutoff, shift], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
            }));
            for (d, h, n) in rows.flatten() {
                if (0..7).contains(&d) && (0..24).contains(&h) {
                    heat[d as usize][h as usize] += n;
                }
            }
        }

        let list = |sql: String| -> Vec<Value> {
            let mut st = ok(self.c.prepare(&sql));
            let rows = ok(st.query_map(params![server_id, since, until], |r| {
                Ok(json!({
                    "id": r.get::<_, String>(0)?,
                    "name": r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    "value": r.get::<_, i64>(2)?,
                }))
            }));
            rows.flatten().collect()
        };
        let text_channels = list(format!(
            "SELECT COALESCE(p.id, c.id), COALESCE(p.name, c.name), COUNT(*) {MSG_FROM}
               AND m.created_at >= ?2 AND m.created_at < ?3 AND {}
             GROUP BY 1 ORDER BY 3 DESC LIMIT 8",
            not_bot("m.author_id")
        ));
        let voice_channels = list(
            "SELECT v.channel_id, c.name, SUM(v.seconds) FROM voice_sessions v
               LEFT JOIN channels c ON c.id = v.channel_id
             WHERE v.server_id = ?1 AND v.started_at >= ?2 AND v.started_at < ?3
             GROUP BY 1 ORDER BY 3 DESC LIMIT 8"
                .into(),
        );
        let top_chatters = list(format!(
            "SELECT m.author_id, NULL, COUNT(*) {MSG_FROM}
               AND m.created_at >= ?2 AND m.created_at < ?3 AND {}
             GROUP BY 1 ORDER BY 3 DESC LIMIT 5",
            not_bot("m.author_id")
        ));
        let top_voice = list(
            "SELECT user_id, NULL, SUM(seconds) FROM voice_sessions
             WHERE server_id = ?1 AND started_at >= ?2 AND started_at < ?3
             GROUP BY 1 ORDER BY 3 DESC LIMIT 5"
                .into(),
        );

        json!({
            "days": days,
            "members": members,
            "since": since,
            "trackingSince": started,
            "current": period(&since, &until),
            "previous": period(&prev, &since),
            "daily": daily,
            "heatmap": heat,
            "textChannels": text_channels,
            "voiceChannels": voice_channels,
            "topChatters": top_chatters,
            "topVoice": top_voice,
        })
    }
}

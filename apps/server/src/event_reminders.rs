//! Lembrete dos eventos para quem marcou "Vou": um aviso 15 minutos antes e outro
//! quando o evento começa. Roda a cada 30 s e avisa os eventos cujo horário passou
//! pela janela desde a última volta, então mudar a hora de um evento já vale e
//! nada é avisado duas vezes. Quem está sem o app aberto não recebe.
use crate::App;
use crate::ids::now_iso;
use serde_json::json;
use std::sync::Arc;

/// Antecedência do primeiro aviso.
const SOON: chrono::Duration = chrono::Duration::minutes(15);

fn iso(t: chrono::DateTime<chrono::Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub fn spawn(app: &Arc<App>) {
    let weak = Arc::downgrade(app);
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(30));
        let mut last = chrono::Utc::now();
        loop {
            tick.tick().await;
            let Some(app) = weak.upgrade() else { break };
            let now = chrono::Utc::now();
            app.remind_events("soon", &iso(last + SOON), &iso(now + SOON));
            app.remind_events("start", &iso(last), &iso(now));
            last = now;
        }
    });
}

impl App {
    /// Avisa os eventos que começam em (from, to].
    fn remind_events(&self, kind: &str, from: &str, to: &str) {
        let q = self.store.q();
        for event in q.events_starting_between(from, to) {
            let users: Vec<String> = event
                .rsvps
                .iter()
                .filter(|r| r.status == "going" && q.can_access(&r.user_id, &event.channel_id))
                .map(|r| r.user_id.clone())
                .collect();
            if users.is_empty() {
                continue;
            }
            let server_name = q.server(&event.server_id).map(|s| s.name).unwrap_or_default();
            let voice_name = event
                .voice_channel_id
                .as_deref()
                .and_then(|id| q.channel(id))
                .map(|c| c.name);
            self.to_users(
                &users,
                "event:remind",
                &json!({
                    "kind": kind,
                    "event": event,
                    "serverName": server_name,
                    "voiceChannelName": voice_name,
                    "at": now_iso(),
                }),
            );
        }
    }
}

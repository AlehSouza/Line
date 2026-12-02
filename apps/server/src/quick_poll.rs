//! Enquete rápida da chamada: alguém na voz (canal de voz ou chamada no privado) lança uma
//! pergunta com 2 a 5 opções e um tempo curto; quem está na chamada vota com um clique e o
//! resultado aparece ao vivo para todos. Fica só em memória, como a voz e a música: some quando
//! a chamada esvazia ou quando alguém lança a próxima.
//!
//! Travas: banco (`store.q()`) → voz → enquete, sempre nessa ordem.
use crate::App;
use crate::perms::{self, has};
use crate::store::{Q, lock};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

/// Tempos que o app oferece (segundos).
const DURATIONS: [u64; 5] = [15, 30, 60, 120, 300];
const MAX_OPTIONS: usize = 5;
const MAX_QUESTION: usize = 120;
const MAX_OPTION: usize = 60;

pub struct QuickPoll {
    id: String,
    channel_id: String,
    created_by: String,
    question: String,
    options: Vec<String>,
    /// Quem votou em qual opção (uma por pessoa; dá para trocar ou tirar).
    votes: HashMap<String, usize>,
    duration_secs: u64,
    ends_at_ms: u64,
    ended: bool,
}

#[derive(Default)]
pub struct QuickPollRegistry {
    polls: HashMap<String, QuickPoll>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn poll_json(p: &QuickPoll) -> Value {
    let now = now_ms();
    json!({
        "id": p.id,
        "channelId": p.channel_id,
        "createdBy": p.created_by,
        "question": p.question,
        "options": p.options,
        "votes": p.votes,
        "durationSecs": p.duration_secs,
        // O app conta o tempo pelo próprio relógio a partir daqui (sem depender do horário do PC).
        "remainingMs": if p.ended { 0 } else { p.ends_at_ms.saturating_sub(now) },
        "ended": p.ended,
    })
}

fn clean(s: Option<&str>, max: usize) -> String {
    s.unwrap_or("")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max)
        .collect()
}

/// Canal de voz em que a pessoa está agora (pela própria janela).
fn my_call(app: &App, me: &str, sid: socketioxide::socket::Sid) -> Option<String> {
    lock(&app.voice)
        .get(me)
        .filter(|v| v.sid == sid)
        .map(|v| v.state.channel_id.clone())
}

impl App {
    fn emit_quick_poll(&self, q: &Q, channel_id: &str) {
        let poll = lock(&self.quick_polls).polls.get(channel_id).map(poll_json);
        self.to_channel(
            q,
            channel_id,
            "voicepoll:state",
            &json!({ "channelId": channel_id, "poll": poll }),
        );
    }

    /// Enquetes que o usuário enxerga (ao conectar).
    pub fn quick_poll_snapshot(&self, q: &Q, user_id: &str) -> Vec<Value> {
        let list: Vec<(String, Value)> = lock(&self.quick_polls)
            .polls
            .values()
            .map(|p| (p.channel_id.clone(), poll_json(p)))
            .collect();
        list.into_iter()
            .filter(|(c, _)| q.can_access(user_id, c))
            .map(|(_, v)| v)
            .collect()
    }

    /// Alguém saiu da voz: se a chamada esvaziou, a enquete some junto.
    pub fn quick_poll_on_voice_left(&self, q: &Q, channel_id: &str) {
        if lock(&self.voice).count_in_channel(channel_id, "") > 0 {
            return;
        }
        if lock(&self.quick_polls).polls.remove(channel_id).is_some() {
            self.emit_quick_poll(q, channel_id);
        }
    }
}

/// Lança uma enquete na chamada em que a pessoa está.
pub fn start(app: &Arc<App>, me: &str, sid: socketioxide::socket::Sid, d: &Value) -> Result<(), &'static str> {
    let question = clean(d.get("question").and_then(|v| v.as_str()), MAX_QUESTION);
    if question.is_empty() {
        return Err("Escreva a pergunta");
    }
    let options: Vec<String> = d
        .get("options")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .map(|o| clean(o.as_str(), MAX_OPTION))
                .filter(|o| !o.is_empty())
                .take(MAX_OPTIONS)
                .collect()
        })
        .unwrap_or_default();
    if options.len() < 2 {
        return Err("Coloque pelo menos duas opções");
    }
    let secs = d.get("seconds").and_then(|v| v.as_u64()).unwrap_or(60);
    let secs = DURATIONS
        .into_iter()
        .min_by_key(|x| x.abs_diff(secs))
        .unwrap_or(60);

    let q = app.store.q();
    let Some(channel_id) = my_call(app, me, sid) else {
        return Err("Entre na chamada para lançar uma enquete");
    };
    if !has(q.channel_permissions(me, &channel_id), perms::CREATE_POLLS) {
        return Err("Você não tem permissão para criar enquetes aqui");
    }
    let id = {
        let mut reg = lock(&app.quick_polls);
        if reg.polls.get(&channel_id).is_some_and(|p| !p.ended) {
            return Err("Já tem uma enquete rolando nesta chamada");
        }
        let id = crate::ids::new_id();
        reg.polls.insert(
            channel_id.clone(),
            QuickPoll {
                id: id.clone(),
                channel_id: channel_id.clone(),
                created_by: me.to_string(),
                question,
                options,
                votes: HashMap::new(),
                duration_secs: secs,
                ends_at_ms: now_ms() + secs * 1000,
                ended: false,
            },
        );
        id
    };
    app.emit_quick_poll(&q, &channel_id);
    drop(q);

    let app = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(secs * 1000)).await;
        let q = app.store.q();
        finish(&app, &q, &channel_id, &id);
    });
    Ok(())
}

/// Encerra a enquete (tempo acabou ou quem criou encerrou antes).
fn finish(app: &App, q: &Q, channel_id: &str, poll_id: &str) {
    let changed = match lock(&app.quick_polls).polls.get_mut(channel_id) {
        Some(p) if p.id == poll_id && !p.ended => {
            p.ended = true;
            true
        }
        _ => false,
    };
    if changed {
        app.emit_quick_poll(q, channel_id);
    }
}

/// Vota numa opção (clicar de novo na mesma tira o voto). Só quem está na chamada.
pub fn vote(app: &App, me: &str, sid: socketioxide::socket::Sid, d: &Value) {
    let (Some(poll_id), Some(option)) = (
        d.get("pollId").and_then(|v| v.as_str()),
        d.get("option").and_then(|v| v.as_u64()),
    ) else {
        return;
    };
    let q = app.store.q();
    let Some(channel_id) = my_call(app, me, sid) else {
        return;
    };
    let changed = {
        let mut reg = lock(&app.quick_polls);
        match reg.polls.get_mut(&channel_id) {
            Some(p) if p.id == poll_id && !p.ended && (option as usize) < p.options.len() => {
                let option = option as usize;
                if p.votes.get(me) == Some(&option) {
                    p.votes.remove(me);
                } else {
                    p.votes.insert(me.to_string(), option);
                }
                true
            }
            _ => false,
        }
    };
    if changed {
        app.emit_quick_poll(&q, &channel_id);
    }
}

/// Quem lançou encerra antes do tempo.
pub fn end(app: &App, me: &str, d: &Value) {
    let Some(poll_id) = d.get("pollId").and_then(|v| v.as_str()) else {
        return;
    };
    let q = app.store.q();
    let channel_id = lock(&app.quick_polls)
        .polls
        .values()
        .find(|p| p.id == poll_id && p.created_by == me)
        .map(|p| p.channel_id.clone());
    if let Some(channel_id) = channel_id {
        finish(app, &q, &channel_id, poll_id);
    }
}

use crate::ids::now_iso;
use serde::Serialize;
use socketioxide::socket::Sid;
use std::collections::HashMap;

/// Estado de alguém conectado a um canal de voz (ou chamada de DM).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceState {
    pub user_id: String,
    pub channel_id: String,
    pub server_id: Option<String>,
    pub muted: bool,
    pub deafened: bool,
    pub camera_stream_id: Option<String>,
    pub screen_stream_id: Option<String>,
    /// Silenciado / com áudio desativado por um moderador do servidor.
    pub server_muted: bool,
    pub server_deafened: bool,
    pub joined_at: String,
    /// Canal palco: está no palco (fala). Fora dele fica na plateia, só ouvindo.
    pub on_stage: bool,
    /// Canal palco: quando levantou a mão para falar (None = mão abaixada).
    pub hand_raised_at: Option<String>,
}

#[derive(Clone)]
pub struct VoiceEntry {
    pub state: VoiceState,
    /// A conexão (janela) que está na voz. Cada usuário fica em um canal por vez.
    pub sid: Sid,
}

/// Patch vindo do cliente; cada campo só vale se tiver o tipo certo.
#[derive(Default)]
pub struct VoicePatch {
    pub muted: Option<bool>,
    pub deafened: Option<bool>,
    pub camera_stream_id: Option<Option<String>>,
    pub screen_stream_id: Option<Option<String>>,
}

impl VoicePatch {
    pub fn from_json(v: &serde_json::Value) -> Self {
        let stream = |key: &str| match v.get(key) {
            Some(serde_json::Value::Null) => Some(None),
            Some(serde_json::Value::String(s)) => Some(Some(s.chars().take(100).collect())),
            _ => None,
        };
        Self {
            muted: v.get("muted").and_then(|x| x.as_bool()),
            deafened: v.get("deafened").and_then(|x| x.as_bool()),
            camera_stream_id: stream("cameraStreamId"),
            screen_stream_id: stream("screenStreamId"),
        }
    }
}

/// Quem está em qual canal de voz. Fica só em memória: reiniciar o servidor derruba as chamadas.
#[derive(Default)]
pub struct VoiceRegistry {
    by_user: HashMap<String, VoiceEntry>,
    /// Status temporário de cada canal de voz; some quando o canal esvazia.
    statuses: HashMap<String, String>,
    /// Último efeito sonoro de cada pessoa (para ninguém metralhar a chamada).
    last_sound: HashMap<String, std::time::Instant>,
    /// Quem foi movido por um moderador para um canal: entra mesmo se ele estiver cheio.
    move_passes: HashMap<String, String>,
}

impl VoiceRegistry {
    pub fn get(&self, user_id: &str) -> Option<&VoiceEntry> {
        self.by_user.get(user_id)
    }

    /// Pode tocar outro efeito sonoro agora? (um a cada 300 ms por pessoa)
    pub fn sound_allowed(&mut self, user_id: &str) -> bool {
        let now = std::time::Instant::now();
        match self.last_sound.get(user_id) {
            Some(t) if now.duration_since(*t).as_millis() < 300 => false,
            _ => {
                self.last_sound.insert(user_id.to_string(), now);
                true
            }
        }
    }

    pub fn join(
        &mut self,
        user_id: &str,
        sid: Sid,
        channel_id: &str,
        server_id: Option<String>,
        muted: bool,
        deafened: bool,
    ) -> VoiceState {
        let state = VoiceState {
            user_id: user_id.to_string(),
            channel_id: channel_id.to_string(),
            server_id,
            muted,
            deafened,
            camera_stream_id: None,
            screen_stream_id: None,
            server_muted: false,
            server_deafened: false,
            joined_at: now_iso(),
            on_stage: false,
            hand_raised_at: None,
        };
        self.by_user.insert(
            user_id.to_string(),
            VoiceEntry {
                state: state.clone(),
                sid,
            },
        );
        state
    }

    pub fn update(&mut self, user_id: &str, patch: VoicePatch) -> Option<VoiceState> {
        let entry = self.by_user.get_mut(user_id)?;
        let s = &mut entry.state;
        if let Some(m) = patch.muted {
            s.muted = m;
        }
        if let Some(d) = patch.deafened {
            s.deafened = d;
        }
        if let Some(c) = patch.camera_stream_id {
            s.camera_stream_id = c;
        }
        if let Some(c) = patch.screen_stream_id {
            s.screen_stream_id = c;
        }
        Some(s.clone())
    }

    /// Tira o usuário da voz. O bool diz se o canal ficou vazio e perdeu o status.
    /// Silenciar / desativar áudio no servidor (moderação).
    pub fn set_server_flags(
        &mut self,
        user_id: &str,
        muted: Option<bool>,
        deafened: Option<bool>,
    ) -> Option<VoiceState> {
        let s = &mut self.by_user.get_mut(user_id)?.state;
        if let Some(m) = muted {
            s.server_muted = m;
        }
        if let Some(d) = deafened {
            s.server_deafened = d;
        }
        Some(s.clone())
    }

    /// Canal palco: sobe (true) ou desce (false) do palco. Descer muta e desliga câmera e tela.
    /// Em qualquer caso a mão abaixa.
    pub fn set_on_stage(&mut self, user_id: &str, on: bool) -> Option<VoiceState> {
        let s = &mut self.by_user.get_mut(user_id)?.state;
        s.on_stage = on;
        s.hand_raised_at = None;
        if !on {
            s.muted = true;
            s.camera_stream_id = None;
            s.screen_stream_id = None;
        }
        Some(s.clone())
    }

    /// Canal palco: levanta ou abaixa a mão (só quem está na plateia levanta).
    pub fn set_hand(&mut self, user_id: &str, raised: bool) -> Option<VoiceState> {
        let s = &mut self.by_user.get_mut(user_id)?.state;
        if raised && s.on_stage {
            return None;
        }
        if raised == s.hand_raised_at.is_some() {
            return None;
        }
        s.hand_raised_at = raised.then(now_iso);
        Some(s.clone())
    }

    /// O canal virou palco (`stage` = true) ou deixou de ser: todo mundo nele recomeça na plateia
    /// (mutado, sem câmera e sem tela) ou fica livre. Devolve os estados que mudaram.
    pub fn reset_stage(&mut self, channel_id: &str, stage: bool) -> Vec<VoiceState> {
        let mut out = Vec::new();
        for e in self.by_user.values_mut() {
            let s = &mut e.state;
            if s.channel_id != channel_id {
                continue;
            }
            s.on_stage = false;
            s.hand_raised_at = None;
            if stage {
                s.muted = true;
                s.camera_stream_id = None;
                s.screen_stream_id = None;
            }
            out.push(s.clone());
        }
        out
    }

    pub fn leave(&mut self, user_id: &str) -> Option<(VoiceState, bool)> {
        let state = self.by_user.remove(user_id)?.state;
        let empty = !self
            .by_user
            .values()
            .any(|e| e.state.channel_id == state.channel_id);
        let cleared = empty && self.statuses.remove(&state.channel_id).is_some();
        Some((state, cleared))
    }

    /// Define (ou limpa, com texto vazio) o status do canal. Só quem está no canal pode mexer.
    pub fn set_status(
        &mut self,
        user_id: &str,
        channel_id: &str,
        status: &str,
    ) -> Option<Option<String>> {
        if self.by_user.get(user_id)?.state.channel_id != channel_id {
            return None;
        }
        let status: String = status.trim().chars().take(100).collect();
        if status.is_empty() {
            self.statuses.remove(channel_id);
            Some(None)
        } else {
            self.statuses.insert(channel_id.to_string(), status.clone());
            Some(Some(status))
        }
    }

    pub fn statuses(&self) -> Vec<(String, String)> {
        self.statuses
            .iter()
            .map(|(c, s)| (c.clone(), s.clone()))
            .collect()
    }

    /// Libera a próxima entrada da pessoa nesse canal mesmo com o limite cheio (movida por moderador).
    pub fn grant_move_pass(&mut self, user_id: &str, channel_id: &str) {
        self.move_passes
            .insert(user_id.to_string(), channel_id.to_string());
    }

    /// Usa (e apaga) a liberação de entrada da pessoa; true se era para esse canal.
    pub fn take_move_pass(&mut self, user_id: &str, channel_id: &str) -> bool {
        self.move_passes
            .remove(user_id)
            .is_some_and(|c| c == channel_id)
    }

    /// Quantas pessoas estão no canal, sem contar `except`.
    pub fn count_in_channel(&self, channel_id: &str, except: &str) -> usize {
        self.by_user
            .values()
            .filter(|e| e.state.channel_id == channel_id && e.state.user_id != except)
            .count()
    }

    pub fn in_channel(&self, channel_id: &str) -> Vec<VoiceState> {
        let mut v: Vec<VoiceState> = self
            .by_user
            .values()
            .filter(|e| e.state.channel_id == channel_id)
            .map(|e| e.state.clone())
            .collect();
        v.sort_by(|a, b| a.joined_at.cmp(&b.joined_at));
        v
    }

    pub fn all(&self) -> Vec<VoiceEntry> {
        self.by_user.values().cloned().collect()
    }
}

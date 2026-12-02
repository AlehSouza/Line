use socketioxide::socket::Sid;
use std::collections::{HashMap, HashSet};

#[derive(Default)]
struct Entry {
    sockets: HashSet<Sid>,
    /// Sockets que reportaram inatividade (sem mouse/teclado há um tempo).
    idle_sockets: HashSet<Sid>,
    /// Por onde cada conexão entrou: (cliente, sistema). Só para o painel admin.
    clients: HashMap<Sid, crate::clients::ClientInfo>,
}

/// Guarda em memória quem está conectado. A presença final combina:
/// - conexões abertas (nenhuma = offline)
/// - status escolhido (invisível = offline para os outros, ocupado = dnd)
/// - inatividade (todas as conexões ociosas = ausente)
#[derive(Default)]
pub struct PresenceTracker {
    entries: HashMap<String, Entry>,
}

impl PresenceTracker {
    /// Devolve true se o usuário acabou de ficar online.
    pub fn connect(&mut self, user_id: &str, sid: Sid) -> bool {
        let entry = self.entries.entry(user_id.to_string()).or_default();
        let was_online = !entry.sockets.is_empty();
        entry.sockets.insert(sid);
        !was_online
    }

    /// Devolve true se o usuário acabou de ficar offline.
    pub fn disconnect(&mut self, user_id: &str, sid: Sid) -> bool {
        let Some(entry) = self.entries.get_mut(user_id) else {
            return false;
        };
        entry.sockets.remove(&sid);
        entry.idle_sockets.remove(&sid);
        entry.clients.remove(&sid);
        if entry.sockets.is_empty() {
            self.entries.remove(user_id);
            return true;
        }
        false
    }

    pub fn set_idle(&mut self, user_id: &str, sid: Sid, idle: bool) {
        if let Some(entry) = self.entries.get_mut(user_id) {
            if idle {
                entry.idle_sockets.insert(sid);
            } else {
                entry.idle_sockets.remove(&sid);
            }
        }
    }

    /// Quem tem alguma conexão aberta agora (o painel admin conta como online).
    pub fn online_ids(&self) -> Vec<String> {
        self.entries
            .iter()
            .filter(|(_, e)| !e.sockets.is_empty())
            .map(|(id, _)| id.clone())
            .collect()
    }

    pub fn set_client(&mut self, user_id: &str, sid: Sid, client: crate::clients::ClientInfo) {
        if let Some(entry) = self.entries.get_mut(user_id) {
            entry.clients.insert(sid, client);
        }
    }

    /// Por onde a conta está conectada agora (uma linha por conexão).
    pub fn clients_of(&self, user_id: &str) -> Vec<(crate::clients::ClientInfo, bool)> {
        self.entries
            .get(user_id)
            .map(|e| {
                e.clients
                    .iter()
                    .map(|(sid, c)| (c.clone(), e.idle_sockets.contains(sid)))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Quantas pessoas online agora por cliente (uma pessoa conta em cada cliente que tem aberto).
    pub fn client_counts(&self) -> HashMap<&'static str, usize> {
        let mut out: HashMap<&'static str, usize> = HashMap::new();
        for e in self.entries.values().filter(|e| !e.sockets.is_empty()) {
            let set: HashSet<&'static str> = e.clients.values().map(|c| c.client).collect();
            for c in set {
                *out.entry(c).or_default() += 1;
            }
        }
        out
    }

    /// Conexões abertas da conta agora (abas, apps) e quantas estão ociosas. Usado pelo painel admin.
    pub fn connections(&self, user_id: &str) -> (usize, usize) {
        self.entries
            .get(user_id)
            .map(|e| (e.sockets.len(), e.idle_sockets.len()))
            .unwrap_or((0, 0))
    }

    pub fn resolve(&self, user_id: &str, status: &str) -> &'static str {
        let Some(entry) = self.entries.get(user_id).filter(|e| !e.sockets.is_empty()) else {
            return "offline";
        };
        match status {
            "invisible" => "offline",
            "dnd" => "dnd",
            "idle" => "idle",
            _ if entry.idle_sockets.len() == entry.sockets.len() => "idle",
            _ => "online",
        }
    }
}

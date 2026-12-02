//! Conta oficial do Line: manda avisos na DM da pessoa e ninguém responde.
use crate::App;
use crate::store::{OFFICIAL_ID, Q};

/// Nomes que lembram a conta oficial (comparados já normalizados).
const RESERVED: [&str; 16] = [
    "line",
    "lineoficial",
    "lineofficial",
    "oficialline",
    "officialline",
    "equipeline",
    "lineequipe",
    "suporteline",
    "linesuporte",
    "linesupport",
    "lineteam",
    "teamline",
    "lineadmin",
    "adminline",
    "linestaff",
    "moderacaoline",
];

/// O nome tenta se passar pela conta oficial?
pub fn impersonates(name: &str) -> bool {
    let n = crate::blocklist::normalize(name);
    RESERVED.contains(&n.as_str())
}

impl App {
    /// Manda `text` da conta oficial para a DM da pessoa (cria a conversa se precisar).
    pub fn official_say(&self, q: &Q, user_id: &str, text: &str) -> bool {
        let Some(row) = q.user_row(user_id) else {
            return false;
        };
        if row.official || row.bot_server_id.is_some() || row.password_hash == "deleted" {
            return false;
        }
        let channel = match q.find_direct_dm(OFFICIAL_ID, user_id) {
            Some(c) => c,
            None => {
                let c = q.create_dm(OFFICIAL_ID, &[user_id.to_string()], None);
                self.to_users(&q.recipient_ids(&c.id), "channel:create", &c);
                c
            }
        };
        let message = q.create_message(&channel.id, OFFICIAL_ID, text, &[], &[]);
        self.to_channel(q, &channel.id, "message:create", &message);
        true
    }
}

/// A conversa tem a conta oficial do Line? (lá ninguém responde)
pub fn is_official_dm(q: &Q, channel_id: &str) -> bool {
    q.recipient_ids(channel_id).iter().any(|u| u == OFFICIAL_ID)
}

/// Erro pronto quando alguém tenta usar um nome da conta oficial.
pub fn check_name(name: &str) -> crate::errors::ApiResult<()> {
    if impersonates(name) {
        return Err(crate::errors::validation(
            "Esse nome é reservado para a conta oficial do Line. Escolha outro.",
        ));
    }
    Ok(())
}

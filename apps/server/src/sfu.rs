//! Servidor de mídia (LiveKit) para transmissões com muita gente assistindo.
//!
//! Em vez de quem transmite mandar uma cópia da tela para cada pessoa (malha P2P), manda uma só para
//! o servidor de mídia, que repassa. O Line só emite o token de acesso: a sala é o próprio canal de
//! voz e só entra quem está nele agora.
//!
//! Configurado por LIVEKIT_URL (ex.: wss://useline.tech/sfu), LIVEKIT_API_KEY e LIVEKIT_API_SECRET.
//! Sem eles, as transmissões continuam só por P2P.
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use serde_json::json;

pub struct Sfu {
    pub url: String,
    key: String,
    encoding: EncodingKey,
}

/// O token vale só para entrar; a conexão aberta continua depois disso.
const TOKEN_SECS: u64 = 10 * 60;

impl Sfu {
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| {
            std::env::var(k)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let url = var("LIVEKIT_URL")?;
        let key = var("LIVEKIT_API_KEY")?;
        let secret = var("LIVEKIT_API_SECRET")?;
        Some(Self {
            url: url.trim_end_matches('/').to_string(),
            key,
            encoding: EncodingKey::from_secret(secret.as_bytes()),
        })
    }

    /// Token do LiveKit para `user_id` entrar na sala do canal `room`. Só publica a tela (vídeo e som);
    /// microfone e câmera continuam pelo P2P.
    pub fn token(&self, user_id: &str, name: &str, room: &str, can_publish: bool) -> String {
        let now = jsonwebtoken::get_current_timestamp();
        let claims = json!({
            "iss": self.key,
            "sub": user_id,
            "name": name,
            "nbf": now.saturating_sub(10),
            "exp": now + TOKEN_SECS,
            "video": {
                "room": room,
                "roomJoin": true,
                "canSubscribe": true,
                "canPublish": can_publish,
                "canPublishData": false,
                "canPublishSources": ["screen_share", "screen_share_audio"],
            },
        });
        jsonwebtoken::encode(&Header::new(Algorithm::HS256), &claims, &self.encoding)
            .expect("assinar token do LiveKit")
    }
}

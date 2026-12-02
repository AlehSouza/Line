//! Servidor do Line em Rust: API REST (axum) + gateway em tempo real (Socket.IO) + SQLite.
//!
//! Usado de dois jeitos: como binário (`line-server`) e embutido no app desktop (Tauri),
//! que sobe o servidor junto com a janela.
pub mod account_deletion;
pub mod activity;
pub mod admin;
pub mod auth;
pub mod blocklist;
pub mod clients;
pub mod captcha;
pub mod db;
pub mod embeds;
pub mod emojis;
pub mod errors;
pub mod event_reminders;
pub mod forward;
pub mod gateway;
pub mod gifs;
pub mod google;
pub mod ids;
pub mod limits;
pub mod email_center;
pub mod mail;
pub mod model;
pub mod music;
pub mod notify;
pub mod official;
pub mod perms;
pub mod presence;
pub mod quick_poll;
pub mod preview;
pub mod patch_notes;
pub mod profile;
pub mod routes;
pub mod saved;
pub mod server_stats;
pub mod scheduled;
pub mod sfu;
pub mod stickers;
pub mod store;
pub mod today;
pub mod validate;
pub mod voice;

use socketioxide::SocketIo;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::sync::oneshot;

/// Quanto cada usuário pode enviar em anexos a cada 24 horas.
pub const UPLOAD_QUOTA: u64 = 2 * 1024 * 1024 * 1024;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Estado compartilhado por todas as rotas e conexões.
pub struct App {
    pub store: store::Store,
    /// Termos proibidos do painel admin (em memória; ver blocklist.rs).
    pub blocklist: blocklist::Blocklist,
    pub tokens: auth::Tokens,
    /// Chave dos links assinados de mídia sensível (derivada do segredo do JWT).
    pub media_key: Vec<u8>,
    pub io: SocketIo,
    pub voice: Mutex<voice::VoiceRegistry>,
    /// Bot de música: fila e estado de cada canal de voz.
    pub music: Mutex<music::MusicRegistry>,
    /// Enquetes rápidas das chamadas.
    pub quick_polls: Mutex<quick_poll::QuickPollRegistry>,
    /// Onde ficam os arquivos enviados no chat.
    pub uploads_dir: PathBuf,
    /// Interface web servida na raiz (para usar o Line pelo navegador).
    pub web: Option<WebSource>,
    pub turn: Option<TurnConfig>,
    /// Captcha do cadastro (TURNSTILE_SITE_KEY + TURNSTILE_SECRET). Sem as duas, o cadastro não pede captcha.
    pub turnstile: Option<captcha::Turnstile>,
    pub signups: captcha::SignupLimiter,
    /// Busca de GIFs (GIPHY_API_KEY). Sem a chave, o seletor de GIFs fica indisponível.
    pub giphy: Option<gifs::Giphy>,
    /// Preview de links do chat (cache em memória).
    pub embeds: embeds::EmbedCache,
    /// Email da recuperação de senha (SMTP_*). Sem ele, "Esqueci minha senha" fica indisponível.
    pub mailer: Option<mail::Mailer>,
    /// Servidor de mídia para transmissões grandes; None = só P2P.
    pub sfu: Option<sfu::Sfu>,
    /// Pedidos de recuperação de senha por IP.
    pub resets: captcha::SignupLimiter,
    /// Tentativas de código de confirmação por email (por usuário).
    pub code_tries: captcha::SignupLimiter,
    /// Senhas erradas no login, por IP e por nome de usuário (contra força bruta).
    pub login_fails_ip: captcha::SignupLimiter,
    pub login_fails_user: captcha::SignupLimiter,
    /// "Entrar com Google" (GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET). Sem elas, o botão não aparece.
    pub google: Option<google::Google>,
    /// Bytes enviados em anexos por usuário (cota diária, para não encher o disco).
    pub upload_quota: limits::ByteQuota,
    /// Mídia baixada de outros sites (/api/media): pedidos por usuário e downloads simultâneos no total
    /// (cada um pode ocupar até 50 MB de memória).
    pub media_requests: captcha::SignupLimiter,
    pub media_slots: tokio::sync::Semaphore,
    /// Jogo aberto agora de cada pessoa (memória) e capas da IGDB (IGDB_CLIENT_ID/SECRET).
    pub playing: activity::Playing,
    pub igdb: Option<activity::Igdb>,
    /// Contas com acesso ao painel administrador (ADMIN_USERS: ids das contas, separados por vírgula).
    pub admins: Vec<String>,
    /// Pedidos ao painel admin por IP e denúncias/bug reports por usuário.
    pub admin_requests: captcha::SignupLimiter,
    pub report_requests: captcha::SignupLimiter,
}

/// Servidor TURN (coturn com `use-auth-secret`): gera credenciais temporárias por usuário.
#[derive(Clone, Debug)]
pub struct TurnConfig {
    /// Ex.: ["turn:line.exemplo.com:3478", "turn:line.exemplo.com:3478?transport=tcp"]
    pub urls: Vec<String>,
    pub secret: String,
}

impl TurnConfig {
    /// TURN_URLS (separadas por vírgula) e TURN_SECRET.
    pub fn from_env() -> Option<Self> {
        let urls: Vec<String> = std::env::var("TURN_URLS")
            .ok()?
            .split(',')
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty())
            .collect();
        let secret = std::env::var("TURN_SECRET")
            .ok()
            .filter(|s| !s.is_empty())?;
        (!urls.is_empty()).then_some(Self { urls, secret })
    }
}

/// Lê um arquivo da interface: caminho relativo ("index.html") → (bytes, tipo MIME).
pub type WebAssets = Arc<dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync>;

/// De onde vem a interface web: uma pasta (`WEB_DIR`, no servidor de VPS) ou
/// os arquivos embutidos no app desktop.
#[derive(Clone)]
pub enum WebSource {
    Dir(PathBuf),
    Assets(WebAssets),
}

impl std::fmt::Debug for WebSource {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            WebSource::Dir(d) => write!(f, "Dir({})", d.display()),
            WebSource::Assets(_) => write!(f, "Assets"),
        }
    }
}

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub host: String,
    pub data_dir: PathBuf,
    /// ":memory:" nos testes
    pub db_file: String,
    pub jwt_secret: Option<String>,
    pub web: Option<WebSource>,
    pub turn: Option<TurnConfig>,
}

impl Config {
    /// Lê PORT, HOST, DATA_DIR, DB_FILE e JWT_SECRET do ambiente.
    pub fn from_env() -> Self {
        let data_dir = std::env::var("DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("./data"));
        Self {
            port: std::env::var("PORT")
                .ok()
                .and_then(|p| p.parse().ok())
                .unwrap_or(4000),
            host: std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".into()),
            db_file: std::env::var("DB_FILE")
                .unwrap_or_else(|_| data_dir.join("line.db").to_string_lossy().into_owned()),
            data_dir,
            jwt_secret: std::env::var("JWT_SECRET").ok(),
            web: std::env::var("WEB_DIR")
                .ok()
                .map(|d| WebSource::Dir(d.into())),
            turn: TurnConfig::from_env(),
        }
    }

    pub fn with_data_dir(data_dir: impl Into<PathBuf>) -> Self {
        let data_dir = data_dir.into();
        Self {
            db_file: data_dir.join("line.db").to_string_lossy().into_owned(),
            data_dir,
            ..Self::from_env()
        }
    }
}

/// Servidor rodando. Solte com `shutdown()`.
pub struct RunningServer {
    pub addr: SocketAddr,
    shutdown: Option<oneshot::Sender<()>>,
    io: SocketIo,
    task: tokio::task::JoinHandle<()>,
}

impl RunningServer {
    pub async fn shutdown(mut self) {
        self.io.close().await;
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(());
        }
        let _ = self.task.await;
    }
}

/// Sobe o servidor. Usado pelo binário e pelo servidor embutido no app desktop.
pub async fn start(config: Config) -> std::io::Result<RunningServer> {
    let in_memory = config.db_file == ":memory:";
    if !in_memory {
        std::fs::create_dir_all(&config.data_dir)?;
    }
    let conn = db::open_database(&config.db_file).map_err(std::io::Error::other)?;
    let secret =
        auth::resolve_jwt_secret(&config.data_dir, config.jwt_secret.as_deref(), !in_memory);

    let listener = tokio::net::TcpListener::bind((config.host.as_str(), config.port)).await?;
    let addr = listener.local_addr()?;

    let (app, io, router) = build(
        conn,
        &secret,
        config.data_dir.join("uploads"),
        config.web.clone(),
        config.turn.clone(),
    );
    app.sweep_uploads();
    // Anexos antigos sem prévia borrada: gera em segundo plano, um por vez.
    let weak_preview = Arc::downgrade(&app);
    tokio::spawn(async move {
        loop {
            let Some(app) = weak_preview.upgrade() else { break };
            let batch = app.store.q().attachments_without_preview(50);
            if batch.is_empty() {
                break;
            }
            for (id, _) in batch {
                let path = app.uploads_dir.join(&id);
                // Sem arquivo ou sem decodificar: grava vazio para não tentar de novo.
                let p = tokio::task::spawn_blocking(move || crate::preview::blurred(&path))
                    .await
                    .ok()
                    .flatten()
                    .unwrap_or_default();
                app.store.q().set_attachment_preview(&id, &p);
            }
            drop(app);
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
    });
    // Status com duração: a cada 30 s volta para Disponível quem já venceu.
    let weak = Arc::downgrade(&app);
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(30));
        loop {
            tick.tick().await;
            let Some(app) = weak.upgrade() else { break };
            app.expire_statuses();
        }
    });
    // Lembrete dos eventos para quem marcou "Vou".
    event_reminders::spawn(&app);
    // Contas com pedido de exclusão: apaga de vez depois de 15 dias.
    account_deletion::spawn(&app);
    // Central de email do painel admin: manda a fila das campanhas aos poucos.
    email_center::spawn(&app);
    // Mensagens agendadas e lembretes: a cada 10 s manda/avisa o que já venceu.
    let weak_scheduled = Arc::downgrade(&app);
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(10));
        loop {
            tick.tick().await;
            let Some(app) = weak_scheduled.upgrade() else { break };
            app.run_scheduled();
        }
    });
    drop(app);

    let (tx, rx) = oneshot::channel::<()>();
    let task = tokio::spawn(async move {
        let serve = axum::serve(listener, router).with_graceful_shutdown(async {
            let _ = rx.await;
        });
        if let Err(e) = serve.await {
            tracing::error!("servidor parou com erro: {e}");
        }
    });
    tracing::info!(
        "Servidor Line rodando em http://localhost:{} (dados em {})",
        addr.port(),
        config.data_dir.display()
    );
    Ok(RunningServer {
        addr,
        shutdown: Some(tx),
        io,
        task,
    })
}

/// Monta o estado, o Socket.IO e as rotas.
pub fn build(
    conn: rusqlite::Connection,
    secret: &[u8],
    uploads_dir: PathBuf,
    web: Option<WebSource>,
    turn: Option<TurnConfig>,
) -> (Arc<App>, SocketIo, axum::Router) {
    // O estado precisa do handle do Socket.IO e o Socket.IO precisa do estado:
    // criamos o handle primeiro e passamos o estado depois por uma célula.
    let cell: Arc<std::sync::OnceLock<Arc<App>>> = Arc::new(std::sync::OnceLock::new());
    let (layer, io) = SocketIo::builder()
        .with_state(AppRef(cell.clone()))
        .build_layer();
    let app = Arc::new(App {
        store: store::Store::new(conn),
        tokens: auth::Tokens::new(secret),
        media_key: {
            use sha2::Digest;
            let mut h = sha2::Sha256::new();
            h.update(b"line-media-link:");
            h.update(secret);
            h.finalize().to_vec()
        },
        io: io.clone(),
        voice: Mutex::new(voice::VoiceRegistry::default()),
        music: Mutex::new(music::MusicRegistry::default()),
        quick_polls: Mutex::new(quick_poll::QuickPollRegistry::default()),
        uploads_dir,
        web,
        turn,
        turnstile: captcha::Turnstile::from_env(),
        signups: captcha::SignupLimiter::new(),
        giphy: gifs::Giphy::from_env(),
        embeds: embeds::EmbedCache::default(),
        mailer: mail::Mailer::from_env(),
        sfu: sfu::Sfu::from_env(),
        resets: captcha::SignupLimiter::with(5, std::time::Duration::from_secs(60 * 60)),
        code_tries: captcha::SignupLimiter::with(5, std::time::Duration::from_secs(15 * 60)),
        login_fails_ip: captcha::SignupLimiter::with(30, std::time::Duration::from_secs(15 * 60)),
        login_fails_user: captcha::SignupLimiter::with(10, std::time::Duration::from_secs(15 * 60)),
        google: google::Google::from_env(),
        upload_quota: limits::ByteQuota::new(
            UPLOAD_QUOTA,
            std::time::Duration::from_secs(24 * 60 * 60),
        ),
        media_requests: captcha::SignupLimiter::with(30, std::time::Duration::from_secs(10 * 60)),
        media_slots: tokio::sync::Semaphore::new(4),
        playing: activity::Playing::default(),
        igdb: activity::Igdb::from_env(),
        admins: std::env::var("ADMIN_USERS")
            .unwrap_or_default()
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect(),
        admin_requests: captcha::SignupLimiter::with(600, std::time::Duration::from_secs(10 * 60)),
        report_requests: captcha::SignupLimiter::with(10, std::time::Duration::from_secs(60 * 60)),
        blocklist: blocklist::Blocklist::default(),
    });
    let terms = app.store.q().blocked_term_pairs();
    app.blocklist.load(terms);
    // Servidores antigos ganham a categoria "Notas e Atualizações".
    app.store.q().ensure_all_base_channels();
    let _ = cell.set(app.clone());
    gateway::register(&io);
    let router = routes::router(app.clone(), layer);
    (app, io, router)
}

/// Referência ao estado que o Socket.IO entrega aos handlers.
#[derive(Clone)]
pub struct AppRef(Arc<std::sync::OnceLock<Arc<App>>>);

impl AppRef {
    pub fn get(&self) -> &Arc<App> {
        self.0.get().expect("estado do app")
    }
}

impl std::ops::Deref for AppRef {
    type Target = App;
    fn deref(&self) -> &App {
        self.get()
    }
}

impl App {
    /// Usuário do token, se ele for válido, a conta existir e a sessão não tiver sido derrubada
    /// (troca de senha pelo email, login com Google que tomou a conta de volta).
    pub fn user_from_token(&self, token: &str) -> Option<String> {
        let (user_id, iat) = self.tokens.verify_claims(token)?;
        // Conta suspensa pelo admin também não entra.
        let (after, banned) = self.store.q().session_gate(&user_id)?;
        (iat >= after && banned.is_none()).then_some(user_id)
    }

    /// Dono do painel: as contas em ADMIN_USERS (pelo id; nome de usuário pode mudar de dono).
    /// Só o dono adiciona ou tira outros admins.
    pub fn is_owner(&self, user_id: &str) -> bool {
        self.admins.iter().any(|a| a == user_id)
    }

    /// A conta tem acesso ao painel administrador? (dono ou admin adicionado pelo painel)
    /// Pega a trava do banco: nunca chamar com um `store.q()` aberto no mesmo handler.
    pub fn is_admin(&self, user_id: &str) -> bool {
        self.is_owner(user_id) || self.store.q().admin_flag(user_id)
    }

    /// Apaga do disco os arquivos que não pertencem mais a nenhum anexo
    /// (mensagem, canal ou servidor apagados) e anexos nunca usados há mais de um dia.
    pub fn expire_statuses(&self) {
        let q = self.store.q();
        for id in q.expire_statuses() {
            if let Some(user) = q.self_user(&id) {
                self.to_user(&id, "self:update", &user);
            }
            self.broadcast_presence(&q, &id);
        }
    }

    pub fn sweep_uploads(&self) {
        let keep: std::collections::HashSet<String> = {
            let q = self.store.q();
            q.prune_unused_attachments();
            q.all_attachment_ids().into_iter().collect()
        };
        let Ok(entries) = std::fs::read_dir(&self.uploads_dir) else {
            return;
        };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if !keep.contains(&name) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }

    pub fn remove_upload_files(&self, ids: &[String]) {
        for id in ids {
            let _ = std::fs::remove_file(self.uploads_dir.join(id));
        }
    }
}

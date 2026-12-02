//! Painel administrador (backoffice.useline.tech, projeto apps/admin): estatísticas, usuários, servidores, denúncias e
//! bug reports. Tudo em /api/admin/*, só para as contas em ADMIN_USERS, com limite de pedidos.
//! Também fica aqui o envio de denúncias e bug reports pelo app (POST /api/reports).
use crate::App;
use crate::errors::*;
use crate::gateway::VoiceFilter;
use crate::ids::now_iso;
use crate::routes::{Me, client_ip, remove_from_server};
use crate::store::{BAN_FOREVER, NewReport, lock};
use axum::body::Bytes;
use axum::extract::{FromRequestParts, Path, Query, State};
use axum::http::StatusCode;
use axum::http::request::Parts;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;

type S = State<Arc<App>>;
type Res = ApiResult<Response>;

fn ok<T: serde::Serialize>(v: T) -> Res {
    Ok(Json(v).into_response())
}

fn too_many() -> ApiError {
    ApiError::new(
        StatusCode::TOO_MANY_REQUESTS,
        "RATE_LIMITED",
        "Muitos pedidos. Espere um pouco e tente de novo.",
    )
}

/// Conta admin autenticada. Quem não é admin recebe 403, e todo pedido conta no limite por IP.
pub struct Admin(pub String);

impl FromRequestParts<Arc<App>> for Admin {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, ApiError> {
        let ip = client_ip(&parts.headers).unwrap_or_else(|| "direto".into());
        if !app.admin_requests.allow(&ip) {
            return Err(too_many());
        }
        let Me(me) = Me::from_request_parts(parts, app).await?;
        if !app.is_admin(&me) {
            tracing::warn!("painel admin: acesso negado para {me} ({ip})");
            return Err(forbidden("Acesso restrito ao administrador"));
        }
        Ok(Admin(me))
    }
}

pub fn router() -> Router<Arc<App>> {
    Router::new()
        .route("/admin/login", post(panel_login))
        .route("/admin/gate", get(gate))
        .route("/admin/logout", post(panel_logout))
        .route("/admin/admins", get(list_admins))
        .route(
            "/admin/admins/{id}",
            axum::routing::put(add_admin).delete(remove_admin),
        )
        .route("/admin/me", get(admin_me))
        .route("/admin/stats", get(stats))
        .route("/admin/metrics/{metric}", get(metric))
        .route("/admin/users/{id}/insights", get(user_insights))
        .route("/admin/users/{id}/profile", patch(edit_profile))
        .route("/admin/blocklist", get(blocklist).post(add_term))
        .route("/admin/blocklist/matches", get(blocklist_matches))
        .route("/admin/blocklist/{id}", delete(remove_term))
        .route("/admin/servers/{id}/insights", get(server_insights))
        .route("/admin/users", get(users))
        .route("/admin/users/{id}", get(user).delete(delete_user))
        .route("/admin/users/{id}/ban", post(ban_user).delete(unban_user))
        .route("/admin/users/{id}/logout", post(logout_user))
        .route("/admin/users/{id}/messages", delete(delete_user_messages))
        .route("/admin/servers", get(servers))
        .route("/admin/servers/{id}", get(server).delete(delete_server))
        .route(
            "/admin/servers/{id}/suspend",
            axum::routing::put(suspend_server).delete(unsuspend_server),
        )
        .route("/admin/messages/{id}", delete(delete_message))
        .route("/admin/reports", get(reports))
        .route("/admin/reports/{id}", patch(update_report))
        .route(
            "/admin/attachments/{id}/nsfw",
            axum::routing::put(set_attachment_nsfw),
        )
        .route("/admin/log", get(log))
        // Foto/capa nova pelo painel: o backoffice só fala com /api/admin, então o envio passa por aqui.
        .route(
            "/admin/uploads",
            post(admin_upload).layer(axum::extract::DefaultBodyLimit::max(10 * 1024 * 1024)),
        )
        .route("/admin/official", get(official))
        .route("/admin/official/messages", post(official_send))
        .route("/reports", post(create_report))
        .merge(crate::email_center::router())
}

fn qs_offset(qs: &HashMap<String, String>) -> i64 {
    qs.get("offset").and_then(|o| o.parse().ok()).unwrap_or(0)
}

async fn admin_me(State(app): S, Admin(me): Admin) -> Res {
    let mut user = serde_json::to_value(app.store.q().self_user(&me)).unwrap_or_default();
    user["owner"] = json!(app.is_owner(&me));
    ok(user)
}

// ---------- entrada no painel ----------

/// Cookie que libera as páginas do painel (o Caddy pergunta para /api/admin/gate antes de
/// entregar qualquer arquivo que não seja a tela de login). Só vale no subdomínio do painel.
const GATE_COOKIE: &str = "line_admin";

/// Para onde vai quem entrou mas não é admin: o app.
fn app_url() -> String {
    std::env::var("APP_URL").unwrap_or_else(|_| "https://useline.tech/app/".into())
}

fn gate_cookie(token: &str, max_age: i64) -> String {
    format!("{GATE_COOKIE}={token}; Path=/; Max-Age={max_age}; HttpOnly; Secure; SameSite=Strict")
}

fn cookie_value(parts: &axum::http::HeaderMap, name: &str) -> Option<String> {
    parts
        .get_all(axum::http::header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|kv| kv.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PanelLogin {
    username: Option<String>,
    password: Option<String>,
    /// Código de uso único da volta do "Entrar com Google".
    google_code: Option<String>,
}

/// Login do painel: confere a conta e, se for admin, entrega o token e o cookie das páginas.
/// Quem não é admin recebe 403 com o endereço do app para onde ir.
async fn panel_login(State(app): S, headers: axum::http::HeaderMap, b: Bytes) -> Res {
    let ip = client_ip(&headers).unwrap_or_else(|| "direto".into());
    if !app.admin_requests.allow(&ip) {
        return Err(too_many());
    }
    let input: PanelLogin =
        serde_json::from_slice(&b).map_err(|_| validation("Dados inválidos"))?;
    let user_id = if let Some(code) = input.google_code.as_deref().filter(|c| !c.is_empty()) {
        let google = app
            .google
            .as_ref()
            .ok_or_else(|| validation("Login com Google indisponível."))?;
        google
            .take_code(code.trim(), None, true)
            .ok_or_else(|| validation("Esse login expirou. Tente entrar com o Google de novo."))?
    } else {
        let (Some(username), Some(password)) = (input.username, input.password) else {
            return Err(validation("Preencha usuário e senha"));
        };
        crate::routes::check_login(&app, &headers, &username, password).await?
    };
    crate::routes::suspended(&app, &user_id)?;
    if !app.is_admin(&user_id) {
        tracing::warn!("painel admin: login de quem não é admin ({user_id}, {ip})");
        return Ok((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "not_admin", "message": "Acesso restrito.", "redirect": app_url() })),
        )
            .into_response());
    }
    let token = app.tokens.sign(&user_id);
    let mut res = Json(json!({ "token": token })).into_response();
    if let Ok(v) = gate_cookie(&token, 60 * 60 * 24 * 30).parse() {
        res.headers_mut().insert(axum::http::header::SET_COOKIE, v);
    }
    Ok(res)
}

/// Porteiro das páginas do painel (forward_auth do Caddy): admin passa; quem entrou e não é
/// admin vai para o app; quem não entrou vai para a tela de login.
async fn gate(State(app): S, headers: axum::http::HeaderMap) -> Response {
    let ip = client_ip(&headers).unwrap_or_else(|| "direto".into());
    let go = |to: String| (StatusCode::FOUND, [(axum::http::header::LOCATION, to)]).into_response();
    if !app.admin_requests.allow(&ip) {
        return too_many().into_response();
    }
    match cookie_value(&headers, GATE_COOKIE).and_then(|t| app.user_from_token(&t)) {
        Some(id) if app.is_admin(&id) => StatusCode::NO_CONTENT.into_response(),
        Some(id) => {
            tracing::warn!("painel admin: página pedida por quem não é admin ({id}, {ip})");
            go(app_url())
        }
        None => go("/login.html".into()),
    }
}

async fn panel_logout() -> Response {
    let mut res = StatusCode::NO_CONTENT.into_response();
    if let Ok(v) = gate_cookie("", 0).parse() {
        res.headers_mut().insert(axum::http::header::SET_COOKIE, v);
    }
    res
}

// ---------- admins ----------

async fn list_admins(State(app): S, Admin(_): Admin) -> Res {
    ok(app.store.q().admin_accounts(&app.admins))
}

fn require_owner(app: &App, me: &str) -> ApiResult<()> {
    if app.is_owner(me) {
        Ok(())
    } else {
        Err(forbidden(
            "Só o dono do painel pode mudar os administradores",
        ))
    }
}

/// Torna admin: `id` pode ser o id ou o @usuário.
async fn add_admin(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    require_owner(&app, &me)?;
    let q = app.store.q();
    let name = id.trim().trim_start_matches('@');
    let row = q
        .user_row(name)
        .or_else(|| q.user_by_username(name))
        .ok_or_else(|| not_found("Usuário"))?;
    if row.bot_server_id.is_some() || q.ban_of(&row.id).is_some() {
        return Err(bad_request("Essa conta não pode ser admin"));
    }
    q.set_admin_flag(&row.id, true);
    q.log_admin(&me, "add_admin", &row.id, &row.username);
    ok(json!({ "id": row.id, "username": row.username }))
}

async fn remove_admin(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    require_owner(&app, &me)?;
    if app.is_owner(&id) {
        return Err(bad_request("O dono do painel fica em /etc/line/admin.env"));
    }
    let q = app.store.q();
    q.set_admin_flag(&id, false);
    q.log_admin(&me, "remove_admin", &id, "");
    drop(q);
    // Derruba as sessões abertas no painel.
    app.store.q().revoke_sessions(&id);
    app.disconnect_user(&id);
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn stats(State(app): S, Admin(_): Admin) -> Res {
    let (online, by_client) = {
        let p = lock(&app.store.presence);
        (p.online_ids(), p.client_counts())
    };
    let voice = lock(&app.voice).all();
    let q = app.store.q();
    let mut stats = q.admin_stats();
    // Quem está em chamada agora, agrupado por canal.
    let mut calls: HashMap<String, Vec<String>> = HashMap::new();
    for v in &voice {
        calls
            .entry(v.state.channel_id.clone())
            .or_default()
            .push(v.state.user_id.clone());
    }
    let live: Vec<Value> = calls
        .into_iter()
        .map(|(channel_id, users)| {
            let channel = q.channel(&channel_id);
            let server = channel
                .as_ref()
                .and_then(|c| c.server_id.as_deref())
                .and_then(|s| q.server(s));
            json!({
                "channelId": channel_id,
                "channelName": channel.as_ref().map(|c| c.name.clone()),
                "kind": channel.as_ref().map(|c| c.kind.clone()),
                "serverName": server.map(|s| s.name),
                "users": users.iter().filter_map(|u| q.public_user(u)).collect::<Vec<_>>(),
            })
        })
        .collect();
    let playing = lock(&app.music).playing_count();
    if let Some(obj) = stats.as_object_mut() {
        obj.insert("online".into(), json!(online.len()));
        obj.insert("onlineByClient".into(), json!(by_client));
        obj.insert("clients".into(), q.client_summary(30));
        obj.insert("inCall".into(), json!(voice.len()));
        obj.insert("liveCalls".into(), json!(live));
        obj.insert("musicPlaying".into(), json!(playing));
        obj.insert("version".into(), json!(crate::VERSION));
        // Última rodada do backup (gravada pelo line-backup na VPS); null = nunca rodou.
        let backup = app
            .uploads_dir
            .parent()
            .and_then(|d| std::fs::read_to_string(d.join("backup-status.json")).ok())
            .and_then(|t| serde_json::from_str::<Value>(&t).ok());
        obj.insert("backup".into(), backup.unwrap_or(Value::Null));
    }
    ok(stats)
}

async fn users(State(app): S, Admin(_): Admin, Query(qs): Query<HashMap<String, String>>) -> Res {
    let online = lock(&app.store.presence).online_ids();
    let q = app.store.q();
    let mut list = q.admin_users(
        qs.get("q").map(|s| s.as_str()).unwrap_or(""),
        qs.get("filter").map(|s| s.as_str()).unwrap_or("all"),
        &online,
        qs_offset(&qs),
    );
    for u in &mut list {
        let id = u["id"].as_str().unwrap_or_default().to_string();
        let presence = q.presence_of(&id, u["status"].as_str().unwrap_or("online"));
        u["online"] = json!(online.contains(&id));
        u["presence"] = json!(presence);
        // Não usar app.is_admin aqui: ele pega o banco de novo e o `q` acima já segura a trava
        // (com 1 vCPU isso congelava o servidor inteiro).
        u["admin"] = json!(app.is_owner(&id) || q.admin_flag(&id));
    }
    ok(list)
}

async fn user(State(app): S, Admin(_): Admin, Path(id): Path<String>) -> Res {
    let online = lock(&app.store.presence).online_ids().contains(&id);
    let in_call = lock(&app.voice)
        .get(&id)
        .map(|v| v.state.channel_id.clone());
    let mut u = app
        .store
        .q()
        .admin_user(&id)
        .ok_or_else(|| not_found("Usuário"))?;
    u["online"] = json!(online);
    u["inCall"] = json!(in_call);
    u["admin"] = json!(app.is_admin(&id));
    ok(u)
}

/// Detalhe de um cartão da visão geral (?days=7..365).
async fn metric(
    State(app): S,
    Admin(_): Admin,
    Path(metric): Path<String>,
    Query(qs): Query<HashMap<String, String>>,
) -> Res {
    let days = qs.get("days").and_then(|d| d.parse().ok()).unwrap_or(30);
    let v = app
        .store
        .q()
        .admin_metric(&metric, days)
        .ok_or_else(|| not_found("Métrica"))?;
    ok(v)
}

/// Ficha completa: atividade, sessões abertas agora, chamada atual e histórico de moderação.
async fn user_insights(State(app): S, Admin(_): Admin, Path(id): Path<String>) -> Res {
    let (connections, idle, now) = {
        let p = lock(&app.store.presence);
        let (c, i) = p.connections(&id);
        (c, i, p.clients_of(&id))
    };
    let call = lock(&app.voice).get(&id).map(|v| {
        (
            v.state.channel_id.clone(),
            v.state.muted,
            v.state.deafened,
            v.state.screen_stream_id.is_some(),
            v.state.camera_stream_id.is_some(),
            v.state.joined_at.clone(),
        )
    });
    // Um `q` só: nada aqui dentro pode abrir o banco de novo.
    let q = app.store.q();
    let mut v = q.admin_user_insights(&id);
    v["clients"] = json!(q.user_clients(&id));
    let call = call.map(|(channel_id, mute, deaf, screen, camera, since)| {
        let channel = q.channel(&channel_id);
        let server = channel
            .as_ref()
            .and_then(|c| c.server_id.as_deref())
            .and_then(|s| q.server(s));
        json!({
            "channelId": channel_id,
            "channelName": channel.as_ref().map(|c| c.name.clone()),
            "serverId": server.as_ref().map(|s| s.id.clone()),
            "serverName": server.map(|s| s.name),
            "muted": mute,
            "deafened": deaf,
            "screen": screen,
            "camera": camera,
            "since": since,
        })
    });
    drop(q);
    v["sessions"] = json!({
        "connections": connections,
        "idle": idle,
        "now": now.into_iter().map(|(c, idle)| { let mut j = json!(c); j["idle"] = json!(idle); j }).collect::<Vec<_>>(),
    });
    v["call"] = json!(call);
    ok(v)
}

async fn server_insights(State(app): S, Admin(_): Admin, Path(id): Path<String>) -> Res {
    let voice: Vec<(String, String)> = lock(&app.voice)
        .all()
        .into_iter()
        .map(|v| (v.state.channel_id.clone(), v.state.user_id.clone()))
        .collect();
    let q = app.store.q();
    let mut v = q.admin_server_insights(&id);
    // Quem está na voz deste servidor agora, por canal.
    let mut live: HashMap<String, Vec<Value>> = HashMap::new();
    for (channel_id, user_id) in voice {
        let Some(channel) = q.channel(&channel_id) else { continue };
        if channel.server_id.as_deref() != Some(id.as_str()) {
            continue;
        }
        if let Some(u) = q.public_user(&user_id) {
            live.entry(channel.name.clone()).or_default().push(json!(u));
        }
    }
    drop(q);
    v["liveVoice"] = json!(live
        .into_iter()
        .map(|(name, users)| json!({ "channelName": name, "users": users }))
        .collect::<Vec<_>>());
    ok(v)
}

// ---------- editar perfil e termos proibidos ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileEdit {
    display_name: Option<String>,
    username: Option<String>,
    bio: Option<String>,
    pronouns: Option<String>,
    /// "" tira o status.
    custom_status: Option<String>,
    /// Imagem enviada pelo próprio admin (POST /api/attachments) para virar a foto ou a capa.
    avatar_id: Option<String>,
    banner_id: Option<String>,
    #[serde(default)]
    remove_avatar: bool,
    #[serde(default)]
    remove_banner: bool,
    #[serde(default)]
    clear_nicknames: bool,
    #[serde(default)]
    reason: String,
    /// Avisa a pessoa pela conta oficial do Line (padrão: sim).
    #[serde(default = "yes")]
    notify: bool,
}

fn yes() -> bool {
    true
}

/// O admin corrige o perfil de quem quebrou as regras: nomes, bio, status, foto e capa, apelidos.
async fn edit_profile(State(app): S, Admin(me): Admin, Path(id): Path<String>, b: Bytes) -> Res {
    let input: ProfileEdit =
        serde_json::from_slice(&b).map_err(|_| crate::errors::bad_request("Dados inválidos"))?;
    if id != crate::store::OFFICIAL_ID {
        target_user(&app, &me, &id)?;
    }
    let display_name = match input.display_name.as_deref().map(str::trim) {
        Some("") => return Err(validation("O nome de exibição não pode ficar vazio")),
        Some(n) => Some(clip(n, 32)),
        None => None,
    };
    let username = input
        .username
        .as_deref()
        .map(crate::validate::username)
        .transpose()?;
    let mut changed: Vec<&str> = vec![];
    let q = app.store.q();
    let before = q.public_user(&id).ok_or_else(|| not_found("Usuário"))?;
    for img in [&input.avatar_id, &input.banner_id].into_iter().flatten() {
        if !q.own_image(&me, img) {
            return Err(crate::errors::bad_request("Imagem inválida"));
        }
    }
    if let Some(name) = &username {
        if q.user_by_username(name).is_some_and(|u| u.id != id) {
            return Err(crate::errors::conflict("Esse nome de usuário já está em uso"));
        }
        if *name != before.username {
            q.set_username(&id, name);
            changed.push("@");
        }
    }
    let patch = crate::store::ProfilePatch {
        display_name: display_name.clone(),
        bio: input.bio.as_deref().map(|t| clip(t, 190)),
        pronouns: input.pronouns.as_deref().map(|t| clip(t, 40)),
        custom_status: input
            .custom_status
            .as_deref()
            .map(|t| Some(clip(t, 128)).filter(|t| !t.is_empty())),
        avatar_id: match &input.avatar_id {
            Some(img) => Some(Some(img.clone())),
            None => input.remove_avatar.then_some(None),
        },
        banner_id: match &input.banner_id {
            Some(img) => Some(Some(img.clone())),
            None => input.remove_banner.then_some(None),
        },
        ..Default::default()
    };
    if display_name.is_some() {
        changed.push("nome");
    }
    if input.bio.is_some() {
        changed.push("bio");
    }
    if input.pronouns.is_some() {
        changed.push("pronomes");
    }
    if input.custom_status.is_some() {
        changed.push("status");
    }
    if input.avatar_id.is_some() {
        changed.push("foto nova");
    } else if input.remove_avatar {
        changed.push("foto");
    }
    if input.banner_id.is_some() {
        changed.push("capa nova");
    } else if input.remove_banner {
        changed.push("capa");
    }
    let user = q.update_user(&id, patch);
    if input.clear_nicknames {
        for server_id in q.nickname_servers(&id) {
            q.set_nickname(&server_id, &id, None);
            if let Some(member) = q.member(&server_id, &id) {
                app.to_server(&server_id, "member:update", &member);
            }
        }
        changed.push("apelidos");
    }
    app.to_user(&id, "self:update", &user);
    if let Some(public) = q.public_user(&id) {
        app.user_updated(&q, &public);
    }
    app.broadcast_presence(&q, &id);
    let reason = clip(&input.reason, 300);
    q.log_admin(
        &me,
        "edit_profile",
        &id,
        &format!(
            "{}{}",
            changed.join(", "),
            if reason.is_empty() { String::new() } else { format!(" · {reason}") }
        ),
    );
    if input.notify && !changed.is_empty() {
        let what: Vec<&str> = changed
            .iter()
            .map(|c| match *c {
                "@" => "nome de usuário",
                "nome" => "nome exibido",
                "status" => "status personalizado",
                "foto nova" | "foto" => "foto de perfil",
                "capa nova" | "capa" => "capa do perfil",
                "apelidos" => "apelidos nos servidores",
                other => other,
            })
            .collect();
        let mut text = format!(
            "Olá! A equipe do Line alterou o seu perfil porque algo nele não seguia as regras da comunidade.\n\nO que mudou: {}.",
            what.join(", ")
        );
        if !reason.is_empty() {
            text.push_str(&format!("\nMotivo: {reason}"));
        }
        text.push_str("\n\nSe achar que foi um engano, fale com a gente pelo Reportar, no menu do app.");
        app.official_say(&q, &id, &text);
    }
    drop(q);
    sweep_after_edit(&app);
    ok(json!({ "ok": true }))
}

/// Foto/capa tiradas viram arquivos sem dono: a limpeza normal apaga.
fn sweep_after_edit(app: &App) {
    app.sweep_uploads();
}

const SCOPES: [&str; 4] = ["names", "emails", "passwords", "all"];

async fn blocklist(State(app): S, Admin(_): Admin) -> Res {
    ok(app.store.q().blocked_terms())
}

#[derive(Deserialize)]
struct TermInput {
    term: String,
    #[serde(default)]
    scope: String,
    #[serde(default)]
    note: String,
}

async fn add_term(State(app): S, Admin(me): Admin, b: Bytes) -> Res {
    let input: TermInput =
        serde_json::from_slice(&b).map_err(|_| crate::errors::bad_request("Dados inválidos"))?;
    let term = clip(&input.term, 80);
    if crate::blocklist::normalize(&term).len() < 3 {
        return Err(validation("O termo precisa ter pelo menos 3 letras"));
    }
    let scope = if SCOPES.contains(&input.scope.as_str()) { input.scope.as_str() } else { "names" };
    let q = app.store.q();
    let id = q.add_blocked_term(&term, scope, &clip(&input.note, 120), &me);
    q.log_admin(&me, "block_term", &id, &format!("{term} ({scope})"));
    let pairs = q.blocked_term_pairs();
    drop(q);
    app.blocklist.load(pairs);
    ok(json!({ "id": id }))
}

async fn remove_term(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    let term = q.delete_blocked_term(&id).ok_or_else(|| not_found("Termo"))?;
    q.log_admin(&me, "unblock_term", &id, &term);
    let pairs = q.blocked_term_pairs();
    drop(q);
    app.blocklist.load(pairs);
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Contas e servidores que já batem com a lista (para revisar e corrigir).
async fn blocklist_matches(State(app): S, Admin(_): Admin) -> Res {
    use crate::blocklist::Field;
    let (users, servers) = app.store.q().blocklist_candidates();
    let bl = &app.blocklist;
    let s = |v: &Value, k: &str| v[k].as_str().unwrap_or_default().to_string();
    let mut hit_users = vec![];
    for mut u in users {
        let mut fields: Vec<&str> = vec![];
        if bl.hits(&s(&u, "displayName"), Field::Name) {
            fields.push("nome");
        }
        if bl.hits(&s(&u, "username"), Field::Name) {
            fields.push("@");
        }
        if bl.hits(&s(&u, "email"), Field::Email) {
            fields.push("email");
        }
        for (k, label) in [("bio", "bio"), ("pronouns", "pronomes"), ("customStatus", "status")] {
            if bl.hits(&s(&u, k), Field::Text) {
                fields.push(label);
            }
        }
        if u["nicknames"]
            .as_array()
            .is_some_and(|l| l.iter().any(|n| bl.hits(&s(n, "nickname"), Field::Name)))
        {
            fields.push("apelido");
        }
        if !fields.is_empty() {
            u["fields"] = json!(fields);
            if let Some(o) = u.as_object_mut() {
                // O painel só precisa saber onde bateu: bio e status completos ficam na ficha.
                o.remove("bio");
                o.remove("customStatus");
                o.remove("pronouns");
            }
            hit_users.push(u);
        }
    }
    let hit_servers: Vec<Value> = servers
        .into_iter()
        .filter(|sv| bl.hits(&s(sv, "name"), Field::Name) || bl.hits(&s(sv, "description"), Field::Text))
        .collect();
    ok(json!({ "users": hit_users, "servers": hit_servers }))
}

/// Não deixa o admin suspender/apagar a si mesmo, outro admin ou um bot.
fn target_user(app: &App, me: &str, id: &str) -> ApiResult<()> {
    if id == me || app.is_admin(id) {
        return Err(forbidden(
            "Não dá para fazer isso com uma conta de administrador",
        ));
    }
    let q = app.store.q();
    let row = q.user_row(id).ok_or_else(|| not_found("Usuário"))?;
    if row.bot_server_id.is_some() {
        return Err(bad_request("Essa conta é um bot de música"));
    }
    if row.official {
        return Err(bad_request("Essa é a conta oficial do Line"));
    }
    Ok(())
}

/// Data e hora de Brasília para os avisos (ex.: 05/12/2026 às 14:30).
fn br_date(iso: &str) -> String {
    chrono::DateTime::parse_from_rfc3339(iso)
        .map(|d| {
            d.with_timezone(&chrono::FixedOffset::west_opt(3 * 3600).unwrap())
                .format("%d/%m/%Y às %H:%M")
                .to_string()
        })
        .unwrap_or_else(|_| iso.to_string())
}

/// Tira a pessoa de tudo que está aberto agora: voz, conexões em tempo real e sessões.
pub(crate) fn kick_out(app: &App, id: &str) {
    let q = app.store.q();
    app.drop_voice(
        &q,
        VoiceFilter {
            user_id: Some(id),
            ..Default::default()
        },
    );
    q.revoke_sessions(id);
    drop(q);
    app.disconnect_user(id);
}

#[derive(Deserialize)]
struct BanInput {
    /// Dias de suspensão; vazio ou 0 = para sempre.
    days: Option<f64>,
    #[serde(default)]
    reason: String,
}

async fn ban_user(State(app): S, Admin(me): Admin, Path(id): Path<String>, b: Bytes) -> Res {
    target_user(&app, &me, &id)?;
    let input: BanInput = serde_json::from_slice(&b).map_err(|_| validation("Dados inválidos"))?;
    let reason: String = input.reason.trim().chars().take(500).collect();
    let until = match input.days.filter(|d| *d > 0.0) {
        Some(d) => (chrono::Utc::now()
            + chrono::Duration::minutes((d.min(3650.0) * 24.0 * 60.0) as i64))
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string(),
        None => BAN_FOREVER.to_string(),
    };
    {
        let q = app.store.q();
        q.set_ban(&id, Some(&until), &reason);
        let label = if until == BAN_FOREVER {
            "para sempre".to_string()
        } else {
            format!("até {until}")
        };
        q.log_admin(&me, "ban", &id, &format!("{label}; {reason}"));
        let mut text = if until == BAN_FOREVER {
            "Sua conta no Line foi suspensa de forma permanente por não seguir as regras da comunidade.".to_string()
        } else {
            format!(
                "Sua conta no Line foi suspensa até {} (horário de Brasília) por não seguir as regras da comunidade.",
                br_date(&until)
            )
        };
        if !reason.is_empty() {
            text.push_str(&format!("\nMotivo: {reason}"));
        }
        app.official_say(&q, &id, &text);
    }
    kick_out(&app, &id);
    ok(json!({ "bannedUntil": until }))
}

async fn unban_user(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    q.user_row(&id).ok_or_else(|| not_found("Usuário"))?;
    q.set_ban(&id, None, "");
    q.log_admin(&me, "unban", &id, "");
    app.official_say(
        &q,
        &id,
        "Sua suspensão terminou e a sua conta já pode ser usada normalmente. Que bom ter você de volta! Lembre-se de seguir as regras da comunidade.",
    );
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn logout_user(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    app.store
        .q()
        .user_row(&id)
        .ok_or_else(|| not_found("Usuário"))?;
    kick_out(&app, &id);
    app.store.q().log_admin(&me, "logout", &id, "");
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Apaga todas as mensagens da conta (spam) e avisa os canais.
fn wipe_messages(app: &App, id: &str) -> usize {
    let q = app.store.q();
    let list = q.message_ids_by_author(id);
    let n = q.delete_messages_by_author(id);
    for (message_id, channel_id) in &list {
        app.to_channel(
            &q,
            channel_id,
            "message:delete",
            &json!({ "id": message_id, "channelId": channel_id }),
        );
    }
    n
}

async fn delete_user_messages(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    target_user(&app, &me, &id)?;
    let n = wipe_messages(&app, &id);
    app.store
        .q()
        .log_admin(&me, "delete_messages", &id, &format!("{n} mensagens"));
    app.sweep_uploads();
    ok(json!({ "deleted": n }))
}

#[derive(Deserialize, Default)]
struct DeleteUserInput {
    #[serde(default, rename = "deleteMessages")]
    delete_messages: bool,
}

/// "Apagar conta": sai dos servidores (os dela continuam até o admin apagar), perde os dados
/// pessoais e fica suspensa para sempre.
async fn delete_user(State(app): S, Admin(me): Admin, Path(id): Path<String>, b: Bytes) -> Res {
    target_user(&app, &me, &id)?;
    let input: DeleteUserInput = if b.is_empty() {
        Default::default()
    } else {
        serde_json::from_slice(&b).unwrap_or_default()
    };
    kick_out(&app, &id);
    let n = if input.delete_messages {
        wipe_messages(&app, &id)
    } else {
        0
    };
    {
        let q = app.store.q();
        for server_id in q.server_ids_of(&id) {
            if q.server(&server_id).is_some_and(|s| s.owner_id != id) {
                remove_from_server(&app, &q, &server_id, &id);
            }
        }
        q.anonymize_user(&id);
        if let Some(user) = q.public_user(&id) {
            app.to_users(&q.audience_of(&id), "user:update", &user);
        }
        q.log_admin(&me, "delete_user", &id, &format!("{n} mensagens apagadas"));
    }
    app.sweep_uploads();
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Quantos membros do servidor estão conectados agora (mesma conta do "online" do painel).
fn online_in(
    q: &crate::store::Q<'_>,
    online: &std::collections::HashSet<String>,
    server_id: &str,
) -> usize {
    q.member_ids(server_id)
        .iter()
        .filter(|id| online.contains(*id))
        .count()
}

async fn servers(State(app): S, Admin(_): Admin, Query(qs): Query<HashMap<String, String>>) -> Res {
    let online: std::collections::HashSet<String> =
        lock(&app.store.presence).online_ids().into_iter().collect();
    let q = app.store.q();
    let mut list = q.admin_servers(
        qs.get("q").map(|s| s.as_str()).unwrap_or(""),
        qs_offset(&qs),
    );
    for s in &mut list {
        let id = s["id"].as_str().unwrap_or_default().to_string();
        s["onlineCount"] = json!(online_in(&q, &online, &id));
    }
    ok(list)
}

async fn server(State(app): S, Admin(_): Admin, Path(id): Path<String>) -> Res {
    let online: std::collections::HashSet<String> =
        lock(&app.store.presence).online_ids().into_iter().collect();
    let q = app.store.q();
    let mut server = q.admin_server(&id).ok_or_else(|| not_found("Servidor"))?;
    server["onlineCount"] = json!(online_in(&q, &online, &id));
    ok(server)
}

async fn delete_server(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    let server = q.server(&id).ok_or_else(|| not_found("Servidor"))?;
    app.drop_voice(
        &q,
        VoiceFilter {
            server_id: Some(&server.id),
            ..Default::default()
        },
    );
    app.to_server(&server.id, "server:delete", &json!({ "id": server.id }));
    app.close_server_room(&server.id);
    q.delete_server(&server.id);
    q.log_admin(&me, "delete_server", &server.id, &server.name);
    app.official_say(
        &q,
        &server.owner_id,
        &format!("O seu servidor \"{}\" foi removido pela equipe do Line por não seguir as regras da comunidade.", server.name),
    );
    drop(q);
    app.sweep_uploads();
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Suspende o servidor: guarda tudo, mas derruba a voz e bloqueia mensagens/voz para todos.
async fn suspend_server(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    let server = q.server(&id).ok_or_else(|| not_found("Servidor"))?;
    app.drop_voice(
        &q,
        VoiceFilter {
            server_id: Some(&server.id),
            ..Default::default()
        },
    );
    q.set_server_suspended(&server.id, true);
    q.log_admin(&me, "suspend_server", &server.id, &server.name);
    app.official_say(
        &q,
        &server.owner_id,
        &format!("O seu servidor \"{}\" foi suspenso pela equipe do Line. Enquanto isso, ninguém consegue mandar mensagens nem entrar na voz dele.", server.name),
    );
    if let Some(s) = q.server(&server.id) {
        app.server_updated(&q, &s);
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn unsuspend_server(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    let server = q.server(&id).ok_or_else(|| not_found("Servidor"))?;
    q.set_server_suspended(&server.id, false);
    q.log_admin(&me, "unsuspend_server", &server.id, &server.name);
    app.official_say(
        &q,
        &server.owner_id,
        &format!("A suspensão do seu servidor \"{}\" terminou. Ele já funciona normalmente de novo.", server.name),
    );
    if let Some(s) = q.server(&server.id) {
        app.server_updated(&q, &s);
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn delete_message(State(app): S, Admin(me): Admin, Path(id): Path<String>) -> Res {
    let q = app.store.q();
    let message = q.message(&id).ok_or_else(|| not_found("Mensagem"))?;
    let files = q.attachment_ids_of_message(&message.id);
    // Igual ao autor: fica como item apagado, com reações e conversas.
    q.soft_delete_message(&message.id);
    app.remove_upload_files(&files);
    if let Some(updated) = q.message(&message.id) {
        app.to_channel(&q, &message.channel_id, "message:update", &updated);
    }
    q.log_admin(
        &me,
        "delete_message",
        &message.id,
        &message.content.chars().take(200).collect::<String>(),
    );
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn reports(State(app): S, Admin(_): Admin, Query(qs): Query<HashMap<String, String>>) -> Res {
    ok(app.store.q().admin_reports(
        qs.get("kind").map(|s| s.as_str()),
        qs.get("status").map(|s| s.as_str()),
        qs_offset(&qs),
    ))
}

#[derive(Deserialize)]
struct ReportPatch {
    status: String,
    note: Option<String>,
}

async fn update_report(State(app): S, Admin(me): Admin, Path(id): Path<String>, b: Bytes) -> Res {
    let input: ReportPatch =
        serde_json::from_slice(&b).map_err(|_| validation("Dados inválidos"))?;
    if !matches!(input.status.as_str(), "open" | "resolved" | "dismissed") {
        return Err(validation("Status inválido"));
    }
    let note = input
        .note
        .map(|n| n.trim().chars().take(1000).collect::<String>());
    let q = app.store.q();
    if !q.update_report(&id, &input.status, note.as_deref(), &me) {
        return Err(not_found("Denúncia"));
    }
    q.log_admin(&me, "report", &id, &input.status);
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Deserialize)]
struct NsfwDecision {
    nsfw: bool,
}

/// O operador decide se o anexo denunciado é +18: sim fixa o +18 (ninguém tira), não tira o
/// +18 que veio das denúncias. Fecha as denúncias +18 abertas dele e atualiza o chat na hora.
async fn set_attachment_nsfw(
    State(app): S,
    Admin(me): Admin,
    Path(id): Path<String>,
    b: Bytes,
) -> Res {
    let input: NsfwDecision =
        serde_json::from_slice(&b).map_err(|_| validation("Dados inválidos"))?;
    let q = app.store.q();
    if q.attachment(&id).is_none() {
        return Err(not_found("Anexo"));
    }
    q.admin_set_nsfw(&id, input.nsfw, &me);
    if let Some(m) = q.attachment_message_id(&id).and_then(|mid| q.message(&mid)) {
        app.to_channel(&q, &m.channel_id, "message:update", &m);
    }
    q.log_admin(
        &me,
        if input.nsfw {
            "nsfw_confirm"
        } else {
            "nsfw_reject"
        },
        &id,
        "",
    );
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn log(State(app): S, Admin(_): Admin, Query(qs): Query<HashMap<String, String>>) -> Res {
    ok(app.store.q().admin_log(qs_offset(&qs)))
}

/// Mesmo envio de arquivo do app, em nome do admin (o id volta para virar foto ou capa).
async fn admin_upload(
    State(app): S,
    Admin(me): Admin,
    headers: axum::http::HeaderMap,
    body: axum::body::Body,
) -> Res {
    crate::routes::upload_attachment(State(app), Me(me), headers, body).await
}

// ---------- conta oficial do Line ----------

/// A conta oficial e os avisos que ela já mandou.
async fn official(State(app): S, Admin(_): Admin, Query(qs): Query<HashMap<String, String>>) -> Res {
    let q = app.store.q();
    ok(json!({
        "user": q.admin_user(crate::store::OFFICIAL_ID),
        "sent": q.official_sent(qs_offset(&qs)),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OfficialInput {
    user_ids: Vec<String>,
    content: String,
}

/// Manda uma mensagem da conta oficial na conversa de cada pessoa (até 200 de uma vez).
async fn official_send(State(app): S, Admin(me): Admin, b: Bytes) -> Res {
    let input: OfficialInput =
        serde_json::from_slice(&b).map_err(|_| bad_request("Dados inválidos"))?;
    let content = input.content.trim();
    if content.is_empty() {
        return Err(validation("Escreva a mensagem"));
    }
    if content.chars().count() > 2000 {
        return Err(validation("A mensagem pode ter no máximo 2000 caracteres"));
    }
    let mut ids: Vec<String> = vec![];
    for id in input.user_ids {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    if ids.is_empty() {
        return Err(validation("Escolha pelo menos uma pessoa"));
    }
    if ids.len() > 200 {
        return Err(validation("Dá para mandar para até 200 pessoas de uma vez"));
    }
    let q = app.store.q();
    let mut sent = 0;
    for id in &ids {
        if app.official_say(&q, id, content) {
            sent += 1;
        }
    }
    let preview: String = content.chars().take(120).collect();
    let target = if ids.len() == 1 { ids[0].clone() } else { String::new() };
    q.log_admin(
        &me,
        "official_message",
        &target,
        &format!("{sent} pessoa{} · {preview}", if sent == 1 { "" } else { "s" }),
    );
    ok(json!({ "sent": sent, "skipped": ids.len() - sent }))
}

// ---------- envio pelo app ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportInput {
    /// bug | idea | user | message
    kind: String,
    target_user_id: Option<String>,
    message_id: Option<String>,
    #[serde(default)]
    reason: String,
    #[serde(default)]
    details: String,
    #[serde(default)]
    platform: String,
    #[serde(default)]
    version: String,
    /// Ids de anexos de imagem já enviados por POST /api/attachments (até 5).
    #[serde(default)]
    images: Vec<String>,
    /// Denúncia +18: o anexo denunciado e se o detector do app de quem denunciou concordou.
    attachment_id: Option<String>,
    #[serde(default)]
    detected: bool,
}

/// A partir de quantas denúncias o anexo já fica +18 enquanto o admin não decide.
const NSFW_AUTO_REPORTS: i64 = 3;

fn clip(s: &str, n: usize) -> String {
    s.trim().chars().take(n).collect()
}

/// Denúncia de usuário/mensagem ou bug report/sugestão. Até 10 por hora e 30 por dia por conta.
async fn create_report(State(app): S, Me(me): Me, b: Bytes) -> Res {
    let input: ReportInput =
        serde_json::from_slice(&b).map_err(|_| validation("Dados inválidos"))?;
    if !matches!(
        input.kind.as_str(),
        "bug" | "idea" | "user" | "message" | "nsfw"
    ) {
        return Err(validation("Tipo inválido"));
    }
    // Prints: até 5 no bug report/sugestão e 3 na denúncia de usuário.
    let max_images = if input.kind == "user" { 3 } else { 5 };
    if input.images.len() > max_images {
        return Err(validation(format!("Mande no máximo {max_images} imagens.")));
    }
    let details = clip(&input.details, 4000);
    let reason = clip(&input.reason, 100);
    if matches!(input.kind.as_str(), "bug" | "idea") && details.chars().count() < 5 {
        return Err(validation("Conte um pouco mais (pelo menos 5 letras)."));
    }
    if app.store.q().reports_today(&me) >= 30 || !app.report_requests.allow(&me) {
        return Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "RATE_LIMITED",
            "Você já mandou muitos relatos agora. Tente de novo mais tarde.",
        ));
    }
    let q = app.store.q();
    // Denúncia +18 de um anexo: vira (ou soma em) uma denúncia de mensagem com o anexo.
    let mut input = input;
    let mut nsfw_attachment: Option<String> = None;
    if input.kind == "nsfw" {
        let att_id = input.attachment_id.clone().unwrap_or_default();
        let att = q.attachment(&att_id).ok_or_else(|| not_found("Anexo"))?;
        let msg_id = q
            .attachment_message_id(&att_id)
            .ok_or_else(|| not_found("Mensagem"))?;
        let m = q
            .message(&msg_id)
            .filter(|m| q.can_access(&me, &m.channel_id))
            .ok_or_else(|| not_found("Mensagem"))?;
        if m.author.id == me {
            return Err(bad_request("Você não pode denunciar o próprio anexo"));
        }
        if att.nsfw_locked {
            return Ok((StatusCode::OK, Json(json!({ "already": true }))).into_response());
        }
        if !q.add_nsfw_reporter(&att_id, &me, input.detected) {
            return Err(bad_request("Você já denunciou esse anexo"));
        }
        let (count, detected) = q.nsfw_report_counts(&att_id);
        // Detector concordou ou várias pessoas denunciaram: já fica +18 até o admin decidir.
        if (input.detected || count >= NSFW_AUTO_REPORTS)
            && q.mark_nsfw_by_report(&att_id)
            && let Some(updated) = q.message(&msg_id)
        {
            app.to_channel(&q, &updated.channel_id, "message:update", &updated);
        }
        if let Some(open) = q.open_nsfw_report(&att_id) {
            q.bump_nsfw_report(&open, input.detected);
            return Ok((
                StatusCode::CREATED,
                Json(json!({ "id": open, "reports": count, "detected": detected })),
            )
                .into_response());
        }
        input.message_id = Some(msg_id);
        if input.reason.is_empty() {
            input.reason = "Conteúdo sensível".into();
        }
        nsfw_attachment = Some(att_id);
    }
    let (mut target, mut channel_id, mut server_id, mut content) =
        (input.target_user_id.clone(), None, None, None);
    let mut message_id = None;
    let mut snapshot: Option<Value> = None;
    let mut evidence: Vec<crate::model::Attachment> = vec![];
    match input.kind.as_str() {
        "message" | "nsfw" => {
            // Só dá para denunciar mensagem que a pessoa consegue ver; guarda uma cópia do texto
            // (a mensagem pode ser apagada depois).
            let m = input
                .message_id
                .as_deref()
                .and_then(|id| q.message(id))
                .filter(|m| q.can_access(&me, &m.channel_id))
                .ok_or_else(|| not_found("Mensagem"))?;
            let names: Vec<&str> = m.attachments.iter().map(|a| a.filename.as_str()).collect();
            let mut text = m.content.clone();
            if !names.is_empty() {
                text.push_str(&format!("\n[anexos: {}]", names.join(", ")));
            }
            content = Some(clip(&text, 4000));
            target = Some(m.author.id.clone());
            channel_id = Some(m.channel_id.clone());
            let channel = q.channel(&m.channel_id);
            server_id = channel.as_ref().and_then(|c| c.server_id.clone());
            let server = server_id.as_deref().and_then(|s| q.server(s));
            // Contexto para o julgamento: até 5 mensagens antes e 5 depois no mesmo canal/conversa
            // (só aparece no painel admin).
            let brief = |x: &crate::model::Message| {
                json!({
                    "id": x.id,
                    "content": x.content,
                    "createdAt": x.created_at,
                    "editedAt": x.edited_at,
                    "author": { "id": x.author.id, "username": x.author.username, "displayName": x.author.display_name },
                    "attachments": x.attachments.iter().map(|a| json!({ "filename": a.filename })).collect::<Vec<_>>(),
                })
            };
            let before: Vec<Value> = q
                .messages(&m.channel_id, Some(&m.id), 5)
                .iter()
                .map(brief)
                .collect();
            let after: Vec<Value> = q
                .messages_after(&m.channel_id, &m.id, 5)
                .iter()
                .map(brief)
                .collect();
            snapshot = Some(json!({
                "before": before,
                "after": after,
                "id": m.id,
                "content": m.content,
                "createdAt": m.created_at,
                "editedAt": m.edited_at,
                "author": { "id": m.author.id, "username": m.author.username, "displayName": m.author.display_name },
                "channel": channel.as_ref().map(|c| json!({ "id": c.id, "name": c.name, "type": c.kind })),
                "server": server.as_ref().map(|s| json!({ "id": s.id, "name": s.name })),
                "attachments": m.attachments.iter().map(|a| json!({ "filename": a.filename, "contentType": a.content_type, "size": a.size })).collect::<Vec<_>>(),
                "reportedAt": now_iso(),
            }));
            evidence = match &nsfw_attachment {
                Some(a) => m
                    .attachments
                    .iter()
                    .filter(|x| &x.id == a)
                    .cloned()
                    .collect(),
                None => m.attachments.clone(),
            };
            message_id = Some(m.id);
        }
        "user" => {
            let t = target
                .as_deref()
                .and_then(|id| q.user_row(id))
                .ok_or_else(|| not_found("Usuário"))?;
            if t.id == me {
                return Err(bad_request("Você não pode denunciar a si mesmo"));
            }
        }
        _ => target = None,
    }
    if target.as_deref() == Some(me.as_str()) {
        return Err(bad_request("Você não pode denunciar a si mesmo"));
    }
    let id = q.create_report(NewReport {
        kind: &input.kind,
        reporter_id: &me,
        target_user_id: target.as_deref(),
        message_id: message_id.as_deref(),
        channel_id: channel_id.as_deref(),
        server_id: server_id.as_deref(),
        message_content: content.as_deref(),
        reason: &reason,
        details: &details,
        platform: &clip(&input.platform, 60),
        version: &clip(&input.version, 40),
        images: if matches!(input.kind.as_str(), "bug" | "idea" | "user") {
            &input.images
        } else {
            &[]
        },
    });
    if let Some(a) = &nsfw_attachment {
        q.set_report_attachment(&id, a, input.detected);
    }
    // Prova que não some: cópia dos arquivos da mensagem (até 10 e 100 MB), que ficam mesmo se
    // a mensagem for apagada.
    if let Some(snap) = snapshot {
        let mut copies = vec![];
        let mut total = 0i64;
        for a in evidence.iter().take(10) {
            total += a.size;
            if total > 100 * 1024 * 1024 {
                break;
            }
            let new = crate::ids::new_id();
            if std::fs::copy(app.uploads_dir.join(&a.id), app.uploads_dir.join(&new)).is_ok() {
                q.create_attachment(
                    &new,
                    target.as_deref().unwrap_or(&me),
                    &a.filename,
                    &a.content_type,
                    a.size,
                );
                copies.push(new);
            }
        }
        q.set_report_evidence(&id, &snap.to_string(), &copies);
    }
    Ok((
        StatusCode::CREATED,
        Json(json!({ "id": id, "createdAt": now_iso() })),
    )
        .into_response())
}

//! Por onde a pessoa entra: app desktop (Windows/macOS pelo app instalado, Linux pelo app Electron),
//! navegador ou celular, com sistema, navegador, versão do app e IP mascarado. Descoberto na conexão em
//! tempo real (cabeçalhos e a versão que o app informa). Usado só pelo painel admin: nunca aparece para
//! os usuários. O IP nunca é guardado inteiro.
use axum::http::HeaderMap;
use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientInfo {
    /// desktop | web | mobile
    pub client: &'static str,
    pub os: &'static str,
    pub browser: &'static str,
    /// Versão do app desktop ("" no navegador ou em apps antigos que não informam).
    pub version: String,
    /// IP com o final escondido (ex.: 187.53.110.x).
    pub ip: String,
    /// País informado pelo proxy, quando houver (ex.: "BR").
    pub country: String,
    pub since: String,
}

/// IPv4: esconde o último número. IPv6: só os 3 primeiros blocos.
pub fn mask_ip(ip: &str) -> String {
    let ip = ip.trim();
    if ip.is_empty() {
        return String::new();
    }
    if ip.contains(':') && !ip.contains('.') {
        let parts: Vec<&str> = ip.split(':').filter(|p| !p.is_empty()).take(3).collect();
        return format!("{}:…", parts.join(":"));
    }
    let ip = ip.rsplit(':').next().unwrap_or(ip); // ::ffff:1.2.3.4
    match ip.rsplit_once('.') {
        Some((head, _)) => format!("{head}.x"),
        None => String::new(),
    }
}

pub fn classify(headers: &HeaderMap, version: Option<&str>) -> ClientInfo {
    let get = |k: &str| {
        headers
            .get(k)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_string()
    };
    let ua = get("user-agent").to_ascii_lowercase();
    let origin = get("origin").to_ascii_lowercase();
    let os = if ua.contains("android") {
        "Android"
    } else if ua.contains("iphone") || ua.contains("ipad") || ua.contains("ipod") {
        "iOS"
    } else if ua.contains("windows") {
        "Windows"
    } else if ua.contains("mac os") || ua.contains("macintosh") {
        "macOS"
    } else if ua.contains("cros") {
        "ChromeOS"
    } else if ua.contains("linux") || ua.contains("x11") {
        "Linux"
    } else {
        "outro"
    };
    let desktop = origin.contains("tauri.localhost")
        || origin.starts_with("tauri://")
        || ua.contains("electron");
    let client = if desktop {
        "desktop"
    } else if matches!(os, "Android" | "iOS") || ua.contains("mobile") {
        "mobile"
    } else {
        "web"
    };
    let browser = if desktop {
        if ua.contains("electron") { "Electron" } else { "App" }
    } else if ua.contains("edg/") || ua.contains("edga/") || ua.contains("edgios/") {
        "Edge"
    } else if ua.contains("opr/") || ua.contains("opera") {
        "Opera"
    } else if ua.contains("samsungbrowser") {
        "Samsung Internet"
    } else if ua.contains("firefox") || ua.contains("fxios") {
        "Firefox"
    } else if ua.contains("chrome") || ua.contains("crios") {
        "Chrome"
    } else if ua.contains("safari") {
        "Safari"
    } else {
        "outro"
    };
    let version = version
        .map(|v| v.trim().chars().take(24).collect::<String>())
        .filter(|v| !v.is_empty() && !v.starts_with("__") && v.chars().all(|c| c.is_ascii_alphanumeric() || ".-+".contains(c)))
        .unwrap_or_default();
    let ip = get("x-forwarded-for");
    let country = get("cf-ipcountry")
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .take(2)
        .collect::<String>()
        .to_uppercase();
    ClientInfo {
        client,
        os,
        browser,
        version,
        ip: mask_ip(ip.split(',').next().unwrap_or_default()),
        country,
        since: crate::ids::now_iso(),
    }
}

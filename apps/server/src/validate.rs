//! Validação das entradas (equivalente aos schemas zod de `packages/shared/src/schemas.ts`).
use crate::errors::{ApiResult, validation};
use serde::Deserialize;
use serde::de::{DeserializeOwned, Deserializer};
use std::sync::LazyLock;

/// Lê o corpo JSON; JSON inválido ou tipo errado vira 400.
pub fn body<T: DeserializeOwned>(bytes: &[u8]) -> ApiResult<T> {
    let bytes = if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        b"null".as_slice()
    } else {
        bytes
    };
    serde_json::from_slice(bytes).map_err(|_| validation("Dados inválidos"))
}

/// Distingue "campo ausente" (None) de "campo = null" (Some(None)).
pub fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

fn len(s: &str) -> usize {
    // O zod conta em UTF-16, como o JavaScript.
    s.encode_utf16().count()
}

fn text(s: &str, min: usize, max: usize, field: &str) -> ApiResult<()> {
    let n = len(s);
    if n < min {
        return Err(validation(if min <= 1 {
            format!("{field} não pode ficar vazio")
        } else {
            format!("{field} precisa ter pelo menos {min} caracteres")
        }));
    }
    if n > max {
        return Err(validation(format!(
            "{field} pode ter no máximo {max} caracteres"
        )));
    }
    Ok(())
}

static USERNAME_RE: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^[a-z0-9_.]+$").unwrap());
static COLOR_RE: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^#[0-9a-fA-F]{6}$").unwrap());
static SPACES_RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\s+").unwrap());

pub fn username(raw: &str) -> ApiResult<String> {
    let u = raw.trim().to_lowercase();
    if len(&u) < 2 {
        return Err(validation(
            "O nome de usuário precisa ter pelo menos 2 caracteres",
        ));
    }
    if len(&u) > 32 {
        return Err(validation(
            "O nome de usuário pode ter no máximo 32 caracteres",
        ));
    }
    if !USERNAME_RE.is_match(&u) {
        return Err(validation("Use apenas letras minúsculas, números, _ e ."));
    }
    Ok(u)
}

fn display_name(raw: &str) -> ApiResult<String> {
    let s = raw.trim().to_string();
    text(&s, 1, 32, "O nome de exibição")?;
    Ok(s)
}

/// Aparência da tag: só as chaves conhecidas. Cada cor é "#rrggbb", "transparent" (menos no texto)
/// ou uma lista de 2 a 4 cores (degradê); dir h|v, motion static|wave|pulse, speed, iconStyle outline|solid
/// e fonte/efeito do texto (os mesmos do estilo do nome).
fn tag_style(v: &serde_json::Value) -> ApiResult<serde_json::Value> {
    let mut out = serde_json::Map::new();
    let Some(obj) = v.as_object() else {
        return Ok(serde_json::Value::Null);
    };
    for key in ["bg", "fg", "border", "iconColor"] {
        match obj.get(key) {
            Some(serde_json::Value::String(c)) if c.is_empty() => {}
            Some(serde_json::Value::String(c)) if c == "transparent" => {
                if key == "fg" {
                    return Err(validation("O texto da tag não pode ser transparente"));
                }
                out.insert(key.into(), c.as_str().into());
            }
            Some(serde_json::Value::String(c)) => {
                out.insert(key.into(), color(c)?.into());
            }
            Some(serde_json::Value::Array(list)) => {
                if !(2..=4).contains(&list.len()) {
                    return Err(validation("O degradê da tag usa de 2 a 4 cores"));
                }
                let mut cols = Vec::with_capacity(list.len());
                for c in list {
                    cols.push(serde_json::Value::from(color(c.as_str().unwrap_or(""))?));
                }
                out.insert(key.into(), cols.into());
            }
            _ => {}
        }
    }
    for (key, allowed) in [
        ("iconStyle", &["outline", "solid"][..]),
        ("shape", &["rounded", "square"][..]),
        ("dir", &["h", "v"][..]),
        ("motion", &["static", "wave", "pulse"][..]),
        ("speed", &["slow", "medium", "fast"][..]),
        ("font", crate::profile::FONTS),
        ("effect", crate::profile::EFFECTS),
    ] {
        if let Some(s) = obj.get(key).and_then(|s| s.as_str()) {
            if !allowed.contains(&s) {
                return Err(validation("Estilo da tag inválido"));
            }
            out.insert(key.into(), s.into());
        }
    }
    // Orientação, movimento e velocidade de cada parte (bg, fg, border, iconColor).
    if let Some(anim) = obj.get("anim").and_then(|a| a.as_object()) {
        let mut parts = serde_json::Map::new();
        for part in ["bg", "fg", "border", "iconColor"] {
            let Some(p) = anim.get(part).and_then(|p| p.as_object()) else {
                continue;
            };
            let mut one = serde_json::Map::new();
            for (key, allowed) in [
                ("dir", &["h", "v"][..]),
                ("motion", &["static", "wave", "pulse"][..]),
                ("speed", &["slow", "medium", "fast"][..]),
            ] {
                if let Some(s) = p.get(key).and_then(|s| s.as_str()) {
                    if !allowed.contains(&s) {
                        return Err(validation("Estilo da tag inválido"));
                    }
                    one.insert(key.into(), s.into());
                }
            }
            if !one.is_empty() {
                parts.insert(part.into(), one.into());
            }
        }
        if !parts.is_empty() {
            out.insert("anim".into(), parts.into());
        }
    }
    Ok(if out.is_empty() {
        serde_json::Value::Null
    } else {
        out.into()
    })
}

fn color(raw: &str) -> ApiResult<String> {
    if !COLOR_RE.is_match(raw) {
        return Err(validation("Cor inválida"));
    }
    Ok(raw.to_string())
}

pub fn channel_name(raw: &str) -> ApiResult<String> {
    let s = raw.trim();
    text(s, 1, 100, "O nome do canal")?;
    Ok(SPACES_RE.replace_all(s, "-").into_owned())
}

/// Canal de voz tem nome livre (maiúsculas, espaços, emojis); os de texto
/// mantêm maiúsculas e só trocam espaços por hífen.
pub fn channel_name_for(kind: &str, raw: &str) -> ApiResult<String> {
    if kind == "voice" {
        let s = SPACES_RE.replace_all(raw.trim(), " ").into_owned();
        text(&s, 1, 100, "O nome do canal")?;
        Ok(s)
    } else {
        channel_name(raw)
    }
}

// ---------- corpos das rotas ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Register {
    pub username: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub captcha_token: Option<String>,
    pub display_name: Option<String>,
    pub password: String,
}

impl Register {
    pub fn check(mut self) -> ApiResult<Self> {
        self.username = username(&self.username)?;
        self.display_name = self.display_name.as_deref().map(display_name).transpose()?;
        self.email = optional_email(self.email.as_deref())?;
        if len(&self.password) < 6 {
            return Err(validation("A senha precisa ter pelo menos 6 caracteres"));
        }
        text(&self.password, 6, 128, "A senha")?;
        Ok(self)
    }
}

/// Email opcional: vazio vira None; o resto precisa ter cara de email. Guardado em minúsculas.
pub fn optional_email(raw: Option<&str>) -> ApiResult<Option<String>> {
    match raw.map(str::trim) {
        None | Some("") => Ok(None),
        Some(e) => {
            let e = e.to_lowercase();
            let valid = e.len() <= 254
                && !e.contains(char::is_whitespace)
                && e.split_once('@').is_some_and(|(user, host)| {
                    !user.is_empty()
                        && host.contains('.')
                        && !host.starts_with('.')
                        && !host.ends_with('.')
                });
            if !valid {
                return Err(validation("Digite um email válido"));
            }
            Ok(Some(e))
        }
    }
}

/// Trocar nome de usuário ou email: pede a senha atual.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAccount {
    pub username: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub email: Option<Option<String>>,
    #[serde(default)]
    pub current_password: String,
    /// Código de 6 caracteres enviado por email (alternativa à senha atual).
    #[serde(default)]
    pub code: String,
}

impl UpdateAccount {
    pub fn check(mut self) -> ApiResult<Self> {
        self.username = self.username.as_deref().map(username).transpose()?;
        if let Some(e) = &self.email {
            self.email = Some(optional_email(e.as_deref())?);
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePassword {
    #[serde(default)]
    pub current_password: String,
    #[serde(default)]
    pub code: String,
    pub new_password: String,
}

impl ChangePassword {
    pub fn check(self) -> ApiResult<Self> {
        if len(&self.new_password) < 6 {
            return Err(validation("A senha precisa ter pelo menos 6 caracteres"));
        }
        text(&self.new_password, 6, 128, "A senha")?;
        Ok(self)
    }
}

#[derive(Deserialize)]
pub struct CreatePoll {
    pub question: String,
    pub options: Vec<String>,
    #[serde(default)]
    pub multi: bool,
    /// Prazo para votar em segundos (None/0 = sem prazo). Até 7 dias.
    #[serde(default)]
    pub duration_secs: Option<i64>,
}

impl CreatePoll {
    pub fn check(mut self) -> ApiResult<Self> {
        if let Some(d) = self.duration_secs
            && !(0..=7 * 24 * 3600).contains(&d)
        {
            return Err(validation("O prazo da enquete pode ser de até 7 dias"));
        }
        self.question = self.question.trim().to_string();
        text(&self.question, 1, 300, "A pergunta")?;
        self.options = self
            .options
            .iter()
            .map(|o| o.trim().to_string())
            .filter(|o| !o.is_empty())
            .collect();
        if self.options.len() < 2 || self.options.len() > 10 {
            return Err(validation("A enquete precisa de 2 a 10 opções"));
        }
        for o in &self.options {
            text(o, 1, 100, "A opção")?;
        }
        Ok(self)
    }
}

/// Reação: um emoji Unicode (pode ter modificadores, ZWJ e bandeiras), sem letras, números ou espaços.
pub fn reaction_emoji(raw: &str) -> ApiResult<String> {
    let e = raw.trim();
    // Emoji personalizado do servidor: <:nome:id>.
    if crate::emojis::token_id(e).is_some() {
        return Ok(e.to_string());
    }
    let n = e.chars().count();
    if n == 0
        || n > 16
        || e.len() > 64
        || e.chars()
            .any(|c| c.is_ascii_alphabetic() || c.is_whitespace() || c.is_control())
    {
        return Err(validation("Emoji inválido"));
    }
    if !e.chars().any(|c| (c as u32) >= 0x2000) {
        return Err(validation("Emoji inválido"));
    }
    Ok(e.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Vote {
    pub option_id: String,
}

#[derive(Deserialize)]
pub struct ForgotPassword {
    pub email: String,
}

impl ForgotPassword {
    pub fn check(mut self) -> ApiResult<Self> {
        self.email =
            optional_email(Some(&self.email))?.ok_or_else(|| validation("Digite seu email"))?;
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetPassword {
    pub token: String,
    pub new_password: String,
}

impl ResetPassword {
    pub fn check(self) -> ApiResult<Self> {
        if self.token.is_empty() || self.token.len() > 128 {
            return Err(validation("Link de recuperação inválido"));
        }
        if len(&self.new_password) < 6 {
            return Err(validation("A senha precisa ter pelo menos 6 caracteres"));
        }
        text(&self.new_password, 6, 128, "A senha")?;
        Ok(self)
    }
}

#[derive(Deserialize)]
pub struct VerifyEmail {
    pub token: String,
}

impl VerifyEmail {
    pub fn check(self) -> ApiResult<Self> {
        if self.token.is_empty() || self.token.len() > 128 {
            return Err(validation("Link de confirmação inválido"));
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
pub struct Login {
    pub username: String,
    pub password: String,
}

impl Login {
    pub fn check(mut self) -> ApiResult<Self> {
        self.username = username(&self.username)?;
        text(&self.password, 1, 128, "A senha")?;
        Ok(self)
    }
}

/// Comandos do agente que viram mensagem no chat e podem ter aviso próprio.
pub const AGENT_COMMANDS: [&str; 6] = ["play", "pausar", "pular", "voltar", "stop", "hoje"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProfile {
    pub display_name: Option<String>,
    pub bio: Option<String>,
    pub avatar_color: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub custom_status: Option<Option<String>>,
    pub status: Option<String>,
    /// Duração do status em minutos (sem = para sempre).
    pub status_minutes: Option<i64>,
    pub pronouns: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub thought: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    pub avatar_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    pub banner_id: Option<Option<String>>,
    /// Servidor cuja tag exibir (null = nenhuma).
    #[serde(default, deserialize_with = "nullable")]
    pub tag_server_id: Option<Option<String>>,
    /// Só no perfil do bot de música.
    #[serde(default, deserialize_with = "nullable")]
    pub bot_name_color: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    pub bot_tag_color: Option<Option<String>>,
    pub bot_tag_text: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub bot_ring_color: Option<Option<String>>,
    /// Status do canal enquanto o agente toca (null = padrão, "" = desligado).
    #[serde(default, deserialize_with = "nullable")]
    pub bot_now_playing: Option<Option<String>>,
    /// Aviso no chat no lugar de cada comando do agente (vazio = padrão).
    pub bot_command_notes: Option<std::collections::BTreeMap<String, String>>,
    /// Som da música do agente (fade, transição entre músicas, abaixar quando alguém fala).
    pub bot_audio: Option<BotAudio>,
    /// Data de nascimento AAAA-MM-DD (null = apagar).
    #[serde(default, deserialize_with = "nullable")]
    pub birth_date: Option<Option<String>>,
    /// Borrar conteúdo sensível (+18) no chat.
    pub blur_sensitive: Option<bool>,
}

/// Como a música do agente entra e sai. Tudo ligado por padrão.
#[derive(Deserialize, serde::Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase", default)]
pub struct BotAudio {
    /// Começa subindo o volume e termina baixando.
    pub fade: bool,
    /// Mistura o fim de uma música com o começo da próxima.
    pub crossfade: bool,
    pub crossfade_secs: u8,
    /// Abaixa a música enquanto alguém fala na chamada.
    pub duck: bool,
}

impl Default for BotAudio {
    fn default() -> Self {
        Self {
            fade: true,
            crossfade: true,
            crossfade_secs: 6,
            duck: true,
        }
    }
}

impl UpdateProfile {
    pub fn check(mut self) -> ApiResult<Self> {
        self.display_name = self.display_name.as_deref().map(display_name).transpose()?;
        if let Some(bio) = &self.bio {
            text(bio, 0, 190, "A bio")?;
        }
        self.avatar_color = self.avatar_color.as_deref().map(color).transpose()?;
        if let Some(Some(s)) = &self.custom_status {
            text(s, 0, 128, "O status personalizado")?;
        }
        if let Some(s) = &self.status
            && !["online", "idle", "dnd", "invisible"].contains(&s.as_str())
        {
            return Err(validation("Status inválido"));
        }
        if let Some(m) = self.status_minutes
            && !(1..=60 * 24 * 30).contains(&m)
        {
            return Err(validation("Duração do status inválida"));
        }
        if let Some(p) = &mut self.pronouns {
            *p = p.trim().to_string();
            text(p, 0, 40, "Os pronomes")?;
        }
        if let Some(Some(t)) = &self.thought {
            text(t, 0, 80, "O pensamento")?;
        }
        for c in [
            &mut self.bot_name_color,
            &mut self.bot_tag_color,
            &mut self.bot_ring_color,
        ]
        .into_iter()
        .flatten()
        .flatten()
        {
            *c = color(c)?;
        }
        if let Some(Some(t)) = &mut self.bot_now_playing {
            *t = t.trim().to_string();
            text(t, 0, 100, "O status de quando toca")?;
        }
        if let Some(notes) = &mut self.bot_command_notes {
            notes.retain(|k, v| {
                *v = v.trim().to_string();
                !v.is_empty() && AGENT_COMMANDS.contains(&k.as_str())
            });
            for v in notes.values() {
                text(v, 1, 80, "O aviso do comando")?;
            }
        }
        if let Some(a) = &self.bot_audio
            && !(6..=12).contains(&a.crossfade_secs)
        {
            return Err(validation("A transição entre músicas vai de 6 a 12 segundos"));
        }
        if let Some(Some(d)) = &mut self.birth_date {
            let date = chrono::NaiveDate::parse_from_str(d.trim(), "%Y-%m-%d")
                .map_err(|_| validation("Data de nascimento inválida"))?;
            let today = chrono::Utc::now().date_naive();
            if date > today || date < today - chrono::Duration::days(366 * 120) {
                return Err(validation("Data de nascimento inválida"));
            }
            *d = date.format("%Y-%m-%d").to_string();
        }
        if let Some(t) = &self.bot_tag_text
            && t != "BOT"
            && t != "B"
        {
            return Err(validation("A etiqueta do bot precisa ser BOT ou B"));
        }
        Ok(self)
    }
}

pub const RATINGS: [&str; 6] = ["L", "10", "12", "14", "16", "18"];

/// Valida a classificação; `allow_empty` aceita "" (canal volta a seguir o servidor).
fn rating(r: &Option<String>, allow_empty: bool) -> ApiResult<()> {
    match r {
        Some(v) if !(RATINGS.contains(&v.as_str()) || allow_empty && v.is_empty()) => {
            Err(validation("Classificação inválida"))
        }
        _ => Ok(()),
    }
}

/// A classificação cabe na idade? Sem idade conhecida, só o 18 fica de fora. Servidor sem
/// classificação conta como 18 (só aparece para quem informou ter 18 anos ou mais).
pub fn rating_allows(rating: Option<&str>, age: Option<i32>) -> bool {
    let min = match rating {
        None => 18,
        Some("L") => 0,
        Some(r) => r.parse::<i32>().unwrap_or(0),
    };
    match age {
        Some(a) => a >= min,
        None => min < 18,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateServer {
    pub name: String,
    pub description: Option<String>,
    pub is_public: Option<bool>,
    pub rating: Option<String>,
}

fn server_name(raw: &str) -> ApiResult<String> {
    let s = raw.trim().to_string();
    text(&s, 2, 100, "O nome do servidor")?;
    Ok(s)
}

impl CreateServer {
    pub fn check(mut self) -> ApiResult<Self> {
        self.name = server_name(&self.name)?;
        if let Some(d) = &self.description {
            text(d, 0, 300, "A descrição")?;
        }
        rating(&self.rating, false)?;
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateServer {
    pub name: Option<String>,
    pub description: Option<String>,
    pub is_public: Option<bool>,
    pub icon_color: Option<String>,
    pub tag: Option<String>,
    pub tag_icon: Option<String>,
    /// Aparência da tag: objeto com bg, fg, border, iconColor (cores #rrggbb ou null) e iconStyle.
    pub tag_style: Option<serde_json::Value>,
    #[serde(default, deserialize_with = "nullable")]
    pub icon_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    pub banner_id: Option<Option<String>>,
    /// Só o dono: mostrar ou não a estrelinha de dono.
    pub show_owner_badge: Option<bool>,
    /// Rigor da detecção de +18: light | moderate | high.
    pub nsfw_level: Option<String>,
    /// Classificação indicativa: L | 10 | 12 | 14 | 16 | 18.
    pub rating: Option<String>,
}

impl UpdateServer {
    pub fn check(mut self) -> ApiResult<Self> {
        self.name = self.name.as_deref().map(server_name).transpose()?;
        if let Some(d) = &self.description {
            text(d, 0, 300, "A descrição")?;
        }
        self.icon_color = self.icon_color.as_deref().map(color).transpose()?;
        rating(&self.rating, false)?;
        if let Some(l) = &self.nsfw_level
            && !["none", "light", "moderate", "high"].contains(&l.as_str())
        {
            return Err(validation("Nível de censura inválido"));
        }
        if let Some(t) = &mut self.tag {
            *t = t.trim().to_uppercase();
            if t.chars().count() > 5 || !t.chars().all(char::is_alphanumeric) {
                return Err(validation("A tag precisa ter até 5 letras ou números"));
            }
        }
        if let Some(i) = &self.tag_icon
            && (i.len() > 40 || !i.chars().all(|c| c.is_ascii_alphanumeric()))
        {
            return Err(validation("Ícone da tag inválido"));
        }
        if let Some(v) = &self.tag_style {
            self.tag_style = Some(tag_style(v)?);
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateChannel {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub category_id: Option<Option<String>>,
    pub topic: Option<String>,
    pub is_private: Option<bool>,
    pub member_ids: Option<Vec<String>>,
    /// Cargos que podem ver o canal privado.
    pub role_ids: Option<Vec<String>>,
    /// Canal de voz no modo palco.
    pub stage: Option<bool>,
}

impl CreateChannel {
    pub fn check(mut self) -> ApiResult<Self> {
        let kind = self.kind.get_or_insert_with(|| "text".into());
        if kind != "text" && kind != "voice" && kind != "forum" {
            return Err(validation("Tipo de canal inválido"));
        }
        self.name = channel_name_for(kind, &self.name)?;
        if self.member_ids.as_ref().is_some_and(|m| m.len() > 500)
            || self.role_ids.as_ref().is_some_and(|m| m.len() > 250)
        {
            return Err(validation("Membros demais no canal privado"));
        }
        if let Some(t) = &self.topic {
            text(t, 0, 1024, "O tópico")?;
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateChannel {
    pub name: Option<String>,
    pub topic: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub category_id: Option<Option<String>>,
    pub position: Option<u32>,
    /// Quem vê e quem interage (manda tudo de uma vez).
    pub access: Option<ChannelAccessInput>,
    /// Canal +18.
    pub nsfw: Option<bool>,
    /// Classificação indicativa: L | 10 | 12 | 14 | 16 | 18 (18 liga o aviso de conteúdo sensível).
    pub rating: Option<String>,
    /// Fundo da chamada (só canal de voz): { image, color, opacity }; null volta ao padrão.
    #[serde(default, deserialize_with = "nullable")]
    pub look: Option<Option<serde_json::Value>>,
    /// Só canal de voz: máximo de pessoas conectadas (0 = sem limite, até 99).
    pub user_limit: Option<u32>,
    /// Só canal de voz: modo palco.
    pub stage: Option<bool>,
    /// Só canal fórum: a lista inteira de tags (sem id = tag nova).
    pub forum_tags: Option<Vec<ForumTagInput>>,
    /// Só post de fórum: as tags escolhidas.
    pub tag_ids: Option<Vec<String>>,
}

#[derive(Deserialize)]
pub struct ForumTagInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub emoji: Option<String>,
}

/// Até 20 tags por fórum, nome de 1 a 24 letras; emoji curto e opcional.
fn forum_tags(tags: &mut [ForumTagInput]) -> ApiResult<()> {
    if tags.len() > 20 {
        return Err(validation("O fórum pode ter até 20 tags"));
    }
    for t in tags.iter_mut() {
        t.name = SPACES_RE.replace_all(t.name.trim(), " ").into_owned();
        text(&t.name, 1, 24, "O nome da tag")?;
        t.emoji = t.emoji.take().map(|e| e.trim().to_string()).filter(|e| !e.is_empty());
        if t.emoji.as_ref().is_some_and(|e| e.chars().count() > 16) {
            return Err(validation("Emoji da tag inválido"));
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelAccessInput {
    #[serde(default)]
    pub is_private: bool,
    #[serde(default)]
    pub member_ids: Vec<String>,
    #[serde(default)]
    pub role_ids: Vec<String>,
    #[serde(default)]
    pub interact_restricted: bool,
    #[serde(default)]
    pub interact_member_ids: Vec<String>,
    #[serde(default)]
    pub interact_role_ids: Vec<String>,
}

impl UpdateChannel {
    pub fn check(mut self) -> ApiResult<Self> {
        if let Some(t) = &mut self.forum_tags {
            forum_tags(t)?;
        }
        if self.tag_ids.as_ref().is_some_and(|t| t.len() > 5) {
            return Err(validation("Escolha até 5 tags"));
        }
        // O formato do nome depende do tipo do canal: a rota aplica channel_name_for.
        if let Some(n) = &self.name {
            text(n.trim(), 1, 100, "O nome do canal")?;
        }
        rating(&self.rating, true)?;
        if let Some(a) = &self.access
            && (a.member_ids.len() > 500
                || a.interact_member_ids.len() > 500
                || a.role_ids.len() > 250
                || a.interact_role_ids.len() > 250)
        {
            return Err(validation("Membros demais no canal"));
        }
        if let Some(t) = &self.topic {
            text(t, 0, 1024, "O tópico")?;
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
pub struct CreateCategory {
    pub name: String,
    /// Categoria exclusiva de cargos (só na criação).
    pub is_private: Option<bool>,
    pub role_ids: Option<Vec<String>>,
}

impl CreateCategory {
    pub fn check(mut self) -> ApiResult<Self> {
        self.name = self.name.trim().to_string();
        text(&self.name, 1, 100, "O nome da categoria")?;
        if self.role_ids.as_ref().is_some_and(|m| m.len() > 250) {
            return Err(validation("Cargos demais na categoria"));
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessage {
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub attachment_ids: Vec<String>,
    /// Anexos (entre os de cima) que ficam borrados até clicar.
    #[serde(default)]
    pub spoiler_ids: Vec<String>,
    /// Anexos +18 (só quem tem 18 anos ou mais vê).
    #[serde(default)]
    pub nsfw_ids: Vec<String>,
    /// Recursos que o app de quem lê precisa conhecer (ex.: "audio"). Ver `Message::requires`.
    #[serde(default)]
    pub requires: Vec<String>,
}

impl SendMessage {
    pub fn check(self) -> ApiResult<Self> {
        let has_attachments = !self.attachment_ids.is_empty();
        self.check_with(has_attachments)
    }

    /// Valida permitindo texto vazio quando a mensagem tem (ou já tinha) anexos.
    pub fn check_with(mut self, has_attachments: bool) -> ApiResult<Self> {
        self.content = self.content.trim().to_string();
        self.requires.retain(|f| {
            !f.is_empty()
                && f.len() <= 32
                && f.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        });
        self.requires.sort();
        self.requires.dedup();
        self.requires.truncate(8);
        if self.attachment_ids.len() > 10 {
            return Err(validation("No máximo 10 anexos por mensagem"));
        }
        if self.content.is_empty() && !has_attachments {
            return Err(validation("Mensagem vazia"));
        }
        if len(&self.content) > 4000 {
            return Err(validation("A mensagem pode ter no máximo 4000 caracteres"));
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateThread {
    pub name: String,
    #[serde(default)]
    pub message_id: Option<String>,
    /// Post de fórum: tags escolhidas.
    #[serde(default)]
    pub tag_ids: Vec<String>,
    #[serde(default)]
    pub attachment_id: Option<String>,
}

impl CreateThread {
    pub fn check(mut self) -> ApiResult<Self> {
        self.name = self.name.trim().to_string();
        text(&self.name, 1, 100, "O nome da conversa")?;
        if self.tag_ids.len() > 5 {
            return Err(validation("Escolha até 5 tags"));
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDm {
    /// Usernames ou ids dos participantes (além de você). 1 = DM, 2+ = grupo.
    pub user_ids: Vec<String>,
    pub name: Option<String>,
}

impl CreateDm {
    pub fn check(mut self) -> ApiResult<Self> {
        if self.user_ids.is_empty() || self.user_ids.len() > 9 {
            return Err(validation("Escolha de 1 a 9 pessoas"));
        }
        if let Some(n) = &mut self.name {
            *n = n.trim().to_string();
            text(n, 0, 100, "O nome do grupo")?;
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
pub struct FriendRequest {
    pub username: String,
}

impl FriendRequest {
    pub fn check(mut self) -> ApiResult<Self> {
        self.username = username(&self.username)?;
        Ok(self)
    }
}

fn role_name(raw: &str) -> ApiResult<String> {
    let s = raw.trim().to_string();
    text(&s, 1, 100, "O nome do cargo")?;
    let lower = s.to_lowercase();
    if matches!(
        lower.trim_start_matches('@'),
        "everyone" | "here" | "todos" | "aqui"
    ) {
        return Err(validation("Esse nome é reservado"));
    }
    Ok(s)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRole {
    pub name: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub color: Option<Option<String>>,
    pub permissions: Option<i64>,
    pub mentionable: Option<bool>,
    pub hoist: Option<bool>,
}

impl CreateRole {
    pub fn check(mut self) -> ApiResult<Self> {
        self.name = Some(role_name(self.name.as_deref().unwrap_or("novo cargo"))?);
        if let Some(Some(c)) = &self.color {
            color(c)?;
        }
        if self.permissions.is_some_and(|p| p < 0) {
            return Err(validation("Permissões inválidas"));
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRole {
    pub name: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub color: Option<Option<String>>,
    pub permissions: Option<i64>,
    pub mentionable: Option<bool>,
    pub hoist: Option<bool>,
}

impl UpdateRole {
    pub fn check(mut self) -> ApiResult<Self> {
        self.name = self.name.as_deref().map(role_name).transpose()?;
        if let Some(Some(c)) = &self.color {
            color(c)?;
        }
        if self.permissions.is_some_and(|p| p < 0) {
            return Err(validation("Permissões inválidas"));
        }
        Ok(self)
    }
}

/// Ordem das categorias e dos canais (e a categoria de cada canal), como a pessoa arrumou.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelLayout {
    #[serde(default)]
    pub category_ids: Vec<String>,
    #[serde(default)]
    pub channels: Vec<LayoutChannel>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutChannel {
    pub id: String,
    pub category_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReorderRoles {
    pub role_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMember {
    #[serde(default, deserialize_with = "nullable")]
    pub nickname: Option<Option<String>>,
}

impl UpdateMember {
    /// Apelido vazio volta para o nome de exibição (None).
    pub fn check(self) -> ApiResult<Option<String>> {
        let nick = self
            .nickname
            .flatten()
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty());
        if let Some(n) = &nick {
            text(n, 1, 32, "O apelido")?;
        }
        Ok(nick)
    }
}

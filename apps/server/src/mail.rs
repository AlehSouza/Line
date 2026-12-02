//! Envio de email (recuperação de senha) por SMTP.
//!
//! Configurado por SMTP_HOST, SMTP_PORT (465 = TLS direto, outra = STARTTLS; padrão 465),
//! SMTP_USER, SMTP_PASS e SMTP_FROM (ex.: "Line <nao-responda@useline.tech>").
//! APP_URL é o endereço do app web usado nos links (padrão https://useline.tech/app).
//! Sem SMTP_HOST, a recuperação de senha fica desativada.
use lettre::message::{Mailbox, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

pub struct Mailer {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    from: Mailbox,
    pub app_url: String,
}

impl Mailer {
    pub fn from_env() -> Option<Self> {
        let var = |k: &str| {
            std::env::var(k)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let host = var("SMTP_HOST")?;
        let port: u16 = var("SMTP_PORT").and_then(|p| p.parse().ok()).unwrap_or(465);
        let builder = if port == 465 {
            AsyncSmtpTransport::<Tokio1Executor>::relay(&host)
        } else {
            AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&host)
        };
        let mut builder = match builder {
            Ok(b) => b.port(port),
            Err(err) => {
                tracing::warn!("SMTP_HOST inválido ({host}): {err}");
                return None;
            }
        };
        if let (Some(user), Some(pass)) = (var("SMTP_USER"), var("SMTP_PASS")) {
            builder = builder.credentials(Credentials::new(user, pass));
        }
        let from_raw = var("SMTP_FROM").or_else(|| var("SMTP_USER"))?;
        let from: Mailbox = match from_raw.parse() {
            Ok(m) => m,
            Err(err) => {
                tracing::warn!("SMTP_FROM inválido ({from_raw}): {err}");
                return None;
            }
        };
        let app_url = var("APP_URL").unwrap_or_else(|| "https://useline.tech/app".into());
        Some(Self {
            transport: builder.build(),
            from,
            app_url: app_url.trim_end_matches('/').to_string(),
        })
    }

    /// Email com o link de redefinição. Erros só vão para o log.
    pub async fn send_password_reset(&self, to: &str, name: &str, link: &str) {
        let Ok(to_box) = to.parse::<Mailbox>() else {
            return;
        };
        let text = format!(
            "Oi, {name}!\n\nAlguém (talvez você) pediu para redefinir a senha da sua conta no Line.\n\
             Para escolher uma senha nova, abra o link abaixo. Ele vale por 30 minutos e só funciona uma vez.\n\n\
             {link}\n\nSe não foi você, é só ignorar este email: sua senha continua a mesma.\n"
        );
        let html = format!(
            r#"<div style="font-family:system-ui,sans-serif;background:#0f0f12;color:#e6e6ea;padding:32px">
<div style="max-width:440px;margin:0 auto;background:#18181c;border:1px solid #2a2a31;border-radius:16px;padding:28px">
<h2 style="margin:0 0 12px;color:#fff">Redefinir sua senha</h2>
<p>Oi, {name}! Alguém (talvez você) pediu para redefinir a senha da sua conta no Line.</p>
<p style="text-align:center;margin:28px 0"><a href="{link}" style="background:#5e3ed2;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:600">Escolher nova senha</a></p>
<p style="color:#9a9aa5;font-size:13px">O link vale por 30 minutos e só funciona uma vez. Se não foi você, é só ignorar este email: sua senha continua a mesma.</p>
</div></div>"#,
            name = html_escape(name),
        );
        let msg = Message::builder()
            .from(self.from.clone())
            .to(to_box)
            .subject("Redefinir sua senha do Line")
            .multipart(MultiPart::alternative_plain_html(text, html));
        let msg = match msg {
            Ok(m) => m,
            Err(err) => return tracing::warn!("email de recuperação inválido: {err}"),
        };
        if let Err(err) = self.transport.send(msg).await {
            tracing::warn!("falha ao enviar email de recuperação: {err}");
        }
    }
}

impl Mailer {
    /// Email com o código de 6 caracteres pedido nas configurações da conta.
    pub async fn send_code(&self, to: &str, name: &str, code: &str) {
        let Ok(to_box) = to.parse::<Mailbox>() else {
            return;
        };
        let text = format!(
            "Oi, {name}!\n\nSeu código de confirmação do Line é: {code}\n\n\
             Ele vale por 15 minutos. Se não foi você que pediu, é só ignorar este email.\n"
        );
        let html = format!(
            r#"<div style="font-family:system-ui,sans-serif;background:#0f0f12;color:#e6e6ea;padding:32px">
<div style="max-width:440px;margin:0 auto;background:#18181c;border:1px solid #2a2a31;border-radius:16px;padding:28px">
<h2 style="margin:0 0 12px;color:#fff">Seu código de confirmação</h2>
<p>Oi, {name}! Use este código nas configurações da sua conta no Line:</p>
<p style="text-align:center;margin:28px 0;font-size:32px;font-weight:700;letter-spacing:8px;color:#fff;font-family:ui-monospace,monospace">{code}</p>
<p style="color:#9a9aa5;font-size:13px">O código vale por 15 minutos. Se não foi você que pediu, é só ignorar este email.</p>
</div></div>"#,
            name = html_escape(name),
        );
        let msg = Message::builder()
            .from(self.from.clone())
            .to(to_box)
            .subject(format!("Seu código do Line: {code}"))
            .multipart(MultiPart::alternative_plain_html(text, html));
        let msg = match msg {
            Ok(m) => m,
            Err(err) => return tracing::warn!("email de código inválido: {err}"),
        };
        if let Err(err) = self.transport.send(msg).await {
            tracing::warn!("falha ao enviar email de código: {err}");
        }
    }
}

impl Mailer {
    /// Email com o link de confirmação do endereço. Erros só vão para o log.
    pub async fn send_email_verify(&self, to: &str, name: &str, link: &str) {
        let Ok(to_box) = to.parse::<Mailbox>() else {
            return;
        };
        let text = format!(
            "Oi, {name}!\n\nPara confirmar que este email é seu e manter sua conta do Line protegida, abra o link abaixo.\n             Ele vale por 3 dias e só funciona uma vez.\n\n{link}\n\nSe você não criou uma conta no Line, é só ignorar este email.\n"
        );
        let html = format!(
            r#"<div style="font-family:system-ui,sans-serif;background:#0f0f12;color:#e6e6ea;padding:32px">
<div style="max-width:440px;margin:0 auto;background:#18181c;border:1px solid #2a2a31;border-radius:16px;padding:28px">
<h2 style="margin:0 0 12px;color:#fff">Confirme seu email</h2>
<p>Oi, {name}! Para confirmar que este email é seu e manter sua conta do Line protegida, clique no botão abaixo.</p>
<p style="text-align:center;margin:28px 0"><a href="{link}" style="background:#5e3ed2;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:600">Confirmar email</a></p>
<p style="color:#9a9aa5;font-size:13px">O link vale por 3 dias e só funciona uma vez. Se você não criou uma conta no Line, é só ignorar este email.</p>
</div></div>"#,
            name = html_escape(name),
        );
        let msg = Message::builder()
            .from(self.from.clone())
            .to(to_box)
            .subject("Confirme seu email no Line")
            .multipart(MultiPart::alternative_plain_html(text, html));
        let msg = match msg {
            Ok(m) => m,
            Err(err) => return tracing::warn!("email de confirmação inválido: {err}"),
        };
        if let Err(err) = self.transport.send(msg).await {
            tracing::warn!("falha ao enviar email de confirmação: {err}");
        }
    }
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Erro de um envio: `permanent` = o servidor de email recusou de vez (endereço inválido etc.);
/// senão é falha de conexão ou limite temporário, que vale tentar de novo mais tarde.
pub struct SendError {
    pub permanent: bool,
    pub message: String,
}

impl Mailer {
    /// Remetente como aparece para quem recebe (ex.: "Line <nao-responda@useline.tech>").
    pub fn from_label(&self) -> String {
        self.from.to_string()
    }

    /// Email da central do painel admin, já com o nome da pessoa no lugar de {nome}.
    pub async fn send_campaign(&self, to: &str, mail: &CampaignMail<'_>) -> Result<(), SendError> {
        let to_box: Mailbox = to.trim().parse().map_err(|err| SendError {
            permanent: true,
            message: format!("endereço inválido: {err}"),
        })?;
        let (text, html) = mail.render();
        let msg = Message::builder()
            .from(self.from.clone())
            .to(to_box)
            .subject(mail.subject.replace("{nome}", mail.name))
            .multipart(MultiPart::alternative_plain_html(text, html))
            .map_err(|err| SendError {
                permanent: true,
                message: format!("email inválido: {err}"),
            })?;
        self.transport.send(msg).await.map(|_| ()).map_err(|err| SendError {
            permanent: err.is_permanent(),
            message: err.to_string(),
        })
    }
}

/// Conteúdo de um email da central: texto simples (parágrafos separados por linha em branco),
/// botão opcional e {nome} trocado pelo nome de quem recebe.
pub struct CampaignMail<'a> {
    pub subject: &'a str,
    pub body: &'a str,
    pub button_label: &'a str,
    pub button_url: &'a str,
    pub name: &'a str,
}

impl CampaignMail<'_> {
    /// (texto puro, HTML)
    pub fn render(&self) -> (String, String) {
        let body = self.body.replace("\r\n", "\n").replace("{nome}", self.name);
        let has_button = !self.button_label.trim().is_empty() && !self.button_url.trim().is_empty();
        let footer = "Você recebeu este email porque tem uma conta no Line (useline.tech).";
        let mut text = body.trim().to_string();
        if has_button {
            text.push_str(&format!("\n\n{}: {}", self.button_label.trim(), self.button_url.trim()));
        }
        text.push_str(&format!("\n\n--\n{footer}\n"));

        let paragraphs: String = body
            .trim()
            .split("\n\n")
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .map(|p| {
                let lines: Vec<String> = p.lines().map(linkify).collect();
                format!(r#"<p style="margin:0 0 14px;line-height:1.55">{}</p>"#, lines.join("<br>"))
            })
            .collect();
        let button = if has_button {
            format!(
                r#"<p style="text-align:center;margin:26px 0"><a href="{url}" style="background:#5e3ed2;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:600;display:inline-block">{label}</a></p>"#,
                url = html_escape(self.button_url.trim()),
                label = html_escape(self.button_label.trim()),
            )
        } else {
            String::new()
        };
        let html = format!(
            r#"<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#0f0f12;color:#e6e6ea;padding:32px">
<div style="max-width:520px;margin:0 auto;background:#18181c;border:1px solid #2a2a31;border-radius:16px;padding:28px">
<h2 style="margin:0 0 16px;color:#fff;font-size:20px">{title}</h2>
{paragraphs}{button}
<p style="color:#9a9aa5;font-size:12px;margin:22px 0 0;border-top:1px solid #2a2a31;padding-top:14px">{footer}</p>
</div></div>"#,
            title = html_escape(&self.subject.replace("{nome}", self.name)),
        );
        (text, html)
    }
}

/// Escapa a linha e transforma endereços http(s) em links.
fn linkify(line: &str) -> String {
    let mut out = String::new();
    for (i, word) in line.split(' ').enumerate() {
        if i > 0 {
            out.push(' ');
        }
        if word.starts_with("https://") || word.starts_with("http://") {
            // Pontuação no fim ("…setup.exe.") fica fora do link.
            let url = word.trim_end_matches(['.', ',', ';', ':', ')', '!', '?']);
            let rest = &word[url.len()..];
            let url_esc = html_escape(url);
            out.push_str(&format!(
                r#"<a href="{url_esc}" style="color:#a48cff;word-break:break-all">{url_esc}</a>{}"#,
                html_escape(rest)
            ));
        } else {
            out.push_str(&html_escape(word));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn campaign_render() {
        let m = CampaignMail {
            subject: "Oi {nome}",
            body: "Olá, {nome}!\n\nBaixe em https://useline.tech/x.exe.\nObrigado <3",
            button_label: "Abrir",
            button_url: "https://useline.tech",
            name: "Ana & Bia",
        };
        let (text, html) = m.render();
        assert!(text.starts_with("Olá, Ana & Bia!"));
        assert!(text.contains("Abrir: https://useline.tech"));
        assert!(html.contains("Olá, Ana &amp; Bia!"));
        assert!(html.contains(r#"<a href="https://useline.tech/x.exe""#));
        assert!(html.contains("</a>.<br>Obrigado &lt;3"));
        assert!(html.contains("Oi Ana &amp; Bia"));
    }
}

#!/usr/bin/env bash
# Instala (ou atualiza) o servidor do Line numa VPS Ubuntu/Debian, com:
#   - line-server (API + Socket.IO + app web) como serviço systemd
#   - Caddy na frente, com HTTPS automático (Let's Encrypt)
#   - coturn (TURN) para chamadas atravessarem redes chatas (4G, CGNAT)
#
# Uso:   sudo bash install.sh line-xande.duckdns.org [branch]
# Rodar de novo atualiza para a versão mais nova da branch (dados ficam em /var/lib/line).
set -euo pipefail

DOMAIN="${1:?Informe o domínio, ex.: sudo bash install.sh line-xande.duckdns.org}"
REF="${2:-main}"
REPO="https://github.com/AlehSouza/Line.git"
SRC=/opt/line/src
TURN_MIN=49160
TURN_MAX=49200

[ "$(id -u)" = 0 ] || { echo "Rode com sudo."; exit 1; }
export DEBIAN_FRONTEND=noninteractive

echo "==> Pacotes do sistema"
apt-get update -q
apt-get install -y -q git curl ca-certificates gnupg build-essential pkg-config coturn \
  debian-keyring debian-archive-keyring apt-transport-https iptables-persistent openssl sqlite3 rclone

if ! command -v caddy >/dev/null; then
  echo "==> Caddy"
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -y -q caddy
fi

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "==> Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi

if [ ! -x /root/.cargo/bin/cargo ]; then
  echo "==> Rust"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
fi
export PATH="/root/.cargo/bin:$PATH"

echo "==> Código ($REF)"
if [ "${SKIP_GIT:-}" = "1" ]; then
  echo "    SKIP_GIT=1: usando o código já enviado para $SRC"
elif [ -d "$SRC/.git" ]; then
  git -C "$SRC" fetch -q origin "$REF" && git -C "$SRC" checkout -q -B "$REF" FETCH_HEAD
else
  mkdir -p /opt/line && git clone -q --branch "$REF" "$REPO" "$SRC"
fi

echo "==> Compilando (pode levar uns minutos na primeira vez)"
cd "$SRC"
npm ci --no-audit --no-fund
npm run build:web -w @line/desktop
cargo build --release -p line-server

echo "==> Instalando"
id line >/dev/null 2>&1 || useradd --system --home /var/lib/line --shell /usr/sbin/nologin line
mkdir -p /var/lib/line /etc/line
chown line:line /var/lib/line
install -m 755 target/release/line-server /opt/line/line-server
rm -rf /opt/line/web && cp -r apps/desktop/out /opt/line/web
# Comando para atualizar pela VPS: baixa a última versão do GitHub e roda este script.
echo "$DOMAIN" > /etc/line/domain
install -m 755 deploy/vps/update.sh /usr/local/bin/install.lastversion.update

PUBLIC_IP="$(curl -fsS https://api.ipify.org || true)"
PRIVATE_IP="$(hostname -I | awk '{print $1}')"
if [ ! -f /etc/line/turn-secret ]; then openssl rand -hex 32 > /etc/line/turn-secret; fi
TURN_SECRET="$(cat /etc/line/turn-secret)"
chmod 600 /etc/line/turn-secret

# Servidor de mídia (LiveKit): transmissões com 3+ pessoas passam por ele em vez da malha P2P.
if [ ! -f /etc/line/livekit-secret ]; then openssl rand -hex 32 > /etc/line/livekit-secret; fi
LIVEKIT_SECRET="$(cat /etc/line/livekit-secret)"
chmod 600 /etc/line/livekit-secret

cat > /etc/line/line.env <<ENV
PORT=4000
HOST=127.0.0.1
DATA_DIR=/var/lib/line
WEB_DIR=/opt/line/web
TURN_URLS=turn:$DOMAIN:3478,turn:$DOMAIN:3478?transport=tcp,turns:$DOMAIN:5349?transport=tcp
TURN_SECRET=$TURN_SECRET
LIVEKIT_URL=wss://$DOMAIN/sfu
LIVEKIT_API_KEY=line
LIVEKIT_API_SECRET=$LIVEKIT_SECRET
RUST_LOG=info
ENV
chmod 640 /etc/line/line.env && chgrp line /etc/line/line.env

cat > /etc/systemd/system/line.service <<'UNIT'
[Unit]
Description=Servidor Line
After=network-online.target
Wants=network-online.target

[Service]
User=line
Group=line
EnvironmentFile=/etc/line/line.env
# Opcional, não é sobrescrito pelo script: TURNSTILE_SITE_KEY e TURNSTILE_SECRET (captcha do cadastro).
EnvironmentFile=-/etc/line/captcha.env
EnvironmentFile=-/etc/line/giphy.env
# SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM: email do "Esqueci minha senha" e da central de email do painel.
# EMAIL_PER_MINUTE (padrão 20) e EMAIL_PER_DAY (padrão 0 = sem limite): ritmo das campanhas da central de email.
EnvironmentFile=-/etc/line/smtp.env
# GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET: "Entrar com Google".
EnvironmentFile=-/etc/line/google.env
# IGDB_CLIENT_ID e IGDB_CLIENT_SECRET (app da Twitch): capas dos jogos na Atividade.
EnvironmentFile=-/etc/line/igdb.env
# ADMIN_USERS: ids das contas com acesso ao painel backoffice.useline.tech (separados por vírgula).
EnvironmentFile=-/etc/line/admin.env
ExecStart=/opt/line/line-server
Restart=always
RestartSec=2
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/line
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

echo "==> HTTPS (Caddy)"
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	encode zstd gzip
	# Segurança: só HTTPS (HSTS), sem adivinhar tipo de arquivo, sem vazar o caminho no Referer.
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		-Server
	}
	# Site e app web não podem ser abertos dentro de outro site (clickjacking). O captcha
	# (/api/auth/captcha) fica de fora porque o app desktop o abre num iframe.
	@noframe not path /api/*
	header @noframe X-Frame-Options SAMEORIGIN
	# App web: só roda scripts do próprio Line, do YouTube (bot de música) e do captcha.
	# Iframes: YouTube, players oficiais de Instagram/TikTok/X/Facebook/Reddit nos links do chat e o captcha.
	@app path /app /app/*
	header @app Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.youtube.com https://s.ytimg.com https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https: wss:; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://www.instagram.com https://www.tiktok.com https://platform.twitter.com https://www.facebook.com https://embed.reddit.com https://challenges.cloudflare.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
	# Envio de anexos fica de fora: o servidor confere o tamanho (100 MB, administradores sem limite).
	@bodylimit not path /api/attachments
	request_body @bodylimit {
		max_size 110MB
	}
	# Atualizações do app desktop (o CI envia instalador + latest.json para cá).
	handle_path /updates/* {
		header /latest.json Cache-Control "no-cache"
		root * /opt/line/updates
		file_server
	}
	# Site de apresentação na raiz (o CI envia apps/site para /opt/line/site).
	@site path / /index.html /downloads /downloads/ /status /status/ /robots.txt /sitemap.xml /site/*
	handle @site {
		rewrite /downloads* /index.html
		# Status dos servidores (apps/site/site/status.html).
		rewrite /status* /site/status.html
		root * /opt/line/site
		file_server
	}
	# Painel administrador mudou para backoffice.$DOMAIN; a API admin só responde por lá.
	redir /admin* https://backoffice.$DOMAIN/
	@adminapi path /api/admin/*
	handle @adminapi {
		respond 404
	}
	# App web completo em /app/ (o servidor entrega a interface em /).
	redir /app /app/
	handle_path /app/* {
		reverse_proxy 127.0.0.1:4000
	}
	# Servidor de mídia (LiveKit): só a sinalização passa aqui; a mídia vai direto nas portas 7881/7882.
	handle_path /sfu/* {
		reverse_proxy 127.0.0.1:7880
	}
	handle {
		reverse_proxy 127.0.0.1:4000
	}
}

# Backoffice (projeto apps/admin; o CI envia para /opt/line/admin). As páginas só saem para admins
# (conferido no servidor) e a API admin responde apenas para eles. Precisa do DNS: A admin -> IP da VPS.
backoffice.$DOMAIN {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
		Referrer-Policy no-referrer
		X-Frame-Options DENY
		X-Robots-Tag "noindex, nofollow"
		Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://$DOMAIN; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
		-Server
	}
	# Só a API admin e o que a tela de login usa chegam ao servidor do Line.
	@api path /api/admin/* /api/auth/config /api/health
	handle @api {
		reverse_proxy 127.0.0.1:4000
	}
	@otherapi {
		path /api/*
		not path /api/admin/* /api/auth/config /api/health
	}
	handle @otherapi {
		respond 404
	}
	# Tela de login: a única página entregue sem sessão.
	@public path /login.html /login.js /admin.css
	handle @public {
		header Cache-Control "no-cache"
		root * /opt/line/admin
		file_server
	}
	# Todo o resto só sai depois do servidor conferir o cookie: admin passa, quem entrou e não é
	# admin vai para o app, quem não entrou vai para /login.html.
	handle {
		forward_auth 127.0.0.1:4000 {
			uri /api/admin/gate
		}
		header Cache-Control "no-cache"
		root * /opt/line/admin
		file_server
	}
}
CADDY

echo "==> Pasta de atualizações do app"
# Usuário sem privilégios que o CI usa para enviar os arquivos (chave pública em /etc/line/deploy.pub).
id line-deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash line-deploy
install -d -o line-deploy -g line-deploy -m 755 /opt/line/updates /opt/line/site /opt/line/admin
# O CI também publica o app web (mesmo build do desktop) a cada merge.
chown -R line-deploy:line-deploy /opt/line/web
# Primeira instalação: coloca o site da branch já baixada (depois o CI mantém atualizado).
if [ ! -f /opt/line/site/index.html ] && [ -f "$SRC/apps/site/index.html" ]; then
  cp -r "$SRC/apps/site/." /opt/line/site/ && chown -R line-deploy:line-deploy /opt/line/site
fi
# Painel admin: sempre a versão do código instalado (o CI também atualiza a cada merge).
if [ -f "$SRC/apps/admin/index.html" ]; then
  cp -r "$SRC/apps/admin/." /opt/line/admin/ && chown -R line-deploy:line-deploy /opt/line/admin
fi
if [ -f /etc/line/deploy.pub ]; then
  install -d -o line-deploy -g line-deploy -m 700 /home/line-deploy/.ssh
  install -o line-deploy -g line-deploy -m 600 /etc/line/deploy.pub /home/line-deploy/.ssh/authorized_keys
fi

echo "==> TURN (coturn)"
cat > /etc/turnserver.conf <<TURN
listening-port=3478
fingerprint
use-auth-secret
static-auth-secret=$TURN_SECRET
realm=$DOMAIN
min-port=$TURN_MIN
max-port=$TURN_MAX
external-ip=${PUBLIC_IP:-$PRIVATE_IP}/$PRIVATE_IP
no-cli
no-dtls
no-multicast-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
total-quota=200
TURN
sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn 2>/dev/null || true

# TURN com TLS na 5349 (turns:): atravessa redes de empresa/faculdade que bloqueiam a 3478.
# Usa o mesmo certificado que o Caddy tira para o domínio. O comando abaixo copia o certificado para
# o coturn, liga o TLS no turnserver.conf quando o certificado existe e reinicia o coturn quando ele
# muda (o Caddy renova sozinho; o timer roda todo dia).
cat > /usr/local/bin/line-turn-cert <<'CERT'
#!/bin/sh
set -eu
DOMAIN=$(cat /etc/line/domain)
CRT=$(find /var/lib/caddy -type f -name "$DOMAIN.crt" -path '*certificates*' 2>/dev/null | head -1)
[ -n "$CRT" ] || exit 0
KEY="${CRT%.crt}.key"
[ -f "$KEY" ] || exit 0
DST=/etc/line/turn-tls
GROUP=$(getent group turnserver >/dev/null && echo turnserver || echo root)
install -d -m 750 -o root -g "$GROUP" "$DST"
CHANGED=0
if ! cmp -s "$CRT" "$DST/cert.pem" || ! cmp -s "$KEY" "$DST/key.pem"; then
  install -m 640 -o root -g "$GROUP" "$CRT" "$DST/cert.pem"
  install -m 640 -o root -g "$GROUP" "$KEY" "$DST/key.pem"
  CHANGED=1
fi
# Uma vez só (duas execuções juntas já duplicaram as linhas): limpa e escreve de novo se não estiver certo.
if [ "$(grep -c '^tls-listening-port=' /etc/turnserver.conf)" != 1 ]; then
  sed -i '/^no-tls$/d; /^tls-listening-port=/d; /^cert=/d; /^pkey=/d' /etc/turnserver.conf
  printf 'tls-listening-port=5349\ncert=%s/cert.pem\npkey=%s/key.pem\n' "$DST" "$DST" >> /etc/turnserver.conf
  CHANGED=1
fi
[ "$CHANGED" = 1 ] && systemctl restart coturn 2>/dev/null || true
CERT
chmod 755 /usr/local/bin/line-turn-cert
cat > /etc/systemd/system/line-turn-cert.service <<'UNIT'
[Unit]
Description=Copia o certificado do Caddy para o TURN com TLS
[Service]
Type=oneshot
ExecStart=/usr/local/bin/line-turn-cert
UNIT
cat > /etc/systemd/system/line-turn-cert.timer <<'UNIT'
[Unit]
Description=Certificado do TURN com TLS, todo dia
[Timer]
OnBootSec=2min
OnUnitActiveSec=1d
Persistent=true
[Install]
WantedBy=timers.target
UNIT

echo "==> Firewall da máquina (as imagens da Oracle bloqueiam tudo por padrão)"
open_port() { iptables -C INPUT -p "$1" --dport "$2" -j ACCEPT 2>/dev/null || iptables -I INPUT -p "$1" --dport "$2" -j ACCEPT; }
open_port tcp 80
open_port tcp 443
open_port udp 443
open_port tcp 3478
open_port udp 3478
open_port tcp 5349
open_port udp "$TURN_MIN:$TURN_MAX"
open_port tcp 7881
open_port udp 7882
netfilter-persistent save >/dev/null

LIVEKIT_VERSION="${LIVEKIT_VERSION:-1.9.0}"
echo "==> Servidor de mídia (LiveKit $LIVEKIT_VERSION)"
if [ -n "$PUBLIC_IP" ]; then LK_IP="node_ip: $PUBLIC_IP"; else LK_IP="use_external_ip: true"; fi
if ! /opt/line/livekit-server --version 2>/dev/null | grep -q "$LIVEKIT_VERSION"; then
  TMP_LK="$(mktemp -d)"
  curl -fsSL "https://github.com/livekit/livekit/releases/download/v$LIVEKIT_VERSION/livekit_${LIVEKIT_VERSION}_linux_amd64.tar.gz" \
    | tar -xz -C "$TMP_LK"
  install -m 755 "$TMP_LK/livekit-server" /opt/line/livekit-server
  rm -rf "$TMP_LK"
fi
cat > /etc/line/livekit.yaml <<LK
# Gerado pelo install.sh. A sinalização só escuta na máquina (o Caddy entrega em /sfu);
# a mídia usa 7881/tcp e 7882/udp. O TURN fica com o coturn do Line.
port: 7880
rtc:
  tcp_port: 7881
  udp_port: 7882
  $LK_IP
keys:
  line: $LIVEKIT_SECRET
room:
  empty_timeout: 60
  departure_timeout: 20
  # Vídeo e som de quem transmite no mesmo grupo: quem assiste vê e ouve juntos (sincronia).
  sync_streams: true
logging:
  level: warn
LK
chmod 640 /etc/line/livekit.yaml && chgrp line /etc/line/livekit.yaml
cat > /etc/systemd/system/line-livekit.service <<'UNIT'
[Unit]
Description=Servidor de mídia do Line (LiveKit)
After=network-online.target
Wants=network-online.target

[Service]
User=line
Group=line
ExecStart=/opt/line/livekit-server --config /etc/line/livekit.yaml
Restart=always
RestartSec=2
# A VPS é pequena: o servidor do Line tem prioridade e o LiveKit não pode comer toda a memória.
Nice=5
MemoryMax=700M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

echo "==> Backup diário (banco e segredos em /var/backups/line por 14 dias; cópia criptografada fora da VPS se /etc/line/backup.env existir)"
cat > /usr/local/bin/line-backup <<'BACKUP'
#!/bin/bash
# Backup do Line: cópia consistente do banco (funciona com o servidor rodando) + segredos, conferida
# com integrity_check. Com /etc/line/backup.env, manda tudo (banco, segredos e anexos) criptografado
# para um armazenamento S3 fora da VPS (Cloudflare R2, Backblaze B2, ...). Exemplo do arquivo:
#   BACKUP_S3_PROVIDER=Cloudflare          # ou Backblaze, AWS, Other
#   BACKUP_S3_ENDPOINT=https://<conta>.r2.cloudflarestorage.com
#   BACKUP_S3_BUCKET=line-backup
#   BACKUP_S3_ACCESS_KEY=...
#   BACKUP_S3_SECRET_KEY=...
#   BACKUP_PASSPHRASE=<senha longa; sem ela não dá para abrir o backup, guarde fora da VPS>
#   BACKUP_KEEP_DAYS=30                    # opcional
# O resultado de cada rodada fica em /var/lib/line/backup-status.json (aparece no painel admin).
set -uo pipefail
DIR=/var/backups/line
DATA=/var/lib/line
STATUS="$DATA/backup-status.json"
STAMP=$(date +%Y%m%d-%H%M)
STARTED=$(date -u +%Y-%m-%dT%H:%M:%SZ)
OFFSITE=none
fail() {
  local msg=${1//\"/\'}
  printf '{"at":"%s","ok":false,"offsite":"%s","error":"%s"}\n' "$STARTED" "$OFFSITE" "$msg" > "$STATUS"
  chmod 644 "$STATUS"
  echo "line-backup: $1" >&2
  exit 1
}
install -d -m 700 "$DIR"
DB="$DIR/line-$STAMP.db"
sqlite3 "$DATA/line.db" ".backup '$DB'" || fail "não consegui copiar o banco"
CHECK=$(sqlite3 "$DB" "PRAGMA integrity_check;" 2>&1 | head -1)
[ "$CHECK" = "ok" ] || fail "cópia do banco com defeito: $CHECK"
gzip -f "$DB" || fail "não consegui compactar o banco"
tar -czf "$DIR/segredos-$STAMP.tar.gz" -C / var/lib/line/jwt-secret etc/line 2>/dev/null || true
chmod 600 "$DIR"/*
find "$DIR" -name 'line-*.db.gz' -mtime +14 -delete
find "$DIR" -name 'segredos-*.tar.gz' -mtime +14 -delete
SIZE=$(stat -c %s "$DB.gz")

if [ -f /etc/line/backup.env ]; then
  # shellcheck disable=SC1091
  . /etc/line/backup.env
  OFFSITE=failed
  [ -n "${BACKUP_S3_BUCKET:-}" ] && [ -n "${BACKUP_S3_ACCESS_KEY:-}" ] && [ -n "${BACKUP_S3_SECRET_KEY:-}" ] && [ -n "${BACKUP_PASSPHRASE:-}" ] \
    || fail "backup.env incompleto (bucket, chaves e BACKUP_PASSPHRASE são obrigatórios)"
  KEEP=${BACKUP_KEEP_DAYS:-30}
  export RCLONE_CONFIG_LINES3_TYPE=s3
  export RCLONE_CONFIG_LINES3_PROVIDER=${BACKUP_S3_PROVIDER:-Other}
  export RCLONE_CONFIG_LINES3_ENDPOINT=${BACKUP_S3_ENDPOINT:-}
  export RCLONE_CONFIG_LINES3_ACCESS_KEY_ID=$BACKUP_S3_ACCESS_KEY
  export RCLONE_CONFIG_LINES3_SECRET_ACCESS_KEY=$BACKUP_S3_SECRET_KEY
  export RCLONE_CONFIG_LINES3_NO_CHECK_BUCKET=true
  # Tudo criptografado (conteúdo e nomes) antes de sair da VPS.
  export RCLONE_CONFIG_LINECRYPT_TYPE=crypt
  export RCLONE_CONFIG_LINECRYPT_REMOTE="lines3:$BACKUP_S3_BUCKET/line"
  RCLONE_CONFIG_LINECRYPT_PASSWORD=$(rclone obscure "$BACKUP_PASSPHRASE")
  export RCLONE_CONFIG_LINECRYPT_PASSWORD
  RC="rclone --config /dev/null -q --retries 3"
  $RC copy "$DB.gz" linecrypt:banco/ || fail "não consegui enviar o banco para fora da VPS"
  $RC copy "$DIR/segredos-$STAMP.tar.gz" linecrypt:segredos/ || fail "não consegui enviar os segredos para fora da VPS"
  # Anexos: só o que mudou vai. O que foi apagado no Line vai para anexos-apagados e some na limpeza
  # (pela data do arquivo, então anexo antigo apagado some já na rodada seguinte).
  if [ -d "$DATA/uploads" ]; then
    $RC sync "$DATA/uploads" linecrypt:anexos --backup-dir "linecrypt:anexos-apagados/$STAMP" \
      || fail "não consegui enviar os anexos para fora da VPS"
  fi
  $RC delete --min-age "${KEEP}d" linecrypt:banco/ || true
  $RC delete --min-age "${KEEP}d" linecrypt:segredos/ || true
  $RC delete --min-age "${KEEP}d" linecrypt:anexos-apagados/ --rmdirs || true
  OFFSITE=ok
fi
printf '{"at":"%s","ok":true,"offsite":"%s","bytes":%s}\n' "$STARTED" "$OFFSITE" "$SIZE" > "$STATUS"
chmod 644 "$STATUS"
BACKUP
chmod 755 /usr/local/bin/line-backup
cat > /etc/systemd/system/line-backup.service <<'UNIT'
[Unit]
Description=Backup do banco do Line

[Service]
Type=oneshot
ExecStart=/usr/local/bin/line-backup
UNIT
cat > /etc/systemd/system/line-backup.timer <<'UNIT'
[Unit]
Description=Backup diário do banco do Line

[Timer]
OnCalendar=*-*-* 04:00:00
RandomizedDelaySec=15min
Persistent=true

[Install]
WantedBy=timers.target
UNIT

# Admin do painel (backoffice.$DOMAIN): na primeira vez, a conta mais antiga (a do dono do Line). Para trocar, edite
# /etc/line/admin.env (ADMIN_USERS=<id>[,<id>]) e rode systemctl restart line.
if [ ! -f /etc/line/admin.env ] && [ -f /var/lib/line/line.db ]; then
  FIRST="$(sqlite3 /var/lib/line/line.db "SELECT id || ' ' || username FROM users WHERE bot_server_id IS NULL ORDER BY created_at LIMIT 1" || true)"
  if [ -n "$FIRST" ]; then
    echo "ADMIN_USERS=${FIRST%% *}" > /etc/line/admin.env
    chmod 640 /etc/line/admin.env && chgrp line /etc/line/admin.env
    echo "    Painel admin liberado para @${FIRST#* } (${FIRST%% *})"
  fi
fi
[ -f /etc/line/admin.env ] && echo "    Admins do painel: $(cat /etc/line/admin.env)"
systemctl daemon-reload
systemctl enable --now line-backup.timer >/dev/null
systemctl enable --now line.service
systemctl enable line-livekit.service >/dev/null
systemctl restart line.service line-livekit.service coturn caddy
systemctl enable coturn caddy >/dev/null
systemctl daemon-reload
systemctl enable --now line-turn-cert.timer >/dev/null
# Pelo systemd (o timer pode estar rodando agora; o systemd não deixa as duas juntas).
systemctl start line-turn-cert.service || echo "Aviso: TURN com TLS ainda sem certificado (o timer tenta de novo amanhã)."

sleep 2
if curl -fsS http://127.0.0.1:4000/api/health >/dev/null; then
  echo
  echo "Pronto! Abra https://$DOMAIN no navegador ou coloque esse endereço no campo Servidor do app."
  echo "(O certificado HTTPS pode levar 1 minuto para sair na primeira vez.)"
  echo "Para atualizar depois, rode: install.lastversion.update"
else
  echo "O servidor não respondeu. Veja: journalctl -u line -n 50"
  exit 1
fi

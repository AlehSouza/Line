# Line numa VPS

Um comando instala o servidor do Line com HTTPS (Caddy) e TURN (coturn) numa VPS Ubuntu 22.04/24.04 ou Debian 12, x86 ou ARM (ex.: Oracle Cloud Always Free, Ampere A1).

## Antes

1. Aponte um domínio para o IP público da VPS (um grátis serve, ex.: `line-xande.duckdns.org`).
2. Libere no firewall do provedor (na Oracle: *Security List* da subnet), de qualquer origem (`0.0.0.0/0`):
   - TCP `80`, `443`: site e API com HTTPS
   - TCP e UDP `3478`: TURN
   - UDP `49160-49200`: tráfego de mídia do TURN

## Instalar / atualizar

```bash
curl -fsSLO https://raw.githubusercontent.com/AlehSouza/Line/main/deploy/vps/install.sh
sudo bash install.sh line-xande.duckdns.org
```

Depois de instalado, para atualizar basta entrar por SSH e rodar:

```bash
install.lastversion.update          # baixa a última versão do GitHub, faz backup do banco e reinstala
install.lastversion.update --force  # reinstala mesmo se já estiver na última versão
```

**Atualização automática pelo CI:** todo push na main que mexe no servidor (`apps/server`, `packages/shared`, `deploy/vps`, `Cargo.*`, `package*.json`) roda o `install.lastversion.update` sozinho, depois que os testes do servidor passam (job "Atualizar servidor na VPS"). Ele usa uma chave própria, guardada no secret `VPS_UPDATE_KEY`, que no `/root/.ssh/authorized_keys` da VPS fica presa a esse único comando (`restrict,command="/usr/local/bin/install.lastversion.update" ssh-ed25519 ...`). Sem o secret, o job só pula.

Ele só reinstala se tiver commit novo, uma atualização por vez, e o log fica em `/root/line-install.log`. Rodar o `install.sh` de novo também atualiza. Os dados (banco e anexos) ficam em `/var/lib/line`. Todo dia às 4h o timer `line-backup` grava uma cópia do banco (e dos segredos) em `/var/backups/line`, guardando 14 dias; para fazer na hora: `sudo line-backup`. Restaurar: pare o serviço (`systemctl stop line`), descompacte o arquivo para `/var/lib/line/line.db` (dono `line`) e suba de novo. Cada cópia é conferida (`PRAGMA integrity_check`) e o resultado aparece no painel admin (cartão Backup).

**Backup fora da VPS:** crie `/etc/line/backup.env` (dono root, `chmod 600`) com um armazenamento S3 (Cloudflare R2 ou Backblaze B2 têm 10 GB grátis) e o `line-backup` passa a mandar banco, segredos e anexos para lá, criptografados com `BACKUP_PASSPHRASE` (guarde essa senha fora da VPS: sem ela o backup não abre). As variáveis estão no começo de `/usr/local/bin/line-backup`. Teste com `sudo line-backup && cat /var/lib/line/backup-status.json`. Para restaurar de lá: `rclone` com o mesmo remoto `crypt` (mesmas variáveis) e `rclone copy linecrypt:banco/<arquivo> .`.

## Usar

- Site com downloads: `https://SEU-DOMINIO` (aba Downloads em `/downloads`, arquivos em `/updates/latest/`).
- Pelo navegador: `https://SEU-DOMINIO/app/` (funciona com chamadas em qualquer sistema, inclusive Linux).
- Pelo app: na tela de login, clique em "alterar" ao lado de Servidor e coloque `https://SEU-DOMINIO`.

## Comandos úteis

```bash
journalctl -u line -f          # logs do servidor
systemctl restart line         # reiniciar
journalctl -u coturn -n 50     # logs do TURN
```

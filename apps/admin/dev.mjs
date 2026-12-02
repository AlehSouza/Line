// Painel admin no PC, sem build: `node apps/admin/dev.mjs` e abra http://localhost:3100
// Serve esta pasta e repassa /api/* para o servidor de produção (https://useline.tech),
// do mesmo jeito que o Caddy faz no backoffice.useline.tech. Entre com a sua conta de admin.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 3100;
const API = process.env.LINE_API || 'https://useline.tech';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const PASS = ['authorization', 'content-type', 'cookie', 'user-agent', 'accept', 'x-filename', 'x-width', 'x-height'];

createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const headers = {};
      for (const k of PASS) if (req.headers[k]) headers[k] = req.headers[k];
      const r = await fetch(API + req.url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, redirect: 'manual' });
      const out = {};
      r.headers.forEach((v, k) => {
        if (!['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie'].includes(k)) out[k] = v;
      });
      res.writeHead(r.status, out);
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') path = '/index.html';
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT) || file.endsWith('.mjs')) throw Object.assign(new Error('fora'), { code: 'ENOENT' });
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(e.code === 'ENOENT' ? 'Não encontrado' : `Erro: ${e.message}`);
  }
}).listen(PORT, () => console.log(`Painel admin em http://localhost:${PORT} (API: ${API})`));

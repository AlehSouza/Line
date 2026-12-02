// Painel administrador do Line (backoffice.useline.tech). Sem build: JavaScript puro.
// O Caddy deste subdomínio repassa só /api/admin/* para o servidor do Line, que responde
// apenas para as contas admin.
'use strict';

const TOKEN_KEY = 'line.admin.token';
const $ = (sel) => document.querySelector(sel);
/** Rodando no PC (node apps/admin/dev.mjs): a API vai para o useline.tech pelo próprio dev.mjs. */
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
/** Arquivos (fotos, prints) ficam no domínio principal (/api/attachments/...). */
const FILES = LOCAL ? 'https://useline.tech' : location.hostname.startsWith('backoffice.') ? `${location.protocol}//${location.host.slice(11)}` : '';

// ---------- utilidades ----------

/** Cria um elemento. Filhos em texto viram nós de texto (nada de innerHTML com dados). */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const nf = new Intl.NumberFormat('pt-BR');
const num = (n) => nf.format(n || 0);
function bytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0).replace('.', ',')} ${u[i]}`;
}
function date(iso, withTime = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (d.getFullYear() >= 9999) return 'para sempre';
  return d.toLocaleString('pt-BR', withTime ? { dateStyle: 'short', timeStyle: 'short' } : { dateStyle: 'short' });
}
function ago(iso) {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 30) return `há ${Math.floor(s / 86400)} d`;
  return date(iso, false);
}
const banned = (until) => !!until && new Date(until).getTime() > Date.now();
/** "Pendente de exclusão · faltam X dias" (pedido de excluir conta, apagada de vez em deleteAt). */
function deletingPill(deleteAt) {
  if (!deleteAt) return null;
  const days = Math.max(0, Math.ceil((new Date(deleteAt).getTime() - Date.now()) / 86400000));
  const left = days === 0 ? 'apaga hoje' : days === 1 ? 'falta 1 dia' : `faltam ${days} dias`;
  return h('span', { class: 'pill red', title: `Apagada de vez em ${date(deleteAt)}. Se a pessoa entrar de novo antes disso, o pedido é cancelado.` }, `Pendente de exclusão · ${left}`);
}
function initials(name) {
  return (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();
}
/** Ícone padrão (gatinho do Line acinzentado), igual ao do app para quem não tem foto. */
const CAT_PATHS = ["M18.61,35.87c1.78,4.8-8.96,8.49-10.5,3.6C6.33,34.66,17.07,30.98,18.61,35.87Z", "M54.79,37.43c1.78,4.8-8.96,8.48-10.5,3.6C42.51,36.22,53.25,32.54,54.79,37.43Z", "M17.16.26s.52-.45.84-.15c.43.4.71,1.55.71,1.55.69,2.2,1.51,5.8,1.11,10.19-.52,5.66-3.13,10.37-4.58,12.86-.68,1.17-12.82,11.61-13.36,11.22-.82-.57-.21-9.68,2.12-14.89C7.51,13.2,13.51,3.22,17.16.26Z", "M66.26,46.35c-.54-1.39-.99-2.4-1.29-3.05-1.69,10.89-13.92,13.6-23.81,10.98-8.66-4.13,2.97-17.48,3.32-17.94,3.88-4.08,8.74-4.55,9.79-4.61-6.22-4.64-9.25-12.09-10.14-17.45l-4.23,8.59h-13.17l-4.24-8.59c-.88,4.95-3.55,12.35-9.4,16.76,6.95,1.03,15.34,8.12,15.07,19.71,0,0,.11,1.12-2.89,2.74-9.43,2.58-21.47.06-23.66-10.1-8.5,15.21,18.82,28.97,31.7,28.99C45.31,72.45,69.98,60.24,66.26,46.35ZM37.68,55.55c-.61,2.02-3.44,3.56-4.45,3.51-.93-.04-3.81-1.38-4.37-3.54-.16-1.47,2.18-1.66,4.19-1.66S37.92,54.05,37.68,55.55Z", "M49.58.26s-.52-.45-.84-.15c-.43.4-.72,1.55-.72,1.55-.68,2.2-1.5,5.8-1.1,10.19.51,5.66,3.13,10.37,4.57,12.86.68,1.17,12.83,11.61,13.37,11.22.81-.57.21-9.68-2.12-14.89C59.23,13.2,53.22,3.22,49.58.26Z"];
function catMark(ns, x, y, size, fill) {
  const s = size / 72.38;
  const g = document.createElementNS(ns, 'g');
  g.setAttribute('transform', `translate(${x + (size - 66.64 * s) / 2} ${y}) scale(${s})`);
  g.setAttribute('fill', fill);
  for (const d of CAT_PATHS) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    g.append(path);
  }
  return g;
}
function defaultIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  const rect = document.createElementNS(ns, 'rect');
  rect.setAttribute('width', '32');
  rect.setAttribute('height', '32');
  rect.setAttribute('fill', '#4a4a54');
  svg.append(rect, catMark(ns, 7, 7.2, 18, '#d6d6de'));
  return svg;
}

/** Foto (do domínio principal) ou o ícone padrão do Line. */
function avatar(name, url, square = false) {
  const el = h('span', { class: square ? 'av sq' : 'av', title: name || '' });
  if (url) {
    const img = h('img', { src: `${FILES}${url}`, alt: '', loading: 'lazy' });
    img.addEventListener('error', () => img.replaceWith(defaultIcon()));
    el.append(img);
  } else el.append(defaultIcon());
  return el;
}
function who(u, sub) {
  return h('div', { class: 'who' }, avatar(u.displayName || u.username, u.avatarUrl), h('div', {}, h('b', {}, u.displayName || u.username || '—'), h('span', {}, sub ?? `@${u.username || '?'}`)));
}

let toastTimer;
function toast(text, err = false) {
  const t = $('#toast');
  t.textContent = text;
  t.className = err ? 'toast err' : 'toast';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3500);
}

/** Confirmação no estilo do Line (sem confirm() do navegador). Devolve os valores dos campos ou null. */
function ask({ title, message, confirm = 'Confirmar', danger = false, fields = [], wide = false, preview = null }) {
  return new Promise((resolve) => {
    const box = $('#dialog');
    const inputs = fields.map((f) => {
      if (f.options) return h('select', { name: f.name }, f.options.map((o) => h('option', { value: o.value, selected: o.value === f.value }, o.label)));
      if (f.checkbox) return h('input', { type: 'checkbox', name: f.name, checked: !!f.value });
      if (f.multiline) {
        const t = h('textarea', { name: f.name, rows: 3, placeholder: f.placeholder || '', maxlength: f.max || 1000 });
        t.value = f.value || '';
        return t;
      }
      return h('input', { name: f.name, placeholder: f.placeholder || '', value: f.value || '', maxlength: f.max || null });
    });
    const done = (ok) => {
      box.hidden = true;
      box.replaceChildren();
      document.removeEventListener('keydown', onKey);
      resolve(ok ? Object.fromEntries(inputs.map((i) => [i.name, i.type === 'checkbox' ? i.checked : i.value])) : null);
    };
    const onKey = (e) => e.key === 'Escape' && done(false);
    document.addEventListener('keydown', onKey);
    const card = h(
      'div',
      { class: wide ? 'dialog-card wide' : 'dialog-card' },
      h('h3', {}, title),
      message && h('p', { class: 'muted', style: 'margin:0' }, message),
      preview,
      fields.map((f, i) => (f.checkbox ? h('label', { class: 'check' }, inputs[i], h('span', {}, f.label, f.hint ? h('small', {}, f.hint) : null)) : h('label', {}, f.label, inputs[i], f.hint ? h('small', { class: 'hint' }, f.hint) : null))),
      h(
        'div',
        { class: 'buttons' },
        h('button', { class: 'btn ghost', onclick: () => done(false) }, 'Cancelar'),
        h('button', { class: danger ? 'btn danger solid' : 'btn primary', onclick: () => done(true) }, confirm),
      ),
    );
    box.replaceChildren(card);
    box.onmousedown = (e) => e.target === box && done(false);
    box.hidden = false;
    (inputs[0] || card.querySelector('.btn.primary, .btn.solid'))?.focus();
  });
}

// ---------- API ----------

let token = null;
try {
  token = localStorage.getItem(TOKEN_KEY);
} catch {
  /* sem localStorage */
}

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* resposta sem JSON */
  }
  if (res.status === 401) {
    toLogin('Sua sessão expirou. Entre de novo.');
    throw new Error('Sessão expirada');
  }
  if (res.status === 403 && path === '/admin/me') {
    location.replace('https://useline.tech/app/');
    throw new Error('Acesso restrito');
  }
  if (!res.ok) throw new Error(data?.message || `Erro ${res.status}`);
  return data;
}

/** Roda uma ação; erro vira aviso no topo. */
async function act(fn, done) {
  try {
    await fn();
    if (done) toast(done);
    return true;
  } catch (e) {
    toast(e.message, true);
    return false;
  }
}

// ---------- sessão ----------
// A tela de login é login.html: o servidor só entrega esta página para quem é admin
// (cookie conferido pelo Caddy em /api/admin/gate).

function toLogin(message = '') {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ok */
  }
  location.replace(`/login.html${message ? `?msg=${encodeURIComponent(message)}` : ''}`);
}

$('#logout').addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
  toLogin();
});

let isOwner = false;

async function boot() {
  if (!token) return toLogin();
  try {
    const me = await api('GET', '/admin/me');
    $('#me').textContent = `@${me.username}`;
    isOwner = !!me.owner;
  } catch (e) {
    return toLogin(e.message === 'Sessão expirada' ? '' : e.message);
  }
  $('#shell').hidden = false;
  route();
  // Contadores do menu (denúncias e relatos abertos) ficam sempre em dia.
  refreshBadges();
  setInterval(refreshBadges, 60000);
}

async function refreshBadges() {
  try {
    const s = await api('GET', '/admin/stats');
    setBadges(s.reports.open, s.reports.feedbackOpen);
  } catch {
    /* tenta de novo depois */
  }
}

// ---------- navegação (sem recarregar a página) ----------
// Endereços: #overview, #metric/messages, #users, #users/<id>, #servers, #servers/<id>, #reports...

let navSeq = 0;
let pageTimer = null;
/** A página que pediu os dados ainda é a que está na tela? (evita resposta atrasada por cima de outra página) */
const alive = (seq) => seq === navSeq;
const go = (path) => {
  if (location.hash.slice(1) === path) route();
  else location.hash = path;
};
const openUser = (id) => id && go(`users/${id}`);
const openServer = (id) => id && go(`servers/${id}`);

function parseHash() {
  const [path, query = ''] = location.hash.slice(1).split('?');
  return { parts: (path || 'overview').split('/'), params: new URLSearchParams(query) };
}

function route() {
  navSeq++;
  clearInterval(pageTimer);
  pageTimer = null;
  hideTip();
  closePalette();
  const { parts, params } = parseHash();
  const [page, id] = parts;
  const section = page === 'metric' ? 'overview' : page;
  for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('active', a.dataset.page === section);
  $('#main').scrollTop = 0;
  if (page === 'users' && id) return userPage(decodeURIComponent(id));
  if (page === 'servers' && id) return serverPage(decodeURIComponent(id));
  if (page === 'metric' && id) return metricPage(id, Number(params.get('days')) || 30);
  if (page === 'users') return users(params.get('tab') || 'all');
  const pages = { overview, servers, reports: () => reportsPage('reports'), feedback: () => reportsPage('feedback'), blocklist: blocklistPage, official: officialPage, email: emailPage, admins, log };
  (pages[page] || overview)();
}
window.addEventListener('hashchange', route);
for (const a of document.querySelectorAll('#nav a')) a.addEventListener('click', () => go(a.dataset.page));

/** Troca o conteúdo com uma transição curta. `quiet` = atualização automática (sem animação, mantém a rolagem). */
function render(...nodes) {
  const main = $('#main');
  main.classList.remove('page-in');
  main.replaceChildren(...nodes.flat(Infinity).filter((n) => n !== null && n !== undefined && n !== false));
  void main.offsetWidth;
  main.classList.add('page-in');
}
function renderQuiet(...nodes) {
  const main = $('#main');
  const top = main.scrollTop;
  main.replaceChildren(...nodes.flat(Infinity).filter((n) => n !== null && n !== undefined && n !== false));
  main.scrollTop = top;
}

/** Esqueleto piscando enquanto os dados chegam. */
function loading(kind = 'page') {
  const sk = (cls) => h('div', { class: `sk ${cls}` });
  if (kind === 'profile') return render(sk('sk-line short'), sk('sk-hero'), h('div', { class: 'tiles' }, Array.from({ length: 6 }, () => sk('sk-tile'))), sk('sk-card'));
  render(sk('sk-line'), h('div', { class: 'tiles' }, Array.from({ length: 8 }, () => sk('sk-tile'))), h('div', { class: 'grid2' }, sk('sk-card'), sk('sk-card')));
}

function back(to, label) {
  return h('button', { class: 'back', onclick: () => (lastPath ? history.back() : go(to)) }, '← ', label);
}
// Para o "voltar": se a pessoa chegou aqui navegando no painel, volta para onde estava.
let lastPath = '';
window.addEventListener('hashchange', (e) => {
  lastPath = new URL(e.oldURL).hash;
});

// ---------- dica flutuante dos gráficos ----------

const tip = h('div', { class: 'tip', hidden: true });
document.body.append(tip);
function showTip(e, text) {
  tip.textContent = text;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14;
  let y = e.clientY - r.height - 10;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y < 8) y = e.clientY + 16;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${y}px`;
}
function hideTip() {
  tip.hidden = true;
}

// ---------- gráficos (SVG feito à mão, sem biblioteca) ----------

const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}
const WEEK = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
function dayShort(iso) {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}
function dayLong(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${WEEK[new Date(y, m - 1, d).getDay()]}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

/** Barras por dia com dica ao passar o mouse e animação de entrada. */
function barChart(series, { unit = '', height = 130, fmt = num, animate = true } = {}) {
  if (!series?.length) return h('p', { class: 'muted' }, 'Sem dados.');
  const W = 600;
  const H = 100;
  const max = Math.max(1, ...series.map((d) => d.count));
  const bw = W / series.length;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: animate ? 'chart grow' : 'chart', style: `height:${height}px` });
  for (const f of [0.25, 0.5, 0.75]) svg.append(s('line', { x1: 0, x2: W, y1: H - H * f, y2: H - H * f, class: 'gridline' }));
  series.forEach((d, i) => {
    const bh = d.count ? Math.max(1.5, ((H - 4) * d.count) / max) : 0;
    const bar = s('rect', { x: i * bw + bw * 0.14, y: H - bh, width: Math.max(1, bw * 0.72), height: bh, class: 'bar', style: `animation-delay:${Math.min(i * 10, 400)}ms` });
    const hit = s('rect', { x: i * bw, y: 0, width: bw, height: H, class: 'hit' });
    hit.addEventListener('mousemove', (e) => {
      bar.classList.add('on');
      showTip(e, `${dayLong(d.date)}\n${fmt(d.count)}${unit ? ` ${unit}` : ''}`);
    });
    hit.addEventListener('mouseleave', () => {
      bar.classList.remove('on');
      hideTip();
    });
    svg.append(bar, hit);
  });
  const marks = [...new Set([0, Math.floor((series.length - 1) / 2), series.length - 1])];
  return h('div', { class: 'chart-box' }, svg, h('div', { class: 'axis' }, marks.map((i) => h('span', {}, dayShort(series[i].date)))));
}

/** Linha pequena dentro dos cartões. */
function spark(values) {
  if (!values?.length) return null;
  const W = 100;
  const H = 28;
  const max = Math.max(1, ...values);
  const step = W / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(2)},${(H - 2 - ((H - 5) * v) / max).toFixed(2)}`);
  return s('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'spark' }, s('path', { d: `M0,${H} L${pts.join(' L')} L${W},${H} Z`, class: 'area' }), s('polyline', { points: pts.join(' '), class: 'line' }));
}

/** Mapa de calor: dia da semana x hora (horário de Brasília). */
function heatmap(grid, unit = 'mensagens') {
  if (!grid) return null;
  const max = Math.max(1, ...grid.flat());
  const box = h('div', { class: 'heat' });
  box.append(h('span'));
  for (let hr = 0; hr < 24; hr++) box.append(h('span', { class: 'heat-h' }, hr % 6 === 0 ? `${hr}h` : ''));
  for (const wd of [1, 2, 3, 4, 5, 6, 0]) {
    box.append(h('span', { class: 'heat-l' }, WD[wd]));
    for (let hr = 0; hr < 24; hr++) {
      const v = grid[wd]?.[hr] || 0;
      const c = h('span', { class: 'heat-c', style: `--a:${v ? (0.18 + (0.82 * v) / max).toFixed(2) : 0}` });
      c.addEventListener('mousemove', (e) => showTip(e, `${WEEK[wd]}, ${hr}h às ${hr + 1}h\n${num(v)} ${unit}`));
      c.addEventListener('mouseleave', hideTip);
      box.append(c);
    }
  }
  return box;
}

/** Barras horizontais de divisão (ex.: Google x senha). */
function bars(items, fmt = num) {
  if (!items?.length) return null;
  const max = Math.max(1, ...items.map((i) => i.value || 0));
  return h(
    'div',
    { class: 'bars' },
    items.map((i) =>
      h(
        'div',
        { class: 'bars-row' },
        h('div', { class: 'bars-top' }, h('span', {}, i.label), h('b', {}, fmt(i.value), i.bytes !== undefined ? h('span', { class: 'muted small' }, ` · ${bytes(i.bytes)}`) : null)),
        h('div', { class: 'bars-track' }, h('div', { class: 'bars-fill', style: `width:${((100 * (i.value || 0)) / max).toFixed(1)}%` })),
      ),
    ),
  );
}

/** Ranking clicável (pessoas, servidores ou canais) com barra de proporção. */
function ranked(list) {
  const fmt = list.unit === 'bytes' ? bytes : num;
  const items = list.items || [];
  if (!items.length) return h('p', { class: 'muted' }, 'Nada no período.');
  const max = Math.max(1, ...items.map((i) => i.n || 0));
  return h(
    'div',
    { class: 'rank' },
    items.map((it, idx) => {
      const left =
        list.kind === 'users'
          ? who(it)
          : list.kind === 'servers'
            ? h('div', { class: 'who' }, avatar(it.name, it.iconUrl, true), h('div', {}, h('b', {}, it.name), it.at ? h('span', {}, ago(it.at)) : null))
            : h('div', {}, h('b', {}, `# ${it.name}`), h('div', { class: 'muted small' }, it.serverName));
      const open = list.kind === 'users' ? () => openUser(it.id) : list.kind === 'servers' ? () => openServer(it.id) : () => openServer(it.serverId);
      return h(
        'button',
        { class: 'rank-row', onclick: open },
        h('span', { class: 'rank-n' }, String(idx + 1)),
        h('div', { class: 'rank-main' }, left, it.n !== undefined && h('div', { class: 'rank-bar' }, h('i', { style: `width:${((100 * (it.n || 0)) / max).toFixed(1)}%` }))),
        it.n !== undefined ? h('span', { class: 'rank-v' }, fmt(it.n), list.unit && list.unit !== 'bytes' ? h('small', {}, ` ${list.unit}`) : null) : h('span', { class: 'rank-v muted small' }, it.at ? ago(it.at) : ''),
      );
    }),
  );
}

/** Número que sobe até o valor (só na primeira vez que a página aparece). */
function countUp(el, to, fmt = num) {
  if (!to) return (el.textContent = fmt(to));
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / 650);
    el.textContent = fmt(Math.round(to * (1 - (1 - p) ** 3)));
    if (p < 1 && el.isConnected) requestAnimationFrame(step);
  };
  el.textContent = fmt(0);
  requestAnimationFrame(step);
}

/** Variação contra o período anterior. */
function trend(cur, prev) {
  if (!cur && !prev) return null;
  if (!prev) return h('span', { class: 'trend up', title: 'Nada no período anterior' }, 'novo');
  const p = Math.round((100 * (cur - prev)) / prev);
  return h('span', { class: p > 0 ? 'trend up' : p < 0 ? 'trend down' : 'trend', title: 'Comparado com o período anterior' }, p > 0 ? `▲ ${p}%` : p < 0 ? `▼ ${-p}%` : '= 0%');
}
const sum = (list) => (list || []).reduce((a, d) => a + (d.count || 0), 0);
/** Últimos 7 dias contra os 7 anteriores de uma série diária. */
const weekTrend = (series) => (series?.length >= 14 ? trend(sum(series.slice(-7)), sum(series.slice(-14, -7))) : null);

// ---------- visão geral ----------

/** Cartão da visão geral. Com `to`, vira link para os detalhes. */
function tile({ label, value, sub, to, series, trendEl, animate, fmt = num, tone }) {
  const v = h('div', { class: 'value' });
  if (typeof value === 'number') animate ? countUp(v, value, fmt) : (v.textContent = fmt(value));
  else v.textContent = value;
  return h(
    to ? 'a' : 'div',
    { class: `tile${to ? ' click' : ''}${tone ? ` ${tone}` : ''}`, href: to ? `#${to}` : null },
    h('div', { class: 'label' }, label, to ? h('span', { class: 'go' }, '→') : null),
    h('div', { class: 'tile-mid' }, v, trendEl),
    sub && h('div', { class: 'sub' }, sub),
    series && spark(series.slice(-14).map((d) => d.count)),
  );
}

/** Último backup: atrasado (mais de 36 h) ou com erro aparece em vermelho. */
function backupTile(b) {
  if (!b) return tile({ label: 'Backup', value: '—', sub: h('span', { class: 'error' }, 'nunca rodou'), tone: 'warn' });
  const at = new Date(b.at);
  const late = Date.now() - at.getTime() > 36 * 3600 * 1000;
  const when = at.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  if (!b.ok) return tile({ label: 'Backup', value: 'Falhou', sub: h('span', { class: 'error' }, `${when} · ${b.error || 'erro'}`), tone: 'warn' });
  const where = b.offsite === 'ok' ? 'na VPS e fora dela' : 'só na VPS';
  return tile({ label: 'Backup', value: late ? 'Atrasado' : 'OK', sub: h('span', late ? { class: 'error' } : {}, `${when} · ${bytes(b.bytes || 0)} · ${where}`), tone: late ? 'warn' : '' });
}

function chartCard(title, series, to, unit) {
  return h(
    'a',
    { class: 'card click', href: `#${to}` },
    h('h3', {}, title, h('span', {}, `${num(sum(series))} em 30 dias `, weekTrend(series))),
    barChart(series, { unit }),
  );
}

/** App, navegador ou celular: online agora e pessoas diferentes nos últimos 30 dias. */
function clientsCard(s) {
  const lab = (list, map) => (list || []).map((x) => ({ label: map ? map[x.label] || x.label : x.label, value: x.value }));
  const nowBy = s.onlineByClient || {};
  return h(
    'div',
    { class: 'grid2' },
    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Online agora', h('span', {}, liveDot())),
      h('div', { class: 'client-now' }, ['desktop', 'web', 'mobile'].map((c) => h('div', {}, h('span', { class: 'client-ico' }, CLIENT_ICON[c]), h('b', {}, num(nowBy[c] || 0)), h('span', { class: 'muted small' }, CLIENT[c])))),
      h('h3', { style: 'margin-top:16px' }, 'App, navegador ou celular', h('span', {}, 'pessoas em 30 dias')),
      bars(lab(s.clients.clients, CLIENT)) || h('p', { class: 'muted' }, 'Ainda sem dados: começa a contar quando o servidor novo subir.'),
    ),
    h('div', { class: 'card' }, h('h3', {}, 'Sistema', h('span', {}, '30 dias')), bars(lab(s.clients.os)) || h('p', { class: 'muted' }, 'Sem dados ainda.'), s.clients.browsers?.length ? [h('h3', { style: 'margin-top:16px' }, 'Navegador ou app'), bars(lab(s.clients.browsers))] : null),
    s.clients.versions?.length || s.clients.countries?.length
      ? h('div', { class: 'card' }, s.clients.versions?.length ? [h('h3', {}, 'Versões do app', h('span', {}, '30 dias')), bars(lab(s.clients.versions))] : null, s.clients.countries?.length ? [h('h3', { style: 'margin-top:16px' }, 'Países'), bars(lab(s.clients.countries))] : null)
      : null,
  );
}

function liveDot() {
  return h('span', { class: 'live' }, h('i'), 'ao vivo');
}

async function overview(quiet = false) {
  const seq = navSeq;
  if (!quiet) loading();
  let s;
  try {
    s = await api('GET', '/admin/stats');
  } catch (e) {
    if (alive(seq) && !quiet) render(h('p', { class: 'error' }, e.message));
    return;
  }
  if (!alive(seq)) return;
  setBadges(s.reports.open, s.reports.feedbackOpen);
  const anim = !quiet;
  const live = s.liveCalls.length
    ? s.liveCalls.map((c) =>
        h(
          'div',
          { class: 'live-call' },
          h('div', { class: 'live-top' }, h('b', {}, c.serverName ? `${c.serverName} · ${c.channelName || 'voz'}` : 'Chamada privada'), h('span', { class: 'pill green' }, `${c.users.length} na chamada`)),
          h('div', { class: 'faces' }, c.users.map((u) => h('button', { class: 'face', title: u.displayName, onclick: () => openUser(u.id) }, avatar(u.displayName, u.avatarUrl)))),
        ),
      )
    : [h('p', { class: 'muted' }, 'Ninguém em chamada agora.')];
  const view = [
    h(
      'div',
      { class: 'head' },
      h('div', {}, h('h1', {}, 'Visão geral'), h('span', { class: 'muted' }, liveDot(), ` Servidor v${s.version} · atualiza sozinho a cada 30 s · ${new Date().toLocaleTimeString('pt-BR')}`)),
      h('div', { class: 'head-actions' }, h('button', { class: 'btn', onclick: () => overview(true) }, 'Atualizar')),
    ),
    h(
      'div',
      { class: 'tiles' },
      tile({ label: 'Membros', value: s.users.total, animate: anim, to: 'metric/signups', series: s.series.signups, trendEl: weekTrend(s.series.signups), sub: h('span', {}, h('b', {}, `+${num(s.users.today)}`), ` hoje · +${num(s.users.week)} na semana`) }),
      tile({ label: 'Online agora', value: s.online, animate: anim, to: 'users?tab=online', sub: `${num(s.inCall)} em chamada` }),
      tile({ label: 'Ativos (7 dias)', value: s.users.activeWeek, animate: anim, to: 'metric/active', sub: s.users.total ? `${Math.round((100 * s.users.activeWeek) / s.users.total)}% dos membros` : 'mandaram mensagem' }),
      tile({ label: 'Servidores', value: s.servers.total, animate: anim, to: 'metric/servers', sub: `${num(s.servers.public)} públicos · +${num(s.servers.week)} na semana` }),
      tile({ label: 'Mensagens', value: s.messages.total, animate: anim, to: 'metric/messages', series: s.series.messages, trendEl: weekTrend(s.series.messages), sub: `${num(s.messages.today)} nas últimas 24 h` }),
      tile({ label: 'Chamadas', value: s.calls.total, animate: anim, to: 'metric/calls', series: s.series.calls, trendEl: weekTrend(s.series.calls), sub: `${num(s.calls.today)} nas últimas 24 h` }),
      tile({ label: 'Bot de música', value: s.music.total, animate: anim, to: 'metric/music', series: s.series.music, trendEl: weekTrend(s.series.music), sub: `${num(s.musicPlaying)} tocando agora · ${num(s.music.servers)} servidores` }),
      tile({ label: 'Anexos', value: s.attachments.total, animate: anim, to: 'metric/attachments', sub: bytes(s.attachments.bytes) }),
      tile({ label: 'Denúncias abertas', value: s.reports.open, animate: anim, to: 'reports', tone: s.reports.open ? 'alert' : '', series: s.series.reports, sub: `${num(s.reports.total)} no total` }),
      tile({ label: 'Bugs e melhorias', value: s.reports.feedbackOpen, animate: anim, to: 'feedback', sub: 'relatos abertos' }),
      tile({ label: 'Suspensos', value: s.users.banned, animate: anim, to: 'users?tab=banned', sub: `${num(s.users.google)} contas com Google` }),
      backupTile(s.backup),
    ),
    h('h2', {}, 'Últimos 30 dias'),
    h(
      'div',
      { class: 'grid2' },
      chartCard('Membros novos por dia', s.series.signups, 'metric/signups', 'membros novos'),
      chartCard('Mensagens por dia', s.series.messages, 'metric/messages', 'mensagens'),
      chartCard('Entradas em chamadas por dia', s.series.calls, 'metric/calls', 'entradas'),
      chartCard('Músicas pedidas por dia', s.series.music, 'metric/music', 'músicas'),
    ),
    s.clients ? h('h2', {}, 'Por onde entram') : null,
    s.clients ? clientsCard(s) : null,
    h('h2', {}, 'Agora'),
    h(
      'div',
      { class: 'grid2' },
      h('div', { class: 'card' }, h('h3', {}, 'Chamadas ao vivo', h('span', {}, liveDot())), ...live),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, 'Membros mais novos', h('a', { href: '#metric/signups', class: 'more-link' }, 'ver todos →')),
        ...s.recentUsers.map((u) => h('button', { class: 'row-btn', onclick: () => openUser(u.id) }, who(u), h('span', { class: 'muted small' }, ago(u.createdAt)))),
      ),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, 'Servidores mais ativos', h('span', {}, 'mensagens na semana')),
        ...(s.topServers.length
          ? s.topServers.map((sv) => h('button', { class: 'row-btn', onclick: () => openServer(sv.id) }, h('div', { class: 'who' }, avatar(sv.name, sv.iconUrl, true), h('div', {}, h('b', {}, sv.name), h('span', {}, `${num(sv.memberCount)} membros`))), h('span', { class: 'pill violet' }, num(sv.messagesWeek))))
          : [h('p', { class: 'muted' }, 'Nenhum servidor ainda.')]),
      ),
    ),
  ];
  quiet ? renderQuiet(view) : render(view);
  if (!pageTimer) pageTimer = setInterval(() => alive(seq) && overview(true), 30000);
}

/** Bolinha de contagem do menu: círculo perfeito que cresce com mais dígitos (nunca vira pílula). */
function setBadge(el, n) {
  el.textContent = n ? (n > 999 ? '999+' : String(n)) : '';
  const size = !n ? 0 : n < 10 ? 18 : n < 100 ? 22 : n < 1000 ? 28 : 34;
  el.style.width = el.style.height = el.style.minWidth = el.style.minHeight = `${size}px`;
}
function setBadges(reports, feedback) {
  setBadge($('#badge-reports'), reports);
  setBadge($('#badge-feedback'), feedback);
}

// ---------- detalhes de um cartão ----------

const METRICS = {
  signups: { title: 'Membros novos', unit: 'membros novos', heat: 'cadastros', stat: 'signups' },
  active: { title: 'Pessoas ativas', unit: 'pessoas ativas', heat: 'ações', hint: 'Ativo = mandou mensagem ou entrou numa chamada no dia.' },
  messages: { title: 'Mensagens', unit: 'mensagens', heat: 'mensagens', stat: 'messages', hint: 'Conversas privadas entram só na contagem: o conteúdo nunca aparece aqui.' },
  calls: { title: 'Chamadas', unit: 'entradas', heat: 'entradas', stat: 'calls', hint: 'Cada vez que alguém entra num canal de voz ou numa chamada privada.' },
  music: { title: 'Bot de música', unit: 'músicas', heat: 'músicas', stat: 'music' },
  servers: { title: 'Servidores', unit: 'servidores criados' },
  attachments: { title: 'Anexos', unit: 'anexos' },
  reports: { title: 'Denúncias e relatos', unit: 'denúncias', stat: 'reports' },
};

async function metricPage(metric, days) {
  const seq = navSeq;
  const meta = METRICS[metric] || { title: metric, unit: '' };
  loading();
  let d = null;
  let fallback = false;
  try {
    d = await api('GET', `/admin/metrics/${metric}?days=${days}`);
  } catch {
    // Servidor ainda sem os detalhes novos: mostra o que a visão geral já tem.
    try {
      const st = await api('GET', '/admin/stats');
      const series = st.series[meta.stat] || [];
      d = { series, total: sum(series), previous: null, breakdown: [], lists: [], days: 30 };
      fallback = true;
    } catch (e) {
      if (alive(seq)) render(back('overview', 'Visão geral'), h('p', { class: 'error' }, e.message));
      return;
    }
  }
  if (!alive(seq)) return;
  const ranges = [7, 30, 90, 365];
  const totalEl = h('div', { class: 'big' });
  countUp(totalEl, d.total || 0);
  const avg = d.series.length ? sum(d.series) / d.series.length : 0;
  const peak = d.series.reduce((a, x) => (x.count > (a?.count ?? -1) ? x : a), null);
  render(
    back('overview', 'Visão geral'),
    h(
      'div',
      { class: 'head' },
      h('div', {}, h('h1', {}, meta.title), meta.hint && h('span', { class: 'muted' }, meta.hint)),
      fallback ? null : h('div', { class: 'tabs' }, ranges.map((r) => h('button', { class: r === d.days ? 'on' : '', onclick: () => go(`metric/${metric}?days=${r}`) }, r === 365 ? '1 ano' : `${r} dias`))),
    ),
    fallback && h('div', { class: 'notice' }, 'Divisões, rankings e mapa de calor aparecem quando o servidor for atualizado. Por enquanto, os últimos 30 dias da visão geral.'),
    h(
      'div',
      { class: 'card hero-metric' },
      h(
        'div',
        { class: 'metric-head' },
        h('div', {}, h('div', { class: 'label' }, `${metric === 'active' ? 'Pessoas diferentes' : 'Total'} em ${d.days === 365 ? '1 ano' : `${d.days} dias`}`), h('div', { class: 'big-row' }, totalEl, d.previous !== null && d.previous !== undefined ? trend(d.total, d.previous) : null)),
        h('div', { class: 'metric-facts' }, h('div', {}, h('span', {}, 'Média por dia'), h('b', {}, avg.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))), peak && h('div', {}, h('span', {}, 'Dia com mais'), h('b', {}, `${dayShort(peak.date)} · ${num(peak.count)}`)), d.previous !== null && d.previous !== undefined ? h('div', {}, h('span', {}, 'Período anterior'), h('b', {}, num(d.previous))) : null),
      ),
      barChart(d.series, { unit: meta.unit, height: 180 }),
    ),
    d.breakdown?.length || d.heatmap
      ? h(
          'div',
          { class: 'grid2' },
          d.breakdown?.length ? h('div', { class: 'card' }, h('h3', {}, 'Divisão no período'), bars(d.breakdown)) : null,
          d.heatmap ? h('div', { class: 'card' }, h('h3', {}, 'Quando acontece', h('span', {}, 'dia da semana x hora')), heatmap(d.heatmap, meta.heat || meta.unit)) : null,
        )
      : null,
    d.lists?.length ? h('div', { class: 'grid2', style: 'margin-top:12px' }, d.lists.map((l) => h('div', { class: 'card' }, h('h3', {}, l.title), ranked(l)))) : null,
  );
}

// ---------- listas com busca e "carregar mais" ----------

function listPage({ title, subtitle, tabs, initialTab, placeholder, load, head, row, onRow, onTab }) {
  let q = '';
  let tab = initialTab;
  let offset = 0;
  let seqList = 0;
  const seq = navSeq;
  const body = h('tbody');
  const more = h('button', { class: 'btn', onclick: () => fetchPage(false) }, 'Carregar mais');
  const empty = h('div', { class: 'empty', hidden: true }, 'Nada encontrado.');
  const count = h('span', { class: 'muted small' });
  let timer;
  const search = h('input', {
    placeholder,
    type: 'search',
    oninput: (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        q = e.target.value;
        fetchPage(true);
      }, 250);
    },
  });
  const tabBar =
    tabs &&
    h(
      'div',
      { class: 'tabs' },
      tabs.map((t) =>
        h(
          'button',
          {
            class: t.id === tab ? 'on' : '',
            onclick: (e) => {
              tab = t.id;
              for (const b of e.target.parentNode.children) b.classList.toggle('on', b === e.target);
              onTab?.(t.id);
              fetchPage(true);
            },
          },
          t.label,
        ),
      ),
    );
  async function fetchPage(reset) {
    if (reset) offset = 0;
    const mine = ++seqList;
    let items;
    body.classList.add('dim');
    try {
      items = await load({ q, tab, offset });
    } catch (e) {
      return toast(e.message, true);
    } finally {
      body.classList.remove('dim');
    }
    if (mine !== seqList || !alive(seq)) return;
    if (reset) body.replaceChildren();
    for (const it of items) {
      const tr = row(it);
      tr.classList.add('click', 'fade-row');
      tr.addEventListener('click', () => onRow(it));
      body.append(tr);
    }
    offset += items.length;
    more.hidden = items.length < 50;
    empty.hidden = body.children.length > 0;
    count.textContent = body.children.length ? `${num(body.children.length)}${items.length >= 50 ? '+' : ''} na lista` : '';
  }
  render(
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, title), subtitle && h('span', { class: 'muted' }, subtitle)), count),
    h('div', { class: 'toolbar' }, search, tabBar),
    h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((c) => h('th', {}, c)))), body), empty),
    h('div', { class: 'more' }, more),
  );
  fetchPage(true);
  search.focus();
}

// ---------- usuários ----------

const CLIENT = { desktop: 'App', web: 'Navegador', mobile: 'Celular' };
const CLIENT_ICON = { desktop: '🖥️', web: '🌐', mobile: '📱' };
/** "App · Windows" a partir de "desktop · Windows". */
function clientLabel(v) {
  if (!v) return null;
  const [c, os] = v.split(' · ');
  return `${CLIENT_ICON[c] || ''} ${CLIENT[c] || c}${os ? ` · ${os}` : ''}`.trim();
}
function clientRow(c) {
  return `${CLIENT_ICON[c.client] || ''} ${CLIENT[c.client] || c.client} · ${c.os}${c.browser && c.browser !== 'App' ? ` · ${c.browser}` : ''}`.trim();
}

const PRESENCE = { online: 'online', idle: 'ausente', dnd: 'não perturbe', offline: 'offline' };

function users(initialTab) {
  listPage({
    title: 'Usuários',
    subtitle: 'Clique numa pessoa para abrir a ficha completa.',
    placeholder: 'Buscar por nome, @usuário, email ou id',
    tabs: [
      { id: 'all', label: 'Todos' },
      { id: 'online', label: 'Online' },
      { id: 'banned', label: 'Suspensos' },
      { id: 'deleting', label: 'Pendentes de exclusão' },
      { id: 'bots', label: 'Bots' },
    ],
    initialTab,
    onTab: (t) => history.replaceState(null, '', t === 'all' ? '#users' : `#users?tab=${t}`),
    load: ({ q, tab, offset }) => api('GET', `/admin/users?q=${encodeURIComponent(q)}&filter=${tab}&offset=${offset}`),
    head: ['Pessoa', 'Email', 'Status', 'Entra por', 'Servidores', 'Mensagens', 'Denúncias', 'Entrou'],
    row: (u) =>
      h(
        'tr',
        {},
        h('td', {}, who(u)),
        h('td', {}, u.email || h('span', { class: 'muted' }, '—'), u.google ? h('span', { class: 'pill', style: 'margin-left:6px' }, 'Google') : null),
        h('td', {}, deletingPill(u.deleteAt), banned(u.bannedUntil) ? h('span', { class: 'pill red' }, 'Suspenso') : null, u.admin ? h('span', { class: 'pill violet' }, 'Admin') : null, u.botServerId ? h('span', { class: 'pill' }, 'Bot') : null, h('span', {}, h('span', { class: `dot ${u.online ? u.presence || 'online' : ''}` }), u.online ? PRESENCE[u.presence] || 'online' : 'offline')),
        h('td', {}, u.lastClient ? h('div', {}, h('div', {}, clientLabel(u.lastClient)), h('div', { class: 'muted small' }, u.online ? 'agora' : ago(u.lastSeen))) : h('span', { class: 'muted' }, '—')),
        h('td', {}, num(u.serverCount)),
        h('td', {}, num(u.messageCount)),
        h('td', {}, u.reportCount ? h('span', { class: 'pill sun' }, num(u.reportCount)) : '0'),
        h('td', { title: date(u.createdAt) }, ago(u.createdAt)),
      ),
    onRow: (u) => openUser(u.id),
  });
}

const BAN_OPTIONS = [
  { value: '1', label: '1 dia' },
  { value: '3', label: '3 dias' },
  { value: '7', label: '7 dias' },
  { value: '30', label: '30 dias' },
  { value: '0', label: 'Para sempre' },
];

async function banFlow(u, after) {
  const v = await ask({
    title: `Suspender ${u.displayName || u.username}`,
    message: 'A pessoa sai de todas as sessões e chamadas e não consegue entrar até a suspensão acabar.',
    confirm: 'Suspender',
    danger: true,
    fields: [
      { name: 'days', label: 'Duração', options: BAN_OPTIONS, value: '7' },
      { name: 'reason', label: 'Motivo (aparece para a pessoa no login)', placeholder: 'Ex.: spam' },
    ],
  });
  if (!v) return;
  const days = Number(v.days) || null;
  if (await act(() => api('POST', `/admin/users/${u.id}/ban`, { days, reason: v.reason }), 'Conta suspensa.')) after?.();
}

/** Contador da aba: círculo que cresce com mais dígitos (nunca vira pílula). */
function tabCount(n) {
  const text = n > 999 ? '999+' : String(n);
  const size = text.length <= 1 ? 18 : text.length === 2 ? 22 : text.length === 3 ? 28 : 34;
  const el = h('span', { class: 'tab-count' }, text);
  el.style.width = el.style.height = el.style.minWidth = el.style.minHeight = `${size}px`;
  return el;
}

/** Abas dentro de uma ficha. Cada aba monta o conteúdo só quando é aberta. */
function tabsView(tabs, first) {
  const body = h('div', { class: 'tab-body' });
  const bar = h('div', { class: 'tabs big-tabs' });
  const show = (t) => {
    for (const b of bar.children) b.classList.toggle('on', b.dataset.tab === t.id);
    body.classList.remove('page-in');
    body.replaceChildren(...[t.render()].flat(Infinity).filter((n) => n !== null && n !== undefined && n !== false));
    void body.offsetWidth;
    body.classList.add('page-in');
  };
  for (const t of tabs) bar.append(h('button', { 'data-tab': t.id, onclick: () => show(t) }, t.label, t.count !== undefined ? tabCount(t.count) : null));
  show(tabs.find((t) => t.id === first) || tabs[0]);
  return h('div', { class: 'tabs-wrap' }, bar, body);
}

function copyBtn(text, label = 'copiar id') {
  return h(
    'button',
    {
      class: 'linkish small',
      onclick: async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(text);
          toast('Copiado.');
        } catch {
          toast('Não deu para copiar.', true);
        }
      },
    },
    label,
  );
}

function kv(pairs) {
  return h(
    'dl',
    { class: 'kv' },
    pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v ?? '—')]),
  );
}

function reportItem(r, showTarget = false) {
  return h(
    'div',
    { class: 'msg' },
    h(
      'div',
      { class: 'meta' },
      h('span', {}, h('span', { class: `pill ${KIND_PILL[r.kind] || ''}` }, KIND[r.kind] || r.kind), r.reason || '', showTarget ? (r.targetUsername ? [' · contra ', h('button', { class: 'linkish', onclick: () => openUser(r.targetId) }, `@${r.targetUsername}`)] : '') : ` · por @${r.reporterUsername || '?'}`),
      h('span', { title: date(r.createdAt) }, `${statusLabel(r.status)} · ${ago(r.createdAt)}`),
    ),
    r.messageContent ? h('div', { class: 'text' }, r.messageContent) : null,
    r.details ? h('div', { class: 'text muted' }, r.details) : null,
  );
}

/** Escolhe uma imagem do computador. */
function pickImage() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', style: 'display:none' });
    input.addEventListener('change', () => {
      resolve(input.files?.[0] || null);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}

/** A imagem como data: (o backoffice só aceita imagens data: ou do Line, não blob:). */
function readAsDataUrl(file) {
  return new Promise((resolve) => {
    const r = new window.FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => resolve('');
    r.readAsDataURL(file);
  });
}

function imageSize(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = document.createElement('img');
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Envia a imagem como o próprio admin (mesmo envio do app) e devolve o id. */
async function uploadImage(file, url) {
  const dims = await imageSize(url);
  // Pelo /api/admin: é a única parte da API que o backoffice deixa passar.
  const res = await fetch('/api/admin/uploads', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': file.type || 'application/octet-stream',
      'x-filename': encodeURIComponent(file.name || 'imagem'),
      ...(dims ? { 'x-width': String(dims.w), 'x-height': String(dims.h) } : {}),
    },
    body: file,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || `Erro ${res.status}`);
  return data.id;
}

/** Mesmos recortes do app (ImageCropper): moldura na tela e tamanho final da imagem. */
const CROP = {
  avatar: { w: 300, h: 300, outW: 512, outH: 512, round: true },
  banner: { w: 480, h: 160, outW: 1200, outH: 400, round: false },
};

function loadImage(url) {
  return new Promise((resolve) => {
    const img = document.createElement('img');
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** "Ajustar imagem": arrasta para enquadrar e usa o zoom. Devolve { file, url } recortados ou null. */
async function cropImage(url, kind) {
  const img = await loadImage(url);
  if (!img) return toast('Não deu para abrir essa imagem.', true), null;
  const f = CROP[kind];
  return new Promise((resolve) => {
    const base = Math.max(f.w / img.naturalWidth, f.h / img.naturalHeight);
    let zoom = 1;
    let off = { x: 0, y: 0 };
    const pic = h('img', { src: url, alt: '', class: 'crop-img', draggable: 'false' });
    const frame = h('div', { class: f.round ? 'crop-frame round' : 'crop-frame', style: `width:${f.w}px;height:${f.h}px` });
    const stage = h('div', { class: 'crop-stage' }, pic, frame);
    const slider = h('input', { type: 'range', min: 1, max: 3, step: 0.01, value: 1, 'aria-label': 'Zoom' });
    const clamp = (o, sc) => {
      const mx = Math.max(0, (img.naturalWidth * sc - f.w) / 2);
      const my = Math.max(0, (img.naturalHeight * sc - f.h) / 2);
      return { x: Math.min(mx, Math.max(-mx, o.x)), y: Math.min(my, Math.max(-my, o.y)) };
    };
    const draw = () => {
      const sc = base * zoom;
      pic.style.width = `${img.naturalWidth * sc}px`;
      pic.style.height = `${img.naturalHeight * sc}px`;
      pic.style.transform = `translate(calc(-50% + ${off.x}px), calc(-50% + ${off.y}px))`;
      slider.value = String(zoom);
    };
    const setZoom = (z) => {
      zoom = Math.min(3, Math.max(1, z));
      off = clamp(off, base * zoom);
      draw();
    };
    let drag = null;
    stage.addEventListener('pointerdown', (e) => {
      stage.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, ox: off.x, oy: off.y };
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      off = clamp({ x: drag.ox + e.clientX - drag.x, y: drag.oy + e.clientY - drag.y }, base * zoom);
      draw();
    });
    const stop = () => (drag = null);
    stage.addEventListener('pointerup', stop);
    stage.addEventListener('pointercancel', stop);
    stage.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        setZoom(zoom - e.deltaY * 0.002);
      },
      { passive: false },
    );
    slider.addEventListener('input', () => setZoom(Number(slider.value)));
    const done = (result) => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        done(null);
      }
    };
    document.addEventListener('keydown', onKey, true);
    const apply = () => {
      const sc = base * zoom;
      const dw = img.naturalWidth * sc;
      const dh = img.naturalHeight * sc;
      const canvas = document.createElement('canvas');
      canvas.width = f.outW;
      canvas.height = f.outH;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      const sx = -((f.w - dw) / 2 + off.x) / sc;
      const sy = -((f.h - dh) / 2 + off.y) / sc;
      ctx.drawImage(img, sx, sy, f.w / sc, f.h / sc, 0, 0, f.outW, f.outH);
      const out = canvas.toDataURL('image/webp', 0.92);
      canvas.toBlob((blob) => done(blob ? { file: new window.File([blob], `${kind}.webp`, { type: 'image/webp' }), url: out } : null), 'image/webp', 0.92);
    };
    const btn = (label, cls, onclick) => h('button', { class: cls, onclick }, label);
    const box = h(
      'div',
      { class: 'crop-box' },
      h('h3', {}, kind === 'avatar' ? 'Ajustar foto' : 'Ajustar capa'),
      h('p', { class: 'muted small', style: 'margin:0 0 10px' }, 'Arraste para enquadrar e use o zoom (ou a rodinha do mouse).'),
      stage,
      h('div', { class: 'crop-zoom' }, btn('−', 'crop-step', () => setZoom(zoom - 0.2)), slider, btn('+', 'crop-step', () => setZoom(zoom + 0.2))),
      h('div', { class: 'actions', style: 'justify-content:flex-end;margin:14px 0 0' }, btn('Cancelar', 'btn', () => done(null)), btn('Aplicar', 'btn primary', apply)),
    );
    const overlay = h('div', { class: 'crop-overlay', onmousedown: (e) => e.target === overlay && done(null) }, box);
    document.body.append(overlay);
    draw();
  });
}

/** Troca a foto de perfil (kind = avatar) ou a capa (kind = banner) da pessoa. */
async function changeImageFlow(u, kind, after) {
  let file = await pickImage();
  if (!file) return;
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') return toast('Escolha uma imagem PNG, JPG, GIF ou WEBP.', true);
  if (file.size > 10 * 1024 * 1024) return toast('Imagem grande demais (máximo 10 MB).', true);
  let url = await readAsDataUrl(file);
  const avatar = kind === 'avatar';
  // GIF fica como veio (recortar tiraria a animação), igual ao app.
  if (file.type !== 'image/gif') {
    const cropped = await cropImage(url, kind);
    if (!cropped) return;
    file = cropped.file;
    url = cropped.url;
  }
  const v = await ask({
    title: avatar ? `Nova foto de ${u.displayName || u.username}` : `Nova capa de ${u.displayName || u.username}`,
    message: 'A pessoa vê a troca na hora, e fica no Registro.',
    preview: h('div', { class: avatar ? 'img-preview av-prev' : 'img-preview banner-prev' }, h('img', { src: url, alt: '' })),
    confirm: 'Usar esta imagem',
    fields: [
      { name: 'reason', label: 'Motivo (fica no Registro)', placeholder: 'Ex.: foto anterior ofensiva' },
      u.official ? null : { name: 'notify', label: 'Avisar a pessoa pela conta oficial do Line', checkbox: true, value: true },
    ].filter(Boolean),
  });
  if (!v) return;
  toast('Enviando a imagem…');
  await act(async () => {
    const id = await uploadImage(file, url);
    await api('PATCH', `/admin/users/${u.id}/profile`, { [avatar ? 'avatarId' : 'bannerId']: id, reason: v.reason.trim(), notify: !!v.notify });
  }, avatar ? 'Foto trocada.' : 'Capa trocada.').then((ok) => ok && after?.());
}

/** Corrige o perfil de quem quebrou as regras. Só manda o que mudou. */
async function editProfileFlow(u, after) {
  const v = await ask({
    title: `Editar perfil de ${u.displayName || u.username}`,
    message: 'Use quando algo fere as regras da comunidade. A pessoa vê a mudança na hora, e tudo fica no Registro.',
    confirm: 'Salvar',
    wide: true,
    fields: [
      { name: 'displayName', label: 'Nome de exibição', value: u.displayName || '', max: 32 },
      { name: 'username', label: '@ usuário', value: u.username || '', max: 32, hint: 'Só letras minúsculas, números, _ e .' },
      { name: 'pronouns', label: 'Pronomes', value: u.pronouns || '', max: 40 },
      { name: 'customStatus', label: 'Status', value: u.customStatus || '', max: 128, hint: 'Vazio tira o status.' },
      { name: 'bio', label: 'Bio', value: u.bio || '', multiline: true, max: 190 },
      u.avatarUrl ? { name: 'removeAvatar', label: 'Tirar a foto de perfil', checkbox: true, hint: 'Volta para o gatinho padrão.' } : null,
      u.bannerUrl ? { name: 'removeBanner', label: 'Tirar a foto de capa', checkbox: true } : null,
      u.nicknames?.length ? { name: 'clearNicknames', label: `Tirar os apelidos (${u.nicknames.map((n) => n.nickname).join(', ')})`, checkbox: true } : null,
      { name: 'reason', label: 'Motivo (fica no Registro)', placeholder: 'Ex.: nome com apologia ao nazismo' },
      u.official ? null : { name: 'notify', label: 'Avisar a pessoa pela conta oficial do Line', checkbox: true, value: true, hint: 'Ela recebe uma mensagem dizendo o que mudou e o motivo.' },
    ].filter(Boolean),
  });
  if (!v) return;
  const body = { notify: !!v.notify };
  if (v.displayName.trim() !== (u.displayName || '')) body.displayName = v.displayName.trim();
  if (v.username.trim().toLowerCase() !== (u.username || '')) body.username = v.username.trim().toLowerCase();
  if (v.pronouns.trim() !== (u.pronouns || '')) body.pronouns = v.pronouns.trim();
  if (v.customStatus.trim() !== (u.customStatus || '')) body.customStatus = v.customStatus.trim();
  if (v.bio.trim() !== (u.bio || '').trim()) body.bio = v.bio.trim();
  if (v.removeAvatar) body.removeAvatar = true;
  if (v.removeBanner) body.removeBanner = true;
  if (v.clearNicknames) body.clearNicknames = true;
  if (Object.keys(body).length === 1) return toast('Nada mudou.');
  body.reason = v.reason.trim();
  if (await act(() => api('PATCH', `/admin/users/${u.id}/profile`, body), 'Perfil atualizado.')) after?.();
}

/** Mensagem da conta oficial do Line para uma ou mais pessoas. */
async function officialMessageFlow(people, after) {
  const names = people.map((p) => p.displayName || p.username);
  const v = await ask({
    title: people.length === 1 ? `Mensagem oficial para ${names[0]}` : `Mensagem oficial para ${people.length} pessoas`,
    message: 'Chega na conversa privada com a conta oficial do Line, com o selo de oficial. A pessoa só lê: ninguém responde por lá.',
    confirm: 'Enviar',
    wide: true,
    fields: [{ name: 'content', label: 'Mensagem', multiline: true, max: 2000, placeholder: 'Ex.: Olá! Recebemos sua denúncia e já tomamos providências. Obrigado por ajudar a manter o Line seguro.' }],
  });
  if (!v) return false;
  const content = v.content.trim();
  if (!content) return toast('Escreva a mensagem.', true), false;
  let res;
  const okSend = await act(async () => {
    res = await api('POST', '/admin/official/messages', { userIds: people.map((p) => p.id), content });
  });
  if (!okSend) return false;
  toast(res.skipped ? `Enviada para ${num(res.sent)}. ${num(res.skipped)} não ${res.skipped === 1 ? 'pôde' : 'puderam'} receber (bot ou conta apagada).` : res.sent === 1 ? 'Mensagem enviada.' : `Enviada para ${num(res.sent)} pessoas.`);
  after?.();
  return true;
}

/** Página da conta oficial: quem ela é, mandar mensagem e o que já foi enviado. */
async function officialPage() {
  const seq = navSeq;
  loading();
  let data;
  try {
    data = await api('GET', '/admin/official');
  } catch {
    if (alive(seq))
      render(
        h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Conta oficial'))),
        h('div', { class: 'notice' }, 'A conta oficial do Line aparece quando o servidor for atualizado.'),
      );
    return;
  }
  if (!alive(seq)) return;
  const acc = data.user;
  const chosen = new Map();
  const chips = h('div', { class: 'chips' });
  const results = h('div', { class: 'pick-results', hidden: true });
  const search = h('input', { type: 'search', placeholder: 'Buscar pessoa por nome, @ ou email', autocomplete: 'off' });
  const text = h('textarea', { rows: 5, maxlength: 2000, placeholder: 'Escreva a mensagem. Ela chega com o selo de oficial e ninguém consegue responder.' });
  const counter = h('span', { class: 'muted small' }, '0/2000');
  const send = h('button', { class: 'btn primary' }, 'Enviar');
  const drawChips = () => {
    chips.replaceChildren(
      ...(chosen.size
        ? [...chosen.values()].map((p) => h('span', { class: 'chip' }, avatar(p.displayName || p.username, p.avatarUrl), p.displayName || p.username, h('button', { class: 'chip-x', title: 'Tirar', onclick: () => (chosen.delete(p.id), drawChips()) }, '×')))
        : [h('span', { class: 'muted small' }, 'Ninguém escolhido ainda.')]),
    );
    send.textContent = chosen.size > 1 ? `Enviar para ${chosen.size} pessoas` : 'Enviar';
  };
  let timer;
  let lookSeq = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    const term = search.value.trim();
    if (!term) return (results.hidden = true);
    timer = setTimeout(async () => {
      const mine = ++lookSeq;
      const list = await api('GET', `/admin/users?q=${encodeURIComponent(term)}&filter=all&offset=0`).catch(() => []);
      if (mine !== lookSeq || !alive(seq)) return;
      const people = list.filter((p) => !p.official && !p.botServerId).slice(0, 8);
      results.replaceChildren(
        ...(people.length
          ? people.map((p) =>
              h(
                'button',
                {
                  class: 'row-btn',
                  onclick: () => {
                    chosen.set(p.id, p);
                    drawChips();
                    search.value = '';
                    results.hidden = true;
                    search.focus();
                  },
                },
                who(p),
                h('span', { class: 'muted small' }, chosen.has(p.id) ? 'já escolhida' : 'escolher'),
              ),
            )
          : [h('div', { class: 'empty small' }, 'Ninguém com esse nome.')]),
      );
      results.hidden = false;
    }, 220);
  });
  text.addEventListener('input', () => (counter.textContent = `${text.value.length}/2000`));
  send.addEventListener('click', async () => {
    const content = text.value.trim();
    if (!chosen.size) return toast('Escolha pelo menos uma pessoa.', true), search.focus();
    if (!content) return toast('Escreva a mensagem.', true), text.focus();
    const n = chosen.size;
    if (!(await ask({ title: n === 1 ? 'Enviar mensagem oficial' : `Enviar para ${n} pessoas`, message: `“${content.length > 160 ? content.slice(0, 160) + '…' : content}”`, confirm: 'Enviar' }))) return;
    let res;
    if (await act(async () => (res = await api('POST', '/admin/official/messages', { userIds: [...chosen.keys()], content })))) {
      toast(res.skipped ? `Enviada para ${num(res.sent)}. ${num(res.skipped)} não ${res.skipped === 1 ? 'pôde' : 'puderam'} receber.` : res.sent === 1 ? 'Mensagem enviada.' : `Enviada para ${num(res.sent)} pessoas.`);
      officialPage();
    }
  });
  drawChips();
  const sent = data.sent || [];
  render(
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Conta oficial'), h('span', { class: 'muted' }, 'Mensagens com selo de oficial que chegam na conversa privada da pessoa. Ninguém responde por lá, e nenhum outro usuário pode usar o nome Line.'))),
    acc
      ? h(
          'div',
          { class: 'card official-card' },
          h('button', { class: 'row-btn', onclick: () => openUser(acc.id) }, who(acc, `@${acc.username} · ✓ oficial`), h('span', { class: 'muted small' }, 'trocar foto, capa ou bio →')),
          h('p', { class: 'muted small', style: 'margin:8px 0 0' }, 'Ela também avisa sozinha quando a conta da pessoa muda: perfil editado pelo painel, suspensão e fim da suspensão, senha, email e nome de usuário trocados, servidor suspenso ou removido.'),
        )
      : null,
    h('div', { class: 'card' }, h('h3', {}, 'Nova mensagem'), h('label', { class: 'pick' }, 'Para', search, results), chips, h('label', {}, 'Mensagem', text), h('div', { class: 'send-row' }, counter, send)),
    h('h2', {}, `Já enviadas (${num(sent.length)}${sent.length === 50 ? '+' : ''})`),
    h(
      'div',
      { class: 'card' },
      sent.length
        ? sent.map((m) =>
            h(
              'div',
              { class: 'sent' },
              h('button', { class: 'row-btn', onclick: () => openUser(m.userId) }, who(m, ago(m.createdAt))),
              h('p', { class: 'sent-text' }, m.content),
            ),
          )
        : h('div', { class: 'empty' }, 'Nenhuma mensagem enviada ainda.'),
    ),
  );
}

// ---------- central de email ----------

const EMAIL_DRAFT_KEY = 'line.admin.emailDraft';
const EMAIL_SCOPES = [
  { id: 'all', label: 'Todos os usuários' },
  { id: 'desktop', label: 'Quem usa o app de computador' },
  { id: 'active30', label: 'Ativos nos últimos 30 dias' },
  { id: 'selected', label: 'Escolher pessoas' },
];
const EMAIL_TEMPLATES = [
  {
    id: 'fix-0584',
    label: 'Correção do travamento depois do login (0.1.584)',
    scope: 'desktop',
    subject: 'O Line travou depois do login? Já está resolvido',
    body:
      'Oi, {nome}!\n\n' +
      'Hoje algumas pessoas que usam o Line no computador deram de cara com uma tela escrita "This page couldn\'t load" logo depois de entrar na conta. O problema veio nas versões 0.1.581 e 0.1.582 do app e já foi corrigido na versão 0.1.584.\n\n' +
      'Na maioria dos casos você não precisa fazer nada: é só abrir o Line, que ele se atualiza sozinho para a versão nova.\n\n' +
      'Se o Windows barrar a atualização (com um aviso do Controle Inteligente de Aplicativos ou uma mensagem de "Acesso negado"), baixe o instalador pelo botão abaixo e instale por cima do que você já tem. Sua conta, suas conversas e seus servidores continuam do mesmo jeito.\n\n' +
      'Lamentamos muito que isso tenha acontecido. O Line é uma plataforma totalmente independente, feita por uma equipe pequena, e estamos trabalhando todos os dias para entregar o melhor serviço possível. Um erro desses atrapalha justamente quem confia na gente, e vamos redobrar o cuidado com cada versão antes de ela chegar até você.\n\n' +
      'Se alguma coisa ainda não estiver funcionando, é só usar o botão "Reportar" dentro do app. Lemos tudo e respondemos o mais rápido que conseguimos.\n\n' +
      'Obrigado pela paciência e por fazer parte do Line!\n' +
      'Equipe Line',
    buttonLabel: 'Baixar o Line atualizado',
    buttonUrl: 'https://useline.tech/updates/latest/Line-windows-setup.exe',
  },
];
const CAMPAIGN_STATUS = { sending: ['Enviando', 'violet'], paused: ['Pausada', 'sun'], done: ['Concluída', 'green'], canceled: ['Cancelada', 'red'] };

function loadEmailDraft() {
  try {
    return JSON.parse(localStorage.getItem(EMAIL_DRAFT_KEY) || 'null') || {};
  } catch {
    return {};
  }
}
function saveEmailDraft(d) {
  try {
    localStorage.setItem(EMAIL_DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* sem localStorage */
  }
}

function minutesLabel(n, perMinute) {
  const min = Math.ceil(n / Math.max(1, perMinute));
  if (min <= 1) return 'cerca de 1 minuto';
  if (min < 60) return `cerca de ${min} minutos`;
  const hrs = Math.floor(min / 60);
  const rest = min % 60;
  return `cerca de ${hrs} h${rest ? ` ${rest} min` : ''}`;
}

async function emailPage() {
  const seq = navSeq;
  loading();
  let data;
  try {
    data = await api('GET', '/admin/email');
  } catch {
    if (alive(seq))
      render(
        h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Central de email'))),
        h('div', { class: 'notice' }, 'A central de email aparece quando o servidor for atualizado.'),
      );
    return;
  }
  if (!alive(seq)) return;

  const saved = loadEmailDraft();
  const draft = {
    subject: saved.subject || '',
    body: saved.body || '',
    buttonLabel: saved.buttonLabel || '',
    buttonUrl: saved.buttonUrl || '',
    scope: saved.scope || 'all',
    verified: !!saved.verified,
  };
  const chosen = new Map((saved.people || []).map((p) => [p.id, p]));
  const payload = () => ({ ...draft, userIds: draft.scope === 'selected' ? [...chosen.keys()] : [] });
  const persist = () => saveEmailDraft({ ...draft, people: [...chosen.values()] });

  // --- conteúdo ---
  const subject = h('input', { maxlength: 150, placeholder: 'Ex.: Novidades do Line', value: draft.subject });
  const body = h('textarea', { rows: 12, maxlength: 10000, placeholder: 'Escreva o email. Linha em branco separa parágrafos.' });
  body.value = draft.body;
  const btnLabel = h('input', { maxlength: 40, placeholder: 'Texto do botão (opcional)', value: draft.buttonLabel });
  const btnUrl = h('input', { maxlength: 500, placeholder: 'https://…', value: draft.buttonUrl });
  const template = h(
    'select',
    {},
    h('option', { value: '' }, 'Começar de um modelo…'),
    EMAIL_TEMPLATES.map((t) => h('option', { value: t.id }, t.label)),
  );
  template.addEventListener('change', async () => {
    const t = EMAIL_TEMPLATES.find((x) => x.id === template.value);
    template.value = '';
    if (!t) return;
    if ((subject.value.trim() || body.value.trim()) && !(await ask({ title: 'Usar o modelo?', message: 'O assunto, o texto e o botão que você escreveu serão trocados pelos do modelo.', confirm: 'Usar modelo' }))) return;
    subject.value = t.subject;
    body.value = t.body;
    btnLabel.value = t.buttonLabel || '';
    btnUrl.value = t.buttonUrl || '';
    if (t.scope) setScope(t.scope);
    onEdit();
  });

  // --- prévia ---
  const frame = h('iframe', { class: 'mail-frame', sandbox: '', title: 'Prévia do email' });
  const previewSubject = h('b', {}, '');
  let previewTimer;
  let previewSeq = 0;
  const refreshPreview = () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      const mine = ++previewSeq;
      try {
        const p = await api('POST', '/admin/email/preview', payload());
        if (mine !== previewSeq || !alive(seq)) return;
        previewSubject.textContent = p.subject || '(sem assunto)';
        frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#0f0f12}</style></head><body>${p.html}</body></html>`;
      } catch {
        /* tenta de novo na próxima edição */
      }
    }, 350);
  };

  // --- quem recebe ---
  const scopeBar = h('div', { class: 'tabs' });
  const verified = h('input', { type: 'checkbox', checked: draft.verified });
  const countLine = h('div', { class: 'mail-count' }, 'Contando…');
  const sampleBox = h('div', { class: 'chips' });
  const chips = h('div', { class: 'chips' });
  const results = h('div', { class: 'pick-results', hidden: true });
  const search = h('input', { type: 'search', placeholder: 'Buscar pessoa por nome, @ ou email', autocomplete: 'off' });
  const picker = h('div', {}, h('label', { class: 'pick' }, 'Pessoas', search, results), chips);
  const sendBtn = h('button', { class: 'btn primary' }, 'Enviar');
  const testBtn = h('button', { class: 'btn' }, 'Enviar teste para mim');
  let count = 0;
  let audSeq = 0;
  let audTimer;
  const refreshAudience = () => {
    clearTimeout(audTimer);
    audTimer = setTimeout(async () => {
      const mine = ++audSeq;
      try {
        const a = await api('POST', '/admin/email/audience', payload());
        if (mine !== audSeq || !alive(seq)) return;
        count = a.count;
        countLine.replaceChildren(h('b', {}, num(a.count)), a.count === 1 ? ' pessoa recebe' : ' pessoas recebem', h('span', { class: 'muted' }, a.count ? ` · envio leva ${minutesLabel(a.count, data.perMinute)}` : ''));
        const more = draft.scope !== 'selected' && a.count > a.sample.length ? [h('span', { class: 'muted small' }, `e mais ${num(a.count - a.sample.length)}`)] : [];
        sampleBox.replaceChildren(...(draft.scope === 'selected' ? [] : a.sample.map((p) => h('span', { class: 'chip' }, avatar(p.displayName || p.username, p.avatarUrl), p.displayName || p.username))), ...more);
        sampleBox.hidden = !sampleBox.childElementCount;
        sendBtn.textContent = a.count ? `Enviar para ${num(a.count)} ${a.count === 1 ? 'pessoa' : 'pessoas'}` : 'Enviar';
        sendBtn.disabled = !a.count || !data.smtp;
      } catch (e) {
        if (mine === audSeq) countLine.textContent = e.message;
      }
    }, 250);
  };
  const drawChips = () => {
    chips.replaceChildren(
      ...(chosen.size
        ? [...chosen.values()].map((p) => h('span', { class: 'chip' }, avatar(p.displayName || p.username, p.avatarUrl), p.displayName || p.username, h('button', { class: 'chip-x', title: 'Tirar', onclick: () => (chosen.delete(p.id), drawChips(), persist(), refreshAudience()) }, '×')))
        : [h('span', { class: 'muted small' }, 'Ninguém escolhido ainda.')]),
    );
  };
  function setScope(id) {
    draft.scope = id;
    for (const b of scopeBar.children) b.classList.toggle('on', b.dataset.scope === id);
    picker.hidden = id !== 'selected';
    persist();
    refreshAudience();
  }
  for (const s of EMAIL_SCOPES) scopeBar.append(h('button', { 'data-scope': s.id, onclick: () => setScope(s.id) }, s.label));
  verified.addEventListener('change', () => {
    draft.verified = verified.checked;
    persist();
    refreshAudience();
  });
  let lookTimer;
  let lookSeq = 0;
  search.addEventListener('input', () => {
    clearTimeout(lookTimer);
    const term = search.value.trim();
    if (!term) return (results.hidden = true);
    lookTimer = setTimeout(async () => {
      const mine = ++lookSeq;
      const list = await api('GET', `/admin/users?q=${encodeURIComponent(term)}&filter=all&offset=0`).catch(() => []);
      if (mine !== lookSeq || !alive(seq)) return;
      const people = list.filter((p) => !p.official && !p.botServerId && p.email).slice(0, 8);
      results.replaceChildren(
        ...(people.length
          ? people.map((p) =>
              h(
                'button',
                {
                  class: 'row-btn',
                  onclick: () => {
                    chosen.set(p.id, { id: p.id, username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl });
                    drawChips();
                    persist();
                    refreshAudience();
                    search.value = '';
                    results.hidden = true;
                    search.focus();
                  },
                },
                who(p, p.email),
                h('span', { class: 'muted small' }, chosen.has(p.id) ? 'já escolhida' : 'escolher'),
              ),
            )
          : [h('div', { class: 'empty small' }, 'Ninguém com email e esse nome.')]),
      );
      results.hidden = false;
    }, 220);
  });

  function onEdit() {
    draft.subject = subject.value;
    draft.body = body.value;
    draft.buttonLabel = btnLabel.value;
    draft.buttonUrl = btnUrl.value;
    persist();
    refreshPreview();
  }
  for (const el of [subject, body, btnLabel, btnUrl]) el.addEventListener('input', onEdit);

  const checkDraft = () => {
    if (!draft.subject.trim()) return toast('Escreva o assunto.', true), subject.focus(), false;
    if (!draft.body.trim()) return toast('Escreva o texto do email.', true), body.focus(), false;
    if (!!draft.buttonLabel.trim() !== !!draft.buttonUrl.trim()) return toast('Para ter botão, preencha o texto e o link dele.', true), false;
    return true;
  };
  testBtn.addEventListener('click', async () => {
    if (!checkDraft()) return;
    testBtn.disabled = true;
    testBtn.textContent = 'Enviando teste…';
    let res;
    const okSend = await act(async () => (res = await api('POST', '/admin/email/test', payload())));
    testBtn.disabled = false;
    testBtn.textContent = 'Enviar teste para mim';
    if (okSend) toast(`Teste enviado para ${res.to}. Confira a caixa de entrada (e o spam).`);
  });
  sendBtn.addEventListener('click', async () => {
    if (!checkDraft()) return;
    if (!count) return toast('Ninguém recebe com esse filtro.', true);
    const scopeLabel = EMAIL_SCOPES.find((s) => s.id === draft.scope)?.label || '';
    const v = await ask({
      title: `Enviar para ${num(count)} ${count === 1 ? 'pessoa' : 'pessoas'}?`,
      message: `“${draft.subject.trim()}” · ${scopeLabel}${draft.verified ? ' (só email confirmado)' : ''}. O envio leva ${minutesLabel(count, data.perMinute)} e acontece em segundo plano: dá para fechar o painel, pausar ou cancelar. Depois de enviado, não tem como desfazer.`,
      confirm: 'Enviar agora',
    });
    if (!v) return;
    if (await act(async () => api('POST', '/admin/email/campaigns', payload()), 'Envio começou.')) {
      try {
        localStorage.removeItem(EMAIL_DRAFT_KEY);
      } catch {
        /* ok */
      }
      emailPage();
    }
  });

  // --- campanhas ---
  const list = h('div', { class: 'mail-campaigns' });
  const drawCampaigns = (campaigns) => {
    list.replaceChildren(...(campaigns.length ? campaigns.map((c) => campaignCard(c, reloadCampaigns)) : [h('div', { class: 'card' }, h('div', { class: 'empty' }, 'Nenhum email enviado pela central ainda.'))]));
  };
  async function reloadCampaigns() {
    try {
      const d = await api('GET', '/admin/email');
      if (!alive(seq)) return;
      data.sentToday = d.sentToday;
      drawCampaigns(d.campaigns || []);
    } catch {
      /* tenta de novo depois */
    }
  }
  drawCampaigns(data.campaigns || []);
  if (!pageTimer) pageTimer = setInterval(() => alive(seq) && (data.campaigns || []).length && reloadCampaigns(), 5000);

  render(
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Central de email'), h('span', { class: 'muted' }, 'Emails para os usuários do Line, enviados aos poucos para não estourar o limite do servidor de email.'))),
    data.smtp
      ? null
      : h('div', { class: 'notice' }, 'O envio de email não está configurado neste servidor (SMTP). Dá para escrever e ver a prévia, mas não enviar.'),
    h(
      'div',
      { class: 'mail-grid' },
      h(
        'div',
        { class: 'mail-col' },
        h('div', { class: 'card mail-form' }, h('h3', {}, 'Email', template), h('label', {}, 'Assunto', subject), h('label', {}, 'Texto', body, h('small', { class: 'hint' }, 'Linha em branco separa parágrafos, links viram clicáveis e {nome} vira o nome de quem recebe.')), h('div', { class: 'mail-button-row' }, h('label', {}, 'Botão', btnLabel), h('label', {}, 'Link do botão', btnUrl))),
        h(
          'div',
          { class: 'card mail-form' },
          h('h3', {}, 'Quem recebe'),
          scopeBar,
          picker,
          h('label', { class: 'check' }, verified, h('span', {}, 'Só quem confirmou o email', h('small', {}, 'Menos chance de cair em endereço que não existe.'))),
          countLine,
          sampleBox,
          h('p', { class: 'muted small', style: 'margin:0' }, 'Nunca recebem: bots, a conta oficial, contas apagadas, desativadas, com exclusão marcada ou suspensas. Cada endereço recebe uma vez só.'),
        ),
      ),
      h(
        'div',
        { class: 'mail-col' },
        h('div', { class: 'card' }, h('h3', {}, 'Prévia', h('span', {}, data.from ? `de ${data.from}` : '')), h('div', { class: 'mail-subject' }, previewSubject), frame),
        h('div', { class: 'card mail-send' }, h('p', { class: 'muted small', style: 'margin:0' }, `Ritmo: ${num(data.perMinute)} por minuto${data.perDay ? `, até ${num(data.perDay)} por dia` : ''} · ${num(data.sentToday)} nas últimas 24 h`), h('div', { class: 'send-row' }, testBtn, sendBtn)),
      ),
    ),
    h('h2', {}, 'Enviados'),
    list,
  );
  setScope(draft.scope);
  drawChips();
  refreshPreview();
}

function campaignCard(c, reload) {
  const [label, tone] = CAMPAIGN_STATUS[c.status] || [c.status, ''];
  const done = c.sent + c.failed;
  const pct = c.total ? Math.round((done / c.total) * 100) : 0;
  const run = async (action, msg) => {
    if (action === 'cancel' && !(await ask({ title: 'Cancelar o envio?', message: `Quem ainda não recebeu (${num(c.pending)}) fica sem o email. Os que já foram não voltam.`, confirm: 'Cancelar envio', danger: true }))) return;
    if (await act(() => api('POST', `/admin/email/campaigns/${c.id}/${action}`), msg)) reload();
  };
  const failures = h('div', { class: 'mail-failures', hidden: true });
  const showFailures = async () => {
    if (!failures.hidden) return (failures.hidden = true);
    try {
      const d = await api('GET', `/admin/email/campaigns/${c.id}`);
      failures.replaceChildren(...(d.failures || []).map((f) => h('div', { class: 'mail-failure' }, h('b', {}, f.name), h('span', { class: 'muted' }, ` ${f.email}`), h('div', { class: 'muted small' }, f.error || ''))));
      failures.hidden = false;
    } catch (e) {
      toast(e.message, true);
    }
  };
  const bar = h('div', { class: 'mail-bar' }, h('div', { class: 'mail-bar-fill' }));
  bar.firstChild.style.width = `${pct}%`;
  return h(
    'div',
    { class: 'card mail-campaign' },
    h('div', { class: 'mail-campaign-head' }, h('div', {}, h('b', {}, c.subject), h('div', { class: 'muted small' }, `${c.audience} · ${ago(c.createdAt)}${c.adminUsername ? ` · por @${c.adminUsername}` : ''}`)), h('span', { class: `pill ${tone}` }, label)),
    bar,
    h(
      'div',
      { class: 'mail-campaign-foot' },
      h('span', { class: 'small' }, `${num(c.sent)} de ${num(c.total)} enviados`, c.failed ? h('span', { class: 'mail-failed' }, ` · ${num(c.failed)} com falha`) : null, c.pending && c.status !== 'canceled' ? h('span', { class: 'muted' }, ` · ${num(c.pending)} na fila`) : null),
      h(
        'div',
        { class: 'head-actions' },
        c.failed ? h('button', { class: 'btn ghost small', onclick: showFailures }, 'Ver falhas') : null,
        c.failed && c.status !== 'canceled' ? h('button', { class: 'btn ghost small', onclick: () => run('retry', 'As falhas voltaram para a fila.') }, 'Tentar de novo') : null,
        c.status === 'sending' ? h('button', { class: 'btn ghost small', onclick: () => run('pause', 'Envio pausado.') }, 'Pausar') : null,
        c.status === 'paused' ? h('button', { class: 'btn small', onclick: () => run('resume', 'Envio retomado.') }, 'Continuar') : null,
        c.status === 'sending' || c.status === 'paused' ? h('button', { class: 'btn danger small', onclick: () => run('cancel', 'Envio cancelado.') }, 'Cancelar') : null,
      ),
    ),
    c.error ? h('div', { class: 'notice small', style: 'margin:10px 0 0' }, c.error) : null,
    failures,
  );
}

async function userPage(id) {
  const seq = navSeq;
  loading('profile');
  let u;
  let ins = null;
  try {
    [u, ins] = await Promise.all([api('GET', `/admin/users/${encodeURIComponent(id)}`), api('GET', `/admin/users/${encodeURIComponent(id)}/insights`).catch(() => null)]);
  } catch (e) {
    if (alive(seq)) render(back('users', 'Usuários'), h('div', { class: 'empty' }, e.message));
    return;
  }
  if (!alive(seq)) return;
  const reload = () => alive(seq) && route();
  const isBanned = banned(u.bannedUntil);
  const protectedAccount = u.admin || u.botServerId;
  const name = u.displayName || u.username;
  const tot = ins?.totals || {};
  const presence = u.online ? PRESENCE[u.presence] || 'online' : 'offline';

  const actions = u.official
    ? h(
        'div',
        { class: 'actions', style: 'margin:0' },
        h('button', { class: 'btn primary', onclick: () => go('official') }, 'Mandar mensagem por ela'),
        h('button', { class: 'btn', onclick: () => editProfileFlow(u, reload) }, 'Editar perfil'),
      )
    : protectedAccount
    ? h('p', { class: 'muted small', style: 'margin:0' }, u.admin ? 'Conta de administrador: sem ações de moderação.' : 'Bot de música: é apagado junto com o servidor.')
    : h(
        'div',
        { class: 'actions', style: 'margin:0' },
        h('button', { class: 'btn primary', onclick: () => editProfileFlow(u, reload) }, 'Editar perfil'),
        h('button', { class: 'btn', onclick: () => changeImageFlow(u, 'avatar', reload) }, 'Trocar foto'),
        h('button', { class: 'btn', onclick: () => changeImageFlow(u, 'banner', reload) }, u.bannerUrl ? 'Trocar capa' : 'Pôr capa'),
        h('button', { class: 'btn', onclick: () => officialMessageFlow([u]) }, 'Mensagem oficial'),
        isBanned
          ? h('button', { class: 'btn', onclick: async () => (await act(() => api('DELETE', `/admin/users/${id}/ban`), 'Suspensão removida.')) && reload() }, 'Remover suspensão')
          : h('button', { class: 'btn danger', onclick: () => banFlow(u, reload) }, 'Suspender'),
        h('button', { class: 'btn', onclick: async () => (await ask({ title: 'Derrubar sessões', message: 'A pessoa sai do app em todos os aparelhos e precisa entrar de novo.', confirm: 'Derrubar' })) && (await act(() => api('POST', `/admin/users/${id}/logout`), 'Sessões derrubadas.')) && reload() }, 'Derrubar sessões'),
        h(
          'button',
          {
            class: 'btn danger',
            onclick: async () => {
              if (!(await ask({ title: 'Apagar todas as mensagens', message: `Apaga as ${num(u.messageCount)} mensagens dessa conta (servidores e DMs). Não dá para desfazer.`, confirm: 'Apagar mensagens', danger: true }))) return;
              await act(() => api('DELETE', `/admin/users/${id}/messages`), 'Mensagens apagadas.');
              reload();
            },
          },
          'Apagar mensagens',
        ),
        h(
          'button',
          {
            class: 'btn danger solid',
            onclick: async () => {
              const v = await ask({
                title: 'Apagar conta',
                message: 'Tira nome, email, foto e bio, sai dos servidores (os que a pessoa criou continuam) e suspende para sempre. Não dá para desfazer.',
                confirm: 'Apagar conta',
                danger: true,
                fields: [{ name: 'messages', label: 'Mensagens', options: [{ value: 'keep', label: 'Manter as mensagens' }, { value: 'delete', label: 'Apagar as mensagens também' }], value: 'keep' }],
              });
              if (!v) return;
              if (await act(() => api('DELETE', `/admin/users/${id}`, { deleteMessages: v.messages === 'delete' }), 'Conta apagada.')) reload();
            },
          },
          'Apagar conta',
        ),
      );

  const hero = h(
    'div',
    { class: 'hero', style: `--tint:${u.avatarColor || '#5e3ed2'}` },
    h(
      'div',
      { class: u.bannerUrl ? 'hero-band photo' : 'hero-band' },
      u.bannerUrl ? h('img', { src: `${FILES}${u.bannerUrl}`, alt: '', onerror: (e) => e.target.remove() }) : null,
      !protectedAccount && h('button', { class: 'img-edit band-edit', onclick: () => changeImageFlow(u, 'banner', reload) }, u.bannerUrl ? 'Trocar capa' : 'Pôr capa'),
    ),
    h(
      'div',
      { class: 'hero-body' },
      h(
        'div',
        { class: 'hero-av' },
        avatar(name, u.avatarUrl),
        !protectedAccount && h('button', { class: 'av-edit', title: 'Trocar foto', onclick: () => changeImageFlow(u, 'avatar', reload) }, 'Trocar'),
        h('span', { class: `hero-dot ${u.online ? u.presence || 'online' : 'offline'}`, title: presence }),
      ),
      h(
        'div',
        { class: 'hero-info' },
        h('h1', {}, name),
        h('div', { class: 'muted' }, `@${u.username}`, u.pronouns ? ` · ${u.pronouns}` : '', ' · ', copyBtn(u.id)),
        h(
          'div',
          { class: 'hero-pills' },
          h('span', { class: u.online ? 'pill green' : 'pill' }, presence),
          ins?.sessions?.now?.length ? h('span', { class: 'pill' }, [...new Set(ins.sessions.now.map((c) => `${CLIENT[c.client] || c.client} · ${c.os}`))].join(', ')) : ins?.clients?.length ? h('span', { class: 'pill' }, `visto ${ago(ins.clients[0].lastSeen)}`) : null,
          ins?.call || u.inCall ? h('span', { class: 'pill green' }, ins?.call?.channelName ? `em chamada: ${ins.call.channelName}` : 'em chamada') : null,
          deletingPill(u.deleteAt),
          isBanned ? h('span', { class: 'pill red' }, `Suspenso até ${date(u.bannedUntil)}`) : null,
          u.admin ? h('span', { class: 'pill violet' }, 'Admin') : null,
          u.botServerId ? h('span', { class: 'pill' }, 'Bot') : null,
          u.official ? h('span', { class: 'pill violet' }, '✓ Conta oficial') : null,
          u.google ? h('span', { class: 'pill' }, 'Google') : null,
          u.reports?.length ? h('span', { class: 'pill sun' }, `${num(u.reports.length)} ${u.reports.length === 1 ? 'denúncia' : 'denúncias'}`) : null,
        ),
        u.customStatus ? h('div', { class: 'hero-status' }, `“${u.customStatus}”`) : null,
      ),
      h('div', { class: 'hero-actions' }, actions),
    ),
  );

  const stats = h(
    'div',
    { class: 'tiles' },
    tile({ label: 'Mensagens', value: u.messageCount, animate: true, sub: ins ? `${num(tot.messagesWeek)} nos últimos 7 dias` : u.lastMessageAt ? `última ${ago(u.lastMessageAt)}` : 'nenhuma ainda', series: ins?.series?.messages }),
    tile({ label: 'Chamadas', value: ins ? tot.calls : '—', animate: true, sub: ins ? (ins.lastCallAt ? `última ${ago(ins.lastCallAt)}` : 'nunca entrou') : 'aparece com o servidor novo', series: ins?.series?.calls }),
    tile({ label: 'Servidores', value: u.servers.length, animate: true, sub: ins ? `${num(tot.ownedServers)} criados por ela` : `${num(u.servers.filter((s) => s.ownerId === u.id).length)} criados` }),
    tile({ label: 'Amigos', value: u.friendCount, animate: true, sub: ins ? `${num(tot.dmConversations)} conversas privadas` : null }),
    tile({ label: 'Anexos', value: u.attachmentCount, animate: true, sub: bytes(u.attachmentBytes) }),
    tile({ label: 'Denúncias contra', value: u.reports.length, animate: true, tone: u.reports.some((r) => r.status === 'open') ? 'alert' : '', sub: ins ? `fez ${num(tot.reportsMade)} denúncias` : null }),
  );

  const overviewTab = () =>
    h(
      'div',
      { class: 'grid2' },
      h(
        'div',
        { class: 'card' },
        h('h3', {}, 'Conta'),
        kv([
          ['Id', h('span', {}, u.id, ' ', copyBtn(u.id, 'copiar'))],
          ['Email', u.email ? h('span', {}, u.email, ' ', u.emailVerified ? h('span', { class: 'pill green' }, 'confirmado') : h('span', { class: 'pill sun' }, 'não confirmado')) : '—'],
          ['Login', [u.hasPassword ? 'senha' : null, u.google ? 'Google' : null].filter(Boolean).join(' + ') || '—'],
          ['Criada em', `${date(u.createdAt)} (${ago(u.createdAt)})`],
          ['Última mensagem', u.lastMessageAt ? `${date(u.lastMessageAt)} (${ago(u.lastMessageAt)})` : '—'],
          u.bio ? ['Bio', u.bio] : null,
          u.pronouns ? ['Pronomes', u.pronouns] : null,
          u.customStatus ? ['Status', u.customStatus] : null,
          u.nicknames?.length ? ['Apelidos', h('div', {}, u.nicknames.map((n) => h('div', {}, h('b', {}, n.nickname), h('span', { class: 'muted small' }, ` em ${n.serverName}`))))] : null,
          ['Foto e capa', [u.avatarUrl ? 'tem foto' : 'sem foto', u.bannerUrl ? 'tem capa' : 'sem capa'].join(' · ')],
          isBanned && u.banReason ? ['Motivo da suspensão', u.banReason] : null,
        ]),
      ),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, `Servidores (${u.servers.length})`),
        u.servers.length
          ? u.servers.map((s) => h('button', { class: 'row-btn', onclick: () => openServer(s.id) }, h('div', {}, h('b', {}, s.name), s.ownerId === u.id ? h('span', { class: 'pill violet', style: 'margin-left:6px' }, 'Dono') : null, h('div', { class: 'muted small' }, `entrou ${ago(s.joinedAt)}`)), h('span', { class: 'muted small' }, `${num(s.memberCount)} membros`)))
          : h('p', { class: 'muted' }, 'Não está em nenhum servidor.'),
      ),
    );

  const activityTab = () => {
    if (!ins) return h('div', { class: 'notice' }, 'Gráficos de atividade, horários e sessões aparecem quando o servidor for atualizado.');
    return [
      h('div', { class: 'grid2' }, h('div', { class: 'card' }, h('h3', {}, 'Mensagens por dia', h('span', {}, '30 dias')), barChart(ins.series.messages, { unit: 'mensagens' })), h('div', { class: 'card' }, h('h3', {}, 'Entradas em chamadas', h('span', {}, '30 dias')), barChart(ins.series.calls, { unit: 'entradas' }))),
      h(
        'div',
        { class: 'grid2', style: 'margin-top:12px' },
        h('div', { class: 'card' }, h('h3', {}, 'Horários em que conversa', h('span', {}, '90 dias')), heatmap(ins.heatmap, 'mensagens')),
        h(
          'div',
          { class: 'card' },
          h('h3', {}, 'Onde mais conversa'),
          ranked({ kind: 'servers', unit: 'mensagens', items: ins.topServers }),
          h('h3', { style: 'margin-top:16px' }, 'Números'),
          bars([
            { label: 'Mensagens em servidores', value: tot.serverMessages },
            { label: 'Mensagens em conversas privadas (só a contagem)', value: tot.dmMessages },
            { label: 'Reações', value: tot.reactions },
            { label: 'Músicas pedidas', value: tot.music },
          ]),
        ),
      ),
    ];
  };

  const messagesTab = () => [
    h('p', { class: 'muted small' }, 'Só servidores: conversas privadas (DMs) não aparecem no painel.'),
    u.recentMessages.length
      ? h(
          'div',
          { class: 'card' },
          u.recentMessages.map((m) =>
            h(
              'div',
              { class: 'msg' },
              h('div', { class: 'meta' }, h('span', {}, h('button', { class: 'linkish', onclick: () => openServer(m.serverId) }, m.serverName), ` · #${m.channelName}`), h('span', { title: date(m.createdAt) }, ago(m.createdAt), ' ', h('button', { class: 'linkish', onclick: () => deleteMessage(m.id, reload) }, 'apagar'))),
              h('div', { class: 'text' }, msgText(m.content || '(só anexo)')),
            ),
          ),
        )
      : h('p', { class: 'muted' }, 'Nenhuma.'),
  ];

  const reportsTab = () => {
    const against = [...u.reports].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    const made = ins?.reportsMade || [];
    return h(
      'div',
      { class: 'grid2' },
      h('div', { class: 'card' }, h('h3', {}, `Contra essa conta (${against.length})`), against.length ? against.map((r) => reportItem(r)) : h('p', { class: 'muted' }, 'Nenhuma denúncia contra essa conta.')),
      ins ? h('div', { class: 'card' }, h('h3', {}, `Feitas por essa conta (${num(tot.reportsMade)})`), made.length ? made.map((r) => reportItem(r, true)) : h('p', { class: 'muted' }, 'Nunca denunciou ninguém.')) : null,
    );
  };

  const moderationTab = () => {
    const items = ins?.moderation || [];
    return h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Histórico de moderação', h('span', {}, 'tudo que o painel fez com essa conta')),
      !ins
        ? h('p', { class: 'muted' }, 'Aparece quando o servidor for atualizado. Enquanto isso, veja em Registro.')
        : items.length
          ? h(
              'div',
              { class: 'timeline' },
              items.map((l) => h('div', { class: 'tl-item' }, h('span', { class: 'tl-dot' }), h('div', {}, h('b', {}, ACTIONS[l.action] || l.action), l.detail ? h('span', { class: 'muted' }, ` · ${l.detail}`) : null, h('div', { class: 'muted small' }, `@${l.adminUsername || '?'} · ${date(l.createdAt)} (${ago(l.createdAt)})`)))),
            )
          : h('p', { class: 'muted' }, 'Nenhuma ação de moderação.'),
    );
  };

  const sessionsTab = () => {
    if (!ins) return h('div', { class: 'notice' }, 'Sessões abertas e chamada atual aparecem quando o servidor for atualizado.');
    const ses = ins.sessions || {};
    const c = ins.call;
    const history = ins.clients
      ? h(
          'div',
          { class: 'card', style: 'margin-top:12px' },
          h('h3', {}, 'Por onde já entrou', h('span', {}, 'IP sempre com o final escondido')),
          ins.clients.length
            ? h(
                'div',
                { class: 'table-wrap flat' },
                h(
                  'table',
                  {},
                  h('thead', {}, h('tr', {}, ['Onde', 'Versão do app', 'IP', 'País', 'Conexões', 'Primeira vez', 'Última vez'].map((t) => h('th', {}, t)))),
                  h('tbody', {}, ins.clients.map((x) => h('tr', {}, h('td', {}, clientRow(x)), h('td', {}, x.version || '—'), h('td', {}, x.ipMasked || '—'), h('td', {}, x.country || '—'), h('td', {}, num(x.connects)), h('td', { title: date(x.firstSeen) }, ago(x.firstSeen)), h('td', { title: date(x.lastSeen) }, ago(x.lastSeen))))),
                ),
              )
            : h('p', { class: 'muted' }, 'Ainda sem registro. Aparece a partir da próxima vez que a pessoa abrir o Line.'),
        )
      : null;
    return [h(
      'div',
      { class: 'grid2' },
      h(
        'div',
        { class: 'card' },
        h('h3', {}, 'Agora', u.online ? h('span', {}, liveDot()) : null),
        kv([
          ['Situação', h('span', {}, h('span', { class: `dot ${u.online ? u.presence || 'online' : ''}` }), presence)],
          ['Conexões abertas', ses.connections ? `${num(ses.connections)} ${ses.connections === 1 ? 'aparelho ou aba' : 'aparelhos ou abas'}${ses.idle ? ` (${num(ses.idle)} parada${ses.idle === 1 ? '' : 's'})` : ''}` : 'nenhuma'],
          ses.now?.length
            ? ['Conectado por', h('div', { class: 'conns' }, ses.now.map((c) => h('div', { class: 'conn' }, h('b', {}, clientRow(c)), h('div', { class: 'muted small' }, [c.version ? `versão ${c.version}` : null, c.ip ? `IP ${c.ip}` : null, c.country || null, `desde ${ago(c.since)}`, c.idle ? 'parado' : 'ativo'].filter(Boolean).join(' · ')))))]
            : null,
          ['Chamada', c ? h('span', {}, c.serverName ? [h('button', { class: 'linkish', onclick: () => openServer(c.serverId) }, c.serverName), ` · ${c.channelName || 'voz'}`] : 'Chamada privada') : 'fora de chamada'],
          c ? ['Na chamada desde', `${date(c.since)} (${ago(c.since)})`] : null,
          c ? ['Na chamada', [c.muted ? 'mutado' : 'microfone aberto', c.deafened ? 'sem áudio' : null, c.camera ? 'câmera ligada' : null, c.screen ? 'transmitindo a tela' : null].filter(Boolean).join(' · ')] : null,
        ]),
      ),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, 'Sessões'),
        kv([
          ins.clients?.length ? ['Último acesso', `${date(ins.clients[0].lastSeen)} (${ago(ins.clients[0].lastSeen)})`] : null,
          ins.clients?.length ? ['Primeiro acesso registrado', date(ins.clients.reduce((a, c) => (c.firstSeen < a ? c.firstSeen : a), ins.clients[0].firstSeen))] : null,['Último corte de sessões', ins.sessionsAfter ? `${date(new Date(ins.sessionsAfter * 1000).toISOString())} (${ago(new Date(ins.sessionsAfter * 1000).toISOString())})` : 'nunca'], ['Entrou na conta', date(u.createdAt)]]),
        h('p', { class: 'muted small' }, 'Derrubar sessões tira a pessoa do app em todos os aparelhos.'),
        !protectedAccount && h('button', { class: 'btn', onclick: async () => (await ask({ title: 'Derrubar sessões', message: 'A pessoa sai do app em todos os aparelhos e precisa entrar de novo.', confirm: 'Derrubar' })) && (await act(() => api('POST', `/admin/users/${id}/logout`), 'Sessões derrubadas.')) && reload() }, 'Derrubar sessões'),
      ),
    ), history];
  };

  render(
    back('users', 'Usuários'),
    hero,
    stats,
    tabsView(
      [
        { id: 'overview', label: 'Resumo', render: overviewTab },
        { id: 'activity', label: 'Atividade', render: activityTab },
        { id: 'messages', label: 'Mensagens', render: messagesTab, count: u.recentMessages.length },
        { id: 'reports', label: 'Denúncias', render: reportsTab, count: u.reports.length },
        { id: 'moderation', label: 'Moderação', render: moderationTab, count: ins ? (ins.moderation || []).length : undefined },
        { id: 'sessions', label: 'Sessões', render: sessionsTab },
      ],
      'overview',
    ),
  );
}

async function deleteMessage(id, after) {
  if (!(await ask({ title: 'Apagar mensagem', message: 'A mensagem some para todo mundo. Não dá para desfazer.', confirm: 'Apagar', danger: true }))) return;
  if (await act(() => api('DELETE', `/admin/messages/${id}`), 'Mensagem apagada.')) after?.();
}

// ---------- servidores ----------

function servers() {
  listPage({
    title: 'Servidores',
    subtitle: 'Clique num servidor para abrir a ficha completa.',
    placeholder: 'Buscar por nome, dono ou id',
    load: ({ q, offset }) => api('GET', `/admin/servers?q=${encodeURIComponent(q)}&offset=${offset}`),
    head: ['Servidor', 'Dono', 'Membros', 'Online', 'Canais', 'Mensagens', 'Criado'],
    row: (s) =>
      h(
        'tr',
        {},
        h('td', {}, h('div', { class: 'who' }, avatar(s.name, s.iconUrl, true), h('div', {}, h('b', {}, s.name, s.tag ? ` [${s.tag}]` : ''), h('span', {}, s.suspendedAt ? 'Suspenso' : s.isPublic ? 'Público' : 'Privado')))),
        h('td', {}, s.ownerUsername ? `@${s.ownerUsername}` : '—'),
        h('td', {}, num(s.memberCount)),
        h('td', {}, h('span', { class: `dot${s.onlineCount ? ' online' : ''}` }), num(s.onlineCount || 0)),
        h('td', {}, num(s.channelCount)),
        h('td', {}, num(s.messageCount)),
        h('td', { title: date(s.createdAt) }, ago(s.createdAt)),
      ),
    onRow: (s) => openServer(s.id),
  });
}

async function serverPage(id) {
  const seq = navSeq;
  loading('profile');
  let s;
  let ins = null;
  try {
    [s, ins] = await Promise.all([api('GET', `/admin/servers/${encodeURIComponent(id)}`), api('GET', `/admin/servers/${encodeURIComponent(id)}/insights`).catch(() => null)]);
  } catch (e) {
    if (alive(seq)) render(back('servers', 'Servidores'), h('div', { class: 'empty' }, e.message));
    return;
  }
  if (!alive(seq)) return;
  const reload = () => alive(seq) && route();
  const tot = ins?.totals || {};
  const action = s.suspendedAt
    ? h(
        'button',
        {
          class: 'btn solid',
          onclick: async () => {
            if (!(await ask({ title: `Reativar ${s.name}`, message: 'O servidor volta a funcionar para todos os membros, com tudo que tinha.', confirm: 'Reativar servidor' }))) return;
            if (await act(() => api('DELETE', `/admin/servers/${id}/suspend`), 'Servidor reativado.')) reload();
          },
        },
        'Reativar servidor',
      )
    : h(
        'button',
        {
          class: 'btn danger solid',
          onclick: async () => {
            if (!(await ask({ title: `Suspender ${s.name}`, message: `Desativa o servidor para os ${num(s.memberCount)} membros: ninguém manda mensagem nem entra na voz, e todos veem "Servidor suspenso.". Nada é apagado e você pode reativar depois.`, confirm: 'Suspender servidor', danger: true }))) return;
            if (await act(() => api('PUT', `/admin/servers/${id}/suspend`), 'Servidor suspenso.')) reload();
          },
        },
        'Suspender servidor',
      );

  const hero = h(
    'div',
    { class: 'hero', style: `--tint:${s.iconColor || '#5e3ed2'}` },
    h('div', { class: 'hero-band' }),
    h(
      'div',
      { class: 'hero-body' },
      h('div', { class: 'hero-av sq' }, avatar(s.name, s.iconUrl, true)),
      h(
        'div',
        { class: 'hero-info' },
        h('h1', {}, s.name, s.tag ? h('span', { class: 'pill', style: 'margin-left:8px;vertical-align:middle' }, s.tag) : null),
        h('div', { class: 'muted' }, s.ownerUsername ? ['dono ', h('button', { class: 'linkish', onclick: () => openUser(s.ownerId) }, `@${s.ownerUsername}`), ' · '] : '', copyBtn(s.id)),
        h('div', { class: 'hero-pills' }, h('span', { class: 'pill' }, s.isPublic ? 'Público' : 'Privado'), s.suspendedAt ? h('span', { class: 'pill red' }, `Suspenso ${ago(s.suspendedAt)}`) : null, s.onlineCount ? h('span', { class: 'pill green' }, `${num(s.onlineCount)} online`) : null, ins?.liveVoice?.length ? h('span', { class: 'pill green' }, 'voz ao vivo') : null),
        s.description ? h('div', { class: 'hero-status' }, s.description) : null,
      ),
      h('div', { class: 'hero-actions' }, action),
    ),
  );

  const stats = h(
    'div',
    { class: 'tiles' },
    tile({ label: 'Membros', value: s.memberCount, animate: true, sub: ins ? `+${num(tot.joinsWeek)} na semana` : null, series: ins?.series?.joins }),
    tile({ label: 'Online agora', value: s.onlineCount || 0, animate: true, sub: s.memberCount ? `${Math.round((100 * (s.onlineCount || 0)) / s.memberCount)}% dos membros` : null }),
    tile({ label: 'Mensagens', value: s.messageCount, animate: true, sub: ins ? `${num(tot.messagesWeek)} nos últimos 7 dias` : null, series: ins?.series?.messages }),
    tile({ label: 'Chamadas', value: ins ? tot.calls : '—', animate: true, sub: ins ? `${num(tot.music)} músicas pedidas` : 'aparece com o servidor novo', series: ins?.series?.calls }),
    tile({ label: 'Canais', value: s.channels.length, animate: true, sub: ins ? `${num(tot.roles)} cargos` : null }),
    tile({ label: 'Denúncias', value: ins ? tot.reports : '—', animate: true, tone: tot.reports ? 'alert' : '', sub: 'feitas dentro do servidor' }),
  );

  const overviewTab = () =>
    h(
      'div',
      { class: 'grid2' },
      h('div', { class: 'card' }, h('h3', {}, 'Servidor'), kv([['Id', h('span', {}, s.id, ' ', copyBtn(s.id, 'copiar'))], ['Dono', s.ownerUsername ? h('button', { class: 'linkish', onclick: () => openUser(s.ownerId) }, `${s.ownerName} (@${s.ownerUsername})`) : '—'], ['Criado em', `${date(s.createdAt)} (${ago(s.createdAt)})`], ['Visibilidade', s.isPublic ? 'Público' : 'Privado'], s.description ? ['Descrição', s.description] : null])),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, 'Voz agora', ins?.liveVoice?.length ? h('span', {}, liveDot()) : null),
        !ins
          ? h('p', { class: 'muted' }, 'Aparece quando o servidor for atualizado.')
          : ins.liveVoice.length
            ? ins.liveVoice.map((c) => h('div', { class: 'live-call' }, h('div', { class: 'live-top' }, h('b', {}, `🔊 ${c.channelName}`), h('span', { class: 'pill green' }, `${c.users.length} na chamada`)), h('div', { class: 'faces' }, c.users.map((u) => h('button', { class: 'face', title: u.displayName, onclick: () => openUser(u.id) }, avatar(u.displayName, u.avatarUrl))))))
            : h('p', { class: 'muted' }, 'Ninguém na voz agora.'),
      ),
    );

  const activityTab = () => {
    if (!ins) return h('div', { class: 'notice' }, 'Gráficos e ranking de membros aparecem quando o servidor for atualizado.');
    return [
      h(
        'div',
        { class: 'grid2' },
        h('div', { class: 'card' }, h('h3', {}, 'Mensagens por dia', h('span', {}, '30 dias')), barChart(ins.series.messages, { unit: 'mensagens' })),
        h('div', { class: 'card' }, h('h3', {}, 'Entradas na voz', h('span', {}, '30 dias')), barChart(ins.series.calls, { unit: 'entradas' })),
        h('div', { class: 'card' }, h('h3', {}, 'Membros novos', h('span', {}, '30 dias')), barChart(ins.series.joins, { unit: 'membros novos' })),
        h('div', { class: 'card' }, h('h3', {}, 'Horários mais movimentados', h('span', {}, '90 dias')), heatmap(ins.heatmap, 'mensagens')),
      ),
      h('div', { class: 'card', style: 'margin-top:12px' }, h('h3', {}, 'Quem mais conversa', h('span', {}, '30 dias')), ranked({ kind: 'users', unit: 'mensagens', items: ins.topMembers })),
    ];
  };

  const channelsTab = () => {
    const max = Math.max(1, ...s.channels.map((c) => c.messageCount || 0));
    return h(
      'div',
      { class: 'card' },
      s.channels.map((c) =>
        h(
          'div',
          { class: 'row' },
          h('div', { class: 'rank-main' }, h('span', {}, c.type === 'voice' ? '🔊 ' : '# ', c.name, c.isPrivate ? h('span', { class: 'pill', style: 'margin-left:6px' }, 'privado') : null), c.type !== 'voice' && h('div', { class: 'rank-bar' }, h('i', { style: `width:${((100 * (c.messageCount || 0)) / max).toFixed(1)}%` }))),
          h('span', { class: 'muted small' }, c.type === 'voice' ? 'voz' : `${num(c.messageCount)} mensagens`),
        ),
      ),
    );
  };

  const membersTab = () => {
    const list = h('div', {});
    const fill = (q) => {
      const t = q.trim().toLowerCase();
      const items = s.members.filter((m) => !t || (m.displayName || '').toLowerCase().includes(t) || (m.username || '').toLowerCase().includes(t));
      list.replaceChildren(...(items.length ? items.map((m) => h('button', { class: 'row-btn', onclick: () => openUser(m.id) }, who(m), h('span', { class: 'muted small' }, banned(m.bannedUntil) ? 'suspenso' : `entrou ${ago(m.joinedAt)}`))) : [h('p', { class: 'muted' }, 'Ninguém com esse nome.')]));
    };
    fill('');
    return h(
      'div',
      { class: 'card' },
      h('div', { class: 'toolbar' }, h('input', { type: 'search', placeholder: 'Filtrar membros', oninput: (e) => fill(e.target.value) }), s.memberCount > s.members.length ? h('span', { class: 'muted small' }, `mostrando ${num(s.members.length)} de ${num(s.memberCount)}`) : null),
      list,
    );
  };

  render(
    back('servers', 'Servidores'),
    hero,
    stats,
    tabsView(
      [
        { id: 'overview', label: 'Resumo', render: overviewTab },
        { id: 'activity', label: 'Atividade', render: activityTab },
        { id: 'channels', label: 'Canais', render: channelsTab, count: s.channels.length },
        { id: 'members', label: 'Membros', render: membersTab, count: s.memberCount },
      ],
      'overview',
    ),
  );
}

// ---------- busca rápida (Ctrl+K) ----------

const PAGES = [
  ['overview', 'Visão geral'],
  ['users', 'Usuários'],
  ['users?tab=online', 'Usuários online'],
  ['users?tab=banned', 'Contas suspensas'],
  ['servers', 'Servidores'],
  ['reports', 'Denúncias'],
  ['feedback', 'Bugs e melhorias'],
  ['metric/active', 'Pessoas ativas'],
  ['metric/messages', 'Mensagens'],
  ['metric/calls', 'Chamadas'],
  ['metric/signups', 'Membros novos'],
  ['blocklist', 'Termos proibidos'],
  ['official', 'Conta oficial'],
  ['email', 'Central de email'],
  ['admins', 'Administradores'],
  ['log', 'Registro'],
];

let palette = null;
function closePalette() {
  palette?.remove();
  palette = null;
}
function openPalette() {
  if (palette) return palette.querySelector('input').focus();
  let items = [];
  let sel = 0;
  let timer;
  let seqP = 0;
  const list = h('div', { class: 'pal-list' });
  const input = h('input', { placeholder: 'Buscar pessoa, servidor ou página…', type: 'search' });
  const draw = () => {
    list.replaceChildren(
      ...(items.length
        ? items.map((it, i) => {
            const b = h('button', { class: i === sel ? 'pal-item on' : 'pal-item', onmouseenter: () => ((sel = i), mark()), onclick: () => pick(it) }, it.icon, h('div', { class: 'pal-text' }, h('b', {}, it.title), it.sub ? h('span', {}, it.sub) : null), h('span', { class: 'pal-kind' }, it.kind));
            return b;
          })
        : [h('div', { class: 'pal-empty' }, input.value.trim() ? 'Nada encontrado.' : 'Digite para buscar.')]),
    );
  };
  const mark = () => [...list.children].forEach((c, i) => c.classList.toggle('on', i === sel));
  const pick = (it) => {
    closePalette();
    go(it.to);
  };
  const pagesFor = (q) => PAGES.filter(([, label]) => !q || label.toLowerCase().includes(q)).map(([to, label]) => ({ to, title: label, kind: 'página', icon: h('span', { class: 'pal-ico' }, '↪') }));
  const search = async () => {
    const q = input.value.trim();
    const mine = ++seqP;
    items = pagesFor(q.toLowerCase()).slice(0, q ? 4 : 8);
    sel = 0;
    draw();
    if (q.length < 2) return;
    const [us, ss] = await Promise.all([api('GET', `/admin/users?q=${encodeURIComponent(q)}&filter=all&offset=0`).catch(() => []), api('GET', `/admin/servers?q=${encodeURIComponent(q)}&offset=0`).catch(() => [])]);
    if (mine !== seqP || !palette) return;
    items = [
      ...us.slice(0, 6).map((u) => ({ to: `users/${u.id}`, title: u.displayName || u.username, sub: `@${u.username}${u.email ? ` · ${u.email}` : ''}`, kind: 'pessoa', icon: avatar(u.displayName, u.avatarUrl) })),
      ...ss.slice(0, 5).map((sv) => ({ to: `servers/${sv.id}`, title: sv.name, sub: `${num(sv.memberCount)} membros`, kind: 'servidor', icon: avatar(sv.name, sv.iconUrl, true) })),
      ...items,
    ];
    draw();
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(search, 200);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      sel = Math.min(items.length - 1, sel + 1);
      mark();
      list.children[sel]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      sel = Math.max(0, sel - 1);
      mark();
      list.children[sel]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && items[sel]) pick(items[sel]);
    else if (e.key === 'Escape') closePalette();
  });
  palette = h('div', { class: 'pal', onmousedown: (e) => e.target === palette && closePalette() }, h('div', { class: 'pal-card' }, h('div', { class: 'pal-input' }, input, h('kbd', {}, 'Esc')), list));
  document.body.append(palette);
  search();
  input.focus();
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    palette ? closePalette() : openPalette();
  } else if (e.key === '/' && !palette && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') && $('#dialog').hidden) {
    e.preventDefault();
    openPalette();
  }
});
$('#search-open')?.addEventListener('click', openPalette);

// ---------- denúncias e bugs ----------

const KIND = { bug: 'Bug', idea: 'Melhoria', user: 'Usuário', message: 'Mensagem', nsfw: 'Conteúdo sensível' };
const KIND_PILL = { bug: 'red', idea: 'violet', user: 'sun', message: 'sun', nsfw: 'red' };

/** Prioridade da denúncia +18: mais denúncias (e o detector concordando) = mais crítica. */
function nsfwPriority(r) {
  const score = (r.reportCount || 1) + 2 * (r.detectedCount || 0);
  if (score >= 7) return ['Crítica', 'red'];
  if (score >= 4) return ['Alta', 'sun'];
  if (score >= 2) return ['Média', 'violet'];
  return ['Normal', ''];
}
const statusLabel = (s) => ({ open: 'Aberta', resolved: 'Resolvida', dismissed: 'Descartada' })[s] || s;

function reportsPage(which) {
  const feedback = which === 'feedback';
  let status = 'open';
  let kind = feedback ? 'feedback' : 'reports';
  let offset = 0;
  const list = h('div');
  const more = h('button', { class: 'btn', onclick: () => load(false) }, 'Carregar mais');
  const tabs = (items, current, set) =>
    h(
      'div',
      { class: 'tabs' },
      items.map(([id, label]) =>
        h(
          'button',
          {
            class: id === current ? 'on' : '',
            onclick: (e) => {
              set(id);
              for (const b of e.target.parentNode.children) b.classList.toggle('on', b === e.target);
              load(true);
            },
          },
          label,
        ),
      ),
    );
  async function load(reset) {
    if (reset) offset = 0;
    let items;
    try {
      items = await api('GET', `/admin/reports?kind=${kind}&status=${status}&offset=${offset}`);
    } catch (e) {
      return toast(e.message, true);
    }
    if (reset) list.replaceChildren();
    for (const r of items) list.append(reportCard(r, () => load(true)));
    offset += items.length;
    more.hidden = items.length < 50;
    if (!list.children.length) list.append(h('div', { class: 'empty' }, feedback ? 'Nenhum relato aqui.' : 'Nenhuma denúncia aqui.'));
  }
  render(
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, feedback ? 'Bugs e melhorias' : 'Denúncias'), h('span', { class: 'muted' }, feedback ? 'Enviados pelo app em "Reportar", abaixo de Solicitações.' : 'Denúncias de usuários e mensagens feitas no app.'))),
    h(
      'div',
      { class: 'toolbar' },
      tabs([['open', 'Abertas'], ['resolved', 'Resolvidas'], ['dismissed', 'Descartadas'], ['', 'Todas']], status, (v) => (status = v)),
      tabs(feedback ? [['feedback', 'Tudo'], ['bug', 'Bugs'], ['idea', 'Melhorias']] : [['reports', 'Tudo'], ['user', 'Usuários'], ['message', 'Mensagens'], ['nsfw', 'Conteúdo sensível']], kind, (v) => (kind = v)),
    ),
    list,
    h('div', { class: 'more' }, more),
  );
  load(true);
}


/** Cópia da mensagem denunciada (guardada na hora da denúncia: vale mesmo se ela for apagada). */
function snapshotView(r) {
  let m = null;
  try {
    m = r.messageSnapshot ? JSON.parse(r.messageSnapshot) : null;
  } catch {
    m = null;
  }
  if (!m) return r.messageContent ? h('div', { class: 'quote' }, r.messageContent) : null;
  const where = m.server ? `${m.server.name} · #${m.channel?.name || '?'}` : 'Conversa privada';
  const before = m.before || [];
  const after = m.after || [];
  // Na denunciada, mostra as cópias guardadas (imagens de verdade) em vez do nome do arquivo.
  const shots = ((r.kind === 'message' || r.kind === 'nsfw') && r.images) || [];
  const files = (x, hit) =>
    hit && shots.length
      ? shotsView(shots, r.kind === 'nsfw')
      : x.attachments?.length
        ? h('div', { class: 'muted small' }, `📎 ${x.attachments.map((a) => a.filename).join(', ')}`)
        : null;
  if (!before.length && !after.length) {
    return h(
      'div',
      { class: 'quote' },
      h('div', { class: 'muted small', style: 'margin-bottom:4px' }, h('b', { style: 'color:var(--fg)' }, m.author?.displayName || '?'), ` @${m.author?.username || '?'} · ${where} · ${date(m.createdAt)}`, m.editedAt ? ` (editada ${date(m.editedAt)})` : '', ` · id ${m.id}`),
      m.content || !shots.length ? msgText(m.content) : null,
      files(m, true),
    );
  }
  // Contexto guardado na hora da denúncia: até 5 antes e 5 depois, com a denunciada destacada.
  const row = (x, hit) =>
    h(
      'div',
      { class: hit ? 'ctx-row hit' : 'ctx-row' },
      h(
        'div',
        { class: 'ctx-head' },
        h('b', {}, x.author?.displayName || '?'),
        h('span', { class: 'muted small' }, ` @${x.author?.username || '?'} · ${date(x.createdAt)}${x.editedAt ? ' (editada)' : ''}`),
        hit ? h('span', { class: 'pill red', style: 'margin-left:6px' }, 'denunciada') : null,
      ),
      x.content || !(hit && shots.length) ? h('div', { class: 'ctx-text' }, msgText(x.content)) : null,
      files(x, hit),
    );
  return h(
    'div',
    { class: 'ctx' },
    h('div', { class: 'muted small ctx-title' }, `Conversa em ${where} (${before.length} antes, ${after.length} depois)`),
    before.map((x) => row(x, false)),
    row(m, true),
    after.map((x) => row(x, false)),
  );
}

/** Miniaturas dos anexos (imagem abre em nova aba; outros arquivos viram link). */
function shotsView(list, sensitive = false) {
  // +18: começa borrado; o primeiro clique mostra, o segundo abre em nova aba.
  const reveal = (e) => {
    const a = e.currentTarget;
    if (a.classList.contains('blurred')) {
      e.preventDefault();
      a.classList.remove('blurred');
    }
  };
  return h(
    'div',
    { class: 'shots' },
    list.map((img) => {
      const url = `${FILES}${img.url}`;
      const kind = img.contentType || '';
      if (kind.startsWith('image/'))
        return h('a', { href: url, target: '_blank', rel: 'noopener', class: sensitive ? 'blurred' : '', onclick: sensitive ? reveal : undefined }, h('img', { src: url, alt: img.filename, loading: 'lazy' }));
      if (kind.startsWith('video/') && sensitive)
        return h('a', { href: url, target: '_blank', rel: 'noopener', class: 'blurred', onclick: reveal }, h('video', { src: url, muted: true, preload: 'metadata' }));
      return h('a', { class: 'pill', href: url, target: '_blank', rel: 'noopener' }, img.filename);
    }),
  );
}

/** Texto da mensagem: **negrito** e cartões de música ([[musica:...]]) legíveis. */
function msgText(text) {
  const t = (text || '').replace(/\[\[musica:[^\]]*\]\]\s*/g, '🎵 ').trim();
  if (!t) return h('span', { class: 'muted' }, '(sem texto)');
  return t.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part) => (part.startsWith('**') && part.endsWith('**') && part.length > 4 ? h('b', {}, part.slice(2, -2)) : part));
}

function reportCard(r, reload) {
  const setStatus = async (s) => {
    const v = s === 'open' ? { note: '' } : await ask({ title: s === 'resolved' ? 'Marcar como resolvida' : 'Descartar', confirm: s === 'resolved' ? 'Resolver' : 'Descartar', fields: [{ name: 'note', label: 'Anotação (opcional, só você vê)', multiline: true }] });
    if (!v) return;
    if (await act(() => api('PATCH', `/admin/reports/${r.id}`, { status: s, note: v.note || undefined }), 'Atualizado.')) reload();
  };
  const where = r.serverName ? `${r.serverName} · #${r.channelName || '?'}` : r.channelType ? 'Conversa privada' : null;
  return h(
    'div',
    { class: 'report' },
    h(
      'div',
      { class: 'report-top' },
      h('div', {}, h('span', { class: `pill ${KIND_PILL[r.kind] || ''}` }, KIND[r.kind] || r.kind), r.reason ? h('b', {}, r.reason) : null, r.status !== 'open' ? h('span', { class: 'pill', style: 'margin-left:6px' }, statusLabel(r.status)) : null),
      h('span', { class: 'muted small', title: date(r.createdAt) }, `${ago(r.createdAt)} · por `, h('button', { class: 'linkish', onclick: () => openUser(r.reporterId) }, `@${r.reporterUsername || '?'}`)),
    ),
    r.targetUserId &&
      h('div', { style: 'margin-top:8px' }, 'Contra ', h('button', { class: 'linkish', onclick: () => openUser(r.targetUserId) }, `${r.targetName || '?'} (@${r.targetUsername || '?'})`), banned(r.targetBannedUntil) ? h('span', { class: 'pill red', style: 'margin-left:6px' }, 'suspenso') : null, where ? h('span', { class: 'muted' }, ` em ${where}`) : null),
    snapshotView(r),
    r.kind === 'nsfw' &&
      h(
        'div',
        { style: 'margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center' },
        (() => {
          const [label, color] = nsfwPriority(r);
          return h('span', { class: `pill ${color}` }, `Prioridade ${label}`);
        })(),
        h('span', { class: 'pill' }, `${num(r.reportCount || 1)} ${(r.reportCount || 1) === 1 ? 'denúncia' : 'denúncias'}`),
        h('span', { class: 'pill' }, `Detector: ${num(r.detectedCount || 0)} de ${num(r.reportCount || 1)} acharam conteúdo sensível`),
      ),
    r.details && h('p', { class: 'details' }, r.kind === 'message' || r.kind === 'user' || r.kind === 'nsfw' ? h('span', { class: 'muted small' }, 'Relato de quem denunciou: ') : null, r.details),
    r.kind !== 'message' && r.images?.length ? shotsView(r.images) : null,
    (r.platform || r.version) && h('p', { class: 'muted small', style: 'margin:8px 0 0' }, [r.platform, r.version && `versão ${r.version}`].filter(Boolean).join(' · ')),
    r.note && h('p', { class: 'muted small', style: 'margin:8px 0 0' }, `Anotação: ${r.note}`),
    h(
      'div',
      { class: 'actions' },
      r.kind === 'nsfw' && r.attachmentId
        ? [
            h('button', { class: 'btn danger small', onclick: async () => (await act(() => api('PUT', `/admin/attachments/${r.attachmentId}/nsfw`, { nsfw: true }), 'Fixado como conteúdo sensível.')) && reload() }, 'É sensível (fixar)'),
            h('button', { class: 'btn small', onclick: async () => (await act(() => api('PUT', `/admin/attachments/${r.attachmentId}/nsfw`, { nsfw: false }), 'Marcado como não sensível.')) && reload() }, 'Não é sensível'),
          ]
        : r.status === 'open'
          ? [h('button', { class: 'btn primary small', onclick: () => setStatus('resolved') }, 'Resolver'), h('button', { class: 'btn small', onclick: () => setStatus('dismissed') }, 'Descartar')]
          : h('button', { class: 'btn small', onclick: () => setStatus('open') }, 'Reabrir'),
      r.messageId && r.messageExists ? h('button', { class: 'btn danger small', onclick: () => deleteMessage(r.messageId, reload) }, 'Apagar mensagem') : r.messageId ? h('span', { class: 'muted small', style: 'align-self:center' }, 'mensagem já apagada') : null,
      r.targetUserId && !banned(r.targetBannedUntil) ? h('button', { class: 'btn danger small', onclick: () => banFlow({ id: r.targetUserId, displayName: r.targetName, username: r.targetUsername }, reload) }, 'Suspender autor') : null,
    ),
  );
}

// ---------- administradores ----------

async function admins() {
  loading();
  let list;
  try {
    list = await api('GET', '/admin/admins');
  } catch (e) {
    return render(h('p', { class: 'error' }, e.message));
  }
  const input = h('input', { placeholder: '@usuário ou id da conta' });
  const add = async () => {
    const v = input.value.trim();
    if (!v) return;
    if (await act(() => api('PUT', `/admin/admins/${encodeURIComponent(v)}`), 'Administrador adicionado.')) admins();
  };
  render(
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Administradores'), h('span', { class: 'muted' }, isOwner ? 'Quem pode abrir o backoffice. Quem não está aqui é mandado para o app.' : 'Só o dono do painel adiciona ou remove administradores.'))),
    isOwner ? h('div', { class: 'toolbar' }, input, h('button', { class: 'btn primary', onclick: add }, 'Adicionar')) : '',
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('tbody', {}, list.map((u) =>
          h(
            'tr',
            {},
            h('td', {}, who(u)),
            h('td', {}, u.owner ? h('span', { class: 'pill violet' }, 'Dono') : h('span', { class: 'pill' }, 'Admin')),
            h(
              'td',
              { style: 'text-align:right' },
              isOwner && !u.owner
                ? h('button', { class: 'btn danger small', onclick: async () => (await ask({ title: `Remover ${u.displayName}`, message: 'A pessoa perde o acesso ao backoffice na hora.', confirm: 'Remover', danger: true })) && (await act(() => api('DELETE', `/admin/admins/${u.id}`), 'Removido.')) && admins() }, 'Remover')
                : null,
            ),
          ),
        )),
      ),
    ),
  );
}

// ---------- registro ----------

const ACTIONS = { official_message: 'Mandou mensagem oficial', email_campaign: 'Disparou email', edit_profile: 'Editou o perfil de', block_term: 'Proibiu o termo', unblock_term: 'Liberou o termo', suspend_server: 'Suspendeu o servidor', unsuspend_server: 'Reativou o servidor', ban: 'Suspendeu', unban: 'Removeu suspensão', logout: 'Derrubou sessões', delete_messages: 'Apagou mensagens de', delete_user: 'Apagou a conta', delete_server: 'Apagou o servidor', delete_message: 'Apagou mensagem', report: 'Mudou denúncia', add_admin: 'Tornou admin', remove_admin: 'Tirou admin de', nsfw_confirm: 'Fixou conteúdo sensível no anexo', nsfw_reject: 'Disse que não é sensível o anexo' };

async function log() {
  loading();
  let items;
  try {
    items = await api('GET', '/admin/log');
  } catch (e) {
    return render(h('p', { class: 'error' }, e.message));
  }
  render(
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Registro'), h('span', { class: 'muted' }, 'Tudo que foi feito pelo painel.'))),
    h(
      'div',
      { class: 'table-wrap' },
      items.length
        ? h(
            'table',
            {},
            h('thead', {}, h('tr', {}, ['Quando', 'Admin', 'Ação', 'Alvo', 'Detalhe'].map((c) => h('th', {}, c)))),
            h(
              'tbody',
              {},
              items.map((l) => h('tr', {}, h('td', {}, date(l.createdAt)), h('td', {}, `@${l.adminUsername || '?'}`), h('td', {}, ACTIONS[l.action] || l.action), h('td', {}, ['ban', 'unban', 'logout', 'delete_messages', 'delete_user', 'add_admin', 'remove_admin', 'edit_profile'].includes(l.action) ? h('button', { class: 'linkish', onclick: () => openUser(l.target) }, l.target) : ['suspend_server', 'unsuspend_server'].includes(l.action) ? h('button', { class: 'linkish', onclick: () => openServer(l.target) }, l.target) : l.target), h('td', { style: 'white-space:normal' }, l.detail))),
            ),
          )
        : h('div', { class: 'empty' }, 'Nada ainda.'),
    ),
  );
}

// ---------- termos proibidos ----------

const SCOPE = {
  names: ['Nomes', 'nome, @, apelido e nome de servidor'],
  emails: ['Emails', 'email no cadastro e na conta'],
  passwords: ['Senhas', 'senha no cadastro e ao trocar'],
  all: ['Tudo', 'nomes, emails, senhas, bio, status e pronomes'],
};

async function blocklistPage() {
  const seq = navSeq;
  loading();
  let terms;
  try {
    terms = await api('GET', '/admin/blocklist');
  } catch {
    if (alive(seq))
      render(
        h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Termos proibidos'))),
        h('div', { class: 'notice' }, 'A lista de termos proibidos aparece quando o servidor for atualizado.'),
      );
    return;
  }
  if (!alive(seq)) return;
  const term = h('input', { placeholder: 'Termo, ex.: hitler', maxlength: 80 });
  const scope = h('select', {}, Object.entries(SCOPE).map(([v, [label, hint]]) => h('option', { value: v }, `${label}: ${hint}`)));
  const note = h('input', { placeholder: 'Por quê (opcional), ex.: nazismo', maxlength: 120 });
  const add = async () => {
    const t = term.value.trim();
    if (!t) return term.focus();
    if (await act(() => api('POST', '/admin/blocklist', { term: t, scope: scope.value, note: note.value.trim() }), 'Termo proibido.')) blocklistPage();
  };
  term.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  const filter = h('input', { type: 'search', placeholder: 'Filtrar a lista' });
  const list = h('div', { class: 'terms' });
  const draw = () => {
    const f = filter.value.trim().toLowerCase();
    const items = terms.filter((t) => !f || t.term.toLowerCase().includes(f) || (t.note || '').toLowerCase().includes(f));
    list.replaceChildren(
      ...(items.length
        ? items.map((t) =>
            h(
              'div',
              { class: 'term' },
              h('div', {}, h('b', {}, t.term), h('span', { class: `pill ${t.scope === 'all' ? 'red' : 'violet'}`, style: 'margin-left:8px' }, SCOPE[t.scope]?.[0] || t.scope), t.note ? h('span', { class: 'muted small' }, ` ${t.note}`) : null),
              h('div', { class: 'term-side' }, h('span', { class: 'muted small' }, t.createdByUsername ? `@${t.createdByUsername} · ${ago(t.createdAt)}` : 'lista inicial'), h('button', { class: 'btn ghost small danger', onclick: async () => (await ask({ title: `Liberar "${t.term}"`, message: 'Nomes, emails e senhas com esse termo voltam a ser aceitos.', confirm: 'Liberar', danger: true })) && (await act(() => api('DELETE', `/admin/blocklist/${t.id}`), 'Termo liberado.')) && blocklistPage() }, 'Liberar')),
            ),
          )
        : [h('div', { class: 'empty' }, 'Nenhum termo.')]),
    );
  };
  filter.addEventListener('input', draw);
  draw();
  const matches = h('div', {}, h('p', { class: 'muted' }, 'Procurando…'));
  render(
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Termos proibidos'), h('span', { class: 'muted' }, 'Quem tentar usar um desses termos recebe "não é permitido no Line". Maiúsculas, acentos, espaços, pontos e números no lugar de letras não enganam: "H1tl3r" e "h.i.t.l.e.r" batem com "hitler".'))),
    h('div', { class: 'card' }, h('h3', {}, 'Proibir um termo'), h('div', { class: 'term-form' }, term, scope, note, h('button', { class: 'btn primary', onclick: add }, 'Proibir')), h('p', { class: 'muted small', style: 'margin:8px 0 0' }, 'Dica: use a raiz da palavra ("pedofil" pega pedófilo, pedofilia…). Evite termos curtos ou comuns, que pegam nomes inocentes.')),
    h('h2', {}, 'Quem já usa algum termo'),
    matches,
    h('h2', {}, `Lista (${terms.length})`),
    h('div', { class: 'toolbar' }, filter),
    h('div', { class: 'card' }, list),
  );
  let m;
  try {
    m = await api('GET', '/admin/blocklist/matches');
  } catch (e) {
    if (alive(seq)) matches.replaceChildren(h('p', { class: 'error' }, e.message));
    return;
  }
  if (!alive(seq)) return;
  matches.replaceChildren(
    m.users.length || m.servers.length
      ? h(
          'div',
          { class: 'card' },
          m.users.map((u) =>
            h(
              'button',
              { class: 'row-btn', onclick: () => openUser(u.id) },
              who(u),
              h('span', {}, banned(u.bannedUntil) ? h('span', { class: 'pill red' }, 'suspenso') : null, (u.fields || []).map((f) => h('span', { class: 'pill sun' }, f)), h('span', { class: 'muted small' }, ' abrir ficha →')),
            ),
          ),
          m.servers.map((sv) => h('button', { class: 'row-btn', onclick: () => openServer(sv.id) }, h('div', { class: 'who' }, avatar(sv.name, sv.iconUrl, true), h('div', {}, h('b', {}, sv.name), h('span', {}, 'servidor'))), h('span', { class: 'muted small' }, 'abrir ficha →'))),
        )
      : h('div', { class: 'card' }, h('p', { class: 'muted', style: 'margin:0' }, 'Ninguém usa nenhum termo da lista agora.')),
  );
}

boot();

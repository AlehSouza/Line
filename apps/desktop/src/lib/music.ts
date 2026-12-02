'use client';

import type { BotAudio, ClientToServerEvents, MusicControl, MusicState, ServerToClientEvents } from '@line/shared';
import type { Socket } from 'socket.io-client';
import { create } from 'zustand';
import { actions, useLine } from './store';
import { useVoice } from './voice';

// Bot de música ("ouvir junto"): o servidor guarda a fila e a posição; cada app toca o player
// oficial do YouTube (IFrame API) em sincronia. Só toca para quem está no canal de voz.

type LineSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
export type LiveMusic = MusicState & { receivedAt: number };

const VOLUME_KEY = 'line.musicVolume';
const MUTED_KEY = 'line.musicMuted';

function loadVolume() {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(v) && localStorage.getItem(VOLUME_KEY) !== null ? Math.min(100, Math.max(0, v)) : 10;
  } catch {
    return 10;
  }
}

function loadMuted() {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

export const useMusic = create<{ states: Record<string, LiveMusic>; volume: number; muted: boolean }>(() => ({
  states: {},
  volume: typeof window === 'undefined' ? 60 : loadVolume(),
  muted: typeof window === 'undefined' ? false : loadMuted(),
}));

let socket: LineSocket | null = null;

/** Na chamada privada o perfil do agente vem junto com o estado da música. */
function keepBots(list: (MusicState | null)[]) {
  const bots = list.flatMap((m) => (m?.bot ? [m.bot] : []));
  if (bots.length) actions.upsertUsers(bots);
}

export function bindMusicSocket(s: LineSocket) {
  socket = s;
  s.on('music:snapshot', (list) => {
    const now = Date.now();
    keepBots(list);
    useMusic.setState({ states: Object.fromEntries(list.map((m) => [m.channelId, { ...m, receivedAt: now }])) });
  });
  s.on('music:state', ({ channelId, state }) => {
    keepBots([state]);
    useMusic.setState((m) => {
      const states = { ...m.states };
      if (state) states[channelId] = { ...state, receivedAt: Date.now() };
      else delete states[channelId];
      return { states };
    });
  });
  startEngine();
}

export async function syncMusic() {
  const s = socket;
  if (!s?.connected) return;
  const list = await s.timeout(10_000).emitWithAck('music:sync').catch(() => null);
  if (!list || socket !== s) return;
  keepBots(list);
  const now = Date.now();
  useMusic.setState({ states: Object.fromEntries(list.map((m: MusicState) => [m.channelId, { ...m, receivedAt: now }])) });
}

export function musicControl(c: MusicControl) {
  socket?.emit('music:control', c);
}

export function setMusicVolume(v: number) {
  useMusic.setState({ volume: v, muted: false });
  try {
    localStorage.setItem(VOLUME_KEY, String(v));
    localStorage.setItem(MUTED_KEY, '0');
  } catch {
    /* ignora */
  }
  reconcile();
}

/** Silencia a música só para mim (clique direito no bot). */
export function toggleMusicMute() {
  const muted = !useMusic.getState().muted;
  useMusic.setState({ muted });
  try {
    localStorage.setItem(MUTED_KEY, muted ? '1' : '0');
  } catch {
    /* ignora */
  }
  reconcile();
}

/** Para a música do canal de voz em que estou (só quem deu o /play ou quem gerencia o servidor). */
export function stopMusic(channelId: string) {
  musicControl({ channelId, action: 'stop' });
}

/** Posição atual da faixa em ms. */
export function positionOf(m: LiveMusic, now = Date.now()) {
  const p = m.positionMs + (m.paused ? 0 : now - m.receivedAt);
  const d = m.tracks[m.index]?.duration;
  return d ? Math.min(p, d * 1000) : p;
}

export function formatDuration(secs: number | null | undefined) {
  if (secs == null || !Number.isFinite(secs)) return '--:--';
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export const thumbOf = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

// ---------- som da música (fade, transição, abaixar quando alguém fala) ----------

/** Como a música entra e sai, escolhido em Configurações do servidor → Agente. Tudo ligado por padrão. */
export const DEFAULT_BOT_AUDIO: BotAudio = { fade: true, crossfade: true, crossfadeSecs: 6, duck: true };
export const CROSSFADE_MIN = 6;
export const CROSSFADE_MAX = 12;

export function botAudioOf(a: Partial<BotAudio> | undefined | null): BotAudio {
  const secs = Math.round(Number(a?.crossfadeSecs ?? DEFAULT_BOT_AUDIO.crossfadeSecs));
  return {
    fade: a?.fade ?? DEFAULT_BOT_AUDIO.fade,
    crossfade: a?.crossfade ?? DEFAULT_BOT_AUDIO.crossfade,
    crossfadeSecs: Number.isFinite(secs) ? Math.min(CROSSFADE_MAX, Math.max(CROSSFADE_MIN, secs)) : DEFAULT_BOT_AUDIO.crossfadeSecs,
    duck: a?.duck ?? DEFAULT_BOT_AUDIO.duck,
  };
}

/** Segundos de subida no começo da música e de descida no fim (sem transição). */
const FADE_IN_S = 2.5;
const FADE_OUT_S = 3;
/** Pular, parar ou trocar na mão: a música que sai desce rápido em vez de cortar seco. */
const QUICK_OUT_MS = 1200;
/** Quanto sobra da música enquanto alguém fala (0,35 = cerca de um terço do volume). */
const DUCK_LEVEL = 0.35;

let audioCache: { serverId: string; at: number; cfg: BotAudio } | null = null;

/** Configuração do agente do servidor da sessão (lida do perfil dele, com cache curto). */
function audioCfg(serverId: string): BotAudio {
  const now = Date.now();
  if (audioCache && audioCache.serverId === serverId && now - audioCache.at < 2000) return audioCache.cfg;
  const s = useLine.getState();
  const id = Object.keys(s.members[serverId] ?? {}).find((u) => s.users[u]?.bot);
  const cfg = botAudioOf(id ? s.users[id]?.botStyle?.audio : null);
  audioCache = { serverId, at: now, cfg };
  return cfg;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

// ---------- player do YouTube ----------

/*
 * Dois players escondidos: enquanto um toca, o outro fica livre para a próxima música entrar
 * por cima (transição) e a que sai descer o volume sozinha. `active` é o que segue o servidor.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Slot = {
  player: any;
  ready: boolean;
  /** Faixa carregada (uid da fila) e canal. */
  uid: string | null;
  channel: string | null;
  /** Segundos de subida desta faixa (0 = entra no volume cheio). */
  fadeIn: number;
  /** Último volume e mudo aplicados (evita chamar o player à toa). */
  vol: number;
  muted: boolean | null;
  /** Fator de volume aplicado agora (para a que sai descer a partir dele). */
  factor: number;
};

let apiPromise: Promise<any> | null = null;
const slots: Slot[] = [];
let active = 0;
/** Música saindo: desce de `from` até 0 em `len` ms, depois para. */
let outgoing: { slot: number; from: number; start: number; len: number } | null = null;
let reportedDuration: string | null = null;
/** Faixa cujo fim já avisamos antes da hora para a próxima entrar (transição). */
let reportedEarly: string | null = null;
let duck = 1;
let engineStarted = false;
let creating = false;

export function loadApi(): Promise<any> {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve) => {
    const w = window as any;
    if (w.YT?.Player) return resolve(w.YT);
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(w.YT);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.onerror = () => {
      apiPromise = null;
    };
    document.head.appendChild(tag);
  });
  return apiPromise;
}

async function ensurePlayers() {
  if (slots.length || creating) return;
  creating = true;
  try {
    const YT = await loadApi();
    if (slots.length) return;
    for (const i of [0, 1]) {
      const id = `line-music-player-${i}`;
      if (!document.getElementById(id)) {
        const box = document.createElement('div');
        // O player fica fora da vista: só o áudio interessa, a capa aparece no card do Line.
        box.style.cssText = 'position:fixed;left:-10000px;bottom:0;width:320px;height:180px;pointer-events:none;opacity:0;';
        const host = document.createElement('div');
        host.id = id;
        box.appendChild(host);
        document.body.appendChild(box);
      }
      const slot: Slot = { player: null, ready: false, uid: null, channel: null, fadeIn: 0, vol: -1, muted: null, factor: 1 };
      slots.push(slot);
      slot.player = new YT.Player(id, {
        width: 320,
        height: 180,
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, playsinline: 1, rel: 0, fs: 0, iv_load_policy: 3 },
        events: {
          onReady: () => {
            slot.ready = true;
            reconcile();
          },
          onStateChange: (e: any) => {
            // Só o player ativo fala com o servidor; o que está saindo apenas termina.
            if (slots[active] !== slot) {
              if (e.data === 0 && outgoing && slots[outgoing.slot] === slot) finishOutgoing();
              return;
            }
            const st = current();
            if (!st) return;
            const t = st.tracks[st.index];
            if (!t || t.uid !== slot.uid) return;
            if (e.data === 0) socket?.emit('music:report', { channelId: st.channelId, uid: t.uid, kind: 'ended' });
            if (e.data === 1 && t.duration == null && reportedDuration !== t.uid) {
              const d = slot.player.getDuration?.();
              if (d > 0) {
                reportedDuration = t.uid;
                socket?.emit('music:report', { channelId: st.channelId, uid: t.uid, kind: 'duration', duration: d });
              }
            }
          },
          onError: () => {
            if (slots[active] !== slot) return;
            const st = current();
            const t = st?.tracks[st.index];
            if (st && t && t.uid === slot.uid) socket?.emit('music:report', { channelId: st.channelId, uid: t.uid, kind: 'error' });
          },
        },
      });
    }
  } finally {
    creating = false;
  }
}

/** Sessão do canal de voz em que estou (é a que toca para mim). */
function current(): LiveMusic | null {
  const ch = useVoice.getState().channelId;
  return ch ? (useMusic.getState().states[ch] ?? null) : null;
}

function isPlaying(slot: Slot) {
  try {
    const st = slot.player.getPlayerState();
    return st === 1 || st === 3;
  } catch {
    return false;
  }
}

function stopSlot(slot: Slot) {
  try {
    slot.player.stopVideo();
  } catch {
    /* ignora */
  }
  slot.uid = null;
  slot.channel = null;
}

function finishOutgoing() {
  if (!outgoing) return;
  const slot = slots[outgoing.slot];
  outgoing = null;
  if (slot && slots[active] !== slot) stopSlot(slot);
}

/** A faixa do player ativo sai descendo o volume (ou para na hora, sem fade). */
function fadeOutActive(len: number) {
  const slot = slots[active];
  if (!slot?.uid) return;
  finishOutgoing();
  if (len > 0 && isPlaying(slot)) {
    outgoing = { slot: active, from: slot.factor, start: performance.now(), len };
    active = 1 - active;
  } else stopSlot(slot);
}

function reconcile() {
  const st = current();
  const playerSlot = slots[active];
  // Sem sessão, ou fila acabou (o bot fica no canal esperando o próximo /play): silêncio.
  if (!st || !st.tracks[st.index]) {
    if (playerSlot?.ready && playerSlot.uid) {
      // Pararam no meio: desce rápido. Fila acabou: a música já desceu no próprio fim.
      const cfg = st ? audioCfg(st.serverId) : DEFAULT_BOT_AUDIO;
      fadeOutActive(cfg.fade ? QUICK_OUT_MS : 0);
    }
    return;
  }
  if (!slots.length) {
    void ensurePlayers();
    return;
  }
  const t = st.tracks[st.index];
  if (!t) return;
  const cfg = audioCfg(st.serverId);
  let slot = slots[active];
  if (!slot?.ready) return;
  const pos = positionOf(st) / 1000;
  try {
    if (slot.uid !== t.uid || slot.channel !== st.channelId) {
      let fadeIn = cfg.fade ? FADE_IN_S : 0;
      const other = slots[1 - active];
      if (slot.uid && slot.channel === st.channelId && isPlaying(slot) && other?.ready) {
        // Troca de faixa com a anterior ainda tocando: ela sai descendo enquanto a nova entra.
        let remaining = Infinity;
        try {
          remaining = (slot.player.getDuration?.() ?? 0) - (slot.player.getCurrentTime?.() ?? 0);
        } catch {
          /* ignora */
        }
        const auto = cfg.crossfade && remaining > 0 && remaining <= cfg.crossfadeSecs + 3;
        if (auto) fadeIn = cfg.crossfadeSecs;
        fadeOutActive(auto ? Math.min(cfg.crossfadeSecs, remaining) * 1000 : cfg.fade ? QUICK_OUT_MS : 0);
        if (slots[active] === slot) active = 1 - active;
      } else if (slot.uid) {
        stopSlot(slot);
      }
      slot = slots[active];
      if (outgoing && outgoing.slot === active) finishOutgoing();
      slot.uid = t.uid;
      slot.channel = st.channelId;
      slot.fadeIn = fadeIn;
      // Entra do zero quando vai subir; quem chega no meio da faixa já ouve no volume certo.
      slot.factor = fadeIn > 0 ? clamp01(pos / fadeIn) : 1;
      applyVolume(slot, slot.factor * duck);
      if (st.paused) slot.player.cueVideoById({ videoId: t.videoId, startSeconds: pos });
      else slot.player.loadVideoById({ videoId: t.videoId, startSeconds: pos });
      return;
    }
    const state = slot.player.getPlayerState();
    if (st.paused) {
      if (state === 1 || state === 3) slot.player.pauseVideo();
      finishOutgoing();
      return;
    }
    // Acabou: o servidor passa para a próxima (a não ser que tenham voltado para o começo).
    if (state === 0 && (!t.duration || pos >= t.duration - 3)) return;
    if (state !== 1 && state !== 3) slot.player.playVideo();
    const now = slot.player.getCurrentTime?.() ?? 0;
    if (Math.abs(now - pos) > 2.5) slot.player.seekTo(pos, true);
  } catch {
    /* player ainda carregando */
  }
}

/** Volume final no player (0 a 100 do YouTube), já com o volume e o mudo da pessoa. */
function applyVolume(slot: Slot, factor: number) {
  const { deafened } = useVoice.getState();
  const { volume, muted } = useMusic.getState();
  const silent = deafened || muted;
  try {
    if (silent !== slot.muted) {
      if (silent) slot.player.mute();
      else slot.player.unMute();
      slot.muted = silent;
    }
    const v = Math.round(volume * clamp01(factor));
    if (!silent && v !== slot.vol) {
      slot.player.setVolume(v);
      slot.vol = v;
    }
  } catch {
    /* player ainda carregando */
  }
}

/** Alguém da chamada (fora eu e o agente) falando agora. */
function othersSpeaking() {
  const me = useLine.getState().me?.id;
  const speaking = useVoice.getState().speaking;
  for (const id in speaking) if (speaking[id] && id !== me) return true;
  return false;
}

/** A cada 100 ms: sobe/desce o volume (fade, transição, fala) e avisa o fim antes da hora para a próxima entrar. */
function tick() {
  if (!slots.length) return;
  const st = current();
  const cfg = st ? audioCfg(st.serverId) : DEFAULT_BOT_AUDIO;
  // Abaixar quando alguém fala: desce rápido (~0,3 s) e volta devagar (~1 s), sem "bombear".
  const target = cfg.duck && othersSpeaking() ? DUCK_LEVEL : 1;
  duck = target < duck ? Math.max(target, duck - 0.22) : Math.min(target, duck + 0.07);

  if (outgoing) {
    const slot = slots[outgoing.slot];
    const k = (performance.now() - outgoing.start) / outgoing.len;
    if (!slot || k >= 1) finishOutgoing();
    else applyVolume(slot, outgoing.from * (1 - k) * duck);
  }

  const slot = slots[active];
  const t = st?.tracks[st.index];
  if (!st || !t || !slot?.ready || slot.uid !== t.uid) return;
  const pos = positionOf(st) / 1000;
  let dur = t.duration ?? 0;
  if (!dur) {
    try {
      dur = slot.player.getDuration?.() ?? 0;
    } catch {
      dur = 0;
    }
  }
  let factor = slot.fadeIn > 0 ? clamp01(pos / slot.fadeIn) : 1;
  if (cfg.fade && dur > FADE_OUT_S * 2) factor = Math.min(factor, clamp01((dur - pos) / FADE_OUT_S));
  slot.factor = factor;
  applyVolume(slot, factor * duck);

  // Transição: faltando os segundos escolhidos, avisa o fim para o servidor já trocar para a próxima;
  // esta continua tocando e desce enquanto a próxima sobe (todo mundo da chamada troca junto).
  const next = st.tracks[st.index + 1];
  if (
    cfg.crossfade &&
    next &&
    !st.paused &&
    dur > cfg.crossfadeSecs * 2 + 5 &&
    pos >= dur - cfg.crossfadeSecs &&
    reportedEarly !== t.uid &&
    isPlaying(slot)
  ) {
    reportedEarly = t.uid;
    socket?.emit('music:report', { channelId: st.channelId, uid: t.uid, kind: 'ended' });
  }
}

function startEngine() {
  if (engineStarted || typeof window === 'undefined') return;
  engineStarted = true;
  useMusic.subscribe(reconcile);
  useVoice.subscribe((v, prev) => {
    if (v.channelId !== prev.channelId || v.deafened !== prev.deafened) reconcile();
  });
  setInterval(reconcile, 4000);
  setInterval(tick, 100);
}

/** Status do canal que o agente usa quando ninguém definiu um: "▶️ {musica}" por padrão. */
export const DEFAULT_NOW_PLAYING = '▶️ {musica}';

/** Troca {musica} e {artista} no formato escolhido nas configurações do agente. */
export function formatNowPlaying(format: string, title: string, author: string) {
  return format.replace(/\{musica\}/gi, title).replace(/\{artista\}/gi, author).trim();
}

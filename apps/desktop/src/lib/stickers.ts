"use client";

// Figurinhas de cada servidor, no modelo do WhatsApp: paradas, animadas e, nas duas, com
// um áudio curto opcional que toca quando alguém clica nela.
//
// A figurinha vai no chat como uma mensagem com este marcador (o resto é para quem lê sem
// o app novo, prévias e notificações):
//   [[figurinha:<id>]] Figurinha: <nome>

import type { ClientToServerEvents, ServerToClientEvents } from "@line/shared";
import type { Socket } from "socket.io-client";
import { create } from "zustand";
import { apiRequest, fileUrl } from "./api";

type LineSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface Sticker {
  id: string;
  serverId: string;
  serverName: string;
  name: string;
  emoji: string;
  animated: boolean;
  /** Animada feita a partir de um vídeo (toca como vídeo mudo em loop). */
  video?: boolean;
  url: string;
  audioUrl: string | null;
  audioDuration: number;
  userId: string | null;
  createdAt: string;
}

export const MAX_STICKERS = 60;
export const MAX_STICKER_AUDIO_SECONDS = 10;
/** Trecho máximo de vídeo que vira figurinha animada. */
export const MAX_STICKER_VIDEO_SECONDS = 8;

/** A figurinha é um vídeo curto? */
export const isVideoSticker = (s: Pick<Sticker, "url"> & { video?: boolean }) =>
  s.video ?? /\.(webm|mp4)$/i.test(s.url);
/** A mensagem com figurinha pede o app novo para aparecer. */
export const STICKER_FEATURE = "sticker";

const enc = encodeURIComponent;

export const stickerApi = {
  mine: () => apiRequest<Sticker[]>("GET", "/stickers"),
  one: (id: string) => apiRequest<Sticker>("GET", `/stickers/${enc(id)}`),
  create: (
    serverId: string,
    input: { imageId: string; audioId?: string | null; name: string; emoji: string },
  ) => apiRequest<Sticker>("POST", `/servers/${enc(serverId)}/stickers`, input),
  update: (serverId: string, id: string, input: { name: string; emoji: string }) =>
    apiRequest<Sticker>("PATCH", `/servers/${enc(serverId)}/stickers/${enc(id)}`, input),
  remove: (serverId: string, id: string) =>
    apiRequest<void>("DELETE", `/servers/${enc(serverId)}/stickers/${enc(id)}`),
};

// ---------- marcador na mensagem ----------

const STICKER_RE = /^\[\[figurinha:([\w-]+)\]\][^\n]*$/;

export function stickerContent(s: Pick<Sticker, "id" | "name">): string {
  return `[[figurinha:${s.id}]] Figurinha: ${s.name}`;
}

/** Id da figurinha, se a mensagem for só uma figurinha. */
export function stickerFromContent(content: string): string | null {
  return STICKER_RE.exec(content.trim())?.[1] ?? null;
}

/** Tipo da figurinha como aparece para a pessoa. */
export function stickerKind(s: { animated: boolean; audioUrl?: string | null; hasAudio?: boolean }): string {
  const audio = s.hasAudio ?? !!s.audioUrl;
  return `${s.animated ? "Animada" : "Parada"}${audio ? " com áudio" : ""}`;
}

// ---------- estado ----------

const RECENTS_KEY = "line:figurinhas-recentes";

function loadRecents(): string[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x) => typeof x === "string").slice(0, 24) : [];
  } catch {
    return [];
  }
}

interface StickersStore {
  /** Figurinhas dos servidores de que a pessoa participa. */
  stickers: Sticker[];
  loaded: boolean;
  /** Figurinhas vistas no chat (null = não existe mais). */
  byId: Record<string, Sticker | null>;
  recents: string[];
  /** Figurinha com o áudio tocando agora (id da mensagem ou da figurinha). */
  playing: string | null;
}

export const useStickers = create<StickersStore>(() => ({
  stickers: [],
  loaded: false,
  byId: {},
  recents: typeof window !== "undefined" ? loadRecents() : [],
  playing: null,
}));
const set = useStickers.setState;
const get = useStickers.getState;

let loading: Promise<void> | null = null;

export function loadStickers(force = false) {
  if (loading && !force) return loading;
  loading = stickerApi
    .mine()
    .then((stickers) =>
      set((s) => {
        const byId = { ...s.byId };
        for (const x of stickers) byId[x.id] = x;
        return { stickers, loaded: true, byId };
      }),
    )
    .catch(() => {
      loading = null;
      set({ loaded: true });
    });
  return loading;
}

const fetching = new Map<string, Promise<void>>();

/** Busca os dados de uma figurinha que apareceu no chat (uma vez só por id). */
export function ensureSticker(id: string) {
  if (id in get().byId || fetching.has(id)) return;
  const p = stickerApi
    .one(id)
    .then((s) => set((st) => ({ byId: { ...st.byId, [id]: s } })))
    .catch((e: { status?: number }) => {
      if (e?.status === 404) set((st) => ({ byId: { ...st.byId, [id]: null } }));
    })
    .finally(() => fetching.delete(id));
  fetching.set(id, p);
}

export function rememberSticker(s: Sticker) {
  const recents = [s.id, ...get().recents.filter((x) => x !== s.id)].slice(0, 24);
  set({ recents });
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(recents));
  } catch {
    /* sem localStorage */
  }
}

/** Atualiza a lista quando alguém do servidor envia, muda ou exclui uma figurinha. */
export function bindStickersSocket(s: LineSocket) {
  s.on("stickers:update", ({ serverId }) => {
    const before = get().stickers.filter((x) => x.serverId === serverId).map((x) => x.id);
    void loadStickers(true).then(() => {
      const now = new Set(get().stickers.map((x) => x.id));
      const gone = before.filter((id) => !now.has(id));
      if (gone.length)
        set((st) => {
          const byId = { ...st.byId };
          for (const id of gone) byId[id] = null;
          return { byId };
        });
    });
  });
}

// ---------- áudio ----------

let audio: HTMLAudioElement | null = null;

/** Quanto do áudio da figurinha que está tocando já foi (0 a 1). */
export function stickerAudioProgress(): number {
  const a = audio;
  if (!a || !Number.isFinite(a.duration) || !a.duration) return 0;
  return Math.min(1, a.currentTime / a.duration);
}

/** Toca (ou para, se já estiver tocando) o áudio de uma figurinha. */
export function toggleStickerAudio(key: string, url: string) {
  const playing = get().playing;
  audio?.pause();
  audio = null;
  if (playing === key) {
    set({ playing: null });
    return;
  }
  const a = new Audio(fileUrl(url));
  audio = a;
  a.volume = 0.8;
  const done = () => {
    if (audio === a) {
      audio = null;
      set({ playing: null });
    }
  };
  a.onended = done;
  a.onerror = done;
  set({ playing: key });
  void a.play().catch(done);
}

// ---------- preparar arquivos ----------

/** A imagem tem mais de um quadro? (GIF, WebP ou PNG animados.) */
export async function isAnimatedImage(file: Blob): Promise<boolean> {
  const b = new Uint8Array(await file.arrayBuffer());
  const has = (needle: number[], from = 0, to = b.length) => {
    for (let i = from; i <= Math.min(to, b.length) - needle.length; i++) {
      let ok = true;
      for (let j = 0; j < needle.length; j++)
        if (b[i + j] !== needle[j]) {
          ok = false;
          break;
        }
      if (ok) return true;
    }
    return false;
  };
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const starts = (s: number[]) => s.every((v, i) => b[i] === v);
  if (starts(ascii("GIF8"))) {
    let frames = 0;
    for (let i = 0; i < b.length - 2; i++)
      if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04 && ++frames > 1) return true;
    return false;
  }
  if (starts(ascii("RIFF")) && has(ascii("WEBP"), 8, 12)) return has(ascii("ANIM"));
  if (starts([0x89, 0x50, 0x4e, 0x47])) return has(ascii("acTL"), 0, 4096);
  return false;
}

/** Figurinha parada: cabe em 512×512 e vira WebP (mantém o fundo transparente). */
export async function staticSticker(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.9));
    if (out && out.type === "image/webp") return out;
    const png = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    return png ?? file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Trecho do áudio em mono 24 kHz (fica leve para tocar na hora). */
export async function resampleAudio(buf: AudioBuffer, start: number, end: number): Promise<AudioBuffer> {
  const rate = 24000;
  const len = Math.max(1, Math.ceil((end - start) * rate));
  const ctx = new OfflineAudioContext(1, len, rate);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start(0, start, end - start);
  return ctx.startRendering();
}

/** Abre um vídeo do computador e devolve o elemento pronto (ou erro se o formato não abre aqui). */
export function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.onloadeddata = () => (v.videoWidth ? resolve(v) : reject(new Error("sem imagem")));
    v.onerror = () => reject(new Error("formato"));
    v.src = url;
  });
}

/**
 * Grava o trecho [start, start + len] do vídeo como um vídeo curto, mudo e leve (até 512 px),
 * que toca em loop como figurinha animada. Leva o tempo do próprio trecho.
 */
export async function videoToSticker(
  url: string,
  start: number,
  len: number,
  crop?: { x: number; y: number; size: number },
): Promise<Blob> {
  const v = await loadVideo(url);
  // Com área quadrada: só ela entra, em até 512×512. Sem: o quadro inteiro em até 512 px.
  const sw = crop ? crop.size : v.videoWidth;
  const sh = crop ? crop.size : v.videoHeight;
  const sx = crop ? crop.x : 0;
  const sy = crop ? crop.y : 0;
  const scale = Math.min(1, 512 / Math.max(sw, sh));
  const w = Math.max(2, Math.round((sw * scale) / 2) * 2);
  const h = Math.max(2, Math.round((sh * scale) / 2) * 2);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const mime =
    ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].find((m) =>
      MediaRecorder.isTypeSupported(m),
    ) ?? "";
  await new Promise<void>((r) => {
    v.onseeked = () => r();
    v.currentTime = start;
  });
  ctx.drawImage(v, sx, sy, sw, sh, 0, 0, w, h);
  const stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 1_200_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<void>((r) => (rec.onstop = () => r()));
  rec.start();
  await v.play();
  await new Promise<void>((r) => {
    const draw = () => {
      ctx.drawImage(v, sx, sy, sw, sh, 0, 0, w, h);
      if (v.ended || v.currentTime >= start + len) return r();
      requestAnimationFrame(draw);
    };
    draw();
  });
  v.pause();
  rec.stop();
  await done;
  stream.getTracks().forEach((t) => t.stop());
  v.removeAttribute("src");
  v.load();
  return new Blob(chunks, { type: (mime || rec.mimeType || "video/webm").split(";")[0] });
}

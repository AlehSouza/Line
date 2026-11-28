'use client';

import type { ImageSegmenter } from '@mediapipe/tasks-vision';

/**
 * Efeitos da câmera (desfoque e plano de fundo), parecidos com os do Google Meet.
 * Tudo roda no computador de quem liga a câmera: um modelo pequeno separa a pessoa do fundo a cada
 * quadro, o fundo é desfocado ou trocado e a imagem já pronta vai para a chamada.
 * Arquivos: /effects/selfie_segmenter_landscape.tflite (modelo) e /effects/wasm (copiados do pacote
 * por scripts/copy-noise.mjs). Fundos prontos em /effects/bg.
 */

/** 'none', 'blur-light', 'blur' ou 'img:<id>' (fundo pronto ou um dos seus). */
export type CameraEffect = 'none' | 'blur-light' | 'blur' | `img:${string}`;

export interface CameraBackground {
  id: string;
  name: string;
  src: string;
}

const preset = (group: string, file: string, count: number, name: string): CameraBackground[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${group}-${i + 1}`, name: `${name} ${i + 1}`, src: `/effects/bg/${file}-${i + 1}.jpg` }));

/** Sugestões de fundo (fotos de bancos de imagem gratuitos, créditos em /effects/bg/CREDITOS.md). */
export const PRO_BACKGROUNDS = preset('pro', 'escritorio', 6, 'Escritório');
export const NATURE_BACKGROUNDS = preset('nat', 'natureza', 6, 'Natureza');

// ---------- fundos pessoais (até 6, ficam só neste aparelho) ----------

export const MAX_PERSONAL = 6;
const PERSONAL_KEY = 'line.cameraBackgrounds';

export function loadPersonalBackgrounds(): CameraBackground[] {
  try {
    const list = JSON.parse(localStorage.getItem(PERSONAL_KEY) ?? '[]') as { id: string; data: string }[];
    return list.map((b, i) => ({ id: b.id, name: `Seu fundo ${i + 1}`, src: b.data }));
  } catch {
    return [];
  }
}

function savePersonal(list: CameraBackground[]) {
  localStorage.setItem(PERSONAL_KEY, JSON.stringify(list.map((b) => ({ id: b.id, data: b.src }))));
}

/** Reduz a imagem para 1280x720 (cobrindo, sem esticar) e guarda. Devolve a lista nova ou um erro. */
export async function addPersonalBackground(file: File): Promise<CameraBackground[] | string> {
  const list = loadPersonalBackgrounds();
  if (list.length >= MAX_PERSONAL) return `Você já tem ${MAX_PERSONAL} fundos. Remova um para adicionar outro.`;
  if (!file.type.startsWith('image/')) return 'Escolha um arquivo de imagem.';
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return 'Não deu para abrir essa imagem.';
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d')!;
  drawCover(ctx, bitmap, bitmap.width, bitmap.height, 1280, 720);
  bitmap.close();
  const next = [...list, { id: `me-${Date.now().toString(36)}`, name: '', src: canvas.toDataURL('image/jpeg', 0.85) }];
  try {
    savePersonal(next);
  } catch {
    return 'Não deu para salvar a imagem neste aparelho. Remova um fundo e tente de novo.';
  }
  return loadPersonalBackgrounds();
}

export function removePersonalBackground(id: string): CameraBackground[] {
  const next = loadPersonalBackgrounds().filter((b) => b.id !== id);
  try {
    savePersonal(next);
  } catch {}
  return loadPersonalBackgrounds();
}

/** Endereço da imagem de um efeito 'img:<id>' (null se o fundo não existe mais). */
export function backgroundSrc(effect: CameraEffect): string | null {
  if (!effect.startsWith('img:')) return null;
  const id = effect.slice(4);
  return [...PRO_BACKGROUNDS, ...NATURE_BACKGROUNDS, ...loadPersonalBackgrounds()].find((b) => b.id === id)?.src ?? null;
}

// ---------- recorte da pessoa ----------

let segmenter: Promise<ImageSegmenter> | null = null;
/** O modelo pede tempos sempre crescentes, mesmo com a prévia e a chamada usando o mesmo. */
let lastTs = 0;

function loadSegmenter() {
  segmenter ??= (async () => {
    const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks('/effects/wasm');
    const create = (delegate: 'GPU' | 'CPU') =>
      ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/effects/selfie_segmenter_landscape.tflite', delegate },
        runningMode: 'VIDEO',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    // Placa de vídeo primeiro; sem ela (ou com driver ruim), o processador.
    try {
      return await create('GPU');
    } catch {
      return await create('CPU');
    }
  })().catch((err) => {
    segmenter = null;
    throw err;
  });
  return segmenter;
}

function drawCover(ctx: CanvasRenderingContext2D, img: CanvasImageSource, iw: number, ih: number, w: number, h: number) {
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

// O modelo trabalha em 256x144; a máscara volta nesse tamanho e é ampliada com borda suave.
const MW = 256;
const MH = 144;

/**
 * Pega a trilha crua da câmera e devolve `output`, uma trilha com o efeito aplicado. A fonte pode
 * ser trocada (outra câmera) e o efeito mudado sem trocar a trilha de saída.
 */
export class CameraFx {
  readonly output: MediaStreamTrack;
  private video = document.createElement('video');
  private out = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private person = document.createElement('canvas');
  private pctx: CanvasRenderingContext2D;
  private small = document.createElement('canvas');
  private sctx: CanvasRenderingContext2D;
  private mask = document.createElement('canvas');
  private mctx: CanvasRenderingContext2D;
  private maskData: ImageData;
  private prev: Float32Array | null = null;
  private seg: ImageSegmenter | null = null;
  private bg: HTMLImageElement | null = null;
  private effect: CameraEffect;
  private running = true;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** O modelo não abriu: passa a imagem sem efeito. */
  failed = false;

  constructor(source: MediaStreamTrack, effect: CameraEffect) {
    this.effect = effect;
    const s = source.getSettings();
    this.out.width = s.width ?? 1280;
    this.out.height = s.height ?? 720;
    this.ctx = this.out.getContext('2d')!;
    this.pctx = this.person.getContext('2d')!;
    this.small.width = this.mask.width = MW;
    this.small.height = this.mask.height = MH;
    this.sctx = this.small.getContext('2d', { willReadFrequently: false })!;
    this.mctx = this.mask.getContext('2d')!;
    this.maskData = this.mctx.createImageData(MW, MH);
    // Canal de cor branco; só o alfa muda a cada quadro.
    for (let i = 0; i < this.maskData.data.length; i += 4) this.maskData.data[i] = this.maskData.data[i + 1] = this.maskData.data[i + 2] = 255;
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, this.out.width, this.out.height);
    this.output = this.out.captureStream().getVideoTracks()[0];
    this.video.muted = true;
    this.video.playsInline = true;
    this.setSource(source);
    this.setEffect(effect);
    void loadSegmenter()
      .then((seg) => {
        this.seg = seg;
      })
      .catch(() => {
        this.failed = true;
      });
    this.schedule();
  }

  setSource(track: MediaStreamTrack) {
    this.video.srcObject = new MediaStream([track]);
    void this.video.play().catch(() => {});
    this.prev = null;
  }

  setEffect(effect: CameraEffect) {
    this.effect = effect;
    const src = backgroundSrc(effect);
    if (!src) {
      this.bg = null;
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    img.onload = () => {
      if (this.effect === effect) this.bg = img;
    };
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.output.stop();
    this.video.srcObject = null;
  }

  /** Um quadro por quadro da câmera; com a janela escondida (sem desenho na tela), por relógio. */
  private schedule() {
    if (!this.running) return;
    const v = this.video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
    if (!document.hidden && v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => this.frame());
    else this.timer = setTimeout(() => this.frame(), 1000 / 30);
  }

  private frame() {
    if (!this.running) return;
    try {
      this.render();
    } catch {
      // um quadro ruim não derruba a câmera
    }
    this.schedule();
  }

  private render() {
    const v = this.video;
    const w = v.videoWidth;
    const h = v.videoHeight;
    if (!w || !h || v.readyState < 2) return;
    if (this.out.width !== w || this.out.height !== h) {
      this.out.width = w;
      this.out.height = h;
    }
    if (this.person.width !== w || this.person.height !== h) {
      this.person.width = w;
      this.person.height = h;
    }
    const ctx = this.ctx;
    const imgEffect = this.effect.startsWith('img:');
    if (this.effect === 'none' || !this.seg || (imgEffect && !this.bg)) {
      ctx.filter = 'none';
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(v, 0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      return;
    }

    // 1. Máscara da pessoa (0 = fundo, 1 = pessoa), suavizada com o quadro anterior para não tremer.
    this.sctx.drawImage(v, 0, 0, MW, MH);
    lastTs = Math.max(lastTs + 1, performance.now());
    let got = false;
    this.seg.segmentForVideo(this.small, lastTs, (result) => {
      const m = result.confidenceMasks?.[0];
      if (!m) return;
      const conf = m.getAsFloat32Array();
      const prev = this.prev && this.prev.length === conf.length ? this.prev : null;
      const next = prev ?? new Float32Array(conf.length);
      const data = this.maskData.data;
      for (let i = 0; i < conf.length; i++) {
        const c = prev ? prev[i] * 0.4 + conf[i] * 0.6 : conf[i];
        next[i] = c;
        // Aperta a transição (0,25 a 0,75) para a borda não virar um halo largo.
        let a = (c - 0.25) / 0.5;
        a = a < 0 ? 0 : a > 1 ? 1 : a;
        data[i * 4 + 3] = a * a * (3 - 2 * a) * 255;
      }
      this.prev = next;
      got = true;
    });
    if (got) this.mctx.putImageData(this.maskData, 0, 0);

    // 2. Pessoa recortada, com a borda da máscara levemente desfocada.
    const p = this.pctx;
    p.globalCompositeOperation = 'copy';
    p.filter = 'none';
    p.drawImage(v, 0, 0, w, h);
    p.globalCompositeOperation = 'destination-in';
    p.filter = `blur(${Math.max(1, Math.round(w / 640))}px)`;
    p.drawImage(this.mask, 0, 0, w, h);
    p.filter = 'none';
    p.globalCompositeOperation = 'source-over';

    // 3. Fundo: desfocado (leve ou forte) ou a imagem escolhida, cobrindo o quadro.
    ctx.globalCompositeOperation = 'copy';
    if (imgEffect && this.bg) {
      ctx.filter = 'none';
      drawCover(ctx, this.bg, this.bg.naturalWidth, this.bg.naturalHeight, w, h);
    } else {
      const r = Math.round(w / (this.effect === 'blur-light' ? 180 : 70));
      ctx.filter = `blur(${r}px)`;
      // Desenha um pouco maior: o desfoque clareia as beiradas da imagem.
      ctx.drawImage(v, -2 * r, -2 * r, w + 4 * r, h + 4 * r);
      ctx.filter = 'none';
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.person, 0, 0);
  }
}

/** Já começa a baixar o modelo (ex.: ao abrir os efeitos), para o primeiro uso ser rápido. */
export function preloadCameraFx(): Promise<boolean> {
  return loadSegmenter().then(
    () => true,
    () => false,
  );
}

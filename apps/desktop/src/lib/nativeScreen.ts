'use client';

/**
 * Transmissão de tela capturada pelo Rust (app do Windows, seletor próprio do Line).
 *
 * O Rust escreve cada quadro numa memória compartilhada com a página (SharedBuffer do WebView2)
 * e avisa por `chrome.webview` qual espaço foi preenchido. Aqui cada quadro vira um VideoFrame
 * numa trilha gerada (MediaStreamTrackGenerator), que o WebRTC trata como uma tela qualquer.
 * O áudio (do app escolhido, ou do sistema sem o Line) chega em blocos e vira outra trilha.
 */

export interface ScreenSource {
  id: string;
  name: string;
  isScreen: boolean;
  thumbnail: string;
}

interface WebviewMessageEvent {
  data: unknown;
}
interface SharedBufferEvent {
  additionalData: unknown;
  getBuffer(): ArrayBuffer;
}
interface ChromeWebview {
  addEventListener(type: 'message', fn: (e: WebviewMessageEvent) => void): void;
  addEventListener(type: 'sharedbufferreceived', fn: (e: SharedBufferEvent) => void): void;
  removeEventListener(type: string, fn: (e: never) => void): void;
  releaseBuffer?(buffer: ArrayBuffer): void;
}
type Generator = MediaStreamTrack & { writable: WritableStream };
type GeneratorCtor = new (init: { kind: 'video' | 'audio' }) => Generator;

function webview(): ChromeWebview | undefined {
  return (window as unknown as { chrome?: { webview?: ChromeWebview } }).chrome?.webview;
}

function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke: (c: string, a?: unknown) => Promise<T> } }).__TAURI_INTERNALS__;
  if (!internals) return Promise.reject(new Error('indisponível'));
  return internals.invoke(cmd, args);
}

/**
 * Seletor próprio: apps do Windows (WebView2), do macOS (WKWebView) e do Linux no X11 (WebKitGTK).
 * Web e Linux no Wayland usam o do navegador/sistema.
 */
export function hasNativeScreen() {
  if (typeof window === 'undefined' || !window.line?.isDesktop) return false;
  if (window.line.platform === 'win32') return !!webview() && 'MediaStreamTrackGenerator' in window && 'VideoFrame' in window;
  const socket = 'VideoFrame' in window && 'captureStream' in HTMLCanvasElement.prototype;
  if (window.line.platform === 'darwin') return socket;
  // Linux: o getDisplayMedia do WebKitGTK depende do portal, que só existe no Wayland.
  if (window.line.platform === 'linux') return !!window.line.nativeScreen && socket;
  return false;
}

/** Lista janelas e telas. Rejeita com a mensagem do sistema (ex.: falta permissão no macOS). */
export function listScreenSources(): Promise<ScreenSource[]> {
  return invoke<ScreenSource[]>('screen_sources').then((list) => list ?? []);
}

export interface NativeScreen {
  stream: MediaStream;
  /** Tamanho real da fonte (para reduzir até a resolução escolhida no envio). */
  width: number;
  height: number;
  /** keepCapture: só solta esta captura, sem parar a do Rust (que já trocou para outra fonte). */
  stop: (keepCapture?: boolean) => void;
  /** O Rust já manda os quadros na resolução escolhida (reduzidos pela placa de vídeo): o envio não precisa reduzir. */
  scaledAtSource?: () => boolean;
  /** Desde quando a imagem está em "Transmissão pausada" (janela minimizada ou fechada), ou null. */
  pausedSince: () => number | null;
}

/**
 * Relógio dos quadros entre capturas. Cada captura nova do Rust recomeça o tempo do zero; ao trocar
 * a fonte ou a qualidade no meio, os quadros "voltavam no tempo" para o WebRTC e quem assistia via
 * a imagem travar e engasgar. Cada captura continua a partir do último quadro enviado.
 */
let frameClock = 0;
function frameTimeline() {
  let offset: number | null = null;
  return (ts: number) => {
    if (offset === null) offset = frameClock + 20_000 - ts;
    let out = ts + offset;
    // Nunca volta no tempo (ex.: o primeiro quadro real depois dos de "pausada", que andam pelo
    // relógio da página): empurra este e os próximos para depois do último enviado.
    if (out <= frameClock) {
      offset += frameClock + 1 - out;
      out = frameClock + 1;
    }
    frameClock = out;
    return out;
  };
}

/** Marca um quadro gerado na página (pausa, redimensionado) no mesmo relógio, sempre para frente. */
function nextClock(ts: number) {
  const out = Math.max(Math.round(ts), frameClock + 1);
  frameClock = out;
  return out;
}

/** Quanto tempo um tamanho novo de janela precisa durar até a transmissão mudar de tamanho. */
const RESIZE_SETTLE_MS = 600;

/** Começa a capturar a fonte e só resolve quando chega o primeiro quadro. */
export async function startNativeScreen(
  id: string,
  opts: { fps: number; audio: boolean; height: number; width?: number; onEnded: () => void },
): Promise<NativeScreen> {
  if (window.line?.platform === 'darwin' || window.line?.platform === 'linux') return startSocketScreen(id, opts);
  const wv = webview()!;
  const Gen = (window as unknown as { MediaStreamTrackGenerator: GeneratorCtor }).MediaStreamTrackGenerator;
  const video = new Gen({ kind: 'video' });
  const videoWriter = video.writable.getWriter();
  const audio = opts.audio ? new Gen({ kind: 'audio' }) : null;
  const audioWriter = audio?.writable.getWriter();

  const timeline = frameTimeline();
  let session = 0;
  let buffer: ArrayBuffer | null = null;
  let layout = { header: 64, slotSize: 0 };
  let stopped = false;
  // Último quadro veio pronto da placa de vídeo (NV12 na resolução escolhida).
  let scaled = false;
  let first: ((size: { w: number; h: number }) => void) | null = null;
  const firstFrame = new Promise<{ w: number; h: number }>((resolve) => (first = resolve));

  // Janela minimizada (alt+tab num jogo em tela cheia): o Windows manda quadros minúsculos e pretos,
  // que esticavam o quadro de quem assiste. No lugar, manda "Transmissão pausada" no tamanho de antes.
  let last: { w: number; h: number; ts: number; at: number } | null = null;
  let pauseTimer: ReturnType<typeof setInterval> | null = null;
  let resizeSince: number | null = null;
  let fitCanvas: OffscreenCanvas | null = null;
  let fitCtx: OffscreenCanvasRenderingContext2D | null = null;
  const fitFrame = (src: VideoFrame, w: number, h: number, timestamp: number) => {
    if (!fitCanvas || fitCanvas.width !== w || fitCanvas.height !== h) {
      fitCanvas = new OffscreenCanvas(w, h);
      fitCtx = fitCanvas.getContext('2d', { alpha: false });
    }
    const ctx = fitCtx!;
    const scale = Math.min(w / src.displayWidth, h / src.displayHeight);
    const dw = Math.round(src.displayWidth * scale);
    const dh = Math.round(src.displayHeight * scale);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, Math.round((w - dw) / 2), Math.round((h - dh) / 2), dw, dh);
    return new VideoFrame(fitCanvas, { timestamp });
  };
  let pausedCanvas: OffscreenCanvas | null = null;
  // A fonte do app (Geist) só carrega quando algo a usa: garante antes de desenhar e redesenha quando chegar.
  if (typeof document !== 'undefined' && document.fonts && !document.fonts.check('500 16px Geist')) {
    void Promise.all([document.fonts.load('500 16px Geist'), document.fonts.load('400 16px Geist')])
      .catch(() => {})
      .then(() => (pausedCanvas = null));
  }
  const drawPaused = (w: number, h: number) => {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const u = Math.min(w, h * (16 / 9)) / 100; // 1% da largura útil (16:9)
    const cx = w / 2;
    const cy = h / 2;
    // Fundo escuro com um brilho suave no centro.
    ctx.fillStyle = '#0e0e11';
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.55);
    glow.addColorStop(0, 'rgba(255,255,255,0.045)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    // Ícone: monitor com um pause no canto superior direito, recortado do monitor para parecer um ícone só.
    const sw = u * 7.2; // tela do monitor
    const sh = u * 4.7;
    const iy = cy - u * 3.4; // centro da tela do monitor
    const lw = Math.max(2, u * 0.42);
    const icon = new OffscreenCanvas(w, h);
    const ic = icon.getContext('2d');
    if (ic) {
      ic.strokeStyle = '#e4e4e7';
      ic.lineWidth = lw;
      ic.lineCap = 'round';
      ic.lineJoin = 'round';
      ic.beginPath();
      ic.roundRect(cx - sw / 2, iy - sh / 2, sw, sh, u * 0.7);
      ic.stroke();
      // Pé do monitor.
      const neckTop = iy + sh / 2;
      const neckBottom = neckTop + u * 1.1;
      ic.beginPath();
      ic.moveTo(cx, neckTop);
      ic.lineTo(cx, neckBottom);
      ic.moveTo(cx - u * 1.6, neckBottom);
      ic.lineTo(cx + u * 1.6, neckBottom);
      ic.stroke();
      // Recorte em volta do pause (fica da cor do fundo, sem emenda).
      const px = cx + sw / 2 - u * 0.2;
      const py = iy - sh / 2 + u * 0.2;
      ic.globalCompositeOperation = 'destination-out';
      ic.beginPath();
      ic.arc(px, py, u * 1.75, 0, Math.PI * 2);
      ic.fill();
      ic.globalCompositeOperation = 'source-over';
      // Pause: duas barras arredondadas.
      const bw = u * 0.5;
      const bh = u * 1.9;
      const gap = u * 0.32;
      ic.fillStyle = '#e4e4e7';
      for (const x of [px - gap - bw, px + gap]) {
        ic.beginPath();
        ic.roundRect(x, py - bh / 2, bw, bh, bw / 2);
        ic.fill();
      }
      ctx.drawImage(icon, 0, 0);
    }
    const r = sh / 2 + u * 1.1; // distância do centro do ícone até o texto
    // Textos na fonte do app, menores.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e4e4e7';
    ctx.font = `500 ${Math.round(u * 1.7)}px Geist, system-ui, sans-serif`;
    ctx.fillText('Transmissão pausada', cx, iy + r + u * 2.4);
    ctx.fillStyle = '#71717a';
    ctx.font = `400 ${Math.round(u * 1.15)}px Geist, system-ui, sans-serif`;
    ctx.fillText('A imagem volta assim que a janela reabrir', cx, iy + r + u * 4.6);
    return canvas;
  };
  const writePaused = () => {
    if (!last || stopped) return;
    if (!pausedCanvas || pausedCanvas.width !== last.w || pausedCanvas.height !== last.h) {
      pausedCanvas = drawPaused(last.w, last.h);
    }
    // Mesmo relógio dos quadros do Rust, sempre andando para frente.
    const timestamp = nextClock(last.ts + (performance.now() - last.at) * 1000);
    const frame = new VideoFrame(pausedCanvas, { timestamp });
    if ((videoWriter.desiredSize ?? 1) <= 0) frame.close();
    else void videoWriter.write(frame).catch(() => frame.close());
  };
  let pausedAt: number | null = null;
  const pause = () => {
    if (pauseTimer || !last) return;
    pausedAt = performance.now();
    writePaused();
    // 10 por segundo: com poucos quadros o WebRTC baixava a taxa e a volta do jogo ficava borrada e engasgando.
    pauseTimer = setInterval(writePaused, 100);
  };
  const resume = () => {
    if (pauseTimer) clearInterval(pauseTimer);
    pauseTimer = null;
    pausedAt = null;
  };

  // Tela parada: o Windows só manda quadro quando algo muda na tela (o mouse passando, por exemplo).
  // Num monitor sem movimento (o Line aberto em outro), quem assistia ficava no carregando até o
  // mouse passar por lá, e quem entrava para assistir depois não recebia imagem nenhuma. Guarda o
  // último quadro e repete ele 10 vezes por segundo enquanto não chega outro.
  let held: VideoFrame | null = null;
  let heldAt = 0;
  const REPEAT_AFTER_MS = 150;
  const hold = (frame: VideoFrame) => {
    held?.close();
    held = frame.clone();
    heldAt = performance.now();
  };
  const writeRepeat = () => {
    if (!held || !last || stopped || pauseTimer) return;
    const now = performance.now();
    if (now - heldAt < REPEAT_AFTER_MS) return;
    if ((videoWriter.desiredSize ?? 1) <= 0) return;
    const timestamp = nextClock(last.ts + (now - last.at) * 1000);
    const frame = new VideoFrame(held, { timestamp });
    void videoWriter.write(frame).catch(() => frame.close());
  };
  const repeatTimer = setInterval(writeRepeat, 100);

  // A memória compartilhada pode chegar antes da resposta do comando: guarda e confere depois.
  const pendingBuffers: { session: number; buf: ArrayBuffer; data: { header: number; slotSize: number } }[] = [];
  const pendingFrames: WebviewMessageEvent[] = [];
  const onBuffer = (e: SharedBufferEvent) => {
    const d = e.additionalData as { lineScreen?: string; session: number; header: number; slotSize: number } | null;
    if (d?.lineScreen !== 'buffer') return;
    const buf = e.getBuffer();
    if (session && d.session === session) {
      buffer = buf;
      layout = d;
    } else if (!session) pendingBuffers.push({ session: d.session, buf, data: d });
    // Memória de outra captura (a nova, na troca de qualidade/janela): não é desta, não guarda.
  };

  // Sincronia: o quadro passa pela placa de vídeo antes de chegar aqui e o som não. Mede quanto o
  // quadro demora a mais (os dois carimbos vêm do mesmo relógio do Rust) e segura o som esse tanto,
  // senão quem assiste ouve o jogo antes de ver.
  let videoLag: number | null = null;
  let audioLag: number | null = null;
  let audioDue = 0;
  const smooth = (prev: number | null, sample: number) => (prev === null ? sample : prev + (sample - prev) * 0.05);

  const onMessage = (e: WebviewMessageEvent) => {
    const m = e.data as {
      lineScreen?: string;
      session: number;
      slot: number;
      w: number;
      h: number;
      ts: number;
      fmt?: 'nv12' | 'bgra';
      bt709?: boolean;
      rate: number;
      ch: number;
      data: string;
    } | null;
    if (!m?.lineScreen || stopped) return;
    // O primeiro quadro chega antes da resposta do screen_start. Antes ele era jogado fora e, com a
    // tela parada, não vinha outro: guarda e entrega quando a sessão for conhecida.
    if (!session) {
      if (m.lineScreen === 'frame') pendingFrames.push(e);
      return;
    }
    if (m.session !== session) return;
    const arrived = (e as unknown as { timeStamp?: number }).timeStamp || performance.now();
    if (m.lineScreen === 'frame') {
      if (!buffer) return;
      videoLag = smooth(videoLag, arrived * 1000 - m.ts);
      const flags = new Uint32Array(buffer, 0, layout.header / 4);
      if (last && (m.w < 100 || m.h < 100)) {
        flags[m.slot] = 0;
        pause();
        return;
      }
      resume();
      try {
        const ts = timeline(m.ts);
        // Pede em microssegundos; o construtor copia os pixels, então o espaço já pode ser reusado.
        // Largura e altura pares: com tamanho ímpar (janela de 1920×1079) a placa de vídeo recusa
        // codificar e tudo cai no codificador do processador, que não passa de ~25 fps em 1080p.
        const ew = m.w & ~1;
        const eh = m.h & ~1;
        const at = layout.header + m.slot * layout.slotSize;
        scaled = m.fmt === 'nv12';
        // NV12: a placa de vídeo já reduziu e converteu (tamanho sempre par), o codificador usa direto.
        let frame = scaled
          ? new VideoFrame(new Uint8Array(buffer, at, (m.w * m.h * 3) / 2), {
              format: 'NV12',
              codedWidth: m.w,
              codedHeight: m.h,
              timestamp: ts,
              colorSpace: m.bt709
                ? { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false }
                : { primaries: 'smpte170m', transfer: 'smpte170m', matrix: 'smpte170m', fullRange: false },
            })
          : new VideoFrame(new Uint8Array(buffer, at, m.w * m.h * 4), {
              format: 'BGRX',
              codedWidth: m.w,
              codedHeight: m.h,
              visibleRect: { x: 0, y: 0, width: ew, height: eh },
              displayWidth: ew,
              displayHeight: eh,
              timestamp: ts,
            });
        flags[m.slot] = 0;
        // Janela mudando de tamanho (alt+tab num jogo, trocar de modo de tela): cada tamanho novo
        // reinicia o codificador e trava a imagem de quem assiste. Enquanto o tamanho não firma,
        // encaixa o quadro no tamanho de antes.
        // Diferença de poucos pixels (1920×1078 ↔ 1920×1080 ao trocar de janela/borda) fica sempre
        // encaixada no tamanho atual: cada troca de tamanho gera quadro-chave e congelamento para quem assiste.
        let { w, h } = { w: ew, h: eh };
        const tiny = !!last && Math.abs(w - last.w) <= last.w * 0.03 && Math.abs(h - last.h) <= last.h * 0.03;
        if (last && (w !== last.w || h !== last.h)) {
          const now = performance.now();
          resizeSince ??= now;
          if (tiny || now - resizeSince < RESIZE_SETTLE_MS) {
            const fitted = fitFrame(frame, last.w, last.h, ts);
            frame.close();
            frame = fitted;
            w = last.w;
            h = last.h;
          } else resizeSince = null;
        } else resizeSince = null;
        last = { w, h, ts, at: performance.now() };
        hold(frame);
        first?.({ w, h });
        first = null;
        // Encoder atrasado: descarta em vez de acumular (latência baixa vale mais que todo quadro).
        if ((videoWriter.desiredSize ?? 1) <= 0) frame.close();
        else void videoWriter.write(frame).catch(() => frame.close());
      } catch {
        flags[m.slot] = 0;
      }
    } else if (m.lineScreen === 'audio' && audioWriter) {
      const bytes = Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0));
      const frames = bytes.byteLength / 4 / m.ch;
      if (!frames) return;
      const data = new AudioData({
        format: 'f32',
        sampleRate: m.rate,
        numberOfChannels: m.ch,
        numberOfFrames: frames,
        timestamp: m.ts,
        data: bytes,
      });
      audioLag = smooth(audioLag, arrived * 1000 - m.ts);
      const hold = videoLag === null ? 0 : Math.max(0, Math.min(300_000, videoLag - audioLag)) / 1000;
      const now = performance.now();
      const due = Math.max(arrived + hold, audioDue);
      audioDue = due;
      const write = () => {
        if (stopped || (audioWriter.desiredSize ?? 1) <= 0) data.close();
        else void audioWriter.write(data).catch(() => data.close());
      };
      if (due - now < 2) write();
      else setTimeout(write, due - now);
    } else if (m.lineScreen === 'ended') {
      // Janela fechada: segura a imagem em "pausada" enquanto quem chamou decide (ex.: seguir o jogo).
      pause();
      opts.onEnded();
    }
  };

  wv.addEventListener('sharedbufferreceived', onBuffer);
  wv.addEventListener('message', onMessage);

  // keepCapture: troca de fonte; o Rust já passou para a captura nova, não pode desligá-la.
  let stopping: Promise<unknown> = Promise.resolve();
  const cleanup = (keepCapture = false) => {
    if (stopped) return;
    stopped = true;
    resume();
    clearInterval(repeatTimer);
    held?.close();
    held = null;
    pendingFrames.length = 0;
    wv.removeEventListener('sharedbufferreceived', onBuffer as never);
    wv.removeEventListener('message', onMessage as never);
    if (!keepCapture) stopping = invoke('screen_stop').catch(() => {});
    // Solta só a própria memória. Antes soltava também as guardadas de outras sessões, e na troca
    // de qualidade isso apagava a memória da captura nova: tela preta e imagem congelada.
    if (buffer) wv.releaseBuffer?.(buffer);
    pendingBuffers.length = 0;
    buffer = null;
    void videoWriter.close().catch(() => {});
    void audioWriter?.close().catch(() => {});
  };

  try {
    const res = await invoke<{ session: number }>('screen_start', {
      id,
      fps: opts.fps,
      audio: opts.audio,
      width: opts.width ?? null,
      height: opts.height,
    });
    session = res.session;
    const i = pendingBuffers.findIndex((p) => p.session === session);
    if (i >= 0) {
      buffer = pendingBuffers[i].buf;
      layout = pendingBuffers[i].data;
    }
    pendingBuffers.length = 0;
    const early = pendingFrames.splice(0);
    for (const ev of early) onMessage(ev);
    const size = await Promise.race([
      firstFrame,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('sem quadros')), 8000)),
    ]);
    const stream = new MediaStream(audio ? [video, audio] : [video]);
    return { stream, width: size.w, height: size.h, stop: cleanup, pausedSince: () => pausedAt, scaledAtSource: () => scaled };
  } catch (err) {
    cleanup();
    // Espera o Rust soltar a captura: quem chamou pode tentar outra fonte logo em seguida.
    await stopping;
    throw err;
  }
}

/**
 * macOS e Linux (X11): o Rust manda os quadros (NV12, já na resolução escolhida) e, no macOS, o
 * áudio por um WebSocket só do 127.0.0.1. Cada quadro é desenhado num canvas, que vira a trilha
 * de vídeo; o áudio passa por um AudioContext até uma trilha de áudio.
 */
async function startSocketScreen(
  id: string,
  opts: { fps: number; audio: boolean; height: number; onEnded: () => void },
): Promise<NativeScreen> {
  const res = await invoke<{ session: number; url: string }>('screen_start', {
    id,
    fps: opts.fps,
    audio: opts.audio,
    height: opts.height,
  });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false })!;
  // Teto 10 acima do escolhido (o ritmo vem de quem desenha): com o teto exato, quadro que chegava
  // um pouco adiantado era descartado e 60 fps viravam menos.
  const video = canvas.captureStream(opts.fps + 10).getVideoTracks()[0];

  let audioCtx: AudioContext | null = null;
  let audioTrack: MediaStreamTrack | null = null;
  const queue: Float32Array[] = [];
  let queued = 0;
  let channels = 2;
  if (opts.audio) {
    audioCtx = new AudioContext({ sampleRate: 48000 });
    const dest = audioCtx.createMediaStreamDestination();
    const node = audioCtx.createScriptProcessor(2048, 0, 2);
    let head: Float32Array | null = null;
    let pos = 0;
    node.onaudioprocess = (e) => {
      const outs = [e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1)];
      for (let i = 0; i < outs[0].length; i++) {
        if (!head || pos >= head.length) {
          head = queue.shift() ?? null;
          if (head) queued -= head.length;
          pos = 0;
        }
        if (!head) {
          outs[0][i] = 0;
          outs[1][i] = 0;
          continue;
        }
        const l = head[pos];
        const r = channels > 1 ? head[pos + 1] : l;
        outs[0][i] = l;
        outs[1][i] = r;
        pos += channels;
      }
    };
    node.connect(dest);
    void audioCtx.resume();
    audioTrack = dest.stream.getAudioTracks()[0] ?? null;
  }

  let first: ((size: { w: number; h: number }) => void) | null = null;
  const firstFrame = new Promise<{ w: number; h: number }>((resolve) => (first = resolve));
  let stopped = false;
  // Linux: o adaptador WebRTC (rtc_shim.js) codifica estes quadros direto, sem passar pelo canvas;
  // o canvas fica só para a prévia (~10 fps). No macOS o WebRTC do WKWebView lê o canvas, então
  // ele recebe todos os quadros.
  const subscribers = new Set<(frame: VideoFrame) => void>();
  const direct = !!(window as unknown as { __lineRtc?: { adapter?: boolean } }).__lineRtc?.adapter;
  if (direct) {
    (video as MediaStreamTrack & { __lineFrameSource?: unknown }).__lineFrameSource = {
      subscribe(cb: (frame: VideoFrame) => void) {
        subscribers.add(cb);
        return () => subscribers.delete(cb);
      },
    };
  }
  let lastPreview = 0;
  const timeline = frameTimeline();
  const ws = new WebSocket(res.url);
  ws.binaryType = 'arraybuffer';
  ws.onmessage = (e) => {
    if (stopped || !(e.data instanceof ArrayBuffer)) return;
    const buf = e.data;
    const kind = new Uint8Array(buf, 0, 1)[0];
    if (kind === 3) {
      opts.onEnded();
      return;
    }
    if (buf.byteLength < 17) return;
    const dv = new DataView(buf);
    const a = dv.getUint32(1, true);
    const b = dv.getUint32(5, true);
    const ts = Number(dv.getBigUint64(9, true));
    if (kind === 1) {
      const [w, h] = [a, b];
      try {
        const frame = new VideoFrame(new Uint8Array(buf, 17), { format: 'NV12', codedWidth: w, codedHeight: h, timestamp: timeline(ts) });
        for (const cb of subscribers) cb(frame.clone());
        const now = performance.now();
        if (!direct || now - lastPreview > 100 || canvas.width !== w || canvas.height !== h) {
          lastPreview = now;
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.drawImage(frame, 0, 0);
        }
        frame.close();
        first?.({ w, h });
        first = null;
      } catch (err) {
        console.warn('quadro da tela inválido', err);
      }
    } else if (kind === 2 && audioCtx) {
      channels = Math.max(1, b);
      // Copia: o início dos dados (byte 17) não é alinhado para Float32Array.
      const samples = new Float32Array(buf.slice(17));
      queue.push(samples);
      queued += samples.length;
      // Mais de ~250ms acumulado: descarta o mais velho para não ficar atrasado.
      while (queued > 48000 * channels * 0.25 && queue.length > 1) queued -= queue.shift()!.length;
    }
  };

  // keepCapture: troca de fonte; o Rust já passou para a captura nova, não pode desligá-la.
  let stopping: Promise<unknown> = Promise.resolve();
  const cleanup = (keepCapture = false) => {
    if (stopped) return;
    stopped = true;
    ws.close();
    if (!keepCapture) stopping = invoke('screen_stop').catch(() => {});
    video.stop();
    audioTrack?.stop();
    void audioCtx?.close().catch(() => {});
  };

  try {
    const size = await Promise.race([
      firstFrame,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('sem quadros')), 8000)),
    ]);
    const stream = new MediaStream(audioTrack ? [video, audioTrack] : [video]);
    return { stream, width: size.w, height: size.h, stop: cleanup, pausedSince: () => null };
  } catch (err) {
    cleanup();
    await stopping;
    throw err;
  }
}

// ---------- jogo aberto (app do Windows) ----------

export interface RunningGame {
  name: string;
  /** Mesmo id do seletor de tela ("window:<hwnd>"): dá para transmitir direto. */
  windowId: string;
  /** Ícone do executável (data URL) ou vazio. */
  icon: string;
}

/** Só o app do Windows sabe olhar os processos abertos; web, macOS e Linux não mostram o cartão. */
/**
 * Muda a resolução da captura do Windows sem reabrir (a placa de vídeo passa a reduzir até o
 * tamanho novo a partir do próximo quadro). No macOS e Linux não faz nada.
 */
export function setNativeScreenSize(width: number, height: number): Promise<void> {
  if (window.line?.platform === 'darwin' || window.line?.platform === 'linux') return Promise.resolve();
  return invoke<void>('screen_set_size', { width, height }).catch(() => {});
}

export function hasGameDetection() {
  return typeof window !== 'undefined' && !!window.line?.isDesktop && window.line.platform === 'win32' && hasNativeScreen();
}

export function detectGame(): Promise<RunningGame | null> {
  return invoke<RunningGame | null>('game_running').catch(() => null);
}

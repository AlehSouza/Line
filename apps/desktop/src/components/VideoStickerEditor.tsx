"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAX_STICKER_AUDIO_SECONDS, MAX_STICKER_VIDEO_SECONDS } from "@/lib/stickers";
import { SoundTrimmer } from "./SoundTrimmer";
import { Button, cx, Icons, Modal } from "./ui";

/**
 * Editor da figurinha feita de vídeo: prévia com play, área quadrada que dá para mover e
 * aproximar (zoom), trecho da imagem e trecho do som escolhidos separadamente.
 */

/** Área quadrada em pixels do vídeo original. */
export interface Crop {
  x: number;
  y: number;
  size: number;
}

export interface VideoClip {
  start: number;
  len: number;
  crop: Crop;
  /** Trecho do som do vídeo [início, fim] ou null para ficar sem o som do vídeo. */
  audio: [number, number] | null;
}

const MIN_LEN = 0.3;
const THUMBS = 12;
const MAX_ZOOM = 5;

function fmt(t: number) {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, "0")}`;
}

/** Área padrão: o maior quadrado no centro do vídeo. */
export function defaultCrop(w: number, h: number): Crop {
  const size = Math.min(w, h);
  return { x: (w - size) / 2, y: (h - size) / 2, size };
}

/** Quadros pequenos do vídeo para a faixa da imagem. */
function useFilmstrip(url: string, duration: number) {
  const [thumbs, setThumbs] = useState<string[]>([]);
  useEffect(() => {
    let dead = false;
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    v.src = url;
    const out: string[] = [];
    const cv = document.createElement("canvas");
    const seek = (t: number) =>
      new Promise<void>((r) => {
        v.onseeked = () => r();
        v.currentTime = t;
      });
    v.onloadeddata = async () => {
      const h = 48;
      const w = Math.max(1, Math.round((v.videoWidth / v.videoHeight) * h)) || h;
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext("2d")!;
      for (let i = 0; i < THUMBS && !dead; i++) {
        await seek(((i + 0.5) / THUMBS) * duration);
        ctx.drawImage(v, 0, 0, w, h);
        out.push(cv.toDataURL("image/jpeg", 0.6));
        if (!dead) setThumbs([...out]);
      }
      v.removeAttribute("src");
      v.load();
    };
    return () => {
      dead = true;
    };
  }, [url, duration]);
  return thumbs;
}

export function VideoStickerEditor({
  url,
  duration,
  width: vw,
  height: vh,
  audio,
  initial,
  onDone,
  onClose,
}: {
  url: string;
  duration: number;
  width: number;
  height: number;
  /** Som do vídeo (null = vídeo sem som). */
  audio: AudioBuffer | null;
  initial: VideoClip;
  onDone: (clip: VideoClip) => void;
  onClose: () => void;
}) {
  const [range, setRange] = useState<[number, number]>([initial.start, initial.start + initial.len]);
  const [crop, setCrop] = useState<Crop>(initial.crop);
  const [withSound, setWithSound] = useState(!!audio && !!initial.audio);
  const [audioRange, setAudioRange] = useState<[number, number]>(
    initial.audio ?? [initial.start, Math.min(initial.start + initial.len, audio?.duration ?? 0)],
  );
  /** Som acompanha o trecho da imagem enquanto a pessoa não mexer nele. */
  const [linked, setLinked] = useState(!initial.audio || (initial.audio[0] === initial.start && initial.audio[1] === initial.start + initial.len));
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(initial.start);

  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLCanvasElement>(null);
  const audioStop = useRef<(() => void) | null>(null);
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const cropRef = useRef(crop);
  cropRef.current = crop;
  const soundRef = useRef<{ on: boolean; r: [number, number] }>({ on: withSound, r: audioRange });
  soundRef.current = { on: withSound && !!audio, r: audioRange };

  const len = range[1] - range[0];
  const zoom = Math.min(vw, vh) / crop.size;

  // Som ligado ao trecho da imagem.
  useEffect(() => {
    if (linked && audio) setAudioRange([range[0], Math.min(range[1], audio.duration)]);
  }, [linked, range, audio]);

  // Resultado: desenha o recorte quadrado do quadro atual o tempo todo.
  useEffect(() => {
    let raf = 0;
    let lastTime = -1;
    const draw = () => {
      const v = video.current;
      const cv = result.current;
      if (v && cv && v.readyState >= 2) {
        const c = cropRef.current;
        const ctx = cv.getContext("2d")!;
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.drawImage(v, c.x, c.y, c.size, c.size, 0, 0, cv.width, cv.height);
        if (Math.abs(v.currentTime - lastTime) > 0.04) setTime((lastTime = v.currentTime));
        // Tocando: volta ao começo do trecho quando chega no fim.
        if (!v.paused && v.currentTime >= rangeRef.current[1]) {
          v.currentTime = rangeRef.current[0];
          startAudio();
        }
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => stopAll(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const startAudio = () => {
    audioStop.current?.();
    audioStop.current = null;
    const s = soundRef.current;
    if (!audio || !s.on || s.r[1] - s.r[0] < 0.05) return;
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.connect(ctx.destination);
    src.start(0, s.r[0], s.r[1] - s.r[0]);
    const stop = () => {
      try {
        src.stop();
      } catch {
        /* já parou */
      }
      void ctx.close();
      if (audioStop.current === stop) audioStop.current = null;
    };
    audioStop.current = stop;
  };

  const stopAll = () => {
    video.current?.pause();
    audioStop.current?.();
    setPlaying(false);
  };

  const play = () => {
    const v = video.current;
    if (!v) return;
    if (playing) return stopAll();
    v.currentTime = range[0];
    void v.play();
    startAudio();
    setPlaying(true);
  };

  /** Mostra o quadro de um instante (ao arrastar as alças). */
  const seek = (t: number) => {
    const v = video.current;
    if (!v) return;
    if (playing) stopAll();
    v.currentTime = Math.max(0, Math.min(duration, t));
  };

  // ---------- área quadrada ----------

  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Onde o vídeo aparece dentro da moldura (object-contain).
  const scale = box.w && box.h ? Math.min(box.w / vw, box.h / vh) : 0;
  const ox = (box.w - vw * scale) / 2;
  const oy = (box.h - vh * scale) / 2;

  const clampCrop = (c: Crop): Crop => {
    const size = Math.max(Math.min(vw, vh) / MAX_ZOOM, Math.min(c.size, vw, vh));
    return {
      size,
      x: Math.max(0, Math.min(vw - size, c.x)),
      y: Math.max(0, Math.min(vh - size, c.y)),
    };
  };

  const setZoom = (z: number, center?: { x: number; y: number }) => {
    setCrop((c) => {
      const size = Math.min(vw, vh) / Math.max(1, Math.min(MAX_ZOOM, z));
      const cx = center?.x ?? c.x + c.size / 2;
      const cy = center?.y ?? c.y + c.size / 2;
      return clampCrop({ size, x: cx - size / 2, y: cy - size / 2 });
    });
  };

  /** Arrasta a área (mode 'move') ou uma quina para mudar o tamanho. */
  const dragCrop = (mode: "move" | "nw" | "ne" | "sw" | "se") => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!scale) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const c0 = cropRef.current;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / scale;
      const dy = (ev.clientY - sy) / scale;
      if (mode === "move") return setCrop(clampCrop({ ...c0, x: c0.x + dx, y: c0.y + dy }));
      // Quinas: muda o tamanho mantendo a quina oposta no lugar.
      const d = mode === "se" ? Math.max(dx, dy) : mode === "nw" ? -Math.min(dx, dy) : mode === "ne" ? Math.max(dx, -dy) : Math.max(-dx, dy);
      const size = Math.max(Math.min(vw, vh) / MAX_ZOOM, Math.min(c0.size + d, vw, vh));
      const x = mode === "nw" || mode === "sw" ? c0.x + c0.size - size : c0.x;
      const y = mode === "nw" || mode === "ne" ? c0.y + c0.size - size : c0.y;
      setCrop(clampCrop({ size, x, y }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!scale) return;
    const r = frame.current!.getBoundingClientRect();
    const px = (e.clientX - r.left - ox) / scale;
    const py = (e.clientY - r.top - oy) / scale;
    setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), { x: px, y: py });
  };

  // ---------- faixa da imagem ----------

  const thumbs = useFilmstrip(url, duration);
  const track = useRef<HTMLDivElement>(null);
  const pct = (t: number) => (duration ? (t / duration) * 100 : 0);

  const dragRange = (which: 0 | 1 | 2) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = track.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const at = (x: number) => Math.max(0, Math.min(1, (x - r.left) / r.width)) * duration;
    const grab = at(e.clientX);
    const r0 = rangeRef.current;
    const max = MAX_STICKER_VIDEO_SECONDS;
    const move = (ev: PointerEvent) => {
      const t = at(ev.clientX);
      let next: [number, number];
      if (which === 2) {
        const w = r0[1] - r0[0];
        const a = Math.max(0, Math.min(duration - w, r0[0] + (t - grab)));
        next = [a, a + w];
      } else if (which === 0) {
        next = [Math.min(Math.max(t, r0[1] - max, 0), r0[1] - MIN_LEN), r0[1]];
      } else {
        next = [r0[0], Math.max(Math.min(t, r0[0] + max, duration), r0[0] + MIN_LEN)];
      }
      setRange(next);
      seek(which === 1 ? next[1] - 0.05 : next[0]);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** Ajuste fino de uma ponta do trecho. */
  const nudge = (which: 0 | 1, d: number) => {
    const [a, b] = rangeRef.current;
    const max = MAX_STICKER_VIDEO_SECONDS;
    const next: [number, number] =
      which === 0
        ? [Math.min(Math.max(a + d, b - max, 0), b - MIN_LEN), b]
        : [a, Math.max(Math.min(b + d, a + max, duration), a + MIN_LEN)];
    setRange(next);
    seek(which === 0 ? next[0] : next[1] - 0.05);
  };

  const [audioHead, setAudioHead] = useState<number | null>(null);
  const audioOnlyStop = useRef<(() => void) | null>(null);
  const playAudioOnly = (from: number, to: number) => {
    audioOnlyStop.current?.();
    stopAll();
    if (!audio || to <= from) return;
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.connect(ctx.destination);
    const t0 = ctx.currentTime;
    src.start(0, from, to - from);
    let raf = 0;
    const tick = () => {
      setAudioHead(from + (ctx.currentTime - t0));
      raf = requestAnimationFrame(tick);
    };
    tick();
    const stop = () => {
      if (audioOnlyStop.current !== stop) return;
      cancelAnimationFrame(raf);
      try {
        src.stop();
      } catch {
        /* já parou */
      }
      void ctx.close();
      setAudioHead(null);
      audioOnlyStop.current = null;
    };
    src.onended = stop;
    audioOnlyStop.current = stop;
  };
  useEffect(() => () => audioOnlyStop.current?.(), []);

  const done = () => {
    stopAll();
    audioOnlyStop.current?.();
    onDone({
      start: range[0],
      len: range[1] - range[0],
      crop,
      audio: withSound && audio ? audioRange : null,
    });
  };

  const section = "mb-2 flex items-center gap-2 text-sm font-semibold";

  return (
    <Modal
      title="Editar vídeo da figurinha"
      onClose={() => {
        stopAll();
        onClose();
      }}
      width={760}
      footer={
        <div className="grid w-full grid-cols-2 gap-3">
          <Button
            variant="subtle"
            onClick={() => {
              stopAll();
              onClose();
            }}
          >
            Deixa pra lá
          </Button>
          <Button onClick={done}>Usar este trecho</Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Prévia: vídeo inteiro com a área quadrada e, ao lado, como a figurinha vai ficar. */}
        <div className="flex gap-4 max-md:flex-col">
          <div className="min-w-0 flex-1">
            <span className={section}>
              Área da figurinha
              <span className="text-xs font-normal text-muted">arraste para mover, puxe as quinas ou use a roda do mouse</span>
            </span>
            <div
              ref={frame}
              onWheel={onWheel}
              className="relative h-72 w-full touch-none overflow-hidden rounded-lg bg-black select-none"
            >
              <video ref={video} src={url} muted playsInline preload="auto" className="absolute inset-0 h-full w-full object-contain" />
              {scale > 0 && (
                <div
                  onPointerDown={dragCrop("move")}
                  className="absolute cursor-move border-2 border-white"
                  style={{
                    left: ox + crop.x * scale,
                    top: oy + crop.y * scale,
                    width: crop.size * scale,
                    height: crop.size * scale,
                    boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)",
                  }}
                >
                  {/* Grade de terços para ajudar a centralizar. */}
                  <span className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/30" />
                  <span className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/30" />
                  <span className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/30" />
                  <span className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/30" />
                  {(["nw", "ne", "sw", "se"] as const).map((q) => (
                    <span
                      key={q}
                      onPointerDown={dragCrop(q)}
                      className={cx(
                        "absolute h-3.5 w-3.5 bg-white",
                        q === "nw" && "-top-2 -left-2 cursor-nwse-resize",
                        q === "ne" && "-top-2 -right-2 cursor-nesw-resize",
                        q === "sw" && "-bottom-2 -left-2 cursor-nesw-resize",
                        q === "se" && "-right-2 -bottom-2 cursor-nwse-resize",
                      )}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="mt-2 flex items-center gap-3 text-xs text-muted">
              <Icons.ZoomOut size={16} className="shrink-0" />
              <input
                type="range"
                min={1}
                max={MAX_ZOOM}
                step={0.01}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="flex-1 accent-accent"
                title="Zoom"
              />
              <Icons.ZoomIn size={16} className="shrink-0" />
              <span className="w-10 shrink-0 text-right font-semibold text-fg tabular-nums">{zoom.toFixed(1)}x</span>
              <button
                onClick={() => setCrop(defaultCrop(vw, vh))}
                className="shrink-0 rounded-md px-2 py-1 hover:bg-hover hover:text-fg"
              >
                Centralizar
              </button>
            </div>
          </div>
          <div className="flex w-44 shrink-0 flex-col items-center max-md:w-full">
            <span className={section}>Resultado</span>
            <canvas ref={result} width={352} height={352} className="aspect-square w-44 rounded-lg bg-rail" />
            <button
              onClick={play}
              title={playing ? "Parar" : "Tocar o trecho"}
              className="mt-3 flex aspect-square h-11 w-11 min-w-11 items-center justify-center rounded-full bg-accent p-0 text-white hover:bg-accent-strong"
            >
              {playing ? <Icons.Pause size={20} /> : <Icons.Play size={20} />}
            </button>
            <span className="mt-1.5 text-xs text-muted tabular-nums">{fmt(time)}</span>
          </div>
        </div>

        {/* Faixa da imagem. */}
        <div>
          <span className={section}>
            Trecho da imagem
            <span className="ml-auto text-xs font-semibold text-sun tabular-nums">{len.toFixed(1)}s</span>
          </span>
          <div ref={track} className="relative h-14 touch-none overflow-hidden rounded-lg bg-rail select-none">
            <div className="absolute inset-0 flex">
              {thumbs.map((t, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={t} alt="" className="h-full min-w-0 flex-1 object-cover" draggable={false} />
              ))}
            </div>
            <span className="pointer-events-none absolute inset-y-0 left-0 bg-black/60" style={{ width: `${pct(range[0])}%` }} />
            <span className="pointer-events-none absolute inset-y-0 right-0 bg-black/60" style={{ width: `${100 - pct(range[1])}%` }} />
            <span
              onPointerDown={dragRange(2)}
              title="Arraste para mover o trecho"
              className="absolute inset-y-0 cursor-grab border-y-2 border-accent active:cursor-grabbing"
              style={{ left: `${pct(range[0])}%`, width: `${pct(len)}%` }}
            />
            <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-white" style={{ left: `${pct(time)}%` }} />
            {([0, 1] as const).map((w) => (
              <span
                key={w}
                onPointerDown={dragRange(w)}
                title={w === 0 ? "Início" : "Fim"}
                className="absolute inset-y-0 -ml-2 flex w-4 cursor-ew-resize items-center justify-center"
                style={{ left: `${pct(range[w])}%` }}
              >
                <span className="h-full w-1.5 rounded-sm bg-accent" />
              </span>
            ))}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs text-muted">
            <span className="flex items-center gap-1">
              Início {fmt(range[0])}
              <button onClick={() => nudge(0, -0.1)} className="rounded px-1.5 hover:bg-hover hover:text-fg" title="Voltar 0,1 s">
                −
              </button>
              <button onClick={() => nudge(0, 0.1)} className="rounded px-1.5 hover:bg-hover hover:text-fg" title="Avançar 0,1 s">
                +
              </button>
            </span>
            <span>Até {MAX_STICKER_VIDEO_SECONDS} segundos</span>
            <span className="flex items-center gap-1">
              <button onClick={() => nudge(1, -0.1)} className="rounded px-1.5 hover:bg-hover hover:text-fg" title="Voltar 0,1 s">
                −
              </button>
              <button onClick={() => nudge(1, 0.1)} className="rounded px-1.5 hover:bg-hover hover:text-fg" title="Avançar 0,1 s">
                +
              </button>
              Fim {fmt(range[1])}
            </span>
          </div>
        </div>

        {/* Faixa do som. */}
        <div>
          <label className={cx(section, audio ? "cursor-pointer" : "cursor-not-allowed text-muted")}>
            <input
              type="checkbox"
              disabled={!audio}
              checked={withSound && !!audio}
              onChange={(e) => setWithSound(e.target.checked)}
              className="accent-accent"
            />
            {audio ? "Com o som do vídeo (toca quando alguém clicar na figurinha)" : "Esse vídeo não tem som"}
          </label>
          {audio && withSound && (
            <>
              <div className="mb-2 flex items-center gap-2 text-xs text-muted">
                <span>Trecho do som</span>
                <button
                  onClick={() => setLinked(true)}
                  className={cx(
                    "ml-auto rounded-md px-2 py-1",
                    linked ? "bg-accent/15 text-accent" : "hover:bg-hover hover:text-fg",
                  )}
                >
                  {linked ? "Igual ao trecho da imagem" : "Igualar ao trecho da imagem"}
                </button>
              </div>
              <SoundTrimmer
                buf={audio}
                range={audioRange}
                setRange={(r) => {
                  setLinked(false);
                  setAudioRange(r);
                }}
                head={audioHead}
                playing={audioHead != null}
                onPlay={playAudioOnly}
                onStop={() => audioOnlyStop.current?.()}
                max={MAX_STICKER_AUDIO_SECONDS}
              />
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

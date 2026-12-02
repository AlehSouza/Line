"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MAX_SOUND_SECONDS } from "@/lib/sounds";
import { cx, Icons } from "./ui";

/**
 * Editor do recorte de um efeito sonoro: forma de onda desenhada em canvas,
 * com zoom (botões, roda do mouse e automático quando a pessoa insiste em
 * ajustar um ponto), mini mapa do arquivo inteiro e alças com ajuste fino.
 */

const BUCKET = 256; // amostras por bloco no resumo da onda
const MIN_LEN = 0.1; // trecho mínimo (s)
const MIN_SPAN = 0.2; // menor janela visível (s)
const FINE_SPP = 0.004; // abaixo disso (s por pixel) o zoom automático para
const MAIN_H = 96;
const MAP_H = 28;

type Range = [number, number];

type Peaks = { min: Float32Array; max: Float32Array; scale: number };

function buildPeaks(buf: AudioBuffer): Peaks {
  const n = Math.ceil(buf.length / BUCKET);
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  const chans = Array.from({ length: buf.numberOfChannels }, (_, i) =>
    buf.getChannelData(i),
  );
  const k = 1 / chans.length;
  let top = 0;
  for (let b = 0; b < n; b++) {
    let lo = 1;
    let hi = -1;
    const end = Math.min(buf.length, (b + 1) * BUCKET);
    for (let s = b * BUCKET; s < end; s++) {
      let v = 0;
      for (const c of chans) v += c[s];
      v *= k;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = lo;
    max[b] = hi;
    top = Math.max(top, Math.abs(lo), Math.abs(hi));
  }
  return { min, max, scale: top ? 1 / top : 1 };
}

function fmt(t: number, fine = true) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(fine ? 2 : 0).padStart(fine ? 5 : 2, "0")}`;
}

const STEPS = [
  0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600,
];

function cssVar(el: Element, name: string) {
  return getComputedStyle(el).getPropertyValue(name).trim() || "#888";
}

/** Desenha a onda de [v0, v1] num canvas, pintando o trecho escolhido. */
function draw(
  cv: HTMLCanvasElement,
  buf: AudioBuffer,
  peaks: Peaks,
  view: Range,
  range: Range,
  opts: { ruler: boolean; head: number | null; viewport?: Range },
) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const fg = cssVar(cv, "--color-fg");
  const muted = cssVar(cv, "--color-muted");
  const accent = cssVar(cv, "--color-accent");
  const sun = cssVar(cv, "--color-sun");

  const [v0, v1] = view;
  const span = v1 - v0 || 1;
  const x = (t: number) => ((t - v0) / span) * w;
  const rulerH = opts.ruler ? 16 : 0;
  const waveH = h - rulerH;
  const mid = waveH / 2;

  // fundo do trecho escolhido
  const sx0 = x(range[0]);
  const sx1 = x(range[1]);
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.22;
  ctx.fillRect(sx0, 0, sx1 - sx0, waveH);
  ctx.globalAlpha = 1;

  // onda: uma coluna por pixel do aparelho
  const rate = buf.sampleRate;
  const cols = Math.round(w * dpr);
  const chans = Array.from({ length: buf.numberOfChannels }, (_, i) =>
    buf.getChannelData(i),
  );
  const k = 1 / chans.length;
  const colW = 1 / dpr;
  for (let i = 0; i < cols; i++) {
    const t0 = v0 + (i / cols) * span;
    const t1 = v0 + ((i + 1) / cols) * span;
    if (t1 <= 0 || t0 >= buf.duration) continue;
    const s0 = Math.max(0, Math.floor(t0 * rate));
    const s1 = Math.min(buf.length, Math.max(s0 + 1, Math.floor(t1 * rate)));
    let lo = 1;
    let hi = -1;
    if (s1 - s0 >= BUCKET) {
      const b1 = Math.min(peaks.min.length, Math.ceil(s1 / BUCKET));
      for (let b = Math.floor(s0 / BUCKET); b < b1; b++) {
        if (peaks.min[b] < lo) lo = peaks.min[b];
        if (peaks.max[b] > hi) hi = peaks.max[b];
      }
    } else {
      for (let s = s0; s < s1; s++) {
        let v = 0;
        for (const c of chans) v += c[s];
        v *= k;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (hi < lo) continue;
    const t = (t0 + t1) / 2;
    const inside = t >= range[0] && t <= range[1];
    ctx.fillStyle = inside ? fg : muted;
    ctx.globalAlpha = inside ? 1 : 0.55;
    const top = mid - hi * peaks.scale * (mid - 2);
    const bot = mid - lo * peaks.scale * (mid - 2);
    ctx.fillRect(i / dpr, top, colW, Math.max(colW, bot - top));
  }
  ctx.globalAlpha = 1;

  // régua de tempo
  if (opts.ruler) {
    const step = STEPS.find((s) => (s / span) * w >= 72) ?? 600;
    ctx.fillStyle = muted;
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (let t = Math.ceil(v0 / step) * step; t <= v1; t += step) {
      const px = Math.round(x(t)) + 0.5;
      ctx.globalAlpha = 0.5;
      ctx.fillRect(px - 0.5, waveH, 1, 4);
      ctx.globalAlpha = 1;
      const label = step < 1 ? fmt(t) : fmt(t, false);
      const tw = ctx.measureText(label).width;
      if (px + 3 + tw < w) ctx.fillText(label, px + 3, waveH + 9);
    }
  }

  // janela do zoom no mini mapa
  if (opts.viewport) {
    const a = x(opts.viewport[0]);
    const b = x(opts.viewport[1]);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.9;
    ctx.strokeRect(a + 0.5, 0.5, Math.max(2, b - a - 1), h - 1);
    ctx.globalAlpha = 1;
  }

  if (opts.head != null) {
    ctx.fillStyle = sun;
    ctx.fillRect(Math.round(x(opts.head)) - 1, 0, 2, waveH);
  }
}

export function SoundTrimmer({
  buf,
  range,
  setRange,
  head,
  playing,
  onPlay,
  onStop,
}: {
  buf: AudioBuffer;
  range: Range;
  setRange: (r: Range) => void;
  head: number | null;
  playing: boolean;
  /** Toca de `from` até `to` (segundos). */
  onPlay: (from: number, to: number) => void;
  onStop: () => void;
}) {
  const duration = buf.duration;
  const peaks = useMemo(() => buildPeaks(buf), [buf]);
  const box = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLCanvasElement>(null);
  const map = useRef<HTMLCanvasElement>(null);
  const [view, setViewState] = useState<Range>([0, duration]);
  const viewRef = useRef(view);
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<0 | 1 | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const anim = useRef(0);
  const hintTimer = useRef<number | undefined>(undefined);
  const lastAuto = useRef(0);
  const adjusts = useRef<number[]>([]);

  const clampView = ([a, b]: Range): Range => {
    let span = Math.min(duration, Math.max(Math.min(MIN_SPAN, duration), b - a));
    let s = Math.max(0, Math.min(a, duration - span));
    if (!Number.isFinite(s)) s = 0;
    if (!Number.isFinite(span)) span = duration;
    return [s, s + span];
  };

  const setView = (v: Range) => {
    const c = clampView(v);
    viewRef.current = c;
    setViewState(c);
  };

  /** Leva a janela até `target` numa animação curta. */
  const animateView = (target: Range) => {
    cancelAnimationFrame(anim.current);
    const from = viewRef.current;
    const to = clampView(target);
    const t0 = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / 220);
      const e = 1 - (1 - p) ** 3;
      setView([from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e]);
      if (p < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };

  useEffect(() => {
    cancelAnimationFrame(anim.current);
    setView([0, duration]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buf]);

  useEffect(
    () => () => {
      cancelAnimationFrame(anim.current);
      window.clearTimeout(hintTimer.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (main.current)
      draw(main.current, buf, peaks, view, range, { ruler: true, head });
    if (map.current)
      draw(map.current, buf, peaks, [0, duration], range, {
        ruler: false,
        head,
        viewport: view[1] - view[0] < duration - 1e-3 ? view : undefined,
      });
  }, [buf, peaks, view, range, head, width, duration]);

  const flash = (text: string) => {
    setHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 2200);
  };

  const span = view[1] - view[0];
  const zoom = duration / span;
  const pct = (t: number) => ((t - view[0]) / span) * 100;
  const timeAt = (clientX: number, clamp = true) => {
    const r = box.current!.getBoundingClientRect();
    const v = viewRef.current;
    const raw = (clientX - r.left) / r.width;
    const f = clamp ? Math.max(0, Math.min(1, raw)) : raw;
    return v[0] + f * (v[1] - v[0]);
  };

  /** Zoom mantendo o instante `at` parado no mesmo lugar da tela. */
  const zoomBy = (factor: number, at?: number) => {
    const v = viewRef.current;
    const s = v[1] - v[0];
    const anchor = at ?? (range[0] + range[1]) / 2;
    const f = (anchor - v[0]) / s;
    const ns = Math.min(duration, Math.max(MIN_SPAN, s / factor));
    animateView([anchor - f * ns, anchor - f * ns + ns]);
  };

  const fitSelection = () => {
    const len = range[1] - range[0];
    const pad = Math.max(len * 0.35, 0.15);
    animateView([range[0] - pad, range[1] + pad]);
  };

  /** Regras do trecho: dentro do arquivo, entre 0,1 s e o máximo. */
  const moveHandle = (which: 0 | 1, t: number) => {
    const [a, b] = rangeRef.current;
    if (which === 0) {
      const na = Math.min(Math.max(t, b - MAX_SOUND_SECONDS, 0), b - MIN_LEN);
      setRange([na, b]);
    } else {
      const nb = Math.max(
        Math.min(t, a + MAX_SOUND_SECONDS, duration),
        a + MIN_LEN,
      );
      setRange([a, nb]);
    }
  };

  const secPerPx = () =>
    (viewRef.current[1] - viewRef.current[0]) / (box.current?.clientWidth || 1);

  /** Depois de soltar uma alça, toca um pedacinho do corte para conferir. */
  const previewEdge = (which: 0 | 1) => {
    const [a, b] = rangeRef.current;
    if (which === 0) onPlay(a, Math.min(b, a + 1.2));
    else onPlay(Math.max(a, b - 1.2), b);
  };

  const dragHandle = (which: 0 | 1) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).focus();
    onStop();
    setActive(which);
    const started = performance.now();
    const trail: { t: number; x: number }[] = [];
    const move = (ev: PointerEvent) => {
      moveHandle(which, timeAt(ev.clientX, false));
      const now = performance.now();
      trail.push({ t: now, x: ev.clientX });
      while (trail.length && now - trail[0].t > 700) trail.shift();
      // a pessoa está mexendo pouco, devagar, num ponto só: aproxima ali
      const xs = trail.map((p) => p.x);
      const still =
        trail.length > 4 && Math.max(...xs) - Math.min(...xs) < 18;
      if (
        still &&
        now - started > 900 &&
        now - lastAuto.current > 1100 &&
        secPerPx() > FINE_SPP
      ) {
        lastAuto.current = now;
        zoomBy(3, rangeRef.current[which]);
        flash("Zoom automático para ajustar com precisão");
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setActive(null);
      const now = performance.now();
      adjusts.current = [...adjusts.current.filter((t) => now - t < 6000), now];
      // várias tentativas seguidas no mesmo corte: foca no trecho
      const len = rangeRef.current[1] - rangeRef.current[0];
      const v = viewRef.current;
      if (
        adjusts.current.length >= 3 &&
        now - lastAuto.current > 1100 &&
        v[1] - v[0] > len * 2.5 &&
        secPerPx() > FINE_SPP
      ) {
        lastAuto.current = now;
        adjusts.current = [];
        fitSelection();
        flash("Zoom automático no trecho");
      }
      if (now - started > 120) previewEdge(which);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** Clique na onda: dentro do trecho arrasta ele inteiro; fora, cria um novo. */
  const dragBody = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    onStop();
    const t0 = timeAt(e.clientX);
    const x0 = e.clientX;
    const [a0, b0] = rangeRef.current;
    const len0 = b0 - a0;
    const inside = t0 >= a0 && t0 <= b0;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      const t = timeAt(ev.clientX);
      if (inside) {
        const na = Math.max(0, Math.min(duration - len0, a0 + (t - t0)));
        setRange([na, na + len0]);
      } else {
        let a = Math.min(t0, t);
        let b = Math.max(t0, t);
        if (b - a > MAX_SOUND_SECONDS) {
          if (t < t0) a = b - MAX_SOUND_SECONDS;
          else b = a + MAX_SOUND_SECONDS;
        }
        if (b - a < MIN_LEN) b = Math.min(duration, a + MIN_LEN);
        setRange([a, b]);
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moved) {
        // clique simples: o trecho passa a começar ali (mesmo tamanho)
        const na = Math.max(0, Math.min(duration - len0, t0));
        setRange([na, na + len0]);
        onPlay(na, na + len0);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // roda do mouse: zoom no ponto do cursor; Shift ou rolagem lateral: anda
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const s = v[1] - v[0];
      const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (sideways) {
        const d = (e.shiftKey ? e.deltaY : e.deltaX) || e.deltaY;
        cancelAnimationFrame(anim.current);
        setView([v[0] + (d / el.clientWidth) * s, v[1] + (d / el.clientWidth) * s]);
        return;
      }
      const f = Math.exp(-e.deltaY * 0.0025);
      const r = el.getBoundingClientRect();
      const at = v[0] + ((e.clientX - r.left) / r.width) * s;
      const frac = (at - v[0]) / s;
      const ns = Math.min(duration, Math.max(MIN_SPAN, s / f));
      cancelAnimationFrame(anim.current);
      setView([at - frac * ns, at - frac * ns + ns]);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duration]);

  /** Mini mapa: clicar ou arrastar leva a janela do zoom até ali. */
  const dragMap = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = map.current;
    if (!el) return;
    const go = (clientX: number) => {
      const r = el.getBoundingClientRect();
      const t = ((clientX - r.left) / r.width) * duration;
      const s = viewRef.current[1] - viewRef.current[0];
      cancelAnimationFrame(anim.current);
      setView([t - s / 2, t + s / 2]);
    };
    go(e.clientX);
    const move = (ev: PointerEvent) => go(ev.clientX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** Setas movem a alça em 10 ms (Shift: 100 ms). */
  const onHandleKey = (which: 0 | 1) => (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    moveHandle(which, rangeRef.current[which] + d * (e.shiftKey ? 0.1 : 0.01));
  };

  // mantém a alça em movimento visível quando o zoom está fechado
  useEffect(() => {
    if (active == null) return;
    const t = range[active];
    const v = viewRef.current;
    const s = v[1] - v[0];
    if (t < v[0]) setView([t - s * 0.1, t - s * 0.1 + s]);
    else if (t > v[1]) setView([t + s * 0.1 - s, t + s * 0.1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, active]);

  const len = range[1] - range[0];
  const zoomed = zoom > 1.01;
  const iconBtn =
    "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-soft hover:bg-hover hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div className="space-y-2">
      <div className="rounded-lg bg-main p-3">
        <div className="mb-2 flex items-center gap-1">
          <button
            onClick={() => (playing ? onStop() : onPlay(range[0], range[1]))}
            title={playing ? "Parar" : "Ouvir o trecho"}
            className="flex aspect-square h-8 w-8 min-w-8 shrink-0 items-center justify-center rounded-full bg-accent p-0 text-white hover:bg-accent-strong"
          >
            {playing ? <Icons.Pause size={15} /> : <Icons.Play size={15} />}
          </button>
          <div className="ml-2 min-w-0 flex-1 text-xs leading-tight">
            <div className="font-semibold tabular-nums text-fg">
              {fmt(range[0])} – {fmt(range[1])}
            </div>
            <div
              className={cx(
                "tabular-nums",
                len > MAX_SOUND_SECONDS + 0.01 ? "text-danger" : "text-sun",
              )}
            >
              {len.toFixed(2)}s de {MAX_SOUND_SECONDS}s
            </div>
          </div>
          <button
            className={iconBtn}
            onClick={() => zoomBy(1 / 2.5)}
            disabled={!zoomed}
            title="Afastar"
          >
            <Icons.ZoomOut size={16} />
          </button>
          <span className="w-9 text-center text-[11px] font-semibold tabular-nums text-muted">
            {zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}×
          </span>
          <button
            className={iconBtn}
            onClick={() => zoomBy(2.5)}
            disabled={span <= MIN_SPAN + 1e-3}
            title="Aproximar"
          >
            <Icons.ZoomIn size={16} />
          </button>
          <button
            className={cx(iconBtn, "w-auto px-2 text-xs font-semibold")}
            onClick={() => (zoomed ? animateView([0, duration]) : fitSelection())}
            title={zoomed ? "Ver o arquivo inteiro" : "Aproximar no trecho escolhido"}
          >
            {zoomed ? "Ver tudo" : "Focar no trecho"}
          </button>
        </div>

        <div
          ref={box}
          className="relative cursor-text touch-none select-none"
          style={{ height: MAIN_H }}
          onPointerDown={dragBody}
        >
          <canvas ref={main} className="absolute inset-0 h-full w-full" />
          {([0, 1] as const).map((w) => {
            const p = pct(range[w]);
            if (p < -1 || p > 101) return null;
            const show = active === w;
            return (
              <span
                key={w}
                role="slider"
                tabIndex={0}
                aria-label={w === 0 ? "Início do corte" : "Fim do corte"}
                aria-valuenow={Number(range[w].toFixed(2))}
                aria-valuemin={0}
                aria-valuemax={Number(duration.toFixed(2))}
                onPointerDown={dragHandle(w)}
                onKeyDown={onHandleKey(w)}
                onKeyUp={(e) =>
                  (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
                  previewEdge(w)
                }
                title={`${w === 0 ? "Início" : "Fim"} do corte (setas ajustam 10 ms, Shift 100 ms)`}
                className="group absolute -ml-2 flex w-4 cursor-ew-resize justify-center outline-none"
                style={{ left: `${p}%`, top: 0, height: MAIN_H - 16 }}
              >
                <span className="h-full w-0.5 bg-fg" />
                <span
                  className={cx(
                    "absolute top-1/2 h-6 w-2.5 -translate-y-1/2 rounded-sm bg-fg shadow transition-transform group-hover:scale-110 group-focus:bg-sun",
                    show && "scale-110 bg-sun",
                  )}
                />
                {show && (
                  <span className="pointer-events-none absolute -top-6 rounded bg-rail px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap tabular-nums text-fg shadow">
                    {fmt(range[w])}
                  </span>
                )}
              </span>
            );
          })}
          {hint && (
            <span className="pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 rounded bg-rail/90 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-soft shadow">
              {hint}
            </span>
          )}
        </div>

        {zoomed && (
          <canvas
            ref={map}
            onPointerDown={dragMap}
            title="Arraste para andar pelo arquivo"
            className="mt-2 w-full cursor-grab touch-none rounded bg-rail/60 active:cursor-grabbing"
            style={{ height: MAP_H }}
          />
        )}
      </div>
      <p className="text-xs text-muted">
        Arraste as alças ou desenhe um trecho na onda (até {MAX_SOUND_SECONDS}{" "}
        segundos). Use a roda do mouse para aproximar e Shift + roda para andar.
      </p>
    </div>
  );
}

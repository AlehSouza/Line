import { useEffect, useState, useSyncExternalStore } from 'react';
import { LITE_KEY as KEY, LITE_PARTS } from './liteBoot';

/**
 * Otimização do Cliente (Configurações → Aplicativo → Desempenho): modo leve, salvo no aparelho.
 * Cada parte liga a classe `line-lite-<parte>` no <html> (o CSS fica no fim do globals.css) e o resto
 * do app consulta `liteOn()` / `useLiteOpts()` para pausar GIFs e espaçar as prévias da transmissão.
 */
export type LitePart = (typeof LITE_PARTS)[number];
export type LiteOpts = Record<LitePart, boolean>;

const listeners = new Set<() => void>();
let opts: LiteOpts = read();

function all(v: boolean): LiteOpts {
  return Object.fromEntries(LITE_PARTS.map((k) => [k, v])) as LiteOpts;
}

function read(): LiteOpts {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!v) return all(false);
    if (v === '1') return all(true);
    const o = JSON.parse(v) as Partial<LiteOpts>;
    return Object.fromEntries(LITE_PARTS.map((k) => [k, !!o[k]])) as LiteOpts;
  } catch {
    return all(false);
  }
}

function save(next: LiteOpts) {
  opts = next;
  try {
    if (LITE_PARTS.some((k) => next[k])) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    /* sem localStorage */
  }
  if (typeof document !== 'undefined') for (const k of LITE_PARTS) document.documentElement.classList.toggle(`line-lite-${k}`, next[k]);
  for (const l of listeners) l();
}

/** Uma parte da otimização está ligada? */
export function liteOn(k: LitePart) {
  return opts[k];
}

export function setLitePart(k: LitePart, v: boolean) {
  save({ ...opts, [k]: v });
}

/** Interruptor principal: liga ou desliga todas as partes. */
export function setLiteAll(v: boolean) {
  save(all(v));
}

export function onLiteChange(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

const OFF = all(false);
export function useLiteOpts(): LiteOpts {
  return useSyncExternalStore(onLiteChange, () => opts, () => OFF);
}

/** Imagem que pode ser animada (GIF/WebP): no modo leve fica parada no primeiro quadro. */
const mayAnimate = (url: string) => /\.(gif|webp)(\?|#|$)/i.test(url);
const stills = new Map<string, Promise<string | null>>();

function firstFrame(url: string): Promise<string | null> {
  let p = stills.get(url);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          // Basta um tamanho pequeno: avatares e miniaturas raramente passam de 512 px na tela.
          const scale = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight, 1));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * scale));
          c.height = Math.max(1, Math.round(img.naturalHeight * scale));
          c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((b) => resolve(b ? URL.createObjectURL(b) : null), 'image/png');
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
    stills.set(url, p);
  }
  return p;
}

/**
 * Endereço a mostrar para uma imagem: no modo leve, GIFs e WebPs viram o primeiro quadro
 * e só animam enquanto `playing` (passar o mouse) for verdadeiro.
 */
export function useStillSrc(url: string | undefined | null, playing = false): string | undefined {
  const on = useLiteOpts().gifs;
  const want = !!url && on && !playing && mayAnimate(url);
  const [still, setStill] = useState<{ url: string; src: string | null } | null>(null);
  useEffect(() => {
    if (!want || !url) return;
    let alive = true;
    void firstFrame(url).then((src) => alive && setStill({ url, src }));
    return () => {
      alive = false;
    };
  }, [want, url]);
  if (!url) return undefined;
  if (!want) return url;
  // Quadro pronto: parado. Falhou (sem permissão para ler a imagem): mostra a original.
  if (still?.url === url) return still.src ?? url;
  return url;
}

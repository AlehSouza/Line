'use client';

import { useEffect, useMemo, useRef, useState, type InputHTMLAttributes, type RefObject, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { placeAround, useFloating } from '@/lib/floating';
import { EMOJI_FONT, EmojiPicker, loadEmojis, pushRecentEmoji, readRecent, readTone, withTone, type EmojiGroup } from './EmojiPicker';
import { cx, Icons, Input } from './ui';
import type { CustomEmoji } from '@line/shared';
import { emojiImageUrl, loadCustomEmojis, useCustomEmojis } from '@/lib/customEmojis';
import { useLine } from '@/lib/store';

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * Coloca o emoji onde está o cursor, como se a pessoa tivesse digitado: dispara o `input`
 * nativo para o `onChange` do React rodar (inclusive filtros como o do nome de canal).
 */
export function insertIntoField(el: Field, text: string) {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  if (el.maxLength > 0 && next.length > el.maxLength) return;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  if (setter) setter.call(el, next);
  else el.value = next;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  const pos = start + text.length;
  el.focus();
  requestAnimationFrame(() => el.setSelectionRange(pos, pos));
}

/** Botão de emojis para o fim de uma caixa de texto (abre o seletor padrão do Line). */
export function EmojiButton({
  target,
  className,
  size = 18,
  onPickerClose,
  custom,
  serverId,
}: {
  target: RefObject<Field | null>;
  className?: string;
  size?: number;
  onPickerClose?: () => void;
  /** Mostra também os emojis personalizados dos servidores (só em mensagens). */
  custom?: boolean;
  serverId?: string | null;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button
        type="button"
        title="Emojis"
        aria-label="Emojis"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const el = e.currentTarget;
          setAnchor((a) => (a ? null : el));
        }}
        className={cx('flex shrink-0 items-center justify-center text-muted hover:text-fg', anchor && 'text-fg', className)}
      >
        <Icons.Smile size={size} />
      </button>
      <EmojiSuggest target={target} custom={custom} serverId={serverId} />
      {anchor && (
        <EmojiPicker
          anchor={anchor}
          custom={custom ? 'text' : undefined}
          serverId={serverId}
          onClose={() => {
            setAnchor(null);
            onPickerClose?.();
          }}
          onPick={(emoji, keepOpen) => {
            if (target.current) insertIntoField(target.current, emoji);
            if (!keepOpen) setAnchor(null);
          }}
        />
      )}
    </>
  );
}

/** `Input` do Line com o botão de emojis no fim. */
export function EmojiInput({ className, wrapClassName, ...props }: InputHTMLAttributes<HTMLInputElement> & { wrapClassName?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className={cx('relative', wrapClassName)}>
      <Input {...props} ref={ref} className={cx('pr-9', className)} />
      <EmojiButton target={ref} className="absolute top-1/2 right-2.5 -translate-y-1/2" />
    </div>
  );
}

/** Caixa de texto de várias linhas com o botão de emojis no canto de baixo. */
export function EmojiTextarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="relative">
      <textarea {...props} ref={ref} className={cx(className, 'pr-9')} />
      <EmojiButton target={ref} className="absolute right-2.5 bottom-3" />
    </div>
  );
}

// ---------- sugestões ao digitar ":nome" ----------

type Entry = { e: string; name: string; codes: string[]; pt: string[]; en: string[]; order: number };

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
let indexFor: EmojiGroup[] | null = null;
let index: Entry[] = [];

function buildIndex(groups: EmojiGroup[]): Entry[] {
  if (groups === indexFor) return index;
  let order = 0;
  const out: Entry[] = [];
  for (const g of groups)
    for (const row of g.emojis) {
      const codes = (row[3] ?? '').split(' ').filter(Boolean);
      if (!codes.length) codes.push(fold(row[1]).replace(/[^a-z0-9]+/g, '_'));
      out.push({ e: row[0], name: row[1], codes, pt: fold(row[2]).split(/\s+/).filter(Boolean), en: (row[4] ?? '').split(' ').filter(Boolean), order: order++ });
    }
  indexFor = groups;
  index = out;
  return out;
}

/** Variações do que foi digitado: "chaves" também procura "chave", "keys" também "key". */
function variants(q: string): string[] {
  const out = [q];
  if (q.length > 4 && q.endsWith('es')) out.push(q.slice(0, -2));
  if (q.length > 3 && q.endsWith('s')) out.push(q.slice(0, -1));
  return out;
}

/** Nota de quão bem o emoji casa (menor é melhor) e o código que aparece na lista. */
function score(en: Entry, q: string): { s: number; code: string } | null {
  let s = Infinity;
  let code = '';
  const take = (n: number, c: string) => {
    if (n < s) {
      s = n;
      code = c;
    }
  };
  for (const v of variants(q)) {
    const extra = v === q ? 0 : 0.5;
    for (const c of en.codes) {
      if (c === v) take(0 + extra, c);
      else if (c.startsWith(v)) take(1 + extra, c);
      else if (c.split('_').some((p) => p.startsWith(v))) take(2 + extra, c);
      else if (v.length >= 3 && c.includes(v)) take(4 + extra, c);
    }
    // Palavra-chave em inglês mostra o código em inglês; em português, o nome em português.
    if (s > 3) {
      if (en.en.some((w) => w.startsWith(v))) take(3 + extra, en.codes[1] ?? en.codes[0]!);
      else if (en.pt.some((w) => w.startsWith(v))) take(3 + extra, en.codes[0]!);
    }
  }
  return s === Infinity ? null : { s, code };
}

type Hit = { e: string; name: string; code: string; s: number; order: number; custom?: CustomEmoji };

/** Emojis personalizados que combinam com o que foi digitado (os do servidor atual primeiro). */
function searchCustom(list: CustomEmoji[], raw: string, serverId: string | null | undefined, limit = 10): Hit[] {
  const q = fold(raw).replace(/-/g, '_');
  if (q.length < 2) return [];
  const hits: Hit[] = [];
  list.forEach((c, order) => {
    const s = c.name === q ? 0 : c.name.startsWith(q) ? 1 : c.name.split('_').some((p) => p.startsWith(q)) ? 2 : q.length >= 3 && c.name.includes(q) ? 4 : -1;
    if (s >= 0) hits.push({ e: c.id, name: '', code: c.name, s: s + (c.serverId === serverId ? 0 : 0.5), order, custom: c });
  });
  return hits.sort((a, b) => a.s - b.s || a.code.length - b.code.length).slice(0, limit);
}

function searchEmojis(groups: EmojiGroup[], raw: string, limit = 10): Hit[] {
  const q = fold(raw).replace(/-/g, '_');
  if (q.length < 2) return [];
  const recent = readRecent();
  const rank = (e: string) => {
    const i = recent.indexOf(e);
    return i === -1 ? 999 : i;
  };
  const hits: Hit[] = [];
  for (const en of buildIndex(groups)) {
    const m = score(en, q);
    if (m) hits.push({ e: en.e, name: en.name, code: m.code, s: m.s, order: en.order });
  }
  return hits
    .sort((a, b) => Math.floor(a.s) - Math.floor(b.s) || rank(a.e) - rank(b.e) || a.s - b.s || a.code.length - b.code.length || a.order - b.order)
    .slice(0, limit);
}

/** Código exato (":chave:", ":key:", ":chaves:") para completar ao fechar com ":". */
function exactEmoji(groups: EmojiGroup[], raw: string): string | null {
  const q = fold(raw).replace(/-/g, '_');
  const list = buildIndex(groups);
  for (const v of variants(q)) {
    const hit = list.find((en) => en.codes.includes(v));
    if (hit) return hit.e;
  }
  return null;
}

const OPEN = /(?:^|[\s([{"'])(:([\p{L}\p{N}_+\-]{2,40}))$/u;
const CLOSED = /(?:^|[\s([{"'])(:([\p{L}\p{N}_+\-]{2,40}):)$/u;

/**
 * Lista de emojis que aparece ao digitar ":" + nome (em português ou inglês) numa caixa de texto.
 * Setas escolhem, Enter/Tab colocam o emoji e Esc fecha. Fechar com ":" num nome exato também troca pelo emoji.
 * Usa o tom de pele escolhido no seletor e guarda o emoji nos Recentes.
 */
export function EmojiSuggest({
  target,
  anchor,
  custom,
  serverId,
}: {
  target: RefObject<Field | null>;
  anchor?: RefObject<HTMLElement | null>;
  /** Sugere também os emojis personalizados (entram como `:nome:`, viram o emoji ao enviar). */
  custom?: boolean;
  serverId?: string | null;
}) {
  const customAll = useCustomEmojis((s) => s.list);
  const servers = useLine((s) => s.servers);
  const customList = useMemo(() => (custom ? customAll.filter((c) => servers[c.serverId]) : []), [custom, customAll, servers]);
  const customRef = useRef(customList);
  customRef.current = customList;
  useEffect(() => {
    if (custom) void loadCustomEmojis();
  }, [custom]);
  const [groups, setGroups] = useState<EmojiGroup[] | null>(null);
  const [hit, setHit] = useState<{ start: number; end: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const bound = useRef<{ el: Field; off: () => void } | null>(null);
  const groupsRef = useRef(groups);
  groupsRef.current = groups;

  const results = useMemo(() => {
    if (!hit) return [];
    const mine = searchCustom(customList, hit.query, serverId);
    return [...mine, ...(groups ? searchEmojis(groups, hit.query) : [])].slice(0, Math.max(10, Math.min(mine.length, 15)));
  }, [groups, hit, customList, serverId]);
  const open = !!hit && closedAt !== hit.start && results.length > 0;
  const state = useRef({ open, results, active, hit });
  state.current = { open, results, active, hit };

  useEffect(() => setActive(0), [hit?.query]);
  useEffect(() => {
    box.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const ensureData = () => {
    if (groupsRef.current) return;
    const { now, fresh } = loadEmojis();
    if (now) setGroups(now);
    fresh.then(setGroups).catch(() => {});
  };

  const pick = (el: Field, e: string, start: number, end: number, c?: CustomEmoji) => {
    if (c) {
      setHit(null);
      el.setSelectionRange(start, end);
      insertIntoField(el, `:${c.name}: `);
      return;
    }
    const emoji = withTone(e, readTone());
    pushRecentEmoji(e);
    setHit(null);
    el.setSelectionRange(start, end);
    insertIntoField(el, emoji);
  };

  // Liga na caixa de texto (ela pode ser trocada: confere a cada renderização).
  useEffect(() => {
    const el = target.current;
    if (bound.current?.el === el) return;
    bound.current?.off();
    bound.current = null;
    if (!el) return;

    const read = () => {
      if (document.activeElement !== el || el.selectionStart !== el.selectionEnd) return setHit(null);
      const caret = el.selectionStart ?? el.value.length;
      const m = OPEN.exec(el.value.slice(0, caret));
      if (!m) {
        setHit(null);
        setClosedAt(null);
        return;
      }
      ensureData();
      const start = caret - m[1]!.length;
      setHit((h) => (h && h.start === start && h.end === caret ? h : { start, end: caret, query: m[2]! }));
    };

    const onInput = (ev: Event) => {
      const caret = el.selectionStart ?? el.value.length;
      const closed = CLOSED.exec(el.value.slice(0, caret));
      const g = groupsRef.current;
      // Nome exato de um emoji personalizado: fica como está (vira o emoji ao enviar).
      if (closed && customRef.current.some((c) => c.name === closed[2])) {
        setHit(null);
        return;
      }
      if (closed && g && !(ev as InputEvent).isComposing) {
        const e = exactEmoji(g, closed[2]!);
        if (e) {
          const start = caret - closed[1]!.length;
          // Depois do React tratar a digitação, troca ":nome:" pelo emoji.
          setTimeout(() => {
            if (el.value.slice(start, caret) === closed[1]) pick(el, e, start, caret);
          }, 0);
          return;
        }
      }
      read();
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.target !== el || ev.isComposing) return;
      const { open, results, active, hit } = state.current;
      if (!open || !hit) return;
      const stop = () => {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      };
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        stop();
        const d = ev.key === 'ArrowDown' ? 1 : -1;
        setActive((i) => (i + d + results.length) % results.length);
      } else if ((ev.key === 'Enter' && !ev.shiftKey) || ev.key === 'Tab') {
        stop();
        const r = results[Math.min(active, results.length - 1)];
        if (r) pick(el, r.e, hit.start, hit.end, r.custom);
      } else if (ev.key === 'Escape') {
        stop();
        setClosedAt(hit.start);
      }
    };

    const onBlur = () => setHit(null);
    const onCaret = () => requestAnimationFrame(read);
    el.addEventListener('input', onInput);
    el.addEventListener('click', onCaret);
    el.addEventListener('keyup', onCaret);
    el.addEventListener('focus', onCaret);
    el.addEventListener('blur', onBlur);
    // Na captura da janela: chega antes do Enter que envia a mensagem.
    window.addEventListener('keydown', onKey, true);
    bound.current = {
      el,
      off: () => {
        el.removeEventListener('input', onInput);
        el.removeEventListener('click', onCaret);
        el.removeEventListener('keyup', onCaret);
        el.removeEventListener('focus', onCaret);
        el.removeEventListener('blur', onBlur);
        window.removeEventListener('keydown', onKey, true);
      },
    };
  });
  useEffect(
    () => () => {
      bound.current?.off();
      bound.current = null;
    },
    [],
  );

  const { style } = useFloating(
    box,
    (w, h, lock) => {
      const a = anchor?.current ?? target.current;
      if (!a) return null;
      return placeAround(a.getBoundingClientRect(), w, h, { prefer: 'above', lock, gap: 8 });
    },
  );

  if (!open || typeof document === 'undefined') return null;
  const a = anchor?.current ?? target.current;
  const width = Math.max(260, Math.min(420, a?.getBoundingClientRect().width ?? 320));
  return createPortal(
    <div
      ref={box}
      style={{ ...style, width }}
      onMouseDown={(e) => e.preventDefault()}
      className="fixed z-[85] max-h-80 overflow-y-auto rounded-xl border border-edge bg-rail p-2 shadow-2xl"
    >
      <p className="truncate px-2 pt-1 pb-1.5 text-xs font-semibold text-muted">
        Emojis que combinam com <span className="text-fg">:{hit!.query}</span>
      </p>
      {results.map((r, i) => (
        <button
          key={r.custom ? `c:${r.e}` : r.e}
          type="button"
          data-active={i === active}
          onMouseEnter={() => setActive(i)}
          onClick={() => {
            const el = target.current;
            if (el && hit) pick(el, r.e, hit.start, hit.end, r.custom);
          }}
          className={cx('flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left', i === active && 'bg-hover')}
        >
          {r.custom ? (
            <img src={emojiImageUrl(r.custom)} alt="" className="h-6 w-6 shrink-0 object-contain" />
          ) : (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center text-[20px] leading-none" style={{ fontFamily: EMOJI_FONT }}>
              {withTone(r.e, readTone())}
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-[15px] font-medium">:{r.code}:</span>
          <span className="max-w-[45%] shrink-0 truncate text-xs text-muted">{r.custom ? servers[r.custom.serverId]?.name : r.name}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

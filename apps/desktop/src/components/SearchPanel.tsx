'use client';

import { formatMessageTime } from '../lib/msgtime';
import type { Channel, Message } from '@line/shared';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { renderMarkdown } from '@/lib/markdown';
import { jumpToMessage } from '@/lib/session';
import { dmTitle, useLine } from '@/lib/store';
import { Avatar, cx, Icons, MessageSkeletons } from './ui';

type Key = 'de' | 'em' | 'tem' | 'menciona' | 'durante' | 'antes' | 'depois';
const DATE_KEYS: Key[] = ['durante', 'antes', 'depois'];
const KEYS_RE = 'de|em|tem|menciona|durante|antes|depois';
const FILTERS: { key: Key; title: string; hint: string; icon: ReactNode }[] = [
  { key: 'de', title: 'De um usuário específico', hint: 'usuário', icon: <Icons.User size={20} /> },
  { key: 'em', title: 'Enviado em um canal específico', hint: 'canal', icon: <Icons.Hash size={20} /> },
  { key: 'tem', title: 'Inclui um tipo específico de dados', hint: 'link, anexo, imagem ou arquivo', icon: <Icons.Paperclip size={20} /> },
  { key: 'menciona', title: 'Menciona um usuário específico', hint: 'usuário', icon: <Icons.AtSign size={20} /> },
  { key: 'durante', title: 'Enviado em um dia específico', hint: 'data', icon: <Icons.Calendar size={20} /> },
  { key: 'antes', title: 'Enviado antes de uma data', hint: 'data', icon: <Icons.Calendar size={20} /> },
  { key: 'depois', title: 'Enviado depois de uma data', hint: 'data', icon: <Icons.Calendar size={20} /> },
];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const pad = (n: number) => String(n).padStart(2, '0');
const fmtDay = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};

/** "hoje", "ontem", "25/12/2026", "25/12" ou "2026-12-25" viram o começo daquele dia (hora local). */
function parseDay(v: string): Date | null {
  const t = v.trim().toLowerCase();
  if (t === 'hoje') return today();
  if (t === 'ontem') return addDays(today(), -1);
  let y: number, m: number, d: number;
  const br = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) [y, m, d] = [+iso[1]!, +iso[2]!, +iso[3]!];
  else if (br) {
    d = +br[1]!;
    m = +br[2]!;
    y = br[3] ? +br[3] : new Date().getFullYear();
    if (y < 100) y += 2000;
  } else return null;
  const out = new Date(y, m - 1, d);
  return out.getMonth() === m - 1 && out.getDate() === d ? out : null;
}

/** Calendário pequeno para escolher o dia dos filtros de data. */
function DayPicker({ onPick }: { onPick: (d: Date) => void }) {
  const [month, setMonth] = useState(() => {
    const t = today();
    return new Date(t.getFullYear(), t.getMonth(), 1);
  });
  const t = today().getTime();
  const first = month.getDay();
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const nav = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  return (
    <div className="px-1 pb-1">
      <div className="flex gap-1.5 px-1 pt-1 pb-2">
        {[
          ['Hoje', today()],
          ['Ontem', addDays(today(), -1)],
        ].map(([label, d]) => (
          <button key={label as string} onClick={() => onPick(d as Date)} className="rounded-md bg-rail px-2.5 py-1 text-xs font-semibold text-soft hover:bg-accent/15 hover:text-fg">
            {label as string}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between px-1 pb-1">
        <button title="Mês anterior" onClick={() => nav(-1)} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg">
          <Icons.ChevronLeft size={16} />
        </button>
        <span className="text-sm font-semibold capitalize">
          {MONTHS[month.getMonth()]} de {month.getFullYear()}
        </span>
        <button title="Próximo mês" onClick={() => nav(1)} className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg">
          <Icons.ChevronRight size={16} />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((w, i) => (
          <span key={i} className="py-1 text-[11px] font-bold text-muted">
            {w}
          </span>
        ))}
        {cells.map((d, i) =>
          d ? (
            <button
              key={i}
              onClick={() => onPick(d)}
              disabled={d.getTime() > t}
              className={cx(
                'h-8 rounded-md text-sm disabled:opacity-30 disabled:hover:bg-transparent',
                d.getTime() === t ? 'bg-accent font-bold text-white' : 'text-soft hover:bg-accent/15 hover:text-fg',
              )}
            >
              {d.getDate()}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </div>
  );
}
const HAS = ['link', 'anexo', 'imagem', 'arquivo'];

/** Separa "de:ana em:geral tem:link oi" em filtros e texto livre. */
function parse(input: string) {
  const out: Partial<Record<Key, string>> = {};
  const text = input
    .replace(new RegExp(`(^|\\s)(${KEYS_RE}):(\\S+)`, 'gi'), (_, sp: string, k: string, v: string) => {
      out[k.toLowerCase() as Key] = v;
      return sp;
    })
    .trim();
  return { ...out, text };
}

/** Campo de busca no topo da coluna da direita. */
export function SearchBox({
  serverId,
  dm,
  onSearch,
  onClear,
  active,
}: {
  serverId?: string;
  /** Conversa direta ou grupo: busca só nela, e "de:"/"menciona:" sugerem quem participa. */
  dm?: Channel;
  onSearch: (query: string) => void;
  onClear: () => void;
  active: boolean;
}) {
  const server = useLine((s) => (serverId ? s.servers[serverId] : undefined));
  const serverMembers = useLine((s) => (serverId ? s.members[serverId] : undefined));
  const meId = useLine((s) => s.me?.id);
  const users = useLine((s) => s.users);
  const members = dm ? Object.fromEntries((dm.recipients ?? []).map((r) => [r.id, r])) : serverMembers;
  const placeLabel = dm ? dmTitle(dm, meId, users) : server?.name ?? '';
  const filters = dm ? FILTERS.filter((f) => f.key !== 'em') : FILTERS;
  const channels = useLine((s) => s.channels);
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  // Último pedaço digitado: se é "chave:parcial", mostra sugestões.
  const last = value.match(new RegExp(`(?:^|\\s)(${KEYS_RE}):(\\S*)$`, 'i'));
  const dateKey = !!last && DATE_KEYS.includes(last[1]!.toLowerCase() as Key);
  const suggestions = useMemo(() => {
    if (!last) return [];
    const key = last[1]!.toLowerCase() as Key;
    const part = last[2]!.toLowerCase();
    if (DATE_KEYS.includes(key)) return [];
    if (key === 'tem') return HAS.filter((h) => h.startsWith(part)).map((h) => ({ value: h, label: h, icon: <Icons.Paperclip size={16} /> }));
    if (key === 'em' && !dm) return [];
    if (key === 'em')
      return Object.values(channels)
        .filter((c) => c.serverId === serverId && c.type === 'text' && c.name.toLowerCase().includes(part))
        .slice(0, 8)
        .map((c) => ({ value: c.name, label: c.name, icon: <Icons.Hash size={16} /> }));
    return Object.keys(members ?? {})
      .map((id) => users[id] ?? dm?.recipients?.find((r) => r.id === id))
      .filter((u) => u && (u.username.includes(part) || u.displayName.toLowerCase().includes(part)))
      .slice(0, 8)
      .map((u) => ({
        value: u!.username,
        label: u!.displayName,
        sub: u!.username,
        icon: <Avatar name={u!.displayName} color={u!.avatarColor} src={u!.avatarUrl} size={20} />,
      }));
  }, [last?.[1], last?.[2], channels, members, users, serverId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setSel(0), [suggestions.length]);

  function complete(v: string) {
    setValue((cur) => cur.replace(/(\S*)$/, (tok) => `${tok.slice(0, tok.indexOf(':') + 1)}${v} `));
    input.current?.focus();
  }
  function addKey(k: Key) {
    setValue((cur) => `${cur.trim() ? `${cur.trimEnd()} ` : ''}${k}:`);
    input.current?.focus();
  }
  function submit() {
    if (!value.trim()) return;
    setFocused(false);
    input.current?.blur();
    onSearch(value.trim());
  }

  const showFilters = focused && !last;
  const showSuggest = focused && !!last && suggestions.length > 0;
  const showCalendar = focused && dateKey;

  return (
    <div className="relative">
      <label className={cx('flex h-8 items-center gap-2 rounded-md bg-rail px-2.5 text-sm', focused && 'ring-1 ring-accent')}>
        <input
          ref={input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 120)}
          onKeyDown={(e) => {
            if (showSuggest && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              setSel((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length);
            } else if (e.key === 'Enter' || e.key === 'Tab') {
              if (showSuggest) {
                e.preventDefault();
                complete(suggestions[sel]!.value);
              } else if (e.key === 'Enter') submit();
            } else if (e.key === 'Escape') input.current?.blur();
          }}
          placeholder={`Buscar ${placeLabel}`}
          className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-muted"
        />
        {value || active ? (
          <button
            title="Limpar"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setValue('');
              onClear();
            }}
            className="text-muted hover:text-fg"
          >
            <Icons.X size={16} />
          </button>
        ) : (
          <Icons.Search size={16} className="text-muted" />
        )}
      </label>

      {(showFilters || showSuggest || showCalendar) && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute top-full right-0 z-40 mt-2 max-h-[70vh] w-[340px] overflow-y-auto rounded-xl border border-edge bg-side p-2 shadow-2xl"
        >
          {showCalendar ? (
            <DayPicker onPick={(d) => complete(fmtDay(d))} />
          ) : showFilters ? (
            <>
              <p className="px-2 pt-1 pb-2 text-xs font-bold text-muted">Filtros</p>
              {filters.map((f) => (
                <button key={f.key} onClick={() => addKey(f.key)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent/10">
                  <span className="text-soft">{f.icon}</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">{f.title}</span>
                    <span className="block text-xs text-muted">
                      <strong className="text-soft">{f.key}:</strong> {f.hint}
                    </span>
                  </span>
                </button>
              ))}
            </>
          ) : (
            suggestions.map((sg, i) => (
              <button
                key={sg.value}
                onClick={() => complete(sg.value)}
                onMouseEnter={() => setSel(i)}
                className={cx('flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm', i === sel ? 'bg-accent/15 text-fg' : 'text-soft')}
              >
                <span className="text-muted">{sg.icon}</span>
                <span className="truncate">{sg.label}</span>
                {(sg as { sub?: string }).sub && <span className="truncate text-xs text-muted">{(sg as { sub?: string }).sub}</span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** Resultados da busca, no lugar da lista de membros. */
export function SearchResults({ serverId, channelId: inChannel, query }: { serverId?: string; channelId?: string; query: string }) {
  const channels = useLine((s) => s.channels);
  const users = useLine((s) => s.users);
  const myUsername = useLine((s) => s.me?.username);
  const [results, setResults] = useState<Message[] | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(true);
  const [oldFirst, setOldFirst] = useState(false);

  const params = useMemo((): Record<string, string | undefined> | string => {
    const p = parse(query);
    // Datas: "durante" pega o dia inteiro, "antes" termina no começo do dia, "depois" começa no dia seguinte.
    let after: Date | undefined;
    let before: Date | undefined;
    for (const k of DATE_KEYS) {
      const v = p[k];
      if (!v) continue;
      const d = parseDay(v);
      if (!d) return `Não entendi a data "${v}". Use, por exemplo, ${fmtDay(today())}, hoje ou ontem.`;
      if (k === 'durante') [after, before] = [d, addDays(d, 1)];
      else if (k === 'antes') before = d;
      else after = addDays(d, 1);
    }
    const dates = { after: after?.toISOString(), before: before?.toISOString(), sort: oldFirst ? 'old' : undefined };
    let channelId: string | undefined;
    if (p.em) {
      const name = p.em.replace(/^#/, '').toLowerCase();
      channelId = Object.values(channels).find((c) => c.serverId === serverId && c.type === 'text' && c.name.toLowerCase() === name)?.id ?? '__none__';
    }
    if (inChannel) return { channel: inChannel, q: p.text, author: p.de, mentions: p.menciona, has: p.tem?.toLowerCase(), ...dates };
    return { server: serverId, q: p.text, author: p.de, in: channelId, mentions: p.menciona, has: p.tem?.toLowerCase(), ...dates };
  }, [query, serverId, inChannel, oldFirst]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    setResults(null);
    setError('');
    if (typeof params === 'string') {
      setError(params);
      setResults([]);
      return;
    }
    api
      .search(params)
      .then((r) => live && (setResults(r), setMore(r.length === 25)))
      .catch((e: Error) => live && (setError(e.message), setResults([])));
    return () => {
      live = false;
    };
  }, [params]);

  async function loadMore() {
    if (!results || typeof params === 'string') return;
    const next = await api.search({ ...params, offset: String(results.length) });
    setResults([...results, ...next]);
    setMore(next.length === 25);
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
      <div className="flex items-center justify-between gap-2 px-1 pb-2">
        <p className="text-xs font-bold tracking-wide text-muted uppercase">
          {results ? `${results.length}${more && results.length ? '+' : ''} ${results.length === 1 ? 'resultado' : 'resultados'}` : 'Buscando…'}
        </p>
        <div className="flex shrink-0 rounded-md bg-rail p-0.5 text-[11px] font-semibold">
          {[
            [false, 'Recentes'],
            [true, 'Antigas'],
          ].map(([v, label]) => (
            <button
              key={label as string}
              onClick={() => setOldFirst(v as boolean)}
              className={cx('rounded px-2 py-0.5', oldFirst === v ? 'bg-hover text-fg' : 'text-muted hover:text-fg')}
            >
              {label as string}
            </button>
          ))}
        </div>
      </div>
      {!results && <MessageSkeletons count={4} />}
      {error && <p className="px-1 py-6 text-center text-sm text-muted">{error}</p>}
      {results?.length === 0 && !error && (
        <div className="py-12 text-center text-sm text-muted">
          <Icons.Search size={32} className="mx-auto mb-2 opacity-60" />
          Nada encontrado.
        </div>
      )}
      <div className="space-y-2">
        {results?.map((m) => {
          const ch = channels[m.channelId];
          const author = users[m.author.id] ?? m.author;
          return (
            <button
              key={m.id}
              onClick={() => void jumpToMessage(m)}
              className="block w-full rounded-lg border border-edge bg-main/60 p-2.5 text-left hover:border-accent/50 hover:bg-hover"
            >
              {!inChannel && (
                <p className="mb-1.5 flex items-center gap-1 truncate text-xs font-semibold text-muted">
                  {ch?.type === 'thread' ? <Icons.Thread size={12} /> : <Icons.Hash size={12} />}
                  {ch?.name ?? 'canal'}
                </p>
              )}
              <div className="flex gap-2.5">
                <Avatar name={author.displayName} color={author.avatarColor} src={author.avatarUrl} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-semibold" style={{ color: author.avatarColor }}>
                      {author.displayName}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted">
                      {formatMessageTime(m.createdAt)}
                    </span>
                  </p>
                  {m.content && <div className="line-clamp-4 text-sm break-words whitespace-pre-wrap text-soft">{renderMarkdown(m.content, myUsername)}</div>}
                  {m.attachments.length > 0 && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-muted">
                      <Icons.Paperclip size={12} /> {m.attachments.length} {m.attachments.length === 1 ? 'anexo' : 'anexos'}
                    </p>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
      {results && more && results.length > 0 && (
        <button onClick={() => void loadMore()} className="mt-3 w-full rounded-lg py-2 text-sm text-accent hover:bg-hover">
          Carregar mais
        </button>
      )}
    </div>
  );
}

'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { useLine } from '@/lib/store';
import { Avatar, cx, Icons } from './ui';

/** Resposta de GET /servers/{id}/stats. */
export interface ServerStatsData {
  days: number;
  members: number;
  since: string;
  /** Desde quando saídas e tempo de voz são contados (null = ainda não começou). */
  trackingSince: string | null;
  current: StatsPeriod;
  previous: StatsPeriod;
  daily: { day: string; joins: number; leaves: number; messages: number; voiceSeconds: number }[];
  /** [dia da semana 0 = domingo][hora 0..23]: mensagens + entradas na voz. */
  heatmap: number[][];
  textChannels: StatsItem[];
  voiceChannels: StatsItem[];
  topChatters: StatsItem[];
  topVoice: StatsItem[];
}
interface StatsPeriod {
  joins: number;
  leaves: number;
  messages: number;
  voiceSeconds: number;
  activeMembers: number;
}
interface StatsItem {
  id: string;
  name: string;
  value: number;
}

const RANGES = [7, 30, 90] as const;
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const JOIN = '#10b981';
const LEAVE = '#f43f5e';

const num = (n: number) => n.toLocaleString('pt-BR');

function duration(seconds: number) {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${num(h)} h ${rest} min` : `${num(h)} h`;
}

function dayLabel(day: string, long = false) {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return long
    ? date.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
    : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

/** Todos os dias do período, inclusive os sem nada, no fuso de quem olha. */
function fillDays(data: ServerStatsData) {
  const byDay = new Map(data.daily.map((d) => [d.day, d]));
  const out: ServerStatsData['daily'] = [];
  const today = new Date();
  for (let i = data.days - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push(byDay.get(key) ?? { day: key, joins: 0, leaves: 0, messages: 0, voiceSeconds: 0 });
  }
  return out;
}

/** Aba "Estatísticas" das configurações do servidor (só o dono vê). */
export function ServerStats({ serverId }: { serverId: string }) {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<ServerStatsData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    api
      .serverStats(serverId, days, -new Date().getTimezoneOffset())
      .then((d) => alive && setData(d))
      .catch((e) => {
        if (!alive) return;
        if (e instanceof ApiError && e.status === 404) {
          // Servidor ainda sem as estatísticas: em desenvolvimento mostra um exemplo para ver o layout.
          if (process.env.NODE_ENV === 'development') setData(demoStats(days));
          setError('As estatísticas ficam disponíveis assim que o Line receber a próxima atualização.');
        } else setError((e as Error).message);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [serverId, days]);

  return (
    <div className="max-w-4xl">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Estatísticas</h2>
          <p className="mt-1 text-sm text-soft">Como o seu servidor está crescendo e quando a galera aparece. Só você, como dono, vê esta página.</p>
        </div>
        <div className="flex rounded-lg border border-edge bg-side p-0.5" role="tablist" aria-label="Período">
          {RANGES.map((r) => (
            <button
              key={r}
              role="tab"
              aria-selected={days === r}
              onClick={() => setDays(r)}
              className={cx('rounded-md px-3 py-1.5 text-sm font-medium', days === r ? 'bg-hover text-fg' : 'text-soft hover:text-fg')}
            >
              {r} dias
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="mb-5 flex items-center gap-3 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-sm">
          <Icons.Warning size={18} className="shrink-0 text-amber-400" />
          <span>
            {error}
            {data && ' Os números abaixo são só um exemplo.'}
          </span>
        </div>
      )}

      {!data && loading && <p className="text-sm text-muted">Carregando…</p>}
      {data && <StatsBody data={data} loading={loading} />}
    </div>
  );
}

function StatsBody({ data, loading }: { data: ServerStatsData; loading: boolean }) {
  const days = useMemo(() => fillDays(data), [data]);
  const c = data.current;
  const p = data.previous;
  const tracking = data.trackingSince && data.trackingSince > data.since ? data.trackingSince : null;

  return (
    <div className={cx('flex flex-col gap-5 transition-opacity', loading && 'opacity-60')}>
      <div className="grid grid-cols-3 gap-3 max-lg:grid-cols-2">
        <Tile label="Membros" value={num(data.members)} hint={`${c.joins - c.leaves >= 0 ? '+' : ''}${num(c.joins - c.leaves)} no período`} />
        <Tile label="Membros ativos" value={num(c.activeMembers)} now={c.activeMembers} before={p.activeMembers} hint="mandaram mensagem ou entraram na voz" />
        <Tile label="Mensagens" value={num(c.messages)} now={c.messages} before={p.messages} />
        <Tile label="Tempo em voz" value={duration(c.voiceSeconds)} now={c.voiceSeconds} before={p.voiceSeconds} />
        <Tile label="Entradas" value={num(c.joins)} now={c.joins} before={p.joins} />
        <Tile label="Saídas" value={num(c.leaves)} now={c.leaves} before={p.leaves} invert />
      </div>

      {tracking && (
        <p className="-mt-2 text-xs text-muted">
          Saídas e tempo de voz são contados desde {new Date(tracking).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}. Antes disso
          aparecem só as entradas de quem ainda está no servidor.
        </p>
      )}

      <Card title="Entradas e saídas" legend={[{ color: JOIN, label: 'Entraram' }, { color: LEAVE, label: 'Saíram' }]}>
        <JoinsChart days={days} />
      </Card>

      <ActivityCard days={days} />

      <Card title="Horários de pico" subtitle="Mensagens e entradas nos canais de voz, no seu horário.">
        <Heatmap heat={data.heatmap} />
      </Card>

      <div className="grid grid-cols-2 gap-5 max-lg:grid-cols-1">
        <Card title="Canais de texto mais usados">
          <BarList items={data.textChannels} format={(v) => `${num(v)} ${v === 1 ? 'mensagem' : 'mensagens'}`} icon={<Icons.Hash size={16} />} empty="Ninguém mandou mensagem neste período." />
        </Card>
        <Card title="Canais de voz mais usados">
          <BarList items={data.voiceChannels} format={duration} icon={<Icons.Speaker size={16} />} empty="Ninguém entrou nos canais de voz neste período." />
        </Card>
        <Card title="Quem mais conversa">
          <PeopleList items={data.topChatters} format={(v) => `${num(v)} ${v === 1 ? 'mensagem' : 'mensagens'}`} empty="Ninguém mandou mensagem neste período." />
        </Card>
        <Card title="Quem mais fica na voz">
          <PeopleList items={data.topVoice} format={duration} empty="Ninguém entrou nos canais de voz neste período." />
        </Card>
      </div>
    </div>
  );
}

function Tile({ label, value, hint, now, before, invert }: { label: string; value: string; hint?: string; now?: number; before?: number; invert?: boolean }) {
  let delta: ReactNode = null;
  if (now !== undefined && before !== undefined && (now > 0 || before > 0)) {
    const pct = before === 0 ? null : Math.round(((now - before) / before) * 100);
    const up = now >= before;
    const good = invert ? !up : up;
    delta = (
      <span className={cx('text-xs font-semibold', now === before ? 'text-muted' : good ? 'text-emerald-500' : 'text-rose-500')}>
        {now === before ? 'igual ao período anterior' : `${up ? '▲' : '▼'} ${pct === null ? 'novo' : `${Math.abs(pct)}%`} vs. período anterior`}
      </span>
    );
  }
  return (
    <div className="rounded-xl border border-edge bg-side p-4">
      <p className="text-xs font-bold tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      <div className="mt-1 flex min-h-4 flex-col">
        {delta}
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </div>
    </div>
  );
}

function Card({ title, subtitle, legend, right, children }: { title: string; subtitle?: string; legend?: { color: string; label: string }[]; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-edge bg-side p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
        </div>
        {legend && (
          <div className="flex gap-3 text-xs text-soft">
            {legend.map((l) => (
              <span key={l.label} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm" style={{ background: l.color }} />
                {l.label}
              </span>
            ))}
          </div>
        )}
        {right}
      </div>
      {children}
    </section>
  );
}

/** Dica que segue o mouse dentro de um gráfico. */
function useTip() {
  const [tip, setTip] = useState<{ x: number; y: number; body: ReactNode } | null>(null);
  const show = (e: React.MouseEvent, body: ReactNode) => {
    const box = (e.currentTarget as HTMLElement).closest('[data-chart]')!.getBoundingClientRect();
    setTip({ x: e.clientX - box.left, y: e.clientY - box.top, body });
  };
  const node = tip && (
    <div
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-edge bg-main px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg"
      style={{ left: tip.x, top: tip.y - 10 }}
    >
      {tip.body}
    </div>
  );
  return { show, hide: () => setTip(null), node };
}

/** Rótulos do eixo X: no máximo uns 7, para não embolar. */
function axisLabels(days: { day: string }[]) {
  const step = Math.max(1, Math.ceil(days.length / 7));
  return days.map((d, i) => ((days.length - 1 - i) % step === 0 ? dayLabel(d.day) : ''));
}

function JoinsChart({ days }: { days: ServerStatsData['daily'] }) {
  const tip = useTip();
  const max = Math.max(1, ...days.map((d) => Math.max(d.joins, d.leaves)));
  const labels = axisLabels(days);
  const total = days.reduce((a, d) => a + d.joins + d.leaves, 0);
  if (total === 0) return <Empty>Ninguém entrou nem saiu neste período.</Empty>;
  return (
    <div data-chart className="relative" onMouseLeave={tip.hide}>
      <div className="flex h-40 gap-0.5">
        {days.map((d) => (
          <div
            key={d.day}
            className="group flex flex-1 flex-col"
            onMouseMove={(e) =>
              tip.show(
                e,
                <>
                  <p className="mb-0.5 font-semibold capitalize">{dayLabel(d.day, true)}</p>
                  <p style={{ color: JOIN }}>Entraram: {num(d.joins)}</p>
                  <p style={{ color: LEAVE }}>Saíram: {num(d.leaves)}</p>
                </>,
              )
            }
          >
            <div className="flex flex-1 items-end justify-center rounded-t-md group-hover:bg-hover/50">
              <div className="w-full max-w-4 rounded-t-[4px]" style={{ height: `${(d.joins / max) * 100}%`, background: JOIN }} />
            </div>
            <div className="h-px bg-edge" />
            <div className="flex flex-1 items-start justify-center rounded-b-md group-hover:bg-hover/50">
              <div className="w-full max-w-4 rounded-b-[4px]" style={{ height: `${(d.leaves / max) * 100}%`, background: LEAVE }} />
            </div>
          </div>
        ))}
      </div>
      <AxisX labels={labels} />
      {tip.node}
    </div>
  );
}

function ActivityCard({ days }: { days: ServerStatsData['daily'] }) {
  const [metric, setMetric] = useState<'messages' | 'voice'>('messages');
  const tip = useTip();
  const value = (d: ServerStatsData['daily'][number]) => (metric === 'messages' ? d.messages : d.voiceSeconds);
  const max = Math.max(1, ...days.map(value));
  const labels = axisLabels(days);
  const fmt = (v: number) => (metric === 'messages' ? `${num(v)} ${v === 1 ? 'mensagem' : 'mensagens'}` : duration(v));
  const total = days.reduce((a, d) => a + value(d), 0);
  return (
    <Card
      title={metric === 'messages' ? 'Mensagens por dia' : 'Tempo em voz por dia'}
      right={
        <div className="flex rounded-lg border border-edge p-0.5 text-xs">
          {(['messages', 'voice'] as const).map((m) => (
            <button key={m} onClick={() => setMetric(m)} className={cx('rounded-md px-2.5 py-1 font-medium', metric === m ? 'bg-hover text-fg' : 'text-soft hover:text-fg')}>
              {m === 'messages' ? 'Mensagens' : 'Voz'}
            </button>
          ))}
        </div>
      }
    >
      {total === 0 ? (
        <Empty>{metric === 'messages' ? 'Ninguém mandou mensagem neste período.' : 'Ninguém entrou nos canais de voz neste período.'}</Empty>
      ) : (
        <div data-chart className="relative" onMouseLeave={tip.hide}>
          <div className="flex h-40 items-stretch gap-0.5 border-b border-edge">
            {days.map((d) => (
              <div
                key={d.day}
                className="flex flex-1 items-end justify-center rounded-t-md hover:bg-hover/50"
                onMouseMove={(e) =>
                  tip.show(
                    e,
                    <>
                      <p className="mb-0.5 font-semibold capitalize">{dayLabel(d.day, true)}</p>
                      <p>{fmt(value(d))}</p>
                    </>,
                  )
                }
              >
                <div className="w-full max-w-4 rounded-t-[4px] bg-accent" style={{ height: `${(value(d) / max) * 100}%` }} />
              </div>
            ))}
          </div>
          <AxisX labels={labels} />
          {tip.node}
        </div>
      )}
    </Card>
  );
}

function AxisX({ labels }: { labels: string[] }) {
  return (
    <div className="mt-1.5 flex gap-0.5 text-[10px] text-muted tabular-nums">
      {labels.map((l, i) => (
        <span key={i} className="flex-1 overflow-visible text-center whitespace-nowrap">
          {l}
        </span>
      ))}
    </div>
  );
}

function Heatmap({ heat }: { heat: number[][] }) {
  const tip = useTip();
  const max = Math.max(0, ...heat.flat());
  if (max === 0) return <Empty>Ainda não teve movimento neste período.</Empty>;
  let peak = { d: 0, h: 0, n: 0 };
  heat.forEach((row, d) => row.forEach((n, h) => n > peak.n && (peak = { d, h, n })));
  // Segunda primeiro, domingo no fim.
  const order = [1, 2, 3, 4, 5, 6, 0];
  return (
    <div>
      <p className="mb-3 text-sm">
        O maior movimento é <b>{WEEKDAYS[peak.d].toLowerCase()}</b>, por volta das <b>{peak.h}h</b>.
      </p>
      <div data-chart className="relative" onMouseLeave={tip.hide}>
        <div className="grid gap-[3px]" style={{ gridTemplateColumns: '36px repeat(24, minmax(0, 1fr))' }}>
          {order.map((d) => (
            <div key={d} className="contents">
              <span className="self-center text-[11px] text-muted">{WEEKDAYS_SHORT[d]}</span>
              {heat[d].map((n, h) => (
                <div
                  key={h}
                  className="aspect-square rounded-[3px] hover:outline-2 hover:outline-fg/40"
                  style={{ background: n === 0 ? 'var(--color-hover)' : `color-mix(in srgb, var(--color-accent) ${Math.round(20 + (n / max) * 80)}%, transparent)` }}
                  onMouseMove={(e) =>
                    tip.show(
                      e,
                      <>
                        <p className="font-semibold">
                          {WEEKDAYS[d]}, {h}h às {(h + 1) % 24}h
                        </p>
                        <p>
                          {num(n)} {n === 1 ? 'interação' : 'interações'}
                        </p>
                      </>,
                    )
                  }
                />
              ))}
            </div>
          ))}
          <span />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="text-center text-[10px] text-muted tabular-nums">
              {h % 3 === 0 ? `${h}h` : ''}
            </span>
          ))}
        </div>
        {tip.node}
      </div>
    </div>
  );
}

function BarList({ items, format, icon, empty }: { items: StatsItem[]; format: (v: number) => string; icon: ReactNode; empty: string }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((i) => (
        <li key={i.id}>
          <div className="mb-1 flex items-center gap-1.5 text-sm">
            <span className="shrink-0 text-muted">{icon}</span>
            <span className="min-w-0 flex-1 truncate">{i.name || 'Canal apagado'}</span>
            <span className="shrink-0 text-xs text-soft tabular-nums">{format(i.value)}</span>
          </div>
          <div className="h-1.5 rounded-[3px] bg-hover">
            <div className="h-full rounded-[3px] bg-accent" style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function PeopleList({ items, format, empty }: { items: StatsItem[]; format: (v: number) => string; empty: string }) {
  const users = useLine((s) => s.users);
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ol className="flex flex-col gap-2">
      {items.map((i, idx) => {
        const u = users[i.id];
        const name = u?.displayName ?? 'Alguém que saiu';
        return (
          <li key={i.id} className="flex items-center gap-3">
            <span className="w-4 shrink-0 text-right text-xs font-bold text-muted tabular-nums">{idx + 1}</span>
            <Avatar name={name} color={u?.avatarColor ?? '#6b6b76'} src={u?.avatarUrl} size={28} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
            <span className="shrink-0 text-xs text-soft tabular-nums">{format(i.value)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted">{children}</p>;
}

/** Números de exemplo, só em desenvolvimento, enquanto o servidor não tem as estatísticas. */
function demoStats(days: number): ServerStatsData {
  const people = Object.keys(useLine.getState().users).slice(0, 5);
  const today = new Date();
  const rand = (seed: number) => {
    const x = Math.sin(seed * 9301 + 49297) * 233280;
    return x - Math.floor(x);
  };
  const daily = Array.from({ length: days }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - i));
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    return {
      day: key,
      joins: Math.floor(rand(i) * 5),
      leaves: Math.floor(rand(i + 99) * 2),
      messages: Math.floor(40 + rand(i + 7) * 120 + (weekend ? 80 : 0)),
      voiceSeconds: Math.floor((1 + rand(i + 3) * 6 + (weekend ? 4 : 0)) * 3600),
    };
  });
  const heatmap = Array.from({ length: 7 }, (_, d) =>
    Array.from({ length: 24 }, (_, h) => {
      const evening = h >= 19 && h <= 23 ? 30 : h >= 13 && h <= 18 ? 12 : h <= 2 ? 10 : 2;
      return Math.floor(evening * (d === 5 || d === 6 ? 1.6 : 1) * (0.5 + rand(d * 24 + h)));
    }),
  );
  const sum = (f: (x: (typeof daily)[number]) => number) => daily.reduce((a, x) => a + f(x), 0);
  const current = { joins: sum((x) => x.joins), leaves: sum((x) => x.leaves), messages: sum((x) => x.messages), voiceSeconds: sum((x) => x.voiceSeconds), activeMembers: 23 };
  return {
    days,
    members: 48,
    since: new Date(Date.now() - days * 864e5).toISOString(),
    trackingSince: null,
    current,
    previous: { joins: Math.round(current.joins * 0.8), leaves: current.leaves + 2, messages: Math.round(current.messages * 0.9), voiceSeconds: Math.round(current.voiceSeconds * 1.1), activeMembers: 19 },
    daily,
    heatmap,
    textChannels: [
      { id: 'a', name: 'geral', value: Math.round(current.messages * 0.55) },
      { id: 'b', name: 'memes', value: Math.round(current.messages * 0.25) },
      { id: 'c', name: 'jogos', value: Math.round(current.messages * 0.15) },
      { id: 'd', name: 'avisos', value: Math.round(current.messages * 0.05) },
    ],
    voiceChannels: [
      { id: 'e', name: 'Sala 1', value: Math.round(current.voiceSeconds * 0.6) },
      { id: 'f', name: 'Jogatina', value: Math.round(current.voiceSeconds * 0.4) },
    ],
    topChatters: people.map((id, i) => ({ id, name: '', value: 300 - i * 50 })),
    topVoice: people.map((id, i) => ({ id, name: '', value: (20 - i * 3) * 3600 })).reverse(),
  };
}

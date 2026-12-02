import type { ClientToServerEvents, Reminder, ScheduledMessage, ServerToClientEvents } from '@line/shared';
import type { Socket } from 'socket.io-client';
import { create } from 'zustand';
import { api } from './api';
import { playMessageSound, pref } from './notify';
import { mentionsToText, useLine } from './store';

/**
 * Mensagens agendadas e lembretes ("me lembre disso amanhã às 9h").
 * O servidor guarda e dispara na hora; aqui ficam a lista, os diálogos e o aviso que aparece no canto.
 */

type LineSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export type ScheduleDialog =
  | { kind: 'schedule'; channelId: string; content: string; editId?: string; at?: string; onDone?: () => void }
  | { kind: 'remind'; messageId: string; reminderId?: string };

type State = {
  scheduled: ScheduledMessage[];
  reminders: Reminder[];
  /** Lembretes que acabaram de vencer: aparecem no cartão do canto até a pessoa decidir. */
  ringing: string[];
  dialog: ScheduleDialog | null;
};

export const useReminders = create<State>(() => ({ scheduled: [], reminders: [], ringing: [], dialog: null }));
const set = useReminders.setState;

export const openScheduleDialog = (d: ScheduleDialog) => set({ dialog: d });
export const closeScheduleDialog = () => set({ dialog: null });

const bySend = (a: ScheduledMessage, b: ScheduledMessage) => a.sendAt.localeCompare(b.sendAt);

function upsertScheduled(item: ScheduledMessage) {
  set((s) => ({ scheduled: [...s.scheduled.filter((x) => x.id !== item.id), item].sort(bySend) }));
}
function dropScheduled(id: string) {
  set((s) => ({ scheduled: s.scheduled.filter((x) => x.id !== id) }));
}
function upsertReminder(item: Reminder) {
  set((s) => ({
    reminders: [item, ...s.reminders.filter((x) => x.id !== item.id)],
    ringing: item.fired ? s.ringing : s.ringing.filter((x) => x !== item.id),
  }));
}
function dropReminder(id: string) {
  set((s) => ({ reminders: s.reminders.filter((x) => x.id !== id), ringing: s.ringing.filter((x) => x !== id) }));
}

/** Carrega agendadas e lembretes (ao entrar e ao reconectar). Lembretes que venceram com o app fechado já tocam. */
export async function loadScheduled() {
  const [scheduled, reminders] = await Promise.all([api.scheduled().catch(() => null), api.reminders().catch(() => null)]);
  if (scheduled) set({ scheduled: [...scheduled].sort(bySend) });
  if (reminders) {
    const missed = reminders.filter((r) => r.fired && !r.seen).map((r) => r.id);
    set((s) => ({ reminders, ringing: [...new Set([...s.ringing, ...missed])] }));
  }
}

export function bindScheduledSocket(s: LineSocket) {
  s.on('scheduled:update', ({ item, removed }) => {
    if (item) upsertScheduled(item);
    if (removed) dropScheduled(removed);
  });
  s.on('scheduled:failed', ({ item, reason }) => {
    dropScheduled(item.id);
    window.dispatchEvent(new CustomEvent('line:scheduled-failed', { detail: { item, reason } }));
  });
  s.on('reminder:update', ({ item, removed }) => {
    if (item) upsertReminder(item);
    if (removed) dropReminder(removed);
  });
  s.on('reminder:seen', ({ ids }) => {
    set((st) => ({
      reminders: st.reminders.map((r) => (ids.includes(r.id) ? { ...r, seen: true } : r)),
      ringing: st.ringing.filter((x) => !ids.includes(x)),
    }));
  });
  s.on('reminder:fire', (r) => {
    set((st) => ({ reminders: [r, ...st.reminders.filter((x) => x.id !== r.id)], ringing: [...st.ringing.filter((x) => x !== r.id), r.id] }));
    ring(r);
  });
}

/** Som e notificação na área de trabalho (respeita Ocupado e as opções de notificação). */
function ring(r: Reminder) {
  const s = useLine.getState();
  if (s.me?.status === 'dnd') return;
  if (pref(s.notify, 'sounds')) playMessageSound('mention');
  if (typeof document !== 'undefined' && document.hasFocus()) return;
  if (pref(s.notify, 'flash')) window.line?.requestAttention();
  if (!pref(s.notify, 'desktop')) return;
  const title = `⏰ Lembrete${r.channelName ? (r.serverId ? ` · #${r.channelName}` : '') : ''}`;
  const body = s.notify.preview === false ? 'Chegou a hora do seu lembrete' : reminderPreview(r).slice(0, 200);
  const data = `${r.channelId}:${r.serverId ?? ''}`;
  void (async () => {
    if (window.line?.notify && window.line.platform === 'win32') {
      await window.line.notify({ title, body, tag: `reminder-${r.id}`, data, avatar: null, avatarKey: 'line-reminder', reply: false });
      return;
    }
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const n = new Notification(title, { body, silent: true });
    n.onclick = () => {
      window.focus();
      window.dispatchEvent(new CustomEvent('line:open-reminder', { detail: r.id }));
    };
  })();
}

/** Texto da mensagem do lembrete (sem o nome de quem mandou). */
export function reminderText(r: Reminder): string {
  const m = r.message;
  if (!m) return 'Mensagem apagada';
  const text = m.content ? mentionsToText(m.content, r.serverId) : '';
  if (text) return text;
  if (m.poll) return `📊 ${m.poll.question}`;
  return m.attachments.length ? `📎 ${m.attachments[0]!.filename}` : 'Mensagem';
}

export function reminderPreview(r: Reminder): string {
  return r.message ? `${r.message.author.displayName}: ${reminderText(r)}` : reminderText(r);
}

// ---------- ações ----------

export async function scheduleMessage(channelId: string, content: string, at: Date) {
  const item = await api.scheduleMessage(channelId, content, at.toISOString());
  upsertScheduled(item);
  return item;
}

export async function editScheduled(id: string, patch: { content?: string; at?: Date }) {
  const item = await api.editScheduled(id, { content: patch.content, at: patch.at?.toISOString() });
  upsertScheduled(item);
  return item;
}

export async function cancelScheduled(id: string) {
  dropScheduled(id);
  await api.cancelScheduled(id);
}

export async function sendScheduledNow(id: string) {
  const message = await api.sendScheduledNow(id);
  dropScheduled(id);
  return message;
}

export async function remindMe(messageId: string, at: Date) {
  const item = await api.remindMe(messageId, at.toISOString());
  upsertReminder(item);
  return item;
}

export async function snoozeReminder(id: string, at: Date) {
  const item = await api.snoozeReminder(id, at.toISOString());
  upsertReminder(item);
  return item;
}

export async function deleteReminder(id: string) {
  dropReminder(id);
  await api.deleteReminder(id);
}

/** Tira o lembrete do cartão do canto (continua na lista até concluir). */
export function dismissRinging(id: string) {
  set((s) => ({ ringing: s.ringing.filter((x) => x !== id), reminders: s.reminders.map((r) => (r.id === id ? { ...r, seen: true } : r)) }));
  api.remindersSeen([id]).catch(() => {});
}

// ---------- horários ----------

export type TimePreset = { label: string; at: () => Date };

const inMinutes = (m: number) => () => new Date(Date.now() + m * 60_000);
const atHour = (daysAhead: number, hour: number) => () => {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, 0, 0, 0);
  return d;
};
/** Próxima segunda (nunca hoje) às 9h. */
const nextMonday = () => {
  const d = new Date();
  const add = ((8 - d.getDay()) % 7) || 7;
  d.setDate(d.getDate() + add);
  d.setHours(9, 0, 0, 0);
  return d;
};

/** Atalhos de horário. "Hoje à noite" só aparece enquanto ainda faz sentido. */
export function timePresets(short = false): TimePreset[] {
  const h = new Date().getHours();
  const list: (TimePreset | false)[] = [
    short && { label: 'Em 20 minutos', at: inMinutes(20) },
    { label: 'Em 1 hora', at: inMinutes(60) },
    { label: 'Em 3 horas', at: inMinutes(180) },
    h < 18 && { label: 'Hoje às 19h', at: atHour(0, 19) },
    { label: 'Amanhã às 9h', at: atHour(1, 9) },
    { label: 'Segunda às 9h', at: nextMonday },
  ];
  return list.filter((x): x is TimePreset => !!x);
}

const two = (n: number) => String(n).padStart(2, '0');
const WEEK = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];

/** "hoje às 15:30", "amanhã às 09:00", "qua., 03/12 às 09:00". */
export function whenLabel(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (diff === 0) return `hoje às ${time}`;
  if (diff === 1) return `amanhã às ${time}`;
  if (diff === -1) return `ontem às ${time}`;
  const year = d.getFullYear() !== today.getFullYear() ? `/${d.getFullYear()}` : '';
  return `${WEEK[d.getDay()]}, ${two(d.getDate())}/${two(d.getMonth() + 1)}${year} às ${time}`;
}

/** Valor para os campos de data e hora (fuso local). */
export function toLocalParts(d: Date) {
  return { date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, time: `${two(d.getHours())}:${two(d.getMinutes())}` };
}

export function fromLocalParts(date: string, time: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m || !t) return null;
  const d = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +t[1]!, +t[2]!, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

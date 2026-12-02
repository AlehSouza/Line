'use client';

import { AlarmClock, CalendarClock } from 'lucide-react';
import type { Reminder, ScheduledMessage } from '@line/shared';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ensureServerLoaded, jumpToMessage } from '@/lib/session';
import { dmTitle, mentionsToText, textToMentions, useLine } from '@/lib/store';
import {
  cancelScheduled,
  closeScheduleDialog,
  deleteReminder,
  dismissRinging,
  editScheduled,
  openScheduleDialog,
  remindMe,
  reminderText,
  scheduleMessage,
  sendScheduledNow,
  snoozeReminder,
  timePresets,
  useReminders,
  whenLabel,
} from '@/lib/reminders';
import { closeContextMenu } from './ContextMenu';
import { showError, toast } from './Dialogs';
import { Avatar, Button, Icons, Modal, Select, cx } from './ui';

/*
 * Mensagens agendadas (o "+" da caixa de texto) e lembretes ("Lembrar-me" no menu da mensagem).
 * O <ScheduleHost /> fica montado uma vez no app: diálogos, avisos de lembrete e de falha.
 */

const subItem = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left font-medium text-soft hover:bg-hover hover:text-fg';

// ---------- submenu "Lembrar-me" ----------

/** Pendente para essa mensagem? (mostra a hora e a opção de cancelar). */
export function usePendingReminder(messageId: string) {
  return useReminders((s) => s.reminders.find((r) => r.messageId === messageId && !r.fired));
}

export function ReminderSubmenu({ messageId }: { messageId: string }) {
  const pending = usePendingReminder(messageId);
  const create = (at: Date) => {
    closeContextMenu();
    const run = pending ? snoozeReminder(pending.id, at) : remindMe(messageId, at);
    run.then(() => toast(`Vou te lembrar ${whenLabel(at)}.`)).catch(showError);
  };
  return (
    <>
      {pending && <p className="px-2.5 pt-1 pb-1.5 text-xs text-muted">Lembrete {whenLabel(pending.remindAt)}</p>}
      {timePresets(true).map((p) => (
        <button key={p.label} className={subItem} onClick={() => create(p.at())}>
          {p.label}
        </button>
      ))}
      <button
        className={subItem}
        onClick={() => {
          closeContextMenu();
          openScheduleDialog({ kind: 'remind', messageId, reminderId: pending?.id });
        }}
      >
        Escolher dia e hora…
      </button>
      {pending && (
        <button
          className={cx(subItem, 'text-danger hover:text-danger')}
          onClick={() => {
            closeContextMenu();
            deleteReminder(pending.id)
              .then(() => toast('Lembrete cancelado.'))
              .catch(showError);
          }}
        >
          Cancelar lembrete
        </button>
      )}
    </>
  );
}

// ---------- faixa "N mensagens agendadas" em cima da caixa de texto ----------

export function ScheduledBar({ channelId }: { channelId: string }) {
  const items = useReminders(useShallow((s) => s.scheduled.filter((x) => x.channelId === channelId)));
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const next = items[0]!;
  return (
    <div className="mb-1.5 overflow-hidden rounded-lg border border-edge bg-rail/70 text-sm">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-soft hover:text-fg">
        <CalendarClock size={16} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate">
          {items.length === 1 ? '1 mensagem agendada' : `${items.length} mensagens agendadas`}
          <span className="text-muted"> · a próxima sai {whenLabel(next.sendAt)}</span>
        </span>
        <Icons.Chevron size={16} className={cx('shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="max-h-56 space-y-1 overflow-y-auto border-t border-edge p-1.5">
          {items.map((it) => (
            <ScheduledRow key={it.id} item={it} />
          ))}
        </div>
      )}
    </div>
  );
}

function ScheduledRow({ item }: { item: ScheduledMessage }) {
  const serverId = useLine((s) => s.channels[item.channelId]?.serverId ?? null);
  const [busy, setBusy] = useState(false);
  const act = (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    fn()
      .then(() => toast(done))
      .catch(showError)
      .finally(() => setBusy(false));
  };
  return (
    <div className="group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-muted">Sai {whenLabel(item.sendAt)}</p>
        <p className="line-clamp-2 break-words whitespace-pre-wrap text-soft">{mentionsToText(item.content, serverId)}</p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          title="Editar"
          disabled={busy}
          onClick={() => openScheduleDialog({ kind: 'schedule', channelId: item.channelId, content: mentionsToText(item.content, serverId), editId: item.id, at: item.sendAt })}
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-raise hover:text-fg"
        >
          <Icons.Edit size={15} />
        </button>
        <button
          title="Enviar agora"
          disabled={busy}
          onClick={() => act(() => sendScheduledNow(item.id), 'Mensagem enviada.')}
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-raise hover:text-fg"
        >
          <Icons.Send size={15} />
        </button>
        <button
          title="Cancelar envio"
          disabled={busy}
          onClick={() => act(() => cancelScheduled(item.id), 'Envio cancelado.')}
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-raise hover:text-danger"
        >
          <Icons.Trash size={15} />
        </button>
      </div>
    </div>
  );
}

// ---------- escolher dia e hora ----------

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: pad(h), label: pad(h) }));
const MINUTES = Array.from({ length: 12 }, (_, i) => ({ value: pad(i * 5), label: pad(i * 5) }));

/** Próximo horário "redondo" (de 5 em 5 minutos), uma hora para a frente. */
function nextSlot() {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(d.getMinutes() - (d.getMinutes() % 5) + 5, 0, 0);
  return d;
}

/** Dia (calendário do Line) + hora e minuto, sem seletores nativos. */
function WhenField({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  const set = (patch: { y?: number; m?: number; d?: number; h?: number; min?: number }) => {
    const n = new Date(value);
    if (patch.y !== undefined) n.setFullYear(patch.y, patch.m!, patch.d!);
    if (patch.h !== undefined) n.setHours(patch.h);
    if (patch.min !== undefined) n.setMinutes(patch.min);
    onChange(n);
  };
  const first = month.getDay();
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const today = new Date();
  const minDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return (
    <div className="flex gap-2">
      <div ref={box} className="relative flex-1">
        <button
          type="button"
          onClick={() => {
            setMonth(new Date(value.getFullYear(), value.getMonth(), 1));
            setOpen((o) => !o);
          }}
          className={cx('flex h-[38px] w-full items-center gap-2 rounded-lg border bg-rail px-3 text-left text-sm', open ? 'border-accent' : 'border-edge')}
        >
          <span className="flex-1 truncate">
            {value.getDate()} de {MONTHS[value.getMonth()]} de {value.getFullYear()}
          </span>
          <Icons.Calendar size={16} className="text-muted" />
        </button>
        {open && (
          <div className="absolute top-full left-0 z-[90] mt-1 w-72 rounded-xl border border-edge bg-side p-3 shadow-2xl">
            <div className="mb-2 flex items-center justify-between">
              <button type="button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="rounded p-1 text-muted hover:bg-hover hover:text-fg">
                <Icons.Chevron size={16} className="rotate-90" />
              </button>
              <span className="text-sm font-semibold capitalize">
                {MONTHS[month.getMonth()]} de {month.getFullYear()}
              </span>
              <button type="button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="rounded p-1 text-muted hover:bg-hover hover:text-fg">
                <Icons.Chevron size={16} className="-rotate-90" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-[11px] font-bold text-muted">
              {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d, i) => (
                <span key={i} className="py-1">
                  {d}
                </span>
              ))}
              {Array.from({ length: first }, (_, i) => (
                <span key={`v${i}`} />
              ))}
              {Array.from({ length: days }, (_, i) => {
                const day = new Date(month.getFullYear(), month.getMonth(), i + 1);
                const picked = sameDay(day, value);
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={day < minDay}
                    onClick={() => {
                      set({ y: day.getFullYear(), m: day.getMonth(), d: day.getDate() });
                      setOpen(false);
                    }}
                    className={cx(
                      'h-8 rounded-md text-sm font-medium disabled:opacity-25',
                      picked ? 'bg-accent text-on-accent' : 'text-fg enabled:hover:bg-hover',
                      !picked && sameDay(day, today) && 'text-accent',
                    )}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-1">
        <Select className="w-[72px]" value={pad(value.getHours())} onChange={(v) => set({ h: Number(v) })} options={HOURS} />
        <span className="text-muted">:</span>
        <Select className="w-[72px]" value={pad(value.getMinutes() - (value.getMinutes() % 5))} onChange={(v) => set({ min: Number(v) })} options={MINUTES} />
      </div>
    </div>
  );
}

/** Atalhos + campo de dia e hora. */
function WhenPicker({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  const [presets] = useState(() => timePresets(true));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => onChange(p.at())}
            className="rounded-md bg-rail px-2.5 py-1 text-xs font-semibold text-soft hover:bg-accent/15 hover:text-fg"
          >
            {p.label}
          </button>
        ))}
      </div>
      <WhenField value={value} onChange={onChange} />
      <p className="text-xs text-muted">{value.getTime() <= Date.now() ? 'Essa hora já passou. Escolha outra.' : `Fica para ${whenLabel(value)}.`}</p>
    </div>
  );
}

function ScheduleModal({ channelId, content: initial, editId, at, onDone }: { channelId: string; content: string; editId?: string; at?: string; onDone?: () => void }) {
  const [content, setContent] = useState(initial);
  const [when, setWhen] = useState(() => (at ? new Date(at) : nextSlot()));
  const [busy, setBusy] = useState(false);
  const channel = useLine((s) => s.channels[channelId]);
  const place = useLine((s) => {
    const c = s.channels[channelId];
    if (!c) return '';
    return c.serverId ? `#${c.name}` : dmTitle(c, s.me?.id, s.users);
  });
  const late = when.getTime() <= Date.now();

  async function save() {
    const text = content.trim();
    if (!text) return toast('Escreva a mensagem antes de agendar.', 'error');
    if (late) return toast('Escolha uma hora que ainda não passou.', 'error');
    setBusy(true);
    try {
      const body = textToMentions(text, channel?.serverId ?? null);
      if (editId) await editScheduled(editId, { content: body, at: when });
      else await scheduleMessage(channelId, body, when);
      toast(`Mensagem agendada para ${whenLabel(when)}.`);
      onDone?.();
      closeScheduleDialog();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={editId ? 'Editar mensagem agendada' : 'Agendar mensagem'}
      subtitle={place ? `Ela sai sozinha em ${place} na hora marcada.` : undefined}
      onClose={closeScheduleDialog}
      width={480}
      footer={
        <>
          <Button variant="ghost" onClick={closeScheduleDialog}>
            Cancelar
          </Button>
          <Button onClick={save} disabled={busy || !content.trim() || late}>
            <CalendarClock size={16} /> {editId ? 'Salvar' : 'Agendar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <textarea
          autoFocus
          value={content}
          onChange={(e) => setContent(e.target.value)}
          maxLength={4000}
          rows={4}
          placeholder="Escreva a mensagem"
          className="w-full resize-none rounded-lg border border-edge bg-rail px-3 py-2 text-sm text-fg outline-none placeholder:text-muted focus:border-accent"
        />
        <WhenPicker value={when} onChange={setWhen} />
      </div>
    </Modal>
  );
}

function RemindModal({ messageId, reminderId }: { messageId: string; reminderId?: string }) {
  const [when, setWhen] = useState(nextSlot);
  const [busy, setBusy] = useState(false);
  const late = when.getTime() <= Date.now();
  async function save() {
    if (late) return toast('Escolha uma hora que ainda não passou.', 'error');
    setBusy(true);
    try {
      if (reminderId) await snoozeReminder(reminderId, when);
      else await remindMe(messageId, when);
      toast(`Vou te lembrar ${whenLabel(when)}.`);
      closeScheduleDialog();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Lembrar-me desta mensagem"
      subtitle="Na hora marcada o Line te avisa, mesmo se ela estiver lá atrás na conversa."
      onClose={closeScheduleDialog}
      width={460}
      footer={
        <>
          <Button variant="ghost" onClick={closeScheduleDialog}>
            Cancelar
          </Button>
          <Button onClick={save} disabled={busy || late}>
            <AlarmClock size={16} /> Criar lembrete
          </Button>
        </>
      }
    >
      <WhenPicker value={when} onChange={setWhen} />
    </Modal>
  );
}

// ---------- abrir a mensagem de um lembrete ----------

export async function openReminder(r: Reminder) {
  if (!r.message) return toast('Essa mensagem foi apagada.', 'error');
  if (r.serverId) await ensureServerLoaded(r.serverId).catch(() => {});
  await jumpToMessage(r.message).catch(showError);
}

// ---------- aviso no canto quando um lembrete vence ----------

function SnoozeButton({ reminder }: { reminder: Reminder }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  const options = [
    { label: 'Em 10 minutos', at: () => new Date(Date.now() + 10 * 60_000) },
    ...timePresets(false).slice(0, 4),
  ];
  return (
    <div ref={box} className="relative">
      <Button variant="subtle" className="px-3 py-1.5" onClick={() => setOpen((o) => !o)}>
        Adiar
      </Button>
      {open && (
        <div className="absolute right-0 bottom-full z-10 mb-1 w-48 rounded-lg border border-edge bg-rail p-1 text-sm shadow-2xl">
          {options.map((o) => (
            <button
              key={o.label}
              className={subItem}
              onClick={() => {
                setOpen(false);
                const at = o.at();
                snoozeReminder(reminder.id, at)
                  .then(() => toast(`Lembrete adiado para ${whenLabel(at)}.`))
                  .catch(showError);
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RingingCard({ reminder }: { reminder: Reminder }) {
  const users = useLine((s) => s.users);
  const m = reminder.message;
  const a = m ? (users[m.author.id] ?? m.author) : null;
  return (
    <div className="pointer-events-auto w-80 rounded-xl border border-accent/40 bg-side p-3 shadow-2xl max-md:w-full">
      <div className="mb-2 flex items-center gap-2">
        <AlarmClock size={18} className="shrink-0 text-accent" />
        <p className="min-w-0 flex-1 truncate text-sm font-bold">
          Lembrete
          {reminder.channelName && <span className="font-normal text-muted"> · {reminder.serverId ? `#${reminder.channelName}` : 'mensagem direta'}</span>}
        </p>
        <button title="Fechar" onClick={() => dismissRinging(reminder.id)} className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg">
          <Icons.X size={15} />
        </button>
      </div>
      <div className="flex gap-2.5">
        {a && <Avatar name={a.displayName} color={a.avatarColor} src={a.avatarUrl} size={32} />}
        <div className="min-w-0 flex-1">
          {a && <p className="truncate text-sm font-semibold text-fg">{a.displayName}</p>}
          <p className="line-clamp-3 text-sm break-words text-soft">{reminderText(reminder)}</p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5">
        <SnoozeButton reminder={reminder} />
        <Button
          variant="subtle"
          className="px-3 py-1.5"
          onClick={() =>
            deleteReminder(reminder.id)
              .then(() => toast('Lembrete concluído.'))
              .catch(showError)
          }
        >
          <Icons.Check size={15} /> Concluir
        </Button>
        {m && (
          <Button
            className="px-3 py-1.5"
            onClick={() => {
              dismissRinging(reminder.id);
              void openReminder(reminder);
            }}
          >
            Ver
          </Button>
        )}
      </div>
    </div>
  );
}

export function ScheduleHost() {
  const dialog = useReminders((s) => s.dialog);
  const ringing = useReminders(useShallow((s) => s.ringing.map((id) => s.reminders.find((r) => r.id === id)).filter((r): r is Reminder => !!r)));

  useEffect(() => {
    const onFail = (e: Event) => {
      const { reason } = (e as CustomEvent<{ reason: string }>).detail;
      toast(`Uma mensagem agendada não pôde ser enviada: ${reason}.`, 'error');
    };
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const r = useReminders.getState().reminders.find((x) => x.id === id);
      if (r) {
        dismissRinging(r.id);
        void openReminder(r);
      }
    };
    window.addEventListener('line:scheduled-failed', onFail);
    window.addEventListener('line:open-reminder', onOpen);
    return () => {
      window.removeEventListener('line:scheduled-failed', onFail);
      window.removeEventListener('line:open-reminder', onOpen);
    };
  }, []);

  return (
    <>
      {dialog?.kind === 'schedule' && <ScheduleModal key={dialog.editId ?? 'new'} {...dialog} />}
      {dialog?.kind === 'remind' && <RemindModal messageId={dialog.messageId} reminderId={dialog.reminderId} />}
      {ringing.length > 0 && (
        <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex flex-col items-end gap-2 max-md:right-3 max-md:left-3">
          {ringing.slice(-3).map((r) => (
            <RingingCard key={r.id} reminder={r} />
          ))}
        </div>
      )}
    </>
  );
}

// ---------- aba "Lembretes" na página Salvos ----------

export function RemindersList() {
  const reminders = useReminders((s) => s.reminders);
  const channels = useLine((s) => s.channels);
  const users = useLine((s) => s.users);
  const me = useLine((s) => s.me);
  const due = reminders.filter((r) => r.fired);
  const next = reminders.filter((r) => !r.fired).sort((a, b) => a.remindAt.localeCompare(b.remindAt));

  if (!reminders.length) {
    return (
      <div className="py-16 text-center text-sm text-muted">
        <AlarmClock size={40} className="mx-auto mb-3 opacity-60" />
        <p className="font-semibold text-soft">Nenhum lembrete</p>
        <p className="mt-1">Clique com o botão direito numa mensagem e escolha Lembrar-me.</p>
      </div>
    );
  }

  const row = (r: Reminder) => {
    const m = r.message;
    const ch = channels[r.channelId];
    const place = r.serverId ? `#${ch?.name ?? r.channelName ?? 'canal'}` : ch ? dmTitle(ch, me?.id, users) : 'Mensagem direta';
    const a = m ? (users[m.author.id] ?? m.author) : null;
    return (
      <div
        key={r.id}
        role="button"
        onClick={() => void openReminder(r)}
        className={cx('group block w-full cursor-pointer rounded-lg border bg-main/60 p-3 text-left hover:border-accent/50 hover:bg-hover', r.fired ? 'border-accent/40' : 'border-edge')}
      >
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted">
          <AlarmClock size={12} className={r.fired ? 'text-accent' : ''} />
          <span className={cx('shrink-0', r.fired && 'text-accent')}>{r.fired ? `Venceu ${whenLabel(r.remindAt)}` : whenLabel(r.remindAt)}</span>
          <span className="truncate font-normal">· {place}</span>
          {r.serverName && <span className="truncate font-normal">· {r.serverName}</span>}
          <span className="flex-1" />
          <button
            title={r.fired ? 'Concluir' : 'Cancelar lembrete'}
            onClick={(e) => {
              e.stopPropagation();
              deleteReminder(r.id).catch(showError);
            }}
            className="rounded p-1 text-muted opacity-0 group-hover:opacity-100 hover:text-fg max-md:opacity-100"
          >
            {r.fired ? <Icons.Check size={15} /> : <Icons.X size={15} />}
          </button>
        </div>
        {m && a ? (
          <div className="flex gap-3">
            <Avatar name={a.displayName} color={a.avatarColor} src={a.avatarUrl} size={36} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-fg">{a.displayName}</p>
              <p className="line-clamp-4 text-sm break-words whitespace-pre-wrap text-soft">{reminderText(r)}</p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted italic">Essa mensagem foi apagada</p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {due.length > 0 && (
        <section className="space-y-2">
          <h3 className="px-1 text-xs font-bold tracking-wide text-muted uppercase">Na hora</h3>
          {due.map(row)}
        </section>
      )}
      {next.length > 0 && (
        <section className="space-y-2">
          <h3 className="px-1 text-xs font-bold tracking-wide text-muted uppercase">Próximos</h3>
          {next.map(row)}
        </section>
      )}
    </div>
  );
}

/** Tudo o que eu agendei, de todos os canais (aba "Agendadas" da página Salvos). */
export function ScheduledList() {
  const items = useReminders((s) => s.scheduled);
  const channels = useLine((s) => s.channels);
  const servers = useLine((s) => s.servers);
  const users = useLine((s) => s.users);
  const me = useLine((s) => s.me);
  if (!items.length) {
    return (
      <div className="py-16 text-center text-sm text-muted">
        <CalendarClock size={40} className="mx-auto mb-3 opacity-60" />
        <p className="font-semibold text-soft">Nenhuma mensagem agendada</p>
        <p className="mt-1">No + da caixa de texto, escolha Agendar mensagem.</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {items.map((it) => {
        const ch = channels[it.channelId];
        const place = ch ? (ch.serverId ? `#${ch.name}` : dmTitle(ch, me?.id, users)) : 'canal';
        const server = ch?.serverId ? servers[ch.serverId]?.name : null;
        return (
          <div key={it.id} className="rounded-lg border border-edge bg-main/60 p-1.5">
            <p className="flex items-center gap-1.5 px-2 pt-1 text-xs font-semibold text-muted">
              <CalendarClock size={12} />
              <span className="truncate">
                {place}
                {server && <span className="font-normal"> · {server}</span>}
              </span>
            </p>
            <ScheduledRow item={it} />
          </div>
        );
      })}
    </div>
  );
}

/** Mostra o diálogo de agendar a partir da caixa de texto. */
export function openScheduleFromComposer(channelId: string, content: string, onDone: () => void) {
  openScheduleDialog({ kind: 'schedule', channelId, content, onDone });
}

/** Ícone do item no menu da mensagem. */
export const ReminderIcon = () => <AlarmClock size={15} />;
export const ScheduleIcon = ({ size = 18 }: { size?: number }) => <CalendarClock size={size} />;

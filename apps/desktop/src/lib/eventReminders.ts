import type { EventReminder } from '@line/shared';
import { create } from 'zustand';

/** Lembretes de evento abertos na tela (cartões no canto). Um por evento: o "começou" troca o "15 minutos". */
export const useEventReminders = create<{ list: EventReminder[] }>(() => ({ list: [] }));

export function pushEventReminder(r: EventReminder) {
  useEventReminders.setState((s) => ({ list: [...s.list.filter((x) => x.event.id !== r.event.id), r].slice(-3) }));
}

export function dismissEventReminder(eventId: string) {
  useEventReminders.setState((s) => ({ list: s.list.filter((x) => x.event.id !== eventId) }));
}

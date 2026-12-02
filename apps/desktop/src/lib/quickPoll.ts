'use client';

import type { ClientToServerEvents, QuickPoll, ServerToClientEvents } from '@line/shared';
import type { Socket } from 'socket.io-client';
import { create } from 'zustand';

// Enquete rápida da chamada: o servidor guarda a enquete de cada chamada e manda cada voto ao vivo.

type LineSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
/** endsAt: horário local (Date.now) em que a votação acaba. */
export type LiveQuickPoll = QuickPoll & { endsAt: number };

export const useQuickPolls = create<{ polls: Record<string, LiveQuickPoll>; dismissed: Record<string, true> }>(() => ({
  polls: {},
  dismissed: {},
}));

let socket: LineSocket | null = null;

const live = (p: QuickPoll): LiveQuickPoll => ({ ...p, endsAt: Date.now() + p.remainingMs });

export function bindQuickPollSocket(s: LineSocket) {
  socket = s;
  s.on('voicepoll:snapshot', (list) => {
    useQuickPolls.setState({ polls: Object.fromEntries(list.map((p) => [p.channelId, live(p)])) });
  });
  s.on('voicepoll:state', ({ channelId, poll }) => {
    useQuickPolls.setState((st) => {
      const polls = { ...st.polls };
      if (poll) polls[channelId] = live(poll);
      else delete polls[channelId];
      return { polls };
    });
  });
}

export async function startQuickPoll(question: string, options: string[], seconds: number): Promise<string | null> {
  const s = socket;
  if (!s?.connected) return 'Sem conexão com o servidor agora';
  const res = await s
    .timeout(10_000)
    .emitWithAck('voicepoll:start', { question, options, seconds })
    .catch(() => null);
  if (!res) return 'O servidor não respondeu. Tente de novo.';
  return res.ok ? null : res.error;
}

export function voteQuickPoll(pollId: string, option: number) {
  socket?.emit('voicepoll:vote', { pollId, option });
}

export function endQuickPoll(pollId: string) {
  socket?.emit('voicepoll:end', { pollId });
}

/** Fecha o resultado só para mim. */
export function dismissQuickPoll(pollId: string) {
  useQuickPolls.setState((st) => ({ dismissed: { ...st.dismissed, [pollId]: true } }));
}

'use client';

import { hasPerm, Perm } from '@line/shared';
import { useEffect, useState } from 'react';
import { channelPermsOf, useLine } from '@/lib/store';
import { useVoice } from '@/lib/voice';
import { dismissQuickPoll, endQuickPoll, startQuickPoll, useQuickPolls, voteQuickPoll } from '@/lib/quickPoll';
import { EmojiInput } from './EmojiField';
import { Button, cx, ErrorText, Field, Icons, Modal } from './ui';

// Enquete rápida da chamada: botão nos controles, janela para lançar e o cartão de votação
// que aparece por cima da chamada para todo mundo que está nela.

const DURATIONS = [
  { secs: 15, label: '15 s' },
  { secs: 30, label: '30 s' },
  { secs: 60, label: '1 min' },
  { secs: 120, label: '2 min' },
  { secs: 300, label: '5 min' },
];
const MAX_OPTIONS = 5;

/** Botão "Enquete rápida" dos controles da chamada. */
export function QuickPollButton({ className, size = 16 }: { className: string; size?: number }) {
  const [open, setOpen] = useState(false);
  const channelId = useVoice((v) => v.channelId);
  const allowed = useLine((s) => !!channelId && hasPerm(channelPermsOf(s, channelId, s.me?.id), Perm.CreatePolls));
  const running = useQuickPolls((p) => !!channelId && !!p.polls[channelId] && !p.polls[channelId].ended);
  const title = !allowed
    ? 'Você não tem permissão para criar enquetes neste canal'
    : running
      ? 'Já tem uma enquete rolando nesta chamada'
      : 'Enquete rápida';
  return (
    <>
      <button title={title} disabled={!allowed || running} onClick={() => setOpen(true)} className={cx(className, 'disabled:cursor-not-allowed disabled:opacity-40', open && 'bg-hover')}>
        <Icons.Poll size={size} />
      </button>
      {open && <QuickPollModal onClose={() => setOpen(false)} />}
    </>
  );
}

function QuickPollModal({ onClose }: { onClose: () => void }) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [secs, setSecs] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filled = options.filter((o) => o.trim()).length;
  const setOption = (i: number, v: string) => setOptions((list) => list.map((o, j) => (j === i ? v : o)));

  return (
    <Modal title="Enquete rápida" subtitle="Todo mundo na chamada vota com um clique e vê o resultado na hora." onClose={onClose} width={460}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          const err = await startQuickPoll(question.trim(), options.map((o) => o.trim()).filter(Boolean), secs);
          setBusy(false);
          if (err) setError(err);
          else onClose();
        }}
        className="space-y-4"
      >
        <Field label="Pergunta">
          <EmojiInput autoFocus required maxLength={120} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Qual mapa agora?" />
        </Field>
        <div className="space-y-2">
          <span className="block text-xs font-bold tracking-wide text-muted uppercase">Opções</span>
          {options.map((o, i) => (
            <div key={i} className="flex gap-2">
              <EmojiInput wrapClassName="flex-1" maxLength={60} value={o} onChange={(e) => setOption(i, e.target.value)} placeholder={`Opção ${i + 1}`} />
              {options.length > 2 && (
                <button
                  type="button"
                  title="Remover opção"
                  onClick={() => setOptions((list) => list.filter((_, j) => j !== i))}
                  className="rounded-md px-2 text-muted hover:bg-hover hover:text-danger"
                >
                  <Icons.X size={16} />
                </button>
              )}
            </div>
          ))}
          {options.length < MAX_OPTIONS && (
            <button type="button" onClick={() => setOptions((list) => [...list, ''])} className="flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
              <Icons.Plus size={16} /> Adicionar opção
            </button>
          )}
        </div>
        <div className="space-y-2">
          <span className="block text-xs font-bold tracking-wide text-muted uppercase">Tempo para votar</span>
          <div className="flex flex-wrap gap-2">
            {DURATIONS.map((d) => (
              <button
                key={d.secs}
                type="button"
                onClick={() => setSecs(d.secs)}
                className={cx(
                  'rounded-lg border px-3 py-1.5 text-sm font-semibold transition-colors',
                  secs === d.secs ? 'border-accent bg-accent/15 text-fg' : 'border-edge text-soft hover:border-accent/50 hover:text-fg',
                )}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={busy || !question.trim() || filled < 2}>
            Lançar enquete
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function clock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Cartão da enquete por cima da chamada (canto superior direito). */
export function QuickPollCard({ channelId, serverId, compact }: { channelId: string; serverId: string | null; compact?: boolean }) {
  const poll = useQuickPolls((p) => p.polls[channelId]);
  const dismissed = useQuickPolls((p) => (poll ? !!p.dismissed[poll.id] : false));
  const meId = useLine((s) => s.me?.id);
  const creator = useLine((s) => {
    if (!poll) return '';
    const nick = serverId ? s.members[serverId]?.[poll.createdBy]?.nickname : null;
    return nick || s.users[poll.createdBy]?.displayName || 'Alguém';
  });
  const [small, setSmall] = useState(false);
  const ended = !!poll && poll.ended;
  const now = useNow(!!poll && !ended);
  useEffect(() => setSmall(false), [poll?.id]);
  // O resultado fica na tela um tempo e some sozinho.
  useEffect(() => {
    if (!poll || !ended) return;
    const t = setTimeout(() => dismissQuickPoll(poll.id), 30_000);
    return () => clearTimeout(t);
  }, [poll, ended]);

  if (!poll || dismissed) return null;
  const left = poll.endsAt - now;
  const counts = poll.options.map((_, i) => Object.values(poll.votes).filter((v) => v === i).length);
  const total = counts.reduce((a, b) => a + b, 0);
  const top = Math.max(0, ...counts);
  const mine = meId ? poll.votes[meId] : undefined;
  const progress = ended ? 0 : Math.max(0, Math.min(1, left / (poll.durationSecs * 1000)));
  const winners = poll.options.filter((_, i) => top > 0 && counts[i] === top);

  return (
    // Abaixo do cabeçalho do canal (ou da linha de status da chamada no privado), sem cobrir os botões dele.
    <div
      className={cx(
        'absolute right-3 z-20 w-[300px] max-w-[calc(100%-24px)] overflow-hidden rounded-xl border border-edge bg-side/95 shadow-2xl backdrop-blur max-md:right-2',
        compact ? 'top-11' : 'top-14',
      )}
    >
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-1.5">
        <Icons.Poll size={16} className="shrink-0 text-accent" />
        <span className="text-xs font-bold tracking-wide text-muted uppercase">{ended ? 'Resultado' : 'Enquete rápida'}</span>
        {!ended && (
          <span className="ml-auto flex items-center gap-1 text-xs font-semibold text-soft tabular-nums">
            <Icons.Clock size={13} />
            {clock(left)}
          </span>
        )}
        <button
          title={small ? 'Mostrar enquete' : 'Recolher enquete'}
          onClick={() => setSmall((v) => !v)}
          className={cx('flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg', ended && 'ml-auto')}
        >
          <Icons.Chevron size={14} className={cx('transition-transform', small && 'rotate-180')} />
        </button>
        {ended && (
          <button title="Fechar" onClick={() => dismissQuickPoll(poll.id)} className="flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-fg">
            <Icons.X size={14} />
          </button>
        )}
      </div>
      {!ended && (
        <div className="mx-3 h-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full bg-accent transition-[width] duration-300 ease-linear" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      <p className={cx('px-3 pt-2 text-sm font-semibold break-words', small && 'pb-3')}>{poll.question}</p>
      {!small && (
        <>
          <div className="max-h-[260px] space-y-1.5 overflow-y-auto px-3 pt-2">
            {poll.options.map((text, i) => {
              const chosen = mine === i;
              const win = ended && top > 0 && counts[i] === top;
              const pct = total ? Math.round((counts[i] / total) * 100) : 0;
              return (
                <button
                  key={i}
                  disabled={ended}
                  onClick={() => voteQuickPoll(poll.id, i)}
                  className={cx(
                    'relative w-full overflow-hidden rounded-lg border px-2.5 py-1.5 text-left text-sm transition-colors disabled:cursor-default',
                    chosen || win ? 'border-accent' : 'border-edge',
                    !ended && !chosen && 'hover:border-accent/50',
                  )}
                >
                  <span className={cx('absolute inset-y-0 left-0 transition-all duration-300', chosen || win ? 'bg-accent/30' : 'bg-white/5')} style={{ width: `${pct}%` }} />
                  <span className="relative flex items-center gap-2">
                    {win ? (
                      <Icons.Trophy size={16} className="shrink-0 text-accent" />
                    ) : (
                      <span
                        className={cx(
                          'flex aspect-square h-4 min-h-4 w-4 min-w-4 shrink-0 items-center justify-center rounded-full border p-0',
                          chosen ? 'border-accent bg-accent text-white' : 'border-muted',
                        )}
                      >
                        {chosen && <Icons.Check size={11} />}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 break-words">{text}</span>
                    <span className="shrink-0 text-xs text-muted tabular-nums">
                      {counts[i]} · {pct}%
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-muted">
            <span className="min-w-0 flex-1 truncate">
              {ended
                ? total === 0
                  ? 'Ninguém votou'
                  : winners.length > 1
                    ? `Empate · ${total === 1 ? '1 voto' : `${total} votos`}`
                    : `${winners[0]} venceu · ${total === 1 ? '1 voto' : `${total} votos`}`
                : `${total === 1 ? '1 voto' : `${total} votos`} · por ${creator}`}
            </span>
            {!ended && poll.createdBy === meId && (
              <button onClick={() => endQuickPoll(poll.id)} className="shrink-0 rounded-md px-2 py-1 font-semibold text-soft hover:bg-hover hover:text-fg">
                Encerrar
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

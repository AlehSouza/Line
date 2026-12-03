'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { api } from '@/lib/api';
import { topPosition, useLine } from '@/lib/store';
import { Button, Checkbox, cx, ErrorText, Icons, Input, Modal } from './ui';
import { EmojiInput, EmojiTextarea } from './EmojiField';
import { confirmDialog, toast } from './Dialogs';

/**
 * Boas-vindas e escolha de cargos: o dono monta perguntas com opções, cada opção entrega
 * cargos. Quem entra no servidor responde e ganha os cargos sozinho.
 */

export interface OnboardingOption {
  id: string;
  label: string;
  emoji: string;
  description: string;
  roleIds: string[];
}

export interface OnboardingQuestion {
  id: string;
  title: string;
  multiple: boolean;
  required: boolean;
  options: OnboardingOption[];
}

export interface OnboardingConfig {
  enabled: boolean;
  welcome: string;
  questions: OnboardingQuestion[];
  pending?: boolean;
  myOptionIds?: string[];
}

/** Servidores com boas-vindas ligadas (para mostrar "Escolher cargos" no menu do servidor). */
const useKnown = create<{ enabled: Record<string, boolean> }>(() => ({ enabled: {} }));
const remember = (serverId: string, enabled: boolean) => useKnown.setState((s) => ({ enabled: { ...s.enabled, [serverId]: enabled } }));
export const useOnboardingEnabled = (serverId: string) => useKnown((s) => !!s.enabled[serverId]);

/** Abre a tela de escolher cargos (pelo menu do servidor ou para ver como fica). */
export function openOnboarding(serverId: string, preview?: OnboardingConfig) {
  window.dispatchEvent(new CustomEvent('line:onboarding', { detail: { serverId, preview } }));
}

const checked = new Set<string>();
const tmpId = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// ---------- tela de quem entra ----------

/** Fica montado no app: ao abrir um servidor pela primeira vez na sessão, vê se a pessoa tem boas-vindas pendentes. */
export function OnboardingHost() {
  const serverId = useLine((s) => (s.view.kind === 'server' ? s.view.serverId : null));
  const loaded = useLine((s) => (serverId ? !!s.loadedServers[serverId] : false));
  const [open, setOpen] = useState<{ serverId: string; data: OnboardingConfig; preview: boolean } | null>(null);

  useEffect(() => {
    if (!serverId || !loaded || checked.has(serverId)) return;
    checked.add(serverId);
    api
      .onboarding(serverId)
      .then((d) => {
        remember(serverId, d.enabled && d.questions.length > 0);
        if (d.enabled && d.pending && d.questions.length > 0) setOpen({ serverId, data: d, preview: false });
      })
      .catch(() => {
        /* servidor sem boas-vindas (ou ainda sem suporte): segue normal */
      });
  }, [serverId, loaded]);

  useEffect(() => {
    const on = (e: Event) => {
      const { serverId: id, preview } = (e as CustomEvent<{ serverId: string; preview?: OnboardingConfig }>).detail;
      if (preview) return setOpen({ serverId: id, data: preview, preview: true });
      api
        .onboarding(id)
        .then((d) => {
          remember(id, d.enabled && d.questions.length > 0);
          if (d.enabled && d.questions.length > 0) setOpen({ serverId: id, data: d, preview: false });
          else toast('Este servidor não tem perguntas de boas-vindas.');
        })
        .catch((err: Error) => toast(err.message, 'error'));
    };
    window.addEventListener('line:onboarding', on);
    return () => window.removeEventListener('line:onboarding', on);
  }, []);

  if (!open) return null;
  return <OnboardingDialog key={open.serverId} serverId={open.serverId} data={open.data} preview={open.preview} onClose={() => setOpen(null)} />;
}

function OnboardingDialog({ serverId, data, preview, onClose }: { serverId: string; data: OnboardingConfig; preview: boolean; onClose: () => void }) {
  const server = useLine((s) => s.servers[serverId]);
  const roles = useLine((s) => s.roles[serverId]) ?? [];
  const [picked, setPicked] = useState<string[]>(() => data.myOptionIds ?? []);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const questions = data.questions;
  const q = questions[step]!;
  const last = step === questions.length - 1;
  const hasRequired = questions.some((x) => x.required);
  const answered = (x: OnboardingQuestion) => x.options.some((o) => picked.includes(o.id));
  const roleName = (id: string) => roles.find((r) => r.id === id);

  const toggle = (o: OnboardingOption) =>
    setPicked((p) => {
      if (p.includes(o.id)) return p.filter((x) => x !== o.id);
      if (q.multiple) return [...p, o.id];
      const siblings = q.options.map((x) => x.id);
      return [...p.filter((x) => !siblings.includes(x)), o.id];
    });

  const send = async (skip: boolean) => {
    if (preview) return onClose();
    setBusy(true);
    setError('');
    try {
      await api.answerOnboarding(serverId, skip ? { optionIds: [], skip: true } : { optionIds: picked });
      if (!skip) toast('Pronto! Seus cargos foram atualizados.');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Fechar no X/Esc só quando não há pergunta obrigatória (ou é só a prévia).
  const close = () => {
    if (preview) return onClose();
    if (hasRequired) return;
    void send(true);
  };

  return (
    <Modal
      title={step === 0 ? `Boas-vindas a ${server?.name ?? 'servidor'}` : q.title}
      subtitle={step === 0 ? data.welcome || 'Responda algumas perguntas e ganhe os cargos que combinam com você.' : `Pergunta ${step + 1} de ${questions.length}`}
      onClose={close}
      width={560}
      tall
      footer={
        <>
          {preview && <span className="mr-auto self-center text-xs text-muted">Prévia: nada é salvo.</span>}
          {!preview && !hasRequired && (
            <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => void send(true)}>
              Pular
            </Button>
          )}
          {step > 0 && (
            <Button variant="subtle" disabled={busy} onClick={() => setStep(step - 1)}>
              Voltar
            </Button>
          )}
          {last ? (
            <Button disabled={busy || (q.required && !answered(q))} onClick={() => void send(false)}>
              {preview ? 'Fechar prévia' : 'Concluir'}
            </Button>
          ) : (
            <Button disabled={q.required && !answered(q)} onClick={() => setStep(step + 1)}>
              Próxima
            </Button>
          )}
        </>
      }
    >
      {questions.length > 1 && (
        <div className="mb-4 flex gap-1.5">
          {questions.map((x, i) => (
            <span key={x.id} className={cx('h-1 flex-1 rounded-sm transition-colors', i <= step ? 'bg-accent' : 'bg-edge')} />
          ))}
        </div>
      )}
      {step === 0 && <p className="mb-3 font-semibold">{q.title}</p>}
      <p className="mb-3 text-xs text-muted">
        {q.multiple ? 'Pode marcar mais de uma.' : 'Escolha uma.'}
        {q.required && ' Obrigatória.'}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {q.options.map((o) => {
          const on = picked.includes(o.id);
          const optionRoles = o.roleIds.map(roleName).filter(Boolean);
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => toggle(o)}
              className={cx(
                'flex items-start gap-3 rounded-xl border p-3 text-left transition-colors',
                on ? 'border-accent bg-accent/10' : 'border-edge bg-rail hover:border-soft/40 hover:bg-hover',
              )}
            >
              {o.emoji && <span className="text-2xl leading-none">{o.emoji}</span>}
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{o.label}</span>
                {o.description && <span className="mt-0.5 block text-xs text-soft">{o.description}</span>}
                {optionRoles.length > 0 && (
                  <span className="mt-1.5 flex flex-wrap gap-1">
                    {optionRoles.map((r) => (
                      <span key={r!.id} className="inline-flex items-center gap-1 rounded-md bg-side px-1.5 py-0.5 text-[11px] text-soft">
                        <span style={{ color: r!.color ?? '#99aab5' }} className="flex">
                          <Icons.Shield size={11} />
                        </span>
                        {r!.name}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <span
                className={cx(
                  'flex shrink-0 items-center justify-center border-2 p-0 transition-colors',
                  q.multiple ? 'rounded-md' : 'rounded-full',
                  on ? 'border-accent bg-accent text-on-accent' : 'border-edge',
                )}
                style={{ width: 20, height: 20, minWidth: 20, minHeight: 20, aspectRatio: '1 / 1' }}
              >
                {on && <Icons.Check size={12} />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-3">
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  );
}

// ---------- mensagens do Agente no canal Boas-vindas ----------

export interface WelcomeData {
  kind: 'join' | 'leave';
  userId: string;
  text: string;
}

const WELCOME_RE = /^\[\[boasvindas:(join|leave):([\w-]+)\]\]\s?([\s\S]*)$/;

/** Mensagem do Agente "fulano entrou/saiu" (`[[boasvindas:join:<id>]] texto`). */
export function welcomeFromContent(content: string): WelcomeData | null {
  const r = WELCOME_RE.exec(content.trim());
  return r ? { kind: r[1] as 'join' | 'leave', userId: r[2]!, text: r[3] ?? '' } : null;
}

/** Cartão da mensagem de boas-vindas/despedida. Quem acabou de chegar ganha o botão de escolher cargos. */
export function WelcomeNotice({ data, serverId, children }: { data: WelcomeData; serverId?: string | null; children: ReactNode }) {
  const meId = useLine((s) => s.me?.id);
  const roles = useOnboardingEnabled(serverId ?? '');
  const join = data.kind === 'join';
  return (
    <div className={cx('mt-1 flex max-w-xl items-start gap-3 rounded-xl border p-3', join ? 'border-accent/30 bg-accent/5' : 'border-edge bg-rail/50')}>
      <span
        className={cx('flex shrink-0 items-center justify-center rounded-full p-0', join ? 'bg-accent/15 text-accent' : 'bg-edge/60 text-muted')}
        style={{ width: 36, height: 36, minWidth: 36, minHeight: 36, aspectRatio: '1 / 1' }}
      >
        {join ? <Icons.UserPlus size={18} /> : <Icons.Logout size={18} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] leading-relaxed break-words whitespace-pre-wrap text-soft">{children}</div>
        {join && roles && serverId && meId === data.userId && (
          <Button className="mt-2" onClick={() => openOnboarding(serverId)}>
            <Icons.Shield size={16} /> Escolher meus cargos
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------- configuração (Config. do servidor → Boas-vindas) ----------

interface Greetings {
  joinOn: boolean;
  joinText: string;
  leaveOn: boolean;
  leaveText: string;
}

const GREET_TAGS: { tag: string; hint: string }[] = [
  { tag: '{membro}', hint: 'menciona a pessoa' },
  { tag: '{nome}', hint: 'nome da pessoa' },
  { tag: '{servidor}', hint: 'nome do servidor' },
  { tag: '{membros}', hint: 'quantos membros agora' },
];

export function OnboardingSettings({ serverId, canRoles, canServer }: { serverId: string; canRoles: boolean; canServer: boolean }) {
  return (
    <div className="max-w-3xl">
      <h2 className="text-xl font-bold">Boas-vindas</h2>
      <p className="mt-1 text-sm text-soft">Receba bem quem chega: o Agente dá oi no canal Boas-vindas e a pessoa já escolhe os próprios cargos.</p>
      {canServer && <GreetingsSettings serverId={serverId} />}
      {canRoles && <ChooseRolesSettings serverId={serverId} />}
    </div>
  );
}

function GreetingsSettings({ serverId }: { serverId: string }) {
  const server = useLine((s) => s.servers[serverId]);
  const me = useLine((s) => s.me);
  const [saved, setSaved] = useState<Greetings | null>(null);
  const [g, setG] = useState<Greetings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .greetings(serverId)
      .then((d) => {
        setSaved(d);
        setG(d);
      })
      .catch((e: Error) => setError(e.message));
  }, [serverId]);

  const fill = (t: string) =>
    t
      .replaceAll('{membro}', `@${me?.displayName ?? 'você'}`)
      .replaceAll('{nome}', me?.displayName ?? 'você')
      .replaceAll('{servidor}', server?.name ?? 'servidor')
      .replaceAll('{membros}', String(server?.memberCount ?? 1))
      .replaceAll('**', '');

  const save = async () => {
    if (!g) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.saveGreetings(serverId, g);
      setSaved(res);
      setG(res);
      toast('Mensagens do Agente salvas.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const dirty = JSON.stringify(g) !== JSON.stringify(saved);
  const row = (kind: 'join' | 'leave') => {
    if (!g) return null;
    const on = kind === 'join' ? g.joinOn : g.leaveOn;
    const text = kind === 'join' ? g.joinText : g.leaveText;
    const set = (patch: Partial<Greetings>) => setG({ ...g, ...patch });
    const setText = (t: string) => set(kind === 'join' ? { joinText: t } : { leaveText: t });
    return (
      <div className="rounded-xl border border-edge bg-side p-4">
        <div className="flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{kind === 'join' ? 'Dar boas-vindas a quem entra' : 'Se despedir de quem sai'}</p>
            <p className="mt-0.5 text-xs text-muted">
              {kind === 'join' ? 'O Agente escreve no canal Boas-vindas quando alguém entra no servidor.' : 'O Agente escreve no canal Boas-vindas quando alguém sai ou é expulso.'}
            </p>
          </div>
          <Toggle on={on} onChange={(v) => set(kind === 'join' ? { joinOn: v } : { leaveOn: v })} />
        </div>
        {on && (
          <>
            <EmojiInput wrapClassName="mt-3" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Escreva a mensagem" />
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted">Tags:</span>
              {GREET_TAGS.filter((t) => kind === 'join' || t.tag !== '{membro}').map((t) => (
                <button
                  key={t.tag}
                  type="button"
                  title={t.hint}
                  onClick={() => setText(`${text}${text && !text.endsWith(' ') ? ' ' : ''}${t.tag}`)}
                  className="rounded-md border border-edge bg-rail px-1.5 py-0.5 font-mono text-xs text-soft hover:border-accent hover:text-fg"
                >
                  {t.tag}
                </button>
              ))}
            </div>
            <p className="mt-2 truncate text-xs text-muted">
              Prévia: <span className="text-soft">{fill(text)}</span>
            </p>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="mt-6">
      <h3 className="text-lg font-bold">Canal de boas-vindas</h3>
      <p className="mt-1 text-sm text-soft">
        Fica em Notas e Atualizações, junto de Regras e Anúncios. Quem chega e tem perguntas de cargos para responder ganha o botão &quot;Escolher meus cargos&quot; na mensagem do Agente.
      </p>
      {!g ? (
        <div className="mt-4">{error ? <ErrorText>{error}</ErrorText> : <p className="text-sm text-muted">Carregando…</p>}</div>
      ) : (
        <div className="mt-4 space-y-3">
          {row('join')}
          {row('leave')}
          <ErrorText>{error}</ErrorText>
          {dirty && (
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => setG(saved)}>
                Desfazer
              </Button>
              <Button disabled={busy} onClick={() => void save()}>
                Salvar mensagens
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', on ? 'bg-accent' : 'bg-edge')}
    >
      <span
        className={cx('absolute top-0.5 rounded-full bg-white transition-all', on ? 'left-[22px]' : 'left-0.5')}
        style={{ width: 20, height: 20, minWidth: 20, aspectRatio: '1 / 1' }}
      />
    </button>
  );
}

const blankOption = (): OnboardingOption => ({ id: tmpId(), label: '', emoji: '', description: '', roleIds: [] });
const blankQuestion = (): OnboardingQuestion => ({ id: tmpId(), title: '', multiple: true, required: false, options: [blankOption()] });

function ChooseRolesSettings({ serverId }: { serverId: string }) {
  const [saved, setSaved] = useState<OnboardingConfig | null>(null);
  const [cfg, setCfg] = useState<OnboardingConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .onboarding(serverId)
      .then((d) => {
        const clean = { enabled: d.enabled, welcome: d.welcome, questions: d.questions };
        setSaved(clean);
        setCfg(clean);
      })
      .catch((e: Error) => {
        setError(e.message);
        const empty = { enabled: false, welcome: '', questions: [] };
        setSaved(empty);
        setCfg(empty);
      });
  }, [serverId]);

  const dirty = useMemo(() => JSON.stringify(cfg) !== JSON.stringify(saved), [cfg, saved]);
  if (!cfg) return <p className="text-sm text-muted">Carregando…</p>;

  const setQ = (i: number, patch: Partial<OnboardingQuestion>) =>
    setCfg({ ...cfg, questions: cfg.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  const setO = (i: number, k: number, patch: Partial<OnboardingOption>) =>
    setQ(i, { options: cfg.questions[i]!.options.map((o, j) => (j === k ? { ...o, ...patch } : o)) });
  const move = (i: number, d: number) => {
    const list = [...cfg.questions];
    const [q] = list.splice(i, 1);
    list.splice(i + d, 0, q!);
    setCfg({ ...cfg, questions: list });
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.saveOnboarding(serverId, cfg);
      const clean = { enabled: res.enabled, welcome: res.welcome, questions: res.questions };
      setSaved(clean);
      setCfg(clean);
      remember(serverId, clean.enabled && clean.questions.length > 0);
      toast('Boas-vindas salvas.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ready = cfg.questions.filter((q) => q.title.trim() && q.options.some((o) => o.label.trim()));

  return (
    <div className="pb-24">
      <h3 className="mt-10 text-lg font-bold">Escolha de cargos</h3>
      <p className="mt-1 text-sm text-soft">
        Quem entrar no servidor responde algumas perguntas sobre os próprios interesses e ganha os cargos das respostas sozinho.
      </p>

      <div className="mt-6 flex items-center gap-4 rounded-xl border border-edge bg-side p-4">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Mostrar boas-vindas para quem entrar</p>
          <p className="mt-0.5 text-xs text-muted">Quem já está no servidor pode responder pelo menu do servidor, em "Escolher cargos".</p>
        </div>
        <Toggle on={cfg.enabled} onChange={(v) => setCfg({ ...cfg, enabled: v, questions: v && cfg.questions.length === 0 ? [blankQuestion()] : cfg.questions })} />
      </div>

      <label className="mt-6 block space-y-1.5">
        <span className="block text-xs font-bold tracking-wide text-muted uppercase">Mensagem de boas-vindas</span>
        <EmojiTextarea
          value={cfg.welcome}
          onChange={(e) => setCfg({ ...cfg, welcome: e.target.value })}
          maxLength={500}
          rows={3}
          placeholder="Que bom ter você aqui! Conta pra gente do que você curte."
          className="w-full resize-none rounded-lg border border-edge bg-rail px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-accent"
        />
      </label>

      <div className="mt-8 flex items-center justify-between">
        <h3 className="text-xs font-bold tracking-wide text-muted uppercase">Perguntas · {cfg.questions.length}</h3>
        <Button
          variant="subtle"
          disabled={ready.length === 0}
          title={ready.length === 0 ? 'Crie uma pergunta com pelo menos uma opção' : undefined}
          onClick={() => openOnboarding(serverId, { enabled: true, welcome: cfg.welcome, questions: ready.map((q) => ({ ...q, options: q.options.filter((o) => o.label.trim()) })) })}
        >
          <Icons.Eye size={16} /> Ver como membro
        </Button>
      </div>

      <div className="mt-3 space-y-4">
        {cfg.questions.length === 0 && (
          <p className="rounded-xl border border-dashed border-edge py-8 text-center text-sm text-muted">Nenhuma pergunta ainda. Crie a primeira!</p>
        )}
        {cfg.questions.map((q, i) => (
          <div key={q.id} className="rounded-xl border border-edge bg-side p-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-muted">{i + 1}.</span>
              <EmojiInput
                wrapClassName="flex-1"
                value={q.title}
                onChange={(e) => setQ(i, { title: e.target.value })}
                maxLength={100}
                placeholder="Do que você gosta de jogar?"
              />
              <button
                type="button"
                title="Subir"
                disabled={i === 0}
                onClick={() => move(i, -1)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-fg disabled:opacity-30"
              >
                <Icons.Chevron size={16} className="rotate-180" />
              </button>
              <button
                type="button"
                title="Descer"
                disabled={i === cfg.questions.length - 1}
                onClick={() => move(i, 1)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-fg disabled:opacity-30"
              >
                <Icons.Chevron size={16} />
              </button>
              <button
                type="button"
                title="Excluir pergunta"
                onClick={async () => {
                  if (q.title && !(await confirmDialog({ title: 'Excluir pergunta', message: `"${q.title}" e as opções dela somem das boas-vindas.`, confirmLabel: 'Excluir', danger: true }))) return;
                  setCfg({ ...cfg, questions: cfg.questions.filter((_, j) => j !== i) });
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-danger/15 hover:text-danger"
              >
                <Icons.Trash size={16} />
              </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 pl-5 text-sm">
              <label className="flex cursor-pointer items-center gap-2 text-soft">
                <Checkbox checked={q.multiple} onChange={(v) => setQ(i, { multiple: v })} /> Pode marcar mais de uma
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-soft">
                <Checkbox checked={q.required} onChange={(v) => setQ(i, { required: v })} /> Obrigatória
              </label>
            </div>

            <div className="mt-4 space-y-2 pl-5">
              {q.options.map((o, k) => (
                <OptionRow
                  key={o.id}
                  serverId={serverId}
                  option={o}
                  savedRoleIds={saved?.questions.flatMap((x) => x.options.flatMap((y) => y.roleIds)) ?? []}
                  onChange={(patch) => setO(i, k, patch)}
                  onDelete={() => setQ(i, { options: q.options.filter((_, j) => j !== k) })}
                />
              ))}
              {q.options.length < 20 && (
                <button
                  type="button"
                  onClick={() => setQ(i, { options: [...q.options, blankOption()] })}
                  className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-accent hover:bg-accent/10"
                >
                  <Icons.Plus size={15} /> Adicionar opção
                </button>
              )}
            </div>
          </div>
        ))}
        {cfg.questions.length < 10 && (
          <Button variant="subtle" onClick={() => setCfg({ ...cfg, questions: [...cfg.questions, blankQuestion()] })}>
            <Icons.Plus size={16} /> Adicionar pergunta
          </Button>
        )}
      </div>

      <div className="mt-4">
        <ErrorText>{error}</ErrorText>
      </div>

      {dirty && (
        <div className="sticky bottom-0 mt-6 flex items-center gap-3 rounded-xl border border-edge bg-rail p-3 shadow-2xl">
          <p className="min-w-0 flex-1 text-sm">Você tem alterações que não foram salvas.</p>
          <Button variant="ghost" disabled={busy} onClick={() => setCfg(saved)}>
            Desfazer
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            Salvar alterações
          </Button>
        </div>
      )}
    </div>
  );
}

function OptionRow({
  serverId,
  option,
  savedRoleIds,
  onChange,
  onDelete,
}: {
  serverId: string;
  option: OnboardingOption;
  savedRoleIds: string[];
  onChange: (patch: Partial<OnboardingOption>) => void;
  onDelete: () => void;
}) {
  const roles = (useLine((s) => s.roles[serverId]) ?? []).filter((r) => r.id !== serverId);
  const myTop = useLine((s) => topPosition(s, serverId, s.me?.id));
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', off);
    return () => window.removeEventListener('mousedown', off);
  }, [open]);

  const chosen = option.roleIds.map((id) => roles.find((r) => r.id === id)).filter(Boolean);

  return (
    <div className="rounded-lg border border-edge bg-rail/60 p-2.5">
      <div className="flex items-center gap-2">
        <EmojiInput
          wrapClassName="w-20 shrink-0"
          value={option.emoji}
          onChange={(e) => onChange({ emoji: e.target.value })}
          maxLength={16}
          placeholder="🎮"
          className="text-center"
        />
        <Input value={option.label} onChange={(e) => onChange({ label: e.target.value })} maxLength={60} placeholder="Nome da opção (ex.: FPS)" className="flex-1" />
        <button
          type="button"
          title="Excluir opção"
          onClick={onDelete}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-danger/15 hover:text-danger"
        >
          <Icons.X size={16} />
        </button>
      </div>
      <Input
        value={option.description}
        onChange={(e) => onChange({ description: e.target.value })}
        maxLength={120}
        placeholder="Descrição (opcional)"
        className="mt-2"
      />
      <div ref={box} className="relative mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted">Cargos:</span>
        {chosen.map((r) => (
          <span key={r!.id} className="inline-flex items-center gap-1 rounded-md border border-edge bg-side py-0.5 pr-1 pl-1.5 text-xs">
            <span style={{ color: r!.color ?? '#99aab5' }} className="flex">
              <Icons.Shield size={12} />
            </span>
            {r!.name}
            <button type="button" title="Tirar cargo" onClick={() => onChange({ roleIds: option.roleIds.filter((x) => x !== r!.id) })} className="flex text-muted hover:text-fg">
              <Icons.X size={12} />
            </button>
          </span>
        ))}
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-accent hover:bg-accent/10"
        >
          <Icons.Plus size={12} /> {chosen.length ? 'Mais cargos' : 'Escolher cargos'}
        </button>
        {chosen.length === 0 && <span className="text-xs text-muted">(sem cargo, a opção só fica registrada)</span>}
        {open && (
          <div className="absolute top-full left-0 z-20 mt-1 max-h-64 w-64 overflow-y-auto rounded-lg border border-edge bg-rail p-1.5 shadow-2xl">
            {roles.length === 0 && <p className="px-2 py-1.5 text-xs text-muted">Crie cargos na aba Cargos primeiro.</p>}
            {roles.map((r) => {
              const on = option.roleIds.includes(r.id);
              const locked = r.position >= myTop && !savedRoleIds.includes(r.id) && !on;
              return (
                <label
                  key={r.id}
                  title={locked ? 'Esse cargo está acima do seu' : undefined}
                  className={cx('flex items-center gap-2 rounded-md px-2 py-1.5 text-sm', locked ? 'opacity-40' : 'cursor-pointer hover:bg-hover')}
                >
                  <Checkbox
                    checked={on}
                    onChange={(v) => !locked && onChange({ roleIds: v ? [...option.roleIds, r.id] : option.roleIds.filter((x) => x !== r.id) })}
                  />
                  <span style={{ color: r.color ?? '#99aab5' }} className="flex">
                    <Icons.Shield size={14} />
                  </span>
                  <span className="truncate">{r.name}</span>
                  {locked && <Icons.Lock size={12} className="ml-auto shrink-0 text-muted" />}
                </label>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

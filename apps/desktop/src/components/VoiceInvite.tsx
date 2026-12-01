"use client";

import { mobile } from "@/lib/mobile";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { liteOn, useLiteOpts } from "@/lib/lite";
import { api } from "@/lib/api";
import { DEFAULT_NOW_PLAYING, formatNowPlaying, useMusic } from "@/lib/music";
import { inviteLink } from "@/lib/invite";
import { ensureServerLoaded } from "@/lib/session";
import { actions, channelPermsOf, useLine } from "@/lib/store";
import { hasPerm, Perm } from "@line/shared";
import {
  joinVoice,
  participants,
  setChannelStatus,
  useVoice,
} from "@/lib/voice";
import { Avatar, Button, cx, ErrorText, Icons, Input, Modal } from "./ui";
import { EmojiInput } from "./EmojiField";

// ---------- formato da mensagem de convite ----------
// A DM leva um marcador que o app transforma num cartão do canal de voz:
//   [[voz:<servidor>:<canal>:<código de convite>]] <nome do canal>

const INVITE_RE = /^\[\[voz:([\w-]+):([\w-]+):([\w-]+)\]\]\s?([^\n]*)$/;

export interface VoiceInviteData {
  serverId: string;
  channelId: string;
  code: string;
  name: string;
}

export function voiceInviteContent(d: VoiceInviteData): string {
  return `[[voz:${d.serverId}:${d.channelId}:${d.code}]] ${d.name}`;
}

export function voiceInviteFromContent(
  content: string,
): VoiceInviteData | null {
  const m = INVITE_RE.exec(content.trim());
  return m
    ? { serverId: m[1]!, channelId: m[2]!, code: m[3]!, name: m[4] ?? "" }
    : null;
}

// ---------- tempo de chamada ----------

function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Há quanto tempo a chamada do canal começou (quem entrou primeiro). */
export function CallTimer({
  channelId,
  className,
}: {
  channelId: string;
  className?: string;
}) {
  const states = useVoice((v) => v.states);
  const list = participants(states, channelId);
  const since = list[0]?.joinedAt;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  if (!since) return null;
  return (
    <span
      className={cx("font-mono text-xs text-online tabular-nums", className)}
    >
      {formatElapsed(now - new Date(since).getTime())}
    </span>
  );
}

// ---------- item "Convidar para voz" na barra lateral ----------

export function InviteToVoiceItem({
  serverId,
  channelId,
}: {
  serverId: string;
  channelId: string;
}) {
  return (
    <button
      onClick={() =>
        actions.openModal({ kind: "voice-invite", serverId, channelId })
      }
      className="group/inv flex w-full items-center gap-2.5 rounded-md px-1.5 py-1 text-left text-sm text-muted hover:bg-hover hover:text-soft"
    >
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-raise">
        <Icons.UserPlus size={14} />
      </span>
      <span className="flex-1 truncate">Convidar para voz</span>
      <Icons.Chevron
        size={14}
        className="-rotate-90 opacity-60 group-hover/inv:opacity-100"
      />
    </button>
  );
}

// ---------- modal "Convidar amigos para <servidor>" ----------

export function VoiceInviteModal({
  serverId,
  channelId,
  onClose,
}: {
  serverId: string;
  channelId: string;
  onClose: () => void;
}) {
  const server = useLine((s) => s.servers[serverId]);
  const channel = useLine((s) => s.channels[channelId]);
  const meId = useLine((s) => s.me?.id);
  const friends = useLine((s) => s.friends);
  const members = useLine((s) => s.members[serverId]);
  const users = useLine((s) => s.users);
  const [query, setQuery] = useState("");
  const [sent, setSent] = useState<Record<string, "sending" | "sent">>({});
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  const people = useMemo(() => {
    const friendIds = Object.values(friends)
      .filter((f) => f.state === "friends")
      .map((f) => f.user.id);
    const memberIds = Object.keys(members ?? {});
    const seen = new Set<string>();
    const list: { id: string; isFriend: boolean }[] = [];
    for (const id of [...friendIds, ...memberIds]) {
      if (id === meId || seen.has(id) || (!users[id] && !friends[id])) continue;
      seen.add(id);
      list.push({ id, isFriend: friendIds.includes(id) });
    }
    return list;
  }, [friends, members, users, meId]);

  if (!server || !channel) return null;

  const q = query.trim().toLowerCase().replace(/^@/, "");
  const shown = people.filter(({ id }) => {
    const u = users[id] ?? friends[id]?.user;
    return (
      !q ||
      u!.displayName.toLowerCase().includes(q) ||
      u!.username.toLowerCase().includes(q)
    );
  });

  const invite = async (userId: string) => {
    setError("");
    setSent((s) => ({ ...s, [userId]: "sending" }));
    try {
      const dm = await api.openDm([userId]);
      actions.upsertChannel(dm);
      await api.sendMessage(
        dm.id,
        voiceInviteContent({
          serverId,
          channelId,
          code: server.inviteCode,
          name: channel.name,
        }),
      );
      setSent((s) => ({ ...s, [userId]: "sent" }));
    } catch (e) {
      setSent(({ [userId]: _, ...rest }) => rest);
      setError((e as Error).message);
    }
  };

  return (
    <Modal
      title={`Convidar amigos para ${server.name}`}
      subtitle={`Os convidados vão cair direto em 🔊 ${channel.name}`}
      onClose={onClose}
      width={480}
      fixedBody
    >
      {/* Só a lista de amigos rola; busca e código de convite ficam fixos. */}
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="relative">
          <Icons.Search
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
          />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar amigos"
            className="pl-9"
          />
        </div>
        <p className="text-xs font-semibold text-muted">
          Amigos e membros do servidor
        </p>
        <div className="-mx-2 max-h-[38vh] min-h-0 space-y-0.5 overflow-y-auto">
          {shown.length === 0 && (
            <p className="px-2 py-3 text-sm text-muted">Ninguém encontrado.</p>
          )}
          {shown.map(({ id }) => {
            const u = users[id] ?? friends[id]!.user;
            const st = sent[id];
            return (
              <div
                key={id}
                className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-hover"
              >
                <Avatar
                  name={u.displayName}
                  color={u.avatarColor}
                  src={u.avatarUrl}
                  size={34}
                  presence={u.presence}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    {u.displayName}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {u.username}
                  </span>
                </span>
                <button
                  disabled={!!st}
                  onClick={() => void invite(id)}
                  className={cx(
                    "rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
                    st === "sent"
                      ? "border-transparent text-online"
                      : "border-edge bg-raise text-fg hover:border-accent hover:bg-accent hover:text-on-accent disabled:opacity-60",
                  )}
                >
                  {st === "sent"
                    ? "Enviado"
                    : st === "sending"
                      ? "Enviando…"
                      : "Convidar"}
                </button>
              </div>
            );
          })}
        </div>
        <ErrorText>{error}</ErrorText>
        <div className="space-y-2 border-t border-edge pt-4">
          <p className="text-sm font-semibold">
            Ou mande o link de convite do servidor
          </p>
          <div className="flex gap-2 rounded-lg border border-edge bg-rail p-1.5">
            <Input
              readOnly
              value={inviteLink(server.inviteCode)}
              className="border-0 bg-transparent font-mono"
            />
            <Button
              onClick={async () => {
                await navigator.clipboard
                  .writeText(inviteLink(server.inviteCode))
                  .catch(() => {});
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copiado!" : "Copiar"}
            </Button>
          </div>
          <p className="text-xs text-muted">
            No chat ele vira um cartão com o botão Juntar-se.
          </p>
        </div>
      </div>
    </Modal>
  );
}

// ---------- cartão do convite na DM ----------

export function VoiceInviteCard({ invite }: { invite: VoiceInviteData }) {
  const isMember = useLine((s) => !!s.servers[invite.serverId]);
  const channel = useLine((s) => s.channels[invite.channelId]);
  const users = useLine((s) => s.users);
  const states = useVoice((v) => v.states);
  const myChannel = useVoice((v) => v.channelId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = participants(states, invite.channelId);
  const name = channel?.name ?? invite.name;
  const inCall = myChannel === invite.channelId;

  const join = async () => {
    setBusy(true);
    setError("");
    try {
      if (!useLine.getState().servers[invite.serverId]) {
        actions.upsertServer(await api.acceptInvite(invite.code));
      }
      await ensureServerLoaded(invite.serverId, !isMember);
      if (!useLine.getState().channels[invite.channelId])
        throw new Error("Esse canal de voz não existe mais.");
      actions.goServer(invite.serverId, invite.channelId);
      mobile.showMain();
      await joinVoice(invite.channelId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-1 max-w-sm">
      <div className="overflow-hidden rounded-xl border border-edge bg-side">
        <div className="flex items-center gap-2.5 bg-raise px-4 py-3">
          <Icons.Speaker
            size={18}
            className={list.length ? "shrink-0 text-online" : "shrink-0 text-muted"}
          />
          <span className="min-w-0 flex-1 truncate font-semibold text-fg">
            {name}
          </span>
          <CallTimer channelId={invite.channelId} className="text-sm" />
        </div>
        <div className="space-y-3 px-4 py-3">
          {isMember &&
            (list.length ? (
              <ul className="space-y-2">
                {list.map((p) => {
                  const u = users[p.userId];
                  return (
                    <li
                      key={p.userId}
                      className="flex min-w-0 items-center gap-2 text-sm text-soft"
                    >
                      <Avatar
                        name={u?.displayName ?? "?"}
                        color={u?.avatarColor ?? "#3a3a42"}
                        src={u?.avatarUrl}
                        size={24}
                      />
                      <span className="truncate">
                        {u?.displayName ?? "Alguém"}
                      </span>
                      {u?.username && (
                        <span className="shrink-0 rounded bg-raise px-1.5 py-px text-[11px] font-semibold text-muted">
                          @{u.username}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">Ninguém na chamada agora.</p>
            ))}
          <button
            disabled={busy || inCall}
            onClick={() => void join()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-online py-2.5 font-semibold text-white transition-[filter] hover:brightness-110 disabled:opacity-60"
          >
            <Icons.Speaker size={18} />
            {inCall
              ? "Você está nessa chamada"
              : busy
                ? "Entrando…"
                : "Entrar na chamada de voz"}
          </button>
        </div>
      </div>
      <p className="mt-1 flex items-center gap-1 text-xs text-muted">
        <Icons.EyeOff size={12} /> Apenas membros do servidor podem ver quem
        está em um canal de voz
      </p>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

// ---------- status temporário do canal de voz ----------

/** Linha embaixo do canal: mostra o status; quem está na chamada pode definir/editar. */
export function VoiceStatusLine({ channelId }: { channelId: string }) {
  const own = useVoice((v) => v.channelStatus[channelId]);
  const inVoice = useVoice((v) => v.channelId === channelId);
  const canSet = useLine((s) => hasPerm(channelPermsOf(s, channelId, s.me?.id), Perm.SetVoiceStatus));
  const inChannel = inVoice && canSet;
  const playing = useNowPlaying(channelId);
  const where = useLine((s) => (s.channels[channelId]?.serverId ? "do canal" : "da chamada"));
  // Ninguém definiu um status e o agente está tocando: mostra a música (formato do agente).
  const status = own || playing;
  if (!status && !inChannel) return null;
  const open = () => actions.openModal({ kind: "voice-status", channelId });
  return <VoiceStatusButton status={status} inChannel={inChannel} onOpen={open} where={where} />;
}

/** Velocidade do letreiro (px por segundo) e de quanto em quanto tempo ele dá outra volta. */
const ROLL_SPEED = 32;
const ROLL_EVERY = 30_000;

/**
 * O texto do status. Quando não cabe, aparece com reticências e, como num rádio de carro,
 * dá uma volta devagar mostrando a frase inteira sempre que o status muda (ex.: troca de música)
 * e de tempos em tempos, parando de novo no começo. "Pausar animações" desliga o letreiro.
 * Tooltip: texto cortado mostra a frase inteira; texto que cabe mostra "Editar status".
 */
function VoiceStatusButton({
  status,
  inChannel,
  onOpen,
  where,
}: {
  status: string;
  inChannel: boolean;
  onOpen: () => void;
  /** "do canal" ou "da chamada" (no privado). */
  where: string;
}) {
  const noAnim = useLiteOpts().anim;
  const textRef = useRef<HTMLSpanElement>(null);
  const copyRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const [roll, setRoll] = useState(0); // > 0: letreiro rodando (o número reinicia a volta)

  // Mede se o texto parado está cortado (muda com o texto e com a largura da lista).
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const measure = () => setCut(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [status, roll]);

  // Status novo: uma volta logo em seguida; depois, outra a cada ROLL_EVERY.
  useEffect(() => {
    setRoll(0);
    if (!status) return;
    const start = () => {
      const el = textRef.current;
      if (liteOn("anim") || !el || el.scrollWidth <= el.clientWidth + 1) return;
      setRoll((n) => n + 1);
    };
    const first = window.setTimeout(start, 900);
    const every = window.setInterval(start, ROLL_EVERY);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [status]);

  useEffect(() => {
    if (noAnim) setRoll(0);
  }, [noAnim]);

  // A volta: duas cópias lado a lado; anda a largura de uma e termina igual ao começo.
  useLayoutEffect(() => {
    const track = trackRef.current;
    const copy = copyRef.current;
    if (!roll || !track || !copy) return;
    const dist = copy.offsetWidth;
    const anim = track.animate(
      [{ transform: "translateX(0)" }, { transform: `translateX(-${dist}px)` }],
      { duration: (dist / ROLL_SPEED) * 1000, easing: "linear" },
    );
    anim.onfinish = () => setRoll(0);
    return () => anim.cancel();
  }, [roll]);

  const tip = !status
    ? inChannel
      ? `Definir um status ${where}`
      : undefined
    : cut
      ? status
      : inChannel
        ? "Editar status"
        : undefined;

  return (
    <button
      disabled={!inChannel}
      onClick={onOpen}
      data-tip={tip}
      className="group/st flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-left text-xs text-muted enabled:hover:text-soft"
    >
      {status && roll > 0 ? (
        <span className="min-w-0 flex-1 overflow-hidden text-soft">
          <span ref={trackRef} className="flex w-max whitespace-nowrap will-change-transform">
            <span ref={copyRef} className="pr-10">{status}</span>
            <span className="pr-10" aria-hidden>{status}</span>
          </span>
        </span>
      ) : (
        <span ref={textRef} className={cx("truncate", status && "min-w-0 flex-1 text-soft")}>
          {status || `Definir um status ${where}`}
        </span>
      )}
      {/* Com status definido, o lápis some: editar continua no clique no texto. */}
      {inChannel && !status && (
        <Icons.Edit
          size={12}
          className="shrink-0 opacity-70 group-hover/st:opacity-100"
        />
      )}
    </button>
  );
}

/** "▶ Nome da música" enquanto o agente toca no canal (vazio se ele estiver parado ou desligado). */
function useNowPlaying(channelId: string): string {
  const m = useMusic((s) => s.states[channelId]);
  const format = useLine((s) => {
    if (!m) return null;
    const id = Object.keys(s.members[m.serverId] ?? {}).find((u) => s.users[u]?.bot);
    return id ? s.users[id]?.botStyle?.nowPlaying ?? null : null;
  });
  const track = m?.tracks[m.index];
  if (!track || format === '') return '';
  return formatNowPlaying(format ?? DEFAULT_NOW_PLAYING, track.title, track.author);
}

export function VoiceStatusModal({
  channelId,
  onClose,
}: {
  channelId: string;
  onClose: () => void;
}) {
  const channel = useLine((s) => s.channels[channelId]);
  const current = useVoice((v) => v.channelStatus[channelId] ?? "");
  const inChannel = useVoice((v) => v.channelId === channelId);
  const [value, setValue] = useState(current);
  if (!channel) return null;

  const save = () => {
    setChannelStatus(channelId, value);
    onClose();
  };

  return (
    <Modal
      title="Sobre o que é a conversa?"
      subtitle={
        channel.serverId
          ? "Conte pra galera o que está rolando no canal de voz. O status some quando todo mundo sair."
          : "Conte o que está rolando na chamada. O status some quando todo mundo sair."
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={!inChannel} onClick={save}>
            Definir status
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (inChannel) save();
        }}
        className="space-y-2"
      >
        <label className="block text-sm font-semibold">Status</label>
        <EmojiInput
          autoFocus
          value={value}
          maxLength={100}
          onChange={(e) => setValue(e.target.value)}
          placeholder={`Status para ${channel.name}`}
        />
        {!inChannel && (
          <p className="text-xs text-muted">
            Entre no canal para definir o status.
          </p>
        )}
      </form>
    </Modal>
  );
}

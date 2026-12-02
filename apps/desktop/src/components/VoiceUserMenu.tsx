"use client";

import { mobile } from "@/lib/mobile";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/lib/api";
import { actions, permsOf, useLine } from "@/lib/store";
import {
  inviteToStage,
  joinVoice,
  moderateVoice,
  removeFromStage,
  setScreenVolume,
  setWatching,
  setUserVolume,
  toggleDeafen,
  toggleHiddenVideo,
  toggleLocalMute,
  toggleMute,
  toggleScreen,
  toggleScreenMute,
  toggleShowMyCamera,
  toggleShowMyScreen,
  toggleShowUnwatched,
  toggleShowNoVideo,
  useVoice,
} from "@/lib/voice";
import { setMusicVolume, stopMusic, toggleMusicMute, useMusic } from "@/lib/music";
import { cx, Icons, Slider } from "./ui";
import { hasPerm, Perm } from "@line/shared";
import { confirmDialog } from './Dialogs';
import { RolesSubmenu } from './ContextMenu';
import { useHoverSubmenu } from "@/lib/hoverMenu";
import { placeAt, useFloating } from "@/lib/floating";

/** Quem pode silenciar ("Silenciar membros") ou mover/desconectar ("Mover membros") os outros na voz. */
export function useCanModerateVoice(serverId: string | null | undefined) {
  return useLine((s) => {
    if (!serverId) return false;
    const p = permsOf(s, serverId, s.me?.id);
    return hasPerm(p, Perm.MuteMembers) || hasPerm(p, Perm.MoveMembers);
  });
}

/** Insere "@usuario " no campo de mensagem do canal aberto (ou do primeiro canal de texto do servidor). */
function mention(username: string, serverId: string | null) {
  const s = useLine.getState();
  const view = s.view;
  const current =
    view.kind === "server" && view.channelId
      ? s.channels[view.channelId]
      : null;
  if (serverId && (!current || current.type !== "text")) {
    const text = Object.values(s.channels)
      .filter((c) => c.serverId === serverId && c.type === "text")
      .sort((a, b) => a.position - b.position)[0];
    if (text) {
      actions.goServer(serverId, text.id);
      mobile.showMain();
    }
  }
  setTimeout(
    () =>
      window.dispatchEvent(
        new CustomEvent("line:mention", { detail: `@${username} ` }),
      ),
    60,
  );
}

export function VoiceUserMenu({
  userId,
  channelId,
  x,
  y,
  onClose,
  screen = false,
}: {
  userId: string;
  channelId: string;
  /** Aberto no quadro de uma transmissão (a minha mostra "Parar transmissão" e só o essencial). */
  screen?: boolean;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const me = useLine((s) => s.me);
  const user = useLine((s) => s.users[userId]);
  const channel = useLine((s) => s.channels[channelId]);
  const friend = useLine((s) => s.friends[userId]);
  const allChannels = useLine((s) => s.channels);
  const state = useVoice((v) => v.states[userId]);
  const muted = useVoice((v) => v.muted);
  const deafened = useVoice((v) => v.deafened);
  const volume = useVoice((v) => v.userVolume[userId] ?? 1);
  const localMuted = useVoice((v) => !!v.localMuted[userId]);
  const hiddenVideo = useVoice((v) => !!v.hiddenVideo[userId]);
  const screenVolume = useVoice((v) => v.screenVolume[userId] ?? 1);
  const screenMuted = useVoice((v) => !!v.screenMuted[userId]);
  const watching = useVoice((v) => !!v.watching[userId]);
  const inSameCall = useVoice(
    (v) => !!v.channelId && v.channelId === v.states[userId]?.channelId,
  );
  const showNoVideo = useVoice((v) => v.showNoVideo);
  const showMyCamera = useVoice((v) => v.showMyCamera);
  const showMyScreen = useVoice((v) => v.showMyScreen);
  const showUnwatched = useVoice((v) => v.showUnwatched);
  const serverId = channel?.serverId ?? null;
  const canModerate = useCanModerateVoice(serverId);
  // Próprio apelido: "Alterar apelido"; de outra pessoa: "Gerenciar apelidos".
  const canNick = useLine((s) => {
    if (!serverId) return false;
    const p = permsOf(s, serverId, s.me?.id);
    return (
      hasPerm(p, Perm.ManageNicknames) ||
      (userId === s.me?.id && hasPerm(p, Perm.ChangeNickname))
    );
  });
  // Bot de música: volume/silenciar mexem só no player daqui; parar só para quem deu o /play.
  const musicVolume = useMusic((m) => m.volume);
  const musicMuted = useMusic((m) => m.muted);
  const music = useMusic((m) => m.states[channelId]);
  const canStopMusic = useLine(
    (s) =>
      !!music &&
      (music.djId === s.me?.id ||
        hasPerm(permsOf(s, music.serverId, s.me?.id), Perm.ManageAgent)),
  );
  const canRoles = useLine(
    (s) =>
      !!serverId &&
      !!s.members[serverId]?.[userId] &&
      hasPerm(permsOf(s, serverId, s.me?.id), Perm.ManageRoles),
  );
  const { open: rolesOpen, setOpen: setRolesOpen, onMouseEnter: rolesEnter, onMouseLeave: rolesLeave } = useHoverSubmenu();
  const { open: moveOpen, setOpen: setMoveOpen, onMouseEnter: moveEnter, onMouseLeave: moveLeave } = useHoverSubmenu();
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) =>
      ref.current && !ref.current.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  if (!user || !me) return null;
  const isMe = userId === me.id;
  const isBot = !!user.bot;
  const myScreen = isMe && screen;
  const otherVoice = Object.values(allChannels)
    .filter(
      (c) =>
        c.serverId === serverId && c.type === "voice" && c.id !== channelId,
    )
    .sort((a, b) => a.position - b.position);

  const run =
    (fn: () => unknown | Promise<unknown>, keepOpen = false) =>
    async () => {
      setError("");
      try {
        await fn();
        if (!keepOpen) onClose();
      } catch (e) {
        setError((e as Error).message);
      }
    };

  const openDm = async () => {
    const dm = await api.openDm([userId]);
    actions.upsertChannel(dm);
    actions.goHome(dm.id);
    return dm;
  };

  const moveTo = (to: string) =>
    run(() =>
      isMe
        ? joinVoice(to)
        : moderateVoice({ userId, action: "move", channelId: to }),
    );

  const viewOptions = (
    <>
      <Item onClick={run(toggleShowNoVideo, true)} check={showNoVideo}>
        Participantes sem vídeo
      </Item>
      <Item onClick={run(toggleShowMyCamera, true)} check={showMyCamera}>
        Minha câmera
      </Item>
      <Item onClick={run(toggleShowMyScreen, true)} check={showMyScreen}>
        Minha transmissão
      </Item>
      <Item onClick={run(toggleShowUnwatched, true)} check={showUnwatched}>
        Transmissões não assistidas
      </Item>
    </>
  );

  // Clique direito numa transmissão: só o que é da transmissão (nada de perfil, bloquear, moderação).
  if (screen)
    return (
      <div
        ref={ref}
        style={pos}
        className="line-sheet fixed z-50 w-60 space-y-0.5 rounded-lg border border-edge bg-rail p-1.5 text-sm shadow-2xl"
        onContextMenu={(e) => e.preventDefault()}
      >
        {isMe ? (
          <Item danger onClick={run(() => toggleScreen())}>
            <span className="flex items-center gap-2">
              <Icons.MonitorX size={14} /> Parar transmissão
            </span>
          </Item>
        ) : (
          <>
            <div className="px-2.5 py-1.5">
              <p className="mb-1.5 flex justify-between font-medium text-soft">
                Volume da transmissão
                <span className="text-muted">{screenMuted ? 0 : Math.round(screenVolume * 100)}%</span>
              </p>
              <Slider max={200} value={screenMuted ? 0 : Math.round(screenVolume * 100)} onChange={(v) => setScreenVolume(userId, v / 100)} className="w-full" label="Volume da transmissão" />
            </div>
            <Item onClick={run(() => toggleScreenMute(userId), true)} check={screenMuted}>
              Silenciar transmissão
            </Item>
            {!watching && (
              <Item disabled={!inSameCall} onClick={run(() => setWatching(userId, true))}>
                Assistir transmissão
              </Item>
            )}
          </>
        )}
        {inSameCall && (
          <>
            <Sep />
            {viewOptions}
          </>
        )}
        {!isMe && watching && (
          <>
            <Sep />
            <Item danger onClick={run(() => setWatching(userId, false))}>
              Sair da transmissão
            </Item>
          </>
        )}
        {error && <p className="px-2.5 py-1 text-xs text-danger">{error}</p>}
      </div>
    );

  return (
    <div
      ref={ref}
      style={pos}
      className="line-sheet fixed z-50 w-60 space-y-0.5 rounded-lg border border-edge bg-rail p-1.5 text-sm shadow-2xl"
      onContextMenu={(e) => e.preventDefault()}
    >
      {myScreen ? (
        <Item danger onClick={run(() => toggleScreen())}>
          <span className="flex items-center gap-2">
            <Icons.MonitorX size={14} /> Parar transmissão
          </span>
        </Item>
      ) : (
      <>
      <Item
        onClick={run(() =>
          actions.openModal({
            kind: "user",
            userId,
            at: { x: pos.left, y: pos.top },
          }),
        )}
      >
        Perfil
      </Item>
      <Item onClick={run(() => mention(user.username, serverId))}>
        Mencionar
      </Item>
      {serverId && canNick && (
        <Item
          onClick={run(() =>
            actions.openModal({ kind: "nickname", serverId, userId }),
          )}
        >
          Alterar apelido
        </Item>
      )}
      {serverId && canRoles && (
        <div
          className="relative"
          onMouseEnter={rolesEnter}
          onMouseLeave={rolesLeave}
        >
          <Item onClick={() => setRolesOpen((v) => !v)} arrow>
            Cargos
          </Item>
          {rolesOpen && (
            <div className="line-sub absolute top-0 left-full z-10 pl-1">
              <div className="max-h-72 w-60 space-y-0.5 overflow-y-auto rounded-lg border border-edge bg-rail p-1.5 shadow-2xl">
                <RolesSubmenu serverId={serverId} userId={userId} />
              </div>
            </div>
          )}
        </div>
      )}
      {!isMe && !isBot && (
        <>
          <Item onClick={run(openDm)}>Mensagem</Item>
          <Item
            onClick={run(async () => {
              const dm = await openDm();
              await joinVoice(dm.id);
            })}
          >
            Iniciar chamada
          </Item>
        </>
      )}
      </>
      )}
      <Sep />

      {isBot ? (
        <>
          <div className="px-2.5 py-1.5">
            <p className="mb-1.5 flex justify-between font-medium text-soft">
              Volume do agente
              <span className="text-muted">{musicMuted ? 0 : musicVolume}%</span>
            </p>
            <Slider value={musicMuted ? 0 : musicVolume} onChange={setMusicVolume} className="w-full" label="Volume do agente" />
          </div>
          <Sep />
          <Item onClick={run(toggleMusicMute, true)} check={musicMuted}>
            Silenciar
          </Item>
          {music && canStopMusic && (
            <Item danger onClick={run(() => stopMusic(channelId))}>
              Parar música
            </Item>
          )}
        </>
      ) : isMe ? (
        <>
          <Item onClick={run(toggleMute, true)} check={muted}>
            Silenciar
          </Item>
          <Item onClick={run(toggleDeafen, true)} check={deafened}>
            Desativar áudio
          </Item>
        </>
      ) : (
        <>
          <div className="px-2.5 py-1.5">
            <p className="mb-1.5 flex justify-between font-medium text-soft">
              Volume do usuário
              <span className="text-muted">{Math.round(volume * 100)}%</span>
            </p>
            <Slider max={200} value={Math.round(volume * 100)} onChange={(v) => setUserVolume(userId, v / 100)} className="w-full" label="Volume do usuário" />
          </div>
          <Sep />
          <Item
            onClick={run(() => toggleLocalMute(userId), true)}
            check={localMuted}
          >
            Silenciar
          </Item>
          {state?.cameraStreamId && (
            <Item
              onClick={run(() => toggleHiddenVideo(userId), true)}
              check={hiddenVideo}
            >
              Desativar vídeo
            </Item>
          )}
          {state?.screenStreamId && (
            <>
              <Sep />
              <div className="px-2.5 py-1.5">
                <p className="mb-1.5 font-medium text-soft">
                  Volume da transmissão
                </p>
                <Slider max={200} value={screenMuted ? 0 : Math.round(screenVolume * 100)} onChange={(v) => setScreenVolume(userId, v / 100)} className="w-full" label="Volume da transmissão" />
              </div>
              <Item
                onClick={run(() => toggleScreenMute(userId), true)}
                check={screenMuted}
              >
                Silenciar transmissão
              </Item>
              <Item
                disabled={!watching && !inSameCall}
                onClick={run(() => setWatching(userId, !watching))}
              >
                {watching ? "Sair da transmissão" : "Assistir transmissão"}
              </Item>
            </>
          )}
          {friend?.state !== "friends" && friend?.state !== "blocked" && (
            <Item
              disabled={friend?.state === "outgoing"}
              onClick={run(async () => {
                if (friend?.state === "incoming")
                  await api.acceptFriend(userId);
                else await api.addFriend(user.username);
              })}
            >
              {friend?.state === "incoming"
                ? "Aceitar amizade"
                : friend?.state === "outgoing"
                  ? "Pedido enviado"
                  : "Adicionar amigo"}
            </Item>
          )}
          {friend?.state !== "blocked" && (
            <Item
              danger
              onClick={run(async () => {
                if (await confirmDialog({ title: `Bloquear ${user.displayName}`, message: 'A pessoa não vai poder te mandar pedidos nem mensagens diretas.', confirmLabel: 'Bloquear', danger: true }))
                  await api.blockUser(userId);
              })}
            >
              Bloquear
            </Item>
          )}
        </>
      )}

      {/* Dentro da chamada, o quadro da pessoa também mostra o que aparece na tela da chamada. */}
      {inSameCall && (
        <>
          <Sep />
          {viewOptions}
        </>
      )}

      {/* Canal palco: quem modera sobe e desce as pessoas; quem está no palco pode descer sozinho. */}
      {!isBot && inSameCall && channel?.stage && state && (state.onStage ? isMe || canModerate : canModerate) && (
        <>
          <Sep />
          {state.onStage ? (
            <Item onClick={run(() => removeFromStage(isMe ? undefined : userId))}>
              {isMe ? "Descer do palco" : "Mover para a plateia"}
            </Item>
          ) : (
            <Item onClick={run(() => inviteToStage(isMe ? undefined : userId))}>
              {isMe ? "Subir ao palco" : state.handRaisedAt ? "Aceitar pedido para falar" : "Convidar para o palco"}
            </Item>
          )}
        </>
      )}

      {!isBot && (isMe || canModerate) && otherVoice.length > 0 && (
        <div
          className="relative"
          onMouseEnter={moveEnter}
          onMouseLeave={moveLeave}
        >
          <Item onClick={() => setMoveOpen((v) => !v)} arrow>
            Mover para
          </Item>
          {moveOpen && (
            <div className="line-sub absolute top-0 left-full z-10 pl-1">
            <div className="max-h-72 w-52 space-y-0.5 overflow-y-auto rounded-lg border border-edge bg-rail p-1.5 shadow-2xl">
              {otherVoice.map((c) => (
                <Item key={c.id} onClick={moveTo(c.id)}>
                  <span className="flex items-center gap-1.5 truncate">
                    <Icons.Speaker size={14} className="shrink-0 opacity-70" />
                    {c.name}
                  </span>
                </Item>
              ))}
            </div>
            </div>
          )}
        </div>
      )}

      {canModerate && state && (
        <>
          <Sep />
          <Item
            danger
            onClick={run(
              () =>
                moderateVoice({
                  userId,
                  action: "mute",
                  value: !state.serverMuted,
                }),
              true,
            )}
            check={!!state.serverMuted}
          >
            Silenciar voz no servidor
          </Item>
          <Item
            danger
            onClick={run(
              () =>
                moderateVoice({
                  userId,
                  action: "deafen",
                  value: !state.serverDeafened,
                }),
              true,
            )}
            check={!!state.serverDeafened}
          >
            Desativar áudio no servidor
          </Item>
          {!isMe && (
            <Item
              danger
              onClick={run(() =>
                moderateVoice({ userId, action: "disconnect" }),
              )}
            >
              Desconectar
            </Item>
          )}
        </>
      )}

      {!isBot && !myScreen && (
        <>
          <Sep />
          <Item onClick={run(() => navigator.clipboard.writeText(userId))}>
            <span className="flex items-center gap-2">
              <Icons.Copy size={14} /> Copiar ID do usuário
            </span>
          </Item>
        </>
      )}
      {error && <p className="px-2.5 py-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

/** Clique direito em qualquer lugar da chamada (fora de um quadro): as opções que valem para a chamada toda. */
export function CallViewMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const muted = useVoice((v) => v.muted);
  const deafened = useVoice((v) => v.deafened);
  const showNoVideo = useVoice((v) => v.showNoVideo);
  const showMyCamera = useVoice((v) => v.showMyCamera);
  const showMyScreen = useVoice((v) => v.showMyScreen);
  const showUnwatched = useVoice((v) => v.showUnwatched);
  const ref = useRef<HTMLDivElement>(null);
  const { style } = useFloating(ref, (w, h) => placeAt(x, y, w, h));

  useEffect(() => {
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      style={style}
      className="line-sheet fixed z-50 w-60 space-y-0.5 rounded-lg border border-edge bg-rail p-1.5 text-sm shadow-2xl"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Item onClick={toggleShowNoVideo} check={showNoVideo}>
        Participantes sem vídeo
      </Item>
      <Item onClick={toggleShowMyCamera} check={showMyCamera}>
        Minha câmera
      </Item>
      <Item onClick={toggleShowMyScreen} check={showMyScreen}>
        Minha transmissão
      </Item>
      <Item onClick={toggleShowUnwatched} check={showUnwatched}>
        Transmissões não assistidas
      </Item>
      <Sep />
      <Item onClick={() => void toggleMute()} check={muted}>
        Silenciar
      </Item>
      <Item onClick={() => void toggleDeafen()} check={deafened}>
        Desativar áudio
      </Item>
    </div>
  );
}

export function Sep() {
  return <div className="mx-1.5 my-1 border-t border-edge" />;
}

export function Item({
  children,
  onClick,
  check,
  danger,
  arrow,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  check?: boolean;
  danger?: boolean;
  arrow?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left font-medium disabled:opacity-50",
        danger
          ? "text-danger hover:bg-danger hover:text-white"
          : "text-soft hover:bg-accent hover:text-on-accent",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {check !== undefined && (
        <span
          className={cx(
            "flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border",
            check
              ? "border-accent bg-accent text-on-accent"
              : "border-current opacity-60",
          )}
        >
          {check && <Icons.Check size={12} />}
        </span>
      )}
      {arrow && <Icons.Chevron size={14} className="-rotate-90" />}
    </button>
  );
}

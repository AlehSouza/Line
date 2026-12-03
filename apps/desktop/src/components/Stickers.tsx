"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { hasPerm, Perm } from "@line/shared";
import { api, fileUrl } from "@/lib/api";
import { placeAround, useFloating } from "@/lib/floating";
import { decodeFile, trimToWav } from "@/lib/sounds";
import { actions, permsOf, useLine } from "@/lib/store";
import {
  ensureSticker,
  isAnimatedImage,
  isVideoSticker,
  loadVideo,
  MAX_STICKER_VIDEO_SECONDS,
  videoToSticker,
  loadStickers,
  MAX_STICKER_AUDIO_SECONDS,
  MAX_STICKERS,
  rememberSticker,
  resampleAudio,
  staticSticker,
  stickerApi,
  stickerAudioProgress,
  stickerKind,
  toggleStickerAudio,
  useStickers,
  type Sticker,
} from "@/lib/stickers";
import { confirmDialog, showError, toast } from "./Dialogs";
import { EMOJI_FONT, EmojiPicker } from "./EmojiPicker";
import { SoundTrimmer } from "./SoundTrimmer";
import { Button, cx, Icons, Input, Modal } from "./ui";

function norm(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Ícone de figurinha (folha com a ponta dobrada). */
export function StickerIcon({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M15.5 3H7a4 4 0 0 0-4 4v10a4 4 0 0 0 4 4h6.5L21 13.5V7a4 4 0 0 0-4-4" />
      <path d="M13.5 21v-3.5a4 4 0 0 1 4-4H21" />
      <path d="M8.5 13.5a4 4 0 0 0 5 0" />
      <path d="M9 9h.01M15 9h.01" />
    </svg>
  );
}

/** Círculo perfeito com o ícone do servidor (ou a inicial). */
function ServerDot({ serverId, size = 28 }: { serverId: string; size?: number }) {
  const server = useLine((s) => s.servers[serverId]);
  const box = { width: size, height: size, minWidth: size, minHeight: size };
  return (
    <span
      className="flex aspect-square shrink-0 items-center justify-center overflow-hidden rounded-full p-0 text-xs leading-none font-bold text-white"
      style={{ ...box, background: server?.iconUrl ? undefined : (server?.iconColor ?? "#555") }}
    >
      {server?.iconUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fileUrl(server.iconUrl)} alt="" className="h-full w-full object-cover" />
      ) : (
        (server?.name ?? "?").slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

/** Selo redondo de áudio no canto da figurinha (círculo perfeito): fundo
 *  translúcido para a figurinha aparecer por trás e um anel que se esvazia
 *  conforme o áudio toca, como na música favorita do perfil. */
function AudioBadge({ playing, size = 24 }: { playing?: boolean; size?: number }) {
  const ring = useRef<SVGCircleElement>(null);
  const R = 45;
  const C = 2 * Math.PI * R;

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      ring.current?.style.setProperty("stroke-dashoffset", `${stickerAudioProgress() * C}`);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [playing, C]);

  return (
    <span
      className="pointer-events-none absolute right-1 bottom-1 flex aspect-square shrink-0 items-center justify-center rounded-full bg-black/35 p-0 leading-none text-white backdrop-blur-[2px]"
      style={{ width: size, height: size, minWidth: size, minHeight: size }}
    >
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={R} fill="none" strokeWidth="8" stroke="rgba(255,255,255,0.3)" />
        {playing && (
          <circle
            ref={ring}
            cx="50"
            cy="50"
            r={R}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={0}
            className="stroke-accent"
            style={{ stroke: "var(--color-accent)" }}
          />
        )}
      </svg>
      {playing ? (
        <Icons.Pause size={size * 0.5} className="relative drop-shadow" />
      ) : (
        <Icons.Speaker size={size * 0.5} className="relative drop-shadow" />
      )}
    </span>
  );
}

/** Imagem da figurinha; as feitas de vídeo tocam mudas em loop. */
function StickerMedia({ sticker, className, lazy }: { sticker: Sticker; className?: string; lazy?: boolean }) {
  const cls = cx("h-full w-full object-contain", className);
  return isVideoSticker(sticker) ? (
    <video
      src={fileUrl(sticker.url)}
      autoPlay
      loop
      muted
      playsInline
      disablePictureInPicture
      preload={lazy ? "metadata" : "auto"}
      className={cls}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={fileUrl(sticker.url)} alt={sticker.name} loading={lazy ? "lazy" : undefined} draggable={false} className={cls} />
  );
}

// ---------- botão + seletor do chat ----------

/** Botão de figurinhas do compositor; escolher uma já envia. */
export function StickerButton({
  serverId,
  onSend,
}: {
  serverId: string | null | undefined;
  onSend: (s: Sticker) => void;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <span ref={anchor} className="relative shrink-0">
      <button
        title="Figurinhas"
        onClick={() => setOpen((v) => !v)}
        className={cx("flex h-6 items-center text-soft hover:text-fg", open && "text-fg")}
      >
        <StickerIcon size={22} />
      </button>
      {open && (
        <StickerPicker
          anchor={anchor}
          serverId={serverId}
          onClose={() => setOpen(false)}
          onPick={(s) => {
            setOpen(false);
            rememberSticker(s);
            onSend(s);
          }}
        />
      )}
    </span>
  );
}

function StickerPicker({
  anchor,
  serverId,
  onClose,
  onPick,
}: {
  anchor: RefObject<HTMLElement | null>;
  serverId: string | null | undefined;
  onClose: () => void;
  onPick: (s: Sticker) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const stickers = useStickers((s) => s.stickers);
  const loaded = useStickers((s) => s.loaded);
  const recents = useStickers((s) => s.recents);
  const playing = useStickers((s) => s.playing);
  const serverOrder = useLine((s) => s.serverOrder);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void loadStickers(true);
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (box.current && !box.current.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, anchor]);

  // Seções: Recentes, depois o servidor atual e os outros na ordem da barra.
  const sections = useMemo(() => {
    const q = norm(query.trim());
    const match = (s: Sticker) => !q || norm(s.name).includes(q) || s.emoji.includes(query.trim());
    const byServer = new Map<string, Sticker[]>();
    for (const s of stickers) if (match(s)) byServer.set(s.serverId, [...(byServer.get(s.serverId) ?? []), s]);
    const order = [
      ...(serverId ? [serverId] : []),
      ...serverOrder.filter((id) => id !== serverId),
      ...[...byServer.keys()].filter((id) => id !== serverId && !serverOrder.includes(id)),
    ];
    const out: { id: string; title: string; serverId?: string; items: Sticker[] }[] = [];
    if (!q) {
      const byId = new Map(stickers.map((s) => [s.id, s]));
      const rec = recents.map((id) => byId.get(id)).filter((s): s is Sticker => !!s).slice(0, 8);
      if (rec.length) out.push({ id: "recentes", title: "Recentes", items: rec });
    }
    for (const id of order) {
      const items = byServer.get(id);
      if (items?.length) out.push({ id, title: items[0]!.serverName, serverId: id, items });
    }
    return out;
  }, [stickers, recents, query, serverId, serverOrder]);

  const { style: pos } = useFloating(box, (w, h, lock) => {
    const r = anchor.current?.getBoundingClientRect();
    return r ? placeAround(r, w, h, { gap: 12, align: "end", prefer: "above", lock }) : null;
  });

  const jump = (id: string) =>
    list.current?.querySelector(`[data-section="${id}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });

  return createPortal(
    <div
      ref={box}
      style={pos}
      className="fixed z-[250] flex h-[440px] w-[420px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-edge bg-side shadow-2xl"
    >
      <div className="border-b border-edge p-3">
        <label className="flex items-center gap-2 rounded-lg bg-rail px-3 py-2 text-sm text-muted focus-within:ring-1 focus-within:ring-accent">
          <Icons.Search size={16} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar figurinhas"
            className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-muted"
          />
        </label>
      </div>
      <div className="flex min-h-0 flex-1">
        {sections.length > 1 && (
          <div className="flex w-12 shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-edge py-2">
            {sections.map((s) => (
              <button key={s.id} title={s.title} onClick={() => jump(s.id)} className="opacity-80 hover:opacity-100">
                {s.serverId ? (
                  <ServerDot serverId={s.serverId} />
                ) : (
                  <span className="flex aspect-square h-7 w-7 min-w-7 items-center justify-center rounded-full p-0 text-muted hover:text-fg">
                    <Icons.Clock size={18} />
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-2">
          {!loaded && !stickers.length ? (
            <p className="py-10 text-center text-sm text-muted">Carregando…</p>
          ) : sections.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-muted">
              {query.trim() ? (
                "Nenhuma figurinha encontrada."
              ) : (
                <>
                  <StickerIcon size={36} className="mx-auto mb-3 opacity-60" />
                  Nenhum dos seus servidores tem figurinhas ainda. Quem gerencia o servidor pode enviar em
                  Configurações do servidor, Figurinhas.
                </>
              )}
            </div>
          ) : (
            sections.map((sec) => (
              <div key={sec.id} data-section={sec.id} className="mb-3">
                <p className="sticky top-0 z-[1] mb-1 bg-side px-1 py-1 text-xs font-bold tracking-wide text-muted uppercase">
                  {sec.title}
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {sec.items.map((s) => (
                    <button
                      key={s.id}
                      title={s.name}
                      onClick={() => onPick(s)}
                      onContextMenu={(e) => {
                        if (!s.audioUrl) return;
                        e.preventDefault();
                        toggleStickerAudio(`picker:${s.id}`, s.audioUrl);
                      }}
                      className="relative aspect-square rounded-lg p-1 transition hover:bg-hover"
                    >
                      <StickerMedia sticker={s} lazy />
                      {s.audioUrl && <AudioBadge size={20} playing={playing === `picker:${s.id}`} />}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      <p className="border-t border-edge px-3 py-1.5 text-[11px] text-muted">
        Clique para enviar. Nas que têm áudio, o botão direito deixa ouvir antes.
      </p>
    </div>,
    document.body,
  );
}

// ---------- figurinha na mensagem ----------

/** Figurinha enviada no chat: grande, sem balão; com áudio, o clique toca. */
export function StickerMessage({ stickerId, messageId }: { stickerId: string; messageId: string }) {
  const sticker = useStickers((s) => s.byId[stickerId]);
  const playing = useStickers((s) => s.playing === messageId);

  useEffect(() => {
    ensureSticker(stickerId);
  }, [stickerId]);

  if (sticker === null)
    return (
      <div className="mt-1 flex aspect-square w-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-edge text-center text-xs text-muted">
        <StickerIcon size={28} className="opacity-60" />
        Figurinha indisponível
      </div>
    );
  if (!sticker) return <div className="mt-1 aspect-square w-40" />;

  const img = <StickerMedia sticker={sticker} />;
  const title = `${sticker.name} · figurinha de ${sticker.serverName}`;
  /** Clique duplo abre a figurinha em destaque, só para ver (sem reações nem respostas). */
  const view = (e: React.MouseEvent) => {
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    if (isVideoSticker(sticker))
      actions.openModal({
        kind: "gallery",
        items: [{ url: fileUrl(sticker.url), filename: sticker.name, contentType: "video/webm" }],
        index: 0,
      });
    else actions.openModal({ kind: "image", url: fileUrl(sticker.url), filename: sticker.name });
  };
  return sticker.audioUrl ? (
    <button
      type="button"
      onDoubleClick={view}
      title={`${title} · clique para ${playing ? "parar" : "ouvir"}`}
      onClick={() => toggleStickerAudio(messageId, sticker.audioUrl!)}
      className="relative mt-1 block aspect-square w-40 transition-transform active:scale-95"
    >
      {img}
      <AudioBadge playing={playing} size={28} />
    </button>
  ) : (
    <div title={title} onDoubleClick={view} className="mt-1 aspect-square w-40 cursor-zoom-in">
      {img}
    </div>
  );
}

// ---------- configurações do servidor ----------

export function StickerSettings({ serverId }: { serverId: string }) {
  const all = useStickers((s) => s.stickers);
  const loaded = useStickers((s) => s.loaded);
  const playing = useStickers((s) => s.playing);
  const meId = useLine((s) => s.me?.id);
  const canManage = useLine((s) => hasPerm(permsOf(s, serverId, s.me?.id), Perm.ManageServer));
  const [modal, setModal] = useState<Sticker | "new" | null>(null);
  const stickers = useMemo(() => all.filter((s) => s.serverId === serverId), [all, serverId]);

  useEffect(() => {
    void loadStickers(true);
  }, []);

  const remove = async (s: Sticker) => {
    if (
      !(await confirmDialog({
        title: "Excluir figurinha",
        message: `"${s.name}" sai das figurinhas do servidor. Quem já recebeu vai ver "Figurinha indisponível".`,
        confirmLabel: "Excluir",
        danger: true,
      }))
    )
      return;
    try {
      await stickerApi.remove(serverId, s.id);
      useStickers.setState((st) => ({
        stickers: st.stickers.filter((x) => x.id !== s.id),
        byId: { ...st.byId, [s.id]: null },
      }));
      toast("Figurinha excluída");
    } catch (e) {
      showError(e);
    }
  };

  return (
    <div className="max-w-3xl">
      <h2 className="mb-2 text-xl font-bold">Figurinhas</h2>
      <p className="mb-4 text-sm text-soft">
        Envie figurinhas para todo mundo do servidor usar no chat: paradas ou animadas (GIF, WebP ou PNG animado) e,
        se quiser, com um áudio de até {MAX_STICKER_AUDIO_SECONDS} segundos que toca quando alguém clica nela. Quem
        participa do servidor também pode mandar as figurinhas dele em conversas privadas.
      </p>
      <Button onClick={() => setModal("new")} disabled={!canManage || stickers.length >= MAX_STICKERS}>
        <Icons.Upload size={16} /> Enviar figurinha
      </Button>
      <div className="my-6 border-t border-edge" />
      <p className="mb-4 text-sm font-semibold">
        {stickers.length} de {MAX_STICKERS} espaços usados
      </p>
      {!loaded ? (
        <p className="text-sm text-muted">Carregando…</p>
      ) : stickers.length === 0 ? (
        <p className="text-sm text-muted">Nenhuma figurinha ainda. Clique em Enviar figurinha para começar.</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
          {stickers.map((s) => (
            <div key={s.id} className="group relative rounded-xl border border-edge bg-side p-3 hover:bg-hover/40">
              <button
                type="button"
                disabled={!s.audioUrl}
                title={s.audioUrl ? "Ouvir" : undefined}
                onClick={() => s.audioUrl && toggleStickerAudio(`settings:${s.id}`, s.audioUrl)}
                className="relative mx-auto block aspect-square w-28 disabled:cursor-default"
              >
                <StickerMedia sticker={s} />
                {s.audioUrl && <AudioBadge size={24} playing={playing === `settings:${s.id}`} />}
              </button>
              <p className="mt-2 flex items-center gap-1.5 truncate text-sm font-medium">
                {s.emoji && (
                  <span className="leading-none" style={{ fontFamily: EMOJI_FONT }}>
                    {s.emoji}
                  </span>
                )}
                <span className="truncate">{s.name}</span>
              </p>
              <p className="text-xs text-muted">{stickerKind(s)}</p>
              {(canManage || s.userId === meId) && (
                <span className="absolute top-2 right-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100">
                  <button
                    title="Editar"
                    onClick={() => setModal(s)}
                    className="rounded-md bg-side/90 p-1.5 text-muted hover:bg-hover hover:text-fg"
                  >
                    <Icons.Edit size={15} />
                  </button>
                  <button
                    title="Excluir"
                    onClick={() => void remove(s)}
                    className="rounded-md bg-side/90 p-1.5 text-muted hover:bg-hover hover:text-danger"
                  >
                    <Icons.Trash size={15} />
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {modal && (
        <StickerModal
          serverId={serverId}
          editing={modal === "new" ? null : modal}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

// ---------- enviar / editar uma figurinha ----------

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function StickerModal({
  serverId,
  editing,
  onClose,
}: {
  serverId: string;
  editing: Sticker | null;
  onClose: () => void;
}) {
  const imageInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(editing ? fileUrl(editing.url) : null);
  const [animated, setAnimated] = useState(editing?.animated ?? false);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [buf, setBuf] = useState<AudioBuffer | null>(null);
  const [name, setName] = useState(editing?.name ?? "");
  const [emoji, setEmoji] = useState(editing?.emoji ?? "");
  const [emojiAnchor, setEmojiAnchor] = useState<HTMLElement | null>(null);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [busy, setBusy] = useState(false);
  /** Vídeo escolhido: vira figurinha animada com o trecho [vStart, vStart + vLen]. */
  const [video, setVideo] = useState<{ file: File; duration: number; audio: AudioBuffer | null } | null>(null);
  const [vStart, setVStart] = useState(0);
  const [vLen, setVLen] = useState(3);
  /** Usa o som do mesmo trecho do vídeo como áudio da figurinha. */
  const [videoSound, setVideoSound] = useState(false);
  const previewVideo = useRef<HTMLVideoElement>(null);

  useEffect(
    () => () => {
      if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const pickVideo = async (f: File) => {
    const url = URL.createObjectURL(f);
    try {
      const v = await loadVideo(url);
      const duration = v.duration && isFinite(v.duration) ? v.duration : 0;
      v.removeAttribute("src");
      if (!duration) throw new Error("sem duração");
      const audio = await decodeFile(f).catch(() => null);
      setImage(f);
      setVideo({ file: f, duration, audio });
      setAnimated(true);
      setVStart(0);
      setVLen(Math.min(duration, 3));
      setVideoSound(!!audio && !buf);
      setPreview(url);
      if (!name) setName(f.name.replace(/\.[^.]+$/, "").slice(0, 32));
    } catch {
      URL.revokeObjectURL(url);
      toast("Esse formato de vídeo não abre aqui. Tente um MP4 ou WebM.", "error");
    }
  };

  const pickImage = async (f: File | undefined) => {
    if (!f) return;
    if (f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv|wmv|avi)$/i.test(f.name)) return pickVideo(f);
    setVideo(null);
    if (!IMAGE_TYPES.includes(f.type)) return toast("Use uma imagem PNG, JPG, WebP ou GIF.", "error");
    const anim = await isAnimatedImage(f).catch(() => false);
    if (anim && f.size > 2 * 1024 * 1024) return toast("Figurinha animada pode ter no máximo 2 MB.", "error");
    setImage(f);
    setAnimated(anim);
    setPreview(URL.createObjectURL(f));
    if (!name) setName(f.name.replace(/\.[^.]+$/, "").slice(0, 32));
  };

  const pickAudio = async (f: File | undefined) => {
    if (!f) return;
    try {
      const b = await decodeFile(f);
      setAudioFile(f);
      setBuf(b);
      setRange([0, Math.min(b.duration, MAX_STICKER_AUDIO_SECONDS)]);
    } catch {
      toast("Não deu para ler esse arquivo. Tente um MP3, OGG, WAV ou vídeo MP4.", "error");
    }
  };

  const soundFromVideo = !!video?.audio && videoSound;
  const hasAudio = editing ? !!editing.audioUrl : !!buf || soundFromVideo;
  const canSubmit = !!name.trim() && (editing ? true : !!image) && !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      let saved: Sticker;
      if (editing) {
        saved = await stickerApi.update(serverId, editing.id, { name: name.trim(), emoji });
      } else {
        const file = video
          ? await videoToSticker(preview!, vStart, vLen)
          : animated
            ? image!
            : await staticSticker(image!);
        if (file.size > 2 * 1024 * 1024) throw new Error("A figurinha ficou grande demais. Escolha um trecho mais curto.");
        const ext =
          file.type === "video/webm" ? "webm" : file.type === "video/mp4" ? "mp4" : file.type === "image/webp" ? "webp" : file.type === "image/gif" ? "gif" : file.type === "image/jpeg" ? "jpg" : "png";
        const img = await api.uploadAttachment(file, `${name.trim().slice(0, 32) || "figurinha"}.${ext}`);
        let audioId: string | null = null;
        const sound = soundFromVideo ? video!.audio! : buf;
        const [a0, a1] = soundFromVideo ? [vStart, Math.min(vStart + vLen, video!.audio!.duration)] : range;
        if (sound && a1 - a0 > 0.05) {
          const cut = await resampleAudio(sound, a0, a1);
          const wav = trimToWav(cut, 0, cut.duration);
          audioId = (await api.uploadAttachment(wav, `${name.trim().slice(0, 32) || "figurinha"}.wav`)).id;
        }
        saved = await stickerApi.create(serverId, { imageId: img.id, audioId, name: name.trim(), emoji });
      }
      useStickers.setState((s) => ({
        stickers: [saved, ...s.stickers.filter((x) => x.id !== saved.id)],
        byId: { ...s.byId, [saved.id]: saved },
      }));
      toast(editing ? "Figurinha salva" : "Figurinha enviada");
      onClose();
    } catch (e) {
      showError(e);
      setBusy(false);
    }
  };

  const label = "mb-2 block text-sm font-semibold";

  return (
    <Modal
      title={editing ? "Editar figurinha" : "Enviar uma figurinha"}
      onClose={onClose}
      width={480}
      footer={
        <div className="grid w-full grid-cols-2 gap-3">
          <Button variant="subtle" onClick={onClose}>
            Deixa pra lá
          </Button>
          <Button onClick={() => void submit()} disabled={!canSubmit}>
            {busy ? (video ? "Preparando o vídeo…" : "Salvando…") : editing ? "Salvar" : "Enviar"}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={!!editing}
            onClick={() => imageInput.current?.click()}
            title={editing ? undefined : "Escolher imagem"}
            className={cx(
              "relative flex aspect-square w-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-edge bg-rail",
              !editing && "hover:border-soft",
            )}
          >
            {preview && video ? (
              <video
                ref={previewVideo}
                src={preview}
                autoPlay
                muted
                playsInline
                onLoadedData={(e) => (e.currentTarget.currentTime = vStart)}
                onTimeUpdate={(e) => {
                  const v = e.currentTarget;
                  if (v.currentTime >= vStart + vLen || v.currentTime < vStart - 0.3) v.currentTime = vStart;
                }}
                onEnded={(e) => {
                  e.currentTarget.currentTime = vStart;
                  void e.currentTarget.play();
                }}
                className="h-full w-full object-contain"
              />
            ) : preview && editing && isVideoSticker(editing) ? (
              <StickerMedia sticker={editing} />
            ) : preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="" className="h-full w-full object-contain" />
            ) : (
              <span className="flex flex-col items-center gap-1 text-xs text-muted">
                <Icons.Image size={26} />
                Escolher imagem
              </span>
            )}
          </button>
          <div className="min-w-0 text-sm text-soft">
            <p className="font-semibold text-fg">{preview ? stickerKind({ animated, hasAudio }) : "Imagem da figurinha"}</p>
            <p className="mt-1 text-xs text-muted">
              {editing
                ? "A imagem e o áudio não mudam. Para trocar, exclua e envie de novo."
                : "PNG, JPG ou WebP viram figurinha parada. GIF, WebP, PNG animado ou um trecho de vídeo viram figurinha animada."}
            </p>
            {!editing && (
              <Button variant="subtle" className="mt-2 px-3 py-1.5" onClick={() => imageInput.current?.click()}>
                {preview ? "Trocar imagem" : "Navegar"}
              </Button>
            )}
          </div>
          <input
            ref={imageInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,video/*,.mp4,.webm,.mov,.m4v,.mkv,.wmv,.avi"
            className="hidden"
            onChange={(e) => {
              void pickImage(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

        {video && !editing && (
          <div className="rounded-lg bg-main p-3">
            <span className={label}>Trecho do vídeo</span>
            <label className="mb-2 flex items-center gap-3 text-xs text-muted">
              <span className="w-14 shrink-0">Início</span>
              <input
                type="range"
                min={0}
                max={Math.max(0, video.duration - vLen)}
                step={0.1}
                value={vStart}
                onChange={(e) => {
                  const t = Number(e.target.value);
                  setVStart(t);
                  if (previewVideo.current) previewVideo.current.currentTime = t;
                }}
                className="flex-1 accent-accent"
              />
              <span className="w-12 shrink-0 text-right font-semibold text-fg tabular-nums">{vStart.toFixed(1)}s</span>
            </label>
            <label className="flex items-center gap-3 text-xs text-muted">
              <span className="w-14 shrink-0">Duração</span>
              <input
                type="range"
                min={0.5}
                max={Math.max(0.5, Math.min(MAX_STICKER_VIDEO_SECONDS, video.duration))}
                step={0.1}
                value={vLen}
                onChange={(e) => {
                  const l = Number(e.target.value);
                  setVLen(l);
                  setVStart((t) => Math.min(t, Math.max(0, video.duration - l)));
                }}
                className="flex-1 accent-accent"
              />
              <span className="w-12 shrink-0 text-right font-semibold text-sun tabular-nums">{vLen.toFixed(1)}s</span>
            </label>
            <label
              className={cx(
                "mt-3 flex items-center gap-2 text-sm",
                video.audio ? "cursor-pointer text-fg" : "cursor-not-allowed text-muted",
              )}
            >
              <input
                type="checkbox"
                disabled={!video.audio}
                checked={soundFromVideo}
                onChange={(e) => setVideoSound(e.target.checked)}
                className="accent-accent"
              />
              {video.audio ? "Com o som deste trecho (toca quando alguém clicar)" : "Esse vídeo não tem som"}
            </label>
            <p className="mt-1.5 text-[11px] text-muted">
              Até {MAX_STICKER_VIDEO_SECONDS} segundos. A figurinha fica rodando sem som; o som, se você quiser, toca no clique.
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className={label}>
              Nome <span className="text-danger">*</span>
            </span>
            <Input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="Nome da figurinha" />
          </div>
          <div>
            <span className={label}>Emoji relacionado</span>
            <button
              onClick={(e) => {
                const el = e.currentTarget;
                setEmojiAnchor((a) => (a ? null : el));
              }}
              className="flex h-[38px] w-full items-center gap-2 rounded-lg border border-edge bg-rail px-3 text-left text-sm hover:border-soft"
            >
              {emoji ? (
                <>
                  <span className="text-lg leading-none" style={{ fontFamily: EMOJI_FONT }}>
                    {emoji}
                  </span>
                  <span className="flex-1" />
                  <span
                    role="button"
                    title="Tirar emoji"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEmoji("");
                    }}
                    className="text-muted hover:text-fg"
                  >
                    <Icons.X size={14} />
                  </span>
                </>
              ) : (
                <>
                  <Icons.Smile size={16} className="text-muted" />
                  <span className="text-muted">Clique para selecionar</span>
                </>
              )}
            </button>
            {emojiAnchor && (
              <EmojiPicker
                anchor={emojiAnchor}
                onClose={() => setEmojiAnchor(null)}
                onPick={(em) => {
                  setEmoji(em);
                  setEmojiAnchor(null);
                }}
              />
            )}
          </div>
        </div>

        {!editing && !soundFromVideo && (
          <div>
            <span className={label}>Áudio (opcional)</span>
            {buf ? (
              <AudioTrim
                buf={buf}
                fileName={audioFile?.name ?? ""}
                range={range}
                setRange={setRange}
                onRemove={() => {
                  setBuf(null);
                  setAudioFile(null);
                }}
                onChange={() => audioInput.current?.click()}
              />
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-edge bg-rail py-1.5 pr-1.5 pl-3">
                <Icons.Speaker size={16} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate text-sm text-muted">
                  Toca quando alguém clicar na figurinha (até {MAX_STICKER_AUDIO_SECONDS} s)
                </span>
                <Button variant="subtle" className="px-3 py-1.5" onClick={() => audioInput.current?.click()}>
                  Navegar
                </Button>
              </div>
            )}
            <input
              ref={audioInput}
              type="file"
              accept="audio/*,video/mp4,video/webm,.mp3,.ogg,.wav,.m4a"
              className="hidden"
              onChange={(e) => {
                void pickAudio(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Corte do áudio: o mesmo editor dos efeitos sonoros, com zoom; até 10 s. */
function AudioTrim({
  buf,
  fileName,
  range,
  setRange,
  onRemove,
  onChange,
}: {
  buf: AudioBuffer;
  fileName: string;
  range: [number, number];
  setRange: (r: [number, number]) => void;
  onRemove: () => void;
  onChange: () => void;
}) {
  const [head, setHead] = useState<number | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);
  useEffect(() => () => stopRef.current?.(), [buf]);

  /** Toca o pedaço [from, to] (o trecho inteiro ou uma ponta do corte). */
  const play = (from: number, to: number) => {
    stopRef.current?.();
    if (to <= from) return;
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const startedAt = ctx.currentTime;
    src.start(0, from, to - from);
    let raf = 0;
    const tick = () => {
      setHead(from + (ctx.currentTime - startedAt));
      raf = requestAnimationFrame(tick);
    };
    tick();
    const stop = () => {
      if (stopRef.current !== stop) return;
      cancelAnimationFrame(raf);
      try {
        src.stop();
      } catch {
        /* já parou */
      }
      void ctx.close();
      setHead(null);
      stopRef.current = null;
    };
    src.onended = stop;
    stopRef.current = stop;
  };

  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-xs text-muted">
        <span className="min-w-0 flex-1 truncate">{fileName}</span>
        <button onClick={onChange} className="hover:text-fg">
          Trocar
        </button>
        <button onClick={onRemove} title="Tirar áudio" className="hover:text-danger">
          <Icons.Trash size={14} />
        </button>
      </div>
      <SoundTrimmer
        buf={buf}
        range={range}
        setRange={setRange}
        head={head}
        playing={head != null}
        onPlay={play}
        onStop={() => stopRef.current?.()}
        max={MAX_STICKER_AUDIO_SECONDS}
      />
    </div>
  );
}

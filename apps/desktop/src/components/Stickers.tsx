"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { hasPerm, Perm } from "@line/shared";
import { api, fileUrl } from "@/lib/api";
import { placeAround, useFloating } from "@/lib/floating";
import { decodeFile, trimToWav, waveform } from "@/lib/sounds";
import { permsOf, useLine } from "@/lib/store";
import {
  ensureSticker,
  isAnimatedImage,
  loadStickers,
  MAX_STICKER_AUDIO_SECONDS,
  MAX_STICKERS,
  rememberSticker,
  resampleAudio,
  staticSticker,
  stickerApi,
  stickerKind,
  toggleStickerAudio,
  useStickers,
  type Sticker,
} from "@/lib/stickers";
import { confirmDialog, showError, toast } from "./Dialogs";
import { EMOJI_FONT, EmojiPicker } from "./EmojiPicker";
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

/** Selo redondo de áudio no canto da figurinha (círculo perfeito). */
function AudioBadge({ playing, size = 24 }: { playing?: boolean; size?: number }) {
  return (
    <span
      className={cx(
        "pointer-events-none absolute right-1 bottom-1 flex aspect-square shrink-0 items-center justify-center rounded-full p-0 leading-none text-white shadow",
        playing ? "bg-accent" : "bg-black/65",
      )}
      style={{ width: size, height: size, minWidth: size, minHeight: size }}
    >
      {playing ? <Icons.Pause size={size * 0.55} /> : <Icons.Speaker size={size * 0.55} />}
    </span>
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
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={fileUrl(s.url)} alt={s.name} loading="lazy" className="h-full w-full object-contain" />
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

  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={fileUrl(sticker.url)}
      alt={`Figurinha: ${sticker.name}`}
      draggable={false}
      className="h-full w-full object-contain"
    />
  );
  const title = `${sticker.name} · figurinha de ${sticker.serverName}`;
  return sticker.audioUrl ? (
    <button
      type="button"
      title={`${title} · clique para ${playing ? "parar" : "ouvir"}`}
      onClick={() => toggleStickerAudio(messageId, sticker.audioUrl!)}
      className={cx(
        "relative mt-1 block aspect-square w-40 transition-transform active:scale-95",
        playing && "animate-pulse",
      )}
    >
      {img}
      <AudioBadge playing={playing} size={28} />
    </button>
  ) : (
    <div title={title} className="mt-1 aspect-square w-40">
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
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(s.url)} alt={s.name} className="h-full w-full object-contain" />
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

const BARS = 80;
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

  useEffect(
    () => () => {
      if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const pickImage = async (f: File | undefined) => {
    if (!f) return;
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

  const hasAudio = editing ? !!editing.audioUrl : !!buf;
  const canSubmit = !!name.trim() && (editing ? true : !!image) && !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      let saved: Sticker;
      if (editing) {
        saved = await stickerApi.update(serverId, editing.id, { name: name.trim(), emoji });
      } else {
        const file = animated ? image! : await staticSticker(image!);
        const ext = file.type === "image/webp" ? "webp" : file.type === "image/gif" ? "gif" : file.type === "image/jpeg" ? "jpg" : "png";
        const img = await api.uploadAttachment(file, `${name.trim().slice(0, 32) || "figurinha"}.${ext}`);
        let audioId: string | null = null;
        if (buf) {
          const cut = await resampleAudio(buf, range[0], range[1]);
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
            {busy ? "Salvando…" : editing ? "Salvar" : "Enviar"}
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
            {preview ? (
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
                : "PNG, JPG ou WebP viram figurinha parada. GIF, WebP ou PNG animados viram figurinha animada (até 2 MB)."}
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
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              void pickImage(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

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

        {!editing && (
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

/** Corte do áudio: arraste as alças ou o trecho inteiro; até 10 s. */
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
  setRange: (fn: (r: [number, number]) => [number, number]) => void;
  onRemove: () => void;
  onChange: () => void;
}) {
  const wave = useRef<HTMLDivElement>(null);
  const peaks = useMemo(() => waveform(buf, BARS), [buf]);
  const [head, setHead] = useState<number | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const duration = buf.duration;
  const len = range[1] - range[0];
  const max = MAX_STICKER_AUDIO_SECONDS;

  useEffect(() => () => stopRef.current?.(), []);
  useEffect(() => () => stopRef.current?.(), [buf]);

  const toggle = () => {
    if (stopRef.current) return stopRef.current();
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const startedAt = ctx.currentTime;
    src.start(0, range[0], len);
    let raf = 0;
    const tick = () => {
      setHead(range[0] + (ctx.currentTime - startedAt));
      raf = requestAnimationFrame(tick);
    };
    tick();
    const stop = () => {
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

  /** 0 = início, 1 = fim, 2 = arrastar o trecho inteiro. */
  const drag = (which: 0 | 1 | 2) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    stopRef.current?.();
    const el = wave.current;
    if (!el) return;
    const r0 = el.getBoundingClientRect();
    const at = (x: number) => Math.max(0, Math.min(1, (x - r0.left) / r0.width)) * duration;
    const grab = at(e.clientX);
    const start = range;
    const move = (ev: PointerEvent) => {
      const t = at(ev.clientX);
      setRange(([a, b]) => {
        if (which === 2) {
          const w = start[1] - start[0];
          const na = Math.max(0, Math.min(duration - w, start[0] + (t - grab)));
          return [na, na + w];
        }
        if (which === 0) return [Math.min(Math.max(t, b - max, 0), b - 0.1), b];
        return [a, Math.max(Math.min(t, a + max, duration), a + 0.1)];
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const pct = (t: number) => (duration ? (t / duration) * 100 : 0);
  const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

  return (
    <div className="rounded-lg bg-main p-3">
      <div className="mb-2 flex items-center gap-2 text-xs text-muted">
        <span className="min-w-0 flex-1 truncate">{fileName}</span>
        <button onClick={onChange} className="hover:text-fg">
          Trocar
        </button>
        <button onClick={onRemove} title="Tirar áudio" className="hover:text-danger">
          <Icons.Trash size={14} />
        </button>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex w-12 shrink-0 flex-col items-center gap-1">
          <button
            onClick={toggle}
            title={head != null ? "Parar" : "Ouvir o trecho"}
            className="flex aspect-square h-8 w-8 min-w-8 items-center justify-center rounded-full p-0 text-fg hover:bg-hover"
          >
            {head != null ? <Icons.Pause size={16} /> : <Icons.Play size={16} />}
          </button>
          <span className="text-[11px] font-semibold text-sun">{len.toFixed(1)}s</span>
        </div>
        <div ref={wave} className="relative h-16 flex-1 touch-none select-none">
          <div className="absolute inset-0 flex items-center gap-px">
            {peaks.map((p, i) => {
              const t = ((i + 0.5) / BARS) * duration;
              const inside = t >= range[0] && t <= range[1];
              return (
                <span
                  key={i}
                  className={cx("flex-1 rounded-sm", inside ? "bg-fg" : "bg-edge")}
                  style={{ height: `${Math.max(6, p * 100)}%` }}
                />
              );
            })}
          </div>
          <span
            onPointerDown={drag(2)}
            title="Arraste para mover o trecho"
            className="absolute inset-y-0 cursor-grab bg-accent/15 active:cursor-grabbing"
            style={{ left: `${pct(range[0])}%`, width: `${pct(len)}%` }}
          />
          {head != null && (
            <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-accent" style={{ left: `${pct(head)}%` }} />
          )}
          {([0, 1] as const).map((w) => (
            <span
              key={w}
              onPointerDown={drag(w)}
              title={w === 0 ? "Início do corte" : "Fim do corte"}
              className="absolute inset-y-0 -ml-2 flex w-4 cursor-ew-resize items-center justify-center"
              style={{ left: `${pct(range[w])}%` }}
            >
              <span className="h-full w-0.5 bg-fg" />
              <span className="absolute h-5 w-2 rounded-sm bg-fg" />
            </span>
          ))}
        </div>
      </div>
      <p className="mt-1.5 flex justify-between text-[11px] text-muted">
        <span>
          {fmt(range[0])} até {fmt(range[1])}
        </span>
        {duration > max && <span>Arraste para escolher até {max} segundos</span>}
      </p>
    </div>
  );
}

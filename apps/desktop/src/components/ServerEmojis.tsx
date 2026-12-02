'use client';

import type { CustomEmoji } from '@line/shared';
import { hasPerm, Perm } from '@line/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import {
  cleanEmojiName,
  emojiImageUrl,
  loadCustomEmojis,
  MAX_EMOJI_SOUND_SECONDS,
  MAX_EMOJIS,
  playEmojiSound,
  useCustomEmojis,
} from '@/lib/customEmojis';
import { decodeFile, trimToWav, waveform } from '@/lib/sounds';
import { permsOf, useLine } from '@/lib/store';
import { confirmDialog, showError, toast } from './Dialogs';
import { Avatar, Button, cx, Icons, Input, Modal } from './ui';

/** Tamanho em que imagens estáticas são guardadas (o emoji nunca aparece maior que 48 px). */
const EMOJI_PX = 128;
const MAX_GIF_BYTES = 1024 * 1024;

/** Configurações do servidor → Emojis: enviar, renomear, pôr som e excluir. */
export function EmojiSettings({ serverId }: { serverId: string }) {
  const all = useCustomEmojis((s) => s.list);
  const loaded = useCustomEmojis((s) => s.loaded);
  const canManage = useLine((s) => hasPerm(permsOf(s, serverId, s.me?.id), Perm.ManageEmojis));
  const [uploading, setUploading] = useState(false);
  const [soundFor, setSoundFor] = useState<CustomEmoji | null>(null);
  const [query, setQuery] = useState('');
  const emojis = useMemo(() => all.filter((e) => e.serverId === serverId), [all, serverId]);
  const shown = useMemo(() => {
    const q = cleanEmojiName(query);
    return q ? emojis.filter((e) => e.name.includes(q)) : emojis;
  }, [emojis, query]);

  useEffect(() => {
    void loadCustomEmojis(true);
  }, []);

  const replace = (e: CustomEmoji) => useCustomEmojis.setState((s) => ({ list: s.list.map((x) => (x.id === e.id ? e : x)) }));

  const rename = async (e: CustomEmoji, raw: string) => {
    const name = cleanEmojiName(raw);
    if (!name || name === e.name) return;
    try {
      replace(await api.updateEmoji(serverId, e.id, { name }));
      toast(`Agora é :${name}:`);
    } catch (err) {
      showError(err);
    }
  };

  const removeSound = async (e: CustomEmoji) => {
    try {
      replace(await api.updateEmoji(serverId, e.id, { soundId: null }));
      toast('Som tirado do emoji');
    } catch (err) {
      showError(err);
    }
  };

  const remove = async (e: CustomEmoji) => {
    if (
      !(await confirmDialog({
        title: 'Excluir emoji',
        message: `:${e.name}: some do seletor de todo mundo. Nas mensagens antigas ele vira só o nome.`,
        confirmLabel: 'Excluir',
        danger: true,
      }))
    )
      return;
    try {
      await api.deleteEmoji(serverId, e.id);
      useCustomEmojis.setState((s) => ({ list: s.list.filter((x) => x.id !== e.id) }));
      toast('Emoji excluído');
    } catch (err) {
      showError(err);
    }
  };

  return (
    <div className="max-w-3xl">
      <h2 className="mb-2 text-xl font-bold">Emojis</h2>
      <p className="mb-4 text-sm text-soft">
        Envie imagens (PNG, JPG, WEBP ou GIF animado) para todo mundo do servidor usar como <span className="font-semibold text-fg">:nome:</span> nas mensagens e
        reações. Se quiser, coloque um som curto (até {MAX_EMOJI_SOUND_SECONDS} segundos): ele toca para quem clicar no emoji.
      </p>
      <Button onClick={() => setUploading(true)} disabled={!canManage || emojis.length >= MAX_EMOJIS}>
        <Icons.Upload size={16} /> Enviar emoji
      </Button>
      <div className="my-6 border-t border-edge" />
      <div className="mb-4 flex items-center gap-3">
        <p className="flex-1 text-sm font-semibold">
          {emojis.length} de {MAX_EMOJIS} espaços usados
        </p>
        {emojis.length > 8 && (
          <label className="flex w-56 items-center gap-2 rounded-lg bg-rail px-3 py-1.5 text-sm text-muted">
            <Icons.Search size={14} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Procurar emoji" className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-muted" />
          </label>
        )}
      </div>
      {!loaded ? (
        <p className="text-sm text-muted">Carregando…</p>
      ) : emojis.length === 0 ? (
        <p className="text-sm text-muted">Nenhum emoji ainda. Clique em Enviar emoji para começar.</p>
      ) : (
        <div>
          <div className="grid grid-cols-[56px_1fr_1fr_112px] gap-3 px-2 pb-2 text-xs font-bold text-muted uppercase">
            <span>Imagem</span>
            <span>Nome</span>
            <span>Enviado por</span>
            <span />
          </div>
          {shown.map((e) => (
            <div key={e.id} className="group grid grid-cols-[56px_1fr_1fr_112px] items-center gap-3 border-t border-edge px-2 py-2.5 hover:bg-hover/40">
              <span className="relative flex h-10 w-10 items-center justify-center">
                <img src={emojiImageUrl(e)} alt={`:${e.name}:`} className="h-9 w-9 object-contain" />
              </span>
              <NameCell emoji={e} disabled={!canManage} onSave={(n) => void rename(e, n)} />
              <span className="flex min-w-0 items-center gap-2 text-sm text-soft">
                {e.user ? (
                  <>
                    <Avatar name={e.user.displayName} color={e.user.avatarColor} src={e.user.avatarUrl} size={22} />
                    <span className="truncate">{e.user.displayName}</span>
                  </>
                ) : (
                  <span className="text-muted">Conta excluída</span>
                )}
              </span>
              <span className="flex justify-end gap-1">
                {e.soundUrl && (
                  <button title="Ouvir o som" onClick={() => playEmojiSound(e)} className="rounded-md p-1.5 text-accent hover:bg-hover">
                    <Icons.Play size={16} />
                  </button>
                )}
                {canManage && (
                  <>
                    <button
                      title={e.soundUrl ? 'Trocar o som' : 'Colocar um som'}
                      onClick={() => setSoundFor(e)}
                      className="rounded-md p-1.5 text-muted opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-fg max-md:opacity-100"
                    >
                      <Icons.Speaker size={16} />
                    </button>
                    {e.soundUrl && (
                      <button
                        title="Tirar o som"
                        onClick={() => void removeSound(e)}
                        className="rounded-md p-1.5 text-muted opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-fg max-md:opacity-100"
                      >
                        <Icons.SpeakerOff size={16} />
                      </button>
                    )}
                    <button
                      title="Excluir"
                      onClick={() => void remove(e)}
                      className="rounded-md p-1.5 text-muted opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-danger max-md:opacity-100"
                    >
                      <Icons.Trash size={16} />
                    </button>
                  </>
                )}
              </span>
            </div>
          ))}
          {!shown.length && <p className="border-t border-edge px-2 py-4 text-sm text-muted">Nenhum emoji com esse nome.</p>}
        </div>
      )}
      {uploading && <UploadEmojiModal serverId={serverId} taken={emojis.map((e) => e.name)} onClose={() => setUploading(false)} />}
      {soundFor && <EmojiSoundModal serverId={serverId} emoji={soundFor} onClose={() => setSoundFor(null)} onSaved={replace} />}
    </div>
  );
}

/** Nome com clique para editar (Enter salva, Esc desiste). */
function NameCell({ emoji, disabled, onSave }: { emoji: CustomEmoji; disabled: boolean; onSave: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(emoji.name);
  if (!editing)
    return (
      <button
        disabled={disabled}
        title={disabled ? undefined : 'Clique para renomear'}
        onClick={() => {
          setValue(emoji.name);
          setEditing(true);
        }}
        className={cx('truncate rounded-md px-1.5 py-1 text-left text-sm font-medium', !disabled && 'hover:bg-hover')}
      >
        :{emoji.name}:
      </button>
    );
  const done = (save: boolean) => {
    setEditing(false);
    if (save) onSave(value);
  };
  return (
    <Input
      autoFocus
      value={value}
      maxLength={32}
      onChange={(e) => setValue(cleanEmojiName(e.target.value))}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') done(true);
        if (e.key === 'Escape') {
          e.stopPropagation();
          done(false);
        }
      }}
      className="py-1"
    />
  );
}

// ---------- preparar a imagem ----------

/** Imagem estática reduzida para 128 px (mantendo a proporção, fundo transparente). */
async function shrinkImage(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const scale = Math.min(1, EMOJI_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('imagem'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- escolher o trecho do som ----------

const BARS = 80;

type SoundPick = { buf: AudioBuffer; start: number; end: number; file: File };

/**
 * Escolha do som do emoji: lê o arquivo e, se ele passar de 3 s, mostra a forma de onda com uma
 * janela de 3 s que a pessoa arrasta (ou clica) até o trecho que quer.
 */
function SoundChooser({ value, onChange }: { value: SoundPick | null; onChange: (v: SoundPick | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const wave = useRef<HTMLDivElement>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [head, setHead] = useState<number | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);

  const duration = value?.buf.duration ?? 0;
  const len = value ? value.end - value.start : 0;

  const pick = async (f: File | undefined) => {
    if (!f) return;
    stopRef.current?.();
    try {
      const buf = await decodeFile(f);
      setPeaks(waveform(buf, BARS));
      onChange({ buf, file: f, start: 0, end: Math.min(buf.duration, MAX_EMOJI_SOUND_SECONDS) });
    } catch {
      toast('Não deu para ler esse arquivo. Tente um MP3, OGG, WAV ou vídeo MP4.', 'error');
    }
  };

  const toggle = () => {
    if (stopRef.current) return stopRef.current();
    if (!value) return;
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = value.buf;
    src.connect(ctx.destination);
    const at = ctx.currentTime;
    src.start(0, value.start, len);
    let raf = 0;
    const tick = () => {
      setHead(value.start + (ctx.currentTime - at));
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

  /** Arrasta a janela: o meio dela segue o ponteiro. */
  const drag = (e: React.PointerEvent) => {
    if (!value || duration <= MAX_EMOJI_SOUND_SECONDS) return;
    e.preventDefault();
    stopRef.current?.();
    const el = wave.current;
    if (!el) return;
    const w = Math.min(MAX_EMOJI_SOUND_SECONDS, duration);
    const move = (x: number) => {
      const r = el.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (x - r.left) / r.width)) * duration;
      const start = Math.max(0, Math.min(duration - w, t - w / 2));
      onChange({ ...value, start, end: start + w });
    };
    move(e.clientX);
    const onMove = (ev: PointerEvent) => move(ev.clientX);
    const up = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', up);
  };

  const pct = (t: number) => (duration ? (t / duration) * 100 : 0);

  return (
    <div>
      <div className="flex items-center gap-2 rounded-lg border border-edge bg-rail py-1.5 pr-1.5 pl-3">
        <Icons.Speaker size={16} className="shrink-0 text-muted" />
        <span className={cx('min-w-0 flex-1 truncate text-sm', !value && 'text-muted')}>{value?.file.name ?? 'Sem som'}</span>
        {value && (
          <button
            title="Tirar o som"
            onClick={() => {
              stopRef.current?.();
              onChange(null);
            }}
            className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg"
          >
            <Icons.X size={14} />
          </button>
        )}
        <Button variant="subtle" className="px-3 py-1.5" onClick={() => input.current?.click()}>
          {value ? 'Trocar' : 'Escolher'}
        </Button>
      </div>
      <input
        ref={input}
        type="file"
        accept="audio/*,video/mp4,video/webm,.mp3,.ogg,.wav,.m4a"
        className="hidden"
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {value && (
        <div className="mt-2 flex items-center gap-3 rounded-lg bg-main p-3">
          <div className="flex w-12 shrink-0 flex-col items-center gap-1">
            <button onClick={toggle} title={head != null ? 'Parar' : 'Ouvir o trecho'} className="rounded-md p-1.5 text-fg hover:bg-hover">
              {head != null ? <Icons.Pause size={16} /> : <Icons.Play size={16} />}
            </button>
            <span className="text-[11px] font-semibold text-sun">{len.toFixed(1)}s</span>
          </div>
          <div
            ref={wave}
            onPointerDown={drag}
            className={cx('relative h-14 flex-1 touch-none select-none', duration > MAX_EMOJI_SOUND_SECONDS && 'cursor-grab active:cursor-grabbing')}
          >
            <div className="absolute inset-0 flex items-center gap-px">
              {peaks.map((p, i) => {
                const t = ((i + 0.5) / BARS) * duration;
                return (
                  <span
                    key={i}
                    className={cx('flex-1 rounded-sm', t >= value.start && t <= value.end ? 'bg-fg' : 'bg-edge')}
                    style={{ height: `${Math.max(6, p * 100)}%` }}
                  />
                );
              })}
            </div>
            {duration > MAX_EMOJI_SOUND_SECONDS && (
              <span
                className="pointer-events-none absolute inset-y-0 rounded-md border-2 border-accent bg-accent/10"
                style={{ left: `${pct(value.start)}%`, width: `${pct(value.end - value.start)}%` }}
              />
            )}
            {head != null && <span className="absolute inset-y-0 w-0.5 bg-accent" style={{ left: `${pct(head)}%` }} />}
          </div>
        </div>
      )}
      {value && duration > MAX_EMOJI_SOUND_SECONDS && (
        <p className="mt-1.5 text-xs text-muted">Arraste a faixa roxa até o trecho de {MAX_EMOJI_SOUND_SECONDS} segundos que você quer.</p>
      )}
    </div>
  );
}

async function uploadSound(s: SoundPick, name: string): Promise<string> {
  const wav = trimToWav(s.buf, s.start, s.end);
  const att = await api.uploadAttachment(wav, `${name || 'emoji'}.wav`);
  return att.id;
}

// ---------- enviar um emoji ----------

function UploadEmojiModal({ serverId, taken, onClose }: { serverId: string; taken: string[]; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [sound, setSound] = useState<SoundPick | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const gif = file?.type === 'image/gif';
  const clash = !!name && taken.includes(name);
  const tooShort = name.length < 2;

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) return toast('Use uma imagem PNG, JPG, WEBP ou GIF.', 'error');
    if (f.type === 'image/gif' && f.size > MAX_GIF_BYTES) return toast('O GIF animado pode ter até 1 MB.', 'error');
    setFile(f);
    setPreview(URL.createObjectURL(f));
    if (!name) setName(cleanEmojiName(f.name.replace(/\.[^.]+$/, '')));
  };

  const submit = async () => {
    if (!file || tooShort || clash || busy) return;
    setBusy(true);
    try {
      const image = gif ? file : await shrinkImage(file);
      const att = await api.uploadAttachment(image, `${name}.${gif ? 'gif' : 'png'}`);
      const soundId = sound ? await uploadSound(sound, name) : undefined;
      const emoji = await api.createEmoji(serverId, { name, attachmentId: att.id, ...(soundId ? { soundId } : {}) });
      useCustomEmojis.setState((s) => ({ list: [emoji, ...s.list.filter((x) => x.id !== emoji.id)] }));
      toast(`:${emoji.name}: pronto para usar`);
      onClose();
    } catch (e) {
      showError(e);
      setBusy(false);
    }
  };

  const label = 'mb-2 block text-sm font-semibold';
  return (
    <Modal
      title="Enviar um emoji"
      onClose={onClose}
      width={460}
      footer={
        <div className="grid w-full grid-cols-2 gap-3">
          <Button variant="subtle" onClick={onClose}>
            Deixa pra lá
          </Button>
          <Button onClick={() => void submit()} disabled={!file || tooShort || clash || busy}>
            {busy ? 'Enviando…' : 'Enviar'}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <div>
          <span className={label}>
            Imagem <span className="text-danger">*</span>
          </span>
          <div className="flex items-center gap-4">
            <button
              onClick={() => input.current?.click()}
              title="Escolher imagem"
              className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-dashed border-edge bg-rail hover:border-soft"
            >
              {preview ? <img src={preview} alt="" className="h-14 w-14 object-contain" /> : <Icons.Image size={24} className="text-muted" />}
            </button>
            <div className="min-w-0 text-sm text-soft">
              <p className="truncate">{file?.name ?? 'PNG, JPG, WEBP ou GIF animado'}</p>
              <p className="text-xs text-muted">{gif ? 'GIF animado (até 1 MB).' : 'Imagens quadradas ficam melhores.'}</p>
              {preview && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
                  Na mensagem: <img src={preview} alt="" className="h-[22px] w-[22px] object-contain" /> e sozinho:{' '}
                  <img src={preview} alt="" className="h-12 w-12 object-contain" />
                </p>
              )}
            </div>
          </div>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        <div>
          <span className={label}>
            Nome <span className="text-danger">*</span>
          </span>
          <div className="flex items-center rounded-lg border border-edge bg-rail pr-3 pl-3 focus-within:border-accent">
            <span className="text-muted">:</span>
            <input
              value={name}
              maxLength={32}
              onChange={(e) => setName(cleanEmojiName(e.target.value))}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              placeholder="nome_do_emoji"
              className="min-w-0 flex-1 bg-transparent px-0.5 py-2 text-sm text-fg outline-none placeholder:text-muted"
            />
            <span className="text-muted">:</span>
          </div>
          <p className={cx('mt-1.5 text-xs', clash ? 'text-danger' : 'text-muted')}>
            {clash ? `Já existe um :${name}: neste servidor.` : 'Letras, números e _ (de 2 a 32). É o que se digita para usar o emoji.'}
          </p>
        </div>

        <div>
          <span className={label}>Som (opcional)</span>
          <SoundChooser value={sound} onChange={setSound} />
          {!sound && <p className="mt-1.5 text-xs text-muted">Até {MAX_EMOJI_SOUND_SECONDS} segundos. Toca para quem clicar no emoji numa mensagem.</p>}
        </div>
      </div>
    </Modal>
  );
}

/** Colocar ou trocar o som de um emoji que já existe. */
function EmojiSoundModal({ serverId, emoji, onClose, onSaved }: { serverId: string; emoji: CustomEmoji; onClose: () => void; onSaved: (e: CustomEmoji) => void }) {
  const [sound, setSound] = useState<SoundPick | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!sound || busy) return;
    setBusy(true);
    try {
      const soundId = await uploadSound(sound, emoji.name);
      onSaved(await api.updateEmoji(serverId, emoji.id, { soundId }));
      toast('Som do emoji salvo');
      onClose();
    } catch (e) {
      showError(e);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Som de :${emoji.name}:`}
      onClose={onClose}
      width={460}
      footer={
        <div className="grid w-full grid-cols-2 gap-3">
          <Button variant="subtle" onClick={onClose}>
            Deixa pra lá
          </Button>
          <Button onClick={() => void save()} disabled={!sound || busy}>
            {busy ? 'Salvando…' : 'Salvar'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <img src={emojiImageUrl(emoji)} alt="" className="h-10 w-10 object-contain" />
          <p className="text-sm text-soft">Escolha um áudio. Se ele for longo, você escolhe o trecho de até {MAX_EMOJI_SOUND_SECONDS} segundos.</p>
        </div>
        <SoundChooser value={sound} onChange={setSound} />
      </div>
    </Modal>
  );
}

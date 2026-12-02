/**
 * Emojis personalizados de cada servidor. Na caixa de texto a pessoa vê e digita `:nome:`;
 * ao enviar vira `<:nome:id>` (o id diz de qual servidor é), e na edição volta para `:nome:`.
 * Emojis de servidores de que a pessoa não participa são buscados um a um, só para mostrar.
 */
import type { ClientToServerEvents, CustomEmoji, ServerToClientEvents } from '@line/shared';
import type { Socket } from 'socket.io-client';
import { create } from 'zustand';
import { api, fileUrl } from './api';
import { previewSound } from './sounds';

type LineSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** Até 100 por servidor; som de até 3 s (o servidor confere também). */
export const MAX_EMOJIS = 100;
export const MAX_EMOJI_SOUND_SECONDS = 3;

/** `<:nome:id>` em qualquer texto. */
export const EMOJI_TOKEN = /<:([a-z0-9_]{2,32}):([a-z0-9]{1,64})>/g;
const ONE_TOKEN = /^<:([a-z0-9_]{2,32}):([a-z0-9]{1,64})>$/;

interface EmojisStore {
  /** Emojis dos meus servidores. */
  list: CustomEmoji[];
  loaded: boolean;
  /** Emojis de fora (id → emoji, null = não existe mais). */
  extra: Record<string, CustomEmoji | null>;
}

export const useCustomEmojis = create<EmojisStore>(() => ({ list: [], loaded: false, extra: {} }));
const set = useCustomEmojis.setState;
const get = useCustomEmojis.getState;

let loading: Promise<void> | null = null;

export function loadCustomEmojis(force = false) {
  if (loading && !force) return loading;
  loading = api
    .emojis()
    .then((list) => set({ list, loaded: true }))
    .catch(() => {
      // Sem resposta: não tenta de novo a cada desenho (o socket recarrega ao reconectar).
      set({ loaded: true });
      loading = null;
    });
  return loading;
}

export function bindEmojisSocket(s: LineSocket) {
  s.on('emojis:update', () => void loadCustomEmojis(true));
  s.on('connect', () => void loadCustomEmojis(true));
}

export const emojiToken = (e: Pick<CustomEmoji, 'name' | 'id'>) => `<:${e.name}:${e.id}>`;

/** `<:nome:id>` → { name, id } (ou null se não for um emoji personalizado). */
export function parseEmojiToken(s: string): { name: string; id: string } | null {
  const m = ONE_TOKEN.exec(s);
  return m ? { name: m[1]!, id: m[2]! } : null;
}

const pending = new Set<string>();

/** Emoji pelo id: da minha lista ou buscado uma vez no servidor. */
export function useCustomEmoji(id: string): CustomEmoji | null | undefined {
  const mine = useCustomEmojis((s) => s.list.find((e) => e.id === id));
  const extra = useCustomEmojis((s) => s.extra[id]);
  const loaded = useCustomEmojis((s) => s.loaded);
  if (mine) return mine;
  if (extra !== undefined) return extra;
  if (!loaded) {
    void loadCustomEmojis();
    return undefined;
  }
  if (!pending.has(id)) {
    pending.add(id);
    api
      .emojiInfo(id)
      .then((e) => set((s) => ({ extra: { ...s.extra, [id]: e } })))
      .catch(() => set((s) => ({ extra: { ...s.extra, [id]: null } })));
  }
  return undefined;
}

/** Toca o som do emoji só para mim. */
export function playEmojiSound(e: Pick<CustomEmoji, 'soundUrl'>) {
  if (e.soundUrl) previewSound(e.soundUrl, 0.7);
}

export const emojiImageUrl = (e: Pick<CustomEmoji, 'url'>) => fileUrl(e.url);

/** Para a caixa de texto: `<:nome:id>` vira `:nome:`. */
export function emojisToText(content: string): string {
  return content.includes('<:') ? content.replace(EMOJI_TOKEN, (_, name: string) => `:${name}:`) : content;
}

/**
 * Ao enviar: `:nome:` vira `<:nome:id>` quando existe um emoji com esse nome. Prefere o do
 * servidor atual, depois o dos outros servidores. Não mexe dentro de `código`.
 */
export function textToEmojis(content: string, serverId: string | null | undefined): string {
  const list = get().list;
  if (!list.length || !/:[a-z0-9_]{2,32}:/.test(content)) return content;
  const byName = new Map<string, CustomEmoji>();
  for (const e of list) if (e.serverId !== serverId && !byName.has(e.name)) byName.set(e.name, e);
  for (const e of list) if (e.serverId === serverId) byName.set(e.name, e);
  return content
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/(?<!<):([a-z0-9_]{2,32}):(?![a-z0-9]{1,64}>)/g, (all, name: string) => {
            const e = byName.get(name);
            return e ? emojiToken(e) : all;
          }),
    )
    .join('');
}

/** Emojis para o seletor e a sugestão, agrupados por servidor (o atual primeiro). */
export function emojisByServer(list: CustomEmoji[], serverId?: string | null): { serverId: string; emojis: CustomEmoji[] }[] {
  const groups = new Map<string, CustomEmoji[]>();
  for (const e of [...list].sort((a, b) => a.name.localeCompare(b.name))) {
    const g = groups.get(e.serverId) ?? [];
    g.push(e);
    groups.set(e.serverId, g);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === serverId ? -1 : b === serverId ? 1 : 0))
    .map(([sid, emojis]) => ({ serverId: sid, emojis }));
}

/** Nome digitado → nome válido de emoji (minúsculas, sem acentos, espaços viram _). */
export function cleanEmojiName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 32);
}

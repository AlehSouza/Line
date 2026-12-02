'use client';

import { useDmPrefs } from './dmPrefs';
import { useShallow } from 'zustand/react/shallow';
import { ALL_PERMS, hasPerm, INTERACT_PERMS, Perm, type Category, type Channel, type Friend, type Member, type Message, type NotifySettings, type Presence, type PublicUser, type Role, type SelfUser, type Server } from '@line/shared';
import { create } from 'zustand';
import { emojisToText, textToEmojis } from './customEmojis';

export type View =
  | { kind: 'home'; dmId: string | null; page?: 'requests' | 'saved' | 'patch-notes' }
  | { kind: 'server'; serverId: string; channelId: string | null }
  | { kind: 'discover' };

export type Modal =
  | { kind: 'create-server' }
  | { kind: 'create-channel'; serverId: string; categoryId: string | null }
  | { kind: 'create-category'; serverId: string }
  | { kind: 'edit-category'; categoryId: string }
  | { kind: 'edit-channel'; channelId: string }
  | { kind: 'server-settings'; serverId: string; section?: 'overview' | 'roles' }
  | { kind: 'notify-settings'; serverId: string }
  | { kind: 'nickname'; serverId: string; userId: string }
  | { kind: 'invite'; serverId: string }
  /** Tela de convite aberta por um link (useline.tech/app/?convite=...). */
  | { kind: 'invite-page'; code: string }
  | { kind: 'profile' }
  | { kind: 'settings'; section?: 'account' | 'profile' | 'voice' | 'games' | 'activity' | 'notifications' }
  | { kind: 'create-poll'; channelId: string }
  | { kind: 'new-dm'; base?: string[] }
  | { kind: 'user'; userId: string; at?: { x: number; y: number; above?: boolean }; hover?: boolean }
  | { kind: 'full-profile'; userId: string; serverId?: string | null }
  | { kind: 'mutual-servers'; servers: Server[] }
  | { kind: 'user-note'; userId: string }
  | { kind: 'friend-nick'; userId: string }
  | { kind: 'name-style' }
  | { kind: 'server-profile'; serverId: string }
  | { kind: 'create-thread'; channelId: string; messageId?: string; suggestedName?: string }
  /** channelId/messageId: mensagem dona da mídia, para a caixa de responder em thread do visualizador. */
  | { kind: 'image'; url: string; filename: string; channelId?: string; messageId?: string; attachmentId?: string }
  /** Várias mídias seguidas (grade do chat): abre na posição clicada e navega com as setas. */
  | { kind: 'gallery'; items: { url: string; filename: string; contentType: string; messageId?: string; attachmentId?: string; width?: number; height?: number; preview?: string; nsfw?: boolean; sensitive?: 'nsfw' | 'spoiler' }[]; index: number; channelId?: string }
  | { kind: 'voice-invite'; serverId: string; channelId: string }
  | { kind: 'voice-status'; channelId: string }
  /** Bug/sugestão (sem alvo) ou denúncia de usuário/mensagem. */
  | { kind: 'report'; target?: { userId: string; messageId?: string; preview?: string } }
  /** Encaminhar mensagem (canais do mesmo servidor ou DM de amigos). */
  | { kind: 'forward'; messageId: string; channelId: string }
  | null;

interface MessageBucket {
  items: Message[];
  hasMore: boolean;
  loaded: boolean;
}

interface MemberRef {
  userId: string;
  nickname: string | null;
  joinedAt: string;
  roleIds: string[];
  profile?: Member['profile'];
}

const memberRef = (m: Member): MemberRef => ({ userId: m.user.id, nickname: m.nickname, joinedAt: m.joinedAt, roleIds: m.roleIds ?? [], profile: m.profile ?? null });

export interface LineState {
  serverUrl: string;
  token: string | null;
  me: SelfUser | null;
  connection: 'idle' | 'connecting' | 'connected' | 'disconnected';

  users: Record<string, PublicUser>;
  servers: Record<string, Server>;
  serverOrder: string[];
  /** Servidores cujo detalhe (canais, membros) já foi carregado. */
  loadedServers: Record<string, boolean>;
  categories: Record<string, Category>;
  channels: Record<string, Channel>;
  members: Record<string, Record<string, MemberRef>>;
  /** Cargos de cada servidor, do mais alto ao mais baixo (o @everyone por último). */
  roles: Record<string, Role[]>;
  dmOrder: string[];
  friends: Record<string, Friend>;
  messages: Record<string, MessageBucket>;
  unread: Record<string, number>;
  /** Menções não lidas por canal: diretas (ou DM), @everyone/@here e de cargo. */
  mentionCounts: Record<string, MentionCount>;
  /** Até onde li e qual a última mensagem de cada canal. */
  readMarks: Record<string, { read: string; last: string }>;
  /** Servidor e canal pai de cada canal que eu vejo (inclusive de servidores ainda não abertos). */
  channelInfo: Record<string, { serverId: string | null; parentId: string | null }>;
  notify: NotifySettings;
  /** Ids das mensagens que salvei (aba Salvos). */
  saved: Record<string, true>;
  typing: Record<string, Record<string, { name: string; until: number }>>;
  lastChannelByServer: Record<string, string>;

  view: View;
  /** Thread aberta no painel lateral direito. */
  threadId: string | null;
  /** "Responder" numa mensagem sem thread: painel aberto, thread criada só na primeira resposta. */
  threadDraft: Channel | null;
  /** "Ver conversas" de uma grade: painel lateral com as mídias e a thread de cada uma. */
  mediaThreads: { channelId: string; messageIds: string[] } | null;
  /** Thread aberta a partir do "Ver conversas": o painel dela ganha o botão de voltar. */
  threadBack: { channelId: string; messageIds: string[] } | null;
  /** Mensagem para rolar até e destacar (busca). */
  highlight: { channelId: string; messageId: string } | null;
  modal: Modal;
}

const initial: Omit<LineState, 'serverUrl' | 'token'> = {
  me: null,
  connection: 'idle',
  users: {},
  servers: {},
  serverOrder: [],
  loadedServers: {},
  categories: {},
  channels: {},
  members: {},
  roles: {},
  dmOrder: [],
  friends: {},
  messages: {},
  unread: {},
  mentionCounts: {},
  readMarks: {},
  channelInfo: {},
  notify: {},
  saved: {},
  typing: {},
  lastChannelByServer: {},
  view: { kind: 'home', dmId: null },
  threadId: null,
  threadDraft: null,
  mediaThreads: null,
  threadBack: null,
  highlight: null,
  modal: null,
};

export const useLine = create<LineState>(() => ({
  serverUrl: '',
  token: null,
  ...initial,
}));

const set = useLine.setState;
const get = useLine.getState;

// ---------- helpers de atualização (chamados pela API e pelo socket) ----------

export type MentionCount = { d: number; e: number; r: number };

/** Chamado a cada markRead (lib/notify avisa o servidor que li). */
let readHook: ((channelId: string) => void) | null = null;
export function setReadHook(fn: (channelId: string) => void) {
  readHook = fn;
}

export const actions = {
  reset(keepUrl = true) {
    set({ ...initial, token: null, serverUrl: keepUrl ? get().serverUrl : '' });
  },

  upsertUsers(list: PublicUser[]) {
    if (!list.length) return;
    set((s) => {
      const users = { ...s.users };
      for (const u of list) users[u.id] = { ...users[u.id], ...u };
      return { users };
    });
  },

  setPresence(userId: string, presence: Presence, customStatus: string | null) {
    set((s) => {
      const patch: Partial<LineState> = {};
      if (s.users[userId]) patch.users = { ...s.users, [userId]: { ...s.users[userId]!, presence, customStatus } };
      if (s.me?.id === userId) patch.me = { ...s.me, presence };
      return patch;
    });
  },

  setMe(me: SelfUser) {
    set((s) => ({ me, users: { ...s.users, [me.id]: { ...s.users[me.id], ...me } } }));
  },

  setServers(list: Server[]) {
    set({
      servers: Object.fromEntries(list.map((s) => [s.id, s])),
      serverOrder: list.map((s) => s.id),
    });
  },

  setServerOrder(ids: string[]) {
    set({ serverOrder: ids });
  },

  upsertServer(server: Server) {
    set((s) => ({
      servers: { ...s.servers, [server.id]: server },
      serverOrder: s.serverOrder.includes(server.id) ? s.serverOrder : [...s.serverOrder, server.id],
    }));
  },

  removeServer(id: string) {
    set((s) => {
      const servers = { ...s.servers };
      delete servers[id];
      const channels = Object.fromEntries(Object.entries(s.channels).filter(([, c]) => c.serverId !== id));
      const categories = Object.fromEntries(Object.entries(s.categories).filter(([, c]) => c.serverId !== id));
      const view: View = s.view.kind === 'server' && s.view.serverId === id ? { kind: 'home', dmId: null } : s.view;
      return { servers, channels, categories, serverOrder: s.serverOrder.filter((x) => x !== id), view };
    });
  },

  loadServerDetail(serverId: string, categories: Category[], channels: Channel[], members: Member[], roles: Role[] = []) {
    actions.upsertUsers(members.map((m) => m.user));
    set((s) => ({
      loadedServers: { ...s.loadedServers, [serverId]: true },
      categories: {
        ...Object.fromEntries(Object.entries(s.categories).filter(([, c]) => c.serverId !== serverId)),
        ...Object.fromEntries(categories.map((c) => [c.id, c])),
      },
      channels: {
        ...Object.fromEntries(Object.entries(s.channels).filter(([, c]) => c.serverId !== serverId)),
        ...Object.fromEntries(channels.map((c) => [c.id, c])),
      },
      members: {
        ...s.members,
        [serverId]: Object.fromEntries(members.map((m) => [m.user.id, memberRef(m)])),
      },
      roles: { ...s.roles, [serverId]: roles },
    }));
  },

  setRoles(serverId: string, roles: Role[]) {
    set((s) => ({ roles: { ...s.roles, [serverId]: roles } }));
  },

  upsertMember(member: Member) {
    actions.upsertUsers([member.user]);
    set((s) => ({
      members: {
        ...s.members,
        [member.serverId]: {
          ...s.members[member.serverId],
          [member.user.id]: memberRef(member),
        },
      },
    }));
  },

  removeMember(serverId: string, userId: string) {
    set((s) => {
      const list = { ...s.members[serverId] };
      delete list[userId];
      return { members: { ...s.members, [serverId]: list } };
    });
  },

  upsertChannel(channel: Channel) {
    if (channel.recipients) actions.upsertUsers(channel.recipients);
    set((s) => {
      const isDm = !channel.serverId && (channel.type === 'dm' || channel.type === 'group_dm');
      const dmOrder = isDm ? [channel.id, ...s.dmOrder.filter((x) => x !== channel.id)] : s.dmOrder;
      const existing = s.channels[channel.id];
      // Ao atualizar uma DM existente, mantém a ordem atual.
      return {
        channels: { ...s.channels, [channel.id]: channel },
        dmOrder: isDm && existing ? s.dmOrder : dmOrder,
      };
    });
  },

  setDms(list: Channel[]) {
    for (const c of list) if (c.recipients) actions.upsertUsers(c.recipients);
    set((s) => ({
      channels: { ...s.channels, ...Object.fromEntries(list.map((c) => [c.id, c])) },
      dmOrder: list.map((c) => c.id),
    }));
  },

  removeChannel(id: string) {
    set((s) => {
      const channels = { ...s.channels };
      delete channels[id];
      let view = s.view;
      if (view.kind === 'server' && view.channelId === id) view = { ...view, channelId: null };
      if (view.kind === 'home' && view.dmId === id) view = { kind: 'home', dmId: null };
      // Apagar um canal também leva as threads dele.
      for (const [cid, c] of Object.entries(channels)) if (c.parentId === id) delete channels[cid];
      const threadId = s.threadId && channels[s.threadId] ? s.threadId : null;
      return { channels, dmOrder: s.dmOrder.filter((x) => x !== id), view, threadId };
    });
  },

  upsertCategory(category: Category) {
    set((s) => ({ categories: { ...s.categories, [category.id]: category } }));
  },

  removeCategory(id: string) {
    set((s) => {
      const categories = { ...s.categories };
      delete categories[id];
      return { categories };
    });
  },

  setFriends(list: Friend[]) {
    actions.upsertUsers(list.map((f) => f.user));
    set({ friends: Object.fromEntries(list.map((f) => [f.user.id, f])) });
  },

  upsertFriend(friend: Friend) {
    actions.upsertUsers([friend.user]);
    set((s) => ({ friends: { ...s.friends, [friend.user.id]: friend } }));
  },

  removeFriend(userId: string) {
    set((s) => {
      const friends = { ...s.friends };
      delete friends[userId];
      return { friends };
    });
  },

  // ----- mensagens -----

  setMessages(channelId: string, items: Message[], hasMore: boolean, prepend = false) {
    actions.upsertUsers(items.map((m) => m.author));
    set((s) => {
      const prev = s.messages[channelId];
      const merged = prepend && prev ? [...items, ...prev.items] : items;
      return { messages: { ...s.messages, [channelId]: { items: merged, hasMore, loaded: true } } };
    });
  },

  addMessage(message: Message) {
    set((s) => {
      const bucket = s.messages[message.channelId];
      const channel = s.channels[message.channelId];
      const patch: Partial<LineState> = {};
      if (bucket && !bucket.items.some((m) => m.id === message.id)) {
        patch.messages = { ...s.messages, [message.channelId]: { ...bucket, items: [...bucket.items, message] } };
      }
      if (channel) {
        // Conversa: conta a resposta nova uma vez só (a minha chega pelo envio e pelo aviso do servidor).
        const fresh = channel.type === 'thread' && channel.messageCount != null && (channel.lastMessageAt ?? '') < message.createdAt;
        patch.channels = { ...s.channels, [channel.id]: { ...channel, lastMessageAt: message.createdAt, ...(fresh ? { messageCount: channel.messageCount! + 1 } : {}) } };
        if (!channel.serverId && (channel.type === 'dm' || channel.type === 'group_dm')) patch.dmOrder = [channel.id, ...s.dmOrder.filter((x) => x !== channel.id)];
      }
      // Quem enviou parou de digitar.
      const typing = s.typing[message.channelId];
      if (typing?.[message.author.id]) {
        const t = { ...typing };
        delete t[message.author.id];
        patch.typing = { ...s.typing, [message.channelId]: t };
      }
      return patch;
    });
  },

  updateMessage(message: Message) {
    set((s) => {
      // `mine:` guarda os meus comentários das Novidades, que podem estar fora das páginas carregadas.
      const messages = { ...s.messages };
      for (const key of [message.channelId, `mine:${message.channelId}`]) {
        const b = messages[key];
        if (b) messages[key] = { ...b, items: b.items.map((m) => (m.id === message.id ? message : m)) };
      }
      return { messages };
    });
  },

  deleteMessage(channelId: string, id: string) {
    set((s) => {
      const messages = { ...s.messages };
      for (const key of [channelId, `mine:${channelId}`]) {
        const b = messages[key];
        if (b) messages[key] = { ...b, items: b.items.filter((m) => m.id !== id) };
      }
      return { messages };
    });
  },

  markUnread(channelId: string) {
    set((s) => ({ unread: { ...s.unread, [channelId]: (s.unread[channelId] ?? 0) + 1 } }));
  },

  markRead(channelId: string) {
    readHook?.(channelId);
    const s0 = get();
    if (!s0.unread[channelId] && !s0.mentionCounts[channelId]) return;
    set((s) => {
      const unread = { ...s.unread };
      const mentionCounts = { ...s.mentionCounts };
      delete unread[channelId];
      delete mentionCounts[channelId];
      return { unread, mentionCounts };
    });
  },

  addMention(channelId: string, kind: 'd' | 'e' | 'r') {
    set((s) => {
      const c = s.mentionCounts[channelId] ?? { d: 0, e: 0, r: 0 };
      return { mentionCounts: { ...s.mentionCounts, [channelId]: { ...c, [kind]: c[kind] + 1 } } };
    });
  },

  setTyping(channelId: string, userId: string, name: string) {
    set((s) => ({
      typing: { ...s.typing, [channelId]: { ...s.typing[channelId], [userId]: { name, until: Date.now() + 8000 } } },
    }));
  },

  pruneTyping() {
    const now = Date.now();
    const { typing } = get();
    let changed = false;
    const next: LineState['typing'] = {};
    for (const [cid, users] of Object.entries(typing)) {
      const alive = Object.fromEntries(Object.entries(users).filter(([, t]) => t.until > now));
      if (Object.keys(alive).length !== Object.keys(users).length) changed = true;
      if (Object.keys(alive).length) next[cid] = alive;
    }
    if (changed) set({ typing: next });
  },

  // ----- navegação -----

  goHome(dmId: string | null = null) {
    set({ view: { kind: 'home', dmId }, threadId: null });
    if (dmId) actions.markRead(dmId);
  },

  /** Página "Solicitações" (abaixo de Amigos). */
  goRequests() {
    set({ view: { kind: 'home', dmId: null, page: 'requests' }, threadId: null });
  },

  /** Página "Salvos" (abaixo de Solicitações). */
  goSaved() {
    set({ view: { kind: 'home', dmId: null, page: 'saved' }, threadId: null });
  },

  /** Página "Novidades" (abaixo de Reportar). */
  goPatchNotes() {
    set({ view: { kind: 'home', dmId: null, page: 'patch-notes' }, threadId: null });
  },

  /** Marca/desmarca uma mensagem como salva (só o estado local). */
  setSaved(messageId: string, saved: boolean) {
    set((s) => {
      const next = { ...s.saved };
      if (saved) next[messageId] = true;
      else delete next[messageId];
      return { saved: next };
    });
  },

  goServer(serverId: string, channelId?: string | null) {
    const s = get();
    const target = channelId ?? s.lastChannelByServer[serverId] ?? null;
    set((st) => ({
      view: { kind: 'server', serverId, channelId: target },
      // A thread aberta só continua se for deste canal.
      threadId: st.threadId && st.channels[st.threadId]?.parentId === target ? st.threadId : null,
      lastChannelByServer: target ? { ...st.lastChannelByServer, [serverId]: target } : st.lastChannelByServer,
    }));
    if (target) actions.markRead(target);
  },

  goDiscover() {
    set({ view: { kind: 'discover' }, threadId: null });
  },

  /** Abre o painel de resposta de uma mensagem que ainda não tem thread. */
  openThreadDraft(parent: Channel, messageId: string, name: string, attachmentId?: string) {
    const id = `draft:${messageId}${attachmentId ? `:${attachmentId}` : ''}`;
    const draft: Channel = {
      ...parent,
      id,
      type: 'thread',
      name,
      parentId: parent.id,
      threadMessageId: messageId,
      threadAttachmentId: attachmentId ?? null,
      messageCount: 0,
    };
    set((s) => ({
      threadDraft: draft,
      threadId: null,
      mediaThreads: null,
      // Veio do painel Conversas: a seta de voltar continua (também depois da primeira resposta).
      threadBack: s.mediaThreads ?? null,
      messages: { ...s.messages, [id]: { items: [], hasMore: false, loaded: true } },
    }));
  },

  /** Abre uma thread no painel lateral, indo para o canal onde ela nasceu. */
  openThread(threadId: string) {
    const thread = get().channels[threadId];
    if (!thread) return;
    // Rascunho que virou conversa de verdade (primeira resposta), ou a mesma conversa aberta de novo
    // (ex.: "respostas" na imagem em tela cheia): mantém a volta para o painel Conversas.
    set((s) => ({
      threadDraft: null,
      threadBack: s.mediaThreads ?? (s.threadDraft || s.threadId === threadId ? s.threadBack : null),
      mediaThreads: null,
    }));
    if (thread.serverId && thread.parentId) {
      const v = get().view;
      if (v.kind !== 'server' || v.channelId !== thread.parentId) actions.goServer(thread.serverId, thread.parentId);
    }
    set({ threadId });
    actions.markRead(threadId);
  },

  setHighlight(h: { channelId: string; messageId: string } | null) {
    set({ highlight: h });
  },

  closeThread() {
    set({ threadId: null, threadDraft: null, mediaThreads: null, threadBack: null });
  },

  /** Abre o painel "Ver conversas" das mensagens de uma grade. */
  openMediaThreads(channelId: string, messageIds: string[]) {
    set({ mediaThreads: { channelId, messageIds }, threadId: null, threadDraft: null, threadBack: null });
  },

  openModal(modal: Modal) {
    set({ modal });
  },

  closeModal() {
    set({ modal: null });
  },
};

// ---------- seletores ----------

/** Primeiro canal de texto do servidor, na ordem em que aparece na barra lateral. */
export function firstTextChannel(s: LineState, serverId: string): string | null {
  const catPos = (id: string | null) => (id && s.categories[id] ? s.categories[id]!.position : -1);
  const list = Object.values(s.channels)
    .filter((c) => c.serverId === serverId && c.type === 'text')
    .sort((a, b) => catPos(a.categoryId) - catPos(b.categoryId) || a.position - b.position);
  // Abre num canal de conversa; os de Notas e Atualizações só se não tiver outro.
  return (list.find((c) => !c.base) ?? list[0])?.id ?? null;
}

export function currentChannelId(s: LineState): string | null {
  if (s.view.kind === 'server') return s.view.channelId;
  if (s.view.kind === 'home') return s.view.dmId;
  return null;
}

export function dmTitle(channel: Channel, meId: string | undefined, users: Record<string, PublicUser>): string {
  if (channel.type === 'group_dm' && channel.name) return channel.name;
  const others = (channel.recipients ?? []).filter((r) => r.id !== meId);
  if (!others.length) return 'Só você';
  const nicks = useDmPrefs.getState().nicks;
  return others.map((r) => nicks[r.id] ?? users[r.id]?.displayName ?? r.displayName).join(', ');
}

// ---------- cargos e permissões ----------

/** Permissões de alguém no servidor (mesma conta do servidor: @everyone + cargos; dono e admin = tudo). */
export function permsOf(s: LineState, serverId: string | null | undefined, userId: string | undefined): number {
  if (!serverId || !userId) return ALL_PERMS;
  const server = s.servers[serverId];
  if (server?.ownerId === userId) return ALL_PERMS;
  const roles = s.roles[serverId] ?? [];
  const mine = s.members[serverId]?.[userId]?.roleIds ?? [];
  let p = roles.find((r) => r.id === serverId)?.permissions ?? 0;
  for (const r of roles) if (mine.includes(r.id)) p |= r.permissions;
  return hasPerm(p, Perm.Administrator) ? ALL_PERMS : p;
}

/** Permissões dentro de um canal (igual ao servidor): quem está em "Quem pode ver" ganha ver, enviar e
 *  entrar/falar; com "quem pode interagir" ligado, quem está na lista ganha enviar/falar e quem não está
 *  perde. Dono e admin podem tudo. Threads seguem o pai. */
const NEWS_PERMS =
  ALL_PERMS &
  ~(Perm.ManageChannels | Perm.ManageRoles | Perm.ManageServer | Perm.KickMembers | Perm.ManageMessages | Perm.MentionEveryone | Perm.Administrator | Perm.PinMessages | Perm.UseAgent | Perm.ManageAgent | Perm.PostNotes);
let newsAdmin = false;
/** A conta é admin do Line (modera os comentários das Novidades). */
export function setNewsAdmin(v: boolean) {
  newsAdmin = v;
}

export function channelPermsOf(s: LineState, channelId: string | null | undefined, userId: string | undefined): number {
  let c = channelId ? s.channels[channelId] : undefined;
  if (c?.type === 'thread' && c.parentId) c = s.channels[c.parentId] ?? c;
  // Comentários das Novidades: todo mundo conversa, só os admins do Line moderam.
  if (c?.base === 'news' && !c.serverId) return newsAdmin ? ALL_PERMS & ~Perm.Administrator : NEWS_PERMS;
  let p = permsOf(s, c?.serverId, userId);
  if (c?.serverId && userId && !hasPerm(p, Perm.Administrator)) {
    const serverId = c.serverId;
    const mine = s.members[serverId]?.[userId]?.roleIds ?? [];
    const listed = (members: string[] = [], roles: string[] = []) =>
      members.includes(userId) || roles.includes(serverId) || roles.some((r) => mine.includes(r));
    if (c.isPrivate && listed(c.memberIds, c.roleIds)) p |= Perm.ViewChannels | INTERACT_PERMS | Perm.Connect;
    if (c.interactRestricted)
      p = listed(c.interactMemberIds, c.interactRoleIds) ? p | INTERACT_PERMS | Perm.Connect : p & ~INTERACT_PERMS;
  }
  // Canais base: Atividades não é chat; Regras/Anúncios/Eventos só para quem pode publicar.
  if (c?.base === 'activity' || (c?.base && !hasPerm(p, Perm.PostNotes))) p &= ~INTERACT_PERMS;
  return p;
}

/** Minhas permissões no servidor (fora de servidor, tudo). */
export function useMyPerms(serverId: string | null | undefined): number {
  return useLine((s) => permsOf(s, serverId, s.me?.id));
}

export function useCan(serverId: string | null | undefined, flag: number): boolean {
  return useLine((s) => hasPerm(permsOf(s, serverId, s.me?.id), flag));
}

/** Cor do cargo mais alto (com cor) da pessoa no servidor. */
export function memberColor(s: LineState, serverId: string | null | undefined, userId: string): string | undefined {
  if (!serverId) return undefined;
  const mine = s.members[serverId]?.[userId]?.roleIds;
  if (!mine?.length) return undefined;
  return (s.roles[serverId] ?? []).find((r) => r.color && mine.includes(r.id))?.color ?? undefined;
}

export function useMemberColor(serverId: string | null | undefined, userId: string): string | undefined {
  return useLine((s) => memberColor(s, serverId, userId));
}

/** Posição do cargo mais alto (dono = infinito). */
export function topPosition(s: LineState, serverId: string, userId: string | undefined): number {
  if (!userId) return 0;
  if (s.servers[serverId]?.ownerId === userId) return Infinity;
  const mine = s.members[serverId]?.[userId]?.roleIds ?? [];
  return Math.max(0, ...(s.roles[serverId] ?? []).filter((r) => mine.includes(r.id)).map((r) => r.position));
}

/** Troca `<@&id>` por `@Nome do cargo` (para notificações e para editar mensagens). */
/** Tira os códigos dos cartões (`[[musica:…]]`, `[[voz:…]]`, `[[jogo:…]]`) e deixa só o texto legível. */
export const withoutCardCodes = (text: string) => text.replace(/\[\[(?:figurinha|musica|voz|jogo):[^\]]*\]\]\s?/g, '');

export function mentionsToText(content: string, serverId: string | null | undefined): string {
  content = emojisToText(content);
  if (!serverId) return content;
  const s = get();
  const byUser = new Map<string, string>();
  for (const [name, username] of mentionNames(s, serverId)) byUser.set(username, name);
  let out = byUser.size
    ? content.replace(/(^|[^\w<&])@([a-z0-9_.]{2,32}(?:-[a-z0-9]+)*)/g, (all, pre: string, u: string) => {
        const name = byUser.get(u);
        return name ? `${pre}@${name}` : all;
      })
    : content;
  if (out.includes('<@&')) {
    const roles = s.roles[serverId] ?? [];
    out = out.replace(/<@&([\w-]+)>/g, (all, id: string) => {
      const r = roles.find((x) => x.id === id);
      return r ? `@${r.name}` : all;
    });
  }
  if (out.includes('<#')) {
    out = out.replace(/<#([\w-]+)>/g, (all, id: string) => {
      const c = s.channels[id];
      return c ? `#${c.name}` : all;
    });
  }
  return out;
}

/**
 * Nomes que dá para usar numa menção dentro do servidor (apelido, senão nome de exibição) → username.
 * Só entram nomes únicos entre os membros e que não sejam nome de cargo; os outros continuam como @username.
 */
export function mentionNames(s: LineState, serverId: string): Map<string, string> {
  const taken = new Set((s.roles[serverId] ?? []).map((r) => r.name.toLowerCase()));
  for (const x of ['todos', 'aqui', 'everyone', 'here']) taken.add(x);
  const count = new Map<string, number>();
  const pairs: [string, string][] = [];
  for (const id of Object.keys(s.members[serverId] ?? {})) {
    const u = s.users[id] ?? (s.me?.id === id ? s.me : undefined);
    if (!u) continue;
    const name = displayNameIn(s, serverId, id).trim();
    if (!name || name === u.username) continue;
    const k = name.toLowerCase();
    count.set(k, (count.get(k) ?? 0) + 1);
    pairs.push([name, u.username]);
  }
  return new Map(pairs.filter(([n]) => count.get(n.toLowerCase()) === 1 && !taken.has(n.toLowerCase())));
}

/** Texto inserido no campo ao mencionar alguém: no servidor, @apelido; em DMs/grupos, @username. */
export function mentionTag(s: LineState, serverId: string | null | undefined, username: string): string {
  if (!serverId) return `@${username}`;
  for (const [name, u] of mentionNames(s, serverId)) if (u === username) return `@${name}`;
  return `@${username}`;
}

/** O contrário: `@Nome do cargo` digitado vira `<@&id>` (nomes mais longos primeiro). */
export function textToMentions(content: string, serverId: string | null | undefined): string {
  content = textToEmojis(content, serverId);
  if (!serverId) return content;
  const s = get();
  const roles = (s.roles[serverId] ?? []).filter((r) => r.id !== serverId).map((r) => [r.name, `<@&${r.id}>`] as const);
  const users = [...mentionNames(s, serverId)].map(([name, username]) => [name, `@${username}`] as const);
  const all = [...roles, ...users].sort((a, b) => b[0].length - a[0].length);
  if (!all.length) return channelsToMentions(s, serverId, content);
  // Uma passada só, nomes mais longos primeiro, para uma troca não ser trocada de novo.
  const tags = new Map(all.map(([name, tag]) => [name.toLowerCase(), tag]));
  const alt = all.map(([name]) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const out = content.replace(new RegExp(`(^|[^\\w<&])@(${alt})(?![\\p{L}\\p{N}_])`, 'giu'), (m, pre: string, name: string) => {
    const tag = tags.get(name.toLowerCase());
    return tag ? `${pre}${tag}` : m;
  });
  return channelsToMentions(s, serverId, out);
}

/** `#nome-do-canal` digitado vira `<#id>` (só canais de texto do servidor; nomes mais longos primeiro). */
function channelsToMentions(s: LineState, serverId: string, content: string): string {
  if (!content.includes('#')) return content;
  const channels = Object.values(s.channels).filter((c) => c.serverId === serverId && c.type === 'text');
  if (!channels.length) return content;
  const ids = new Map<string, string>();
  for (const c of channels) if (!ids.has(c.name.toLowerCase())) ids.set(c.name.toLowerCase(), c.id);
  const alt = [...ids.keys()]
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  return content.replace(new RegExp(`(^|[^\\w<&#/])#(${alt})(?![\\p{L}\\p{N}_-])`, 'giu'), (m, pre: string, name: string) => {
    const id = ids.get(name.toLowerCase());
    return id ? `${pre}<#${id}>` : m;
  });
}

/** Nome mostrado dentro do servidor: o apelido de lá, senão o nome de exibição. */
export function displayNameIn(s: LineState, serverId: string | null | undefined, userId: string): string {
  const nick = serverId ? s.members[serverId]?.[userId]?.nickname : null;
  return nick || s.users[userId]?.displayName || 'Alguém';
}

/** Perfil visto neste servidor: apelido, foto, banner e bio do servidor por cima do principal. */
export function useServerLook(serverId: string | null | undefined, userId: string) {
  return useLine(
    useShallow((s) => {
      const m = serverId ? s.members[serverId]?.[userId] : undefined;
      return { nickname: m?.nickname ?? null, avatarUrl: m?.profile?.avatarUrl ?? null, bannerUrl: m?.profile?.bannerUrl ?? null, bio: m?.profile?.bio ?? null };
    }),
  );
}

export function useDisplayName(serverId: string | null | undefined, userId: string): string {
  return useLine((s) => displayNameIn(s, serverId, userId));
}

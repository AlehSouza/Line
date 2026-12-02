'use client';

import { hasPerm, Perm, type Attachment, type Channel, type ForumTag, type Message } from '@line/shared';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api, fileUrl } from '@/lib/api';
import { formatMessageTime } from '@/lib/msgtime';
import { actions, channelPermsOf, mentionsToText, useLine, withoutCardCodes } from '@/lib/store';
import { Composer } from './ChatView';
import { MobileBack } from './Mobile';
import { InboxButton } from './Notifications';
import { Avatar, cx, Icons, Select } from './ui';
import { showError } from './Dialogs';

type Sort = 'activity' | 'created';
type Extra = { starter: Message | null; media: Attachment | null };

/** Uma tag do fórum como etiqueta (na lista, no cartão e no topo do post). */
export function TagChip({ tag, on, onClick, small }: { tag: ForumTag; on?: boolean; onClick?: () => void; small?: boolean }) {
  const cls = cx(
    'inline-flex shrink-0 items-center gap-1 rounded-md border font-medium',
    small ? 'px-1.5 py-0.5 text-xs' : 'px-2 py-1 text-sm',
    on ? 'border-accent bg-accent/15 text-fg' : 'border-edge bg-raise text-soft',
    onClick && !on && 'hover:bg-hover hover:text-fg',
  );
  const body = (
    <>
      {tag.emoji && <span>{tag.emoji}</span>}
      <span className="truncate">{tag.name}</span>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className={cls}>
      {body}
    </button>
  ) : (
    <span className={cls}>{body}</span>
  );
}

/** Texto curto do post para o cartão: sem marcações, menções com o nome. */
function excerpt(m: Message | null | undefined, serverId: string | null) {
  if (!m) return '';
  return withoutCardCodes(mentionsToText(m.content, serverId))
    .replace(/<a?:[\w~]+:\d+>/g, '')
    .replace(/[*_~`>|#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Canal fórum: lista de posts (cada um é uma conversa com título e tags), com busca, filtro por tag e ordem. */
export function ForumView({ channel }: { channel: Channel }) {
  const users = useLine((s) => s.users);
  const members = useLine((s) => (channel.serverId ? s.members[channel.serverId] : undefined));
  const openId = useLine((s) => s.threadId);
  const allChannels = useLine((s) => s.channels);
  const canPost = useLine((s) => hasPerm(channelPermsOf(s, channel.id, s.me?.id), Perm.CreateThreads));
  const tags = channel.forumTags ?? [];
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('activity');
  const [filter, setFilter] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [extras, setExtras] = useState<Record<string, Extra>>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    actions.markRead(channel.id);
    setQuery('');
    setFilter([]);
    setCreating(false);
    setExtras({});
    setLoaded(false);
  }, [channel.id]);

  const posts = useMemo(
    () => Object.values(allChannels).filter((c) => c.type === 'thread' && c.parentId === channel.id),
    [allChannels, channel.id],
  );

  // Texto e imagem de cada post vêm do servidor; busca de novo quando entra post novo.
  const idsKey = posts
    .map((p) => p.id)
    .sort()
    .join(',');
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      api
        .forumPosts(channel.id)
        .then((list) => {
          if (!alive) return;
          actions.upsertUsers(list.flatMap((x) => (x.starter ? [x.starter.author] : [])));
          const next: Record<string, Extra> = {};
          for (const x of list) {
            next[x.post.id] = { starter: x.starter, media: x.media };
            if (!useLine.getState().channels[x.post.id]) actions.upsertChannel(x.post);
          }
          setExtras(next);
        })
        .catch(() => {})
        .finally(() => alive && setLoaded(true));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [channel.id, idsKey]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return posts
      .filter((p) => !filter.length || filter.every((t) => p.tagIds?.includes(t)))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || excerpt(extras[p.id]?.starter, channel.serverId).toLowerCase().includes(q))
      .sort((a, b) =>
        sort === 'created' ? b.id.localeCompare(a.id) : (b.lastMessageAt ?? b.id).localeCompare(a.lastMessageAt ?? a.id),
      );
  }, [posts, filter, query, sort, extras, channel.serverId]);

  const toggleFilter = (id: string) => setFilter((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id]));

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-rail px-4 shadow-sm">
        <MobileBack />
        <Icons.Forum size={20} className="text-muted" />
        <h1 className="truncate font-bold">{channel.name}</h1>
        {channel.topic && (
          <>
            <span className="mx-2 h-6 w-px bg-edge max-md:hidden" />
            <p className="truncate text-sm text-muted max-md:hidden">{channel.topic}</p>
          </>
        )}
        <div className="ml-auto flex items-center gap-1">
          {typeof window !== 'undefined' && !window.line?.window && <InboxButton size={20} className="rounded-md p-1.5 text-soft hover:bg-hover" />}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-4xl space-y-3 px-4 py-4">
          <div className="flex items-center gap-2">
            <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-edge bg-rail px-3 focus-within:border-accent">
              <Icons.Search size={16} className="shrink-0 text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar posts"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
              />
              {query && (
                <button type="button" title="Limpar busca" onClick={() => setQuery('')} className="text-muted hover:text-fg">
                  <Icons.X size={16} />
                </button>
              )}
            </div>
            {canPost && (
              <button
                type="button"
                onClick={() => setCreating((v) => !v)}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-on-accent hover:bg-accent-strong"
              >
                <Icons.Plus size={16} />
                <span className="max-sm:hidden">Novo post</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-48 shrink-0">
              <Select
                value={sort}
                onChange={(v) => setSort(v as Sort)}
                options={[
                  { value: 'activity', label: 'Atividade recente' },
                  { value: 'created', label: 'Data de criação' },
                ]}
              />
            </div>
            {tags.map((t) => (
              <TagChip key={t.id} tag={t} on={filter.includes(t.id)} onClick={() => toggleFilter(t.id)} />
            ))}
            {filter.length > 0 && (
              <button type="button" onClick={() => setFilter([])} className="text-sm text-muted hover:text-fg hover:underline">
                Limpar filtro
              </button>
            )}
          </div>

          {creating && <NewPost forum={channel} tags={tags} onDone={() => setCreating(false)} />}

          {visible.map((p) => {
            const extra = extras[p.id];
            const author = extra?.starter?.author ?? (p.ownerId ? users[p.ownerId] : undefined);
            const live = author ? users[author.id] ?? author : undefined;
            const name = live ? members?.[live.id]?.nickname || live.displayName : '';
            const replies = Math.max(0, (p.messageCount ?? 1) - 1);
            const text = excerpt(extra?.starter, channel.serverId);
            const postTags = (p.tagIds ?? []).map((id) => tags.find((t) => t.id === id)).filter((t): t is ForumTag => !!t);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => (openId === p.id ? actions.closeThread() : actions.openThread(p.id))}
                className={cx(
                  'flex w-full gap-3 rounded-xl border p-4 text-left transition-colors',
                  openId === p.id ? 'border-accent bg-raise' : 'border-edge bg-side hover:bg-hover',
                )}
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  {postTags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {postTags.map((t) => (
                        <TagChip key={t.id} tag={t} small />
                      ))}
                    </div>
                  )}
                  <div className="truncate text-base font-bold text-fg">{withoutCardCodes(mentionsToText(p.name, p.serverId))}</div>
                  {text && <p className="line-clamp-2 text-sm text-soft">{text}</p>}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs text-muted">
                    {live && (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Avatar name={name} color={live.avatarColor} src={live.avatarUrl} size={18} />
                        <span className="truncate font-semibold text-soft">{name}</span>
                      </span>
                    )}
                    <span className="flex items-center gap-1">
                      <Icons.Message size={13} />
                      {replies === 1 ? '1 resposta' : `${replies} respostas`}
                    </span>
                    {(p.lastMessageAt ?? extra?.starter?.createdAt) && <span>{formatMessageTime((p.lastMessageAt ?? extra?.starter?.createdAt)!)}</span>}
                  </div>
                </div>
                {extra?.media && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={fileUrl(extra.media.url)} alt="" className="h-20 w-20 shrink-0 rounded-lg object-cover" />
                )}
              </button>
            );
          })}

          {loaded && !visible.length && (
            <div className="flex flex-col items-center gap-2 py-16 text-center">
              <Icons.Forum size={40} className="text-muted" />
              <p className="font-semibold text-fg">{posts.length ? 'Nenhum post encontrado' : 'Nenhum post ainda'}</p>
              <p className="max-w-sm text-sm text-muted">
                {posts.length
                  ? 'Tente outra busca ou tire alguma tag do filtro.'
                  : canPost
                    ? 'Comece o primeiro: dê um título, escolha as tags e escreva o post.'
                    : 'Quando alguém publicar, os posts aparecem aqui.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Novo post: título, tags e o texto (a caixa de sempre, com anexos e emojis). Publica ao enviar. */
function NewPost({ forum, tags, onDone }: { forum: Channel; tags: ForumTag[]; onDone: () => void }) {
  const [title, setTitle] = useState('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [warn, setWarn] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // A caixa de texto puxa o foco ao aparecer: o título vem primeiro.
  useEffect(() => {
    const t = setTimeout(() => titleRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, []);

  // Rascunho: a conversa só nasce quando o post é enviado.
  const draft: Channel = useMemo(
    () => ({
      id: `draft:forum:${forum.id}`,
      type: 'thread',
      serverId: forum.serverId,
      categoryId: null,
      name: title.trim(),
      topic: '',
      position: 0,
      parentId: forum.id,
      threadMessageId: null,
      tagIds,
    }),
    [forum.id, forum.serverId, title, tagIds],
  );

  const toggle = (id: string) => setTagIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : l.length >= 5 ? l : [...l, id]));

  // Sem título não publica: Enter na caixa de texto volta para o título.
  const guard = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !title.trim()) {
      e.preventDefault();
      e.stopPropagation();
      setWarn(true);
      titleRef.current?.focus();
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-accent/60 bg-side p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-soft">Novo post</p>
        <button type="button" title="Cancelar" onClick={onDone} className="rounded-md p-1 text-muted hover:bg-hover hover:text-fg">
          <Icons.X size={18} />
        </button>
      </div>
      <div>
        <input
          ref={titleRef}
          value={title}
          maxLength={100}
          onChange={(e) => {
            setTitle(e.target.value);
            if (e.target.value.trim()) setWarn(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              box.current?.querySelector('textarea')?.focus();
            }
          }}
          placeholder="Título do post"
          className={cx(
            'h-11 w-full rounded-lg border bg-rail px-3 text-base font-semibold outline-none placeholder:font-normal placeholder:text-muted focus:border-accent',
            warn ? 'border-danger' : 'border-edge',
          )}
        />
        {warn && <p className="mt-1 text-xs text-danger">Dê um título ao post antes de publicar.</p>}
      </div>
      {tags.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-bold tracking-wide text-muted uppercase">Tags (até 5)</p>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((t) => (
              <TagChip key={t.id} tag={t} on={tagIds.includes(t.id)} onClick={() => toggle(t.id)} />
            ))}
          </div>
        </div>
      )}
      <div ref={box} className="-mx-4 -mb-4" onKeyDownCapture={guard}>
        <Composer channel={draft} placeholder="Escreva o post…" onSent={onDone} />
      </div>
    </div>
  );
}

/** Topo de um post aberto: as tags dele; quem criou (ou gerencia canais) troca as tags ali mesmo. */
export function PostTagsBar({ post, forum }: { post: Channel; forum: Channel }) {
  const tags = forum.forumTags ?? [];
  const canEdit = useLine(
    (s) => (!!s.me && post.ownerId === s.me.id) || hasPerm(channelPermsOf(s, forum.id, s.me?.id), Perm.ManageChannels),
  );
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setEditing(false), [post.id]);
  const mine = (post.tagIds ?? []).map((id) => tags.find((t) => t.id === id)).filter((t): t is ForumTag => !!t);
  if (!tags.length || (!mine.length && !canEdit)) return null;

  const toggle = async (id: string) => {
    const cur = post.tagIds ?? [];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= 5 ? cur : [...cur, id];
    if (busy || next === cur) return;
    setBusy(true);
    try {
      actions.upsertChannel(await api.updateChannel(post.id, { tagIds: next }));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-rail px-4 py-2">
      {editing
        ? tags.map((t) => <TagChip key={t.id} tag={t} small on={(post.tagIds ?? []).includes(t.id)} onClick={() => void toggle(t.id)} />)
        : mine.map((t) => <TagChip key={t.id} tag={t} small />)}
      {canEdit && (
        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-hover hover:text-fg"
        >
          {editing ? <Icons.Check size={13} /> : <Icons.Tag size={13} />}
          {editing ? 'Pronto' : mine.length ? 'Editar tags' : 'Adicionar tags'}
        </button>
      )}
    </div>
  );
}

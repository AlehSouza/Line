'use client';

import { mobile } from '@/lib/mobile';
import { Fragment, useEffect, useState } from 'react';
import { hasUnseenPatchNote, markPatchNotesSeen } from '@/lib/patchNotes';

import { useShallow } from 'zustand/react/shallow';
import { api } from '@/lib/api';
import { actions, dmTitle, useLine } from '@/lib/store';
import { Avatar, CountBadge, cx, Icons, OfficialTag } from './ui';
import { confirmDialog, showError } from './Dialogs';
import { useIncomingCount } from './FriendsView';
import { isChannelMuted, mentionCount } from '@/lib/notify';
import { openContextMenu } from './ContextMenu';
import { dmNotifyItems, MentionBadge, MutedIcon } from './Notifications';
import { personMenu, pinEntry } from './PersonMenu';
import { isClosed, useDmPrefs } from '@/lib/dmPrefs';
import { VoiceChannelMembers } from './Voice';
import type { Channel } from '@line/shared';

export function DmSidebar() {
  const view = useLine((s) => s.view);
  const me = useLine((s) => s.me);
  const users = useLine((s) => s.users);
  const unread = useLine((s) => s.unread);
  useLine((s) => s.notify);
  useLine((s) => s.mentionCounts);
  const st = useLine.getState();
  const dms = useLine(useShallow((s) => s.dmOrder.map((id) => s.channels[id]!).filter(Boolean)));
  const activeDm = view.kind === 'home' ? view.dmId : null;
  const prefs = useDmPrefs();
  // Fechadas somem até chegar mensagem nova; fixadas vão para o topo; favoritas ficam numa seção própria.
  const visible = dms.filter((dm) => dm.id === activeDm || !isClosed(prefs.closed[dm.id], dm.lastMessageAt));
  const favorites = visible.filter((dm) => prefs.favorites.includes(dm.id));
  const rest = visible.filter((dm) => !prefs.favorites.includes(dm.id));
  const direct = [...rest.filter((dm) => prefs.pinned.includes(dm.id)), ...rest.filter((dm) => !prefs.pinned.includes(dm.id))];
  const pending = useIncomingCount();
  const onNews = view.kind === 'home' && view.page === 'patch-notes';
  const [unseenNews, setUnseenNews] = useState(false);
  useEffect(() => {
    if (onNews) markPatchNotesSeen();
    setUnseenNews(hasUnseenPatchNote());
  }, [onNews]);

  const renderDm = (dm: Channel) => {
    const others = (dm.recipients ?? []).filter((r) => r.id !== me?.id);
    const first = others[0] ? (users[others[0].id] ?? others[0]) : me;
    const isGroup = dm.type === 'group_dm';
    const active = activeDm === dm.id;
    const muted = isChannelMuted(st, dm.id);
    const count = active || muted ? 0 : mentionCount(st, dm.id);
    const bold = !active && !muted && !!unread[dm.id];
    return (
      <Fragment key={dm.id}>
      <div className={cx('group relative', muted && !active && 'opacity-50 hover:opacity-80')} onContextMenu={(e) => openContextMenu(e, !isGroup && others[0] ? personMenu(others[0].id, dm.id) : [pinEntry(dm.id), 'sep', ...dmNotifyItems(dm.id)])}>
        <button
          onClick={() => {
            actions.goHome(dm.id);
            mobile.showMain();
          }}
          className={cx(
            'flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left',
            active ? 'bg-hover text-fg' : bold ? 'text-fg hover:bg-hover' : 'text-muted hover:bg-hover hover:text-soft',
          )}
        >
          {first && (
            <Avatar
              name={isGroup ? dmTitle(dm, me?.id, users) : first.displayName}
              color={isGroup ? '#3a3a42' : first.avatarColor}
              src={isGroup ? null : first.avatarUrl}
              group={isGroup}
              size={32}
              presence={isGroup ? undefined : (users[first.id]?.presence ?? first.presence)}
              ring={active ? 'raise' : 'side'}
            />
          )}
          <span className="min-w-0 flex-1">
            {!isGroup && first && (users[first.id] ?? first).official ? (
              <span className={cx('flex min-w-0 items-center gap-1.5 text-[15px]', bold && 'font-semibold')}>
                <span className="truncate">{dmTitle(dm, me?.id, users)}</span>
                <OfficialTag />
              </span>
            ) : (
              <span className={cx('block truncate text-[15px]', bold && 'font-semibold')}>{dmTitle(dm, me?.id, users)}</span>
            )}
            {isGroup ? (
              <span className="block truncate text-xs text-muted">{dm.recipients?.length} membros</span>
            ) : (
              first &&
              users[first.id]?.customStatus && (
                <span className="block truncate text-xs text-muted">{users[first.id]?.customStatus}</span>
              )
            )}
          </span>
          {muted && <MutedIcon />}
          {!!count && <MentionBadge count={count} />}
          {prefs.pinned.includes(dm.id) && <Icons.Pin size={14} className={cx('shrink-0 text-muted', isGroup && 'group-hover:invisible max-md:invisible')} />}
        </button>
        {isGroup && (
          <button
            title="Sair do grupo"
            onClick={async () => {
              if (await confirmDialog({ title: 'Sair do grupo', message: 'Você deixa de receber as mensagens deste grupo.', confirmLabel: 'Sair', danger: true })) await api.leaveGroup(dm.id).catch(showError);
            }}
            className="absolute top-1/2 right-2 hidden -translate-y-1/2 text-muted group-hover:block hover:text-danger max-md:block"
          >
            <Icons.X size={16} />
          </button>
        )}
      </div>
      {/* Chamada rolando nessa conversa: quem está nela, quem fala, status e "Ao Vivo", igual embaixo de um canal de voz. */}
      <VoiceChannelMembers channelId={dm.id} />
      </Fragment>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 items-center border-b border-rail px-2 shadow-sm">
        <button
          onClick={() => actions.openModal({ kind: 'new-dm' })}
          className="w-full rounded-md bg-rail px-2 py-1.5 text-left text-sm text-muted"
        >
          Iniciar uma conversa
        </button>
      </div>
      <div className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
        <button
          onClick={() => {
            actions.goHome(null);
            mobile.showMain();
          }}
          className={cx(
            'flex w-full items-center gap-3 rounded-md px-2 py-2 font-medium',
            view.kind === 'home' && !activeDm && !view.page ? 'bg-hover text-fg' : 'text-muted hover:bg-hover hover:text-soft',
          )}
        >
          <Icons.Users />
          <span className="flex-1 text-left">Amigos</span>
        </button>
        <button
          onClick={() => {
            actions.goRequests();
            mobile.showMain();
          }}
          className={cx(
            'flex w-full items-center gap-3 rounded-md px-2 py-2 font-medium',
            view.kind === 'home' && view.page === 'requests' ? 'bg-hover text-fg' : 'text-muted hover:bg-hover hover:text-soft',
          )}
        >
          <Icons.Mail />
          <span className="flex-1 truncate text-left">Solicitações</span>
          {pending > 0 && (
            <CountBadge count={pending} />
          )}
        </button>
        <button
          onClick={() => {
            actions.goSaved();
            mobile.showMain();
          }}
          className={cx(
            'flex w-full items-center gap-3 rounded-md px-2 py-2 font-medium',
            view.kind === 'home' && view.page === 'saved' ? 'bg-hover text-fg' : 'text-muted hover:bg-hover hover:text-soft',
          )}
        >
          <Icons.Bookmark />
          <span className="flex-1 truncate text-left">Salvos</span>
        </button>
        <button
          onClick={() => actions.openModal({ kind: 'report' })}
          className="flex w-full items-center gap-3 rounded-md px-2 py-2 font-medium text-muted hover:bg-hover hover:text-soft"
        >
          <Icons.Bug />
          <span className="flex-1 truncate text-left">Reportar</span>
        </button>
        <button
          onClick={() => {
            actions.goPatchNotes();
            mobile.showMain();
          }}
          className={cx(
            'flex w-full items-center gap-3 rounded-md px-2 py-2 font-medium',
            onNews ? 'bg-hover text-fg' : 'text-muted hover:bg-hover hover:text-soft',
          )}
        >
          <Icons.ScrollText />
          <span className="flex-1 truncate text-left">Novidades</span>
          {unseenNews && <span className="rounded-full bg-accent px-1.5 text-[11px] leading-5 font-bold text-on-accent uppercase">Novo</span>}
        </button>

        {favorites.length > 0 && (
          <>
            <div className="px-2 pt-4 pb-1">
              <span className="text-xs font-bold tracking-wide text-muted uppercase">Favoritos</span>
            </div>
            {favorites.map(renderDm)}
          </>
        )}
        <div className="flex items-center justify-between px-2 pt-4 pb-1">
          <span className="text-xs font-bold tracking-wide text-muted uppercase">Mensagens diretas</span>
          <button title="Nova conversa" onClick={() => actions.openModal({ kind: 'new-dm' })} className="text-muted hover:text-fg">
            <Icons.Plus size={16} />
          </button>
        </div>

        {direct.length === 0 && favorites.length === 0 && <p className="px-2 py-2 text-xs text-muted">Nenhuma conversa ainda.</p>}

        {direct.map(renderDm)}
      </div>
    </div>
  );
}

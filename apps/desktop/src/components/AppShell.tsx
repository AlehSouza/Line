'use client';

import { SavedView } from './Saved';
import { ScheduleHost } from './Scheduled';
import { PatchNotesView } from './PatchNotes';
import { totalMentions } from '@/lib/notify';
import { useEffect } from 'react';
import { mobile, useMobile } from '@/lib/mobile';
import { ensureServerLoaded } from '@/lib/session';
import { actions, firstTextChannel, useLine } from '@/lib/store';
import { ChannelSidebar } from './ChannelSidebar';
import { ChatView, MediaThreadsPanel, ThreadPanel, VoiceRatingGate } from './ChatView';
import { ForumView } from './Forum';
import { DiscoverView } from './DiscoverView';
import { DmSidebar } from './DmSidebar';
import { FriendRequestsView, FriendsView } from './FriendsView';
import { MembersDrawer, ServerSidePanel } from './MemberList';
import { DmSidePanel } from './DmSidePanel';
import { Modals } from './Modals';
import { OnboardingHost } from './Onboarding';
import { ServerRail } from './ServerRail';
import { UserPanel } from './UserPanel';
import { cx } from './ui';
import { IncomingCall, MiniStream, VoiceBar, VoiceStage } from './Voice';
import { GameBar } from './GameBar';
import { ActivityChannel } from './Activity';
import { EventReminders, EventsChannel } from './Events';

export function AppShell() {
  const view = useLine((s) => s.view);
  const connection = useLine((s) => s.connection);
  const mediaThreads = useLine((s) => s.mediaThreads);
  const thread = useLine((s) =>
    s.threadId ? s.channels[s.threadId] : s.threadDraft && ((s.view.kind === 'server' && s.view.channelId === s.threadDraft.parentId) || (s.view.kind === 'home' && s.view.page === 'patch-notes')) ? s.threadDraft : undefined,
  );
  const unreadTotal = useLine((s) => totalMentions(s));
  const showBadge = useLine((s) => s.notify.badge !== false);
  const channel = useLine((s) =>
    view.kind === 'server' && view.channelId ? s.channels[view.channelId] : view.kind === 'home' && view.dmId ? s.channels[view.dmId] : undefined,
  );

  useEffect(() => {
    if (view.kind !== 'server') return;
    const { serverId, channelId } = view;
    ensureServerLoaded(serverId)
      .then(() => {
        const s = useLine.getState();
        const valid = channelId && s.channels[channelId];
        if (!valid) {
          const first = firstTextChannel(s, serverId);
          if (first) actions.goServer(serverId, first);
        }
      })
      .catch(() => {});
  }, [view]);

  // No celular, abrir uma conversa (de onde for) mostra o chat em tela cheia.
  const dmId = view.kind === 'home' ? view.dmId : null;
  useEffect(() => {
    if (dmId) mobile.showMain();
  }, [dmId]);
  const pane = useMobile((m) => m.pane);
  const membersOpen = useMobile((m) => m.members);

  useEffect(() => {
    window.line?.setBadge(showBadge ? unreadTotal : 0);
    document.title = unreadTotal ? `(${unreadTotal}) Line` : 'Line';
  }, [unreadTotal, showBadge]);

  const suspended = useLine((s) => view.kind === 'server' && !!s.servers[view.serverId]?.suspended);

  let main;
  if (suspended) main = <SuspendedServer />;
  else if (view.kind === 'discover') main = <DiscoverView />;
  else if (view.kind === 'home' && !view.dmId) main = view.page === 'requests' ? <FriendRequestsView /> : view.page === 'saved' ? <SavedView /> : view.page === 'patch-notes' ? <PatchNotesView /> : <FriendsView />;
  else if (channel?.type === 'voice')
    main = (
      <VoiceRatingGate channel={channel}>
        <VoiceStage channel={channel} />
      </VoiceRatingGate>
    );
  else if (channel?.base === 'activity') main = <ActivityChannel channel={channel} />;
  else if (channel?.base === 'events') main = <EventsChannel channel={channel} />;
  else if (channel?.type === 'forum') main = <ForumView channel={channel} />;
  else if (channel) main = <ChatView channel={channel} />;
  else main = <EmptyServer />;

  return (
    <div className="flex h-full flex-col">
      {connection === 'disconnected' && (
        <div className="bg-sun px-4 py-1 text-center text-xs font-semibold text-rail">
          Sem conexão com o servidor. Tentando reconectar…
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {/* Coluna da esquerda: servidores + canais, com a caixa do usuário embaixo ocupando as duas. */}
        {/* No celular só uma coluna aparece por vez: a lista (pane "nav") ou o conteúdo (pane "main"). */}
        <div
          className={cx('flex w-full shrink-0 flex-col md:w-[312px]', pane === 'main' && 'max-md:hidden')}
          style={{ background: 'linear-gradient(to right, var(--color-rail) 72px, var(--color-side) 72px)' }}
        >
          <div className="flex min-h-0 flex-1">
            <ServerRail />
            <aside className="flex min-w-0 flex-1 flex-col bg-side md:w-60 md:flex-none">
              <div className="min-h-0 flex-1">
                {view.kind === 'server' ? <ChannelSidebar serverId={view.serverId} /> : <DmSidebar />}
              </div>
            </aside>
          </div>
          <div className="m-2 mt-1 rounded-xl border border-edge bg-rail shadow-lg">
            <GameBar />
            <VoiceBar />
            <UserPanel />
          </div>
        </div>
        <main className={cx('glow relative flex min-w-0 flex-1 flex-col bg-main', pane === 'nav' && 'max-md:hidden')}>
          {main}
          <MiniStream viewingChannelId={channel?.id ?? null} />
        </main>
        {thread && (channel?.type === 'text' || channel?.type === 'forum' || (view.kind === 'home' && view.page === 'patch-notes')) ? (
          <ThreadPanel thread={thread} />
        ) : mediaThreads && channel?.type === 'text' && mediaThreads.channelId === channel.id ? (
          <MediaThreadsPanel channelId={mediaThreads.channelId} messageIds={mediaThreads.messageIds} />
        ) : (
          (view.kind === 'server' && channel?.type === 'text' && <ServerSidePanel key={view.serverId} serverId={view.serverId} />) ||
          (view.kind === 'home' && (channel?.type === 'dm' || channel?.type === 'group_dm') && <DmSidePanel channel={channel} />)
        )}
      </div>
      {membersOpen && view.kind === 'server' && channel?.type === 'text' && <MembersDrawer serverId={view.serverId} onClose={mobile.closeMembers} />}
      <Modals />
      <OnboardingHost />
      <ScheduleHost />
      <IncomingCall />
      <EventReminders />
    </div>
  );
}

/** Servidor suspenso pelo Line: nada de mensagens nem voz, só o aviso. */
function SuspendedServer() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="text-4xl font-extrabold text-fg sm:text-5xl">Servidor suspenso.</div>
      <p className="max-w-md text-sm text-muted">
        Este servidor foi suspenso pela equipe do Line. Ninguém pode mandar mensagens nem entrar nos canais de voz enquanto ele estiver suspenso.
      </p>
    </div>
  );
}

function EmptyServer() {
  return (
    <div className="flex flex-1 items-center justify-center text-sm text-muted">
      Escolha um canal na barra lateral.
    </div>
  );
}

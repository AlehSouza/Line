import type {
  Category,
  Channel,
  Friend,
  Member,
  Message,
  NotifySettings,
  Presence,
  Role,
  PublicUser,
  Reminder,
  ScheduledMessage,
  SelfUser,
  Server,
  ServerEvent,
  VoiceSignal,
  VoiceState,
  MusicState,
  QuickPoll,
} from './types';

/** Eventos que o servidor envia para o cliente via WebSocket (Socket.IO). */
/** Jogo de agora na Atividade. */
export interface ActivityGame {
  name: string;
  since: string;
  icon?: string | null;
  cover?: string | null;
  totalSecs?: number | null;
}

export interface ServerToClientEvents {
  /** Jogo de alguém mudou (só chega para quem pode ver). */
  'activity:update': (payload: { userId: string; game: ActivityGame | null }) => void;
  ready: (payload: { user: SelfUser }) => void;
  'message:create': (message: Message) => void;
  'message:update': (message: Message) => void;
  'message:delete': (payload: { id: string; channelId: string }) => void;
  'typing:start': (payload: { channelId: string; userId: string; displayName: string }) => void;
  'presence:update': (payload: { userId: string; presence: Presence; customStatus: string | null }) => void;
  'user:update': (user: PublicUser) => void;
  'self:update': (user: SelfUser) => void;
  /** Configurações de notificação mudaram (em outro aparelho). */
  'notify:settings': (settings: NotifySettings) => void;
  /** Mensagem salva/removida dos Salvos (em qualquer aparelho meu). */
  'saved:update': (p: { messageId: string; saved: boolean }) => void;
  /** Mensagem agendada criada/alterada (item) ou enviada/cancelada (removed), em qualquer aparelho meu. */
  'scheduled:update': (p: { item?: ScheduledMessage; removed?: string }) => void;
  /** A agendada venceu mas não deu para enviar (perdeu acesso, bloqueio...). */
  'scheduled:failed': (p: { item: ScheduledMessage; reason: string }) => void;
  /** Lembrete criado/adiado (item) ou concluído (removed). */
  'reminder:update': (p: { item?: Reminder; removed?: string }) => void;
  /** Chegou a hora de um lembrete. */
  'reminder:fire': (reminder: Reminder) => void;
  /** Lembretes vistos em outro aparelho. */
  'reminder:seen': (p: { ids: string[] }) => void;
  /** Canal marcado como lido (em qualquer aparelho meu). */
  'read:ack': (p: { channelId: string; messageId: string }) => void;
  'server:create': (server: Server) => void;
  'server:update': (server: Server) => void;
  'server:delete': (payload: { id: string }) => void;
  'member:add': (member: Member) => void;
  'member:remove': (payload: { serverId: string; userId: string }) => void;
  /** Cargos de um membro mudaram. */
  'member:update': (member: Member) => void;
  /** Lista completa de cargos do servidor (criou, editou, excluiu ou reordenou). */
  'roles:update': (payload: { serverId: string; roles: Role[] }) => void;
  'channel:create': (channel: Channel) => void;
  'channel:update': (channel: Channel) => void;
  'channel:delete': (payload: { id: string; serverId: string | null }) => void;
  'category:create': (category: Category) => void;
  'category:update': (category: Category) => void;
  'category:delete': (payload: { id: string; serverId: string }) => void;
  'event:update': (event: ServerEvent) => void;
  'event:delete': (payload: { id: string; channelId: string }) => void;
  /** Lembrete para quem marcou "Vou": 15 minutos antes ('soon') e na hora ('start'). */
  'event:remind': (payload: EventReminder) => void;
  'friend:update': (friend: Friend) => void;
  'friend:remove': (payload: { userId: string }) => void;
  /** Todos os estados de voz que você pode ver (enviado ao conectar). */
  'voice:snapshot': (states: VoiceState[]) => void;
  /** Alguém entrou, mudou o estado ou saiu (state = null) de um canal de voz. */
  'voice:update': (payload: { userId: string; channelId: string; state: VoiceState | null }) => void;
  'voice:signal': (payload: { from: string; signal: VoiceSignal }) => void;
  /** Você foi desconectado da voz (ex.: entrou em outro canal por outra janela). */
  'voice:kicked': (payload: { channelId: string }) => void;
  /** Status temporário dos canais de voz que você pode ver (enviado ao conectar). */
  'voice:statuses': (statuses: Record<string, string>) => void;
  /** Status de um canal de voz mudou (null = sumiu, ex.: todos saíram). */
  'voice:status': (payload: { channelId: string; status: string | null }) => void;
  /** Um moderador te moveu para outro canal de voz. */
  'voice:move': (payload: { channelId: string }) => void;
  /** Alguém recusou a ligação no privado. */
  'voice:declined': (payload: { channelId: string; userId: string }) => void;
  /** Alguém do meu canal de voz tocou um efeito sonoro do painel. */
  'voice:sound': (payload: {
    userId: string;
    channelId: string;
    sound: { id: string; name: string; emoji: string; volume: number; url: string; serverId: string; duration: number };
  }) => void;
  /** Os sons do painel de efeitos sonoros de um servidor mudaram. */
  'sounds:update': (payload: { serverId: string }) => void;
  /** Os emojis personalizados de um servidor mudaram. */
  'emojis:update': (payload: { serverId: string }) => void;
  'stickers:update': (payload: { serverId: string }) => void;
  /** Bot de música: estado de cada canal de voz que você vê (ao conectar). */
  'music:snapshot': (states: MusicState[]) => void;
  /** Estado do bot de música de um canal mudou (null = parou). */
  'music:state': (payload: { channelId: string; state: MusicState | null }) => void;
  /** Enquetes rápidas das chamadas que você vê (ao conectar). */
  'voicepoll:snapshot': (polls: QuickPoll[]) => void;
  /** Enquete rápida de uma chamada mudou (null = sumiu, ex.: a chamada esvaziou). */
  'voicepoll:state': (payload: { channelId: string; poll: QuickPoll | null }) => void;
}

export type VoiceJoinResult = { ok: true; peers: VoiceState[] } | { ok: false; error: string };

/** Eventos que o cliente envia para o servidor. */
export interface EventReminder {
  kind: 'soon' | 'start';
  event: ServerEvent;
  serverName: string;
  voiceChannelName: string | null;
  at: string;
}

export interface ClientToServerEvents {
  'typing:start': (payload: { channelId: string }) => void;
  'news:watch': (payload: { channelId: string }) => void;
  'news:unwatch': (payload: { channelId: string }) => void;
  'presence:activity': (payload: { idle: boolean }) => void;
  /** Jogo aberto agora (app do Windows) ou null. */
  'presence:game': (payload: { name: string; icon?: string } | null) => void;
  'voice:join': (payload: { channelId: string; muted?: boolean; deafened?: boolean }, ack: (res: VoiceJoinResult) => void) => void;
  'voice:leave': () => void;
  'voice:state': (patch: Partial<Pick<VoiceState, 'muted' | 'deafened' | 'cameraStreamId' | 'screenStreamId'>>) => void;
  'voice:signal': (payload: { to: string; signal: VoiceSignal }) => void;
  /** Define o status do canal de voz em que você está ('' limpa). */
  'voice:status': (payload: { channelId: string; status: string }) => void;
  /** Moderação de voz (dono do servidor, por enquanto). */
  'voice:moderate': (payload: VoiceModeration) => void;
  /** Pede de novo quem está em cada canal de voz e os status dos canais. */
  /** Toca um efeito sonoro para todos do canal (só desmutado). */
  'voice:sound': (payload: { soundId: string }) => void;
  /** Recusa a ligação de uma conversa no privado (quem liga para de chamar). */
  'voice:decline': (payload: { channelId: string }) => void;
  /**
   * Canal palco: levantar/abaixar a mão (eu), subir alguém ao palco (quem modera) ou descer do palco
   * (eu mesmo, ou quem modera). Sem userId vale para mim.
   */
  'voice:stage': (payload: { action: 'raise' | 'lower' | 'invite' | 'remove'; userId?: string }) => void;
  'voice:sync': (ack: (res: { states: VoiceState[]; statuses: Record<string, string> }) => void) => void;
  /** Controles do bot de música: quem deu o /play manda direto, os outros votam. */
  'music:control': (payload: MusicControl) => void;
  /** O player de quem está ouvindo avisa que a faixa acabou, deu erro ou qual a duração. */
  'music:report': (payload: { channelId: string; uid: string; kind: 'ended' | 'error' | 'duration'; duration?: number }) => void;
  'music:sync': (ack: (states: MusicState[]) => void) => void;
  /** Lança uma enquete rápida na chamada em que você está. */
  'voicepoll:start': (
    payload: { question: string; options: string[]; seconds: number },
    ack: (res: { ok: true } | { ok: false; error: string }) => void,
  ) => void;
  /** Vota (de novo na mesma opção tira o voto). */
  'voicepoll:vote': (payload: { pollId: string; option: number }) => void;
  /** Quem lançou encerra antes do tempo. */
  'voicepoll:end': (payload: { pollId: string }) => void;
}

export type MusicControl =
  | { channelId: string; action: 'skip' | 'prev' | 'pause' | 'stop' }
  | { channelId: string; action: 'jump'; index: number }
  | { channelId: string; action: 'remove'; uid: string }
  | { channelId: string; action: 'move'; uid: string; to: number };

export type VoiceModeration =
  | { userId: string; action: 'mute' | 'deafen'; value: boolean }
  | { userId: string; action: 'disconnect' }
  | { userId: string; action: 'move'; channelId: string };

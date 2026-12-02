/** Status que o usuário escolhe. "invisible" aparece como offline para os outros. */
export type UserStatus = 'online' | 'idle' | 'dnd' | 'invisible';
/** Presença que os outros enxergam. */
export type Presence = 'online' | 'idle' | 'dnd' | 'offline';

export type ChannelType = 'text' | 'voice' | 'forum' | 'dm' | 'group_dm' | 'thread';

/** Tag que os posts de um canal fórum podem usar. */
export interface ForumTag {
  id: string;
  name: string;
  emoji?: string | null;
}

/** Como a música do agente entra e sai. Campo ausente = padrão (tudo ligado, transição de 6 s). */
export interface BotAudio {
  /** Começa subindo o volume e termina baixando. */
  fade: boolean;
  /** Mistura o fim de uma música com o começo da próxima. */
  crossfade: boolean;
  /** 6 a 12 segundos. */
  crossfadeSecs: number;
  /** Abaixa a música enquanto alguém fala na chamada. */
  duck: boolean;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  bio: string;
  customStatus: string | null;
  presence: Presence;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  pronouns?: string;
  thought?: string | null;
  /** Bot (ex.: o bot de música do servidor). */
  bot?: boolean;
  /** Tag de servidor que a pessoa exibe ao lado do nome. */
  tag?: { serverId: string; text: string; icon?: string | null; iconUrl?: string | null; style?: TagStyle | null } | null;
  /** Só para bots: cor do nome, cor da etiqueta, texto dela ("BOT" ou "B") e cor do anel de fala. */
  botStyle?: { nameColor: string | null; tagColor: string | null; tagText: 'BOT' | 'B'; ringColor?: string | null; nowPlaying?: string | null; commandNotes?: Record<string, string>; audio?: Partial<BotAudio> };
  /** Estilo do nome exibido (fonte, efeito e cores). */
  nameStyle?: NameStyle | null;
  /** Conta oficial do Line: só manda avisos, com selo, e ninguém responde. */
  official?: boolean;
}

export type NameFont =
  | 'default' | 'fredoka' | 'bungee' | 'lobster' | 'righteous' | 'playfair'
  | 'mono' | 'orbitron' | 'gothic' | 'pacifico' | 'pixel' | 'caveat';
export type NameEffect = 'solid' | 'gradient' | 'neon' | 'draw' | 'pop' | 'gummy' | 'prism';

/** Fundo da chamada de um canal de voz: imagem, cor por cima e quanto dessa cor aparece. */
export interface ChannelLook {
  /** Caminho de um anexo enviado (/api/attachments/...). */
  image?: string | null;
  /** Cor da sobreposição (#rrggbb). */
  color?: string | null;
  /** Intensidade da sobreposição, de 0 a 100. */
  opacity?: number;
}

export interface CallLook {
  /** Fundo: cor sólida ou imagem; sem = o tom tirado da foto. */
  bg?: 'color' | 'image' | null;
  color?: string | null;
  /** Caminho de um anexo enviado (/api/attachments/...). */
  image?: string | null;
  /** Cor da borda; sem = sem borda. */
  border?: string | null;
  /** Cor da borda em volta da foto; sem = sem borda. */
  ring?: string | null;
}

export interface NameStyle {
  font: NameFont;
  effect: NameEffect;
  /** Cores em #rrggbb (1 a 6, conforme o efeito). */
  colors: string[];
  /** Direção do degradê quando há mais de uma cor: h (padrão) ou v (padrão do gummy). */
  dir?: 'h' | 'v';
  /** Degradê parado ou correndo em onda (padrão: onda só no prism); pulse = neon piscando. */
  motion?: 'static' | 'wave' | 'pulse';
  /** Velocidade da onda (padrão: medium). */
  speed?: 'slow' | 'medium' | 'fast';
}

/** Música favorita do perfil (vídeo do YouTube). */
export interface FavoriteSong {
  videoId: string;
  title: string;
  author: string;
}

/** Jogo do perfil (capa da IGDB quando houver). */
export interface ProfileGame {
  name: string;
  cover?: string | null;
}

export type ConnectionType =
  | 'twitch' | 'youtube' | 'steam' | 'spotify' | 'instagram' | 'x' | 'github' | 'tiktok'
  | 'xbox' | 'playstation' | 'epic' | 'riot' | 'battlenet' | 'site';

export interface ProfileConnection {
  type: ConnectionType;
  name: string;
}

/** O que o modal de perfil mostra além do PublicUser (GET /users/{id}/profile). */
export interface UserProfile {
  createdAt: string;
  /** Entrada no servidor aberto (se for membro). */
  joinedAt: string | null;
  friendsSince: string | null;
  note: string;
  ignored: boolean;
  favoriteGame: ProfileGame | null;
  likedGames: ProfileGame[];
  favoriteSong?: FavoriteSong | null;
  /** Degradê do cartão do perfil (cima, baixo); sem = cor do perfil. */
  cardColors?: string[] | null;
  /** Visual do quadro da pessoa na chamada (sempre meio transparente, por trás da foto). */
  callLook?: CallLook | null;
  connections: ProfileConnection[];
  playing: { name: string; since: string } | null;
  activity: { name: string; icon?: string | null; cover?: string | null; lastPlayed: string; totalSecs: number }[];
}

/** Aparência da tag do servidor (tudo opcional; vazio = padrão). */
/** Uma cor da tag: "#rrggbb", "transparent" (não vale no texto) ou 2 a 4 cores em degradê. */
export type TagPaint = string | string[];

export interface TagStyle {
  bg?: TagPaint;
  fg?: TagPaint;
  border?: TagPaint;
  iconColor?: TagPaint;
  iconStyle?: 'outline' | 'solid';
  /** Cantos da tag: arredondados (padrão) ou quadrados. */
  shape?: 'rounded' | 'square';
  /** Direção dos degradês (padrão h). */
  dir?: 'h' | 'v';
  /** Degradês parados ou correndo em onda (padrão static); pulse = texto neon piscando. */
  motion?: 'static' | 'wave' | 'pulse';
  speed?: 'slow' | 'medium' | 'fast';
  /** Fonte e efeito do texto (os mesmos do estilo do nome exibido). */
  font?: NameFont;
  effect?: NameEffect;
  /** Orientação, movimento e velocidade de cada parte; a parte sem isso usa dir/motion/speed acima. */
  anim?: Partial<Record<TagPart, TagAnim>>;
}

export type TagPart = 'bg' | 'fg' | 'border' | 'iconColor';

export interface TagAnim {
  dir?: 'h' | 'v';
  /** pulse = neon piscando (só no texto). */
  motion?: 'static' | 'wave' | 'pulse';
  speed?: 'slow' | 'medium' | 'fast';
}

/** Uma faixa na fila do bot de música. */
export interface MusicTrack {
  uid: string;
  videoId: string;
  title: string;
  author: string;
  /** Segundos (null = ainda não se sabe). */
  duration: number | null;
  addedBy: string;
}

/** Estado do bot de música num canal de voz. */
export interface MusicState {
  serverId: string;
  channelId: string;
  textChannelId: string;
  /** Quem deu o primeiro /play: controla tudo sem votação. */
  djId: string;
  /** Usuário do agente que toca aqui. */
  botId?: string;
  /** Perfil do agente, só na chamada privada (lá ele não é membro de servidor). */
  bot?: PublicUser;
  tracks: MusicTrack[];
  index: number;
  paused: boolean;
  /** Posição da faixa atual quando o servidor mandou o estado. */
  positionMs: number;
  votes: Partial<Record<'skip' | 'prev' | 'pause', string[]>>;
  listeners: number;
  needed: number;
}

export interface SelfUser extends PublicUser {
  status: UserStatus;
  /** Até quando o status vale (ISO); null = para sempre. */
  statusUntil?: string | null;
  createdAt: string;
  email?: string | null;
  /** false em conta criada pelo Google que ainda não definiu senha. */
  hasPassword?: boolean;
  /** O email foi confirmado (link do email, código ou Google). */
  emailVerified?: boolean;
  /** Data de nascimento (AAAA-MM-DD); libera mídias +18 a partir dos 18 anos. */
  birthDate?: string | null;
  /** Mídias +18 aparecem atrás de um aviso até clicar (padrão: ligado). */
  blurSensitive?: boolean;
}

export interface Server {
  id: string;
  name: string;
  description: string;
  iconColor: string;
  /** Tag de identificação do servidor (até 4 caracteres); vazia = sem tag. */
  tag?: string;
  /** Ícone da tag: '' = foto do servidor; senão o nome de um ícone do Lucide. */
  tagIcon?: string;
  /** Cores da tag e estilo do ícone. */
  tagStyle?: TagStyle | null;
  /** Imagem do ícone (squircle da barra lateral); sem ela mostra as iniciais. */
  iconUrl?: string | null;
  /** Banner fixo no topo da lista de canais. */
  bannerUrl?: string | null;
  ownerId: string;
  isPublic: boolean;
  inviteCode: string;
  memberCount: number;
  createdAt: string;
  /** Suspenso pela equipe do Line: sem mensagens nem voz, só o aviso "Servidor suspenso.". */
  suspended?: boolean;
  /** Estrelinha de dono ao lado do nome do dono (padrão: sim). */
  showOwnerBadge?: boolean;
  /** Rigor da detecção automática de +18 nas mídias (padrão moderate). */
  nsfwLevel?: 'none' | 'light' | 'moderate' | 'high';
  /** Classificação indicativa; null = sem classificação (servidores antigos). */
  rating?: Rating | null;
}

/** Classificação indicativa no estilo brasileiro. 18 = conteúdo sensível. */
export type Rating = 'L' | '10' | '12' | '14' | '16' | '18';

export interface Category {
  id: string;
  serverId: string;
  name: string;
  position: number;
  /** Exclusiva de cargos: só eles (e dono/admin) veem a categoria e os canais dela. */
  isPrivate?: boolean;
  /** Categoria base "Notas e Atualizações". */
  base?: boolean;
}

export type RsvpStatus = 'going' | 'maybe' | 'no';

/** Evento do canal base "Eventos". Datas em ISO (UTC). */
export interface ServerEvent {
  id: string;
  serverId: string;
  channelId: string;
  creatorId: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string | null;
  location: string;
  voiceChannelId: string | null;
  game: string;
  createdAt: string;
  rsvps: { userId: string; status: RsvpStatus; at: string }[];
}

/** 'news': canal de comentários de uma nota das Novidades (fora de servidor). */
export type BaseChannelKind = 'rules' | 'announcements' | 'events' | 'activity' | 'news';

export interface Channel {
  id: string;
  type: ChannelType;
  /** Canal +18: aviso de conteúdo sensível na primeira entrada, só para 18 anos ou mais. */
  nsfw?: boolean;
  /** Classificação indicativa do canal; null = segue o servidor. */
  rating?: Rating | null;
  serverId: string | null;
  categoryId: string | null;
  name: string;
  topic: string;
  position: number;
  /** Canal privado: só o dono do servidor e os membros escolhidos enxergam. */
  isPrivate?: boolean;
  /** Canal privado: pessoas e cargos que enxergam. */
  memberIds?: string[];
  roleIds?: string[];
  /** Só quem está em interactMemberIds / interactRoleIds manda mensagem (texto) ou fala (voz). */
  interactRestricted?: boolean;
  /** Canal base de Notas e Atualizações. */
  base?: BaseChannelKind;
  interactMemberIds?: string[];
  interactRoleIds?: string[];
  /** Só canal de voz: fundo da área da chamada, igual para todos. */
  look?: ChannelLook | null;
  /** Só canal de voz: máximo de pessoas conectadas; ausente ou 0 = sem limite. */
  userLimit?: number;
  /** Só canal de voz: canal palco (só quem está no palco fala; a plateia ouve e levanta a mão). */
  stage?: boolean;
  /** Só para dm / group_dm. */
  recipients?: PublicUser[];
  /** Dono da DM em grupo ou quem criou a thread. */
  ownerId?: string | null;
  lastMessageAt?: string | null;
  /** Só para threads: canal de texto onde a thread nasceu. */
  parentId?: string;
  /** Só para threads: mensagem que abriu a thread (null se foi criada solta). */
  threadMessageId?: string | null;
  /** Thread aberta numa mídia específica da mensagem (resposta pelo visualizador). */
  threadAttachmentId?: string | null;
  /** Só para threads. */
  messageCount?: number;
  /** Só canal fórum: as tags que os posts podem usar. */
  forumTags?: ForumTag[];
  /** Só post de fórum: as tags escolhidas. */
  tagIds?: string[];
}

/** Post do fórum na lista: a conversa, a primeira mensagem e a primeira imagem dela. */
export interface ForumPost {
  post: Channel;
  starter: Message | null;
  media: Attachment | null;
}

export interface Attachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  /** Caminho relativo ao servidor, ex.: /api/attachments/abc/foto.png */
  url: string;
  /** Fica borrado até clicar. */
  spoiler?: boolean;
  /** +18: só aparece para quem informou ter 18 anos ou mais. */
  nsfw?: boolean;
  /** +18 confirmado no painel admin. */
  nsfwLocked?: boolean;
  /** Reações só nesta mídia (visualizador de imagens). */
  reactions?: Reaction[];
  /** Tamanho real da imagem/vídeo em pixels (anexos antigos não têm). */
  width?: number;
  height?: number;
  /** Prévia borrada minúscula (data URL) feita pelo servidor, para mídia coberta. */
  preview?: string;
}

export interface ThreadSummary {
  id: string;
  name: string;
  messageCount: number;
  lastMessageAt: string | null;
  participantIds?: string[];
  participantCount?: number;
  /** Mídia da mensagem a que a thread responde (thread por imagem). */
  attachmentId?: string;
}

export interface Member {
  serverId: string;
  user: PublicUser;
  nickname: string | null;
  joinedAt: string;
  /** Cargos da pessoa (sem o @everyone). */
  roleIds: string[];
  /** Perfil por servidor: só o que a pessoa trocou neste servidor. */
  profile?: { avatarUrl?: string; bannerUrl?: string; bio?: string } | null;
}

export interface Role {
  /** O @everyone tem o mesmo id do servidor. */
  id: string;
  serverId: string;
  name: string;
  color: string | null;
  permissions: number;
  /** Maior = mais alto. O @everyone fica em 0. */
  position: number;
  mentionable: boolean;
  /** Aparece numa seção própria na lista de membros. */
  hoist?: boolean;
  memberCount: number;
}

export interface Message {
  id: string;
  channelId: string;
  author: PublicUser;
  content: string;
  createdAt: string;
  editedAt: string | null;
  attachments: Attachment[];
  /** Thread aberta a partir desta mensagem. */
  thread: ThreadSummary | null;
  /** Todas as threads da mensagem: a da mensagem inteira e as de cada mídia (servidor novo). */
  threads?: ThreadSummary[];
  poll?: Poll | null;
  /** @everyone/@here que vale (quem mandou tinha permissão). */
  mentionEveryone?: boolean;
  /** Cargos mencionados (`<@&id>` no texto) que valem. */
  mentionRoleIds?: string[];
  /** Reações agrupadas por emoji, na ordem em que apareceram. */
  reactions?: Reaction[];
  /** Recursos que o app precisa conhecer para mostrar a mensagem (ver `CLIENT_FEATURES`). */
  requires?: string[];
  /** Fixada no canal: desde quando, até quando (null = sempre) e por quem. */
  pinnedAt?: string | null;
  pinnedUntil?: string | null;
  pinnedBy?: string | null;
  /** Excluída, mas mantida porque a thread dela tem respostas. */
  deleted?: boolean;
  /** Encaminhada: id do canal de onde a mensagem original veio. */
  forwardedFrom?: string | null;
}

/** Item da aba Salvos. `message` vem null quando ela foi apagada (ou o canal sumiu pra mim). */
export interface SavedMessage {
  messageId: string;
  channelId: string;
  savedAt: string;
  message: Message | null;
  channelName: string | null;
  serverId: string | null;
  serverName: string | null;
}

/** Mensagem escrita agora que sai sozinha na hora marcada (só quem agendou vê). */
export interface ScheduledMessage {
  id: string;
  userId: string;
  channelId: string;
  content: string;
  sendAt: string;
  createdAt: string;
}

/** "Me lembre dessa mensagem": avisa na hora marcada (fired) até a pessoa concluir. */
export interface Reminder {
  id: string;
  messageId: string;
  channelId: string;
  remindAt: string;
  createdAt: string;
  fired: boolean;
  seen: boolean;
  message: Message | null;
  channelName: string | null;
  serverId: string | null;
  serverName: string | null;
}

export interface Reaction {
  emoji: string;
  /** Quem reagiu, na ordem em que reagiu. */
  userIds: string[];
}

export type FriendState = 'friends' | 'incoming' | 'outgoing' | 'blocked';

export interface Friend {
  user: PublicUser;
  state: FriendState;
  since: string;
}

export interface ServerDetail {
  server: Server;
  categories: Category[];
  channels: Channel[];
  members: Member[];
  roles: Role[];
}

export interface AuthResponse {
  token: string;
  user: SelfUser;
}

export interface ApiError {
  error: string;
  message: string;
}

/** Estado de alguém conectado a um canal de voz (ou chamada de DM). */
export interface VoiceState {
  userId: string;
  channelId: string;
  /** Canal de servidor; null em chamadas de DM. */
  serverId: string | null;
  muted: boolean;
  deafened: boolean;
  /** id do MediaStream da câmera (null = câmera desligada). */
  cameraStreamId: string | null;
  /** id do MediaStream da tela compartilhada (null = sem compartilhamento). */
  screenStreamId: string | null;
  /** Silenciado / com áudio desativado por um moderador do servidor. */
  serverMuted?: boolean;
  serverDeafened?: boolean;
  joinedAt: string;
  /** Canal palco: está no palco (fala). Fora dele fica na plateia, só ouvindo. */
  onStage?: boolean;
  /** Canal palco: quando levantou a mão (null = mão abaixada). */
  handRaisedAt?: string | null;
}

/** Jogo que está sendo transmitido (nome e ícone em data URL), quando a fonte é a janela de um jogo. */
export interface ScreenGame {
  name: string;
  icon?: string;
}

/** Mensagem de sinalização WebRTC repassada pelo servidor entre dois participantes. */
export type VoiceSignal =
  | { type: 'description'; description: { type: 'offer' | 'answer' | 'pranswer' | 'rollback'; sdp?: string } }
  | { type: 'candidate'; candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null } | null }
  /** Quem assiste avisa quem transmite: só quem pediu recebe o vídeo e o som da tela. */
  | { type: 'watch'; on: boolean }
  /** Miniatura estática (JPEG em data URL, pequena) da tela de quem transmite, para quem ainda não assiste. */
  | { type: 'thumb'; data: string; game?: ScreenGame }
  /** Quem transmite conta a todos do canal quem está assistindo à tela agora. */
  | { type: 'viewers'; ids: string[] }
  /** Quem transmite manda a cada 2 s um resumo do próprio envio (para o painel de estatísticas de quem assiste). */
  | { type: 'senderStats'; stats: SenderSummary }
  /** Não estou recebendo o seu vídeo: confira o que você manda e negocie de novo (hard = refaça a conexão). */
  | { type: 'resync'; screen?: boolean; hard?: boolean }
  /** Refiz a conexão com você do zero: descarte a sua, a oferta nova vem em seguida. */
  | { type: 'reset' };

/** Resumo do envio da tela, do lado de quem transmite. */
export interface SenderSummary {
  /** Quadros por segundo que a captura entrega e que o codificador manda. */
  srcFps: number;
  fps: number;
  width: number;
  height: number;
  kbps: number;
  capKbps: number;
  bweKbps: number;
  encoder: string;
  hw: boolean;
  /** none, bandwidth, cpu ou other. */
  limit: string;
  encodeMs: number | null;
  qp: number | null;
  /** Captura nativa do app ou do navegador. */
  capture: string | null;
  /** Codecs que a placa de vídeo de quem transmite diz codificar. */
  placa?: string[];
}

export interface PollOption {
  id: string;
  text: string;
  voterIds: string[];
}

/** Enquete rápida da chamada (fica só enquanto a chamada existe). */
export interface QuickPoll {
  id: string;
  channelId: string;
  createdBy: string;
  question: string;
  options: string[];
  /** Quem votou em qual opção (índice). */
  votes: Record<string, number>;
  durationSecs: number;
  /** Quanto faltava quando o servidor mandou (o app conta pelo próprio relógio). */
  remainingMs: number;
  ended: boolean;
}

export interface Poll {
  question: string;
  multi: boolean;
  options: PollOption[];
  /** Até quando dá para votar (sem prazo = null; enquetes antigas não têm o campo). */
  endsAt?: string | null;
  /** O prazo já tinha passado quando o servidor mandou. */
  ended?: boolean;
}

// ---------- notificações (igual ao Discord) ----------

/** Quando notificar: todas as mensagens, só @menções ou nada. */
export type NotifyLevel = 'all' | 'mentions' | 'nothing';

/** Ajuste de um canal (ou DM): silenciar com duração e nível próprio (sem = usa o do servidor). */
export interface ChannelNotify {
  level?: NotifyLevel;
  muted?: boolean;
  /** Até quando fica silenciado (ISO); null/sem = até reativar. */
  muteUntil?: string | null;
}

export interface ServerNotify extends ChannelNotify {
  /** Não conta @everyone/@here como menção. */
  suppressEveryone?: boolean;
  /** Não conta menções de cargo. */
  suppressRoles?: boolean;
  /** Esconde canais silenciados da lista. */
  hideMuted?: boolean;
}

/** Configurações de notificação da pessoa (o servidor só guarda; quem interpreta é o app). */
export interface NotifySettings {
  /** Notificações na área de trabalho (padrão: sim). */
  desktop?: boolean;
  /** Sons de notificação (padrão: sim). */
  sounds?: boolean;
  /** Número de não lidas no ícone da barra de tarefas (padrão: sim). */
  badge?: boolean;
  /** Piscar a barra de tarefas (padrão: sim). */
  flash?: boolean;
  /** Mostrar o texto da mensagem na notificação (padrão: sim). */
  preview?: boolean;
  /** Mostrar a foto de quem mandou na notificação (padrão: sim). */
  avatar?: boolean;
  /** Caixa "Digite uma resposta" na notificação do Windows (padrão: sim). */
  quickReply?: boolean;
  /** Notificar novas solicitações de amizade (padrão: sim). */
  friendRequests?: boolean;
  servers?: Record<string, ServerNotify>;
  channels?: Record<string, ChannelNotify>;
}

/** Até onde li um canal e quantas menções não lidas ele tem. */
export interface ReadState {
  channelId: string;
  /** Servidor do canal (null = DM). */
  serverId: string | null;
  /** Canal pai (threads). */
  parentId: string | null;
  lastMessageId: string;
  lastReadId: string;
  /** Menções diretas (@eu) ou mensagens de DM. */
  mentions: number;
  everyoneMentions: number;
  roleMentions: number;
}

/** Som do painel de efeitos sonoros de um servidor (WAV de até 5 s). */
export interface Sound {
  id: string;
  serverId: string;
  name: string;
  emoji: string;
  /** 0 a 1. */
  volume: number;
  duration: number;
  /** Quantas vezes já tocou (os mais tocados aparecem primeiro). */
  plays: number;
  url: string;
  userId: string | null;
  user: PublicUser | null;
  createdAt: string;
}

/** Emoji personalizado de um servidor (`<:nome:id>` nas mensagens e reações). */
export interface CustomEmoji {
  id: string;
  serverId: string;
  name: string;
  url: string;
  animated: boolean;
  /** Som curto que toca quando alguém clica no emoji. */
  soundUrl: string | null;
  userId?: string | null;
  user?: PublicUser | null;
  createdAt?: string;
}

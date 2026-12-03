/**
 * Servidor de mídia para transmissões em chamadas grandes.
 *
 * Na malha P2P quem transmite codifica e manda uma cópia da tela para cada pessoa que assiste: com
 * 3 ou mais pessoas, o upload e o processador de quem transmite viram o gargalo. Aqui a tela sobe
 * uma vez só para o servidor de mídia (LiveKit, no useline.tech), que repassa para quem assiste.
 * Voz e câmera continuam pela malha P2P (voice.ts); este arquivo só cuida da tela.
 *
 * A sala é o próprio canal de voz e o servidor do Line só dá acesso a quem está nele agora.
 * Se o servidor de mídia não estiver ligado, quem transmite continua pela malha P2P.
 */
import {
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  VideoPreset,
} from 'livekit-client';
import { api } from './api';

/** Prefixo do screenStreamId de uma tela que vai pelo servidor de mídia. */
export const SFU_PREFIX = 'sfu:';
export const isSfuStream = (id: string | null | undefined): id is string => !!id && id.startsWith(SFU_PREFIX);

export interface SfuHooks {
  /** Chave (screenStreamId) atual da tela de `userId`, se ela vai pelo servidor de mídia. */
  keyFor(userId: string): string | null;
  /** Quero ver a tela de `userId`? */
  wants(userId: string): boolean;
  /** Tela de `userId` chegou (ou mudou de trilha); null = parou de chegar (`prev` era o stream dela). */
  onStream(userId: string, key: string, stream: MediaStream | null, prev?: MediaStream): void;
  /** Servidores ICE (TURN do Line), para quem está atrás de rede fechada. */
  iceServers(): Promise<RTCIceServer[]>;
}

let hooks: SfuHooks | null = null;
let room: Room | null = null;
let roomChannel: string | null = null;
let connecting: Promise<Room | null> | null = null;
/** Servidor de mídia desligado/fora do ar: não tenta de novo antes disso (ms). */
let offUntil = 0;
const OFF_RETRY_MS = 60_000;

/** Streams que montei para cada pessoa que transmite (vídeo + som da tela). */
const remote = new Map<string, { key: string; stream: MediaStream }>();

/** Minhas publicações (tela que estou transmitindo). */
let myVideo: LocalTrackPublication | null = null;
let myAudio: LocalTrackPublication | null = null;

export function setSfuHooks(h: SfuHooks) {
  hooks = h;
}

const isScreenSource = (s: Track.Source) => s === Track.Source.ScreenShare || s === Track.Source.ScreenShareAudio;

/** Entra (uma vez só) na sala do canal. null = servidor de mídia indisponível. */
async function ensureRoom(channelId: string): Promise<Room | null> {
  if (room && roomChannel === channelId && room.state !== 'disconnected') return room;
  if (connecting && roomChannel === channelId) return connecting;
  if (Date.now() < offUntil) return null;
  if (room) await leaveSfu();
  roomChannel = channelId;
  connecting = (async () => {
    try {
      const [{ url, room: name, token }, iceServers] = await Promise.all([api.sfuToken(), hooks?.iceServers() ?? []]);
      if (name !== channelId || roomChannel !== channelId) return null;
      // dynacast: camada que ninguém está recebendo para de ser codificada (menos peso no jogo de quem transmite).
      const r = new Room({ adaptiveStream: false, dynacast: true, disconnectOnPageLeave: true });
      bindRoom(r);
      await r.connect(url, token, { autoSubscribe: false, rtcConfig: { iceServers } });
      if (roomChannel !== channelId) {
        void r.disconnect();
        return null;
      }
      room = r;
      // Quem já está transmitindo e eu já queria assistir.
      for (const p of r.remoteParticipants.values()) syncParticipant(p);
      return r;
    } catch (err) {
      console.warn('Servidor de mídia indisponível', err);
      offUntil = Date.now() + OFF_RETRY_MS;
      if (roomChannel === channelId) roomChannel = null;
      return null;
    } finally {
      connecting = null;
    }
  })();
  return connecting;
}

function bindRoom(r: Room) {
  r.on(RoomEvent.TrackPublished, (pub, participant) => syncPublication(pub, participant));
  r.on(RoomEvent.TrackSubscribed, (_track, pub, participant) => {
    if (isScreenSource(pub.source)) rebuild(participant);
  });
  r.on(RoomEvent.TrackUnsubscribed, (_track, pub, participant) => {
    if (isScreenSource(pub.source)) rebuild(participant);
  });
  r.on(RoomEvent.TrackUnpublished, (pub, participant) => {
    if (isScreenSource(pub.source)) rebuild(participant);
  });
  r.on(RoomEvent.ParticipantDisconnected, (participant) => drop(participant.identity));
  r.on(RoomEvent.Disconnected, () => {
    if (room !== r) return;
    room = null;
    roomChannel = null;
    myVideo = null;
    myAudio = null;
    for (const id of [...remote.keys()]) drop(id);
  });
}

function syncPublication(pub: RemoteTrackPublication, participant: RemoteParticipant) {
  if (!isScreenSource(pub.source)) return;
  const want = !!hooks?.wants(participant.identity) && !!hooks.keyFor(participant.identity);
  if (pub.isSubscribed !== want) pub.setSubscribed(want);
}

function syncParticipant(participant: RemoteParticipant) {
  for (const pub of participant.trackPublications.values()) syncPublication(pub, participant);
  rebuild(participant);
}

/** Monta (ou atualiza) o stream da tela de alguém com as trilhas que estão chegando. */
function rebuild(participant: RemoteParticipant) {
  const userId = participant.identity;
  const key = hooks?.keyFor(userId);
  const tracks: MediaStreamTrack[] = [];
  for (const pub of participant.trackPublications.values()) {
    if (isScreenSource(pub.source) && pub.isSubscribed && pub.track) tracks.push(pub.track.mediaStreamTrack);
  }
  const cur = remote.get(userId);
  if (!key || !tracks.some((t) => t.kind === 'video')) {
    if (cur) drop(userId);
    return;
  }
  // Mesmo stream (o quadro na tela não pisca); só troca as trilhas que mudaram.
  const same = !!cur && cur.key === key;
  const stream = same ? cur.stream : new MediaStream();
  if (cur && !same) hooks?.onStream(userId, cur.key, null, cur.stream);
  let changed = !same;
  for (const t of stream.getTracks()) {
    if (!tracks.includes(t)) {
      stream.removeTrack(t);
      changed = true;
    }
  }
  for (const t of tracks) {
    if (!stream.getTracks().includes(t)) {
      stream.addTrack(t);
      changed = true;
    }
  }
  remote.set(userId, { key, stream });
  // Nada mudou (evento repetido do servidor de mídia): não avisa, senão o vídeo recarrega à toa.
  if (changed) hooks?.onStream(userId, key, stream);
}

function drop(userId: string) {
  const cur = remote.get(userId);
  if (!cur) return;
  remote.delete(userId);
  hooks?.onStream(userId, cur.key, null, cur.stream);
}

/** Já estou dentro da sala do canal, pronto para publicar na hora? */
export function sfuConnected(channelId: string): boolean {
  return !!room && roomChannel === channelId && room.state === 'connected';
}

/** Saber se dá para transmitir pelo servidor de mídia neste canal (entra na sala se der). */
export async function sfuReady(channelId: string): Promise<boolean> {
  return !!(await ensureRoom(channelId));
}

export interface SfuScreenOptions {
  maxBitrate: number;
  maxFramerate: number;
  codec: 'h264' | 'vp9' | 'av1';
  fps: number;
  /** Captura no tamanho real da fonte (ex.: monitor 1440p/4K): reduz no envio até a resolução escolhida. */
  scaleDown: number;
  /**
   * Versões menores enviadas junto (da menor para a maior). O servidor de mídia entrega a cada
   * pessoa a maior que a internet dela aguenta: quem tem conexão fraca não trava e não puxa os
   * outros para baixo.
   */
  layers?: SfuLayer[];
}

export interface SfuLayer {
  width: number;
  height: number;
  kbps: number;
  fps: number;
}

/** Publica a minha tela na sala. false = não deu (fica pela malha P2P). */
export async function sfuPublishScreen(channelId: string, stream: MediaStream, o: SfuScreenOptions): Promise<boolean> {
  const r = await ensureRoom(channelId);
  if (!r) return false;
  const video = stream.getVideoTracks()[0];
  if (!video) return false;
  try {
    myVideo = await r.localParticipant.publishTrack(video, {
      source: Track.Source.ScreenShare,
      name: 'screen',
      stream: 'screen',
      // A qualidade escolhida em cima e, se der, versões menores para quem tem internet fraca.
      simulcast: !!o.layers?.length,
      screenShareSimulcastLayers: o.layers?.map((l) => new VideoPreset(l.width, l.height, l.kbps * 1000, l.fps)),
      videoCodec: o.codec,
      backupCodec: false,
      screenShareEncoding: { maxBitrate: o.maxBitrate, maxFramerate: o.maxFramerate, priority: 'high' },
      degradationPreference: 'maintain-resolution',
    });
    await sfuRetuneScreen(o.maxBitrate, o.maxFramerate, o.scaleDown);
    await publishAudio(r, stream);
    return true;
  } catch (err) {
    console.warn('Não deu para transmitir pelo servidor de mídia', err);
    await sfuUnpublishScreen();
    return false;
  }
}

async function publishAudio(r: Room, stream: MediaStream) {
  const audio = stream.getAudioTracks()[0];
  if (!audio) return;
  myAudio = await r.localParticipant.publishTrack(audio, {
    source: Track.Source.ScreenShareAudio,
    name: 'screen-audio',
    stream: 'screen',
    // Som de jogo/vídeo: estéreo, sem cortar nos silêncios.
    dtx: false,
    red: false,
    audioPreset: { maxBitrate: 128_000 },
  });
}

/** Troca a fonte (outra janela/tela) sem parar: as trilhas novas entram nas mesmas publicações. */
export async function sfuReplaceScreen(stream: MediaStream) {
  const r = room;
  if (!r || !myVideo) return;
  const video = stream.getVideoTracks()[0];
  const audio = stream.getAudioTracks()[0];
  try {
    if (video && myVideo.track) await myVideo.track.replaceTrack(video, true);
    if (audio && myAudio?.track) await myAudio.track.replaceTrack(audio, true);
    else if (audio && !myAudio) await publishAudio(r, stream);
    else if (!audio && myAudio?.track) {
      await r.localParticipant.unpublishTrack(myAudio.track, false);
      myAudio = null;
    }
  } catch (err) {
    console.warn('Erro ao trocar a tela no servidor de mídia', err);
  }
}

/** Ajusta taxa e fps da tela publicada (troca só de qualidade). */
export async function sfuRetuneScreen(maxBitrate: number, maxFramerate: number, scaleDown?: number) {
  const sender = myVideo?.track?.sender;
  if (!sender) return;
  try {
    const params = sender.getParameters();
    const encs = params.encodings ?? [];
    // Com várias versões, a escolhida é a de menor redução; as menores mudam na mesma proporção.
    const enc = encs.reduce<RTCRtpEncodingParameters | undefined>(
      (best, e) => (!best || (e.scaleResolutionDownBy ?? 1) < (best.scaleResolutionDownBy ?? 1) ? e : best),
      undefined,
    );
    if (!enc) return;
    enc.maxBitrate = maxBitrate;
    enc.maxFramerate = maxFramerate;
    // Sem isto a tela ia pelo servidor de mídia no tamanho do monitor (1440p, 4K) com a taxa de 1080p:
    // imagem borrada e codificador sobrecarregado. A malha P2P já reduzia; aqui não.
    if (scaleDown) {
      const ratio = scaleDown / (enc.scaleResolutionDownBy ?? 1);
      for (const e of encs) if (e !== enc) e.scaleResolutionDownBy = (e.scaleResolutionDownBy ?? 1) * ratio;
      enc.scaleResolutionDownBy = scaleDown;
    }
    await sender.setParameters(params);
  } catch {
    // fica com os parâmetros de antes
  }
}

/** Para de transmitir na sala (as trilhas são de quem chamou: não para a captura). */
export async function sfuUnpublishScreen() {
  const r = room;
  const pubs = [myVideo, myAudio];
  myVideo = null;
  myAudio = null;
  if (!r) return;
  for (const pub of pubs) {
    if (pub?.track) await r.localParticipant.unpublishTrack(pub.track, false).catch(() => {});
  }
}

/** De onde ler os números da minha tela no servidor de mídia (painel de estatísticas). */
export function sfuSendStats(): { stats: StatsSource; trackId: string } | null {
  const track = myVideo?.track;
  if (!track) return null;
  return { stats: { getStats: async () => (await track.getRTCStatsReport()) ?? new Map() }, trackId: track.mediaStreamTrack.id };
}

/** De onde ler os números da tela de `userId` que chega pelo servidor de mídia. */
export function sfuRecvStats(userId: string): { stats: StatsSource; trackId: string; receiver?: RTCRtpReceiver } | null {
  const p = room?.remoteParticipants.get(userId);
  if (!p) return null;
  for (const pub of p.trackPublications.values()) {
    const track = pub.track;
    if (pub.source === Track.Source.ScreenShare && pub.isSubscribed && track && 'receiver' in track) {
      const receiver = (track as { receiver?: RTCRtpReceiver }).receiver;
      return {
        stats: { getStats: async () => (await track.getRTCStatsReport()) ?? new Map() },
        trackId: track.mediaStreamTrack.id,
        receiver,
      };
    }
  }
  return null;
}

/** Algo que entrega um relatório de estatísticas do WebRTC (conexão P2P ou trilha do servidor de mídia). */
export type StatsSource = { getStats(): Promise<RTCStatsReport | Map<string, unknown>> };

/** Estou transmitindo pelo servidor de mídia agora? */
export const sfuPublishing = () => !!myVideo;

/** Começa/para de assistir à tela de `userId` (a escolha já está em `hooks.wants`). */
export async function sfuWatch(channelId: string, userId: string) {
  const want = !!hooks?.wants(userId);
  if (!want && !room) return;
  const r = await ensureRoom(channelId);
  if (!r) return;
  const p = r.remoteParticipants.get(userId);
  if (p) syncParticipant(p);
  else if (!want) drop(userId);
}

/**
 * Alguém da minha chamada começou a transmitir pelo servidor de mídia: já entra na sala (sem assinar
 * nada), para o "Assistir" não ter que esperar a conexão inteira.
 */
export function sfuPrewarm(channelId: string) {
  void ensureRoom(channelId);
}

/** Mudou a tela anunciada por alguém (começou, trocou ou parou): reconfere as assinaturas. */
export function sfuRefresh(userId: string) {
  const p = room?.remoteParticipants.get(userId);
  if (p) syncParticipant(p);
  else drop(userId);
}

/** Saiu da chamada: sai da sala. */
export async function leaveSfu() {
  const r = room;
  room = null;
  roomChannel = null;
  connecting = null;
  myVideo = null;
  myAudio = null;
  for (const id of [...remote.keys()]) drop(id);
  if (r) await r.disconnect().catch(() => {});
}

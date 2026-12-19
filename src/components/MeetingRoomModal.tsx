import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  ExternalLink,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Send,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { realtimeClient } from '../lib/realtime';
import { CrmRequest } from '../types/crm';

interface MeetingRoomModalProps {
  request: CrmRequest;
  currentUserName: string;
  onClose: () => void;
}

interface ParticipantInfo {
  peer_id: string;
  user_name: string;
  role: string;
}

interface ChatItem {
  id: string;
  sender_name: string;
  text: string;
  sent_at: string;
}

export const MeetingRoomModal: React.FC<MeetingRoomModalProps> = ({
  request,
  currentUserName,
  onClose,
}) => {
  const roomCode =
    request.meeting?.room_code ||
    request.meeting_room_code ||
    request.meeting_room_id ||
    `sala-${request.protocol.toLowerCase()}`;
  const externalMeetingUrl = request.meeting?.external_url || request.meeting_external_url || null;
  const meetingTitle = request.meeting?.title || request.subject || request.request_type_name || 'Reunião por Vídeo';
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>([]);
  const selfPeerIdRef = useRef<string | null>(null);

  const [remoteStreams, setRemoteStreams] = useState<
    { peer_id: string; user_name: string; stream: MediaStream }[]
  >([]);
  const [participants, setParticipants] = useState<ParticipantInfo[]>([]);
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [mediaStatus, setMediaStatus] = useState<'connecting' | 'active' | 'audio_only' | 'signaling_only'>(
    'connecting'
  );
  const [roomError, setRoomError] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatItem[]>([]);
  const [chatText, setChatText] = useState('');

  useEffect(() => {
    let mounted = true;

    const createPeerConnection = (peerId: string, peerName: string, isInitiator: boolean) => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({
        iceServers: iceServersRef.current,
      });

      peersRef.current.set(peerId, pc);

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          realtimeClient.send({
            type: 'meeting:signal',
            room_code: roomCode,
            target_peer_id: peerId,
            signal: { candidate: ev.candidate },
          });
        }
      };

      pc.ontrack = (ev) => {
        const [stream] = ev.streams;
        if (!stream || !mounted) return;
        setRemoteStreams((prev) => {
          const filtered = prev.filter((item) => item.peer_id !== peerId);
          return [...filtered, { peer_id: peerId, user_name: peerName, stream }];
        });
      };

      if (isInitiator) {
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            realtimeClient.send({
              type: 'meeting:signal',
              room_code: roomCode,
              target_peer_id: peerId,
              signal: { sdp: pc.localDescription },
            });
          })
          .catch(() => {});
      }

      return pc;
    };

    const startRoom = async () => {
      try {
        const iceCfg = await api.getRequestMeetingIce(request.id);
        iceServersRef.current = iceCfg.ice_servers || [];
      } catch {
        iceServersRef.current = [];
      }

      // Attempt local camera + mic, fallback gracefully in headless/no-camera browsers
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
        setMediaStatus('active');
      } catch {
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
          if (!mounted) {
            audioStream.getTracks().forEach((t) => t.stop());
            return;
          }
          localStreamRef.current = audioStream;
          setCamEnabled(false);
          setMediaStatus('audio_only');
        } catch {
          setCamEnabled(false);
          setMicEnabled(false);
          setMediaStatus('signaling_only');
        }
      }

      realtimeClient.send({
        type: 'meeting:join',
        room_code: roomCode,
      });
    };

    const normalizePeer = (raw: any): ParticipantInfo => ({
      peer_id: String(raw?.peer_id || ''),
      user_name: String(raw?.name || raw?.user_name || 'Participante'),
      role: String(raw?.role || 'employee'),
    });

    const unsubscribe = realtimeClient.subscribe(async (msg) => {
      if (!mounted) return;
      const msgRoom = String(msg.room_code || msg.room_id || '');

      if (msg.type === 'meeting:error') {
        setRoomError(String(msg.detail || 'Não foi possível ingressar na sala de reunião.'));
        return;
      }

      if (msg.type === 'meeting:joined' && msgRoom === roomCode) {
        setRoomError(null);
        const selfId = msg.self_peer_id ? String(msg.self_peer_id) : null;
        selfPeerIdRef.current = selfId;
        const rawPeers: any[] = Array.isArray(msg.peers)
          ? msg.peers
          : Array.isArray(msg.participants)
            ? msg.participants
            : [];
        const remotePeers = rawPeers
          .map(normalizePeer)
          .filter((p) => p.peer_id && p.peer_id !== selfId);
        setParticipants(remotePeers);
        for (const peer of remotePeers) {
          createPeerConnection(peer.peer_id, peer.user_name, true);
        }
      } else if (
        (msg.type === 'meeting:peer_joined' || msg.type === 'meeting:peer-joined') &&
        msgRoom === roomCode
      ) {
        const rawPeer = msg.peer || msg.participant;
        if (!rawPeer) return;
        const peer = normalizePeer(rawPeer);
        if (!peer.peer_id || peer.peer_id === selfPeerIdRef.current) return;
        setParticipants((prev) => [...prev.filter((p) => p.peer_id !== peer.peer_id), peer]);
        createPeerConnection(peer.peer_id, peer.user_name, false);
      } else if (
        (msg.type === 'meeting:peer_left' || msg.type === 'meeting:peer-left') &&
        msgRoom === roomCode
      ) {
        const peerId = String(msg.peer_id || '');
        const pc = peersRef.current.get(peerId);
        if (pc) {
          pc.close();
          peersRef.current.delete(peerId);
        }
        setParticipants((prev) => prev.filter((p) => p.peer_id !== peerId));
        setRemoteStreams((prev) => prev.filter((s) => s.peer_id !== peerId));
      } else if (msg.type === 'meeting:signal' && msgRoom === roomCode) {
        const fromPeerId = String(msg.from_peer_id || '');
        const fromName = String(msg.from_name || msg.from_user_name || 'Participante');
        const signal = msg.signal;
        if (!fromPeerId || !signal) return;
        const pc = createPeerConnection(fromPeerId, fromName, false);

        if (signal?.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          if (signal.sdp.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            realtimeClient.send({
              type: 'meeting:signal',
              room_code: roomCode,
              target_peer_id: fromPeerId,
              signal: { sdp: pc.localDescription },
            });
          }
        } else if (signal?.candidate) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
          } catch {
            // ignore candidate race
          }
        }
      } else if (msg.type === 'meeting:chat' && msgRoom === roomCode) {
        setChatMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${Math.random()}`,
            sender_name: String(msg.from_name || msg.sender_name || 'Participante'),
            text: String(msg.text || ''),
            sent_at: String(msg.sent_at || new Date().toISOString()),
          },
        ]);
      }
    });

    startRoom();

    return () => {
      mounted = false;
      unsubscribe();
      realtimeClient.send({ type: 'meeting:leave', room_code: roomCode });
      peersRef.current.forEach((pc) => pc.close());
      peersRef.current.clear();
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [request.id, roomCode]);

  const toggleMic = () => {
    if (!localStreamRef.current) return;
    const tracks = localStreamRef.current.getAudioTracks();
    tracks.forEach((t) => {
      t.enabled = !micEnabled;
    });
    setMicEnabled(!micEnabled);
  };

  const toggleCam = () => {
    if (!localStreamRef.current) return;
    const tracks = localStreamRef.current.getVideoTracks();
    tracks.forEach((t) => {
      t.enabled = !camEnabled;
    });
    setCamEnabled(!camEnabled);
  };

  const handleShareScreen = async () => {
    if (screenSharing) return;
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      setScreenSharing(true);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
      }

      peersRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) sender.replaceTrack(screenTrack);
      });

      screenTrack.onended = () => {
        setScreenSharing(false);
        if (localStreamRef.current && localVideoRef.current) {
          localVideoRef.current.srcObject = localStreamRef.current;
          const camTrack = localStreamRef.current.getVideoTracks()[0];
          if (camTrack) {
            peersRef.current.forEach((pc) => {
              const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
              if (sender) sender.replaceTrack(camTrack);
            });
          }
        }
      };
    } catch {
      // user cancelled screen share
    }
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    realtimeClient.send({
      type: 'meeting:chat',
      room_code: roomCode,
      text: chatText.trim(),
    });
    setChatText('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-6xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Bar */}
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4 bg-slate-950">
          <div className="flex items-center gap-3">
            <div className={`w-3 h-3 rounded-full ${roomError ? 'bg-rose-500' : 'bg-emerald-500 animate-pulse'}`} />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-white text-base">Sala de Reunião • {roomCode}</span>
                <span
                  className={`text-[11px] px-2 py-0.5 rounded border font-medium ${
                    roomError
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {roomError ? 'Indisponível' : 'Em andamento'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {request.protocol} — {meetingTitle} ({request.client_name})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => api.downloadRequestMeetingIcs(request.id, request.protocol)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5 text-amber-400" />
              Adicionar à Agenda (.ics)
            </button>
            {externalMeetingUrl && (
              <a
                href={externalMeetingUrl}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg bg-amber-600/20 border border-amber-500/40 text-xs font-semibold text-amber-300 flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Link Externo Opcional
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {roomError && (
          <div className="px-6 py-3 bg-rose-500/15 border-b border-rose-500/30 text-xs font-medium text-rose-200 flex items-center justify-between gap-3">
            <span>{roomError}</span>
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Main Content: Video Grid + Chat Sidebar */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Video Grid */}
          <div className="lg:col-span-8 p-6 flex flex-col justify-between bg-slate-950/60 overflow-y-auto">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1">
              {/* Local Participant Tile */}
              <div className="relative rounded-xl bg-slate-900 border border-slate-800 overflow-hidden flex items-center justify-center min-h-[220px]">
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${camEnabled || screenSharing ? 'block' : 'hidden'}`}
                />
                {!camEnabled && !screenSharing && (
                  <div className="text-center p-6">
                    <div className="w-16 h-16 rounded-full bg-amber-600/20 border border-amber-500/40 text-amber-300 font-bold text-xl flex items-center justify-center mx-auto">
                      {currentUserName.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="mt-3 text-sm font-semibold text-white">{currentUserName} (Você)</div>
                    <div className="mt-1 text-xs text-slate-400">
                      {mediaStatus === 'signaling_only'
                        ? 'Participando via chat e áudio'
                        : 'Câmera desativada'}
                    </div>
                  </div>
                )}
                <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded bg-slate-950/80 text-xs text-white font-medium flex items-center gap-1.5">
                  <span>{currentUserName} (Você)</span>
                  {screenSharing && <span className="text-amber-400">• Tela</span>}
                </div>
              </div>

              {/* Remote Participant Tiles */}
              {remoteStreams.map((rem) => (
                <RemoteVideoTile key={rem.peer_id} userName={rem.user_name} stream={rem.stream} />
              ))}

              {remoteStreams.length === 0 && (
                <div className="rounded-xl bg-slate-900/50 border border-dashed border-slate-800 flex flex-col items-center justify-center p-6 min-h-[220px] text-center">
                  <Users className="w-8 h-8 text-slate-500 mb-2" />
                  <div className="text-sm font-semibold text-slate-300">
                    {participants.length > 0
                      ? `${participants.length} participante(s) conectado(s) na sala`
                      : 'Aguardando outros participantes entrarem na sala...'}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 max-w-xs">
                    Qualquer colaborador ou cliente vinculado a esta solicitação pode clicar em &ldquo;Entrar na
                    Reunião&rdquo; para participar por áudio, vídeo e chat.
                  </p>
                </div>
              )}
            </div>

            {/* Bottom Controls */}
            <div className="mt-6 pt-4 border-t border-slate-800 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={toggleMic}
                className={`px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  micEnabled
                    ? 'bg-slate-800 text-white hover:bg-slate-700'
                    : 'bg-rose-600/20 border border-rose-500/40 text-rose-300'
                }`}
              >
                {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                {micEnabled ? 'Microfone Ativo' : 'Microfone Mudo'}
              </button>

              <button
                type="button"
                onClick={toggleCam}
                className={`px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  camEnabled
                    ? 'bg-slate-800 text-white hover:bg-slate-700'
                    : 'bg-rose-600/20 border border-rose-500/40 text-rose-300'
                }`}
              >
                {camEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                {camEnabled ? 'Câmera Ativa' : 'Câmera Desligada'}
              </button>

              <button
                type="button"
                onClick={handleShareScreen}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <MonitorUp className="w-4 h-4 text-amber-400" />
                Compartilhar Tela
              </button>

              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <PhoneOff className="w-4 h-4" />
                Sair da Sala
              </button>
            </div>
          </div>

          {/* In-Call Chat Sidebar */}
          <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-800 flex flex-col bg-slate-900">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <MessageSquare className="w-4 h-4 text-amber-400" />
                Chat Instantâneo da Sala
              </span>
              <span className="text-[11px] text-slate-400">{participants.length + 1} online</span>
            </div>

            <div className="flex-1 p-4 overflow-y-auto space-y-3">
              {chatMessages.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500">
                  Envie mensagens ou links para os participantes durante a reunião.
                </div>
              ) : (
                chatMessages.map((m) => (
                  <div key={m.id} className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <strong className="text-amber-400">{m.sender_name}</strong>
                      <span>{new Date(m.sent_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <p className="mt-1 text-slate-200 break-words">{m.text}</p>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendChat} className="p-3 border-t border-slate-800 flex gap-2">
              <input
                type="text"
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder="Mensagem na sala..."
                className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

const RemoteVideoTile: React.FC<{ userName: string; stream: MediaStream }> = ({ userName, stream }) => {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="relative rounded-xl bg-slate-900 border border-slate-800 overflow-hidden flex items-center justify-center min-h-[220px]">
      <video ref={ref} autoPlay playsInline className="w-full h-full object-cover" />
      <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded bg-slate-950/80 text-xs text-white font-medium">
        {userName}
      </div>
    </div>
  );
};

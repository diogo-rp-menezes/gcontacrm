import { getAccessToken, refreshAuthSession } from './api';

type WsMessageHandler = (msg: any) => void;

class NativeRealtimeClient {
  private ws: WebSocket | null = null;
  private connectedToken: string | null = null;
  private isAuthenticated = false;
  private pendingMessages: Record<string, any>[] = [];
  private listeners = new Set<WsMessageHandler>();
  private reconnectTimer: number | null = null;
  private activeRequestRoom: string | null = null;
  private manualDisconnect = false;

  connect() {
    if (typeof window === 'undefined') return;
    const token = getAccessToken();
    if (!token) return;

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      if (this.connectedToken === token) {
        return;
      }
      // Access token changed (e.g. switched account): close previous socket cleanly before opening a new one
      const prevSocket = this.ws;
      this.ws = null;
      this.connectedToken = null;
      this.isAuthenticated = false;
      try {
        prevSocket.onclose = null;
        prevSocket.close();
      } catch {
        // ignore
      }
    }

    this.manualDisconnect = false;
    this.isAuthenticated = false;
    this.connectedToken = token;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;

    try {
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket) return;
        const currentToken = getAccessToken();
        if (currentToken) {
          socket.send(JSON.stringify({ type: 'auth', token: currentToken }));
        }
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        try {
          const parsed = JSON.parse(event.data);
          if (parsed?.type === 'auth:ok') {
            this.isAuthenticated = true;
            if (this.activeRequestRoom) {
              socket.send(JSON.stringify({ type: 'request:join', request_id: this.activeRequestRoom }));
            }
            if (this.pendingMessages.length > 0) {
              const queued = this.pendingMessages.splice(0, this.pendingMessages.length);
              for (const payload of queued) {
                if (socket.readyState === WebSocket.OPEN) {
                  socket.send(JSON.stringify(payload));
                }
              }
            }
          } else if (parsed?.type === 'auth:error') {
            this.isAuthenticated = false;
            void refreshAuthSession().then((refreshed) => {
              if (refreshed && !this.manualDisconnect) {
                this.connect();
              }
            });
          }
          for (const listener of this.listeners) {
            listener(parsed);
          }
        } catch {
          // ignore invalid JSON
        }
      };

      socket.onclose = () => {
        if (this.ws !== socket) return;
        this.ws = null;
        this.connectedToken = null;
        this.isAuthenticated = false;
        if (this.manualDisconnect) return;
        if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = window.setTimeout(() => {
          if (getAccessToken()) this.connect();
        }, 2500);
      };
    } catch {
      // ignore if WebSocket unavailable in test environment
    }
  }

  disconnect() {
    this.manualDisconnect = true;
    this.connectedToken = null;
    this.isAuthenticated = false;
    this.pendingMessages = [];
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const prevSocket = this.ws;
      this.ws = null;
      try {
        prevSocket.onclose = null;
        prevSocket.close();
      } catch {
        // ignore
      }
    }
  }

  send(payload: Record<string, any>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && (this.isAuthenticated || payload.type === 'auth')) {
      this.ws.send(JSON.stringify(payload));
      return;
    }
    if (payload.type !== 'auth') {
      if (this.pendingMessages.length >= 50) {
        this.pendingMessages.shift();
      }
      this.pendingMessages.push(payload);
      this.connect();
    }
  }

  subscribe(handler: WsMessageHandler): () => void {
    this.listeners.add(handler);
    this.connect();
    return () => {
      this.listeners.delete(handler);
    };
  }

  requestTeamPresenceSync() {
    this.connect();
    this.send({ type: 'presence:sync' });
  }

  joinRequestRoom(requestId: string) {
    this.activeRequestRoom = requestId;
    this.connect();
    this.send({ type: 'request:join', request_id: requestId });
  }

  leaveRequestRoom(requestId: string) {
    if (this.activeRequestRoom === requestId) {
      this.activeRequestRoom = null;
    }
    this.send({ type: 'request:leave', request_id: requestId });
  }

  sendTyping(requestId: string, isTyping: boolean) {
    this.send({ type: 'request:typing', request_id: requestId, is_typing: isTyping });
  }
}

export const realtimeClient = new NativeRealtimeClient();

import type {
  AIDifficulty,
  EmojiReactionEvent,
  GameStateSnapshot,
  RoomActionResult,
  RoomSettings,
  Tile,
  TileSet,
} from '@rummikub/shared';

type StateListener = (state: GameStateSnapshot) => void;
type EmojiListener = (event: EmojiReactionEvent) => void;
type ErrorListener = () => void;
type ReconnectListener = (reconnecting: boolean) => void;

const SESSION_KEY = 'rummikub_online_session';

export interface SavedRoomSession {
  roomCode: string;
  playerId: string;
  savedAt: number;
}

class RealtimeClient {
  private ws: WebSocket | null = null;
  private reqCounter = 0;
  private intentionalClose = false;
  private activeSession: SavedRoomSession | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;

  private pendingAcks = new Map<
    string,
    { resolve: (res: RoomActionResult) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private stateListeners = new Set<StateListener>();
  private emojiListeners = new Set<EmojiListener>();
  private errorListeners = new Set<ErrorListener>();
  private reconnectListeners = new Set<ReconnectListener>();

  private getApiBase(): string {
    return (import.meta.env.VITE_SERVER_URL || window.location.origin).replace(/\/$/, '');
  }

  private getWsUrl(roomCode: string): string {
    const base = this.getApiBase();
    const wsBase = base.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}/api/room/${encodeURIComponent(roomCode.toUpperCase())}/ws`;
  }

  getSavedSession(): SavedRoomSession | null {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SavedRoomSession;
      // Expire after 3 hours
      if (!parsed.roomCode || !parsed.playerId || Date.now() - parsed.savedAt > 3 * 3600 * 1000) {
        this.clearSavedSession();
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private saveSession(roomCode: string, playerId: string): void {
    const session: SavedRoomSession = {
      roomCode: roomCode.toUpperCase(),
      playerId,
      savedAt: Date.now(),
    };
    this.activeSession = session;
    try {
      const json = JSON.stringify(session);
      sessionStorage.setItem(SESSION_KEY, json);
      localStorage.setItem(SESSION_KEY, json);
    } catch {
      // ignore storage errors
    }
  }

  clearSavedSession(): void {
    this.activeSession = null;
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }

  onState(fn: StateListener): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  onEmoji(fn: EmojiListener): () => void {
    this.emojiListeners.add(fn);
    return () => this.emojiListeners.delete(fn);
  }

  onError(fn: ErrorListener): () => void {
    this.errorListeners.add(fn);
    return () => this.errorListeners.delete(fn);
  }

  onReconnecting(fn: ReconnectListener): () => void {
    this.reconnectListeners.add(fn);
    return () => this.reconnectListeners.delete(fn);
  }

  private notifyReconnecting(val: boolean): void {
    this.reconnectListeners.forEach((fn) => fn(val));
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  disconnect(clearSession = true): void {
    this.intentionalClose = true;
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;
    this.notifyReconnecting(false);
    if (clearSession) {
      this.clearSavedSession();
    }
    if (this.ws) {
      try {
        if (clearSession && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'room:leave' }));
        }
        this.ws.close(1000, 'Client disconnect');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    for (const [, pending] of this.pendingAcks) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: 'DISCONNECTED' });
    }
    this.pendingAcks.clear();
  }

  private scheduleAutoReconnect(): void {
    if (this.intentionalClose || !this.activeSession) return;
    if (this.reconnectAttempts >= 6) {
      this.notifyReconnecting(false);
      this.errorListeners.forEach((fn) => fn());
      return;
    }
    this.notifyReconnecting(true);
    const delayMs = Math.min(5000, 1200 * (this.reconnectAttempts + 1));
    this.reconnectAttempts += 1;
    this.clearReconnectTimer();

    this.reconnectTimer = setTimeout(async () => {
      if (this.intentionalClose || !this.activeSession) return;
      try {
        const res = await this.rejoinRoom(this.activeSession);
        if (res.ok) {
          this.reconnectAttempts = 0;
          this.notifyReconnecting(false);
        } else if (res.error === 'ROOM_NOT_FOUND') {
          this.clearSavedSession();
          this.notifyReconnecting(false);
        } else {
          this.scheduleAutoReconnect();
        }
      } catch {
        this.scheduleAutoReconnect();
      }
    }, delayMs);
  }

  private openRoomSocket(roomCode: string): Promise<void> {
    this.disconnect(false);
    this.intentionalClose = false;

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.getWsUrl(roomCode));
      let settled = false;

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error('CONNECT_TIMEOUT'));
        }
      }, 6500);

      ws.onopen = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          this.ws = ws;
          resolve();
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error('CONNECT_ERROR'));
        }
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          if (!this.intentionalClose && this.activeSession) {
            this.scheduleAutoReconnect();
          }
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'room:state' && msg.state) {
            this.stateListeners.forEach((fn) => fn(msg.state as GameStateSnapshot));
          } else if (msg.type === 'game:emoji' && msg.event) {
            this.emojiListeners.forEach((fn) => fn(msg.event as EmojiReactionEvent));
          } else if (msg.type === 'ack' && msg.reqId) {
            const pending = this.pendingAcks.get(msg.reqId);
            if (pending) {
              clearTimeout(pending.timer);
              this.pendingAcks.delete(msg.reqId);
              pending.resolve(msg.result as RoomActionResult);
            }
          }
        } catch {
          // ignore malformed messages
        }
      };
    });
  }

  private request(payload: Record<string, unknown>): Promise<RoomActionResult> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, error: 'NOT_CONNECTED' });
    }
    const reqId = `r-${++this.reqCounter}-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(reqId);
        resolve({ ok: false, error: 'TIMEOUT' });
      }, 6000);
      this.pendingAcks.set(reqId, { resolve, timer });
      this.ws!.send(JSON.stringify({ ...payload, reqId }));
    });
  }

  async createRoom(opts: {
    playerName: string;
    avatar: string;
    settings: Partial<RoomSettings>;
  }): Promise<RoomActionResult> {
    const resp = await fetch(`${this.getApiBase()}/api/rooms`, { method: 'POST' });
    if (!resp.ok) return { ok: false, error: 'SERVER_ERROR' };
    const data = (await resp.json()) as { ok: boolean; roomCode?: string };
    if (!data.ok || !data.roomCode) return { ok: false, error: 'SERVER_ERROR' };

    await this.openRoomSocket(data.roomCode);
    const res = await this.request({
      type: 'room:create',
      playerName: opts.playerName,
      avatar: opts.avatar,
      settings: opts.settings,
    });
    if (res.ok && res.roomCode && res.playerId) {
      this.saveSession(res.roomCode, res.playerId);
    }
    return res;
  }

  async joinRoom(opts: {
    roomCode: string;
    playerName: string;
    avatar: string;
  }): Promise<RoomActionResult> {
    await this.openRoomSocket(opts.roomCode);
    const res = await this.request({
      type: 'room:join',
      playerName: opts.playerName,
      avatar: opts.avatar,
    });
    if (res.ok && res.roomCode && res.playerId) {
      this.saveSession(res.roomCode, res.playerId);
    } else {
      this.disconnect(true);
    }
    return res;
  }

  async rejoinRoom(session: { roomCode: string; playerId: string }): Promise<RoomActionResult> {
    await this.openRoomSocket(session.roomCode);
    const res = await this.request({
      type: 'room:rejoin',
      playerId: session.playerId,
    });
    if (res.ok && res.roomCode && res.playerId) {
      this.saveSession(res.roomCode, res.playerId);
    } else {
      this.disconnect(false);
    }
    return res;
  }

  updateSettings(settings: Partial<RoomSettings>): Promise<RoomActionResult> {
    return this.request({ type: 'room:settings', settings });
  }

  addAI(difficulty: AIDifficulty): Promise<RoomActionResult> {
    return this.request({ type: 'room:addAI', difficulty });
  }

  removeAI(aiId: string): Promise<RoomActionResult> {
    return this.request({ type: 'room:removeAI', aiId });
  }

  startGame(): Promise<RoomActionResult> {
    return this.request({ type: 'room:start' });
  }

  commitTurn(table: TileSet[], hand: Tile[]): Promise<RoomActionResult> {
    return this.request({ type: 'game:commit', table, hand });
  }

  drawTile(): Promise<RoomActionResult> {
    return this.request({ type: 'game:draw' });
  }

  sendEmoji(emoji: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'game:emoji', emoji }));
    }
  }
}

export const realtime = new RealtimeClient();

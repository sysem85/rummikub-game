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

class RealtimeClient {
  private ws: WebSocket | null = null;
  private reqCounter = 0;
  private pendingAcks = new Map<
    string,
    { resolve: (res: RoomActionResult) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private stateListeners = new Set<StateListener>();
  private emojiListeners = new Set<EmojiListener>();
  private errorListeners = new Set<ErrorListener>();

  private getApiBase(): string {
    return (import.meta.env.VITE_SERVER_URL || window.location.origin).replace(/\/$/, '');
  }

  private getWsUrl(roomCode: string): string {
    const base = this.getApiBase();
    const wsBase = base.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}/api/room/${encodeURIComponent(roomCode.toUpperCase())}/ws`;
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

  disconnect(): void {
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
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

  private openRoomSocket(roomCode: string): Promise<void> {
    this.disconnect();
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
        } else {
          this.errorListeners.forEach((fn) => fn());
        }
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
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
    return this.request({
      type: 'room:create',
      playerName: opts.playerName,
      avatar: opts.avatar,
      settings: opts.settings,
    });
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
    if (!res.ok) {
      this.disconnect();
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

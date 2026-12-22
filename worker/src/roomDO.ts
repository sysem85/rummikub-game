import { DurableObject } from 'cloudflare:workers';
import {
  AIDifficulty,
  EmojiReactionEvent,
  GameStateSnapshot,
  INITIAL_HAND_SIZE,
  PlayerPrivate,
  RoomActionResult,
  RoomSettings,
  RoomStatus,
  Tile,
  TileSet,
  calculateHandPenalty,
  calculateRoundScores,
  computeAIMove,
  createDeck,
  normalizeTable,
  shuffleDeck,
  sortHandByNumber,
  validateTurnCommit,
} from '@rummikub/shared';

const AI_PROFILES = [
  { name: 'AI 熊貓仔', avatar: '🐼' },
  { name: 'AI 狐狸仔', avatar: '🦊' },
  { name: 'AI 兔仔', avatar: '🐰' },
  { name: 'AI 獅子王', avatar: '🦁' },
  { name: 'AI 青蛙仔', avatar: '🐸' },
  { name: 'AI 獨角獸', avatar: '🦄' },
];

const ALLOWED_EMOJIS = new Set(['👏', '🎉', '😂', '😮', '🤔', '❤️', '🔥', '💪', '🌟', '🥳']);

interface ClientMessage {
  type: string;
  reqId?: string;
  playerId?: string;
  playerName?: string;
  avatar?: string;
  settings?: Partial<RoomSettings>;
  difficulty?: AIDifficulty;
  aiId?: string;
  table?: TileSet[];
  hand?: Tile[];
  emoji?: string;
}

interface PendingAlarm {
  kind: 'ai' | 'timeout' | 'cleanup';
  expectedPlayerId?: string;
  expectedTurnNumber?: number;
}

export class RummikubRoom extends DurableObject {
  private roomCode = '';
  private initialized = false;
  private hostId = '';
  private status: RoomStatus = 'waiting';
  private settings: RoomSettings = {
    maxPlayers: 4,
    turnTimeLimit: 60,
    gameMode: 'standard',
    allowHints: true,
  };
  private players: PlayerPrivate[] = [];
  private pool: Tile[] = [];
  private table: TileSet[] = [];
  private currentTurnIndex = 0;
  private turnStartedAt: number | null = null;
  private turnNumber = 0;
  private consecutiveEmptyDraws = 0;
  private lastAction?: GameStateSnapshot['lastAction'];
  private roundResult?: GameStateSnapshot['roundResult'];
  private pendingAlarm?: PendingAlarm;

  // Map live WebSocket <-> playerId (kept in memory per active DO instance)
  private socketToPlayerId = new Map<WebSocket, string>();
  private playerIdToSocket = new Map<string, WebSocket>();

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const codeFromHeader = request.headers.get('X-Room-Code') || url.searchParams.get('code') || '';
    if (codeFromHeader && !this.roomCode) {
      this.roomCode = codeFromHeader.toUpperCase();
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    server.accept();

    server.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ClientMessage;
        void this.handleMessage(server, msg);
      } catch {
        // ignore malformed payloads
      }
    });

    server.addEventListener('close', () => {
      void this.handleDisconnect(server);
    });

    server.addEventListener('error', () => {
      void this.handleDisconnect(server);
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  private sendJson(ws: WebSocket, data: unknown): void {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data));
      }
    } catch {
      // ignore closed socket send errors
    }
  }

  private sendAck(ws: WebSocket, reqId: string | undefined, result: RoomActionResult): void {
    if (!reqId) return;
    this.sendJson(ws, { type: 'ack', reqId, result });
  }

  private generateId(): string {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }

  private buildSnapshot(forPlayerId: string): GameStateSnapshot {
    const me = this.players.find((p) => p.id === forPlayerId);
    return {
      roomCode: this.roomCode,
      hostId: this.hostId,
      status: this.status,
      settings: this.settings,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isAI: p.isAI,
        aiDifficulty: p.aiDifficulty,
        tileCount: p.hand.length,
        hasInitialMeld: p.hasInitialMeld,
        connected: p.connected,
        score: p.score,
      })),
      myPlayerId: forPlayerId,
      myHand: me ? [...me.hand] : [],
      table: this.table,
      poolCount: this.pool.length,
      currentTurnIndex: this.currentTurnIndex,
      turnStartedAt: this.turnStartedAt,
      turnNumber: this.turnNumber,
      lastAction: this.lastAction,
      roundResult: this.roundResult,
    };
  }

  private broadcastState(): void {
    for (const p of this.players) {
      if (p.isAI) continue;
      const ws = this.playerIdToSocket.get(p.id);
      if (ws) {
        this.sendJson(ws, { type: 'room:state', state: this.buildSnapshot(p.id) });
      }
    }
  }

  private broadcastEmoji(event: EmojiReactionEvent): void {
    for (const p of this.players) {
      if (p.isAI) continue;
      const ws = this.playerIdToSocket.get(p.id);
      if (ws) {
        this.sendJson(ws, { type: 'game:emoji', event });
      }
    }
  }

  private async clearAlarm(): Promise<void> {
    this.pendingAlarm = undefined;
    await this.ctx.storage.deleteAlarm();
  }

  private async resetRoomIfEmpty(): Promise<void> {
    const remainingHumans = this.players.filter((p) => !p.isAI && p.connected);
    if (remainingHumans.length === 0) {
      await this.clearAlarm();
      this.initialized = false;
      this.hostId = '';
      this.status = 'waiting';
      this.players = [];
      this.pool = [];
      this.table = [];
      this.turnStartedAt = null;
      this.turnNumber = 0;
      this.consecutiveEmptyDraws = 0;
      this.lastAction = undefined;
      this.roundResult = undefined;
      this.socketToPlayerId.clear();
      this.playerIdToSocket.clear();
    }
  }

  private async handleMessage(ws: WebSocket, msg: ClientMessage): Promise<void> {
    switch (msg.type) {
      case 'room:create': {
        if (this.initialized && this.players.some((p) => !p.isAI && p.connected)) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'ROOM_ALREADY_EXISTS' });
          return;
        }
        const playerId = this.generateId();
        const trimmedName = (msg.playerName ?? 'Player').trim().slice(0, 18) || 'Player';

        const maxPlayers = Math.min(6, Math.max(2, msg.settings?.maxPlayers ?? 4));
        const gameMode =
          maxPlayers >= 5 || msg.settings?.gameMode === 'xp' ? 'xp' : 'standard';

        this.initialized = true;
        this.hostId = playerId;
        this.status = 'waiting';
        this.settings = {
          maxPlayers,
          turnTimeLimit: msg.settings?.turnTimeLimit ?? 60,
          gameMode,
          allowHints: msg.settings?.allowHints !== false,
        };
        this.players = [
          {
            id: playerId,
            name: trimmedName,
            avatar: msg.avatar || '🐼',
            isAI: false,
            tileCount: 0,
            hasInitialMeld: false,
            connected: true,
            score: 0,
            hand: [],
          },
        ];
        this.pool = [];
        this.table = [];
        this.roundResult = undefined;
        this.lastAction = undefined;

        this.socketToPlayerId.set(ws, playerId);
        this.playerIdToSocket.set(playerId, ws);

        this.sendAck(ws, msg.reqId, { ok: true, roomCode: this.roomCode, playerId });
        this.broadcastState();
        return;
      }

      case 'room:rejoin': {
        if (!this.initialized || this.players.length === 0) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'ROOM_NOT_FOUND' });
          return;
        }
        const target = this.players.find(
          (p) => !p.isAI && p.id === msg.playerId
        );
        if (!target) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'ROOM_NOT_FOUND' });
          return;
        }

        // Close stale socket if any
        const oldWs = this.playerIdToSocket.get(target.id);
        if (oldWs && oldWs !== ws) {
          this.socketToPlayerId.delete(oldWs);
          try {
            oldWs.close(1000, 'Reconnected elsewhere');
          } catch {
            // ignore
          }
        }

        const wasCleanup = this.pendingAlarm?.kind === 'cleanup';
        target.connected = true;
        this.socketToPlayerId.set(ws, target.id);
        this.playerIdToSocket.set(target.id, ws);

        this.sendAck(ws, msg.reqId, { ok: true, roomCode: this.roomCode, playerId: target.id });

        // Resume turn if room was paused in cleanup grace period, or if it's this player's turn
        if (
          this.status === 'playing' &&
          (wasCleanup || this.players[this.currentTurnIndex]?.id === target.id)
        ) {
          await this.startTurn();
        } else {
          if (wasCleanup) await this.clearAlarm();
          this.broadcastState();
        }
        return;
      }

      case 'room:join': {
        if (!this.initialized || this.players.length === 0) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'ROOM_NOT_FOUND' });
          return;
        }

        const trimmedName =
          (msg.playerName ?? '').trim().slice(0, 18) || `Player ${this.players.length + 1}`;

        // Allow reconnecting into a disconnected human seat by matching player name (even mid-game!)
        const disconnectedMatch = this.players.find(
          (p) =>
            !p.isAI &&
            !p.connected &&
            p.name.toLowerCase() === trimmedName.toLowerCase()
        );
        if (disconnectedMatch) {
          const wasCleanup = this.pendingAlarm?.kind === 'cleanup';
          disconnectedMatch.connected = true;
          if (msg.avatar) disconnectedMatch.avatar = msg.avatar;
          this.socketToPlayerId.set(ws, disconnectedMatch.id);
          this.playerIdToSocket.set(disconnectedMatch.id, ws);

          this.sendAck(ws, msg.reqId, {
            ok: true,
            roomCode: this.roomCode,
            playerId: disconnectedMatch.id,
          });

          if (
            this.status === 'playing' &&
            (wasCleanup || this.players[this.currentTurnIndex]?.id === disconnectedMatch.id)
          ) {
            await this.startTurn();
          } else {
            if (wasCleanup) await this.clearAlarm();
            this.broadcastState();
          }
          return;
        }

        if (this.status !== 'waiting') {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'GAME_ALREADY_STARTED' });
          return;
        }
        if (this.players.length >= this.settings.maxPlayers) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'ROOM_FULL' });
          return;
        }

        const playerId = this.generateId();

        this.players.push({
          id: playerId,
          name: trimmedName,
          avatar: msg.avatar || '🐰',
          isAI: false,
          tileCount: 0,
          hasInitialMeld: false,
          connected: true,
          score: 0,
          hand: [],
        });

        this.socketToPlayerId.set(ws, playerId);
        this.playerIdToSocket.set(playerId, ws);

        this.sendAck(ws, msg.reqId, { ok: true, roomCode: this.roomCode, playerId });
        this.broadcastState();
        return;
      }

      case 'room:settings': {
        const playerId = this.socketToPlayerId.get(ws);
        if (!playerId || playerId !== this.hostId) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'NOT_HOST' });
          return;
        }
        if (this.status !== 'waiting') {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'GAME_ALREADY_STARTED' });
          return;
        }
        if (typeof msg.settings?.maxPlayers === 'number') {
          this.settings.maxPlayers = Math.min(
            6,
            Math.max(this.players.length, Math.max(2, msg.settings.maxPlayers))
          );
          if (this.settings.maxPlayers >= 5) {
            this.settings.gameMode = 'xp';
          }
        }
        if (msg.settings?.gameMode === 'standard' || msg.settings?.gameMode === 'xp') {
          this.settings.gameMode =
            this.settings.maxPlayers >= 5 ? 'xp' : msg.settings.gameMode;
        }
        if (typeof msg.settings?.turnTimeLimit === 'number') {
          this.settings.turnTimeLimit = Math.max(0, Math.min(300, msg.settings.turnTimeLimit));
        }
        if (typeof msg.settings?.allowHints === 'boolean') {
          this.settings.allowHints = msg.settings.allowHints;
        }
        this.sendAck(ws, msg.reqId, { ok: true });
        this.broadcastState();
        return;
      }

      case 'room:addAI': {
        const playerId = this.socketToPlayerId.get(ws);
        if (!playerId || playerId !== this.hostId) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'NOT_HOST' });
          return;
        }
        if (this.status !== 'waiting') {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'GAME_ALREADY_STARTED' });
          return;
        }
        if (this.players.length >= this.settings.maxPlayers) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'ROOM_FULL' });
          return;
        }
        const aiCount = this.players.filter((p) => p.isAI).length;
        const profile = AI_PROFILES[aiCount % AI_PROFILES.length];
        this.players.push({
          id: `ai-${this.generateId()}`,
          name: profile.name,
          avatar: profile.avatar,
          isAI: true,
          aiDifficulty: msg.difficulty ?? 'medium',
          tileCount: 0,
          hasInitialMeld: false,
          connected: true,
          score: 0,
          hand: [],
        });
        this.sendAck(ws, msg.reqId, { ok: true });
        this.broadcastState();
        return;
      }

      case 'room:removeAI': {
        const playerId = this.socketToPlayerId.get(ws);
        if (!playerId || playerId !== this.hostId) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'NOT_HOST' });
          return;
        }
        if (this.status !== 'waiting') return;
        this.players = this.players.filter((p) => !(p.id === msg.aiId && p.isAI));
        this.sendAck(ws, msg.reqId, { ok: true });
        this.broadcastState();
        return;
      }

      case 'room:start': {
        const playerId = this.socketToPlayerId.get(ws);
        if (!playerId || playerId !== this.hostId) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'NOT_HOST' });
          return;
        }
        if (this.players.length < 2) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'NEED_MORE_PLAYERS' });
          return;
        }
        this.sendAck(ws, msg.reqId, { ok: true });
        await this.beginRound();
        return;
      }

      case 'game:commit': {
        const playerId = this.socketToPlayerId.get(ws);
        if (!playerId || this.status !== 'playing') {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'GAME_NOT_PLAYING' });
          return;
        }
        const current = this.players[this.currentTurnIndex];
        if (!current || current.id !== playerId) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'NOT_YOUR_TURN' });
          return;
        }
        const newTable = msg.table ?? [];
        const newHand = msg.hand ?? [];
        const validation = validateTurnCommit(
          this.table,
          current.hand,
          newTable,
          newHand,
          current.hasInitialMeld
        );
        if (!validation.valid) {
          this.sendAck(ws, msg.reqId, { ok: false, error: validation.errorCode ?? 'INVALID_SET' });
          return;
        }

        const tilesPlayed = current.hand.length - newHand.length;
        this.table = normalizeTable(newTable);
        current.hand = newHand;
        current.tileCount = newHand.length;
        current.hasInitialMeld = true;
        this.consecutiveEmptyDraws = 0;
        this.lastAction = {
          playerId: current.id,
          playerName: current.name,
          type: 'play',
          tilesPlayed,
          timestamp: Date.now(),
        };

        this.sendAck(ws, msg.reqId, { ok: true });

        if (current.hand.length === 0) {
          await this.finishRound(current.id, 'empty_hand');
          return;
        }
        await this.advanceTurn();
        return;
      }

      case 'game:draw': {
        const playerId = this.socketToPlayerId.get(ws);
        if (!playerId || this.status !== 'playing') {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'GAME_NOT_PLAYING' });
          return;
        }
        const current = this.players[this.currentTurnIndex];
        if (!current || current.id !== playerId) {
          this.sendAck(ws, msg.reqId, { ok: false, error: 'NOT_YOUR_TURN' });
          return;
        }
        this.sendAck(ws, msg.reqId, { ok: true });
        await this.performDraw(current, 'draw');
        return;
      }

      case 'game:emoji': {
        const playerId = this.socketToPlayerId.get(ws);
        if (!playerId || !msg.emoji || !ALLOWED_EMOJIS.has(msg.emoji)) return;
        const sender = this.players.find((p) => p.id === playerId);
        if (!sender) return;
        this.broadcastEmoji({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          playerId: sender.id,
          playerName: sender.name,
          avatar: sender.avatar,
          emoji: msg.emoji,
          timestamp: Date.now(),
        });
        return;
      }

      case 'room:leave': {
        await this.handleDisconnect(ws, true);
        try {
          ws.close(1000, 'Left room');
        } catch {
          // ignore
        }
        return;
      }
    }
  }

  private async beginRound(): Promise<void> {
    await this.clearAlarm();
    const effectiveMode =
      this.players.length >= 5 || this.settings.gameMode === 'xp' ? 'xp' : 'standard';
    this.settings.gameMode = effectiveMode;
    const deck = shuffleDeck(createDeck(effectiveMode));

    for (const p of this.players) {
      p.hand = sortHandByNumber(deck.splice(0, INITIAL_HAND_SIZE));
      p.tileCount = p.hand.length;
      p.hasInitialMeld = false;
    }

    this.pool = deck;
    this.table = [];
    this.status = 'playing';
    this.currentTurnIndex = Math.floor(Math.random() * this.players.length);
    this.turnNumber = 1;
    this.consecutiveEmptyDraws = 0;
    this.lastAction = undefined;
    this.roundResult = undefined;

    await this.startTurn();
  }

  private async startTurn(): Promise<void> {
    await this.clearAlarm();
    if (this.status !== 'playing') return;

    this.turnStartedAt = Date.now();
    this.broadcastState();

    const current = this.players[this.currentTurnIndex];
    if (!current) return;

    if (current.isAI || !current.connected) {
      this.pendingAlarm = {
        kind: 'ai',
        expectedPlayerId: current.id,
        expectedTurnNumber: this.turnNumber,
      };
      await this.ctx.storage.setAlarm(Date.now() + 1050);
      return;
    }

    if (this.settings.turnTimeLimit > 0) {
      this.pendingAlarm = {
        kind: 'timeout',
        expectedPlayerId: current.id,
        expectedTurnNumber: this.turnNumber,
      };
      await this.ctx.storage.setAlarm(Date.now() + this.settings.turnTimeLimit * 1000);
    }
  }

  async alarm(): Promise<void> {
    if (!this.pendingAlarm) return;
    const { kind, expectedPlayerId, expectedTurnNumber } = this.pendingAlarm;
    this.pendingAlarm = undefined;

    if (kind === 'cleanup') {
      await this.resetRoomIfEmpty();
      return;
    }

    if (this.status !== 'playing') return;

    const current = this.players[this.currentTurnIndex];
    if (!current || current.id !== expectedPlayerId || this.turnNumber !== expectedTurnNumber) {
      return;
    }

    if (kind === 'timeout') {
      await this.performDraw(current, 'timeout');
      return;
    }

    // AI player OR disconnected human player (AI automatically takes over!)
    const difficulty = current.isAI ? (current.aiDifficulty ?? 'medium') : 'medium';
    const move = computeAIMove(
      this.table,
      current.hand,
      current.hasInitialMeld,
      difficulty
    );

    if (move.action === 'play' && move.newTable && move.newHand) {
      const tilesPlayed = current.hand.length - move.newHand.length;
      this.table = move.newTable;
      current.hand = sortHandByNumber(move.newHand);
      current.tileCount = current.hand.length;
      current.hasInitialMeld = true;
      this.consecutiveEmptyDraws = 0;
      this.lastAction = {
        playerId: current.id,
        playerName: current.isAI ? current.name : `${current.name} (AI)`,
        type: 'play',
        tilesPlayed,
        timestamp: Date.now(),
      };

      if (tilesPlayed >= 3) {
        this.broadcastEmoji({
          id: `${Date.now()}-${current.id}`,
          playerId: current.id,
          playerName: current.name,
          avatar: current.avatar,
          emoji: tilesPlayed >= 5 ? '🔥' : '🌟',
          timestamp: Date.now(),
        });
      }

      if (current.hand.length === 0) {
        await this.finishRound(current.id, 'empty_hand');
        return;
      }
      await this.advanceTurn();
    } else {
      await this.performDraw(current, 'draw');
    }
  }

  private async performDraw(player: PlayerPrivate, type: 'draw' | 'timeout'): Promise<void> {
    if (this.pool.length > 0) {
      const drawn = this.pool.pop()!;
      player.hand = [...player.hand, drawn];
      player.tileCount = player.hand.length;
      this.consecutiveEmptyDraws = 0;
    } else {
      this.consecutiveEmptyDraws += 1;
    }

    this.lastAction = {
      playerId: player.id,
      playerName: player.name,
      type,
      timestamp: Date.now(),
    };

    if (this.pool.length === 0 && this.consecutiveEmptyDraws >= this.players.length) {
      let best = this.players[0];
      let lowest = calculateHandPenalty(best.hand);
      for (const p of this.players.slice(1)) {
        const pen = calculateHandPenalty(p.hand);
        if (pen < lowest) {
          lowest = pen;
          best = p;
        }
      }
      await this.finishRound(best.id, 'pool_exhausted');
      return;
    }

    await this.advanceTurn();
  }

  private async advanceTurn(): Promise<void> {
    this.currentTurnIndex = (this.currentTurnIndex + 1) % this.players.length;
    this.turnNumber += 1;
    await this.startTurn();
  }

  private async finishRound(
    winnerId: string,
    reason: 'empty_hand' | 'pool_exhausted'
  ): Promise<void> {
    await this.clearAlarm();
    this.status = 'finished';
    this.turnStartedAt = null;

    const scores = calculateRoundScores(this.players, winnerId);
    for (const entry of scores) {
      const p = this.players.find((pl) => pl.id === entry.playerId);
      if (p) p.score = entry.totalScore;
    }

    const winner = this.players.find((p) => p.id === winnerId);
    this.roundResult = {
      winnerId,
      winnerName: winner?.name ?? 'Winner',
      reason,
      scores,
    };
    this.lastAction = {
      playerId: winnerId,
      playerName: winner?.name ?? 'Winner',
      type: 'win',
      timestamp: Date.now(),
    };
    this.broadcastState();
  }

  private async handleDisconnect(ws: WebSocket, explicitLeave = false): Promise<void> {
    const playerId = this.socketToPlayerId.get(ws);
    if (!playerId) return;
    this.socketToPlayerId.delete(ws);
    if (this.playerIdToSocket.get(playerId) === ws) {
      this.playerIdToSocket.delete(playerId);
    }

    const player = this.players.find((p) => p.id === playerId);
    if (!player) return;

    if (this.status === 'waiting' && explicitLeave) {
      this.players = this.players.filter((p) => p.id !== playerId);
    } else {
      player.connected = false;
    }

    const remainingHumans = this.players.filter((p) => !p.isAI && p.connected);
    if (remainingHumans.length === 0) {
      if (explicitLeave && this.status === 'waiting') {
        await this.resetRoomIfEmpty();
      } else {
        // Keep room alive for 90s grace period so players can refresh / reconnect!
        await this.clearAlarm();
        this.pendingAlarm = { kind: 'cleanup' };
        await this.ctx.storage.setAlarm(Date.now() + 90_000);
      }
      return;
    }

    if (this.hostId === playerId) {
      this.hostId = remainingHumans[0].id;
    }

    if (this.status === 'playing' && this.players[this.currentTurnIndex]?.id === playerId) {
      await this.startTurn();
    } else {
      this.broadcastState();
    }
  }
}

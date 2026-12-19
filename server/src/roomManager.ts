import crypto from 'node:crypto';
import type { Server } from 'socket.io';
import {
  AIDifficulty,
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

interface RoomInternal {
  code: string;
  hostId: string;
  status: RoomStatus;
  settings: RoomSettings;
  players: PlayerPrivate[];
  socketByPlayerId: Map<string, string>;
  pool: Tile[];
  table: TileSet[];
  currentTurnIndex: number;
  turnStartedAt: number | null;
  turnNumber: number;
  consecutiveEmptyDraws: number;
  lastAction?: GameStateSnapshot['lastAction'];
  roundResult?: GameStateSnapshot['roundResult'];
  turnTimer?: ReturnType<typeof setTimeout>;
  aiTimer?: ReturnType<typeof setTimeout>;
  createdAt: number;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AI_PROFILES = [
  { name: 'AI 熊貓仔', avatar: '🐼' },
  { name: 'AI 狐狸仔', avatar: '🦊' },
  { name: 'AI 兔仔', avatar: '🐰' },
  { name: 'AI 獅子王', avatar: '🦁' },
];
const ALLOWED_EMOJIS = new Set(['👏', '🎉', '😂', '😮', '🤔', '❤️', '🔥', '💪', '🌟', '🥳']);

export class RoomManager {
  private rooms = new Map<string, RoomInternal>();
  private socketToRoom = new Map<string, { roomCode: string; playerId: string }>();

  constructor(private io: Server) {}

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }

  private generatePlayerId(): string {
    return crypto.randomBytes(6).toString('hex');
  }

  private clearTimers(room: RoomInternal): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = undefined;
    }
    if (room.aiTimer) {
      clearTimeout(room.aiTimer);
      room.aiTimer = undefined;
    }
  }

  private buildSnapshot(room: RoomInternal, forPlayerId: string): GameStateSnapshot {
    const me = room.players.find((p) => p.id === forPlayerId);
    return {
      roomCode: room.code,
      hostId: room.hostId,
      status: room.status,
      settings: room.settings,
      players: room.players.map((p) => ({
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
      table: room.table,
      poolCount: room.pool.length,
      currentTurnIndex: room.currentTurnIndex,
      turnStartedAt: room.turnStartedAt,
      turnNumber: room.turnNumber,
      lastAction: room.lastAction,
      roundResult: room.roundResult,
    };
  }

  private broadcastState(room: RoomInternal): void {
    for (const player of room.players) {
      if (player.isAI) continue;
      const socketId = room.socketByPlayerId.get(player.id);
      if (!socketId) continue;
      this.io.to(socketId).emit('room:state', this.buildSnapshot(room, player.id));
    }
  }

  createRoom(
    socketId: string,
    playerName: string,
    settings?: Partial<RoomSettings>,
    avatar?: string
  ): RoomActionResult {
    this.leaveRoom(socketId);

    const trimmedName = playerName.trim().slice(0, 18) || 'Player';
    const code = this.generateRoomCode();
    const playerId = this.generatePlayerId();

    const host: PlayerPrivate = {
      id: playerId,
      name: trimmedName,
      avatar: avatar || '🐼',
      isAI: false,
      tileCount: 0,
      hasInitialMeld: false,
      connected: true,
      score: 0,
      hand: [],
    };

    const room: RoomInternal = {
      code,
      hostId: playerId,
      status: 'waiting',
      settings: {
        maxPlayers: Math.min(4, Math.max(2, settings?.maxPlayers ?? 4)),
        turnTimeLimit: settings?.turnTimeLimit ?? 60,
      },
      players: [host],
      socketByPlayerId: new Map([[playerId, socketId]]),
      pool: [],
      table: [],
      currentTurnIndex: 0,
      turnStartedAt: null,
      turnNumber: 0,
      consecutiveEmptyDraws: 0,
      createdAt: Date.now(),
    };

    this.rooms.set(code, room);
    this.socketToRoom.set(socketId, { roomCode: code, playerId });
    this.broadcastState(room);

    return { ok: true, roomCode: code, playerId };
  }

  joinRoom(
    socketId: string,
    rawCode: string,
    playerName: string,
    avatar?: string
  ): RoomActionResult {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: 'ROOM_NOT_FOUND' };
    }
    if (room.status !== 'waiting') {
      return { ok: false, error: 'GAME_ALREADY_STARTED' };
    }
    if (room.players.length >= room.settings.maxPlayers) {
      return { ok: false, error: 'ROOM_FULL' };
    }

    this.leaveRoom(socketId);

    const trimmedName = playerName.trim().slice(0, 18) || `Player ${room.players.length + 1}`;
    const playerId = this.generatePlayerId();

    room.players.push({
      id: playerId,
      name: trimmedName,
      avatar: avatar || '🐰',
      isAI: false,
      tileCount: 0,
      hasInitialMeld: false,
      connected: true,
      score: 0,
      hand: [],
    });
    room.socketByPlayerId.set(playerId, socketId);
    this.socketToRoom.set(socketId, { roomCode: code, playerId });
    this.broadcastState(room);

    return { ok: true, roomCode: code, playerId };
  }

  updateSettings(socketId: string, partial: Partial<RoomSettings>): RoomActionResult {
    const ctx = this.getContext(socketId);
    if (!ctx) return { ok: false, error: 'NOT_IN_ROOM' };
    const { room, playerId } = ctx;
    if (room.hostId !== playerId) return { ok: false, error: 'NOT_HOST' };
    if (room.status !== 'waiting') return { ok: false, error: 'GAME_ALREADY_STARTED' };

    if (typeof partial.maxPlayers === 'number') {
      room.settings.maxPlayers = Math.min(4, Math.max(room.players.length, Math.max(2, partial.maxPlayers)));
    }
    if (typeof partial.turnTimeLimit === 'number') {
      room.settings.turnTimeLimit = Math.max(0, Math.min(300, partial.turnTimeLimit));
    }

    this.broadcastState(room);
    return { ok: true };
  }

  addAI(socketId: string, difficulty: AIDifficulty = 'medium'): RoomActionResult {
    const ctx = this.getContext(socketId);
    if (!ctx) return { ok: false, error: 'NOT_IN_ROOM' };
    const { room, playerId } = ctx;
    if (room.hostId !== playerId) return { ok: false, error: 'NOT_HOST' };
    if (room.status !== 'waiting') return { ok: false, error: 'GAME_ALREADY_STARTED' };
    if (room.players.length >= room.settings.maxPlayers) return { ok: false, error: 'ROOM_FULL' };

    const aiCount = room.players.filter((p) => p.isAI).length;
    const aiId = `ai-${this.generatePlayerId()}`;
    const profile = AI_PROFILES[aiCount % AI_PROFILES.length];

    room.players.push({
      id: aiId,
      name: profile.name,
      avatar: profile.avatar,
      isAI: true,
      aiDifficulty: difficulty,
      tileCount: 0,
      hasInitialMeld: false,
      connected: true,
      score: 0,
      hand: [],
    });

    this.broadcastState(room);
    return { ok: true };
  }

  removeAI(socketId: string, aiId: string): RoomActionResult {
    const ctx = this.getContext(socketId);
    if (!ctx) return { ok: false, error: 'NOT_IN_ROOM' };
    const { room, playerId } = ctx;
    if (room.hostId !== playerId) return { ok: false, error: 'NOT_HOST' };
    if (room.status !== 'waiting') return { ok: false, error: 'GAME_ALREADY_STARTED' };

    room.players = room.players.filter((p) => !(p.id === aiId && p.isAI));
    this.broadcastState(room);
    return { ok: true };
  }

  startGame(socketId: string): RoomActionResult {
    const ctx = this.getContext(socketId);
    if (!ctx) return { ok: false, error: 'NOT_IN_ROOM' };
    const { room, playerId } = ctx;
    if (room.hostId !== playerId) return { ok: false, error: 'NOT_HOST' };
    if (room.players.length < 2) return { ok: false, error: 'NEED_MORE_PLAYERS' };

    this.beginRound(room);
    return { ok: true };
  }

  private beginRound(room: RoomInternal): void {
    this.clearTimers(room);
    const deck = shuffleDeck(createDeck());

    for (const p of room.players) {
      p.hand = sortHandByNumber(deck.splice(0, INITIAL_HAND_SIZE));
      p.tileCount = p.hand.length;
      p.hasInitialMeld = false;
    }

    room.pool = deck;
    room.table = [];
    room.status = 'playing';
    room.currentTurnIndex = Math.floor(Math.random() * room.players.length);
    room.turnNumber = 1;
    room.consecutiveEmptyDraws = 0;
    room.lastAction = undefined;
    room.roundResult = undefined;

    this.startTurn(room);
  }

  private startTurn(room: RoomInternal): void {
    this.clearTimers(room);
    if (room.status !== 'playing') return;

    room.turnStartedAt = Date.now();
    this.broadcastState(room);

    const currentPlayer = room.players[room.currentTurnIndex];
    if (!currentPlayer) return;

    if (currentPlayer.isAI || !currentPlayer.connected) {
      room.aiTimer = setTimeout(() => {
        this.executeAITurn(room, currentPlayer);
      }, 1100);
      return;
    }

    if (room.settings.turnTimeLimit > 0) {
      room.turnTimer = setTimeout(() => {
        this.handleTimeout(room, currentPlayer.id);
      }, room.settings.turnTimeLimit * 1000);
    }
  }

  private handleTimeout(room: RoomInternal, expectedPlayerId: string): void {
    if (room.status !== 'playing') return;
    const current = room.players[room.currentTurnIndex];
    if (!current || current.id !== expectedPlayerId) return;

    this.performDraw(room, current, 'timeout');
  }

  private executeAITurn(room: RoomInternal, player: PlayerPrivate): void {
    if (room.status !== 'playing') return;
    const current = room.players[room.currentTurnIndex];
    if (!current || current.id !== player.id) return;

    // Disconnected human players simply auto-draw
    if (!player.isAI) {
      this.performDraw(room, player, 'draw');
      return;
    }

    const move = computeAIMove(
      room.table,
      player.hand,
      player.hasInitialMeld,
      player.aiDifficulty ?? 'medium'
    );

    if (move.action === 'play' && move.newTable && move.newHand) {
      const tilesPlayed = player.hand.length - move.newHand.length;
      room.table = move.newTable;
      player.hand = sortHandByNumber(move.newHand);
      player.tileCount = player.hand.length;
      player.hasInitialMeld = true;
      room.consecutiveEmptyDraws = 0;
      room.lastAction = {
        playerId: player.id,
        playerName: player.name,
        type: 'play',
        tilesPlayed,
        timestamp: Date.now(),
      };

      if (player.hand.length === 0) {
        this.finishRound(room, player.id, 'empty_hand');
        return;
      }

      this.advanceTurn(room);
    } else {
      this.performDraw(room, player, 'draw');
    }
  }

  commitTurn(socketId: string, newTable: TileSet[], newHand: Tile[]): RoomActionResult {
    const ctx = this.getContext(socketId);
    if (!ctx) return { ok: false, error: 'NOT_IN_ROOM' };
    const { room, playerId } = ctx;
    if (room.status !== 'playing') return { ok: false, error: 'GAME_NOT_PLAYING' };

    const current = room.players[room.currentTurnIndex];
    if (!current || current.id !== playerId) return { ok: false, error: 'NOT_YOUR_TURN' };

    const validation = validateTurnCommit(
      room.table,
      current.hand,
      newTable,
      newHand,
      current.hasInitialMeld
    );
    if (!validation.valid) {
      return { ok: false, error: validation.errorCode ?? 'INVALID_MOVE' };
    }

    const tilesPlayed = current.hand.length - newHand.length;
    room.table = normalizeTable(newTable);
    current.hand = newHand;
    current.tileCount = newHand.length;
    current.hasInitialMeld = true;
    room.consecutiveEmptyDraws = 0;
    room.lastAction = {
      playerId: current.id,
      playerName: current.name,
      type: 'play',
      tilesPlayed,
      timestamp: Date.now(),
    };

    if (current.hand.length === 0) {
      this.finishRound(room, current.id, 'empty_hand');
      return { ok: true };
    }

    this.advanceTurn(room);
    return { ok: true };
  }

  drawTile(socketId: string): RoomActionResult {
    const ctx = this.getContext(socketId);
    if (!ctx) return { ok: false, error: 'NOT_IN_ROOM' };
    const { room, playerId } = ctx;
    if (room.status !== 'playing') return { ok: false, error: 'GAME_NOT_PLAYING' };

    const current = room.players[room.currentTurnIndex];
    if (!current || current.id !== playerId) return { ok: false, error: 'NOT_YOUR_TURN' };

    this.performDraw(room, current, 'draw');
    return { ok: true };
  }

  private performDraw(room: RoomInternal, player: PlayerPrivate, type: 'draw' | 'timeout'): void {
    if (room.pool.length > 0) {
      const drawn = room.pool.pop()!;
      player.hand = [...player.hand, drawn];
      player.tileCount = player.hand.length;
      room.consecutiveEmptyDraws = 0;
    } else {
      room.consecutiveEmptyDraws += 1;
    }

    room.lastAction = {
      playerId: player.id,
      playerName: player.name,
      type,
      timestamp: Date.now(),
    };

    // Stalemate check: pool is empty and every player passed once in a row
    if (room.pool.length === 0 && room.consecutiveEmptyDraws >= room.players.length) {
      let bestPlayer = room.players[0];
      let lowestPenalty = calculateHandPenalty(bestPlayer.hand);
      for (const p of room.players.slice(1)) {
        const pen = calculateHandPenalty(p.hand);
        if (pen < lowestPenalty) {
          lowestPenalty = pen;
          bestPlayer = p;
        }
      }
      this.finishRound(room, bestPlayer.id, 'pool_exhausted');
      return;
    }

    this.advanceTurn(room);
  }

  private advanceTurn(room: RoomInternal): void {
    room.currentTurnIndex = (room.currentTurnIndex + 1) % room.players.length;
    room.turnNumber += 1;
    this.startTurn(room);
  }

  private finishRound(
    room: RoomInternal,
    winnerId: string,
    reason: 'empty_hand' | 'pool_exhausted'
  ): void {
    this.clearTimers(room);
    room.status = 'finished';
    room.turnStartedAt = null;

    const scores = calculateRoundScores(room.players, winnerId);
    for (const entry of scores) {
      const p = room.players.find((pl) => pl.id === entry.playerId);
      if (p) p.score = entry.totalScore;
    }

    const winner = room.players.find((p) => p.id === winnerId);
    room.roundResult = {
      winnerId,
      winnerName: winner?.name ?? 'Winner',
      reason,
      scores,
    };
    room.lastAction = {
      playerId: winnerId,
      playerName: winner?.name ?? 'Winner',
      type: 'win',
      timestamp: Date.now(),
    };

    this.broadcastState(room);
  }

  sendEmoji(socketId: string, emoji: string): void {
    const ctx = this.getContext(socketId);
    if (!ctx) return;
    if (!ALLOWED_EMOJIS.has(emoji)) return;
    const { room, playerId } = ctx;
    const sender = room.players.find((p) => p.id === playerId);
    if (!sender) return;

    const payload = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      playerId: sender.id,
      playerName: sender.name,
      avatar: sender.avatar,
      emoji,
      timestamp: Date.now(),
    };

    for (const p of room.players) {
      if (p.isAI) continue;
      const targetSocket = room.socketByPlayerId.get(p.id);
      if (targetSocket) {
        this.io.to(targetSocket).emit('game:emoji', payload);
      }
    }
  }

  leaveRoom(socketId: string): void {
    const info = this.socketToRoom.get(socketId);
    if (!info) return;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(info.roomCode);
    if (!room) return;

    room.socketByPlayerId.delete(info.playerId);
    const player = room.players.find((p) => p.id === info.playerId);
    if (!player) return;

    if (room.status === 'waiting') {
      room.players = room.players.filter((p) => p.id !== info.playerId);
    } else {
      player.connected = false;
    }

    const remainingHumans = room.players.filter((p) => !p.isAI && p.connected);
    if (remainingHumans.length === 0) {
      this.clearTimers(room);
      this.rooms.delete(room.code);
      return;
    }

    if (room.hostId === info.playerId) {
      room.hostId = remainingHumans[0].id;
    }

    // If the disconnected player was currently taking their turn, trigger auto-draw shortly
    if (room.status === 'playing' && room.players[room.currentTurnIndex]?.id === info.playerId) {
      this.startTurn(room);
    } else {
      this.broadcastState(room);
    }
  }

  private getContext(socketId: string): { room: RoomInternal; playerId: string } | null {
    const info = this.socketToRoom.get(socketId);
    if (!info) return null;
    const room = this.rooms.get(info.roomCode);
    if (!room) return null;
    return { room, playerId: info.playerId };
  }
}

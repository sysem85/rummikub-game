import {
  AIDifficulty,
  EmojiReactionEvent,
  GameMode,
  GameStateSnapshot,
  INITIAL_HAND_SIZE,
  PlayerPrivate,
  RoomActionResult,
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
];

export class LocalSinglePlayerGame {
  private players: PlayerPrivate[] = [];
  private pool: Tile[] = [];
  private table: TileSet[] = [];
  private currentTurnIndex = 0;
  private turnStartedAt: number | null = null;
  private turnNumber = 1;
  private consecutiveEmptyDraws = 0;
  private status: 'playing' | 'finished' = 'playing';
  private turnTimeLimit: number;
  private gameMode: GameMode;
  private lastAction?: GameStateSnapshot['lastAction'];
  private roundResult?: GameStateSnapshot['roundResult'];
  private aiTimer?: ReturnType<typeof setTimeout>;
  private turnTimer?: ReturnType<typeof setTimeout>;
  private onUpdate: (snapshot: GameStateSnapshot) => void;
  private onEmoji?: (ev: EmojiReactionEvent) => void;

  constructor(
    playerName: string,
    avatar: string,
    aiCount: number,
    difficulty: AIDifficulty,
    turnTimeLimit: number,
    gameMode: GameMode,
    onUpdate: (snapshot: GameStateSnapshot) => void,
    onEmoji?: (ev: EmojiReactionEvent) => void
  ) {
    this.turnTimeLimit = turnTimeLimit;
    this.gameMode = aiCount >= 4 ? 'xp' : gameMode;
    this.onUpdate = onUpdate;
    this.onEmoji = onEmoji;

    this.players = [
      {
        id: 'human',
        name: playerName.trim() || 'Player',
        avatar: avatar || '🐼',
        isAI: false,
        tileCount: 0,
        hasInitialMeld: false,
        connected: true,
        score: 0,
        hand: [],
      },
    ];

    for (let i = 0; i < aiCount; i++) {
      const prof = AI_PROFILES[i % AI_PROFILES.length];
      this.players.push({
        id: `ai-${i + 1}`,
        name: prof.name,
        avatar: prof.avatar,
        isAI: true,
        aiDifficulty: difficulty,
        tileCount: 0,
        hasInitialMeld: false,
        connected: true,
        score: 0,
        hand: [],
      });
    }

    this.startNewRound();
  }

  destroy(): void {
    if (this.aiTimer) clearTimeout(this.aiTimer);
    if (this.turnTimer) clearTimeout(this.turnTimer);
  }

  startNewRound(): void {
    this.destroy();
    const deck = shuffleDeck(createDeck(this.gameMode));
    for (const p of this.players) {
      p.hand = sortHandByNumber(deck.splice(0, INITIAL_HAND_SIZE));
      p.tileCount = p.hand.length;
      p.hasInitialMeld = false;
    }
    this.pool = deck;
    this.table = [];
    this.status = 'playing';
    this.currentTurnIndex = 0; // Human goes first in single player for great UX
    this.turnNumber = 1;
    this.consecutiveEmptyDraws = 0;
    this.lastAction = undefined;
    this.roundResult = undefined;
    this.startTurn();
  }

  private emit(): void {
    const me = this.players[0];
    this.onUpdate({
      roomCode: 'SOLO',
      hostId: 'human',
      status: this.status,
      settings: {
        maxPlayers: this.players.length,
        turnTimeLimit: this.turnTimeLimit,
        gameMode: this.gameMode,
      },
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
      myPlayerId: 'human',
      myHand: [...me.hand],
      table: this.table,
      poolCount: this.pool.length,
      currentTurnIndex: this.currentTurnIndex,
      turnStartedAt: this.turnStartedAt,
      turnNumber: this.turnNumber,
      lastAction: this.lastAction,
      roundResult: this.roundResult,
    });
  }

  private startTurn(): void {
    this.destroy();
    if (this.status !== 'playing') return;

    this.turnStartedAt = Date.now();
    this.emit();

    const current = this.players[this.currentTurnIndex];
    if (current.isAI) {
      this.aiTimer = setTimeout(() => this.runAI(current), 950);
    } else if (this.turnTimeLimit > 0) {
      this.turnTimer = setTimeout(() => {
        if (this.status === 'playing' && this.players[this.currentTurnIndex]?.id === 'human') {
          this.performDraw(current, 'timeout');
        }
      }, this.turnTimeLimit * 1000);
    }
  }

  private runAI(ai: PlayerPrivate): void {
    if (this.status !== 'playing') return;
    const move = computeAIMove(this.table, ai.hand, ai.hasInitialMeld, ai.aiDifficulty ?? 'medium');
    if (move.action === 'play' && move.newTable && move.newHand) {
      const tilesPlayed = ai.hand.length - move.newHand.length;
      this.table = move.newTable;
      ai.hand = sortHandByNumber(move.newHand);
      ai.tileCount = ai.hand.length;
      ai.hasInitialMeld = true;
      this.consecutiveEmptyDraws = 0;
      this.lastAction = {
        playerId: ai.id,
        playerName: ai.name,
        type: 'play',
        tilesPlayed,
        timestamp: Date.now(),
      };
      if (tilesPlayed >= 3 && this.onEmoji) {
        this.onEmoji({
          id: `${Date.now()}-${ai.id}`,
          playerId: ai.id,
          playerName: ai.name,
          avatar: ai.avatar,
          emoji: tilesPlayed >= 5 ? '🔥' : '🌟',
          timestamp: Date.now(),
        });
      }
      if (ai.hand.length === 0) {
        this.finishRound(ai.id, 'empty_hand');
        return;
      }
      this.advanceTurn();
    } else {
      if (Math.random() < 0.35 && this.onEmoji) {
        this.onEmoji({
          id: `${Date.now()}-${ai.id}`,
          playerId: ai.id,
          playerName: ai.name,
          avatar: ai.avatar,
          emoji: '🤔',
          timestamp: Date.now(),
        });
      }
      this.performDraw(ai, 'draw');
    }
  }

  commitHumanTurn(newTable: TileSet[], newHand: Tile[]): RoomActionResult {
    if (this.status !== 'playing') return { ok: false, error: 'GAME_NOT_PLAYING' };
    const human = this.players[0];
    if (this.players[this.currentTurnIndex]?.id !== 'human') {
      return { ok: false, error: 'NOT_YOUR_TURN' };
    }

    const check = validateTurnCommit(this.table, human.hand, newTable, newHand, human.hasInitialMeld);
    if (!check.valid) {
      return { ok: false, error: check.errorCode ?? 'INVALID_SET' };
    }

    const tilesPlayed = human.hand.length - newHand.length;
    this.table = normalizeTable(newTable);
    human.hand = newHand;
    human.tileCount = newHand.length;
    human.hasInitialMeld = true;
    this.consecutiveEmptyDraws = 0;
    this.lastAction = {
      playerId: human.id,
      playerName: human.name,
      type: 'play',
      tilesPlayed,
      timestamp: Date.now(),
    };

    if (human.hand.length === 0) {
      this.finishRound(human.id, 'empty_hand');
      return { ok: true };
    }

    this.advanceTurn();
    return { ok: true };
  }

  drawHumanTile(): RoomActionResult {
    if (this.status !== 'playing') return { ok: false, error: 'GAME_NOT_PLAYING' };
    const human = this.players[0];
    if (this.players[this.currentTurnIndex]?.id !== 'human') {
      return { ok: false, error: 'NOT_YOUR_TURN' };
    }
    this.performDraw(human, 'draw');
    return { ok: true };
  }

  private performDraw(player: PlayerPrivate, type: 'draw' | 'timeout'): void {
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
      let bestPen = calculateHandPenalty(best.hand);
      for (const p of this.players.slice(1)) {
        const pen = calculateHandPenalty(p.hand);
        if (pen < bestPen) {
          best = p;
          bestPen = pen;
        }
      }
      this.finishRound(best.id, 'pool_exhausted');
      return;
    }

    this.advanceTurn();
  }

  private advanceTurn(): void {
    this.currentTurnIndex = (this.currentTurnIndex + 1) % this.players.length;
    this.turnNumber += 1;
    this.startTurn();
  }

  private finishRound(winnerId: string, reason: 'empty_hand' | 'pool_exhausted'): void {
    this.destroy();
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
    this.emit();
  }
}

export type TileColor = 'red' | 'blue' | 'orange' | 'black';

export interface Tile {
  id: string;
  color: TileColor;
  /** 1-13 for number tiles, 0 for jokers */
  value: number;
  isJoker: boolean;
}

export interface TileSet {
  id: string;
  tiles: Tile[];
}

export type AIDifficulty = 'easy' | 'medium' | 'hard';

export interface PlayerPublic {
  id: string;
  name: string;
  avatar: string;
  isAI: boolean;
  aiDifficulty?: AIDifficulty;
  tileCount: number;
  hasInitialMeld: boolean;
  connected: boolean;
  score: number;
}

export interface PlayerPrivate extends PlayerPublic {
  hand: Tile[];
}

export type RoomStatus = 'waiting' | 'playing' | 'finished';

export type GameMode = 'standard' | 'xp';

export interface RoomSettings {
  maxPlayers: number; // 2-6
  turnTimeLimit: number; // seconds: 0 = unlimited, 60, 90, 120
  gameMode?: GameMode; // standard (106 tiles) or xp (160 tiles, 5-6 players)
  allowHints?: boolean; // default true; host can disable hints in multiplayer
}

export interface RoundScoreEntry {
  playerId: string;
  playerName: string;
  isWinner: boolean;
  remainingTiles: Tile[];
  penalty: number;
  roundDelta: number;
  totalScore: number;
}

export interface GameStateSnapshot {
  roomCode: string;
  hostId: string;
  status: RoomStatus;
  settings: RoomSettings;
  players: PlayerPublic[];
  myPlayerId: string;
  myHand: Tile[];
  table: TileSet[];
  poolCount: number;
  currentTurnIndex: number;
  turnStartedAt: number | null;
  turnNumber: number;
  lastAction?: {
    playerId: string;
    playerName: string;
    type: 'play' | 'draw' | 'timeout' | 'win';
    tilesPlayed?: number;
    timestamp: number;
  };
  roundResult?: {
    winnerId: string;
    winnerName: string;
    reason: 'empty_hand' | 'pool_exhausted';
    scores: RoundScoreEntry[];
  };
}

export interface MoveValidationResult {
  valid: boolean;
  errorCode?:
    | 'TILE_MISMATCH'
    | 'TABLE_TILE_RETURNED'
    | 'NO_TILE_PLAYED'
    | 'INVALID_SET'
    | 'INITIAL_MELD_TOUCHED_TABLE'
    | 'INITIAL_MELD_UNDER_30';
  invalidSetIds?: string[];
  meldPoints?: number;
}

export interface SetValidationResult {
  valid: boolean;
  type?: 'group' | 'run';
  points: number;
  normalizedTiles?: Tile[];
}

// Socket.io event payloads
export interface CreateRoomPayload {
  playerName: string;
  avatar?: string;
  settings?: Partial<RoomSettings>;
}

export interface JoinRoomPayload {
  roomCode: string;
  playerName: string;
  avatar?: string;
}

export interface EmojiReactionEvent {
  id: string;
  playerId: string;
  playerName: string;
  avatar: string;
  emoji: string;
  timestamp: number;
}

export interface RoomActionResult {
  ok: boolean;
  error?: string;
  roomCode?: string;
  playerId?: string;
}

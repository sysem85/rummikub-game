import {
  GameMode,
  MoveValidationResult,
  PlayerPrivate,
  RoundScoreEntry,
  SetValidationResult,
  Tile,
  TileColor,
  TileSet,
} from './types.js';

export const TILE_COLORS: TileColor[] = ['red', 'blue', 'orange', 'black'];
export const INITIAL_HAND_SIZE = 14;
export const INITIAL_MELD_MIN_POINTS = 30;
export const JOKER_PENALTY = 30;

export function createDeck(mode: GameMode = 'standard'): Tile[] {
  const deck: Tile[] = [];
  const copies = mode === 'xp' ? (['a', 'b', 'c'] as const) : (['a', 'b'] as const);
  for (const copy of copies) {
    for (const color of TILE_COLORS) {
      for (let value = 1; value <= 13; value++) {
        deck.push({
          id: `${color}-${value}-${copy}`,
          color,
          value,
          isJoker: false,
        });
      }
    }
  }
  deck.push({ id: 'joker-red-a', color: 'red', value: 0, isJoker: true });
  deck.push({ id: 'joker-black-a', color: 'black', value: 0, isJoker: true });
  if (mode === 'xp') {
    deck.push({ id: 'joker-red-b', color: 'red', value: 0, isJoker: true });
    deck.push({ id: 'joker-black-b', color: 'black', value: 0, isJoker: true });
  }
  return deck;
}

export function shuffleDeck(tiles: Tile[], rng: () => number = Math.random): Tile[] {
  const arr = [...tiles];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function sortHandByNumber(hand: Tile[]): Tile[] {
  return [...hand].sort((a, b) => {
    if (a.isJoker && b.isJoker) return a.id.localeCompare(b.id);
    if (a.isJoker) return 1;
    if (b.isJoker) return -1;
    if (a.value !== b.value) return a.value - b.value;
    const colorDiff = TILE_COLORS.indexOf(a.color) - TILE_COLORS.indexOf(b.color);
    if (colorDiff !== 0) return colorDiff;
    return a.id.localeCompare(b.id);
  });
}

export function sortHandByColor(hand: Tile[]): Tile[] {
  return [...hand].sort((a, b) => {
    if (a.isJoker && b.isJoker) return a.id.localeCompare(b.id);
    if (a.isJoker) return 1;
    if (b.isJoker) return -1;
    const colorDiff = TILE_COLORS.indexOf(a.color) - TILE_COLORS.indexOf(b.color);
    if (colorDiff !== 0) return colorDiff;
    if (a.value !== b.value) return a.value - b.value;
    return a.id.localeCompare(b.id);
  });
}

export function validateGroup(tiles: Tile[]): SetValidationResult {
  if (tiles.length < 3 || tiles.length > 4) {
    return { valid: false, points: 0 };
  }
  const nonJokers = tiles.filter((t) => !t.isJoker);
  const jokers = tiles.filter((t) => t.isJoker);
  if (nonJokers.length === 0) {
    return { valid: false, points: 0 };
  }

  const targetValue = nonJokers[0].value;
  const seenColors = new Set<TileColor>();

  for (const t of nonJokers) {
    if (t.value !== targetValue) return { valid: false, points: 0 };
    if (seenColors.has(t.color)) return { valid: false, points: 0 };
    seenColors.add(t.color);
  }

  const normalized = [
    ...nonJokers.sort((a, b) => TILE_COLORS.indexOf(a.color) - TILE_COLORS.indexOf(b.color)),
    ...jokers,
  ];

  return {
    valid: true,
    type: 'group',
    points: targetValue * tiles.length,
    normalizedTiles: normalized,
  };
}

/** Check if tiles in their exact current array order form a valid run */
function isOrderedRunValid(tiles: Tile[]): { valid: boolean; startVal: number } {
  const firstNonJokerIdx = tiles.findIndex((t) => !t.isJoker);
  if (firstNonJokerIdx === -1) return { valid: false, startVal: 0 };

  const color = tiles[firstNonJokerIdx].color;
  const startVal = tiles[firstNonJokerIdx].value - firstNonJokerIdx;
  const endVal = startVal + tiles.length - 1;
  if (startVal < 1 || endVal > 13) return { valid: false, startVal: 0 };

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (!t.isJoker) {
      if (t.color !== color) return { valid: false, startVal: 0 };
      if (t.value !== startVal + i) return { valid: false, startVal: 0 };
    }
  }
  return { valid: true, startVal };
}

export function validateRun(tiles: Tile[]): SetValidationResult {
  if (tiles.length < 3 || tiles.length > 13) {
    return { valid: false, points: 0 };
  }

  const nonJokers = tiles.filter((t) => !t.isJoker);
  const jokers = tiles.filter((t) => t.isJoker);
  if (nonJokers.length === 0) {
    return { valid: false, points: 0 };
  }

  const color = nonJokers[0].color;
  const values = new Set<number>();
  for (const t of nonJokers) {
    if (t.color !== color) return { valid: false, points: 0 };
    if (values.has(t.value)) return { valid: false, points: 0 };
    values.add(t.value);
  }

  const sortedNonJokers = [...nonJokers].sort((a, b) => a.value - b.value);
  const minVal = sortedNonJokers[0].value;
  const maxVal = sortedNonJokers[sortedNonJokers.length - 1].value;
  const span = maxVal - minVal + 1;
  const gapsNeeded = span - sortedNonJokers.length;

  if (gapsNeeded > jokers.length) {
    return { valid: false, points: 0 };
  }

  // Compute maximum valid points (preferring higher end for remaining jokers)
  const extraJokers = jokers.length - gapsNeeded;
  const roomRight = 13 - maxVal;
  const addRight = Math.min(extraJokers, roomRight);
  const addLeft = extraJokers - addRight;
  const bestStart = minVal - addLeft;
  const bestEnd = maxVal + addRight;

  if (bestStart < 1 || bestEnd > 13) {
    return { valid: false, points: 0 };
  }

  const maxPoints = ((bestStart + bestEnd) * tiles.length) / 2;

  // If the player's current ordering is already a valid run, preserve it;
  // otherwise build a clean ascending run placing jokers in gaps and ends.
  const orderedCheck = isOrderedRunValid(tiles);
  let normalizedTiles: Tile[];
  if (orderedCheck.valid) {
    normalizedTiles = [...tiles];
  } else {
    normalizedTiles = [];
    let jokerIdx = 0;
    const byVal = new Map<number, Tile>();
    for (const t of sortedNonJokers) byVal.set(t.value, t);

    for (let v = bestStart; v <= bestEnd; v++) {
      const existing = byVal.get(v);
      if (existing) {
        normalizedTiles.push(existing);
      } else {
        normalizedTiles.push(jokers[jokerIdx++]);
      }
    }
  }

  return {
    valid: true,
    type: 'run',
    points: maxPoints,
    normalizedTiles,
  };
}

export function validateSet(tiles: Tile[]): SetValidationResult {
  if (tiles.length < 3) return { valid: false, points: 0 };
  const runRes = validateRun(tiles);
  const groupRes = validateGroup(tiles);
  if (runRes.valid && groupRes.valid) {
    return groupRes.points > runRes.points ? groupRes : runRes;
  }
  if (runRes.valid) return runRes;
  return groupRes;
}

export function getSetSignature(tiles: Tile[]): string {
  return tiles
    .map((t) => t.id)
    .sort()
    .join('|');
}

export function validateTurnCommit(
  previousTable: TileSet[],
  previousHand: Tile[],
  newTable: TileSet[],
  newHand: Tile[],
  hasInitialMeld: boolean
): MoveValidationResult {
  const cleanNewTable = newTable.filter((s) => s.tiles.length > 0);

  // 1. Tile conservation check
  const prevAllIds = new Set<string>();
  const prevTableIds = new Set<string>();
  for (const s of previousTable) {
    for (const t of s.tiles) {
      prevAllIds.add(t.id);
      prevTableIds.add(t.id);
    }
  }
  for (const t of previousHand) {
    prevAllIds.add(t.id);
  }

  const newAllIds = new Set<string>();
  const newTableIds = new Set<string>();
  for (const s of cleanNewTable) {
    for (const t of s.tiles) {
      if (newAllIds.has(t.id)) {
        return { valid: false, errorCode: 'TILE_MISMATCH' };
      }
      newAllIds.add(t.id);
      newTableIds.add(t.id);
    }
  }
  for (const t of newHand) {
    if (newAllIds.has(t.id)) {
      return { valid: false, errorCode: 'TILE_MISMATCH' };
    }
    newAllIds.add(t.id);
  }

  if (prevAllIds.size !== newAllIds.size) {
    return { valid: false, errorCode: 'TILE_MISMATCH' };
  }
  for (const id of prevAllIds) {
    if (!newAllIds.has(id)) {
      return { valid: false, errorCode: 'TILE_MISMATCH' };
    }
  }

  // 2. Table tiles cannot return to hand
  for (const id of prevTableIds) {
    if (!newTableIds.has(id)) {
      return { valid: false, errorCode: 'TABLE_TILE_RETURNED' };
    }
  }

  // 3. Must play at least 1 tile from hand
  if (newHand.length >= previousHand.length) {
    return { valid: false, errorCode: 'NO_TILE_PLAYED' };
  }

  // 4. All sets on new table must be valid
  const invalidSetIds: string[] = [];
  const setPoints = new Map<string, number>();
  for (const s of cleanNewTable) {
    const res = validateSet(s.tiles);
    if (!res.valid) {
      invalidSetIds.push(s.id);
    } else {
      setPoints.set(s.id, res.points);
    }
  }
  if (invalidSetIds.length > 0) {
    return { valid: false, errorCode: 'INVALID_SET', invalidSetIds };
  }

  // 5. Initial meld check (>= 30 points strictly from hand, no modifying existing table sets)
  if (!hasInitialMeld) {
    const remainingPrevSigs = new Map<string, number>();
    for (const s of previousTable) {
      if (s.tiles.length === 0) continue;
      const sig = getSetSignature(s.tiles);
      remainingPrevSigs.set(sig, (remainingPrevSigs.get(sig) ?? 0) + 1);
    }

    let meldPoints = 0;
    for (const s of cleanNewTable) {
      const sig = getSetSignature(s.tiles);
      const count = remainingPrevSigs.get(sig) ?? 0;
      if (count > 0) {
        remainingPrevSigs.set(sig, count - 1);
      } else {
        // This is a newly created set; verify it contains NO previous table tiles
        for (const t of s.tiles) {
          if (prevTableIds.has(t.id)) {
            return { valid: false, errorCode: 'INITIAL_MELD_TOUCHED_TABLE' };
          }
        }
        meldPoints += setPoints.get(s.id) ?? 0;
      }
    }

    for (const leftover of remainingPrevSigs.values()) {
      if (leftover > 0) {
        return { valid: false, errorCode: 'INITIAL_MELD_TOUCHED_TABLE' };
      }
    }

    if (meldPoints < INITIAL_MELD_MIN_POINTS) {
      return { valid: false, errorCode: 'INITIAL_MELD_UNDER_30', meldPoints };
    }

    return { valid: true, meldPoints };
  }

  return { valid: true };
}

export function normalizeTable(table: TileSet[]): TileSet[] {
  return table
    .filter((s) => s.tiles.length > 0)
    .map((s) => {
      const res = validateSet(s.tiles);
      return {
        id: s.id,
        tiles: res.valid && res.normalizedTiles ? res.normalizedTiles : s.tiles,
      };
    });
}

export function calculateHandPenalty(hand: Tile[]): number {
  return hand.reduce((sum, t) => sum + (t.isJoker ? JOKER_PENALTY : t.value), 0);
}

export function calculateRoundScores(
  players: PlayerPrivate[],
  winnerId: string
): RoundScoreEntry[] {
  const penalties = new Map<string, number>();
  let totalLoserPenalty = 0;

  for (const p of players) {
    const pen = calculateHandPenalty(p.hand);
    penalties.set(p.id, pen);
    if (p.id !== winnerId) {
      totalLoserPenalty += pen;
    }
  }

  return players.map((p) => {
    const isWinner = p.id === winnerId;
    const pen = penalties.get(p.id) ?? 0;
    const delta = isWinner ? totalLoserPenalty : -pen;
    return {
      playerId: p.id,
      playerName: p.name,
      isWinner,
      remainingTiles: [...p.hand],
      penalty: pen,
      roundDelta: delta,
      totalScore: p.score + delta,
    };
  });
}

let setCounter = 0;
export function createSetId(prefix = 'set'): string {
  setCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${setCounter}`;
}

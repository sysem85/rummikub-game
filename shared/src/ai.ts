import {
  INITIAL_MELD_MIN_POINTS,
  TILE_COLORS,
  createSetId,
  normalizeTable,
  validateSet,
  validateTurnCommit,
} from './rules.js';
import { AIDifficulty, Tile, TileSet } from './types.js';

export interface AIMoveResult {
  action: 'play' | 'draw';
  newTable?: TileSet[];
  newHand?: Tile[];
  tilesPlayed?: number;
}

interface CandidateSet {
  tiles: Tile[];
  mask: bigint; // bitmask of hand indices
  points: number;
  jokerCount: number;
}

function generateHandCandidates(hand: Tile[]): CandidateSet[] {
  const candidates: CandidateSet[] = [];
  const seenMasks = new Set<bigint>();
  const jokers: { tile: Tile; idx: number }[] = [];
  const byValue = new Map<number, { tile: Tile; idx: number }[]>();
  const byColor = new Map<string, { tile: Tile; idx: number }[]>();

  hand.forEach((tile, idx) => {
    if (tile.isJoker) {
      jokers.push({ tile, idx });
    } else {
      const vList = byValue.get(tile.value) ?? [];
      vList.push({ tile, idx });
      byValue.set(tile.value, vList);

      const cList = byColor.get(tile.color) ?? [];
      cList.push({ tile, idx });
      byColor.set(tile.color, cList);
    }
  });

  const addCandidate = (items: { tile: Tile; idx: number }[]) => {
    let mask = 0n;
    for (const it of items) mask |= 1n << BigInt(it.idx);
    if (seenMasks.has(mask)) return;
    const res = validateSet(items.map((it) => it.tile));
    if (!res.valid) return;
    seenMasks.add(mask);
    candidates.push({
      tiles: res.normalizedTiles ?? items.map((it) => it.tile),
      mask,
      points: res.points,
      jokerCount: items.filter((it) => it.tile.isJoker).length,
    });
  };

  // 1. Groups: pick 1 tile per distinct color for each value
  for (const [, list] of byValue) {
    // Deduplicate by color (keep first index per color for candidate generation)
    const perColor: { tile: Tile; idx: number }[] = [];
    for (const color of TILE_COLORS) {
      const found = list.find((it) => it.tile.color === color);
      if (found) perColor.push(found);
    }

    const n = perColor.length;
    // Subsets of size 2..4 of perColor + jokers to reach size 3 or 4
    for (let sub = 1; sub < 1 << n; sub++) {
      const chosen: { tile: Tile; idx: number }[] = [];
      for (let i = 0; i < n; i++) {
        if (sub & (1 << i)) chosen.push(perColor[i]);
      }
      if (chosen.length >= 3) {
        addCandidate(chosen);
      }
      if (chosen.length === 2 && jokers.length >= 1) {
        addCandidate([...chosen, jokers[0]]);
        if (jokers.length >= 2) addCandidate([...chosen, jokers[0], jokers[1]]);
      }
      if (chosen.length === 3 && jokers.length >= 1) {
        addCandidate([...chosen, jokers[0]]);
      }
      if (chosen.length === 1 && jokers.length >= 2) {
        addCandidate([...chosen, jokers[0], jokers[1]]);
      }
    }
  }

  // 2. Runs: for each color, pick consecutive windows 1..13 using available tiles + jokers
  for (const [, list] of byColor) {
    const byVal = new Map<number, { tile: Tile; idx: number }>();
    for (const it of list) {
      if (!byVal.has(it.tile.value)) byVal.set(it.tile.value, it);
    }

    for (let start = 1; start <= 11; start++) {
      for (let end = start + 2; end <= 13; end++) {
        const len = end - start + 1;
        const chosen: { tile: Tile; idx: number }[] = [];
        let missing = 0;
        for (let v = start; v <= end; v++) {
          const found = byVal.get(v);
          if (found) chosen.push(found);
          else missing++;
        }
        if (missing <= jokers.length && chosen.length >= 1 && len >= 3) {
          const withJokers = [...chosen, ...jokers.slice(0, missing)];
          addCandidate(withJokers);
        }
      }
    }
  }

  // Sort promising candidates first (more tiles, fewer jokers, more points)
  candidates.sort((a, b) => {
    if (b.tiles.length !== a.tiles.length) return b.tiles.length - a.tiles.length;
    if (a.jokerCount !== b.jokerCount) return a.jokerCount - b.jokerCount;
    return b.points - a.points;
  });

  return candidates;
}

function findBestDisjointSets(
  hand: Tile[],
  minPoints: number
): { sets: Tile[][]; usedMask: bigint; totalPoints: number; totalTiles: number } {
  const candidates = generateHandCandidates(hand);
  let bestSets: CandidateSet[] = [];
  let bestMask = 0n;
  let bestScore = -1;
  let bestPoints = 0;
  let bestTiles = 0;

  let nodesVisited = 0;
  const MAX_NODES = 5000;

  const current: CandidateSet[] = [];

  function dfs(index: number, usedMask: bigint, points: number, tileCount: number, jokersUsed: number) {
    if (++nodesVisited > MAX_NODES) return;

    if (points >= minPoints && tileCount > 0) {
      // Favor playing more tiles; slightly prefer keeping jokers if tileCount is tied (unless clearing hand)
      const clearsHandBonus = tileCount === hand.length ? 1000 : 0;
      const score = clearsHandBonus + tileCount * 100 + points - jokersUsed * 15;
      if (score > bestScore) {
        bestScore = score;
        bestSets = [...current];
        bestMask = usedMask;
        bestPoints = points;
        bestTiles = tileCount;
      }
    }

    for (let i = index; i < candidates.length; i++) {
      const c = candidates[i];
      if ((usedMask & c.mask) !== 0n) continue;
      current.push(c);
      dfs(
        i + 1,
        usedMask | c.mask,
        points + c.points,
        tileCount + c.tiles.length,
        jokersUsed + c.jokerCount
      );
      current.pop();
      if (nodesVisited > MAX_NODES) return;
    }
  }

  dfs(0, 0n, 0, 0, 0);

  return {
    sets: bestSets.map((c) => c.tiles),
    usedMask: bestMask,
    totalPoints: bestPoints,
    totalTiles: bestTiles,
  };
}

function tryDirectExtensions(table: TileSet[], hand: Tile[]): { table: TileSet[]; hand: Tile[]; changed: boolean } {
  const nextTable = table.map((s) => ({ id: s.id, tiles: [...s.tiles] }));
  let nextHand = [...hand];
  let anyChanged = false;
  let passChanged = true;

  while (passChanged) {
    passChanged = false;
    // Try non-jokers first so we don't waste jokers on trivial extensions
    const orderedHand = [...nextHand].sort((a, b) => Number(a.isJoker) - Number(b.isJoker));
    for (const tile of orderedHand) {
      // Avoid dumping a lone joker onto an existing set unless it wins the game
      if (tile.isJoker && nextHand.length > 1) continue;

      let placed = false;
      for (let i = 0; i < nextTable.length; i++) {
        const candidateTiles = [...nextTable[i].tiles, tile];
        const res = validateSet(candidateTiles);
        if (res.valid) {
          nextTable[i] = {
            id: nextTable[i].id,
            tiles: res.normalizedTiles ?? candidateTiles,
          };
          nextHand = nextHand.filter((t) => t.id !== tile.id);
          placed = true;
          passChanged = true;
          anyChanged = true;
          break;
        }
      }
      if (placed) break;
    }
  }

  return { table: nextTable, hand: nextHand, changed: anyChanged };
}

function tryRunSplits(table: TileSet[], hand: Tile[]): { table: TileSet[]; hand: Tile[]; changed: boolean } {
  const nextTable = table.map((s) => ({ id: s.id, tiles: [...s.tiles] }));
  let nextHand = [...hand];
  let anyChanged = false;

  for (let h = 0; h < nextHand.length; h++) {
    const tile = nextHand[h];
    if (tile.isJoker) continue;

    for (let i = 0; i < nextTable.length; i++) {
      const set = nextTable[i];
      if (set.tiles.length < 5) continue;
      const setRes = validateSet(set.tiles);
      if (!setRes.valid || setRes.type !== 'run' || !setRes.normalizedTiles) continue;

      const norm = setRes.normalizedTiles;
      // Find index where tile.value matches an interior position (idx >= 2 && idx <= norm.length - 3)
      const firstNonJoker = norm.findIndex((t) => !t.isJoker);
      if (firstNonJoker === -1 || norm[firstNonJoker].color !== tile.color) continue;
      const startVal = norm[firstNonJoker].value - firstNonJoker;
      const splitIdx = tile.value - startVal;

      if (splitIdx >= 2 && splitIdx <= norm.length - 3) {
        const leftTiles = [...norm.slice(0, splitIdx), tile];
        const rightTiles = [...norm.slice(splitIdx)];
        const leftRes = validateSet(leftTiles);
        const rightRes = validateSet(rightTiles);
        if (leftRes.valid && rightRes.valid) {
          nextTable[i] = { id: set.id, tiles: leftRes.normalizedTiles ?? leftTiles };
          nextTable.push({ id: createSetId('ai'), tiles: rightRes.normalizedTiles ?? rightTiles });
          nextHand = nextHand.filter((t) => t.id !== tile.id);
          anyChanged = true;
          return { table: nextTable, hand: nextHand, changed: true };
        }
      }
    }
  }

  return { table: nextTable, hand: nextHand, changed: anyChanged };
}

function tryJokerSwap(table: TileSet[], hand: Tile[]): { table: TileSet[]; hand: Tile[]; changed: boolean } {
  const nextTable = table.map((s) => ({ id: s.id, tiles: [...s.tiles] }));

  for (let i = 0; i < nextTable.length; i++) {
    const set = nextTable[i];
    const jokerIdx = set.tiles.findIndex((t) => t.isJoker);
    if (jokerIdx === -1) continue;
    const jokerTile = set.tiles[jokerIdx];

    for (const replacement of hand) {
      if (replacement.isJoker) continue;
      const swappedSet = [...set.tiles];
      swappedSet[jokerIdx] = replacement;
      const swappedRes = validateSet(swappedSet);
      if (!swappedRes.valid) continue;

      // Try using the freed joker together with remaining hand tiles to form a new valid set
      const remainingHand = hand.filter((t) => t.id !== replacement.id);
      const handWithJoker = [...remainingHand, jokerTile];
      const candidates = generateHandCandidates(handWithJoker).filter((c) =>
        c.tiles.some((t) => t.id === jokerTile.id)
      );
      if (candidates.length > 0) {
        const chosen = candidates[0];
        const usedIds = new Set(chosen.tiles.map((t) => t.id));
        const finalHand = remainingHand.filter((t) => !usedIds.has(t.id));
        nextTable[i] = { id: set.id, tiles: swappedRes.normalizedTiles ?? swappedSet };
        nextTable.push({ id: createSetId('ai'), tiles: chosen.tiles });
        return { table: nextTable, hand: finalHand, changed: true };
      }
    }
  }

  return { table: nextTable, hand, changed: false };
}

function tryBorrowFromTable(table: TileSet[], hand: Tile[]): { table: TileSet[]; hand: Tile[]; changed: boolean } {
  const nextTable = table.map((s) => ({ id: s.id, tiles: [...s.tiles] }));

  for (let i = 0; i < nextTable.length; i++) {
    const set = nextTable[i];
    if (set.tiles.length < 4) continue;

    for (let tIdx = 0; tIdx < set.tiles.length; tIdx++) {
      const borrowed = set.tiles[tIdx];
      const remainder = set.tiles.filter((_, idx) => idx !== tIdx);
      const remRes = validateSet(remainder);
      if (!remRes.valid) continue;

      const combined = [...hand, borrowed];
      const candidates = generateHandCandidates(combined).filter(
        (c) => c.tiles.some((t) => t.id === borrowed.id) && c.tiles.length >= 3
      );
      if (candidates.length > 0) {
        const chosen = candidates[0];
        const usedIds = new Set(chosen.tiles.map((t) => t.id));
        const finalHand = hand.filter((t) => !usedIds.has(t.id));
        if (finalHand.length < hand.length) {
          nextTable[i] = { id: set.id, tiles: remRes.normalizedTiles ?? remainder };
          nextTable.push({ id: createSetId('ai'), tiles: chosen.tiles });
          return { table: nextTable, hand: finalHand, changed: true };
        }
      }
    }
  }

  return { table: nextTable, hand, changed: false };
}

export function computeAIMove(
  table: TileSet[],
  hand: Tile[],
  hasInitialMeld: boolean,
  difficulty: AIDifficulty = 'medium'
): AIMoveResult {
  if (hand.length === 0) return { action: 'draw' };

  // Case 1: Initial Meld (>= 30 points strictly from hand)
  if (!hasInitialMeld) {
    const best = findBestDisjointSets(hand, INITIAL_MELD_MIN_POINTS);
    if (best.sets.length === 0) {
      return { action: 'draw' };
    }

    const usedIds = new Set<string>();
    const addedSets: TileSet[] = best.sets.map((tiles) => {
      tiles.forEach((t) => usedIds.add(t.id));
      return { id: createSetId('ai'), tiles };
    });

    const newTable = normalizeTable([...table, ...addedSets]);
    const newHand = hand.filter((t) => !usedIds.has(t.id));
    const check = validateTurnCommit(table, hand, newTable, newHand, false);

    if (check.valid) {
      return {
        action: 'play',
        newTable,
        newHand,
        tilesPlayed: hand.length - newHand.length,
      };
    }
    return { action: 'draw' };
  }

  // Case 2: Already melded — play new sets + extend/split/borrow/swap
  let curTable = table.map((s) => ({ id: s.id, tiles: [...s.tiles] }));
  let curHand = [...hand];

  // Step A: Play disjoint sets directly from hand
  const directSets = findBestDisjointSets(curHand, 0);
  if (directSets.sets.length > 0) {
    const setsToPlay =
      difficulty === 'easy' && directSets.sets.length > 1
        ? directSets.sets.slice(0, 1)
        : directSets.sets;
    const usedIds = new Set<string>();
    for (const tiles of setsToPlay) {
      tiles.forEach((t) => usedIds.add(t.id));
      curTable.push({ id: createSetId('ai'), tiles });
    }
    curHand = curHand.filter((t) => !usedIds.has(t.id));
  }

  // Step B: Iterative table manipulations
  let progress = true;
  let guard = 0;
  while (progress && curHand.length > 0 && guard < 12) {
    progress = false;
    guard++;

    const ext = tryDirectExtensions(curTable, curHand);
    if (ext.changed) {
      curTable = ext.table;
      curHand = ext.hand;
      progress = true;
      continue;
    }

    if (difficulty !== 'easy') {
      const split = tryRunSplits(curTable, curHand);
      if (split.changed) {
        curTable = split.table;
        curHand = split.hand;
        progress = true;
        continue;
      }

      const swap = tryJokerSwap(curTable, curHand);
      if (swap.changed) {
        curTable = swap.table;
        curHand = swap.hand;
        progress = true;
        continue;
      }
    }

    if (difficulty === 'hard') {
      const borrow = tryBorrowFromTable(curTable, curHand);
      if (borrow.changed) {
        curTable = borrow.table;
        curHand = borrow.hand;
        progress = true;
        continue;
      }
    }
  }

  if (curHand.length < hand.length) {
    const normalized = normalizeTable(curTable);
    const check = validateTurnCommit(table, hand, normalized, curHand, true);
    if (check.valid) {
      return {
        action: 'play',
        newTable: normalized,
        newHand: curHand,
        tilesPlayed: hand.length - curHand.length,
      };
    }
  }

  return { action: 'draw' };
}

export function findHintMove(
  table: TileSet[],
  hand: Tile[],
  hasInitialMeld: boolean
): AIMoveResult {
  return computeAIMove(table, hand, hasInitialMeld, 'hard');
}

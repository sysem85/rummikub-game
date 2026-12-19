import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAIMove,
  createDeck,
  validateGroup,
  validateRun,
  validateSet,
  validateTurnCommit,
} from './index.js';
import type { Tile, TileColor, TileSet } from './types.js';

const tile = (color: TileColor, value: number, copy = 'a'): Tile => ({
  id: `${color}-${value}-${copy}`,
  color,
  value,
  isJoker: false,
});

const joker = (id = 'joker-red'): Tile => ({
  id,
  color: id === 'joker-red' ? 'red' : 'black',
  value: 0,
  isJoker: true,
});

test('createDeck produces 106 unique tiles (standard) and 160 unique tiles (XP 5-6 players)', () => {
  const deck = createDeck('standard');
  assert.equal(deck.length, 106);
  const ids = new Set(deck.map((t) => t.id));
  assert.equal(ids.size, 106);
  assert.equal(deck.filter((t) => t.isJoker).length, 2);

  const xpDeck = createDeck('xp');
  assert.equal(xpDeck.length, 160);
  const xpIds = new Set(xpDeck.map((t) => t.id));
  assert.equal(xpIds.size, 160);
  assert.equal(xpDeck.filter((t) => t.isJoker).length, 4);
});

test('validateGroup accepts valid 3-tile and 4-tile groups with and without jokers', () => {
  const g1 = validateGroup([tile('red', 10), tile('blue', 10), tile('black', 10)]);
  assert.equal(g1.valid, true);
  assert.equal(g1.points, 30);

  const g2 = validateGroup([tile('red', 7), tile('blue', 7), joker('joker-red')]);
  assert.equal(g2.valid, true);
  assert.equal(g2.points, 21);

  // Duplicate color invalid
  const bad = validateGroup([tile('red', 7, 'a'), tile('red', 7, 'b'), tile('blue', 7)]);
  assert.equal(bad.valid, false);
});

test('validateRun accepts runs, handles jokers in gaps/ends, and rejects wrap-around 13-1', () => {
  const r1 = validateRun([tile('blue', 5), tile('blue', 3), tile('blue', 4)]);
  assert.equal(r1.valid, true);
  assert.equal(r1.points, 12);

  // Joker filling a gap: 9, Joker(=10), 11 -> 30 pts
  const r2 = validateRun([tile('orange', 9), joker('joker-red'), tile('orange', 11)]);
  assert.equal(r2.valid, true);
  assert.equal(r2.points, 30);

  // Joker at high end of 12, 13 must become 11 -> 11+12+13 = 36 pts
  const r3 = validateRun([tile('red', 12), tile('red', 13), joker('joker-black')]);
  assert.equal(r3.valid, true);
  assert.equal(r3.points, 36);

  // Wrap around 12-13-1 is invalid
  const wrap = validateRun([tile('red', 12), tile('red', 13), tile('red', 1)]);
  assert.equal(wrap.valid, false);
});

test('validateTurnCommit enforces 30-pt initial meld and forbids touching table before melding', () => {
  const existingTable: TileSet[] = [
    { id: 's1', tiles: [tile('red', 4), tile('red', 5), tile('red', 6)] },
  ];
  const hand: Tile[] = [
    tile('blue', 8),
    tile('orange', 8),
    tile('black', 8),
    tile('red', 7),
  ];

  // Under 30 pts (8*3 = 24)
  const under30 = validateTurnCommit(
    existingTable,
    hand,
    [...existingTable, { id: 's2', tiles: [hand[0], hand[1], hand[2]] }],
    [hand[3]],
    false
  );
  assert.equal(under30.valid, false);
  assert.equal(under30.errorCode, 'INITIAL_MELD_UNDER_30');

  // Touching existing table before initial meld
  const touched = validateTurnCommit(
    existingTable,
    hand,
    [{ id: 's1', tiles: [...existingTable[0].tiles, hand[3]] }],
    [hand[0], hand[1], hand[2]],
    false
  );
  assert.equal(touched.valid, false);
  assert.equal(touched.errorCode, 'INITIAL_MELD_TOUCHED_TABLE');

  // After initial meld, extending table is valid!
  const afterMeld = validateTurnCommit(
    existingTable,
    hand,
    [{ id: 's1', tiles: [...existingTable[0].tiles, hand[3]] }],
    [hand[0], hand[1], hand[2]],
    true
  );
  assert.equal(afterMeld.valid, true);
});

test('AI finds 30-point initial meld and splits runs after melding', () => {
  const handForMeld = [
    tile('red', 10),
    tile('blue', 10),
    tile('black', 10),
    tile('orange', 2),
  ];
  const meldMove = computeAIMove([], handForMeld, false, 'medium');
  assert.equal(meldMove.action, 'play');
  assert.equal(meldMove.tilesPlayed, 3);

  // Run split test: table has red 4-5-6-7-8, AI has red 6
  const table: TileSet[] = [
    {
      id: 'run1',
      tiles: [
        tile('red', 4),
        tile('red', 5),
        tile('red', 6, 'a'),
        tile('red', 7),
        tile('red', 8),
      ],
    },
  ];
  const splitMove = computeAIMove(table, [tile('red', 6, 'b')], true, 'medium');
  assert.equal(splitMove.action, 'play');
  assert.equal(splitMove.newHand?.length, 0);
  assert.equal(splitMove.newTable?.length, 2);
  for (const s of splitMove.newTable ?? []) {
    assert.equal(validateSet(s.tiles).valid, true);
  }
});

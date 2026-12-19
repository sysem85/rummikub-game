import React, { useEffect, useMemo, useState } from 'react';
import {
  GameStateSnapshot,
  INITIAL_MELD_MIN_POINTS,
  Tile,
  TileSet,
  createSetId,
  findHintMove,
  sortHandByColor,
  sortHandByNumber,
  validateSet,
  validateTurnCommit,
} from '@rummikub/shared';
import { Lang, translations } from '../i18n';
import { TileView } from './TileView';

interface GameBoardProps {
  lang: Lang;
  state: GameStateSnapshot;
  onCommitTurn: (table: TileSet[], hand: Tile[]) => Promise<string | null> | string | null;
  onDrawTile: () => void;
}

export const GameBoard: React.FC<GameBoardProps> = ({
  lang,
  state,
  onCommitTurn,
  onDrawTile,
}) => {
  const t = translations[lang];
  const me = state.players.find((p) => p.id === state.myPlayerId);
  const currentPlayer = state.players[state.currentTurnIndex];
  const isMyTurn = state.status === 'playing' && currentPlayer?.id === state.myPlayerId;

  const [draftTable, setDraftTable] = useState<TileSet[]>(state.table);
  const [draftHand, setDraftHand] = useState<Tile[]>(state.myHand);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  // Track which tile IDs started in my hand at the beginning of this turn
  const initialHandIdSet = useMemo(() => new Set(state.myHand.map((tile) => tile.id)), [state.myHand]);

  // Sync draft whenever server/local turn state updates
  useEffect(() => {
    setDraftTable(state.table.map((s) => ({ id: s.id, tiles: [...s.tiles] })));
    setDraftHand([...state.myHand]);
    setSelectedIds([]);
    setFeedback(null);
  }, [state.turnNumber, state.table, state.myHand]);

  // Countdown timer display
  useEffect(() => {
    if (!state.turnStartedAt || state.settings.turnTimeLimit <= 0 || state.status !== 'playing') {
      setSecondsLeft(null);
      return;
    }
    const tick = () => {
      const elapsed = Math.floor((Date.now() - state.turnStartedAt!) / 1000);
      setSecondsLeft(Math.max(0, state.settings.turnTimeLimit - elapsed));
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [state.turnStartedAt, state.settings.turnTimeLimit, state.status]);

  const validation = useMemo(() => {
    if (!isMyTurn || !me) return null;
    return validateTurnCommit(state.table, state.myHand, draftTable, draftHand, me.hasInitialMeld);
  }, [isMyTurn, me, state.table, state.myHand, draftTable, draftHand]);

  const hasChanges = useMemo(() => {
    return draftHand.length !== state.myHand.length || draftTable.length !== state.table.length;
  }, [draftHand.length, state.myHand.length, draftTable.length, state.table.length]);

  // Helper: remove a list of tile IDs from wherever they currently are (hand or table)
  const extractTiles = (
    idsToMove: string[],
    curTable: TileSet[],
    curHand: Tile[]
  ): { moved: Tile[]; nextTable: TileSet[]; nextHand: Tile[] } => {
    const idSet = new Set(idsToMove);
    const moved: Tile[] = [];

    const nextHand = curHand.filter((tile) => {
      if (idSet.has(tile.id)) {
        moved.push(tile);
        return false;
      }
      return true;
    });

    const nextTable = curTable
      .map((s) => ({
        id: s.id,
        tiles: s.tiles.filter((tile) => {
          if (idSet.has(tile.id)) {
            moved.push(tile);
            return false;
          }
          return true;
        }),
      }))
      .filter((s) => s.tiles.length > 0);

    return { moved, nextTable, nextHand };
  };

  const toggleSelect = (tileId: string, isOnTable: boolean) => {
    if (!isMyTurn) return;
    // Before initial meld, cannot move tiles that started on the table
    if (isOnTable && !me?.hasInitialMeld && !initialHandIdSet.has(tileId)) {
      setFeedback({ type: 'error', text: t.errors.INITIAL_MELD_TOUCHED_TABLE });
      return;
    }
    setFeedback(null);
    setSelectedIds((prev) =>
      prev.includes(tileId) ? prev.filter((id) => id !== tileId) : [...prev, tileId]
    );
  };

  const moveIdsToNewSet = (ids: string[]) => {
    if (!isMyTurn || ids.length === 0) return;
    const { moved, nextTable, nextHand } = extractTiles(ids, draftTable, draftHand);
    if (moved.length === 0) return;
    const check = validateSet(moved);
    const ordered = check.valid && check.normalizedTiles ? check.normalizedTiles : moved;
    setDraftTable([...nextTable, { id: createSetId('ui'), tiles: ordered }]);
    setDraftHand(nextHand);
    setSelectedIds([]);
    setFeedback(null);
  };

  const moveIdsToSet = (ids: string[], targetSetId: string) => {
    if (!isMyTurn || ids.length === 0) return;
    // Before initial meld, forbid adding to an existing set that contains original table tiles
    const targetSet = draftTable.find((s) => s.id === targetSetId);
    if (
      targetSet &&
      !me?.hasInitialMeld &&
      targetSet.tiles.some((tile) => !initialHandIdSet.has(tile.id))
    ) {
      setFeedback({ type: 'error', text: t.errors.INITIAL_MELD_TOUCHED_TABLE });
      return;
    }

    const { moved, nextTable, nextHand } = extractTiles(ids, draftTable, draftHand);
    if (moved.length === 0) return;

    const updatedTable = nextTable.map((s) => {
      if (s.id !== targetSetId) return s;
      const combined = [...s.tiles, ...moved];
      const check = validateSet(combined);
      return {
        id: s.id,
        tiles: check.valid && check.normalizedTiles ? check.normalizedTiles : combined,
      };
    });

    // If all tiles of targetSet were moved into itself, recreate it
    if (!updatedTable.some((s) => s.id === targetSetId)) {
      const check = validateSet(moved);
      updatedTable.push({
        id: targetSetId,
        tiles: check.valid && check.normalizedTiles ? check.normalizedTiles : moved,
      });
    }

    setDraftTable(updatedTable);
    setDraftHand(nextHand);
    setSelectedIds([]);
    setFeedback(null);
  };

  const moveIdsToRack = (ids: string[]) => {
    if (!isMyTurn || ids.length === 0) return;
    const returnable = ids.filter((id) => initialHandIdSet.has(id));
    if (returnable.length === 0) {
      setFeedback({ type: 'error', text: t.errors.TABLE_TILE_RETURNED });
      return;
    }
    const { moved, nextTable, nextHand } = extractTiles(returnable, draftTable, draftHand);
    setDraftTable(nextTable);
    setDraftHand([...nextHand, ...moved]);
    setSelectedIds([]);
    setFeedback(null);
  };

  // Drag & Drop handlers
  const handleDragStart = (e: React.DragEvent, tileId: string, isOnTable: boolean) => {
    if (!isMyTurn) {
      e.preventDefault();
      return;
    }
    if (isOnTable && !me?.hasInitialMeld && !initialHandIdSet.has(tileId)) {
      e.preventDefault();
      setFeedback({ type: 'error', text: t.errors.INITIAL_MELD_TOUCHED_TABLE });
      return;
    }
    const dragIds = selectedIds.includes(tileId) ? selectedIds : [tileId];
    e.dataTransfer.setData('application/json', JSON.stringify(dragIds));
    e.dataTransfer.effectAllowed = 'move';
  };

  const readDragIds = (e: React.DragEvent): string[] => {
    try {
      const raw = e.dataTransfer.getData('application/json');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const handleResetTurn = () => {
    setDraftTable(state.table.map((s) => ({ id: s.id, tiles: [...s.tiles] })));
    setDraftHand([...state.myHand]);
    setSelectedIds([]);
    setFeedback(null);
  };

  const handleHint = () => {
    if (!isMyTurn || !me) return;
    const hint = findHintMove(state.table, state.myHand, me.hasInitialMeld);
    if (hint.action === 'play' && hint.newTable && hint.newHand) {
      setDraftTable(hint.newTable);
      setDraftHand(hint.newHand);
      setSelectedIds([]);
      setFeedback({ type: 'info', text: t.hintApplied });
    } else {
      setFeedback({ type: 'info', text: t.hintNoMove });
    }
  };

  const handleConfirmPlay = async () => {
    if (!isMyTurn || !validation) return;
    if (!validation.valid) {
      const code = validation.errorCode;
      const msg =
        (code && t.errors[code as keyof typeof t.errors]) || t.errors.INVALID_SET;
      setFeedback({ type: 'error', text: msg });
      return;
    }
    const err = await onCommitTurn(draftTable, draftHand);
    if (err) {
      const msg = t.errors[err as keyof typeof t.errors] || err;
      setFeedback({ type: 'error', text: msg });
    }
  };

  const lastActionText = useMemo(() => {
    const act = state.lastAction;
    if (!act) return null;
    if (act.type === 'play') {
      return `${act.playerName} ${t.playedTiles} ${act.tilesPlayed ?? 0} ${t.tilesUnit}`;
    }
    if (act.type === 'draw') return `${act.playerName} ${t.drewTile}`;
    if (act.type === 'timeout') return `${act.playerName} ${t.timedOut}`;
    if (act.type === 'win') return `${act.playerName} ${t.wonGame}`;
    return null;
  }, [state.lastAction, t]);

  return (
    <div className="game-shell">
      {/* Players Strip */}
      <div className="players-strip">
        {state.players.map((p, idx) => {
          const isTurn = idx === state.currentTurnIndex && state.status === 'playing';
          return (
            <div key={p.id} className={`seat-card ${isTurn ? 'active-turn' : ''}`}>
              <div className="seat-avatar">{p.isAI ? '🤖' : p.name.slice(0, 1).toUpperCase()}</div>
              <div className="seat-meta">
                <span className="seat-name">
                  {p.name} {p.id === state.myPlayerId ? '(You)' : ''}
                </span>
                <span className="seat-sub">
                  🎴 {p.tileCount} {t.tilesUnit} · {p.hasInitialMeld ? '✓' : '🔒'} · {p.score}pt
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Status Bar */}
      <div className="status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={`status-pill ${isMyTurn ? 'ok' : ''}`}>
            {isMyTurn ? `★ ${t.yourTurn}` : `${t.playerTurn} ${currentPlayer?.name ?? ''}`}
          </span>
          <span className="status-pill">
            🃏 {t.poolLeft}: {state.poolCount}
          </span>
          {me && (
            <span className={`status-pill ${me.hasInitialMeld ? 'ok' : 'warn'}`}>
              {me.hasInitialMeld ? `✓ ${t.melded}` : `🔒 ${t.notMelded}`}
            </span>
          )}
          {isMyTurn && me && !me.hasInitialMeld && typeof validation?.meldPoints === 'number' && (
            <span
              className={`status-pill ${
                validation.meldPoints >= INITIAL_MELD_MIN_POINTS ? 'ok' : 'warn'
              }`}
            >
              {t.meldProgress}: {validation.meldPoints} / {INITIAL_MELD_MIN_POINTS}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {lastActionText && <span style={{ color: '#cbd5e1', fontSize: '0.86rem' }}>{lastActionText}</span>}
          {secondsLeft !== null && (
            <span className={`status-pill ${secondsLeft <= 15 ? 'danger' : 'warn'}`}>
              ⏱ {secondsLeft}
              {t.seconds}
            </span>
          )}
        </div>
      </div>

      {feedback && (
        <div
          style={{
            margin: '10px 20px 0',
            padding: '9px 14px',
            borderRadius: 10,
            fontSize: '0.9rem',
            background:
              feedback.type === 'error' ? 'rgba(239,68,68,0.22)' : 'rgba(234,179,8,0.2)',
            border:
              feedback.type === 'error'
                ? '1px solid rgba(239,68,68,0.55)'
                : '1px solid rgba(234,179,8,0.55)',
            color: feedback.type === 'error' ? '#fee2e2' : '#fef08a',
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Main Felt Table */}
      <div
        className="table-area"
        onDragOver={(e) => {
          if (isMyTurn) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!isMyTurn) return;
          e.preventDefault();
          const ids = readDragIds(e);
          if (ids.length > 0) moveIdsToNewSet(ids);
        }}
      >
        {draftTable.length === 0 && (
          <div className="table-empty">{t.tableEmpty}</div>
        )}

        {draftTable.map((set) => {
          const check = validateSet(set.tiles);
          const isDropReady = isMyTurn && selectedIds.length > 0;
          return (
            <div
              key={set.id}
              className={`tile-set-box ${check.valid ? 'valid-set' : 'invalid-set'} ${
                isDropReady ? 'drop-ready' : ''
              }`}
              onClick={() => {
                if (isMyTurn && selectedIds.length > 0) {
                  moveIdsToSet(selectedIds, set.id);
                }
              }}
              onDragOver={(e) => {
                if (isMyTurn) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              onDrop={(e) => {
                if (!isMyTurn) return;
                e.preventDefault();
                e.stopPropagation();
                const ids = readDragIds(e);
                if (ids.length > 0) moveIdsToSet(ids, set.id);
              }}
            >
              {set.tiles.map((tile) => (
                <TileView
                  key={tile.id}
                  tile={tile}
                  selected={selectedIds.includes(tile.id)}
                  fromHand={initialHandIdSet.has(tile.id)}
                  draggable={isMyTurn}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isMyTurn && selectedIds.length > 0 && !selectedIds.includes(tile.id)) {
                      // Clicking a set while holding selected tiles appends them unless clicking an already-table tile to add to selection
                      moveIdsToSet(selectedIds, set.id);
                    } else {
                      toggleSelect(tile.id, true);
                    }
                  }}
                  onDragStart={(e) => handleDragStart(e, tile.id, true)}
                />
              ))}
            </div>
          );
        })}

        {isMyTurn && (
          <div
            className="new-set-zone"
            onClick={() => {
              if (selectedIds.length > 0) moveIdsToNewSet(selectedIds);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const ids = readDragIds(e);
              if (ids.length > 0) moveIdsToNewSet(ids);
            }}
          >
            {t.newSetZone}
          </div>
        )}
      </div>

      {/* Wooden Rack & Action Controls */}
      <div
        className="rack-wrapper"
        onDragOver={(e) => {
          if (isMyTurn) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!isMyTurn) return;
          e.preventDefault();
          const ids = readDragIds(e);
          if (ids.length > 0) moveIdsToRack(ids);
        }}
      >
        <div className="controls-bar">
          <div className="controls-group">
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setDraftHand((h) => sortHandByNumber(h))}
            >
              123 {t.sort123}
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setDraftHand((h) => sortHandByColor(h))}
            >
              🎨 {t.sortColor}
            </button>
            {isMyTurn && (
              <>
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={!hasChanges && selectedIds.length === 0}
                  onClick={handleResetTurn}
                >
                  ↺ {t.resetTurn}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={handleHint}>
                  💡 {t.hint}
                </button>
              </>
            )}
            {selectedIds.length > 0 && (
              <>
                <span className="status-pill warn">
                  {t.selectedCount}: {selectedIds.length}
                </span>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => moveIdsToRack(selectedIds)}
                >
                  ⬇ {t.moveToRack}
                </button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => setSelectedIds([])}
                >
                  ✕ {t.clearSelection}
                </button>
              </>
            )}
          </div>

          <div className="controls-group">
            <button
              className="btn btn-secondary"
              disabled={!isMyTurn}
              onClick={onDrawTile}
            >
              🃏 {state.poolCount > 0 ? t.drawTile : t.passTurn}
            </button>
            <button
              className="btn btn-success"
              disabled={!isMyTurn || !validation?.valid}
              onClick={handleConfirmPlay}
            >
              ✓ {t.endTurn}
            </button>
          </div>
        </div>

        <div className="rack-tiles">
          {draftHand.map((tile) => (
            <TileView
              key={tile.id}
              tile={tile}
              selected={selectedIds.includes(tile.id)}
              draggable={isMyTurn}
              onClick={() => toggleSelect(tile.id, false)}
              onDragStart={(e) => handleDragStart(e, tile.id, false)}
            />
          ))}
        </div>

        <div className="hint-text">{t.selectTip}</div>
      </div>
    </div>
  );
};

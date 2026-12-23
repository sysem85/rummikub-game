import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EmojiReactionEvent,
  GameStateSnapshot,
  INITIAL_MELD_MIN_POINTS,
  Tile,
  TileSet,
  computeAIMove,
  createSetId,
  findHintMove,
  sortHandByColor,
  sortHandByNumber,
  validateSet,
  validateTurnCommit,
} from '@rummikub/shared';
import { Lang, translations } from '../i18n';
import { soundFX } from '../utils/sound';
import { pickAIDialogue, voiceFX } from '../utils/voice';
import { ConfettiOverlay } from './ConfettiOverlay';
import { TileView } from './TileView';

const QUICK_EMOJIS = ['👏', '🎉', '😂', '😮', '🤔', '❤️', '🔥', '💪'];

interface FloatingEmojiItem extends EmojiReactionEvent {
  leftPercent: number;
}

interface GameBoardProps {
  lang: Lang;
  state: GameStateSnapshot;
  floatingEmojis: FloatingEmojiItem[];
  onSendEmoji: (emoji: string) => void;
  onCommitTurn: (table: TileSet[], hand: Tile[]) => Promise<string | null> | string | null;
  onDrawTile: () => void;
}

export const GameBoard: React.FC<GameBoardProps> = ({
  lang,
  state,
  floatingEmojis,
  onSendEmoji,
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
  const [celebrating, setCelebrating] = useState(false);
  const [comboBanner, setComboBanner] = useState<{
    id: number;
    title: string;
    sub: string;
  } | null>(null);
  const [aiSpeeches, setAiSpeeches] = useState<Record<string, { id: number; text: string }>>({});

  // Track newly added tile IDs for bouncy entrance animations
  const [popTileIds, setPopTileIds] = useState<Set<string>>(new Set());
  const [drawnTileIds, setDrawnTileIds] = useState<Set<string>>(new Set());
  const prevServerTableIdsRef = useRef<Set<string>>(new Set());
  const prevServerHandIdsRef = useRef<Set<string>>(new Set());
  const syncedTurnKeyRef = useRef<string>('');
  const lastSpokenActionTsRef = useRef<number>(0);

  const showComboBanner = (title: string, sub: string) => {
    const id = Date.now();
    setComboBanner({ id, title, sub });
    setTimeout(() => {
      setComboBanner((cur) => (cur?.id === id ? null : cur));
    }, 2250);
  };

  const showAISpeech = (playerId: string, text: string) => {
    const id = Date.now() + Math.random();
    setAiSpeeches((prev) => ({ ...prev, [playerId]: { id, text } }));
    setTimeout(() => {
      setAiSpeeches((prev) => {
        if (prev[playerId]?.id !== id) return prev;
        const copy = { ...prev };
        delete copy[playerId];
        return copy;
      });
    }, 3150);
  };

  const initialHandIdSet = useMemo(
    () => new Set(state.myHand.map((tile) => tile.id)),
    [state.myHand]
  );

  // Sync draft ONLY when turn/round/room actually changes (prevents mid-turn wipe on reconnect broadcasts)
  useEffect(() => {
    const turnKey = `${state.roomCode}-${state.status}-${state.turnNumber}-${state.currentTurnIndex}`;
    if (syncedTurnKeyRef.current === turnKey) {
      return;
    }
    syncedTurnKeyRef.current = turnKey;

    const curTableIds = new Set(state.table.flatMap((s) => s.tiles.map((tile) => tile.id)));
    const curHandIds = new Set(state.myHand.map((tile) => tile.id));

    const newlyPlayed = new Set<string>();
    if (prevServerTableIdsRef.current.size > 0 || state.turnNumber > 1) {
      for (const id of curTableIds) {
        if (!prevServerTableIdsRef.current.has(id)) newlyPlayed.add(id);
      }
    }

    const newlyDrawn = new Set<string>();
    if (prevServerHandIdsRef.current.size > 0) {
      for (const id of curHandIds) {
        if (!prevServerHandIdsRef.current.has(id)) newlyDrawn.add(id);
      }
    }

    if (newlyPlayed.size > 0) {
      setPopTileIds(newlyPlayed);
      soundFX.place();
      setTimeout(() => setPopTileIds(new Set()), 600);
    }
    if (newlyDrawn.size > 0) {
      setDrawnTileIds(newlyDrawn);
      soundFX.draw();
      setTimeout(() => setDrawnTileIds(new Set()), 800);
    }

    prevServerTableIdsRef.current = curTableIds;
    prevServerHandIdsRef.current = curHandIds;

    setDraftTable(state.table.map((s) => ({ id: s.id, tiles: [...s.tiles] })));
    setDraftHand([...state.myHand]);
    setSelectedIds([]);
    setFeedback(null);
  }, [state.roomCode, state.status, state.turnNumber, state.currentTurnIndex, state.table, state.myHand]);

  // Trigger confetti, combo banner, AI speech & voice announcements on actions & victory
  useEffect(() => {
    if (state.status === 'finished') {
      setCelebrating(true);
      soundFX.celebrate();
      const iWon = state.roundResult?.winnerId === state.myPlayerId;
      voiceFX.speak(iWon ? t.voiceYouWin : t.voiceGameOver, lang);
      const timer = setTimeout(() => setCelebrating(false), 3200);
      return () => clearTimeout(timer);
    }
  }, [state.status, state.roundResult?.winnerId, state.myPlayerId, lang, t.voiceYouWin, t.voiceGameOver]);

  // React to lastAction with Combo Banner, AI speech bubbles, and Cantonese/English voice!
  useEffect(() => {
    const act = state.lastAction;
    if (!act || act.timestamp === lastSpokenActionTsRef.current) return;
    lastSpokenActionTsRef.current = act.timestamp;

    const actor = state.players.find((p) => p.id === act.playerId);
    const played = act.tilesPlayed ?? 0;

    if (act.type === 'play') {
      // Big Combo Banner (4+ tiles played in one turn!)
      if (played >= 4) {
        const title = played >= 6 ? t.comboBurst : t.comboSuper;
        showComboBanner(title, `${act.playerName} ${t.comboSub} ${played} ${t.tilesUnit}!`);
        setCelebrating(true);
        soundFX.celebrate();
        voiceFX.speak(t.voiceCombo, lang);
        setTimeout(() => setCelebrating(false), 2200);

        // If human played a big move, an AI animal praises them!
        if (act.playerId === state.myPlayerId) {
          const aiPeer = state.players.find((p) => p.isAI);
          if (aiPeer) {
            showAISpeech(aiPeer.id, pickAIDialogue('ai_praise', lang));
          }
        }
      }

      // AI animal dialogue bubble when AI plays
      if (actor?.isAI) {
        if (actor.tileCount === 1) {
          showAISpeech(actor.id, pickAIDialogue('ai_one_left', lang));
        } else if (played >= 4) {
          showAISpeech(actor.id, pickAIDialogue('ai_big_play', lang));
        } else {
          showAISpeech(actor.id, pickAIDialogue('ai_play', lang));
        }
      }

      // 1 tile left alert!
      if (actor && actor.tileCount === 1 && state.status === 'playing') {
        if (played < 4) {
          showComboBanner(t.oneTileAlert, `${actor.avatar} ${actor.name}`);
          voiceFX.speak(t.voiceOneLeft, lang);
        }
      }
    } else if (act.type === 'draw' && actor?.isAI) {
      if (Math.random() < 0.75) {
        showAISpeech(actor.id, pickAIDialogue('ai_draw', lang));
      }
    }
  }, [state.lastAction, state.players, state.myPlayerId, state.status, lang, t]);

  // Announce "Your turn!" softly when turn switches to human (skip if a bigger celebration just spoke)
  useEffect(() => {
    if (isMyTurn && state.turnNumber > 1) {
      const playedBigJustNow =
        state.lastAction?.type === 'play' && (state.lastAction.tilesPlayed ?? 0) >= 4;
      if (!playedBigJustNow) {
        const timer = setTimeout(() => {
          voiceFX.speak(t.voiceYourTurn, lang);
        }, 300);
        return () => clearTimeout(timer);
      }
    }
  }, [isMyTurn, state.turnNumber, state.lastAction, lang, t.voiceYourTurn]);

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

  // Live sum of valid newly-placed sets from hand (shown even while another set is still incomplete)
  const liveMeldPoints = useMemo(() => {
    if (!isMyTurn || !me || me.hasInitialMeld) return null;
    let total = 0;
    for (const s of draftTable) {
      if (s.tiles.length > 0 && s.tiles.every((tile) => initialHandIdSet.has(tile.id))) {
        const res = validateSet(s.tiles);
        if (res.valid) total += res.points;
      }
    }
    return total;
  }, [isMyTurn, me, draftTable, initialHandIdSet]);

  const hasChanges = useMemo(() => {
    return draftHand.length !== state.myHand.length || draftTable.length !== state.table.length;
  }, [draftHand.length, state.myHand.length, draftTable.length, state.table.length]);

  const triggerLocalPop = (ids: string[]) => {
    setPopTileIds(new Set(ids));
    setTimeout(() => setPopTileIds(new Set()), 500);
  };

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
    if (isOnTable && !me?.hasInitialMeld && !initialHandIdSet.has(tileId)) {
      soundFX.error();
      setFeedback({ type: 'error', text: t.errors.INITIAL_MELD_TOUCHED_TABLE });
      return;
    }
    soundFX.pop();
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

    // If user selected 6+ tiles at once on mobile (e.g. 2 sets together), auto-split them if cleanly partitionable!
    if (!check.valid && moved.length >= 6) {
      const splitAttempt = computeAIMove([], moved, true, 'medium');
      if (
        splitAttempt.action === 'play' &&
        splitAttempt.newTable &&
        splitAttempt.newHand &&
        splitAttempt.newHand.length === 0
      ) {
        const splitSets = splitAttempt.newTable.map((s) => ({
          id: createSetId('ui'),
          tiles: s.tiles,
        }));
        setDraftTable([...nextTable, ...splitSets]);
        setDraftHand(nextHand);
        setSelectedIds([]);
        setFeedback({ type: 'info', text: t.autoSplitHint });
        soundFX.place();
        triggerLocalPop(moved.map((m) => m.id));
        return;
      }
    }

    const ordered = check.valid && check.normalizedTiles ? check.normalizedTiles : moved;
    setDraftTable([...nextTable, { id: createSetId('ui'), tiles: ordered }]);
    setDraftHand(nextHand);
    setSelectedIds([]);
    setFeedback(null);
    soundFX.place();
    triggerLocalPop(moved.map((m) => m.id));
  };

  const moveIdsToSet = (ids: string[], targetSetId: string) => {
    if (!isMyTurn || ids.length === 0) return;
    const targetSet = draftTable.find((s) => s.id === targetSetId);
    if (
      targetSet &&
      !me?.hasInitialMeld &&
      targetSet.tiles.some((tile) => !initialHandIdSet.has(tile.id))
    ) {
      soundFX.error();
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
    soundFX.place();
    triggerLocalPop(moved.map((m) => m.id));
  };

  const moveIdsToRack = (ids: string[]) => {
    if (!isMyTurn || ids.length === 0) return;
    const returnable = ids.filter((id) => initialHandIdSet.has(id));
    if (returnable.length === 0) {
      soundFX.error();
      setFeedback({ type: 'error', text: t.errors.TABLE_TILE_RETURNED });
      return;
    }
    const { moved, nextTable, nextHand } = extractTiles(returnable, draftTable, draftHand);
    setDraftTable(nextTable);
    setDraftHand([...nextHand, ...moved]);
    setSelectedIds([]);
    setFeedback(null);
    soundFX.pop();
  };

  const handleDragStart = (e: React.DragEvent, tileId: string, isOnTable: boolean) => {
    if (!isMyTurn) {
      e.preventDefault();
      return;
    }
    if (isOnTable && !me?.hasInitialMeld && !initialHandIdSet.has(tileId)) {
      e.preventDefault();
      soundFX.error();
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
    soundFX.pop();
    setDraftTable(state.table.map((s) => ({ id: s.id, tiles: [...s.tiles] })));
    setDraftHand([...state.myHand]);
    setSelectedIds([]);
    setFeedback(null);
  };

  const handleHint = () => {
    if (!isMyTurn || !me) return;
    const hint = findHintMove(state.table, state.myHand, me.hasInitialMeld);
    if (hint.action === 'play' && hint.newTable && hint.newHand) {
      soundFX.place();
      setDraftTable(hint.newTable);
      setDraftHand(hint.newHand);
      setSelectedIds([]);
      setFeedback({ type: 'info', text: `💡 ${t.hintApplied}` });
      const newHandSet = new Set(hint.newHand.map((tile) => tile.id));
      triggerLocalPop(state.myHand.filter((tile) => !newHandSet.has(tile.id)).map((tile) => tile.id));
    } else {
      soundFX.pop();
      setFeedback({ type: 'info', text: `🤔 ${t.hintNoMove}` });
    }
  };

  const handleConfirmPlay = async () => {
    if (!isMyTurn || !validation) return;
    if (!validation.valid) {
      soundFX.error();
      const code = validation.errorCode;
      let msg: string = (code && t.errors[code as keyof typeof t.errors]) || t.errors.INVALID_SET;
      if (code === 'INITIAL_MELD_UNDER_30' && typeof validation.meldPoints === 'number') {
        const diff = INITIAL_MELD_MIN_POINTS - validation.meldPoints;
        msg = `${msg} (${validation.meldPoints} / ${INITIAL_MELD_MIN_POINTS}, ${t.meldNeedMore} ${diff} ${t.pointsUnit})`;
      }
      setFeedback({ type: 'error', text: msg });
      return;
    }
    const wasFirstMeld = me && !me.hasInitialMeld;
    const err = await onCommitTurn(draftTable, draftHand);
    if (err) {
      soundFX.error();
      const msg = t.errors[err as keyof typeof t.errors] || err;
      setFeedback({ type: 'error', text: msg });
    } else if (wasFirstMeld) {
      soundFX.celebrate();
      setCelebrating(true);
      setFeedback({ type: 'info', text: t.meldCelebrate });
      showComboBanner('🎉 ' + t.melded + '!', t.meldCelebrate);
      voiceFX.speak(t.voiceMeld, lang);
      setTimeout(() => setCelebrating(false), 2400);
    } else {
      soundFX.place();
    }
  };

  const lastActionText = useMemo(() => {
    const act = state.lastAction;
    if (!act) return null;
    if (act.type === 'play') {
      return `✨ ${act.playerName} ${t.playedTiles} ${act.tilesPlayed ?? 0} ${t.tilesUnit}`;
    }
    if (act.type === 'draw') return `🃏 ${act.playerName} ${t.drewTile}`;
    if (act.type === 'timeout') return `⏰ ${act.playerName} ${t.timedOut}`;
    if (act.type === 'win') return `🏆 ${act.playerName} ${t.wonGame}`;
    return null;
  }, [state.lastAction, t]);

  return (
    <div className="game-shell">
      <ConfettiOverlay active={celebrating} />

      {comboBanner && (
        <div key={comboBanner.id} className="combo-banner" role="status">
          <div className="combo-banner-title">{comboBanner.title}</div>
          <div className="combo-banner-sub">{comboBanner.sub}</div>
        </div>
      )}

      {/* Floating Emoji Reactions Layer */}
      <div className="floating-emoji-layer" aria-live="polite">
        {floatingEmojis.map((item) => (
          <div
            key={item.id}
            className="floating-emoji-bubble"
            style={{ left: `${item.leftPercent}%` }}
          >
            <span className="floating-emoji-icon">{item.emoji}</span>
            <span className="floating-emoji-sender">
              {item.avatar} {item.playerName}
            </span>
          </div>
        ))}
      </div>

      {/* Players Strip */}
      <div className="players-strip">
        {state.players.map((p, idx) => {
          const isTurn = idx === state.currentTurnIndex && state.status === 'playing';
          const isDisconnectedHuman = !p.isAI && !p.connected;
          return (
            <div
              key={p.id}
              className={`seat-card ${isTurn ? 'active-turn' : ''}`}
              style={isDisconnectedHuman ? { opacity: 0.85 } : undefined}
            >
              {isTurn && (p.isAI || isDisconnectedHuman) && (
                <span className="thinking-bubble">{t.aiThinking}</span>
              )}
              {aiSpeeches[p.id] && (
                <span key={aiSpeeches[p.id].id} className="ai-speech-bubble">
                  {aiSpeeches[p.id].text}
                </span>
              )}
              <div className="seat-avatar">{p.avatar || (p.isAI ? '🐼' : '🐰')}</div>
              <div className="seat-meta">
                <span className="seat-name">
                  {p.name} {p.id === state.myPlayerId ? '⭐' : ''}
                </span>
                <span className="seat-sub">
                  🎴 {p.tileCount} {t.tilesUnit} · {p.hasInitialMeld ? '🔓' : '🔒'} · {p.score}pt
                  {isDisconnectedHuman && (
                    <span style={{ color: '#fde047', fontWeight: 800, marginLeft: 4 }}>
                      · {t.aiTakeover}
                    </span>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Status Bar + Quick Emoji Bar */}
      <div className="status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={`status-pill ${isMyTurn ? 'ok' : ''}`}>
            {isMyTurn ? `🌟 ${t.yourTurn}` : `${t.playerTurn} ${currentPlayer?.name ?? ''}`}
          </span>
          <span className="status-pill">
            🃏 {t.poolLeft}: {state.poolCount}
          </span>
          {me && (
            <span className={`status-pill ${me.hasInitialMeld ? 'ok' : 'warn'}`}>
              {me.hasInitialMeld ? `🔓 ${t.melded}` : `🔒 ${t.notMelded}`}
            </span>
          )}
          {isMyTurn && me && !me.hasInitialMeld && liveMeldPoints !== null && liveMeldPoints > 0 && (
            <span
              className={`status-pill ${
                liveMeldPoints >= INITIAL_MELD_MIN_POINTS ? 'ok' : 'warn'
              }`}
            >
              ⭐ {t.meldProgress}: {liveMeldPoints} / {INITIAL_MELD_MIN_POINTS}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {lastActionText && (
            <span style={{ color: '#fef9c3', fontSize: '0.88rem', fontWeight: 700 }}>
              {lastActionText}
            </span>
          )}
          {secondsLeft !== null && (
            <span className={`status-pill ${secondsLeft <= 15 ? 'danger' : 'warn'}`}>
              ⏱ {secondsLeft}
              {t.seconds}
            </span>
          )}
          <div className="emoji-bar" aria-label="Emoji Reactions">
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                className="emoji-btn"
                onClick={() => {
                  soundFX.emoji();
                  onSendEmoji(em);
                }}
                title={em}
              >
                {em}
              </button>
            ))}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          style={{
            margin: '10px 20px 0',
            padding: '10px 16px',
            borderRadius: 16,
            fontSize: '0.94rem',
            fontWeight: 700,
            background:
              feedback.type === 'error' ? 'rgba(244,63,94,0.32)' : 'rgba(253,224,71,0.28)',
            border:
              feedback.type === 'error' ? '2px solid #fda4af' : '2px solid #fde047',
            color: '#fff',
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
        {draftTable.length === 0 && <div className="table-empty">🌈 {t.tableEmpty}</div>}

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
                  anim={popTileIds.has(tile.id) ? 'pop' : null}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isMyTurn && selectedIds.length > 0 && !selectedIds.includes(tile.id)) {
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
            ✨ {t.newSetZone}
          </div>
        )}
      </div>

      {/* Warm Wooden Toy Rack & Controls */}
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
              onClick={() => {
                soundFX.pop();
                setDraftHand((h) => sortHandByNumber(h));
              }}
            >
              🔢 {t.sort123}
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => {
                soundFX.pop();
                setDraftHand((h) => sortHandByColor(h));
              }}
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
                {state.settings.allowHints !== false && (
                  <button className="btn btn-primary btn-sm" onClick={handleHint}>
                    💡 {t.hint}
                  </button>
                )}
              </>
            )}
            {selectedIds.length > 0 && (
              <>
                <span className="status-pill warn">
                  ✨ {t.selectedCount}: {selectedIds.length}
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
              onClick={() => {
                soundFX.draw();
                onDrawTile();
              }}
            >
              🃏 {state.poolCount > 0 ? t.drawTile : t.passTurn}
            </button>
            <button
              className={`btn ${validation?.valid ? 'btn-success' : 'btn-secondary'}`}
              disabled={!isMyTurn || !hasChanges}
              onClick={handleConfirmPlay}
            >
              🚀 {t.endTurn}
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
              anim={drawnTileIds.has(tile.id) ? 'draw' : null}
              onClick={() => toggleSelect(tile.id, false)}
              onDragStart={(e) => handleDragStart(e, tile.id, false)}
            />
          ))}
        </div>

        <div className="hint-text">💡 {t.selectTip}</div>
      </div>
    </div>
  );
};

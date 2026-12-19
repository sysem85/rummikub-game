import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AIDifficulty,
  EmojiReactionEvent,
  GameStateSnapshot,
  RoomActionResult,
  RoomSettings,
  Tile,
  TileSet,
} from '@rummikub/shared';
import { GameBoard } from './components/GameBoard';
import { GameOverModal } from './components/GameOverModal';
import { Lobby } from './components/Lobby';
import { RulesModal } from './components/RulesModal';
import { WaitingRoom } from './components/WaitingRoom';
import { Lang, translations } from './i18n';
import { getSocket } from './socket';
import { LocalSinglePlayerGame } from './utils/localGame';
import { soundFX } from './utils/sound';

interface FloatingEmojiItem extends EmojiReactionEvent {
  leftPercent: number;
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(
    () => (localStorage.getItem('rummikub_lang') as Lang) || 'zh'
  );
  const [soundOn, setSoundOn] = useState<boolean>(() => soundFX.enabled);
  const [mode, setMode] = useState<'lobby' | 'solo' | 'online'>('lobby');
  const [gameState, setGameState] = useState<GameStateSnapshot | null>(null);
  const [floatingEmojis, setFloatingEmojis] = useState<FloatingEmojiItem[]>([]);
  const [showRules, setShowRules] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const soloRef = useRef<LocalSinglePlayerGame | null>(null);
  const initialRoomCode = useRef(
    new URLSearchParams(window.location.search).get('room')?.toUpperCase() || ''
  );

  const t = translations[lang];

  const pushFloatingEmoji = useCallback((ev: EmojiReactionEvent) => {
    const item: FloatingEmojiItem = {
      ...ev,
      leftPercent: 18 + Math.floor(Math.random() * 64),
    };
    setFloatingEmojis((prev) => [...prev.slice(-10), item]);
    setTimeout(() => {
      setFloatingEmojis((prev) => prev.filter((x) => x.id !== item.id));
    }, 2300);
  }, []);

  const toggleLang = () => {
    const next: Lang = lang === 'zh' ? 'en' : 'zh';
    setLang(next);
    localStorage.setItem('rummikub_lang', next);
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    soundFX.setEnabled(next);
    if (next) soundFX.pop();
  };

  useEffect(() => {
    const socket = getSocket();

    const onState = (snapshot: GameStateSnapshot) => {
      setGameState(snapshot);
      setMode('online');
      setBusy(false);
      setError(null);
    };

    const onEmoji = (ev: EmojiReactionEvent) => {
      soundFX.emoji();
      pushFloatingEmoji(ev);
    };

    const onConnectError = () => {
      setBusy(false);
      setError(translations[lang].serverError);
    };

    socket.on('room:state', onState);
    socket.on('game:emoji', onEmoji);
    socket.on('connect_error', onConnectError);

    return () => {
      socket.off('room:state', onState);
      socket.off('game:emoji', onEmoji);
      socket.off('connect_error', onConnectError);
    };
  }, [lang, pushFloatingEmoji]);

  useEffect(() => {
    return () => {
      soloRef.current?.destroy();
    };
  }, []);

  const translateError = (code?: string) => {
    if (!code) return t.serverError;
    return t.errors[code as keyof typeof t.errors] || code;
  };

  const ensureSocketConnected = (): Promise<void> => {
    const socket = getSocket();
    if (socket.connected) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        socket.off('connect', onConnect);
        reject(new Error('TIMEOUT'));
      }, 6000);

      const onConnect = () => {
        clearTimeout(timeout);
        resolve();
      };
      socket.once('connect', onConnect);
      socket.connect();
    });
  };

  const handleStartSingle = (opts: {
    playerName: string;
    avatar: string;
    aiCount: number;
    difficulty: AIDifficulty;
    turnTimeLimit: number;
  }) => {
    soloRef.current?.destroy();
    setError(null);
    setMode('solo');
    soundFX.celebrate();
    soloRef.current = new LocalSinglePlayerGame(
      opts.playerName,
      opts.avatar,
      opts.aiCount,
      opts.difficulty,
      opts.turnTimeLimit,
      (snap) => setGameState(snap),
      (ev) => {
        soundFX.emoji();
        pushFloatingEmoji(ev);
      }
    );
  };

  const handleCreateRoom = async (opts: {
    playerName: string;
    avatar: string;
    maxPlayers: number;
    turnTimeLimit: number;
  }) => {
    setBusy(true);
    setError(null);
    try {
      await ensureSocketConnected();
      const socket = getSocket();
      socket.emit(
        'room:create',
        {
          playerName: opts.playerName,
          avatar: opts.avatar,
          settings: { maxPlayers: opts.maxPlayers, turnTimeLimit: opts.turnTimeLimit },
        },
        (res: RoomActionResult) => {
          setBusy(false);
          if (!res?.ok) setError(translateError(res?.error));
        }
      );
    } catch {
      setBusy(false);
      setError(t.serverError);
    }
  };

  const handleJoinRoom = async (opts: {
    playerName: string;
    avatar: string;
    roomCode: string;
  }) => {
    setBusy(true);
    setError(null);
    try {
      await ensureSocketConnected();
      const socket = getSocket();
      socket.emit(
        'room:join',
        { playerName: opts.playerName, avatar: opts.avatar, roomCode: opts.roomCode },
        (res: RoomActionResult) => {
          setBusy(false);
          if (!res?.ok) setError(translateError(res?.error));
        }
      );
    } catch {
      setBusy(false);
      setError(t.serverError);
    }
  };

  const handleLeave = () => {
    if (mode === 'solo') {
      soloRef.current?.destroy();
      soloRef.current = null;
    } else if (mode === 'online') {
      getSocket().emit('room:leave');
    }
    setGameState(null);
    setFloatingEmojis([]);
    setMode('lobby');
    setError(null);
  };

  const handleAddAI = (difficulty: AIDifficulty) => {
    getSocket().emit('room:addAI', { difficulty }, (res: RoomActionResult) => {
      if (!res?.ok) setError(translateError(res?.error));
    });
  };

  const handleRemoveAI = (aiId: string) => {
    getSocket().emit('room:removeAI', { aiId });
  };

  const handleUpdateSettings = (settings: Partial<RoomSettings>) => {
    getSocket().emit('room:settings', settings);
  };

  const handleStartOnlineGame = () => {
    setError(null);
    getSocket().emit('room:start', (res: RoomActionResult) => {
      if (!res?.ok) setError(translateError(res?.error));
    });
  };

  const handleSendEmoji = (emoji: string) => {
    if (!gameState) return;
    const me = gameState.players.find((p) => p.id === gameState.myPlayerId);
    if (mode === 'solo') {
      pushFloatingEmoji({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        playerId: gameState.myPlayerId,
        playerName: me?.name ?? 'Player',
        avatar: me?.avatar ?? '🐼',
        emoji,
        timestamp: Date.now(),
      });
    } else if (mode === 'online') {
      getSocket().emit('game:emoji', { emoji });
    }
  };

  const handleCommitTurn = (table: TileSet[], hand: Tile[]): Promise<string | null> => {
    if (mode === 'solo' && soloRef.current) {
      const res = soloRef.current.commitHumanTurn(table, hand);
      return Promise.resolve(res.ok ? null : res.error ?? 'INVALID_SET');
    }
    return new Promise((resolve) => {
      getSocket().emit('game:commit', { table, hand }, (res: RoomActionResult) => {
        resolve(res?.ok ? null : res?.error ?? 'INVALID_SET');
      });
    });
  };

  const handleDrawTile = () => {
    if (mode === 'solo' && soloRef.current) {
      soloRef.current.drawHumanTile();
      return;
    }
    getSocket().emit('game:draw');
  };

  const handlePlayAgain = () => {
    if (mode === 'solo' && soloRef.current) {
      soloRef.current.startNewRound();
      return;
    }
    getSocket().emit('room:start');
  };

  return (
    <>
      <header className="top-bar">
        <div className="brand">
          <span className="brand-mascot" aria-hidden="true">
            🐼
          </span>
          <span>{t.appTitle}</span>
          {gameState && (
            <span className="brand-badge">
              {mode === 'solo' ? 'SOLO' : `#${gameState.roomCode}`}
            </span>
          )}
        </div>
        <div className="top-actions">
          <button
            className="btn btn-secondary btn-sm"
            onClick={toggleSound}
            title={soundOn ? 'Mute' : 'Unmute'}
          >
            {soundOn ? '🔊' : '🔇'}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>
            📖 {t.rulesBtn}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={toggleLang}>
            🌐 {t.langToggle}
          </button>
          {mode !== 'lobby' && (
            <button className="btn btn-danger btn-sm" onClick={handleLeave}>
              {t.leaveBtn}
            </button>
          )}
        </div>
      </header>

      {mode === 'lobby' && (
        <Lobby
          lang={lang}
          initialRoomCode={initialRoomCode.current}
          error={error}
          busy={busy}
          onStartSingle={handleStartSingle}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
        />
      )}

      {mode === 'online' && gameState && gameState.status === 'waiting' && (
        <WaitingRoom
          lang={lang}
          state={gameState}
          error={error}
          onAddAI={handleAddAI}
          onRemoveAI={handleRemoveAI}
          onUpdateSettings={handleUpdateSettings}
          onStartGame={handleStartOnlineGame}
        />
      )}

      {gameState && (gameState.status === 'playing' || gameState.status === 'finished') && (
        <GameBoard
          lang={lang}
          state={gameState}
          floatingEmojis={floatingEmojis}
          onSendEmoji={handleSendEmoji}
          onCommitTurn={handleCommitTurn}
          onDrawTile={handleDrawTile}
        />
      )}

      {gameState && gameState.status === 'finished' && (
        <GameOverModal
          lang={lang}
          state={gameState}
          isHost={gameState.hostId === gameState.myPlayerId}
          onPlayAgain={handlePlayAgain}
          onBackLobby={handleLeave}
        />
      )}

      {showRules && <RulesModal lang={lang} onClose={() => setShowRules(false)} />}
    </>
  );
};

export default App;

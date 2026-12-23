import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AIDifficulty,
  EmojiReactionEvent,
  GameMode,
  GameStateSnapshot,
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
import { realtime } from './realtime';
import { LocalSinglePlayerGame } from './utils/localGame';
import { soundFX } from './utils/sound';
import { voiceFX } from './utils/voice';

interface FloatingEmojiItem extends EmojiReactionEvent {
  leftPercent: number;
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(
    () => (localStorage.getItem('rummikub_lang') as Lang) || 'zh'
  );
  const [soundOn, setSoundOn] = useState<boolean>(() => soundFX.enabled);
  const [voiceOn, setVoiceOn] = useState<boolean>(() => voiceFX.enabled);
  const [mode, setMode] = useState<'lobby' | 'solo' | 'online'>('lobby');
  const [gameState, setGameState] = useState<GameStateSnapshot | null>(null);
  const [floatingEmojis, setFloatingEmojis] = useState<FloatingEmojiItem[]>([]);
  const [showRules, setShowRules] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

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

  const toggleVoice = () => {
    const next = !voiceOn;
    setVoiceOn(next);
    voiceFX.setEnabled(next);
    if (next) voiceFX.speak(t.voiceYourTurn, lang);
  };

  useEffect(() => {
    const offState = realtime.onState((snapshot) => {
      setGameState(snapshot);
      setMode('online');
      setBusy(false);
      setError(null);
    });
    const offEmoji = realtime.onEmoji((ev) => {
      soundFX.emoji();
      pushFloatingEmoji(ev);
    });
    const offErr = realtime.onError(() => {
      setBusy(false);
      setError(translations[lang].serverError);
    });
    const offReconn = realtime.onReconnecting((val) => {
      setReconnecting(val);
    });

    return () => {
      offState();
      offEmoji();
      offErr();
      offReconn();
    };
  }, [lang, pushFloatingEmoji]);

  // Auto-rejoin previous online room on page refresh / tab reopen
  useEffect(() => {
    const saved = realtime.getSavedSession();
    if (!saved) return;
    // If user explicitly opened a different ?room= invite link, don't force old session
    if (initialRoomCode.current && initialRoomCode.current !== saved.roomCode) {
      return;
    }
    setBusy(true);
    realtime
      .rejoinRoom(saved)
      .then((res) => {
        setBusy(false);
        if (!res.ok) {
          realtime.clearSavedSession();
        }
      })
      .catch(() => {
        setBusy(false);
      });
  }, []);

  useEffect(() => {
    return () => {
      soloRef.current?.destroy();
      realtime.disconnect(false);
    };
  }, []);

  const translateError = (code?: string) => {
    if (!code) return t.serverError;
    return t.errors[code as keyof typeof t.errors] || code;
  };

  const handleStartSingle = (opts: {
    playerName: string;
    avatar: string;
    aiCount: number;
    difficulty: AIDifficulty;
    turnTimeLimit: number;
    gameMode: GameMode;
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
      opts.gameMode,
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
    gameMode: GameMode;
    allowHints: boolean;
  }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await realtime.createRoom({
        playerName: opts.playerName,
        avatar: opts.avatar,
        settings: {
          maxPlayers: opts.maxPlayers,
          turnTimeLimit: opts.turnTimeLimit,
          gameMode: opts.gameMode,
          allowHints: opts.allowHints,
        },
      });
      setBusy(false);
      if (!res.ok) setError(translateError(res.error));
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
      const res = await realtime.joinRoom({
        playerName: opts.playerName,
        avatar: opts.avatar,
        roomCode: opts.roomCode,
      });
      setBusy(false);
      if (!res.ok) setError(translateError(res.error));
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
      realtime.disconnect();
    }
    setGameState(null);
    setFloatingEmojis([]);
    setMode('lobby');
    setError(null);
  };

  const handleAddAI = async (difficulty: AIDifficulty) => {
    const res = await realtime.addAI(difficulty);
    if (!res.ok) setError(translateError(res.error));
  };

  const handleRemoveAI = (aiId: string) => {
    void realtime.removeAI(aiId);
  };

  const handleUpdateSettings = (settings: Partial<RoomSettings>) => {
    void realtime.updateSettings(settings);
  };

  const handleStartOnlineGame = async () => {
    setError(null);
    const res = await realtime.startGame();
    if (!res.ok) setError(translateError(res.error));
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
      realtime.sendEmoji(emoji);
    }
  };

  const handleCommitTurn = async (table: TileSet[], hand: Tile[]): Promise<string | null> => {
    if (mode === 'solo' && soloRef.current) {
      const res = soloRef.current.commitHumanTurn(table, hand);
      return res.ok ? null : res.error ?? 'INVALID_SET';
    }
    const res = await realtime.commitTurn(table, hand);
    return res.ok ? null : res.error ?? 'INVALID_SET';
  };

  const handleDrawTile = () => {
    if (mode === 'solo' && soloRef.current) {
      soloRef.current.drawHumanTile();
      return;
    }
    void realtime.drawTile();
  };

  const handlePlayAgain = () => {
    if (mode === 'solo' && soloRef.current) {
      soloRef.current.startNewRound();
      return;
    }
    void realtime.startGame();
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
              {gameState.settings.gameMode === 'xp' ? ' · XP 160' : ''}
            </span>
          )}
        </div>
        <div className="top-actions">
          <button
            className="btn btn-secondary btn-sm"
            onClick={toggleSound}
            title={soundOn ? 'Mute SFX' : 'Unmute SFX'}
          >
            {soundOn ? '🔊' : '🔇'}
          </button>
          <button
            className="btn btn-secondary btn-sm"
            onClick={toggleVoice}
            title={voiceOn ? t.voiceOnTitle : t.voiceOffTitle}
          >
            {voiceOn ? '🗣️' : '🔕'}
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

      {reconnecting && (
        <div
          style={{
            background: 'rgba(234, 179, 8, 0.92)',
            color: '#422006',
            textAlign: 'center',
            padding: '8px 14px',
            fontWeight: 800,
            fontSize: '0.92rem',
          }}
        >
          {t.reconnecting}
        </div>
      )}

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

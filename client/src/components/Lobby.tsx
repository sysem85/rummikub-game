import React, { useState } from 'react';
import type { AIDifficulty, GameMode } from '@rummikub/shared';
import { Lang, translations } from '../i18n';

const AVATARS = ['🐼', '🦊', '🐰', '🦁', '🐸', '🦄', '🐱', '🐶', '🐨', '🦖'];

interface LobbyProps {
  lang: Lang;
  initialRoomCode: string;
  error: string | null;
  busy: boolean;
  onStartSingle: (opts: {
    playerName: string;
    avatar: string;
    aiCount: number;
    difficulty: AIDifficulty;
    turnTimeLimit: number;
    gameMode: GameMode;
  }) => void;
  onCreateRoom: (opts: {
    playerName: string;
    avatar: string;
    maxPlayers: number;
    turnTimeLimit: number;
    gameMode: GameMode;
    allowHints: boolean;
  }) => void;
  onJoinRoom: (opts: { playerName: string; avatar: string; roomCode: string }) => void;
}

export const Lobby: React.FC<LobbyProps> = ({
  lang,
  initialRoomCode,
  error,
  busy,
  onStartSingle,
  onCreateRoom,
  onJoinRoom,
}) => {
  const t = translations[lang];
  const [playerName, setPlayerName] = useState(
    () => localStorage.getItem('rummikub_name') || ''
  );
  const [avatar, setAvatar] = useState(
    () => localStorage.getItem('rummikub_avatar') || '🐼'
  );
  const [aiCount, setAiCount] = useState(2);
  const [difficulty, setDifficulty] = useState<AIDifficulty>('medium');
  const [singleTimer, setSingleTimer] = useState(0);
  const [singleMode, setSingleMode] = useState<GameMode>('standard');

  const [maxPlayers, setMaxPlayers] = useState(4);
  const [onlineTimer, setOnlineTimer] = useState(60);
  const [onlineMode, setOnlineMode] = useState<GameMode>('standard');
  const [allowHints, setAllowHints] = useState(true);
  const [roomCode, setRoomCode] = useState(initialRoomCode);

  const effectiveSingleMode: GameMode = aiCount >= 4 ? 'xp' : singleMode;
  const effectiveOnlineMode: GameMode = maxPlayers >= 5 ? 'xp' : onlineMode;

  const saveName = (name: string) => {
    setPlayerName(name);
    localStorage.setItem('rummikub_name', name);
  };

  const saveAvatar = (av: string) => {
    setAvatar(av);
    localStorage.setItem('rummikub_avatar', av);
  };

  const resolvedName = playerName.trim() || (lang === 'zh' ? '玩家' : 'Player');

  return (
    <div className="lobby-container">
      <div className="lobby-hero">
        <h1>🎲 {t.appTitle}</h1>
        <p>{t.subtitle}</p>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="field">
          <label>{t.yourName}</label>
          <input
            className="input"
            value={playerName}
            maxLength={18}
            placeholder={t.namePlaceholder}
            onChange={(e) => saveName(e.target.value)}
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>{t.chooseAvatar}</label>
          <div className="avatar-picker">
            {AVATARS.map((av) => (
              <button
                key={av}
                type="button"
                className={`avatar-btn ${avatar === av ? 'active' : ''}`}
                onClick={() => saveAvatar(av)}
              >
                {av}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="lobby-grid">
        {/* Single Player Card */}
        <div className="card">
          <h2>🤖 {t.singlePlayerTitle}</h2>

          <div className="field">
            <label>{t.aiCount}</label>
            <div className="pill-group">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`pill ${aiCount === n ? 'active' : ''}`}
                  style={{ minWidth: 52 }}
                  onClick={() => setAiCount(n)}
                >
                  {n} AI{n >= 4 ? ' ✨' : ''}
                </button>
              ))}
            </div>
            {aiCount >= 4 && <div className="hint-text">{t.xpAutoNote}</div>}
          </div>

          {aiCount < 4 && (
            <div className="field">
              <label>{t.deckMode}</label>
              <div className="pill-group">
                <button
                  type="button"
                  className={`pill ${singleMode === 'standard' ? 'active' : ''}`}
                  onClick={() => setSingleMode('standard')}
                >
                  106 牌
                </button>
                <button
                  type="button"
                  className={`pill ${singleMode === 'xp' ? 'active' : ''}`}
                  onClick={() => setSingleMode('xp')}
                >
                  XP 160 牌 ✨
                </button>
              </div>
            </div>
          )}

          <div className="field">
            <label>{t.aiDifficulty}</label>
            <div className="pill-group">
              {(['easy', 'medium', 'hard'] as AIDifficulty[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`pill ${difficulty === d ? 'active' : ''}`}
                  onClick={() => setDifficulty(d)}
                >
                  {t[d]}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>{t.turnTimer}</label>
            <div className="pill-group">
              {[0, 60, 90].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className={`pill ${singleTimer === sec ? 'active' : ''}`}
                  onClick={() => setSingleTimer(sec)}
                >
                  {sec === 0 ? t.unlimited : `${sec}${t.seconds}`}
                </button>
              ))}
            </div>
          </div>

          <button
            className="btn btn-primary"
            style={{ width: '100%', marginTop: 6 }}
            onClick={() =>
              onStartSingle({
                playerName: resolvedName,
                avatar,
                aiCount,
                difficulty,
                turnTimeLimit: singleTimer,
                gameMode: effectiveSingleMode,
              })
            }
          >
            ▶ {t.startSingle}
          </button>
        </div>

        {/* Online Multiplayer Card */}
        <div className="card">
          <h2>🌐 {t.onlineTitle}</h2>

          <div className="field">
            <label>{t.roomCode}</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                value={roomCode}
                maxLength={6}
                placeholder={t.roomCodePlaceholder}
                style={{ textTransform: 'uppercase', letterSpacing: '0.12em', fontWeight: 700 }}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              />
              <button
                className="btn btn-success"
                disabled={busy || roomCode.trim().length < 4}
                onClick={() =>
                  onJoinRoom({ playerName: resolvedName, avatar, roomCode: roomCode.trim() })
                }
              >
                {t.joinBtn}
              </button>
            </div>
          </div>

          <hr className="divider" />

          <div className="field">
            <label>{t.maxPlayers}</label>
            <div className="pill-group">
              {[2, 3, 4, 5, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`pill ${maxPlayers === n ? 'active' : ''}`}
                  style={{ minWidth: 46 }}
                  onClick={() => setMaxPlayers(n)}
                >
                  {n}
                  {n >= 5 ? '✨' : ''}
                </button>
              ))}
            </div>
            {maxPlayers >= 5 && <div className="hint-text">{t.xpAutoNote}</div>}
          </div>

          {maxPlayers < 5 && (
            <div className="field">
              <label>{t.deckMode}</label>
              <div className="pill-group">
                <button
                  type="button"
                  className={`pill ${onlineMode === 'standard' ? 'active' : ''}`}
                  onClick={() => setOnlineMode('standard')}
                >
                  106 牌
                </button>
                <button
                  type="button"
                  className={`pill ${onlineMode === 'xp' ? 'active' : ''}`}
                  onClick={() => setOnlineMode('xp')}
                >
                  XP 160 牌 ✨
                </button>
              </div>
            </div>
          )}

          <div className="field">
            <label>{t.turnTimer}</label>
            <div className="pill-group">
              {[0, 60, 90, 120].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className={`pill ${onlineTimer === sec ? 'active' : ''}`}
                  onClick={() => setOnlineTimer(sec)}
                >
                  {sec === 0 ? t.unlimited : `${sec}${t.seconds}`}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>{t.allowHints}</label>
            <div className="pill-group">
              <button
                type="button"
                className={`pill ${allowHints ? 'active' : ''}`}
                onClick={() => setAllowHints(true)}
              >
                {t.hintsOn}
              </button>
              <button
                type="button"
                className={`pill ${!allowHints ? 'active' : ''}`}
                onClick={() => setAllowHints(false)}
              >
                {t.hintsOff}
              </button>
            </div>
          </div>

          <button
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={busy}
            onClick={() =>
              onCreateRoom({
                playerName: resolvedName,
                avatar,
                maxPlayers,
                turnTimeLimit: onlineTimer,
                gameMode: effectiveOnlineMode,
                allowHints,
              })
            }
          >
            {busy ? t.connecting : `＋ ${t.createRoom}`}
          </button>
        </div>
      </div>
    </div>
  );
};

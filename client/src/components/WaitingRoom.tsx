import React, { useState } from 'react';
import type { AIDifficulty, GameStateSnapshot, RoomSettings } from '@rummikub/shared';
import { Lang, translations } from '../i18n';

interface WaitingRoomProps {
  lang: Lang;
  state: GameStateSnapshot;
  error: string | null;
  onAddAI: (difficulty: AIDifficulty) => void;
  onRemoveAI: (aiId: string) => void;
  onUpdateSettings: (settings: Partial<RoomSettings>) => void;
  onStartGame: () => void;
}

export const WaitingRoom: React.FC<WaitingRoomProps> = ({
  lang,
  state,
  error,
  onAddAI,
  onRemoveAI,
  onUpdateSettings,
  onStartGame,
}) => {
  const t = translations[lang];
  const isHost = state.hostId === state.myPlayerId;
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>('medium');

  const copyText = async (text: string, type: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${state.roomCode}`;

  return (
    <div className="lobby-container" style={{ maxWidth: 680 }}>
      <div className="card">
        <h2>
          🏠 {t.waitingRoom}{' '}
          {state.settings.gameMode === 'xp' && (
            <span className="tag tag-host">✨ XP 160 牌</span>
          )}
          {state.settings.allowHints === false && (
            <span className="tag tag-ai">{t.hintsDisabledBadge}</span>
          )}
        </h2>

        {error && <div className="error-banner">{error}</div>}

        <div className="room-code-box">
          <div>
            <div style={{ fontSize: '0.8rem', color: '#cbd5e1', marginBottom: 2 }}>
              {t.roomCode}
            </div>
            <div className="room-code-value">{state.roomCode}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => copyText(state.roomCode, 'code')}
            >
              {copiedType === 'code' ? `✓ ${t.copied}` : t.copyCode}
            </button>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => copyText(inviteUrl, 'link')}
            >
              {copiedType === 'link' ? `✓ ${t.copied}` : t.copyLink}
            </button>
          </div>
        </div>

        <div className="player-list">
          {state.players.map((p) => (
            <div key={p.id} className="player-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: '1.45rem' }}>{p.avatar || '🐼'}</span>
                <span style={{ fontWeight: 700 }}>{p.name}</span>
                {p.id === state.hostId && <span className="tag tag-host">{t.host}</span>}
                {p.isAI && (
                  <span className="tag tag-ai">
                    {t.aiBot} · {t[p.aiDifficulty ?? 'medium']}
                  </span>
                )}
              </div>
              {isHost && p.isAI && (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => onRemoveAI(p.id)}
                >
                  {t.remove}
                </button>
              )}
            </div>
          ))}
        </div>

        {isHost && (
          <>
            {state.players.length < state.settings.maxPlayers && (
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  marginBottom: 16,
                  flexWrap: 'wrap',
                }}
              >
                <select
                  className="select"
                  style={{ width: 'auto', minWidth: 120 }}
                  value={aiDifficulty}
                  onChange={(e) => setAiDifficulty(e.target.value as AIDifficulty)}
                >
                  <option value="easy">{t.easy}</option>
                  <option value="medium">{t.medium}</option>
                  <option value="hard">{t.hard}</option>
                </select>
                <button
                  className="btn btn-secondary"
                  onClick={() => onAddAI(aiDifficulty)}
                >
                  {t.addAI}
                </button>
              </div>
            )}

            <div className="field">
              <label>{t.maxPlayers}</label>
              <div className="pill-group">
                {[2, 3, 4, 5, 6].map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={n < state.players.length}
                    className={`pill ${state.settings.maxPlayers === n ? 'active' : ''}`}
                    style={{ minWidth: 46 }}
                    onClick={() =>
                      onUpdateSettings({
                        maxPlayers: n,
                        gameMode: n >= 5 ? 'xp' : state.settings.gameMode,
                      })
                    }
                  >
                    {n}
                    {n >= 5 ? '✨' : ''}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label>{t.turnTimer}</label>
              <div className="pill-group">
                {[0, 60, 90, 120].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`pill ${state.settings.turnTimeLimit === sec ? 'active' : ''}`}
                    onClick={() => onUpdateSettings({ turnTimeLimit: sec })}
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
                  className={`pill ${state.settings.allowHints !== false ? 'active' : ''}`}
                  onClick={() => onUpdateSettings({ allowHints: true })}
                >
                  {t.hintsOn}
                </button>
                <button
                  type="button"
                  className={`pill ${state.settings.allowHints === false ? 'active' : ''}`}
                  onClick={() => onUpdateSettings({ allowHints: false })}
                >
                  {t.hintsOff}
                </button>
              </div>
            </div>

            <button
              className="btn btn-success"
              style={{ width: '100%', padding: '12px 16px', fontSize: '1.02rem' }}
              disabled={state.players.length < 2}
              onClick={onStartGame}
            >
              ▶ {t.startGame} ({state.players.length}/{state.settings.maxPlayers})
            </button>
            {state.players.length < 2 && (
              <div className="hint-text" style={{ textAlign: 'center' }}>
                {t.needTwoPlayers}
              </div>
            )}
          </>
        )}

        {!isHost && (
          <div style={{ textAlign: 'center', color: '#fde68a', padding: '10px 0' }}>
            ⏳ {t.waitingHost}
          </div>
        )}
      </div>
    </div>
  );
};

import React from 'react';
import type { GameStateSnapshot } from '@rummikub/shared';
import { Lang, translations } from '../i18n';
import { TileView } from './TileView';

interface GameOverModalProps {
  lang: Lang;
  state: GameStateSnapshot;
  isHost: boolean;
  onPlayAgain: () => void;
  onBackLobby: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  lang,
  state,
  isHost,
  onPlayAgain,
  onBackLobby,
}) => {
  const t = translations[lang];
  const result = state.roundResult;
  if (!result) return null;

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <h2>🏆 {t.gameOver}</h2>
        <p style={{ fontSize: '1.08rem', margin: '4px 0 8px' }}>
          {t.winnerBanner}{' '}
          <strong style={{ color: '#fde047' }}>{result.winnerName}</strong>
        </p>
        <p style={{ color: '#cbd5e1', marginTop: 0, fontSize: '0.92rem' }}>
          {result.reason === 'empty_hand' ? t.reasonEmpty : t.reasonPool}
        </p>

        <table className="score-table">
          <thead>
            <tr>
              <th>{t.playerCol}</th>
              <th>{t.remainingCol}</th>
              <th>{t.roundPtsCol}</th>
              <th>{t.totalPtsCol}</th>
            </tr>
          </thead>
          <tbody>
            {result.scores.map((entry) => (
              <tr key={entry.playerId}>
                <td>
                  <strong>{entry.playerName}</strong> {entry.isWinner ? '👑' : ''}
                </td>
                <td>
                  {entry.remainingTiles.length === 0 ? (
                    <span style={{ color: '#86efac' }}>0</span>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {entry.remainingTiles.map((tile) => (
                        <TileView key={tile.id} tile={tile} small />
                      ))}
                    </div>
                  )}
                </td>
                <td
                  style={{
                    color: entry.roundDelta >= 0 ? '#86efac' : '#fca5a5',
                    fontWeight: 700,
                  }}
                >
                  {entry.roundDelta >= 0 ? `+${entry.roundDelta}` : entry.roundDelta}
                </td>
                <td style={{ fontWeight: 700 }}>{entry.totalScore}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button className="btn btn-secondary" onClick={onBackLobby}>
            {t.backLobby}
          </button>
          {isHost && (
            <button className="btn btn-primary" onClick={onPlayAgain}>
              {t.playAgain}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

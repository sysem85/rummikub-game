import React, { useMemo } from 'react';

interface ConfettiOverlayProps {
  active: boolean;
}

const SYMBOLS = ['🎉', '⭐', '🌟', '✨', '🎈', '🎊', '💫', '💛', '🌈'];

export const ConfettiOverlay: React.FC<ConfettiOverlayProps> = ({ active }) => {
  const pieces = useMemo(() => {
    return Array.from({ length: 28 }, (_, i) => ({
      id: i,
      symbol: SYMBOLS[i % SYMBOLS.length],
      left: `${(i * 3.6 + (i % 3) * 2) % 98}%`,
      delay: `${(i % 7) * 0.12}s`,
      duration: `${1.8 + (i % 5) * 0.3}s`,
    }));
  }, []);

  if (!active) return null;

  return (
    <div className="confetti-layer" aria-hidden="true">
      {pieces.map((p) => (
        <span
          key={p.id}
          className="confetti-piece"
          style={{
            left: p.left,
            animationDelay: p.delay,
            animationDuration: p.duration,
          }}
        >
          {p.symbol}
        </span>
      ))}
    </div>
  );
};

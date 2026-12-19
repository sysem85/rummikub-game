import React from 'react';
import type { Tile, TileColor } from '@rummikub/shared';

interface TileViewProps {
  tile: Tile;
  selected?: boolean;
  fromHand?: boolean;
  small?: boolean;
  draggable?: boolean;
  anim?: 'pop' | 'draw' | null;
  onClick?: (e: React.MouseEvent) => void;
  onDragStart?: (e: React.DragEvent) => void;
}

const COLOR_ICON: Record<TileColor, string> = {
  red: '♥',
  blue: '💧',
  orange: '★',
  black: '🐾',
};

const CartoonJokerSVG: React.FC<{ color: TileColor; small?: boolean }> = ({ color, small }) => {
  const accent = color === 'red' ? '#f43f5e' : '#334155';
  const hatLeft = color === 'red' ? '#facc15' : '#38bdf8';
  const hatRight = color === 'red' ? '#fb7185' : '#818cf8';
  const size = small ? 28 : 38;

  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-label="Cartoon Joker">
      {/* Jester Hat */}
      <path d="M10 22 C8 10, 18 8, 24 17 Z" fill={hatLeft} stroke={accent} strokeWidth="2" />
      <path d="M38 22 C40 10, 30 8, 24 17 Z" fill={hatRight} stroke={accent} strokeWidth="2" />
      <circle cx="9" cy="12" r="3.2" fill="#fde047" stroke={accent} strokeWidth="1.5" />
      <circle cx="39" cy="12" r="3.2" fill="#fde047" stroke={accent} strokeWidth="1.5" />
      {/* Cute Face */}
      <circle cx="24" cy="27" r="13" fill="#fff7ed" stroke={accent} strokeWidth="2.2" />
      {/* Rosy Cheeks */}
      <circle cx="16.5" cy="29.5" r="2.5" fill="#fda4af" opacity="0.85" />
      <circle cx="31.5" cy="29.5" r="2.5" fill="#fda4af" opacity="0.85" />
      {/* Happy Eyes */}
      <circle cx="19.5" cy="25" r="2" fill={accent} />
      <circle cx="28.5" cy="25" r="2" fill={accent} />
      {/* Big Smile */}
      <path
        d="M18.5 31 Q24 36.5 29.5 31"
        fill="none"
        stroke={accent}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
};

export const TileView: React.FC<TileViewProps> = ({
  tile,
  selected = false,
  fromHand = false,
  small = false,
  draggable = false,
  anim = null,
  onClick,
  onDragStart,
}) => {
  const colorClass = `tile-${tile.color}`;
  const animClass = anim === 'pop' ? 'anim-pop' : anim === 'draw' ? 'anim-draw' : '';
  const classes = [
    'tile',
    colorClass,
    selected ? 'selected' : '',
    fromHand ? 'from-hand-badge' : '',
    small ? 'tile-sm' : '',
    animClass,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={classes}
      draggable={draggable}
      onClick={onClick}
      onDragStart={onDragStart}
      title={tile.isJoker ? 'Joker' : `${tile.color} ${tile.value}`}
    >
      {tile.isJoker ? (
        <CartoonJokerSVG color={tile.color} small={small} />
      ) : (
        <>
          <span className="tile-num">{tile.value}</span>
          <span className="tile-suit" aria-hidden="true">
            {COLOR_ICON[tile.color]}
          </span>
        </>
      )}
    </div>
  );
};

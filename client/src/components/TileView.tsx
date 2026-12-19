import React from 'react';
import type { Tile } from '@rummikub/shared';

interface TileViewProps {
  tile: Tile;
  selected?: boolean;
  fromHand?: boolean;
  small?: boolean;
  draggable?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onDragStart?: (e: React.DragEvent) => void;
}

export const TileView: React.FC<TileViewProps> = ({
  tile,
  selected = false,
  fromHand = false,
  small = false,
  draggable = false,
  onClick,
  onDragStart,
}) => {
  const colorClass = `tile-${tile.color}`;
  const classes = [
    'tile',
    colorClass,
    selected ? 'selected' : '',
    fromHand ? 'from-hand-badge' : '',
    small ? 'tile-sm' : '',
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
        <>
          <span className="tile-joker-icon" aria-label="Joker">
            ☺
          </span>
          <span className="tile-joker-label">JOKER</span>
        </>
      ) : (
        <>
          <span className="tile-num">{tile.value}</span>
          <span className="tile-dot" />
        </>
      )}
    </div>
  );
};

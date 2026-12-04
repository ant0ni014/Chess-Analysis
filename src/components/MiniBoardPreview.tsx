'use client';

import { useMemo } from 'react';
import { Chess } from 'chess.js';

interface ParsedPreview {
  squares: Array<{ color: 'w' | 'b'; type: string } | null>;
  moveCount: number;
}

// Module-level cache so PGNs are only parsed once per session
const previewCache = new Map<string, ParsedPreview>();

export function parseGamePreview(gameId: string, pgn: string): ParsedPreview {
  const cached = previewCache.get(gameId);
  if (cached) return cached;

  const chess = new Chess();
  let moveCount = 0;
  try {
    chess.loadPgn(pgn);
    moveCount = Math.ceil(chess.history().length / 2);
  } catch {
    // fallback to start position
  }

  const squares: Array<{ color: 'w' | 'b'; type: string } | null> = [];
  for (const row of chess.board()) {
    for (const cell of row) {
      squares.push(cell ? { color: cell.color, type: cell.type } : null);
    }
  }

  const parsed = { squares, moveCount };
  if (previewCache.size > 300) {
    previewCache.clear();
  }
  previewCache.set(gameId, parsed);
  return parsed;
}

interface MiniBoardPreviewProps {
  gameId: string;
  pgn: string;
  orientation: 'white' | 'black';
  className?: string;
}

export function MiniBoardPreview({
  gameId,
  pgn,
  orientation,
  className = 'h-14 w-14',
}: MiniBoardPreviewProps) {
  const squares = useMemo(() => {
    const parsed = parseGamePreview(gameId, pgn);
    return orientation === 'white' ? parsed.squares : [...parsed.squares].reverse();
  }, [gameId, orientation, pgn]);

  return (
    <div
      className={`grid grid-cols-8 grid-rows-8 overflow-hidden rounded-md ring-1 ring-black/40 shadow-sm shrink-0 ${className}`}
      aria-hidden="true"
    >
      {squares.map((cell, idx) => {
        const row = Math.floor(idx / 8);
        const col = idx % 8;
        const isLight = (row + col) % 2 === 0;
        return (
          <div
            key={idx}
            style={{ backgroundColor: isLight ? '#eeeed2' : '#769656' }}
            className="flex items-center justify-center"
          >
            {cell && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/pieces/${cell.color}${cell.type.toUpperCase()}.svg`}
                alt=""
                loading="lazy"
                className="h-[88%] w-[88%] object-contain"
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

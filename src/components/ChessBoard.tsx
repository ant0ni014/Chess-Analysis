'use client';

import { useState, useRef, useMemo } from 'react';
import { Chess, type Square } from 'chess.js';
import {
  CLASSIFICATION_MAP,
  type MoveClassification,
} from '@/types/chess';
import { ClassificationBadge } from '@/components/ClassificationBadge';

export interface BoardArrow {
  from: string;
  to: string;
  color: 'green' | 'blue' | 'gold';
}

interface ChessBoardProps {
  fen: string;
  orientation: 'white' | 'black';
  /** Origin & destination squares of the current move for Layer 1 highlight */
  highlightMove?: {
    from: string;
    to: string;
    classification?: MoveClassification;
  } | null;
  /** Circular move classification badge on destination square (Layer 2) */
  badgeSquare?: {
    square: string;
    classification: MoveClassification;
  } | null;
  /** Multi-color SVG arrows (Layer 3): green=best, blue=reply/threat, gold=tactical */
  arrows?: BoardArrow[];
  /** Enable interactive Tap-to-Move + Drag & Drop (for "Nochmal" retry & Free Analysis) */
  interactive?: boolean;
  /** Optional restriction to only move pieces of a specific color (e.g. in "Nochmal") */
  allowedColor?: 'w' | 'b' | null;
  onUserMove?: (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => void;
  /** Horizontal swipe callbacks for navigating moves smoothly on mobile */
  onSwipeNext?: () => void;
  onSwipePrev?: () => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

const ARROW_COLORS: Record<BoardArrow['color'], string> = {
  green: 'rgba(129, 182, 76, 0.90)',
  blue: 'rgba(79, 195, 247, 0.88)',
  gold: 'rgba(247, 198, 49, 0.88)',
};

function squareToGridCoords(
  square: string,
  orientation: 'white' | 'black'
): { col: number; row: number } | null {
  if (!square || square.length < 2) return null;
  const fileIdx = FILES.indexOf(square[0] as (typeof FILES)[number]);
  const rankIdx = RANKS.indexOf(square[1] as (typeof RANKS)[number]);
  if (fileIdx === -1 || rankIdx === -1) return null;

  if (orientation === 'white') {
    return { col: fileIdx, row: rankIdx };
  }
  return { col: 7 - fileIdx, row: 7 - rankIdx };
}

function getPieceFilename(color: 'w' | 'b', type: string): string {
  return `/pieces/${color}${type.toUpperCase()}.svg`;
}

export function ChessBoard({
  fen,
  orientation,
  highlightMove = null,
  badgeSquare = null,
  arrows = [],
  interactive = false,
  allowedColor = null,
  onUserMove,
  onSwipeNext,
  onSwipePrev,
}: ChessBoardProps) {
  const boardRef = useRef<HTMLDivElement>(null);

  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [dragging, setDragging] = useState<{
    from: Square;
    pieceSrc: string;
    x: number;
    y: number;
  } | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{
    from: Square;
    to: Square;
    color: 'w' | 'b';
  } | null>(null);

  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const { chess, piecesMap, kingInCheckSquare } = useMemo(() => {
    const c = new Chess();
    try {
      c.load(fen);
    } catch {
      // keep default start position if malformed
    }
    const map = new Map<Square, { color: 'w' | 'b'; type: string }>();
    let checkKingSq: Square | null = null;
    const inCheck = c.inCheck();
    const turn = c.turn();

    for (const row of c.board()) {
      for (const cell of row) {
        if (!cell) continue;
        map.set(cell.square, { color: cell.color, type: cell.type });
        if (inCheck && cell.type === 'k' && cell.color === turn) {
          checkKingSq = cell.square;
        }
      }
    }
    return { chess: c, piecesMap: map, kingInCheckSquare: checkKingSq };
  }, [fen]);

  // Compute legal destinations for selected square (interactive mode)
  const legalTargets = useMemo(() => {
    const map = new Map<Square, { isCapture: boolean; isPromotion: boolean }>();
    if (!interactive || !selectedSquare) return map;
    const moves = chess.moves({ square: selectedSquare, verbose: true });
    for (const m of moves) {
      map.set(m.to, {
        isCapture: Boolean(m.captured),
        isPromotion: Boolean(m.promotion),
      });
    }
    return map;
  }, [chess, interactive, selectedSquare]);

  // Clear selection if FEN changes externally
  const prevFenRef = useRef(fen);
  if (prevFenRef.current !== fen) {
    prevFenRef.current = fen;
    if (selectedSquare) setSelectedSquare(null);
    if (pendingPromotion) setPendingPromotion(null);
  }

  const orderedFiles = orientation === 'white' ? FILES : [...FILES].reverse();
  const orderedRanks = orientation === 'white' ? RANKS : [...RANKS].reverse();

  function getSquareFromClientPoint(clientX: number, clientY: number): Square | null {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    if (relX < 0 || relY < 0 || relX > rect.width || relY > rect.height) return null;
    const col = Math.min(7, Math.max(0, Math.floor((relX / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor((relY / rect.height) * 8)));
    return `${orderedFiles[col]}${orderedRanks[row]}` as Square;
  }

  function attemptMove(from: Square, to: Square) {
    if (!interactive || !onUserMove) return false;
    const legal = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (legal.length === 0) return false;

    const needsPromo = legal.some((m) => Boolean(m.promotion));
    if (needsPromo) {
      const piece = piecesMap.get(from);
      setPendingPromotion({ from, to, color: piece?.color ?? chess.turn() });
      setSelectedSquare(null);
      return true;
    }

    setSelectedSquare(null);
    onUserMove(from, to);
    return true;
  }

  function canPickPiece(sq: Square): boolean {
    if (!interactive) return false;
    const piece = piecesMap.get(sq);
    if (!piece) return false;
    if (piece.color !== chess.turn()) return false;
    if (allowedColor && piece.color !== allowedColor) return false;
    return true;
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (pendingPromotion) return;

    const sq = getSquareFromClientPoint(e.clientX, e.clientY);

    if (!interactive) {
      swipeStartRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
      return;
    }

    if (!sq) return;

    // Tap-to-move destination if a piece is already selected
    if (selectedSquare && legalTargets.has(sq)) {
      attemptMove(selectedSquare, sq);
      return;
    }

    // Picking up an own piece starts potential drag + selects it for tap-to-move
    if (canPickPiece(sq)) {
      const piece = piecesMap.get(sq)!;
      setSelectedSquare(sq);
      const rect = boardRef.current!.getBoundingClientRect();
      setDragging({
        from: sq,
        pieceSrc: getPieceFilename(piece.color, piece.type),
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      return;
    }

    // Tapped elsewhere -> deselect
    setSelectedSquare(null);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragging || !boardRef.current) return;
    const rect = boardRef.current.getBoundingClientRect();
    setDragging((prev) =>
      prev
        ? {
            ...prev,
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
          }
        : null
    );
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (dragging) {
      const targetSq = getSquareFromClientPoint(e.clientX, e.clientY);
      const fromSq = dragging.from;
      setDragging(null);
      if (targetSq && targetSq !== fromSq) {
        attemptMove(fromSq, targetSq);
      }
      return;
    }

    if (!interactive && swipeStartRef.current) {
      const dx = e.clientX - swipeStartRef.current.x;
      const dy = e.clientY - swipeStartRef.current.y;
      const elapsed = Date.now() - swipeStartRef.current.time;
      swipeStartRef.current = null;

      // Clean horizontal swipe threshold
      if (elapsed < 600 && Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) {
          onSwipeNext?.();
        } else {
          onSwipePrev?.();
        }
      }
    }
  }

  // Highlight colors from move classification
  const highlightColors = useMemo(() => {
    if (!highlightMove) return null;
    if (highlightMove.classification) {
      const meta = CLASSIFICATION_MAP[highlightMove.classification];
      return { from: meta.squareHighlightFrom, to: meta.squareHighlightTo };
    }
    return {
      from: 'rgba(246, 246, 105, 0.42)',
      to: 'rgba(246, 246, 105, 0.56)',
    };
  }, [highlightMove]);

  return (
    <div
      ref={boardRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        setDragging(null);
        swipeStartRef.current = null;
      }}
      style={{ touchAction: 'none' }}
      className="relative w-full aspect-square select-none overflow-hidden bg-[#769656]"
    >
      {/* 8x8 Squares + Layer 1 Highlights + Pieces + Layer 2 Badge */}
      <div className="grid h-full w-full grid-cols-8 grid-rows-8">
        {orderedRanks.map((rank, rIdx) =>
          orderedFiles.map((file, fIdx) => {
            const sq = `${file}${rank}` as Square;
            const origFileIdx = FILES.indexOf(file);
            const origRankIdx = RANKS.indexOf(rank);
            const isLight = (origFileIdx + origRankIdx) % 2 === 0;
            const piece = piecesMap.get(sq);
            const isSelected = selectedSquare === sq;
            const legalInfo = legalTargets.get(sq);
            const isDraggingFromHere = dragging?.from === sq;
            const isKingInCheck = kingInCheckSquare === sq;

            let overlayBg: string | undefined;
            if (isSelected) {
              overlayBg = 'rgba(246, 246, 105, 0.65)';
            } else if (highlightMove && highlightColors) {
              if (highlightMove.from === sq) overlayBg = highlightColors.from;
              else if (highlightMove.to === sq) overlayBg = highlightColors.to;
            }

            const showBadgeHere = badgeSquare && badgeSquare.square === sq;
            const showRankLabel = fIdx === 0;
            const showFileLabel = rIdx === 7;
            const coordColor = isLight ? '#769656' : '#eeeed2';

            return (
              <div
                key={sq}
                style={{ backgroundColor: isLight ? '#eeeed2' : '#769656' }}
                className="relative flex items-center justify-center"
              >
                {/* Layer 1: Move Quality / Selection Square Highlight */}
                {overlayBg && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ backgroundColor: overlayBg }}
                  />
                )}

                {/* Check Radial Glow */}
                {isKingInCheck && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        'radial-gradient(circle at center, rgba(235, 35, 35, 0.85) 0%, rgba(202, 52, 49, 0.55) 55%, transparent 82%)',
                    }}
                  />
                )}

                {/* Inner Coordinates: 1-8 left inside, a-h bottom inside */}
                {showRankLabel && (
                  <span
                    style={{ color: coordColor }}
                    className="pointer-events-none absolute top-[2px] left-[3px] text-[10px] font-extrabold leading-none"
                  >
                    {rank}
                  </span>
                )}
                {showFileLabel && (
                  <span
                    style={{ color: coordColor }}
                    className="pointer-events-none absolute right-[3px] bottom-[2px] text-[10px] font-extrabold leading-none"
                  >
                    {file}
                  </span>
                )}

                {/* Piece SVG (replaceable under /public/pieces/) */}
                {piece && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={getPieceFilename(piece.color, piece.type)}
                    alt={`${piece.color}${piece.type}`}
                    draggable={false}
                    className={`pointer-events-none relative z-10 h-[88%] w-[88%] object-contain drop-shadow-[0_1px_1.5px_rgba(0,0,0,0.35)] transition-opacity ${
                      isDraggingFromHere ? 'opacity-25' : 'opacity-100'
                    }`}
                  />
                )}

                {/* Legal Move Indicators (Interactive Tap-to-Move / Drag) */}
                {legalInfo && !legalInfo.isCapture && (
                  <div className="pointer-events-none absolute z-20 h-[30%] w-[30%] rounded-full bg-black/22" />
                )}
                {legalInfo && legalInfo.isCapture && (
                  <div className="pointer-events-none absolute inset-[4%] z-20 rounded-full border-[4.5px] border-black/22" />
                )}

                {/* Layer 2: Circular Classification Badge on Destination Square (top-right) */}
                {showBadgeHere && (
                  <div className="pointer-events-none absolute -top-1 -right-1 z-30 scale-[0.92] drop-shadow-[0_2px_3px_rgba(0,0,0,0.45)]">
                    <ClassificationBadge
                      classification={badgeSquare.classification}
                      size="sm"
                      className="ring-[1.5px] ring-white/90"
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Layer 3: Multi-Color SVG Arrows (Green = Best, Light Blue = Reply/Threat, Gold = Tactical) */}
      {arrows.length > 0 && (
        <svg
          viewBox="0 0 800 800"
          className="pointer-events-none absolute inset-0 z-20 h-full w-full"
          aria-hidden="true"
        >
          {arrows.map((arrow, idx) => {
            const fromC = squareToGridCoords(arrow.from, orientation);
            const toC = squareToGridCoords(arrow.to, orientation);
            if (!fromC || !toC) return null;
            if (fromC.col === toC.col && fromC.row === toC.row) return null;

            const x1 = fromC.col * 100 + 50;
            const y1 = fromC.row * 100 + 50;
            const x2 = toC.col * 100 + 50;
            const y2 = toC.row * 100 + 50;

            const dx = x2 - x1;
            const dy = y2 - y1;
            const len = Math.hypot(dx, dy);
            if (len < 1) return null;

            const ux = dx / len;
            const uy = dy / len;
            const px = -uy;
            const py = ux;

            const headLen = 34;
            const headHalfWidth = 22;
            const shaftHalfWidth = 10;
            const startOffset = 14;
            const endOffset = 8;

            const sx = x1 + ux * startOffset;
            const sy = y1 + uy * startOffset;
            const tipX = x2 - ux * endOffset;
            const tipY = y2 - uy * endOffset;
            const baseX = tipX - ux * headLen;
            const baseY = tipY - uy * headLen;

            const points = [
              `${sx + px * shaftHalfWidth},${sy + py * shaftHalfWidth}`,
              `${baseX + px * shaftHalfWidth},${baseY + py * shaftHalfWidth}`,
              `${baseX + px * headHalfWidth},${baseY + py * headHalfWidth}`,
              `${tipX},${tipY}`,
              `${baseX - px * headHalfWidth},${baseY - py * headHalfWidth}`,
              `${baseX - px * shaftHalfWidth},${baseY - py * shaftHalfWidth}`,
              `${sx - px * shaftHalfWidth},${sy - py * shaftHalfWidth}`,
            ].join(' ');

            return (
              <polygon
                key={`${arrow.from}-${arrow.to}-${arrow.color}-${idx}`}
                points={points}
                fill={ARROW_COLORS[arrow.color]}
              />
            );
          })}
        </svg>
      )}

      {/* Dragging Floating Piece */}
      {dragging && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={dragging.pieceSrc}
          alt="Dragging piece"
          draggable={false}
          style={{
            left: dragging.x,
            top: dragging.y,
            transform: 'translate(-50%, -58%) scale(1.18)',
          }}
          className="pointer-events-none absolute z-40 h-[13.5%] w-[13.5%] object-contain drop-shadow-[0_6px_10px_rgba(0,0,0,0.55)]"
        />
      )}

      {/* Promotion Picker Modal */}
      {pendingPromotion && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/55"
          onClick={() => setPendingPromotion(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-2 rounded-2xl bg-[#262421] p-3 ring-2 ring-[#81b64c] shadow-2xl"
          >
            {(['q', 'r', 'b', 'n'] as const).map((promo) => (
              <button
                key={promo}
                type="button"
                onClick={() => {
                  const p = pendingPromotion;
                  setPendingPromotion(null);
                  onUserMove?.(p.from, p.to, promo);
                }}
                className="flex h-14 w-14 items-center justify-center rounded-xl bg-[#eeeed2] hover:bg-white active:scale-95"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={getPieceFilename(pendingPromotion.color, promo)}
                  alt={promo}
                  className="h-11 w-11"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

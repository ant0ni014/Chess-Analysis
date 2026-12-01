'use client';

import { useMemo, useState } from 'react';
import {
  CLASSIFICATION_MAP,
  type AnalyzedMove,
} from '@/types/chess';
import { formatEvalLabel, winProbWhite } from '@/lib/analysis-engine';

interface EvalGraphProps {
  moves: AnalyzedMove[];
  onSelectPly: (ply: number) => void;
}

/**
 * Interactive Chess.com-style Advantage / Evaluation Area Chart.
 * White area above 0.0 midline, dark charcoal below. Colored dots mark
 * brilliant / mistake / miss / blunder moments; tapping any point jumps
 * straight to that ply in Screen C.
 */
export function EvalGraph({ moves, onSelectPly }: EvalGraphProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 440;
  const height = 104;
  const midY = height / 2;

  const points = useMemo(() => {
    if (moves.length === 0) return [];
    // Include ply 0 baseline (50%) + each move's evalAfter
    const rawValues: Array<{ ply: number; y: number; x: number; move: AnalyzedMove | null }> = [];
    const total = moves.length;

    rawValues.push({
      ply: 0,
      x: 0,
      y: midY,
      move: null,
    });

    for (let i = 0; i < total; i++) {
      const m = moves[i];
      const wp = winProbWhite(m.evalAfter); // 0..100 (100 = White winning -> top y=4; 0 = Black winning -> bottom y=height-4)
      const x = ((i + 1) / total) * width;
      const y = height - 4 - (wp / 100) * (height - 8);
      rawValues.push({ ply: m.ply, x, y, move: m });
    }
    return rawValues;
  }, [moves, height, midY, width]);

  if (points.length < 2) {
    return (
      <div className="flex h-[104px] items-center justify-center rounded-xl bg-[#211f1c] text-xs text-[#8b8987]">
        Kein Evaluations-Verlauf verfügbar
      </div>
    );
  }

  // Line path along points
  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  // Area from bottom up to curve (for White advantage filled white, clipped above midline or full Chess.com look:
  // On Chess.com: dark background, white filled area from BOTTOM up to the curve! Wait:
  // If curve is at y=10 (White +8), area BELOW curve down to y=height is White (90% white height) and ABOVE curve is Dark!
  // Let's double check! YES! On Chess.com's evaluation graph:
  // - White is represented by the WHITE filled area from the BOTTOM edge up to the curve (at 50% / 0.0 it fills the bottom half, when White is winning it rises up to fill almost the whole height in white; when Black is winning the curve drops near the bottom so dark grey fills almost the entire height!).
  // AND the user prompt describes: "Weiß über 0.0-Mittellinie, Dunkelgrau darunter" — wait! Let's read the user's exact words carefully:
  // "Evaluations-Graph: Interaktiver Area-Chart (Weiß über 0.0-Mittellinie, Dunkelgrau darunter) über alle Halbzüge, inkl. farbiger Markierungspunkte für Fehler/Verpasst/Patzer."
  // Let's honor THAT exact visual! Above the 0.0 midline: white area between the curve and the midline; below the 0.0 midline: dark charcoal area between the midline and the curve on a subtle mid-dark card background! That looks ultra-crisp AND matches the exact description!)
  const areaToMidlinePath = `${linePath} L ${width} ${midY} L 0 ${midY} Z`;

  const markerPoints = points.filter(
    (p) => p.move && CLASSIFICATION_MAP[p.move.classification].showGraphMarker
  );

  const hovered = hoveredIdx !== null ? points[hoveredIdx] : null;

  function handlePointerSelect(clientX: number, rect: DOMRect, triggerJump: boolean) {
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = Math.max(1, Math.min(points.length - 1, Math.round(ratio * (points.length - 1))));
    setHoveredIdx(idx);
    if (triggerJump && points[idx]) {
      onSelectPly(points[idx].ply);
    }
  }

  return (
    <div className="relative overflow-hidden rounded-xl bg-[#211f1c] ring-1 ring-white/10">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="block h-[108px] w-full cursor-pointer select-none touch-pan-y"
        onClick={(e) => {
          handlePointerSelect(e.clientX, e.currentTarget.getBoundingClientRect(), true);
        }}
        onMouseMove={(e) => {
          handlePointerSelect(e.clientX, e.currentTarget.getBoundingClientRect(), false);
        }}
        onMouseLeave={() => setHoveredIdx(null)}
        role="img"
        aria-label="Evaluations-Graph der Partie"
      >
        <defs>
          {/* Clip strictly ABOVE the 0.0 midline (White advantage) */}
          <clipPath id="clip-white-adv">
            <rect x="0" y="0" width={width} height={midY} />
          </clipPath>
          {/* Clip strictly BELOW the 0.0 midline (Black advantage) */}
          <clipPath id="clip-black-adv">
            <rect x="0" y={midY} width={width} height={height - midY} />
          </clipPath>
        </defs>

        {/* Subtle two-tone background */}
        <rect x="0" y="0" width={width} height={midY} fill="#2b2825" />
        <rect x="0" y={midY} width={width} height={height - midY} fill="#1b1917" />

        {/* White advantage fill above 0.0 midline */}
        <path d={areaToMidlinePath} fill="#f2f2f0" fillOpacity="0.92" clipPath="url(#clip-white-adv)" />

        {/* Dark grey advantage fill below 0.0 midline */}
        <path d={areaToMidlinePath} fill="#4d4a46" fillOpacity="0.95" clipPath="url(#clip-black-adv)" />

        {/* 0.0 Midline */}
        <line
          x1="0"
          y1={midY}
          x2={width}
          y2={midY}
          stroke="#75726e"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity="0.7"
        />

        {/* Crisp evaluation stroke */}
        <path d={linePath} fill="none" stroke="#c8c6c2" strokeWidth="1.5" />

        {/* Hover vertical indicator */}
        {hovered && (
          <line
            x1={hovered.x}
            y1={0}
            x2={hovered.x}
            y2={height}
            stroke="#81b64c"
            strokeWidth="1.5"
            opacity="0.85"
          />
        )}

        {/* Key moment marker dots (Mistake / Miss / Blunder / Brilliant) */}
        {markerPoints.map((pt) => {
          if (!pt.move) return null;
          const color = CLASSIFICATION_MAP[pt.move.classification].color;
          return (
            <circle
              key={pt.ply}
              cx={pt.x}
              cy={pt.y}
              r={4.2}
              fill={color}
              stroke="#211f1c"
              strokeWidth="1.5"
              onClick={(e) => {
                e.stopPropagation();
                onSelectPly(pt.ply);
              }}
            />
          );
        })}
      </svg>

      {/* Compact corner hint / live hover pill */}
      <div className="pointer-events-none absolute top-1.5 right-2 flex items-center gap-1.5">
        {hovered?.move ? (
          <span className="rounded bg-[#262421]/90 px-1.5 py-0.5 text-[10px] font-bold text-white ring-1 ring-white/15">
            {hovered.move.moveNumber}.{hovered.move.color === 'b' ? '..' : ''} {hovered.move.sanDe}{' '}
            ({formatEvalLabel(hovered.move.evalAfter)})
          </span>
        ) : (
          <span className="rounded bg-[#262421]/75 px-1.5 py-0.5 text-[9px] font-semibold text-[#bababa]">
            Antippen zum Springen
          </span>
        )}
      </div>
    </div>
  );
}

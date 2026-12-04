'use client';

import { useEffect, useState } from 'react';
import { X, Sparkles, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  CLASSIFICATION_MAP,
  type AnalyzedMove,
} from '@/types/chess';
import { formatEvalLabel } from '@/lib/analysis-engine';
import { getClientExplanation, saveClientExplanation } from '@/lib/client-store';
import { ClassificationBadge } from '@/components/ClassificationBadge';

interface ExplainDrawerProps {
  open: boolean;
  onClose: () => void;
  gameId: string;
  move: AnalyzedMove | null;
}

/**
 * Renders lightweight markdown (bold **text**, inline `code`, bullet lists) safely without raw HTML.
 */
function renderFormattedText(text: string) {
  const lines = text.split(/\r?\n/);

  const renderInline = (line: string) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <strong key={idx} className="font-extrabold text-white">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code
            key={idx}
            className="rounded bg-[#2c2c2e] px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#c7eb9b]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return <span key={idx}>{part}</span>;
    });
  };

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-[#e2e0dd]">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return null;
        if (line.startsWith('- ') || line.startsWith('• ') || line.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#81b64c]" />
              <span>{renderInline(line.slice(2))}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

export function ExplainDrawer({ open, onClose, gameId, move }: ExplainDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [cached, setCached] = useState(false);
  const [isFallback, setIsFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !move) return;

    let cancelled = false;
    setLoading(true);
    setError(null);
    setExplanation(null);
    setCached(false);
    setIsFallback(false);

    const meta = CLASSIFICATION_MAP[move.classification];

    void (async () => {
      const localCached = await getClientExplanation(gameId, move.ply);
      if (localCached && !cancelled) {
        setExplanation(localCached);
        setCached(true);
        setLoading(false);
        return;
      }

      try {
        const res = await fetch('/api/explain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            gameId,
            ply: move.ply,
            fenBefore: move.fenBefore,
            fenAfter: move.fenAfter,
            moveNumber: move.moveNumber,
            color: move.color,
            playedMoveSan: move.san,
            playedMoveSanDe: move.sanDe,
            classificationLabel: meta.label,
            evalBeforeLabel: formatEvalLabel(move.evalBefore),
            evalAfterLabel: formatEvalLabel(move.evalAfter),
            bestMoveSan: move.bestMoveSan,
            bestMoveSanDe: move.bestMoveSanDe,
            pvLineSan: move.pvLineSan,
            pvLineSanDe: move.pvLineSanDe,
            ruleExplanation: move.ruleExplanation,
          }),
        });
        const data = (await res.json()) as {
          explanation?: string;
          cached?: boolean;
          isFallback?: boolean;
          error?: string;
        };
        if (!res.ok || !data.explanation) {
          throw new Error(data.error || 'KI-Erklärung konnte nicht geladen werden.');
        }
        if (!cancelled) {
          setExplanation(data.explanation);
          setCached(Boolean(data.cached));
          setIsFallback(Boolean(data.isFallback));
          if (!data.isFallback) {
            void saveClientExplanation(gameId, move.ply, data.explanation);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Verbindungsfehler.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, gameId, move]);

  if (!open || !move) return null;

  const meta = CLASSIFICATION_MAP[move.classification];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-[2px] lg:pointer-events-none lg:items-stretch lg:justify-end lg:bg-transparent lg:backdrop-blur-none"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="pointer-events-auto flex max-h-[82dvh] w-full max-w-[520px] flex-col rounded-t-2xl border-t border-white/15 bg-[#1c1c1e] shadow-2xl lg:h-[100dvh] lg:max-h-none lg:w-[420px] xl:w-[450px] lg:rounded-none lg:border-t-0 lg:border-l lg:border-white/[0.1] lg:bg-[#1c1c1e]/96 lg:backdrop-blur-xl"
      >
        {/* Mobile drag handle */}
        <div className="flex justify-center pt-2.5 pb-1 lg:hidden">
          <div className="h-1 w-10 rounded-full bg-white/20" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <ClassificationBadge classification={move.classification} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-extrabold text-white">
                  {move.moveNumber}.{move.color === 'b' ? '..' : ''} {move.sanDe}
                </span>
                <span
                  style={{ color: meta.color }}
                  className="text-xs font-extrabold"
                >
                  {meta.label}
                </span>
              </div>
              <div className="text-[11px] font-semibold text-[#8e8e93]">
                Bewertung: {formatEvalLabel(move.evalBefore)} → {formatEvalLabel(move.evalAfter)}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {/* Stockfish PV Pill Row */}
          {move.pvLineSanDe.length > 0 && (
            <div className="rounded-xl bg-[#141416] p-3 ring-1 ring-white/[0.06]">
              <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#8e8e93]">
                Stockfish-Hauptvariante
              </div>
              <div className="flex flex-wrap gap-1.5">
                {move.pvLineSanDe.map((san, idx) => (
                  <span
                    key={`${san}-${idx}`}
                    className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                      idx === 0
                        ? 'bg-[#81b64c]/25 text-[#c7eb9b] ring-1 ring-[#81b64c]/50'
                        : 'bg-[#0f0f11] text-[#d4d2cf]'
                    }`}
                  >
                    {san}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Coach AI Body */}
          <div className="rounded-xl bg-[#141416] p-3.5 ring-1 ring-white/[0.06]">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#81b64c]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Warum genau?</span>
              </div>
              {cached && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#0f0f11] px-2 py-0.5 text-[10px] font-bold text-[#8e8e93]">
                  <CheckCircle2 className="h-3 w-3 text-[#81b64c]" />
                  Aus Cache
                </span>
              )}
              {isFallback && (
                <span className="rounded-full bg-[#f7c631]/15 px-2 py-0.5 text-[10px] font-bold text-[#f7c631]">
                  Engine-Basis
                </span>
              )}
            </div>

            {loading ? (
              <div className="space-y-2.5 py-2">
                <div className="h-3.5 w-11/12 animate-pulse rounded bg-[#0f0f11]" />
                <div className="h-3.5 w-full animate-pulse rounded bg-[#0f0f11]" />
                <div className="h-3.5 w-4/5 animate-pulse rounded bg-[#0f0f11]" />
                <div className="h-3.5 w-3/4 animate-pulse rounded bg-[#0f0f11]" />
              </div>
            ) : error ? (
              <div className="flex items-start gap-2 rounded-lg bg-[#ca3431]/20 p-3 text-xs font-semibold text-[#ff7769]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : explanation ? (
              renderFormattedText(explanation)
            ) : null}
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-white/[0.08] px-4 py-3 safe-bottom">
          <button
            type="button"
            onClick={onClose}
            className="btn-chess-dark w-full rounded-xl py-2.5 text-sm"
          >
            Schließen
          </button>
        </div>
      </div>
    </div>
  );
}

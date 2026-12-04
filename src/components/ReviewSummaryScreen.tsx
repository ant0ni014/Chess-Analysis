'use client';

import { useState } from 'react';
import {
  X,
  Search,
  Settings,
  ChevronDown,
  ChevronUp,
  Check,
  ThumbsUp,
  AlertTriangle,
  Minus,
  RotateCcw,
} from 'lucide-react';
import {
  CLASSIFICATIONS,
  type GameAnalysis,
  type GameRecord,
  type PhaseGrade,
} from '@/types/chess';
import { EvalGraph } from '@/components/EvalGraph';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import { ClassificationBadge } from '@/components/ClassificationBadge';
import { ChessBoard } from '@/components/ChessBoard';
import { formatEvalLabel, winProbWhite } from '@/lib/analysis-engine';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

interface ReviewSummaryScreenProps {
  game: GameRecord & { white_avatar: string | null; black_avatar: string | null };
  analysis: GameAnalysis;
  chessUsername: string;
  onClose: () => void;
  onStartReview: (startPly?: number) => void;
  onOpenFreeAnalysis: () => void;
  onOpenSettings: () => void;
  onReanalyze?: () => void;
  reanalyzing?: boolean;
}

function PhaseGradeBadge({ grade, score }: { grade: PhaseGrade; score: number | null }) {
  const title = score !== null ? `${score.toFixed(0)} % Genauigkeit` : 'Nicht erreicht';
  switch (grade) {
    case 'great':
      return (
        <span
          title={title}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#96bc4b] text-white shadow-sm"
        >
          <ThumbsUp className="h-3.5 w-3.5 fill-current" />
        </span>
      );
    case 'good':
      return (
        <span
          title={title}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#81b64c]/85 text-white shadow-sm"
        >
          <Check className="h-4 w-4 stroke-[3]" />
        </span>
      );
    case 'ok':
      return (
        <span
          title={title}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#f7c631]/90 text-[#262421] shadow-sm"
        >
          <Minus className="h-4 w-4 stroke-[3]" />
        </span>
      );
    case 'weak':
      return (
        <span
          title={title}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#e6912c] text-white shadow-sm"
        >
          <AlertTriangle className="h-3.5 w-3.5" />
        </span>
      );
    default:
      return (
        <span
          title={title}
          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#0f0f11] text-xs font-bold text-[#7c7975]"
        >
          —
        </span>
      );
  }
}

export function ReviewSummaryScreen({
  game,
  analysis,
  chessUsername,
  onClose,
  onStartReview,
  onOpenFreeAnalysis,
  onOpenSettings,
  onReanalyze,
  reanalyzing = false,
}: ReviewSummaryScreenProps) {
  const [expandedTable, setExpandedTable] = useState(false);

  const whiteWon = game.white_result.toLowerCase() === 'win';
  const blackWon = game.black_result.toLowerCase() === 'win';

  const visibleClassifications = expandedTable
    ? CLASSIFICATIONS
    : CLASSIFICATIONS.filter((c) => c.isPrimaryRow);

  const orientation: 'white' | 'black' =
    game.black_username.toLowerCase() === chessUsername.trim().toLowerCase()
      ? 'black'
      : 'white';
  const topColor: 'w' | 'b' = orientation === 'white' ? 'b' : 'w';
  const bottomColor: 'w' | 'b' = orientation === 'white' ? 'w' : 'b';

  const lastMove =
    analysis.moves_data.length > 0
      ? analysis.moves_data[analysis.moves_data.length - 1]
      : null;
  const previewFen = lastMove?.fenAfter ?? START_FEN;
  const previewEval = lastMove?.evalAfter ?? { cp: 0, mate: null };
  const whiteBarPercent = Math.max(4, Math.min(96, winProbWhite(previewEval)));
  const evalLabel = formatEvalLabel(previewEval);
  const whiteAdvantage =
    previewEval.mate !== null ? previewEval.mate >= 0 : previewEval.cp >= 0;

  const renderDesktopPlayerBar = (side: 'w' | 'b') => {
    const username = side === 'w' ? game.white_username : game.black_username;
    const rating = side === 'w' ? game.white_rating : game.black_rating;
    const avatar = side === 'w' ? game.white_avatar : game.black_avatar;
    return (
      <div className="flex h-7 shrink-0 items-center justify-between gap-2 bg-[#1c1c1e] px-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <PlayerAvatar username={username} avatarUrl={avatar} size="xs" />
          <span className="truncate text-xs font-extrabold text-white">{username}</span>
          {rating && (
            <span className="shrink-0 text-[11px] font-semibold text-[#8e8e93]">
              ({rating})
            </span>
          )}
        </div>
      </div>
    );
  };

  // Single vertical scrollable summary content (shared between Mobile & Desktop right panel)
  const summarySections = (
    <div className="space-y-3">
      {/* Coach Header + Speech Bubble */}
      <section className="flex items-start gap-2.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/coach.svg"
          alt="Coach"
          className="h-12 w-12 shrink-0 rounded-xl shadow-md ring-1 ring-white/[0.08]"
        />
        <div className="coach-bubble relative flex-1 rounded-xl bg-white px-3 py-2 text-[12.5px] font-bold leading-snug text-[#262421] shadow-md">
          Schauen wir uns die wichtigsten Momente aus deiner Partie an. Tippe auf den Graphen oder starte die Zug-für-Zug-Analyse.
        </div>
      </section>

      {/* Interactive Evaluation Graph */}
      <section>
        <EvalGraph
          moves={analysis.moves_data}
          onSelectPly={(ply) => onStartReview(ply)}
        />
      </section>

      {/* Players & Accuracy Card */}
      <section className="rounded-xl bg-[#1c1c1e] px-3 py-3 ring-1 ring-white/[0.06]">
        <div className="grid grid-cols-2 gap-3">
          {/* White Column */}
          <div className="flex flex-col items-center text-center">
            <div className="flex items-center gap-1 max-w-full">
              <span className="truncate text-xs font-extrabold text-white">
                {game.white_username}
              </span>
              {game.white_rating && (
                <span className="text-[11px] font-semibold text-[#8e8e93]">
                  ({game.white_rating})
                </span>
              )}
            </div>
            <div className="my-2">
              <PlayerAvatar
                username={game.white_username}
                avatarUrl={game.white_avatar}
                size="lg"
                isWinner={whiteWon}
              />
            </div>
            <div className="min-w-[76px] rounded-lg bg-white px-3.5 py-1 text-center text-lg font-black tracking-tight text-[#262421] shadow-sm">
              {analysis.white_accuracy.toFixed(1)}
            </div>
          </div>

          {/* Black Column */}
          <div className="flex flex-col items-center text-center">
            <div className="flex items-center gap-1 max-w-full">
              <span className="truncate text-xs font-extrabold text-white">
                {game.black_username}
              </span>
              {game.black_rating && (
                <span className="text-[11px] font-semibold text-[#8e8e93]">
                  ({game.black_rating})
                </span>
              )}
            </div>
            <div className="my-2">
              <PlayerAvatar
                username={game.black_username}
                avatarUrl={game.black_avatar}
                size="lg"
                isWinner={blackWon}
              />
            </div>
            <div className="min-w-[76px] rounded-lg bg-[#121214] px-3.5 py-1 text-center text-lg font-black tracking-tight text-white ring-1 ring-white/15 shadow-sm">
              {analysis.black_accuracy.toFixed(1)}
            </div>
          </div>
        </div>

        <div className="mt-2 text-center text-[10.5px] font-bold uppercase tracking-wider text-[#8e8e93]">
          Genauigkeit
        </div>
      </section>

      {/* Move Classifications Table (Collapsed 6 -> Expanded 10) */}
      <section className="overflow-hidden rounded-xl bg-[#1c1c1e] ring-1 ring-white/[0.06]">
        <div className="divide-y divide-white/[0.06] px-3.5">
          {visibleClassifications.map((meta) => {
            const whiteCount = analysis.summary_counts.white[meta.key] ?? 0;
            const blackCount = analysis.summary_counts.black[meta.key] ?? 0;

            return (
              <div
                key={meta.key}
                className="grid grid-cols-[1fr_40px_34px_40px] items-center py-2 text-[13px]"
              >
                <span className="font-bold text-[#d9d7d4]">{meta.label}</span>
                <span
                  style={{ color: whiteCount > 0 ? meta.color : '#6e6c69' }}
                  className="text-center font-black tabular-nums"
                >
                  {whiteCount}
                </span>
                <div className="flex justify-center">
                  <ClassificationBadge classification={meta.key} size="sm" />
                </div>
                <span
                  style={{ color: blackCount > 0 ? meta.color : '#6e6c69' }}
                  className="text-center font-black tabular-nums"
                >
                  {blackCount}
                </span>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setExpandedTable((v) => !v)}
          className="flex w-full items-center justify-center gap-1.5 border-t border-white/[0.08] bg-[#141416] py-2 text-xs font-bold text-[#a1a1a6] hover:text-white active:bg-[#121214]"
        >
          {expandedTable ? (
            <>
              Weniger anzeigen <ChevronUp className="h-4 w-4" />
            </>
          ) : (
            <>
              Alle 10 Kategorien anzeigen <ChevronDown className="h-4 w-4" />
            </>
          )}
        </button>
      </section>

      {/* Estimated Game Rating (Spielbewertung) */}
      <section className="rounded-xl bg-[#1c1c1e] px-3.5 py-3 ring-1 ring-white/[0.06]">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="flex justify-end">
            <span className="min-w-[68px] rounded-lg bg-white px-2.5 py-1 text-center text-base font-black text-[#262421]">
              {analysis.white_est_elo}
            </span>
          </div>
          <div className="text-center">
            <div className="text-xs font-extrabold text-white">Spielbewertung</div>
            <div className="text-[10px] font-semibold text-[#8e8e93]">Geschätzte ELO</div>
          </div>
          <div className="flex justify-start">
            <span className="min-w-[68px] rounded-lg bg-[#121214] px-2.5 py-1 text-center text-base font-black text-white ring-1 ring-white/15">
              {analysis.black_est_elo}
            </span>
          </div>
        </div>
      </section>

      {/* Extended Phase Statistics */}
      <section className="overflow-hidden rounded-xl bg-[#1c1c1e] ring-1 ring-white/[0.06]">
        <div className="border-b border-white/5 bg-[#141416] px-3.5 py-2 text-[10.5px] font-bold uppercase tracking-wider text-[#8e8e93]">
          Phasen-Bewertung
        </div>
        <div className="divide-y divide-white/[0.06] px-3.5">
          {analysis.phase_ratings.map((entry) => (
            <div
              key={entry.phase}
              className="grid grid-cols-[1fr_52px_52px] items-center py-2"
            >
              <span className="text-[13px] font-bold text-[#e5e5e5]">{entry.label}</span>
              <div className="flex justify-center">
                <PhaseGradeBadge grade={entry.whiteGrade} score={entry.whiteScore} />
              </div>
              <div className="flex justify-center">
                <PhaseGradeBadge grade={entry.blackGrade} score={entry.blackScore} />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Optional Re-analyze link */}
      {onReanalyze && (
        <div className="flex justify-center pt-0.5 pb-2">
          <button
            type="button"
            disabled={reanalyzing}
            onClick={onReanalyze}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#8e8e93] hover:bg-white/5 hover:text-white disabled:opacity-50"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
            Mit aktuellem Preset neu analysieren ({analysis.analysis_preset})
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-[100dvh] lg:h-[100dvh] lg:overflow-hidden flex-col bg-[#0f0f11]">
      {/* Top Bar — Frosted Apple Glass */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-white/[0.08] bg-[#161618]/80 backdrop-blur-xl safe-top">
        <div className="mx-auto flex h-10 lg:h-11 max-w-[1240px] items-center justify-between px-3 lg:px-5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Zurück zur Partieliste"
            className="flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>

          <h1 className="text-sm lg:text-base font-extrabold tracking-tight text-white">
            Partieanalyse
          </h1>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenFreeAnalysis}
              title="Freie Analyse mit Live-Stockfish"
              className="flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white active:scale-95"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              title="Einstellungen"
              className="flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white active:scale-95"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* MOBILE / TABLET (< lg): Single vertical scroll */}
      <main className="mx-auto w-full max-w-lg flex-1 px-3 py-3 pb-24 lg:hidden">
        {summarySections}
      </main>

      {/* Mobile Sticky Bottom CTA */}
      <footer className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/[0.08] bg-[#161618]/85 px-3 pt-2 backdrop-blur-sm safe-bottom lg:hidden">
        <div className="mx-auto max-w-lg">
          <button
            type="button"
            onClick={() => onStartReview(1)}
            className="btn-chess-primary w-full rounded-xl py-3 text-sm tracking-tight shadow-lg"
          >
            Partieanalyse starten
          </button>
        </div>
      </footer>

      {/* PC / LAPTOP (>= lg): Chess.com Desktop Layout — Board left, single scrollable Summary panel right */}
      <div className="hidden lg:grid lg:grid-cols-[1fr_400px] xl:grid-cols-[1fr_430px] flex-1 min-h-0 mx-auto w-full max-w-[1240px] gap-5 px-5 py-3.5 overflow-hidden">
        {/* LEFT: Fixed Chessboard with Vertical Eval Bar */}
        <section
          style={{ containerType: 'size' }}
          className="flex h-full min-h-0 w-full items-center justify-center overflow-hidden"
        >
          <div className="flex items-stretch gap-2.5">
            <div
              style={{
                height: 'calc(min(calc(100cqw - 38px), calc(100cqh - 56px)) + 56px)',
              }}
              className="relative flex w-6 shrink-0 flex-col overflow-hidden rounded-md bg-[#403d39] ring-1 ring-black/40"
            >
              <div
                style={{
                  height:
                    orientation === 'white'
                      ? `${100 - whiteBarPercent}%`
                      : `${whiteBarPercent}%`,
                }}
                className={`w-full transition-[height] duration-300 ease-out ${
                  orientation === 'white' ? 'bg-[#403d39]' : 'bg-[#f0f0ee]'
                }`}
              />
              <div
                className={`flex-1 w-full ${
                  orientation === 'white' ? 'bg-[#f0f0ee]' : 'bg-[#403d39]'
                }`}
              />
              <span
                className={`pointer-events-none absolute left-1/2 -translate-x-1/2 text-[9px] font-black leading-none tracking-tight ${
                  (orientation === 'white' && whiteAdvantage) ||
                  (orientation === 'black' && !whiteAdvantage)
                    ? `bottom-1.5 ${whiteAdvantage ? 'text-[#262421]' : 'text-white'}`
                    : `top-1.5 ${whiteAdvantage ? 'text-[#262421]' : 'text-white'}`
                }`}
              >
                {evalLabel}
              </span>
            </div>

            <div
              style={{
                width: 'min(calc(100cqw - 38px), calc(100cqh - 56px))',
              }}
              className="flex flex-col overflow-hidden rounded-lg shadow-2xl ring-1 ring-black/40"
            >
              {renderDesktopPlayerBar(topColor)}
              <ChessBoard
                fen={previewFen}
                orientation={orientation}
                highlightMove={
                  lastMove
                    ? {
                        from: lastMove.from,
                        to: lastMove.to,
                        classification: lastMove.classification,
                      }
                    : null
                }
              />
              {renderDesktopPlayerBar(bottomColor)}
            </div>
          </div>
        </section>

        {/* RIGHT: Single Vertical Scrollable Summary Panel + Pinned Green CTA */}
        <aside className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl bg-[#141416] ring-1 ring-white/[0.08] shadow-xl">
          <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
            {summarySections}
          </div>
          <div className="shrink-0 border-t border-white/[0.08] bg-[#1c1c1e] p-3">
            <button
              type="button"
              onClick={() => onStartReview(1)}
              className="btn-chess-primary w-full rounded-xl py-3 text-base tracking-tight shadow-lg"
            >
              Partieanalyse starten
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

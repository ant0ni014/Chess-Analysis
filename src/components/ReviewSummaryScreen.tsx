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
          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#312e2b] text-xs font-bold text-[#7c7975]"
        >
          —
        </span>
      );
  }
}

export function ReviewSummaryScreen({
  game,
  analysis,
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

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#312e2b]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/10 bg-[#262421] px-3 py-2.5 safe-top">
        <button
          type="button"
          onClick={onClose}
          aria-label="Zurück zur Partieliste"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
        >
          <X className="h-5 w-5" />
        </button>

        <h1 className="text-base font-extrabold tracking-tight text-white">Game Review</h1>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenFreeAnalysis}
            title="Freie Analyse mit Live-Stockfish"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Einstellungen"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Scrollable Summary Content */}
      <main className="flex-1 space-y-3.5 px-3.5 py-3.5 pb-28">
        {/* Coach Header + Speech Bubble */}
        <section className="flex items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/coach.svg"
            alt="Coach"
            className="h-14 w-14 shrink-0 rounded-xl shadow-md ring-1 ring-white/10"
          />
          <div className="coach-bubble relative flex-1 rounded-xl bg-white px-3.5 py-2.5 text-[13px] font-bold leading-snug text-[#262421] shadow-md">
            Schauen wir uns mal ein paar wichtige Momente aus deinem Spiel an.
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
        <section className="rounded-xl bg-[#262421] px-3.5 py-4 ring-1 ring-white/5">
          <div className="grid grid-cols-2 gap-4">
            {/* White Column */}
            <div className="flex flex-col items-center text-center">
              <div className="flex items-center gap-1 max-w-full">
                <span className="truncate text-xs font-extrabold text-white">
                  {game.white_username}
                </span>
                {game.white_rating && (
                  <span className="text-[11px] font-semibold text-[#9c9a97]">
                    ({game.white_rating})
                  </span>
                )}
              </div>
              <div className="my-2.5">
                <PlayerAvatar
                  username={game.white_username}
                  avatarUrl={game.white_avatar}
                  size="lg"
                  isWinner={whiteWon}
                />
              </div>
              <div className="min-w-[84px] rounded-lg bg-white px-4 py-1.5 text-center text-xl font-black tracking-tight text-[#262421] shadow-sm">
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
                  <span className="text-[11px] font-semibold text-[#9c9a97]">
                    ({game.black_rating})
                  </span>
                )}
              </div>
              <div className="my-2.5">
                <PlayerAvatar
                  username={game.black_username}
                  avatarUrl={game.black_avatar}
                  size="lg"
                  isWinner={blackWon}
                />
              </div>
              <div className="min-w-[84px] rounded-lg bg-[#1a1816] px-4 py-1.5 text-center text-xl font-black tracking-tight text-white ring-1 ring-white/15 shadow-sm">
                {analysis.black_accuracy.toFixed(1)}
              </div>
            </div>
          </div>

          <div className="mt-2.5 text-center text-[11px] font-bold uppercase tracking-wider text-[#9c9a97]">
            Genauigkeit
          </div>
        </section>

        {/* Move Classifications Table (Collapsed 6 -> Expanded 10) */}
        <section className="overflow-hidden rounded-xl bg-[#262421] ring-1 ring-white/5">
          <div className="divide-y divide-white/5 px-3.5">
            {visibleClassifications.map((meta) => {
              const whiteCount = analysis.summary_counts.white[meta.key] ?? 0;
              const blackCount = analysis.summary_counts.black[meta.key] ?? 0;

              return (
                <div
                  key={meta.key}
                  className="grid grid-cols-[1fr_44px_38px_44px] items-center py-2.5 text-sm"
                >
                  <span className="font-bold text-[#d9d7d4]">{meta.label}</span>
                  <span
                    style={{ color: whiteCount > 0 ? meta.color : '#6e6c69' }}
                    className="text-center font-black tabular-nums"
                  >
                    {whiteCount}
                  </span>
                  <div className="flex justify-center">
                    <ClassificationBadge classification={meta.key} size="md" />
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
            className="flex w-full items-center justify-center gap-1.5 border-t border-white/10 bg-[#211f1c] py-2 text-xs font-bold text-[#bababa] hover:text-white active:bg-[#1a1816]"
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
        <section className="rounded-xl bg-[#262421] px-4 py-3.5 ring-1 ring-white/5">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            <div className="flex justify-end">
              <span className="min-w-[74px] rounded-lg bg-white px-3 py-1.5 text-center text-lg font-black text-[#262421]">
                {analysis.white_est_elo}
              </span>
            </div>
            <div className="text-center">
              <div className="text-xs font-extrabold text-white">Spielbewertung</div>
              <div className="text-[10px] font-semibold text-[#9c9a97]">Geschätzte ELO</div>
            </div>
            <div className="flex justify-start">
              <span className="min-w-[74px] rounded-lg bg-[#1a1816] px-3 py-1.5 text-center text-lg font-black text-white ring-1 ring-white/15">
                {analysis.black_est_elo}
              </span>
            </div>
          </div>
        </section>

        {/* Extended Phase Statistics (Eröffnung, Taktiken, Strategie, Endspiel) */}
        <section className="overflow-hidden rounded-xl bg-[#262421] ring-1 ring-white/5">
          <div className="border-b border-white/5 bg-[#211f1c] px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-[#9c9a97]">
            Phasen-Bewertung
          </div>
          <div className="divide-y divide-white/5 px-4">
            {analysis.phase_ratings.map((entry) => (
              <div
                key={entry.phase}
                className="grid grid-cols-[1fr_56px_56px] items-center py-2.5"
              >
                <span className="text-sm font-bold text-[#e5e5e5]">{entry.label}</span>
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

        {/* Optional Re-analyze link if user changed preset */}
        {onReanalyze && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              disabled={reanalyzing}
              onClick={onReanalyze}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#9c9a97] hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
              Mit aktuellem Engine-Preset neu analysieren ({analysis.analysis_preset})
            </button>
          </div>
        )}
      </main>

      {/* Sticky Bottom CTA */}
      <footer className="fixed bottom-0 left-1/2 z-30 w-full max-w-[520px] -translate-x-1/2 border-t border-white/10 bg-[#262421]/95 px-3.5 pt-2.5 backdrop-blur-sm safe-bottom">
        <button
          type="button"
          onClick={() => onStartReview(1)}
          className="btn-chess-primary w-full rounded-xl py-3.5 text-base tracking-tight shadow-lg"
        >
          Partieanalyse starten
        </button>
      </footer>
    </div>
  );
}

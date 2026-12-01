'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Cpu, ArrowLeft } from 'lucide-react';
import type {
  GameAnalysis,
  GameRecord,
  OpeningStats,
  UserSettings,
} from '@/types/chess';
import {
  analyzeGameWithStockfish,
  type AnalysisProgress,
} from '@/lib/game-analyzer';
import { ReviewSummaryScreen } from '@/components/ReviewSummaryScreen';
import { MoveReviewScreen } from '@/components/MoveReviewScreen';
import { SettingsModal } from '@/components/SettingsModal';

interface ReviewContainerProps {
  game: GameRecord & { white_avatar: string | null; black_avatar: string | null };
  initialAnalysis: GameAnalysis | null;
  initialSettings: UserSettings;
  initialOpeningStats: OpeningStats | null;
  storageMode: 'supabase' | 'local';
  pinEnabled: boolean;
}

export function ReviewContainer({
  game,
  initialAnalysis,
  initialSettings,
  initialOpeningStats,
  storageMode,
  pinEnabled,
}: ReviewContainerProps) {
  const router = useRouter();
  const [settings, setSettings] = useState<UserSettings>(initialSettings);
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(initialAnalysis);
  const [openingStats, setOpeningStats] = useState<OpeningStats | null>(initialOpeningStats);

  const [view, setView] = useState<'summary' | 'moves'>('summary');
  const [selectedPly, setSelectedPly] = useState<number>(1);
  const [startInFreeMode, setStartInFreeMode] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [analyzing, setAnalyzing] = useState(!initialAnalysis);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runAnalysis = useCallback(
    async (presetOverride?: UserSettings['analysis_preset']) => {
      setAnalyzing(true);
      setError(null);
      setProgress({
        completedPlies: 0,
        totalPlies: 1,
        percent: 2,
        phaseLabel: 'Lade Stockfish WASM…',
      });

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const result = await analyzeGameWithStockfish(
          game,
          presetOverride ?? settings.analysis_preset,
          {
            onProgress: (p) => setProgress(p),
            signal: controller.signal,
            persist: true,
          }
        );
        setAnalysis(result);

        // Refresh opening stats now that book moves are resolved
        const detailRes = await fetch(`/api/games/${encodeURIComponent(game.id)}`);
        if (detailRes.ok) {
          const detailData = (await detailRes.json()) as {
            openingStats?: OpeningStats | null;
          };
          if (detailData.openingStats !== undefined) {
            setOpeningStats(detailData.openingStats);
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Analyse fehlgeschlagen.');
        }
      } finally {
        setAnalyzing(false);
        setProgress(null);
        abortRef.current = null;
      }
    },
    [game, settings.analysis_preset]
  );

  // Auto-run analysis if someone navigated directly to an unanalyzed game URL
  const autoTriggeredRef = useRef(false);
  useEffect(() => {
    if (!initialAnalysis && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void runAnalysis();
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [initialAnalysis, runAnalysis]);

  if (!analysis || analyzing) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#312e2b] px-6 text-center">
        <div className="w-full max-w-xs rounded-2xl bg-[#262421] p-6 ring-1 ring-white/10 shadow-xl">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#81b64c]/20 ring-1 ring-[#81b64c]/40">
            <Cpu className={`h-7 w-7 text-[#81b64c] ${analyzing ? 'animate-pulse' : ''}`} />
          </div>
          <h1 className="text-lg font-extrabold text-white">Stockfish analysiert…</h1>
          <p className="mt-1 text-xs text-[#bababa]">
            {game.white_username} vs. {game.black_username}
          </p>

          {progress && (
            <div className="mt-5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#d4d2cf]">{progress.phaseLabel}</span>
                <span className="font-black text-[#81b64c]">{progress.percent} %</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#312e2b]">
                <div
                  className="h-full rounded-full bg-[#81b64c] transition-all duration-200"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 space-y-3">
              <p className="rounded-lg bg-[#ca3431]/20 p-2.5 text-xs font-semibold text-[#ff7769]">
                {error}
              </p>
              <button
                type="button"
                onClick={() => void runAnalysis()}
                className="btn-chess-primary w-full rounded-xl py-2.5 text-sm"
              >
                Erneut versuchen
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              router.push('/');
            }}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#9c9a97] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Zurück zur Partieliste
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {view === 'summary' ? (
        <ReviewSummaryScreen
          game={game}
          analysis={analysis}
          chessUsername={settings.chess_username}
          onClose={() => router.push('/')}
          onStartReview={(startPly = 1) => {
            setSelectedPly(startPly);
            setStartInFreeMode(false);
            setView('moves');
          }}
          onOpenFreeAnalysis={() => {
            setSelectedPly(Math.max(1, analysis.moves_data.length));
            setStartInFreeMode(true);
            setView('moves');
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onReanalyze={() => void runAnalysis(settings.analysis_preset)}
          reanalyzing={analyzing}
        />
      ) : (
        <MoveReviewScreen
          game={game}
          analysis={analysis}
          settings={settings}
          openingStats={openingStats}
          initialPly={selectedPly}
          initialFreeAnalysis={startInFreeMode}
          onBackToSummary={() => {
            setStartInFreeMode(false);
            setView('summary');
          }}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        storageMode={storageMode}
        pinEnabled={pinEnabled}
        onSaved={(updated) => {
          setSettings(updated);
        }}
      />
    </>
  );
}

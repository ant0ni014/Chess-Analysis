'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Cpu, ArrowLeft, AlertCircle } from 'lucide-react';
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
import {
  DEFAULT_CLIENT_SETTINGS,
  getClientAnalysis,
  getClientGame,
  getClientOpeningStats,
  getClientSettings,
  saveClientAnalysis,
} from '@/lib/client-store';
import { ReviewSummaryScreen } from '@/components/ReviewSummaryScreen';
import { MoveReviewScreen } from '@/components/MoveReviewScreen';
import { SettingsModal } from '@/components/SettingsModal';

interface ReviewContainerProps {
  gameId: string;
  initialGame: (GameRecord & { white_avatar: string | null; black_avatar: string | null }) | null;
  initialAnalysis: GameAnalysis | null;
  initialSettings: UserSettings | null;
  initialOpeningStats: OpeningStats | null;
  storageMode: 'supabase' | 'local';
  pinEnabled: boolean;
}

export function ReviewContainer({
  gameId,
  initialGame,
  initialAnalysis,
  initialSettings,
  initialOpeningStats,
  storageMode,
  pinEnabled,
}: ReviewContainerProps) {
  const router = useRouter();
  const [hydrating, setHydrating] = useState(!initialGame);
  const [game, setGame] = useState(initialGame);
  const [settings, setSettings] = useState<UserSettings>(
    initialSettings ?? DEFAULT_CLIENT_SETTINGS
  );
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(initialAnalysis);
  const [openingStats, setOpeningStats] = useState<OpeningStats | null>(initialOpeningStats);

  const [view, setView] = useState<'summary' | 'moves'>('summary');
  const [selectedPly, setSelectedPly] = useState<number>(1);
  const [startInFreeMode, setStartInFreeMode] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Hydrate game, analysis, settings & opening stats from browser IndexedDB
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      const [localSettings, localGame, localAnalysis] = await Promise.all([
        getClientSettings(),
        initialGame ? Promise.resolve(initialGame) : getClientGame(gameId),
        initialAnalysis ? Promise.resolve(initialAnalysis) : getClientAnalysis(gameId),
      ]);

      if (cancelled) return;

      const resolvedSettings =
        localSettings.chess_username ? localSettings : (initialSettings ?? localSettings);
      setSettings(resolvedSettings);

      if (localGame) {
        setGame(localGame);
        const resolvedAnalysis = localAnalysis ?? initialAnalysis;
        if (resolvedAnalysis) {
          setAnalysis(resolvedAnalysis);
        }
        if (!initialOpeningStats) {
          const lastBook = resolvedAnalysis?.moves_data
            ? [...resolvedAnalysis.moves_data]
                .reverse()
                .find((m) => m.classification === 'book' && m.openingName)
            : null;
          const stats = await getClientOpeningStats(
            resolvedSettings.chess_username,
            lastBook?.openingEco ?? localGame.opening_eco,
            lastBook?.openingName ?? localGame.opening_name
          );
          if (!cancelled) setOpeningStats(stats);
        }
      }

      if (!cancelled) setHydrating(false);
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [gameId, initialAnalysis, initialGame, initialOpeningStats, initialSettings]);

  const runAnalysis = useCallback(
    async (
      targetGame: GameRecord & { white_avatar: string | null; black_avatar: string | null },
      presetOverride?: UserSettings['analysis_preset']
    ) => {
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
          targetGame,
          presetOverride ?? settings.analysis_preset,
          {
            onProgress: (p) => setProgress(p),
            signal: controller.signal,
            persist: storageMode === 'supabase',
          }
        );

        await saveClientAnalysis(result);
        setAnalysis(result);

        // Compute opening stats locally
        const lastBook = [...result.moves_data]
          .reverse()
          .find((m) => m.classification === 'book' && m.openingName);
        const stats = await getClientOpeningStats(
          settings.chess_username,
          lastBook?.openingEco ?? targetGame.opening_eco,
          lastBook?.openingName ?? targetGame.opening_name
        );
        setOpeningStats(stats);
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
    [settings.analysis_preset, settings.chess_username, storageMode]
  );

  // Auto-run analysis once hydrated if the game has no saved analysis yet
  const autoTriggeredRef = useRef(false);
  useEffect(() => {
    if (!hydrating && game && !analysis && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void runAnalysis(game);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [hydrating, game, analysis, runAnalysis]);

  if (hydrating) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#0f0f11]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#81b64c] border-t-transparent" />
      </div>
    );
  }

  if (!game) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0f0f11] px-6 text-center">
        <div className="w-full max-w-sm rounded-2xl bg-[#1c1c1e] p-6 ring-1 ring-white/[0.08] shadow-xl">
          <AlertCircle className="mx-auto mb-3 h-10 w-10 text-[#e6912c]" />
          <h1 className="text-lg font-extrabold text-white">Partie nicht gefunden</h1>
          <p className="mt-1.5 text-xs text-[#a1a1a6]">
            Diese Partie ist in diesem Browser noch nicht gespeichert. Synchronisiere deine Partien auf der Startseite und öffne sie erneut.
          </p>
          <button
            type="button"
            onClick={() => router.push('/')}
            className="btn-chess-primary mt-5 w-full rounded-xl py-2.5 text-sm"
          >
            Zur Startseite
          </button>
        </div>
      </div>
    );
  }

  if (!analysis || analyzing) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0f0f11] px-6 text-center">
        <div className="w-full max-w-xs rounded-2xl bg-[#1c1c1e] p-6 ring-1 ring-white/[0.08] shadow-xl">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#81b64c]/20 ring-1 ring-[#81b64c]/40">
            <Cpu className={`h-7 w-7 text-[#81b64c] ${analyzing ? 'animate-pulse' : ''}`} />
          </div>
          <h1 className="text-lg font-extrabold text-white">Stockfish analysiert…</h1>
          <p className="mt-1 text-xs text-[#a1a1a6]">
            {game.white_username} vs. {game.black_username}
          </p>

          {progress && (
            <div className="mt-5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#d4d2cf]">{progress.phaseLabel}</span>
                <span className="font-black text-[#81b64c]">{progress.percent} %</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0f0f11]">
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
                onClick={() => void runAnalysis(game)}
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
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#8e8e93] hover:text-white"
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
          onReanalyze={() => void runAnalysis(game, settings.analysis_preset)}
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

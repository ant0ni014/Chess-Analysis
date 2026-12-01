'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  RefreshCw,
  Settings,
  Upload,
  Zap,
  Flame,
  Clock,
  Sun,
  Sparkles,
  CheckCircle2,
  X,
  Database,
  ChevronRight,
} from 'lucide-react';
import type { GameListItem, UserSettings } from '@/types/chess';
import { analyzeGameWithStockfish, type AnalysisProgress } from '@/lib/game-analyzer';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import { SettingsModal } from '@/components/SettingsModal';
import { ImportGameModal } from '@/components/ImportGameModal';

interface HomeClientProps {
  initialSettings: UserSettings;
  initialGames: GameListItem[];
  initialStorageMode: 'supabase' | 'local';
  initialPinEnabled: boolean;
}

type OutcomeType = 'win' | 'loss' | 'draw';

function getOutcome(result: string): OutcomeType {
  const r = (result || '').toLowerCase();
  if (r === 'win') return 'win';
  if (
    [
      'agreed',
      'repetition',
      'stalemate',
      'insufficient',
      '50move',
      'timevsinsufficient',
      'draw',
    ].includes(r)
  ) {
    return 'draw';
  }
  return 'loss';
}

function formatGameDate(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'Gerade eben';
    if (diffMins < 60) return `vor ${diffMins} Min.`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24 && d.getDate() === now.getDate()) {
      return `Heute, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
    }
    return d.toLocaleDateString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function TimeControlIcon({ timeClass }: { timeClass: string }) {
  switch ((timeClass || '').toLowerCase()) {
    case 'bullet':
      return <Flame className="h-3.5 w-3.5 text-[#f0a500]" aria-label="Bullet" />;
    case 'blitz':
      return <Zap className="h-3.5 w-3.5 text-[#f7c631]" aria-label="Blitz" />;
    case 'rapid':
      return <Clock className="h-3.5 w-3.5 text-[#81b64c]" aria-label="Rapid" />;
    default:
      return <Sun className="h-3.5 w-3.5 text-[#e6912c]" aria-label="Daily" />;
  }
}

function timeClassLabel(timeClass: string): string {
  switch ((timeClass || '').toLowerCase()) {
    case 'bullet':
      return 'Bullet';
    case 'blitz':
      return 'Blitz';
    case 'rapid':
      return 'Rapid';
    case 'daily':
      return 'Täglich';
    default:
      return timeClass || 'Partie';
  }
}

export function HomeClient({
  initialSettings,
  initialGames,
  initialStorageMode,
  initialPinEnabled,
}: HomeClientProps) {
  const router = useRouter();
  const [settings, setSettings] = useState<UserSettings>(initialSettings);
  const [games, setGames] = useState<GameListItem[]>(initialGames);
  const [storageMode, setStorageMode] = useState<'supabase' | 'local'>(initialStorageMode);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [newGamesBanner, setNewGamesBanner] = useState<number>(0);

  const [filter, setFilter] = useState<'all' | 'analyzed' | 'pending'>('all');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // Active Stockfish analysis state
  const [analyzingGameId, setAnalyzingGameId] = useState<string | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgress | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Pull-to-refresh touch tracking
  const touchStartYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);

  const syncGames = useCallback(
    async (usernameOverride?: string, silent = false) => {
      if (syncing) return;
      if (!silent) setSyncing(true);
      setSyncError(null);
      try {
        const res = await fetch('/api/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: usernameOverride ?? settings.chess_username,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          games?: GameListItem[];
          newGamesCount?: number;
          storageMode?: 'supabase' | 'local';
          error?: string;
        };

        if (!res.ok) {
          throw new Error(data.error || 'Sync fehlgeschlagen.');
        }

        if (data.games) setGames(data.games);
        if (data.storageMode) setStorageMode(data.storageMode);
        if (typeof data.newGamesCount === 'number' && data.newGamesCount > 0) {
          setNewGamesBanner(data.newGamesCount);
          setTimeout(() => setNewGamesBanner(0), 5000);
        }
        setLastSyncedAt(new Date());
      } catch (err) {
        if (!silent) {
          setSyncError(err instanceof Error ? err.message : 'Sync-Fehler.');
        }
      } finally {
        setSyncing(false);
      }
    },
    [settings.chess_username, syncing]
  );

  // Auto-sync once on initial mount
  const didInitialSyncRef = useRef(false);
  useEffect(() => {
    if (didInitialSyncRef.current) return;
    didInitialSyncRef.current = true;
    void syncGames(initialSettings.chess_username, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Optional 30s Live-Polling (pauses automatically when tab is hidden via visibilityState)
  useEffect(() => {
    if (!settings.auto_poll) return;

    const tick = () => {
      if (document.visibilityState === 'visible' && !analyzingGameId) {
        void syncGames(settings.chess_username, true);
      }
    };

    const interval = setInterval(tick, 30_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !analyzingGameId) {
        void syncGames(settings.chess_username, true);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [settings.auto_poll, settings.chess_username, analyzingGameId, syncGames]);

  async function handleAnalyzeGame(game: GameListItem) {
    if (analyzingGameId) return;
    setAnalyzingGameId(game.id);
    setAnalysisError(null);
    setAnalysisProgress({
      completedPlies: 0,
      totalPlies: 1,
      percent: 2,
      phaseLabel: 'Lade Stockfish WASM…',
    });

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await analyzeGameWithStockfish(game, settings.analysis_preset, {
        onProgress: (prog) => setAnalysisProgress(prog),
        signal: controller.signal,
        persist: true,
      });

      // Update local list state immediately
      setGames((prev) =>
        prev.map((g) =>
          g.id === game.id
            ? {
                ...g,
                analysis_summary: {
                  analysis_preset: result.analysis_preset,
                  white_accuracy: result.white_accuracy,
                  black_accuracy: result.black_accuracy,
                  white_est_elo: result.white_est_elo,
                  black_est_elo: result.black_est_elo,
                  analyzed_at: result.analyzed_at,
                },
              }
            : g
        )
      );

      router.push(`/review/${encodeURIComponent(game.id)}`);
    } catch (err) {
      if (!controller.signal.aborted) {
        setAnalysisError(
          err instanceof Error ? err.message : 'Stockfish-Analyse fehlgeschlagen.'
        );
      }
    } finally {
      setAnalyzingGameId(null);
      setAnalysisProgress(null);
      abortControllerRef.current = null;
    }
  }

  function handleCancelAnalysis() {
    abortControllerRef.current?.abort();
  }

  const lowerUser = settings.chess_username.trim().toLowerCase();

  const filteredGames = games.filter((g) => {
    if (filter === 'analyzed') return g.analysis_summary !== null;
    if (filter === 'pending') return g.analysis_summary === null;
    return true;
  });

  const analyzedCount = games.filter((g) => g.analysis_summary !== null).length;

  return (
    <div
      className="flex min-h-[100dvh] flex-col bg-[#312e2b]"
      onTouchStart={(e) => {
        if (window.scrollY <= 2) {
          touchStartYRef.current = e.touches[0].clientY;
        }
      }}
      onTouchMove={(e) => {
        if (touchStartYRef.current !== null && window.scrollY <= 2) {
          const dy = e.touches[0].clientY - touchStartYRef.current;
          if (dy > 0 && dy < 110) {
            setPullDistance(dy);
          }
        }
      }}
      onTouchEnd={() => {
        if (pullDistance > 65 && !syncing) {
          void syncGames();
        }
        touchStartYRef.current = null;
        setPullDistance(0);
      }}
    >
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#262421] px-3.5 py-2.5 safe-top">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#81b64c]/20 ring-1 ring-[#81b64c]/40">
              <Sparkles className="h-5 w-5 text-[#81b64c]" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-extrabold leading-tight text-white">
                Game Review
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] text-[#bababa]">
                <span className="truncate font-semibold text-[#d9d7d4]">
                  {settings.chess_username}
                </span>
                {settings.auto_poll && (
                  <span
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-[#81b64c]"
                    title="Live-Polling aktiv (alle 30 Sek.)"
                  >
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#81b64c] opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-[#81b64c]" />
                    </span>
                    Live
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              title="PGN oder URL importieren"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
            >
              <Upload className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void syncGames()}
              disabled={syncing}
              title="Jetzt mit Chess.com synchronisieren"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin text-[#81b64c]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="Einstellungen"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Pull-to-refresh visual indicator */}
        {pullDistance > 16 && (
          <div className="mt-1.5 flex items-center justify-center text-[11px] font-semibold text-[#81b64c]">
            {pullDistance > 65 ? 'Loslassen zum Aktualisieren…' : 'Nach unten ziehen für Sync'}
          </div>
        )}
      </header>

      {/* Subtle status banners */}
      <div className="px-3 pt-2.5 space-y-2">
        {storageMode === 'local' && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#211f1c] px-3 py-2 text-[11px] text-[#bababa] ring-1 ring-white/5">
            <div className="flex items-center gap-2 min-w-0">
              <Database className="h-3.5 w-3.5 shrink-0 text-[#f7c631]" />
              <span className="truncate">
                Lokal-Modus aktiv — Supabase-Keys später einfach in{' '}
                <code className="text-white">.env.local</code> eintragen.
              </span>
            </div>
          </div>
        )}

        {newGamesBanner > 0 && (
          <div className="flex items-center gap-2 rounded-xl bg-[#81b64c]/20 px-3 py-2 text-xs font-bold text-[#c7eb9b] ring-1 ring-[#81b64c]/40">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#81b64c]" />
            <span>
              {newGamesBanner} neue {newGamesBanner === 1 ? 'Partie' : 'Partien'} von Chess.com
              geladen!
            </span>
          </div>
        )}

        {syncError && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#ca3431]/20 px-3 py-2 text-xs font-semibold text-[#ff7769] ring-1 ring-[#ca3431]/40">
            <span>{syncError}</span>
            <button type="button" onClick={() => setSyncError(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {analysisError && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#ca3431]/20 px-3 py-2 text-xs font-semibold text-[#ff7769] ring-1 ring-[#ca3431]/40">
            <span>{analysisError}</span>
            <button type="button" onClick={() => setAnalysisError(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Filter Bar + Sync Meta */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1 rounded-xl bg-[#262421] p-1">
            {(
              [
                ['all', `Alle (${games.length})`],
                ['analyzed', `Analysiert (${analyzedCount})`],
                ['pending', `Offen (${games.length - analyzedCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  filter === key
                    ? 'bg-[#3c3934] text-white'
                    : 'text-[#9c9a97] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {lastSyncedAt && (
            <span className="text-[10px] font-medium text-[#8b8987]">
              Sync {lastSyncedAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>
      </div>

      {/* Games List */}
      <main className="flex-1 px-3 py-2.5 pb-8 safe-bottom space-y-2">
        {syncing && games.length === 0 ? (
          <div className="space-y-2 pt-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-[74px] animate-pulse rounded-xl bg-[#262421] ring-1 ring-white/5"
              />
            ))}
          </div>
        ) : filteredGames.length === 0 ? (
          <div className="mt-10 flex flex-col items-center rounded-2xl bg-[#262421] p-6 text-center ring-1 ring-white/5">
            <Sparkles className="mb-3 h-10 w-10 text-[#81b64c]" />
            <h2 className="text-base font-extrabold text-white">Keine Partien gefunden</h2>
            <p className="mt-1 text-xs text-[#bababa]">
              {games.length === 0
                ? `Für „${settings.chess_username}“ wurden in den letzten 2 Monatsarchiven keine Standard-Schachpartien gefunden.`
                : 'In diesem Filter gibt es aktuell keine Partien.'}
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => void syncGames()}
                className="btn-chess-primary rounded-xl px-4 py-2 text-xs"
              >
                Neu laden
              </button>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="btn-chess-dark rounded-xl px-4 py-2 text-xs"
              >
                PGN importieren
              </button>
            </div>
          </div>
        ) : (
          filteredGames.map((game) => {
            const isWhite = game.white_username.toLowerCase() === lowerUser;
            const oppName = isWhite ? game.black_username : game.white_username;
            const oppRating = isWhite ? game.black_rating : game.white_rating;
            const oppAvatar = isWhite ? game.black_avatar : game.white_avatar;
            const ownResult = isWhite ? game.white_result : game.black_result;
            const outcome = getOutcome(ownResult);
            const ownAccuracy = game.analysis_summary
              ? isWhite
                ? game.analysis_summary.white_accuracy
                : game.analysis_summary.black_accuracy
              : null;

            const isThisAnalyzing = analyzingGameId === game.id;

            const outcomeBadge =
              outcome === 'win'
                ? { text: 'Sieg', cls: 'bg-[#81b64c]/20 text-[#9ce05a] ring-[#81b64c]/40' }
                : outcome === 'loss'
                  ? { text: 'Niederlage', cls: 'bg-[#ca3431]/20 text-[#ff7769] ring-[#ca3431]/40' }
                  : { text: 'Remis', cls: 'bg-white/10 text-[#d4d2cf] ring-white/15' };

            return (
              <div
                key={game.id}
                onClick={() => {
                  if (game.analysis_summary && !analyzingGameId) {
                    router.push(`/review/${encodeURIComponent(game.id)}`);
                  }
                }}
                className={`rounded-xl bg-[#262421] p-3 ring-1 ring-white/5 transition-colors ${
                  game.analysis_summary
                    ? 'cursor-pointer hover:bg-[#2c2926] active:bg-[#211f1c]'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2.5">
                  {/* Left: Opponent Avatar + Details */}
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative">
                      <PlayerAvatar username={oppName} avatarUrl={oppAvatar} size="sm" />
                      {/* Own piece color indicator dot */}
                      <span
                        title={isWhite ? 'Du hast mit Weiß gespielt' : 'Du hast mit Schwarz gespielt'}
                        className={`absolute -right-1 -bottom-1 h-3.5 w-3.5 rounded-[4px] border border-[#262421] shadow ${
                          isWhite ? 'bg-[#f5f5f5]' : 'bg-[#1a1917] ring-1 ring-white/40'
                        }`}
                      />
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-extrabold text-white">
                          {oppName}
                        </span>
                        {oppRating && (
                          <span className="shrink-0 text-xs font-semibold text-[#9c9a97]">
                            ({oppRating})
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#9c9a97]">
                        <span className="inline-flex items-center gap-1 font-semibold text-[#d4d2cf]">
                          <TimeControlIcon timeClass={game.time_class} />
                          {timeClassLabel(game.time_class)}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.2 text-[10px] font-bold ring-1 ${outcomeBadge.cls}`}
                        >
                          {outcomeBadge.text}
                        </span>
                        <span>{formatGameDate(game.end_time)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Right: Analyzed accuracy pill OR Analyze CTA */}
                  <div className="shrink-0">
                    {ownAccuracy !== null ? (
                      <div className="flex items-center gap-1">
                        <div className="flex flex-col items-end">
                          <span className="rounded-lg bg-[#3c3934] px-2.5 py-1 text-xs font-extrabold text-white ring-1 ring-[#81b64c]/40">
                            {ownAccuracy.toFixed(1)} %
                          </span>
                          <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-wide text-[#81b64c]">
                            Review
                          </span>
                        </div>
                        <ChevronRight className="h-4 w-4 text-[#7c7975]" />
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(analyzingGameId)}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleAnalyzeGame(game);
                        }}
                        className="btn-chess-primary rounded-lg px-3 py-1.5 text-xs"
                      >
                        {isThisAnalyzing ? 'Läuft…' : 'Analysieren'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Stockfish Progress Bar when analyzing this game */}
                {isThisAnalyzing && analysisProgress && (
                  <div className="mt-3 rounded-lg bg-[#211f1c] p-2.5 ring-1 ring-[#81b64c]/30">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-white">{analysisProgress.phaseLabel}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-[#81b64c]">
                          {analysisProgress.percent} %
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCancelAnalysis();
                          }}
                          className="rounded px-1.5 py-0.5 text-[10px] font-bold text-[#bababa] hover:bg-white/10 hover:text-white"
                        >
                          Abbruch
                        </button>
                      </div>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#312e2b]">
                      <div
                        className="h-full rounded-full bg-[#81b64c] transition-all duration-200"
                        style={{ width: `${analysisProgress.percent}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </main>

      {/* Modals */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        storageMode={storageMode}
        pinEnabled={initialPinEnabled}
        onSaved={(updated, usernameChanged) => {
          setSettings(updated);
          if (usernameChanged) {
            void syncGames(updated.chess_username, false);
          }
        }}
      />

      <ImportGameModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(_game, updatedGames) => {
          setGames(updatedGames);
        }}
      />
    </div>
  );
}

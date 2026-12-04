'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  RefreshCw,
  Settings,
  Upload,
  Zap,
  Flame,
  Clock,
  Sun,
  CheckCircle2,
  X,
  ChevronRight,
  User,
  ArrowRightLeft,
  Trophy,
  BookOpen,
  BarChart3,
} from 'lucide-react';
import type { GameListItem, UserSettings } from '@/types/chess';
import type { PlayerAllTimeStats } from '@/app/api/stats/route';
import { analyzeGameWithStockfish, type AnalysisProgress } from '@/lib/game-analyzer';
import {
  DEFAULT_CLIENT_SETTINGS,
  getClientSettings,
  getRecentUsernames,
  listClientGamesWithAnalysis,
  saveClientAnalysis,
  saveClientSettings,
  upsertClientGames,
} from '@/lib/client-store';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import { SettingsModal } from '@/components/SettingsModal';
import { ImportGameModal } from '@/components/ImportGameModal';
import { MiniBoardPreview, parseGamePreview } from '@/components/MiniBoardPreview';

interface HomeClientProps {
  initialSettings: UserSettings | null;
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

function formatGameTimeOnly(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getDayGroupInfo(iso: string): { key: string; label: string } {
  try {
    const d = new Date(iso);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const gameDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((todayStart - gameDayStart) / 86_400_000);

    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

    if (diffDays === 0) return { key, label: 'Heute' };
    if (diffDays === 1) return { key, label: 'Gestern' };

    const sameYear = d.getFullYear() === now.getFullYear();
    const label = d.toLocaleDateString('de-DE', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' }),
    });
    return { key, label };
  } catch {
    return { key: 'unknown', label: 'Weitere Partien' };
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
  const [hydrating, setHydrating] = useState(true);
  const [settings, setSettings] = useState<UserSettings>(
    initialSettings ?? DEFAULT_CLIENT_SETTINGS
  );
  const [games, setGames] = useState<GameListItem[]>(initialGames);
  const [recentUsers, setRecentUsers] = useState<string[]>([]);
  const [storageMode, setStorageMode] = useState<'supabase' | 'local'>(initialStorageMode);
  const [allTimeStats, setAllTimeStats] = useState<PlayerAllTimeStats | null>(null);

  // Quick Username Login / Switcher
  const [loginInput, setLoginInput] = useState('');
  const [accountModalOpen, setAccountModalOpen] = useState(false);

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

  const fetchAllTimeStats = useCallback(async (username: string) => {
    const clean = username.trim();
    if (!clean) return;
    try {
      const res = await fetch(`/api/stats?username=${encodeURIComponent(clean)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { stats?: PlayerAllTimeStats };
      if (data.stats) setAllTimeStats(data.stats);
    } catch {
      // non-fatal
    }
  }, []);

  const syncGames = useCallback(
    async (usernameOverride?: string, silent = false) => {
      const targetUser = (usernameOverride ?? settings.chess_username).trim();
      if (!targetUser || syncing) return;

      if (!silent) setSyncing(true);
      setSyncError(null);
      try {
        const res = await fetch('/api/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: targetUser }),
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

        const fetched = data.games ?? [];
        const newlyInsertedLocal = await upsertClientGames(fetched);
        const mergedLocal = await listClientGamesWithAnalysis(targetUser);

        setGames(mergedLocal);
        if (data.storageMode) setStorageMode(data.storageMode);

        const bannerCount =
          data.storageMode === 'supabase'
            ? (data.newGamesCount ?? 0)
            : newlyInsertedLocal;
        if (bannerCount > 0 && !silent) {
          setNewGamesBanner(bannerCount);
          setTimeout(() => setNewGamesBanner(0), 4500);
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

  // Hydrate active profile & local games from browser IndexedDB on mount
  const didHydrateRef = useRef(false);
  useEffect(() => {
    if (didHydrateRef.current) return;
    didHydrateRef.current = true;

    void (async () => {
      const [localSettings, recent] = await Promise.all([
        getClientSettings(),
        getRecentUsernames(),
      ]);

      const activeUser =
        localSettings.chess_username || initialSettings?.chess_username || '';
      const resolvedSettings: UserSettings = {
        ...localSettings,
        chess_username: activeUser,
      };

      setSettings(resolvedSettings);
      setRecentUsers(recent);

      if (activeUser) {
        const localGames = await listClientGamesWithAnalysis(activeUser);
        if (localGames.length > 0) {
          setGames(localGames);
        } else if (initialGames.length > 0) {
          await upsertClientGames(initialGames);
          setGames(await listClientGamesWithAnalysis(activeUser));
        }
        setHydrating(false);
        void fetchAllTimeStats(activeUser);
        void syncGames(activeUser, false);
      } else {
        setHydrating(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Optional 30s Live-Polling (pauses when tab is hidden or analyzing)
  useEffect(() => {
    if (!settings.auto_poll || !settings.chess_username) return;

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

  async function handleSwitchAccount(rawUsername: string) {
    const clean = rawUsername.trim();
    if (!clean) return;

    const updated = await saveClientSettings({ chess_username: clean });
    setSettings(updated);
    setRecentUsers(await getRecentUsernames());
    setAccountModalOpen(false);
    setLoginInput('');
    setSyncError(null);
    setAllTimeStats(null);

    const cachedGames = await listClientGamesWithAnalysis(clean);
    setGames(cachedGames);
    void fetchAllTimeStats(clean);
    void syncGames(clean, false);
  }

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
        persist: storageMode === 'supabase',
      });

      await saveClientAnalysis(result);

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

  // Compute average accuracy across all analyzed games for this user
  const avgAnalyzedAccuracy = useMemo(() => {
    const accs: number[] = [];
    for (const g of games) {
      if (!g.analysis_summary) continue;
      const isW = g.white_username.toLowerCase() === lowerUser;
      accs.push(isW ? g.analysis_summary.white_accuracy : g.analysis_summary.black_accuracy);
    }
    if (accs.length === 0) return null;
    return accs.reduce((a, b) => a + b, 0) / accs.length;
  }, [games, lowerUser]);

  const filteredGames = useMemo(
    () =>
      games.filter((g) => {
        if (filter === 'analyzed') return g.analysis_summary !== null;
        if (filter === 'pending') return g.analysis_summary === null;
        return true;
      }),
    [filter, games]
  );

  // Group filtered games by day with daily W/L/D summary
  const dayGroups = useMemo(() => {
    const groups: Array<{
      key: string;
      label: string;
      wins: number;
      losses: number;
      draws: number;
      games: GameListItem[];
    }> = [];
    const map = new Map<string, (typeof groups)[number]>();

    for (const g of filteredGames) {
      const { key, label } = getDayGroupInfo(g.end_time);
      let group = map.get(key);
      if (!group) {
        group = { key, label, wins: 0, losses: 0, draws: 0, games: [] };
        map.set(key, group);
        groups.push(group);
      }
      group.games.push(g);
      const isW = g.white_username.toLowerCase() === lowerUser;
      const outcome = getOutcome(isW ? g.white_result : g.black_result);
      if (outcome === 'win') group.wins++;
      else if (outcome === 'loss') group.losses++;
      else group.draws++;
    }

    return groups;
  }, [filteredGames, lowerUser]);

  const analyzedCount = games.filter((g) => g.analysis_summary !== null).length;

  // Initial Hydration Spinner
  if (hydrating) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#312e2b]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#81b64c] border-t-transparent" />
      </div>
    );
  }

  // First-time Welcome / Username Login Screen
  if (!settings.chess_username) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#312e2b] px-4 py-10">
        <div className="w-full max-w-md rounded-2xl bg-[#262421] p-6 sm:p-7 ring-1 ring-white/10 shadow-2xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.png"
            alt="Chess Analysis Logo"
            className="mx-auto mb-4 h-16 w-16 rounded-2xl object-cover shadow-lg ring-1 ring-white/15"
          />
          <h1 className="text-center text-xl font-extrabold text-white">
            Chess Analysis
          </h1>
          <p className="mt-1.5 text-center text-xs sm:text-sm text-[#bababa]">
            Gib deinen <strong className="text-white">Chess.com-Benutzernamen</strong> ein, um
            deine Partien direkt mit Stockfish 18 zu analysieren — komplett kostenlos im Browser.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSwitchAccount(loginInput);
            }}
            className="mt-5 space-y-3"
          >
            <div>
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#9c9a97]">
                Chess.com Benutzername
              </label>
              <input
                type="text"
                autoFocus
                value={loginInput}
                onChange={(e) => setLoginInput(e.target.value)}
                placeholder="z. B. antonPN"
                className="w-full rounded-xl bg-[#211f1c] px-3.5 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#81b64c]"
              />
            </div>

            <button
              type="submit"
              disabled={!loginInput.trim()}
              className="btn-chess-primary w-full rounded-xl py-2.5 text-sm"
            >
              Partien laden
            </button>
          </form>

          {recentUsers.length > 0 && (
            <div className="mt-5 border-t border-white/10 pt-4">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#9c9a97]">
                Zuletzt genutzt
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentUsers.map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => void handleSwitchAccount(u)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#312e2b] px-2.5 py-1.5 text-xs font-bold text-white ring-1 ring-white/10 hover:bg-[#3c3934]"
                  >
                    <User className="h-3 w-3 text-[#81b64c]" />
                    {u}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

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
          void fetchAllTimeStats(settings.chess_username);
        }
        touchStartYRef.current = null;
        setPullDistance(0);
      }}
    >
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#262421] safe-top">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-3 py-2 sm:px-5 sm:py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Logo"
              className="h-9 w-9 shrink-0 rounded-xl object-cover shadow ring-1 ring-white/15"
            />
            <div className="min-w-0">
              <h1 className="truncate text-sm sm:text-base font-extrabold leading-tight text-white">
                Chess Analysis
              </h1>
              <button
                type="button"
                onClick={() => {
                  setLoginInput(settings.chess_username);
                  setAccountModalOpen(true);
                }}
                title="Account wechseln"
                className="flex items-center gap-1 text-[11px] text-[#bababa] hover:text-white"
              >
                <span className="truncate max-w-[140px] sm:max-w-[220px] font-semibold text-[#d9d7d4]">
                  {settings.chess_username}
                </span>
                <ArrowRightLeft className="h-2.5 w-2.5 shrink-0 text-[#81b64c]" />
                {settings.auto_poll && (
                  <span
                    className="ml-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#81b64c]"
                    title="Live-Polling aktiv (alle 30 Sek.)"
                  >
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#81b64c] opacity-75" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#81b64c]" />
                    </span>
                    Live
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              title="PGN oder URL importieren"
              className="flex h-8 w-8 sm:h-9 sm:w-auto sm:gap-1.5 sm:px-3 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
            >
              <Upload className="h-4 w-4" />
              <span className="hidden sm:inline text-xs font-bold">Import</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void syncGames();
                void fetchAllTimeStats(settings.chess_username);
              }}
              disabled={syncing}
              title="Jetzt mit Chess.com synchronisieren"
              className="flex h-8 w-8 sm:h-9 sm:w-auto sm:gap-1.5 sm:px-3 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin text-[#81b64c]' : ''}`} />
              <span className="hidden sm:inline text-xs font-bold">Sync</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="Einstellungen"
              className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Pull-to-refresh visual indicator */}
        {pullDistance > 16 && (
          <div className="pb-1.5 flex items-center justify-center text-[11px] font-semibold text-[#81b64c]">
            {pullDistance > 65 ? 'Loslassen zum Aktualisieren…' : 'Nach unten ziehen für Sync'}
          </div>
        )}
      </header>

      {/* Main Single-Column Container (Mobile & Laptop) */}
      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-3 pt-3 sm:px-5 sm:pt-4">
        {/* All-Time Chess.com Stats Strip */}
        {allTimeStats && (
          <section className="mb-3 rounded-2xl bg-[#262421] p-3 sm:p-3.5 ring-1 ring-white/5 shadow-sm">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#bababa]">
                <BarChart3 className="h-3.5 w-3.5 text-[#81b64c]" />
                <span>All-Time Stats · {allTimeStats.username}</span>
              </div>
              {allTimeStats.totalGames > 0 && (
                <div className="flex items-center gap-1.5 text-[11px] font-bold">
                  <span className="text-[#9c9a97]">{allTimeStats.totalGames} Partien</span>
                  <span className="text-white/20">·</span>
                  <span className="text-[#9ce05a]">{allTimeStats.totalWins}S</span>
                  <span className="text-[#ff7769]">{allTimeStats.totalLosses}N</span>
                  <span className="text-[#bababa]">{allTimeStats.totalDraws}R</span>
                  <span className="rounded bg-[#81b64c]/20 px-1.5 py-0.2 text-[10px] font-extrabold text-[#9ce05a]">
                    {allTimeStats.winRate}%
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {allTimeStats.modes.map((m) => (
                <div
                  key={m.key}
                  className="flex items-center justify-between rounded-xl bg-[#211f1c] px-2.5 py-2 ring-1 ring-white/5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <TimeControlIcon timeClass={m.key} />
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-bold text-[#9c9a97]">{m.label}</div>
                      <div className="text-sm sm:text-base font-black leading-tight text-white tabular-nums">
                        {m.rating ?? '—'}
                      </div>
                    </div>
                  </div>
                  {m.bestRating && (
                    <div className="text-right">
                      <div className="text-[9px] font-bold uppercase text-[#7c7975]">Best</div>
                      <div className="text-[11px] font-extrabold text-[#d4d2cf] tabular-nums">
                        {m.bestRating}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {/* Local Analyzed Accuracy / Puzzle Best */}
              <div className="flex items-center justify-between rounded-xl bg-[#211f1c] px-2.5 py-2 ring-1 ring-white/5">
                <div className="flex items-center gap-2 min-w-0">
                  <Trophy className="h-3.5 w-3.5 shrink-0 text-[#d4af37]" />
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-bold text-[#9c9a97]">
                      {avgAnalyzedAccuracy !== null ? 'Ø Genauigkeit' : 'Rätsel Best'}
                    </div>
                    <div className="text-sm sm:text-base font-black leading-tight text-white tabular-nums">
                      {avgAnalyzedAccuracy !== null
                        ? `${avgAnalyzedAccuracy.toFixed(1)} %`
                        : allTimeStats.puzzleBest ?? '—'}
                    </div>
                  </div>
                </div>
                {avgAnalyzedAccuracy !== null && (
                  <div className="text-right">
                    <div className="text-[9px] font-bold uppercase text-[#7c7975]">Reviews</div>
                    <div className="text-[11px] font-extrabold text-[#81b64c] tabular-nums">
                      {analyzedCount}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Status banners */}
        <div className="space-y-2">
          {newGamesBanner > 0 && (
            <div className="flex items-center gap-2 rounded-xl bg-[#81b64c]/20 px-3 py-1.5 text-xs font-bold text-[#c7eb9b] ring-1 ring-[#81b64c]/40">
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
          <div className="flex items-center justify-between gap-2">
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
              <span className="text-[10px] sm:text-xs font-medium text-[#8b8987]">
                Sync {lastSyncedAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
        </div>

        {/* Single-Column Day-Grouped Games List (1 match per row on both Mobile & Laptop) */}
        <main className="flex-1 py-3 pb-10 safe-bottom space-y-4">
          {syncing && games.length === 0 ? (
            <div className="space-y-2 pt-1">
              {[0, 1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-[72px] animate-pulse rounded-xl bg-[#262421] ring-1 ring-white/5"
                />
              ))}
            </div>
          ) : dayGroups.length === 0 ? (
            <div className="mx-auto mt-10 flex max-w-md flex-col items-center rounded-2xl bg-[#262421] p-6 text-center ring-1 ring-white/5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt="Logo"
                className="mb-3 h-12 w-12 rounded-xl object-cover opacity-90"
              />
              <h2 className="text-base font-extrabold text-white">Keine Partien gefunden</h2>
              <p className="mt-1 text-xs text-[#bababa]">
                {games.length === 0
                  ? `Für „${settings.chess_username}“ wurden in den letzten 2 Monatsarchiven keine Standard-Schachpartien gefunden.`
                  : 'In diesem Filter gibt es aktuell keine Partien.'}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void syncGames()}
                  className="btn-chess-primary rounded-xl px-4 py-2 text-xs"
                >
                  Neu laden
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginInput(settings.chess_username);
                    setAccountModalOpen(true);
                  }}
                  className="btn-chess-dark rounded-xl px-4 py-2 text-xs"
                >
                  Account wechseln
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
            dayGroups.map((group) => (
              <section key={group.key} className="space-y-2">
                {/* Day Header Divider */}
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs sm:text-[13px] font-extrabold tracking-tight text-[#e5e5e5]">
                      {group.label}
                    </h2>
                    <span className="rounded-full bg-[#262421] px-2 py-0.5 text-[10px] font-bold text-[#9c9a97] ring-1 ring-white/5">
                      {group.games.length} {group.games.length === 1 ? 'Partie' : 'Partien'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] font-extrabold tabular-nums">
                    {group.wins > 0 && <span className="text-[#9ce05a]">{group.wins}S</span>}
                    {group.losses > 0 && <span className="text-[#ff7769]">{group.losses}N</span>}
                    {group.draws > 0 && <span className="text-[#bababa]">{group.draws}R</span>}
                  </div>
                </div>

                {/* Matches of that day — strictly 1 match per row */}
                <div className="space-y-2">
                  {group.games.map((game) => {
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
                    const oppAccuracy = game.analysis_summary
                      ? isWhite
                        ? game.analysis_summary.black_accuracy
                        : game.analysis_summary.white_accuracy
                      : null;

                    const isThisAnalyzing = analyzingGameId === game.id;
                    const { moveCount } = parseGamePreview(game.id, game.pgn);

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
                        className={`rounded-xl bg-[#262421] px-2.5 py-2 sm:px-3.5 sm:py-2.5 ring-1 ring-white/5 transition-colors ${
                          game.analysis_summary
                            ? 'cursor-pointer hover:bg-[#2c2926] active:bg-[#211f1c]'
                            : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          {/* Left: Mini Board Preview + Opponent Info + Opening Meta */}
                          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
                            <MiniBoardPreview
                              gameId={game.id}
                              pgn={game.pgn}
                              orientation={isWhite ? 'white' : 'black'}
                              className="h-12 w-12 sm:h-14 sm:w-14"
                            />

                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <div className="relative shrink-0">
                                  <PlayerAvatar
                                    username={oppName}
                                    avatarUrl={oppAvatar}
                                    size="xs"
                                  />
                                  <span
                                    title={isWhite ? 'Du warst Weiß' : 'Du warst Schwarz'}
                                    className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-[2px] border border-[#262421] ${
                                      isWhite ? 'bg-[#f5f5f5]' : 'bg-[#1a1917] ring-1 ring-white/40'
                                    }`}
                                  />
                                </div>
                                <span className="truncate text-[13px] sm:text-sm font-extrabold text-white">
                                  {oppName}
                                </span>
                                {oppRating && (
                                  <span className="shrink-0 text-[11px] sm:text-xs font-semibold text-[#9c9a97]">
                                    ({oppRating})
                                  </span>
                                )}
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.2 text-[10px] font-bold ring-1 ${outcomeBadge.cls}`}
                                >
                                  {outcomeBadge.text}
                                </span>
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] sm:text-xs text-[#9c9a97]">
                                <span className="inline-flex items-center gap-1 font-semibold text-[#d4d2cf]">
                                  <TimeControlIcon timeClass={game.time_class} />
                                  {timeClassLabel(game.time_class)}
                                </span>
                                {moveCount > 0 && <span>{moveCount} Züge</span>}
                                <span>{formatGameTimeOnly(game.end_time)}</span>
                                {game.opening_name && (
                                  <span className="hidden sm:inline-flex items-center gap-1 truncate max-w-[260px] text-[#bababa]">
                                    <BookOpen className="h-3 w-3 shrink-0 text-[#a88865]" />
                                    <span className="truncate">{game.opening_name}</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Right: Accuracy / Review Pill OR Analyze CTA */}
                          <div className="shrink-0">
                            {ownAccuracy !== null ? (
                              <div className="flex items-center gap-2">
                                <div className="flex flex-col items-end">
                                  <span className="rounded-lg bg-[#3c3934] px-2.5 py-0.5 text-xs sm:text-sm font-extrabold text-white ring-1 ring-[#81b64c]/40 tabular-nums">
                                    {ownAccuracy.toFixed(1)} %
                                  </span>
                                  {oppAccuracy !== null && (
                                    <span className="mt-0.5 hidden sm:inline text-[10px] font-semibold text-[#9c9a97] tabular-nums">
                                      Gegner {oppAccuracy.toFixed(1)} %
                                    </span>
                                  )}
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
                                className="btn-chess-primary rounded-lg px-3 py-1.5 text-[11px] sm:text-xs"
                              >
                                {isThisAnalyzing ? 'Läuft…' : 'Analysieren'}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Inline Stockfish Progress Bar when analyzing this game */}
                        {isThisAnalyzing && analysisProgress && (
                          <div className="mt-2.5 rounded-lg bg-[#211f1c] p-2 ring-1 ring-[#81b64c]/30">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold text-white">
                                {analysisProgress.phaseLabel}
                              </span>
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
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#312e2b]">
                              <div
                                className="h-full rounded-full bg-[#81b64c] transition-all duration-200"
                                style={{ width: `${analysisProgress.percent}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </main>
      </div>

      {/* Quick Account Switcher Modal */}
      {accountModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-[2px]"
          onClick={() => setAccountModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-[#262421] border border-white/10 p-4 sm:p-5 shadow-2xl safe-bottom"
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2">
                <User className="h-4 w-4 text-[#81b64c]" />
                <h2 className="text-sm sm:text-base font-extrabold text-white">
                  Chess.com Account wechseln
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSwitchAccount(loginInput);
              }}
              className="mt-4 space-y-3"
            >
              <input
                type="text"
                autoFocus
                value={loginInput}
                onChange={(e) => setLoginInput(e.target.value)}
                placeholder="Chess.com Benutzername"
                className="w-full rounded-xl bg-[#211f1c] px-3.5 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#81b64c]"
              />
              <button
                type="submit"
                disabled={!loginInput.trim()}
                className="btn-chess-primary w-full rounded-xl py-2.5 text-sm"
              >
                Verbinden & Partien laden
              </button>
            </form>

            {recentUsers.length > 0 && (
              <div className="mt-4 pt-3 border-t border-white/10">
                <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[#9c9a97]">
                  Schnellwechsel
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recentUsers.map((u) => {
                    const isCurrent = u.toLowerCase() === lowerUser;
                    return (
                      <button
                        key={u}
                        type="button"
                        onClick={() => void handleSwitchAccount(u)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${
                          isCurrent
                            ? 'bg-[#81b64c]/25 text-[#c7eb9b] ring-1 ring-[#81b64c]'
                            : 'bg-[#312e2b] text-white ring-1 ring-white/10 hover:bg-[#3c3934]'
                        }`}
                      >
                        <User className="h-3 w-3" />
                        {u}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        storageMode={storageMode}
        pinEnabled={initialPinEnabled}
        onSaved={(updated, usernameChanged) => {
          setSettings(updated);
          void getRecentUsernames().then(setRecentUsers);
          if (usernameChanged) {
            setAllTimeStats(null);
            void fetchAllTimeStats(updated.chess_username);
            void listClientGamesWithAnalysis(updated.chess_username).then(setGames);
            void syncGames(updated.chess_username, false);
          }
        }}
        onCacheCleared={() => {
          void listClientGamesWithAnalysis(settings.chess_username).then(setGames);
        }}
      />

      <ImportGameModal
        open={importOpen}
        username={settings.chess_username}
        onClose={() => setImportOpen(false)}
        onImported={(importedGame) => {
          if (importedGame) {
            void upsertClientGames([importedGame]).then(async () => {
              setGames(await listClientGamesWithAnalysis(settings.chess_username));
            });
          }
        }}
      />
    </div>
  );
}

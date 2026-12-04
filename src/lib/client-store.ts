'use client';

import type {
  GameAnalysis,
  GameListItem,
  GameRecord,
  OpeningStats,
  UserSettings,
} from '@/types/chess';

const DB_NAME = 'chess-game-review-db';
const DB_VERSION = 1;

const STORE_META = 'meta';
const STORE_GAMES = 'games';
const STORE_ANALYSES = 'analyses';
const STORE_EXPLANATIONS = 'explanations';

// Storage caps to keep browser storage tiny (~3-5 MB max, never anywhere near 1 GB)
const MAX_GAMES_PER_USER = 150;
const MAX_ANALYSES_TOTAL = 80;
const MAX_EXPLANATIONS_TOTAL = 300;

export interface StoredGame extends GameRecord {
  white_avatar: string | null;
  black_avatar: string | null;
}

interface StoredExplanation {
  key: string; // `${gameId}:${ply}`
  text: string;
  savedAt: number;
}

export interface StorageStats {
  gamesCount: number;
  analysesCount: number;
  explanationsCount: number;
  approxBytes: number;
}

export const DEFAULT_CLIENT_SETTINGS: UserSettings = {
  id: 'default',
  chess_username: '',
  analysis_preset: 'fast',
  auto_poll: true,
  sound_enabled: true,
  show_player_bars: true,
  updated_at: new Date().toISOString(),
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.reject(new Error('IndexedDB ist in dieser Umgebung nicht verfügbar.'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META);
        }
        if (!db.objectStoreNames.contains(STORE_GAMES)) {
          db.createObjectStore(STORE_GAMES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_ANALYSES)) {
          db.createObjectStore(STORE_ANALYSES, { keyPath: 'game_id' });
        }
        if (!db.objectStoreNames.contains(STORE_EXPLANATIONS)) {
          db.createObjectStore(STORE_EXPLANATIONS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error('IndexedDB konnte nicht geöffnet werden.'));
      };
    });
  }
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// ---------------------------------------------------------------------------
// Settings & Recent Accounts
// ---------------------------------------------------------------------------

export async function getClientSettings(): Promise<UserSettings> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_META, 'readonly');
    const saved = await reqToPromise<Partial<UserSettings> | undefined>(
      tx.objectStore(STORE_META).get('settings')
    );
    return {
      ...DEFAULT_CLIENT_SETTINGS,
      ...(saved ?? {}),
    };
  } catch {
    return { ...DEFAULT_CLIENT_SETTINGS };
  }
}

export async function saveClientSettings(
  patch: Partial<
    Pick<
      UserSettings,
      'chess_username' | 'analysis_preset' | 'auto_poll' | 'sound_enabled' | 'show_player_bars'
    >
  >
): Promise<UserSettings> {
  const current = await getClientSettings();
  const cleanUser =
    patch.chess_username !== undefined
      ? patch.chess_username.trim()
      : current.chess_username.trim();

  const next: UserSettings = {
    ...current,
    ...patch,
    chess_username: cleanUser,
    updated_at: new Date().toISOString(),
  };

  const db = await openDb();
  const tx = db.transaction(STORE_META, 'readwrite');
  const store = tx.objectStore(STORE_META);
  store.put(next, 'settings');

  if (cleanUser) {
    const existingRecent =
      (await reqToPromise<string[] | undefined>(store.get('recentUsernames'))) ?? [];
    const filtered = existingRecent.filter(
      (u) => u.toLowerCase() !== cleanUser.toLowerCase()
    );
    store.put([cleanUser, ...filtered].slice(0, 6), 'recentUsernames');
  }

  await txDone(tx);
  return next;
}

export async function getRecentUsernames(): Promise<string[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_META, 'readonly');
    const list = await reqToPromise<string[] | undefined>(
      tx.objectStore(STORE_META).get('recentUsernames')
    );
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Games & Auto-Pruning
// ---------------------------------------------------------------------------

export async function upsertClientGames(games: StoredGame[]): Promise<number> {
  if (games.length === 0) return 0;
  const db = await openDb();
  const tx = db.transaction([STORE_GAMES, STORE_ANALYSES], 'readwrite');
  const gameStore = tx.objectStore(STORE_GAMES);
  const analysisStore = tx.objectStore(STORE_ANALYSES);

  const existingAll = await reqToPromise<StoredGame[]>(gameStore.getAll());
  const existingMap = new Map(existingAll.map((g) => [g.id, g]));

  let insertedCount = 0;
  for (const g of games) {
    const prev = existingMap.get(g.id);
    if (!prev) insertedCount++;
    const merged: StoredGame = {
      ...prev,
      ...g,
      white_avatar: g.white_avatar ?? prev?.white_avatar ?? null,
      black_avatar: g.black_avatar ?? prev?.black_avatar ?? null,
      created_at: prev?.created_at ?? new Date().toISOString(),
    };
    gameStore.put(merged);
    existingMap.set(g.id, merged);
  }

  // Prune oldest non-analyzed games if a user exceeds MAX_GAMES_PER_USER
  const analysesAll = await reqToPromise<GameAnalysis[]>(analysisStore.getAll());
  const analyzedIds = new Set(analysesAll.map((a) => a.game_id));

  const byUser = new Map<string, StoredGame[]>();
  for (const g of existingMap.values()) {
    const key = g.chess_username.toLowerCase();
    const list = byUser.get(key) ?? [];
    list.push(g);
    byUser.set(key, list);
  }

  for (const list of byUser.values()) {
    if (list.length <= MAX_GAMES_PER_USER) continue;
    list.sort((a, b) => new Date(b.end_time).getTime() - new Date(a.end_time).getTime());
    const overflow = list.slice(MAX_GAMES_PER_USER);
    for (const oldGame of overflow) {
      if (!analyzedIds.has(oldGame.id)) {
        gameStore.delete(oldGame.id);
      }
    }
  }

  await txDone(tx);
  return insertedCount;
}

export async function listClientGamesWithAnalysis(
  chessUsername: string
): Promise<GameListItem[]> {
  const lower = chessUsername.trim().toLowerCase();
  if (!lower) return [];

  const db = await openDb();
  const tx = db.transaction([STORE_GAMES, STORE_ANALYSES], 'readonly');
  const allGames = await reqToPromise<StoredGame[]>(tx.objectStore(STORE_GAMES).getAll());
  const allAnalyses = await reqToPromise<GameAnalysis[]>(
    tx.objectStore(STORE_ANALYSES).getAll()
  );

  const analysisMap = new Map<string, GameAnalysis>(
    allAnalyses.map((a) => [a.game_id, a])
  );

  return allGames
    .filter(
      (g) =>
        g.chess_username.toLowerCase() === lower ||
        g.white_username.toLowerCase() === lower ||
        g.black_username.toLowerCase() === lower
    )
    .sort((a, b) => new Date(b.end_time).getTime() - new Date(a.end_time).getTime())
    .map((g) => {
      const analysis = analysisMap.get(g.id);
      return {
        ...g,
        analysis_summary: analysis
          ? {
              analysis_preset: analysis.analysis_preset,
              white_accuracy: analysis.white_accuracy,
              black_accuracy: analysis.black_accuracy,
              white_est_elo: analysis.white_est_elo,
              black_est_elo: analysis.black_est_elo,
              analyzed_at: analysis.analyzed_at,
            }
          : null,
      };
    });
}

export async function getClientGame(gameId: string): Promise<StoredGame | null> {
  const db = await openDb();
  const tx = db.transaction(STORE_GAMES, 'readonly');
  const game = await reqToPromise<StoredGame | undefined>(
    tx.objectStore(STORE_GAMES).get(gameId)
  );
  return game ?? null;
}

// ---------------------------------------------------------------------------
// Analyses (with Auto-Pruning beyond MAX_ANALYSES_TOTAL)
// ---------------------------------------------------------------------------

export async function getClientAnalysis(gameId: string): Promise<GameAnalysis | null> {
  const db = await openDb();
  const tx = db.transaction(STORE_ANALYSES, 'readonly');
  const res = await reqToPromise<GameAnalysis | undefined>(
    tx.objectStore(STORE_ANALYSES).get(gameId)
  );
  return res ?? null;
}

export async function saveClientAnalysis(analysis: GameAnalysis): Promise<GameAnalysis> {
  const payload: GameAnalysis = {
    ...analysis,
    analyzed_at: analysis.analyzed_at || new Date().toISOString(),
  };

  const db = await openDb();
  const tx = db.transaction(STORE_ANALYSES, 'readwrite');
  const store = tx.objectStore(STORE_ANALYSES);
  store.put(payload);

  const all = await reqToPromise<GameAnalysis[]>(store.getAll());
  if (all.length > MAX_ANALYSES_TOTAL) {
    all.sort(
      (a, b) => new Date(b.analyzed_at).getTime() - new Date(a.analyzed_at).getTime()
    );
    for (const old of all.slice(MAX_ANALYSES_TOTAL)) {
      if (old.game_id !== payload.game_id) {
        store.delete(old.game_id);
      }
    }
  }

  await txDone(tx);
  return payload;
}

// ---------------------------------------------------------------------------
// Opening Stats (computed directly from local games)
// ---------------------------------------------------------------------------

function isWinResult(result: string): boolean {
  return result.toLowerCase() === 'win';
}

function isDrawResult(result: string): boolean {
  const r = result.toLowerCase();
  return [
    'agreed',
    'repetition',
    'stalemate',
    'insufficient',
    '50move',
    'timevsinsufficient',
    'draw',
  ].includes(r);
}

export async function getClientOpeningStats(
  chessUsername: string,
  openingEco: string | null,
  openingName: string | null
): Promise<OpeningStats | null> {
  if (!openingEco && !openingName) return null;
  const lowerUser = chessUsername.trim().toLowerCase();
  if (!lowerUser) return null;

  const normEco = openingEco?.trim().toUpperCase() ?? null;
  const normName = openingName?.trim().toLowerCase() ?? null;

  const db = await openDb();
  const tx = db.transaction(STORE_GAMES, 'readonly');
  const allGames = await reqToPromise<StoredGame[]>(tx.objectStore(STORE_GAMES).getAll());

  const matching = allGames.filter((g) => {
    const involvesUser =
      g.white_username.toLowerCase() === lowerUser ||
      g.black_username.toLowerCase() === lowerUser;
    if (!involvesUser) return false;
    if (normEco && g.opening_eco?.toUpperCase() === normEco) return true;
    if (normName && g.opening_name?.toLowerCase().includes(normName.split(':')[0])) {
      return true;
    }
    return false;
  });

  let wins = 0;
  let draws = 0;
  let losses = 0;

  for (const g of matching) {
    const userIsWhite = g.white_username.toLowerCase() === lowerUser;
    const result = userIsWhite ? g.white_result : g.black_result;
    if (isWinResult(result)) wins++;
    else if (isDrawResult(result)) draws++;
    else losses++;
  }

  const gamesPlayed = Math.max(matching.length, 1);
  return {
    eco: normEco,
    name: openingName ?? normEco ?? 'Eröffnung',
    gamesPlayed: matching.length,
    wins,
    draws,
    losses,
    winRate: Math.round((wins / gamesPlayed) * 100),
  };
}

// ---------------------------------------------------------------------------
// Move Explanations Cache
// ---------------------------------------------------------------------------

export async function getClientExplanation(
  gameId: string,
  ply: number
): Promise<string | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_EXPLANATIONS, 'readonly');
    const entry = await reqToPromise<StoredExplanation | undefined>(
      tx.objectStore(STORE_EXPLANATIONS).get(`${gameId}:${ply}`)
    );
    return entry?.text ?? null;
  } catch {
    return null;
  }
}

export async function saveClientExplanation(
  gameId: string,
  ply: number,
  text: string
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_EXPLANATIONS, 'readwrite');
    const store = tx.objectStore(STORE_EXPLANATIONS);
    const key = `${gameId}:${ply}`;
    store.put({ key, text, savedAt: Date.now() } satisfies StoredExplanation);

    const all = await reqToPromise<StoredExplanation[]>(store.getAll());
    if (all.length > MAX_EXPLANATIONS_TOTAL) {
      all.sort((a, b) => b.savedAt - a.savedAt);
      for (const old of all.slice(MAX_EXPLANATIONS_TOTAL)) {
        if (old.key !== key) store.delete(old.key);
      }
    }

    await txDone(tx);
  } catch {
    // non-fatal
  }
}

// ---------------------------------------------------------------------------
// Storage Stats & Cleanup
// ---------------------------------------------------------------------------

export async function getClientStorageStats(): Promise<StorageStats> {
  try {
    const db = await openDb();
    const tx = db.transaction(
      [STORE_GAMES, STORE_ANALYSES, STORE_EXPLANATIONS],
      'readonly'
    );
    const [games, analyses, explanations] = await Promise.all([
      reqToPromise<StoredGame[]>(tx.objectStore(STORE_GAMES).getAll()),
      reqToPromise<GameAnalysis[]>(tx.objectStore(STORE_ANALYSES).getAll()),
      reqToPromise<StoredExplanation[]>(tx.objectStore(STORE_EXPLANATIONS).getAll()),
    ]);

    const approxBytes =
      new Blob([JSON.stringify(games)]).size +
      new Blob([JSON.stringify(analyses)]).size +
      new Blob([JSON.stringify(explanations)]).size;

    return {
      gamesCount: games.length,
      analysesCount: analyses.length,
      explanationsCount: explanations.length,
      approxBytes,
    };
  } catch {
    return { gamesCount: 0, analysesCount: 0, explanationsCount: 0, approxBytes: 0 };
  }
}

export async function clearClientAnalysesCache(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([STORE_ANALYSES, STORE_EXPLANATIONS], 'readwrite');
  tx.objectStore(STORE_ANALYSES).clear();
  tx.objectStore(STORE_EXPLANATIONS).clear();
  await txDone(tx);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  GameAnalysis,
  GameListItem,
  GameRecord,
  OpeningStats,
  PlayerCacheEntry,
  UserSettings,
} from '@/types/chess';

const DEFAULT_SETTINGS: UserSettings = {
  id: 'default',
  chess_username: 'antonPN',
  analysis_preset: 'fast',
  auto_poll: true,
  sound_enabled: true,
  show_player_bars: true,
  updated_at: new Date().toISOString(),
};

interface LocalStore {
  settings: UserSettings;
  player_cache: Record<string, PlayerCacheEntry>;
  games: Record<string, GameRecord>;
  game_analyses: Record<string, GameAnalysis>;
  move_explanations: Record<string, string>; // key: `${gameId}:${ply}`
}

let supabaseSingleton: SupabaseClient | null = null;

const globalStoreRef = globalThis as typeof globalThis & {
  __chessReviewLocalStore?: LocalStore;
};

function isPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const v = value.trim();
  if (!v) return true;
  return (
    v.includes('YOUR_PROJECT_ID') ||
    v.includes('your-supabase') ||
    v.startsWith('<') ||
    v === 'undefined'
  );
}

export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return !isPlaceholder(url) && !isPlaceholder(key);
}

export function getStorageMode(): 'supabase' | 'local' {
  return isSupabaseConfigured() ? 'supabase' : 'local';
}

function getSupabase(): SupabaseClient {
  if (!supabaseSingleton) {
    supabaseSingleton = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );
  }
  return supabaseSingleton;
}

const LOCAL_DB_PATH = path.join(process.cwd(), '.data', 'local-db.json');

function createEmptyLocalStore(): LocalStore {
  return {
    settings: { ...DEFAULT_SETTINGS },
    player_cache: {},
    games: {},
    game_analyses: {},
    move_explanations: {},
  };
}

async function readLocalStore(): Promise<LocalStore> {
  try {
    const raw = await fs.readFile(LOCAL_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalStore>;
    const hydrated: LocalStore = {
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
      player_cache: parsed.player_cache ?? {},
      games: parsed.games ?? {},
      game_analyses: parsed.game_analyses ?? {},
      move_explanations: parsed.move_explanations ?? {},
    };
    globalStoreRef.__chessReviewLocalStore = hydrated;
    return hydrated;
  } catch {
    if (!globalStoreRef.__chessReviewLocalStore) {
      globalStoreRef.__chessReviewLocalStore = createEmptyLocalStore();
    }
    return globalStoreRef.__chessReviewLocalStore;
  }
}

async function writeLocalStore(store: LocalStore): Promise<void> {
  globalStoreRef.__chessReviewLocalStore = store;
  try {
    await fs.mkdir(path.dirname(LOCAL_DB_PATH), { recursive: true });
    await fs.writeFile(LOCAL_DB_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // On read-only serverless environments without Supabase configured, keep shared globalThis store.
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getSettings(): Promise<UserSettings> {
  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    return store.settings;
  }

  const sb = getSupabase();
  const { data, error } = await sb
    .from('user_settings')
    .select('*')
    .eq('id', 'default')
    .maybeSingle();

  if (error) {
    throw new Error(`Supabase getSettings failed: ${error.message}`);
  }

  if (!data) {
    const { data: inserted, error: insertErr } = await sb
      .from('user_settings')
      .upsert(DEFAULT_SETTINGS, { onConflict: 'id' })
      .select('*')
      .single();
    if (insertErr) throw new Error(`Supabase init settings failed: ${insertErr.message}`);
    return { ...DEFAULT_SETTINGS, ...(inserted as Partial<UserSettings>) };
  }

  return { ...DEFAULT_SETTINGS, ...(data as Partial<UserSettings>) };
}

export async function updateSettings(
  patch: Partial<Pick<UserSettings, 'chess_username' | 'analysis_preset' | 'auto_poll' | 'sound_enabled' | 'show_player_bars'>>
): Promise<UserSettings> {
  const current = await getSettings();
  const next: UserSettings = {
    ...current,
    ...patch,
    chess_username: (patch.chess_username ?? current.chess_username).trim() || 'antonPN',
    updated_at: new Date().toISOString(),
  };

  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    store.settings = next;
    await writeLocalStore(store);
    return next;
  }

  const sb = getSupabase();
  const { data, error } = await sb
    .from('user_settings')
    .upsert(next, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) {
    // Fallback if older schema doesn't yet have show_player_bars
    if (error.message.includes('show_player_bars')) {
      const { show_player_bars: _omit, ...withoutBars } = next;
      const retry = await sb
        .from('user_settings')
        .upsert(withoutBars, { onConflict: 'id' })
        .select('*')
        .single();
      if (retry.error) throw new Error(`Supabase updateSettings failed: ${retry.error.message}`);
      return { ...next, ...(retry.data as Partial<UserSettings>) };
    }
    throw new Error(`Supabase updateSettings failed: ${error.message}`);
  }

  return { ...next, ...(data as Partial<UserSettings>) };
}

// ---------------------------------------------------------------------------
// Player Cache (7-day TTL)
// ---------------------------------------------------------------------------

const PLAYER_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function getCachedPlayers(usernames: string[]): Promise<Map<string, PlayerCacheEntry>> {
  const normalized = Array.from(new Set(usernames.map((u) => u.trim().toLowerCase()).filter(Boolean)));
  const result = new Map<string, PlayerCacheEntry>();
  if (normalized.length === 0) return result;

  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    for (const u of normalized) {
      const entry = store.player_cache[u];
      if (entry) result.set(u, entry);
    }
    return result;
  }

  const sb = getSupabase();
  const { data, error } = await sb
    .from('player_cache')
    .select('*')
    .in('username', normalized);

  if (error) {
    console.warn('getCachedPlayers error:', error.message);
    return result;
  }

  for (const row of (data ?? []) as PlayerCacheEntry[]) {
    result.set(row.username.toLowerCase(), row);
  }
  return result;
}

export function isPlayerCacheFresh(entry: PlayerCacheEntry | undefined): boolean {
  if (!entry?.fetched_at) return false;
  const age = Date.now() - new Date(entry.fetched_at).getTime();
  return age >= 0 && age < PLAYER_CACHE_TTL_MS;
}

export async function upsertPlayerCacheEntries(entries: PlayerCacheEntry[]): Promise<void> {
  if (entries.length === 0) return;

  const normalized = entries.map((e) => ({
    ...e,
    username: e.username.trim().toLowerCase(),
  }));

  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    for (const entry of normalized) {
      store.player_cache[entry.username] = entry;
    }
    await writeLocalStore(store);
    return;
  }

  const sb = getSupabase();
  const { error } = await sb
    .from('player_cache')
    .upsert(normalized, { onConflict: 'username' });

  if (error) {
    console.warn('upsertPlayerCacheEntries error:', error.message);
  }
}

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

export async function upsertGames(games: GameRecord[]): Promise<number> {
  if (games.length === 0) return 0;

  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    let insertedCount = 0;
    for (const g of games) {
      if (!store.games[g.id]) insertedCount++;
      store.games[g.id] = {
        ...store.games[g.id],
        ...g,
        created_at: store.games[g.id]?.created_at ?? new Date().toISOString(),
      };
    }
    await writeLocalStore(store);
    return insertedCount;
  }

  const sb = getSupabase();
  const ids = games.map((g) => g.id);
  const { data: existing } = await sb.from('games').select('id').in('id', ids);
  const existingSet = new Set((existing ?? []).map((r: { id: string }) => r.id));

  const { error } = await sb.from('games').upsert(games, { onConflict: 'id' });
  if (error) {
    throw new Error(`Supabase upsertGames failed: ${error.message}`);
  }

  return games.filter((g) => !existingSet.has(g.id)).length;
}

export async function listGamesWithAnalysis(chessUsername: string): Promise<GameListItem[]> {
  const lower = chessUsername.trim().toLowerCase();

  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    const games = Object.values(store.games)
      .filter(
        (g) =>
          g.chess_username.toLowerCase() === lower ||
          g.white_username.toLowerCase() === lower ||
          g.black_username.toLowerCase() === lower
      )
      .sort((a, b) => new Date(b.end_time).getTime() - new Date(a.end_time).getTime());

    return games.map((g) => {
      const analysis = store.game_analyses[g.id];
      const whiteCache = store.player_cache[g.white_username.toLowerCase()];
      const blackCache = store.player_cache[g.black_username.toLowerCase()];
      return {
        ...g,
        white_avatar: whiteCache?.avatar_url ?? null,
        black_avatar: blackCache?.avatar_url ?? null,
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

  const sb = getSupabase();
  const { data: gamesData, error: gamesErr } = await sb
    .from('games')
    .select('*')
    .ilike('chess_username', lower)
    .order('end_time', { ascending: false })
    .limit(120);

  if (gamesErr) {
    throw new Error(`Supabase listGames failed: ${gamesErr.message}`);
  }

  const games = (gamesData ?? []) as GameRecord[];
  if (games.length === 0) return [];

  const gameIds = games.map((g) => g.id);
  const playerNames = Array.from(
    new Set(
      games.flatMap((g) => [g.white_username.toLowerCase(), g.black_username.toLowerCase()])
    )
  );

  const [analysesRes, playersMap] = await Promise.all([
    sb
      .from('game_analyses')
      .select('game_id, analysis_preset, white_accuracy, black_accuracy, white_est_elo, black_est_elo, analyzed_at')
      .in('game_id', gameIds),
    getCachedPlayers(playerNames),
  ]);

  const analysisMap = new Map<
    string,
    NonNullable<GameListItem['analysis_summary']>
  >();
  for (const row of (analysesRes.data ?? []) as Array<{
    game_id: string;
    analysis_preset: GameAnalysis['analysis_preset'];
    white_accuracy: number;
    black_accuracy: number;
    white_est_elo: number;
    black_est_elo: number;
    analyzed_at: string;
  }>) {
    analysisMap.set(row.game_id, {
      analysis_preset: row.analysis_preset,
      white_accuracy: row.white_accuracy,
      black_accuracy: row.black_accuracy,
      white_est_elo: row.white_est_elo,
      black_est_elo: row.black_est_elo,
      analyzed_at: row.analyzed_at,
    });
  }

  return games.map((g) => ({
    ...g,
    white_avatar: playersMap.get(g.white_username.toLowerCase())?.avatar_url ?? null,
    black_avatar: playersMap.get(g.black_username.toLowerCase())?.avatar_url ?? null,
    analysis_summary: analysisMap.get(g.id) ?? null,
  }));
}

export async function getGameWithPlayers(gameId: string): Promise<
  (GameRecord & { white_avatar: string | null; black_avatar: string | null }) | null
> {
  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    const g = store.games[gameId];
    if (!g) return null;
    return {
      ...g,
      white_avatar: store.player_cache[g.white_username.toLowerCase()]?.avatar_url ?? null,
      black_avatar: store.player_cache[g.black_username.toLowerCase()]?.avatar_url ?? null,
    };
  }

  const sb = getSupabase();
  const { data, error } = await sb.from('games').select('*').eq('id', gameId).maybeSingle();
  if (error) throw new Error(`Supabase getGame failed: ${error.message}`);
  if (!data) return null;

  const game = data as GameRecord;
  const players = await getCachedPlayers([game.white_username, game.black_username]);
  return {
    ...game,
    white_avatar: players.get(game.white_username.toLowerCase())?.avatar_url ?? null,
    black_avatar: players.get(game.black_username.toLowerCase())?.avatar_url ?? null,
  };
}

// ---------------------------------------------------------------------------
// Analyses
// ---------------------------------------------------------------------------

export async function getAnalysis(gameId: string): Promise<GameAnalysis | null> {
  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    return store.game_analyses[gameId] ?? null;
  }

  const sb = getSupabase();
  const { data, error } = await sb
    .from('game_analyses')
    .select('*')
    .eq('game_id', gameId)
    .maybeSingle();

  if (error) throw new Error(`Supabase getAnalysis failed: ${error.message}`);
  return (data as GameAnalysis | null) ?? null;
}

export async function saveAnalysis(analysis: GameAnalysis): Promise<GameAnalysis> {
  const payload: GameAnalysis = {
    ...analysis,
    analyzed_at: analysis.analyzed_at || new Date().toISOString(),
  };

  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    store.game_analyses[payload.game_id] = payload;
    await writeLocalStore(store);
    return payload;
  }

  const sb = getSupabase();
  const { data, error } = await sb
    .from('game_analyses')
    .upsert(payload, { onConflict: 'game_id' })
    .select('*')
    .single();

  if (error) throw new Error(`Supabase saveAnalysis failed: ${error.message}`);
  return data as GameAnalysis;
}

// ---------------------------------------------------------------------------
// Personal Opening Stats ("X Mal gespielt. Y % Gewinnquote.")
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

export async function getOpeningStats(
  chessUsername: string,
  openingEco: string | null,
  openingName: string | null
): Promise<OpeningStats | null> {
  if (!openingEco && !openingName) return null;
  const lowerUser = chessUsername.trim().toLowerCase();
  const normEco = openingEco?.trim().toUpperCase() ?? null;
  const normName = openingName?.trim().toLowerCase() ?? null;

  let matchingGames: GameRecord[] = [];

  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    matchingGames = Object.values(store.games).filter((g) => {
      const involvesUser =
        g.white_username.toLowerCase() === lowerUser ||
        g.black_username.toLowerCase() === lowerUser;
      if (!involvesUser) return false;
      if (normEco && g.opening_eco?.toUpperCase() === normEco) return true;
      if (normName && g.opening_name?.toLowerCase().includes(normName.split(':')[0])) return true;
      return false;
    });
  } else {
    const sb = getSupabase();
    let query = sb.from('games').select('*').ilike('chess_username', lowerUser);
    if (normEco) {
      query = query.eq('opening_eco', normEco);
    } else if (normName) {
      query = query.ilike('opening_name', `%${normName.split(':')[0]}%`);
    }
    const { data } = await query.limit(500);
    matchingGames = (data ?? []) as GameRecord[];
  }

  let wins = 0;
  let draws = 0;
  let losses = 0;

  for (const g of matchingGames) {
    const userIsWhite = g.white_username.toLowerCase() === lowerUser;
    const result = userIsWhite ? g.white_result : g.black_result;
    if (isWinResult(result)) wins++;
    else if (isDrawResult(result)) draws++;
    else losses++;
  }

  const gamesPlayed = Math.max(matchingGames.length, 1);
  const winRate = Math.round((wins / gamesPlayed) * 100);

  return {
    eco: normEco,
    name: openingName ?? normEco ?? 'Eröffnung',
    gamesPlayed: matchingGames.length,
    wins,
    draws,
    losses,
    winRate,
  };
}

// ---------------------------------------------------------------------------
// Cached Move Explanations ("Warum genau?")
// ---------------------------------------------------------------------------

export async function getMoveExplanation(gameId: string, ply: number): Promise<string | null> {
  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    return store.move_explanations[`${gameId}:${ply}`] ?? null;
  }

  const sb = getSupabase();
  const { data, error } = await sb
    .from('move_explanations')
    .select('detailed_explanation')
    .eq('game_id', gameId)
    .eq('ply', ply)
    .maybeSingle();

  if (error) {
    console.warn('getMoveExplanation error:', error.message);
    return null;
  }
  return (data as { detailed_explanation: string } | null)?.detailed_explanation ?? null;
}

export async function saveMoveExplanation(
  gameId: string,
  ply: number,
  detailedExplanation: string
): Promise<void> {
  if (!isSupabaseConfigured()) {
    const store = await readLocalStore();
    store.move_explanations[`${gameId}:${ply}`] = detailedExplanation;
    await writeLocalStore(store);
    return;
  }

  const sb = getSupabase();
  const { error } = await sb
    .from('move_explanations')
    .upsert(
      {
        game_id: gameId,
        ply,
        detailed_explanation: detailedExplanation,
      },
      { onConflict: 'game_id,ply' }
    );

  if (error) {
    console.warn('saveMoveExplanation error:', error.message);
  }
}

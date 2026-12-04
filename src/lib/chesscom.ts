import type { GameRecord, PlayerCacheEntry } from '@/types/chess';
import {
  getCachedPlayers,
  isPlayerCacheFresh,
  upsertPlayerCacheEntries,
} from '@/lib/db';
import { extractGameIdFromUrl, extractOpeningFromPgnHeaders } from '@/lib/pgn';

interface ChessComArchivesResponse {
  archives?: string[];
}

interface ChessComGameSide {
  username: string;
  rating?: number;
  result: string;
}

interface ChessComRawGame {
  url: string;
  pgn?: string;
  time_control?: string;
  end_time: number;
  rated?: boolean;
  uuid?: string;
  time_class?: string;
  rules?: string;
  white: ChessComGameSide;
  black: ChessComGameSide;
}

interface ChessComMonthResponse {
  games?: ChessComRawGame[];
}

interface ChessComPlayerResponse {
  username?: string;
  avatar?: string;
  country?: string;
}

function chessComHeaders(username: string): HeadersInit {
  return {
    'User-Agent': `PersonalChessReview/1.0 (username: ${username})`,
    Accept: 'application/json',
  };
}

/**
 * Fetches the last 2 monthly archives from Chess.com PubAPI for `username`.
 * Strictly filters on `game.rules === 'chess'` and valid PGNs.
 */
export async function fetchRecentChessComGames(username: string): Promise<{
  games: GameRecord[];
  archivesFetched: number;
}> {
  const cleanUser = username.trim();
  const lowerUser = cleanUser.toLowerCase();
  if (!lowerUser) {
    throw new Error('Kein Chess.com-Benutzername angegeben.');
  }

  const headers = chessComHeaders(cleanUser);
  const archivesUrl = `https://api.chess.com/pub/player/${encodeURIComponent(lowerUser)}/games/archives`;

  const archivesRes = await fetch(archivesUrl, {
    headers,
    cache: 'no-store',
  });

  if (archivesRes.status === 404) {
    throw new Error(`Chess.com-Benutzer „${cleanUser}“ wurde nicht gefunden.`);
  }
  if (archivesRes.status === 429) {
    throw new Error('Chess.com Rate-Limit erreicht (429). Bitte in ein paar Sekunden erneut versuchen.');
  }
  if (!archivesRes.ok) {
    throw new Error(`Chess.com PubAPI Fehler (HTTP ${archivesRes.status}).`);
  }

  const archivesJson = (await archivesRes.json()) as ChessComArchivesResponse;
  const allArchives = archivesJson.archives ?? [];

  // Always fetch the last 2 monthly archives to avoid empty lists around month rollovers
  const recentArchives = allArchives.slice(-2);
  if (recentArchives.length === 0) {
    return { games: [], archivesFetched: 0 };
  }

  const deduped = new Map<string, GameRecord>();

  for (const archiveUrl of recentArchives) {
    const res = await fetch(archiveUrl, { headers, cache: 'no-store' });
    if (!res.ok) continue;

    const json = (await res.json()) as ChessComMonthResponse;
    const rawGames = json.games ?? [];

    for (const raw of rawGames) {
      // Strictly filter standard chess only (exclude Chess960, 3check, crazyhouse, bughouse, etc.)
      if (raw.rules !== 'chess') continue;
      if (!raw.pgn || !raw.pgn.trim()) continue;
      if (!raw.white?.username || !raw.black?.username) continue;

      const id = extractGameIdFromUrl(raw.url, raw.uuid);
      const { eco, name } = extractOpeningFromPgnHeaders(raw.pgn);

      deduped.set(id, {
        id,
        chess_username: cleanUser,
        url: raw.url,
        pgn: raw.pgn,
        white_username: raw.white.username,
        white_rating: typeof raw.white.rating === 'number' ? raw.white.rating : null,
        white_result: raw.white.result || 'unknown',
        black_username: raw.black.username,
        black_rating: typeof raw.black.rating === 'number' ? raw.black.rating : null,
        black_result: raw.black.result || 'unknown',
        time_class: raw.time_class || 'blitz',
        end_time: new Date((raw.end_time || Math.floor(Date.now() / 1000)) * 1000).toISOString(),
        opening_eco: eco,
        opening_name: name,
      });
    }
  }

  const games = Array.from(deduped.values()).sort(
    (a, b) => new Date(b.end_time).getTime() - new Date(a.end_time).getTime()
  );

  return { games, archivesFetched: recentArchives.length };
}

/**
 * Fetches missing or expired (> 7 days) player avatars from Chess.com PubAPI
 * and stores them in `player_cache`. Rate-limit safe (capped per sync).
 */
export async function refreshMissingPlayerAvatars(
  usernames: string[],
  requesterUsername: string,
  maxToFetch = 14
): Promise<Map<string, string | null>> {
  const avatarMap = new Map<string, string | null>();
  const unique = Array.from(
    new Set(usernames.map((u) => u.trim().toLowerCase()).filter(Boolean))
  );
  if (unique.length === 0) return avatarMap;

  const cached = await getCachedPlayers(unique);
  for (const [u, entry] of cached.entries()) {
    avatarMap.set(u, entry.avatar_url ?? null);
  }

  const missing = unique.filter((u) => !isPlayerCacheFresh(cached.get(u))).slice(0, maxToFetch);
  if (missing.length === 0) return avatarMap;

  const headers = chessComHeaders(requesterUsername);
  const fetchedEntries: PlayerCacheEntry[] = [];
  const batchSize = 4;

  for (let i = 0; i < missing.length; i += batchSize) {
    const batch = missing.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (uname): Promise<PlayerCacheEntry | null> => {
        try {
          const res = await fetch(
            `https://api.chess.com/pub/player/${encodeURIComponent(uname)}`,
            { headers, cache: 'no-store' }
          );
          if (res.status === 429) {
            return null;
          }
          if (!res.ok) {
            return {
              username: uname,
              avatar_url: null,
              country_code: null,
              fetched_at: new Date().toISOString(),
            };
          }
          const profile = (await res.json()) as ChessComPlayerResponse;
          const countryCode = profile.country ? profile.country.split('/').pop() ?? null : null;
          return {
            username: uname,
            avatar_url: profile.avatar ?? null,
            country_code: countryCode,
            fetched_at: new Date().toISOString(),
          };
        } catch {
          return null;
        }
      })
    );

    for (const item of results) {
      if (item) {
        fetchedEntries.push(item);
        avatarMap.set(item.username.toLowerCase(), item.avatar_url ?? null);
      }
    }
  }

  if (fetchedEntries.length > 0) {
    await upsertPlayerCacheEntries(fetchedEntries);
  }
  return avatarMap;
}

/**
 * Attempts to locate a specific Chess.com game by URL from the user's recent archives
 * (scanning up to the last 6 months).
 */
export async function findChessComGameByUrl(
  gameUrl: string,
  username: string
): Promise<GameRecord | null> {
  const cleanUser = username.trim();
  const lowerUser = cleanUser.toLowerCase();
  const idMatch = gameUrl.match(/\/game\/(?:live|daily)\/(\d+)/i);
  const targetNumericId = idMatch?.[1] ?? null;

  const headers = chessComHeaders(cleanUser);
  const archivesRes = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(lowerUser)}/games/archives`,
    { headers, cache: 'no-store' }
  );
  if (!archivesRes.ok) return null;

  const archivesJson = (await archivesRes.json()) as ChessComArchivesResponse;
  const recentArchives = (archivesJson.archives ?? []).slice(-6).reverse();

  for (const archiveUrl of recentArchives) {
    const res = await fetch(archiveUrl, { headers, cache: 'no-store' });
    if (!res.ok) continue;
    const json = (await res.json()) as ChessComMonthResponse;
    for (const raw of json.games ?? []) {
      if (raw.rules !== 'chess' || !raw.pgn) continue;
      const matchesUrl =
        raw.url.toLowerCase() === gameUrl.trim().toLowerCase() ||
        (targetNumericId !== null && raw.url.includes(targetNumericId));
      if (!matchesUrl) continue;

      const id = extractGameIdFromUrl(raw.url, raw.uuid);
      const { eco, name } = extractOpeningFromPgnHeaders(raw.pgn);
      return {
        id,
        chess_username: cleanUser,
        url: raw.url,
        pgn: raw.pgn,
        white_username: raw.white.username,
        white_rating: typeof raw.white.rating === 'number' ? raw.white.rating : null,
        white_result: raw.white.result || 'unknown',
        black_username: raw.black.username,
        black_rating: typeof raw.black.rating === 'number' ? raw.black.rating : null,
        black_result: raw.black.result || 'unknown',
        time_class: raw.time_class || 'blitz',
        end_time: new Date((raw.end_time || Math.floor(Date.now() / 1000)) * 1000).toISOString(),
        opening_eco: eco,
        opening_name: name,
      };
    }
  }

  return null;
}

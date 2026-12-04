import { NextResponse, type NextRequest } from 'next/server';

interface ChessComModeStat {
  last?: { rating?: number };
  best?: { rating?: number };
  record?: { win?: number; loss?: number; draw?: number };
}

interface ChessComStatsResponse {
  chess_rapid?: ChessComModeStat;
  chess_blitz?: ChessComModeStat;
  chess_bullet?: ChessComModeStat;
  chess_daily?: ChessComModeStat;
  tactics?: { highest?: { rating?: number } };
}

export interface PlayerAllTimeStats {
  username: string;
  modes: Array<{
    key: 'rapid' | 'blitz' | 'bullet';
    label: string;
    rating: number | null;
    bestRating: number | null;
    wins: number;
    losses: number;
    draws: number;
  }>;
  totalGames: number;
  totalWins: number;
  totalLosses: number;
  totalDraws: number;
  winRate: number;
  puzzleBest: number | null;
}

function extractMode(
  key: 'rapid' | 'blitz' | 'bullet',
  label: string,
  raw?: ChessComModeStat
) {
  return {
    key,
    label,
    rating: typeof raw?.last?.rating === 'number' ? raw.last.rating : null,
    bestRating: typeof raw?.best?.rating === 'number' ? raw.best.rating : null,
    wins: raw?.record?.win ?? 0,
    losses: raw?.record?.loss ?? 0,
    draws: raw?.record?.draw ?? 0,
  };
}

export async function GET(request: NextRequest) {
  const username = (request.nextUrl.searchParams.get('username') ?? '').trim();
  if (!username) {
    return NextResponse.json({ error: 'Kein Benutzername angegeben.' }, { status: 400 });
  }

  try {
    const res = await fetch(
      `https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/stats`,
      {
        headers: {
          'User-Agent': `PersonalChessReview/1.0 (username: ${username})`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      }
    );

    if (!res.ok) {
      return NextResponse.json(
        { error: `Chess.com Stats nicht verfügbar (HTTP ${res.status}).` },
        { status: res.status }
      );
    }

    const raw = (await res.json()) as ChessComStatsResponse;
    const rapid = extractMode('rapid', 'Rapid', raw.chess_rapid);
    const blitz = extractMode('blitz', 'Blitz', raw.chess_blitz);
    const bullet = extractMode('bullet', 'Bullet', raw.chess_bullet);
    const daily = raw.chess_daily?.record;

    const modes = [rapid, blitz, bullet];
    const totalWins =
      rapid.wins + blitz.wins + bullet.wins + (daily?.win ?? 0);
    const totalLosses =
      rapid.losses + blitz.losses + bullet.losses + (daily?.loss ?? 0);
    const totalDraws =
      rapid.draws + blitz.draws + bullet.draws + (daily?.draw ?? 0);
    const totalGames = totalWins + totalLosses + totalDraws;
    const winRate =
      totalGames > 0 ? Math.round((totalWins / totalGames) * 100) : 0;

    const payload: PlayerAllTimeStats = {
      username,
      modes,
      totalGames,
      totalWins,
      totalLosses,
      totalDraws,
      winRate,
      puzzleBest:
        typeof raw.tactics?.highest?.rating === 'number'
          ? raw.tactics.highest.rating
          : null,
    };

    return NextResponse.json({ stats: payload });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Fehler beim Laden der All-Time Stats.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

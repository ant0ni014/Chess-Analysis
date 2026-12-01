import { NextResponse, type NextRequest } from 'next/server';
import {
  getSettings,
  getStorageMode,
  listGamesWithAnalysis,
  upsertGames,
} from '@/lib/db';
import {
  fetchRecentChessComGames,
  refreshMissingPlayerAvatars,
} from '@/lib/chesscom';

export async function POST(request: NextRequest) {
  try {
    const settings = await getSettings();
    let requestedUsername = settings.chess_username;

    try {
      const body = (await request.json()) as { username?: string };
      if (body?.username && typeof body.username === 'string' && body.username.trim()) {
        requestedUsername = body.username.trim();
      }
    } catch {
      // Optional empty body
    }

    const { games: fetchedGames, archivesFetched } =
      await fetchRecentChessComGames(requestedUsername);

    const newGamesCount = await upsertGames(fetchedGames);

    // Prioritize avatar cache refresh for the own player + most recent opponents
    const recentPlayers: string[] = [requestedUsername];
    for (const g of fetchedGames.slice(0, 20)) {
      recentPlayers.push(g.white_username, g.black_username);
    }
    await refreshMissingPlayerAvatars(recentPlayers, requestedUsername, 14);

    const games = await listGamesWithAnalysis(requestedUsername);

    return NextResponse.json({
      ok: true,
      username: requestedUsername,
      archivesFetched,
      fetchedCount: fetchedGames.length,
      newGamesCount,
      storageMode: getStorageMode(),
      games,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Chess.com Sync.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

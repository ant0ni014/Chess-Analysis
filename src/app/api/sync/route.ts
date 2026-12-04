import { NextResponse, type NextRequest } from 'next/server';
import {
  getSettings,
  getStorageMode,
  isSupabaseConfigured,
  listGamesWithAnalysis,
  upsertGames,
} from '@/lib/db';
import {
  fetchRecentChessComGames,
  refreshMissingPlayerAvatars,
} from '@/lib/chesscom';

export async function POST(request: NextRequest) {
  try {
    let requestedUsername = '';

    try {
      const body = (await request.json()) as { username?: string };
      if (body?.username && typeof body.username === 'string' && body.username.trim()) {
        requestedUsername = body.username.trim();
      }
    } catch {
      // Optional empty body
    }

    if (!requestedUsername) {
      const settings = await getSettings();
      requestedUsername = settings.chess_username;
    }

    const { games: fetchedGames, archivesFetched } =
      await fetchRecentChessComGames(requestedUsername);

    // Prioritize avatar cache refresh for the own player + most recent opponents
    const recentPlayers: string[] = [requestedUsername];
    for (const g of fetchedGames.slice(0, 20)) {
      recentPlayers.push(g.white_username, g.black_username);
    }
    const avatarMap = await refreshMissingPlayerAvatars(recentPlayers, requestedUsername, 14);

    if (isSupabaseConfigured()) {
      const newGamesCount = await upsertGames(fetchedGames);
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
    }

    // Stateless / Browser-IndexedDB mode (ideal for Vercel without external DB)
    const enrichedGames = fetchedGames.map((g) => ({
      ...g,
      white_avatar: avatarMap.get(g.white_username.toLowerCase()) ?? null,
      black_avatar: avatarMap.get(g.black_username.toLowerCase()) ?? null,
      analysis_summary: null,
    }));

    return NextResponse.json({
      ok: true,
      username: requestedUsername,
      archivesFetched,
      fetchedCount: enrichedGames.length,
      newGamesCount: enrichedGames.length,
      storageMode: 'local' as const,
      games: enrichedGames,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Chess.com Sync.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

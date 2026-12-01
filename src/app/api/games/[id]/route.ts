import { NextResponse, type NextRequest } from 'next/server';
import {
  getAnalysis,
  getGameWithPlayers,
  getOpeningStats,
  getSettings,
  getStorageMode,
} from '@/lib/db';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const gameId = decodeURIComponent(id);

    const [game, analysis, settings] = await Promise.all([
      getGameWithPlayers(gameId),
      getAnalysis(gameId),
      getSettings(),
    ]);

    if (!game) {
      return NextResponse.json({ error: 'Partie nicht gefunden.' }, { status: 404 });
    }

    // Determine best opening eco/name from analysis book moves or game header
    const lastBookMove = analysis?.moves_data
      ? [...analysis.moves_data].reverse().find((m) => m.classification === 'book' && m.openingName)
      : null;

    const eco = lastBookMove?.openingEco ?? game.opening_eco;
    const openingName = lastBookMove?.openingName ?? game.opening_name;
    const openingStats = await getOpeningStats(settings.chess_username, eco, openingName);

    return NextResponse.json({
      game,
      analysis,
      settings,
      openingStats,
      storageMode: getStorageMode(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Laden der Partie.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

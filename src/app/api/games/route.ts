import { NextResponse, type NextRequest } from 'next/server';
import {
  getSettings,
  getStorageMode,
  isSupabaseConfigured,
  listGamesWithAnalysis,
  upsertGames,
} from '@/lib/db';
import { isPinProtectionEnabled } from '@/lib/auth';
import { parseManualPgnToGameRecord } from '@/lib/pgn';
import { findChessComGameByUrl, refreshMissingPlayerAvatars } from '@/lib/chesscom';

export async function GET() {
  try {
    const settings = await getSettings();
    const games = await listGamesWithAnalysis(settings.chess_username);
    return NextResponse.json({
      settings,
      games,
      storageMode: getStorageMode(),
      pinEnabled: isPinProtectionEnabled(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Laden der Partien.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { pgn?: string; url?: string; username?: string };
    const pgnInput = (body.pgn ?? '').trim();
    const urlInput = (body.url ?? '').trim();
    const settings = await getSettings();
    const activeUsername = (body.username ?? '').trim() || settings.chess_username;

    if (!pgnInput && !urlInput) {
      return NextResponse.json(
        { error: 'Bitte eine PGN oder eine Chess.com-Partie-URL eingeben.' },
        { status: 400 }
      );
    }

    let gameRecord = null;

    if (pgnInput) {
      gameRecord = parseManualPgnToGameRecord(
        pgnInput,
        activeUsername,
        urlInput || undefined
      );
    } else if (urlInput) {
      if (!urlInput.includes('chess.com')) {
        return NextResponse.json(
          { error: 'Bitte eine gültige Chess.com-URL (z. B. https://www.chess.com/game/live/...) oder direkt eine PGN einfügen.' },
          { status: 400 }
        );
      }
      gameRecord = await findChessComGameByUrl(urlInput, activeUsername);
      if (!gameRecord) {
        return NextResponse.json(
          {
            error:
              'Partie konnte nicht direkt über die letzten Archive gefunden werden. Bitte kopiere die PGN der Partie auf Chess.com und füge sie im PGN-Feld ein.',
          },
          { status: 404 }
        );
      }
    }

    if (!gameRecord) {
      return NextResponse.json({ error: 'Import fehlgeschlagen.' }, { status: 400 });
    }

    const avatarMap = await refreshMissingPlayerAvatars(
      [gameRecord.white_username, gameRecord.black_username],
      activeUsername,
      4
    );

    const enrichedGame = {
      ...gameRecord,
      white_avatar: avatarMap.get(gameRecord.white_username.toLowerCase()) ?? null,
      black_avatar: avatarMap.get(gameRecord.black_username.toLowerCase()) ?? null,
      analysis_summary: null,
    };

    if (isSupabaseConfigured()) {
      await upsertGames([gameRecord]);
      const games = await listGamesWithAnalysis(activeUsername);
      const imported = games.find((g) => g.id === gameRecord!.id) ?? enrichedGame;
      return NextResponse.json({
        ok: true,
        game: imported,
        games,
      });
    }

    return NextResponse.json({
      ok: true,
      game: enrichedGame,
      games: [enrichedGame],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Importieren der Partie.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

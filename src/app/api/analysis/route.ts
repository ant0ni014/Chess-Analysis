import { NextResponse, type NextRequest } from 'next/server';
import { getAnalysis, getGameWithPlayers, saveAnalysis } from '@/lib/db';
import type { GameAnalysis } from '@/types/chess';

export async function GET(request: NextRequest) {
  const gameId = request.nextUrl.searchParams.get('gameId');
  if (!gameId) {
    return NextResponse.json({ error: 'gameId fehlt.' }, { status: 400 });
  }
  try {
    const analysis = await getAnalysis(gameId);
    return NextResponse.json({ analysis });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Laden der Analyse.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as GameAnalysis;
    if (!body?.game_id || !Array.isArray(body.moves_data)) {
      return NextResponse.json({ error: 'Ungültige Analysedaten.' }, { status: 400 });
    }

    const existingGame = await getGameWithPlayers(body.game_id);
    if (!existingGame) {
      return NextResponse.json({ error: 'Zugehörige Partie nicht gefunden.' }, { status: 404 });
    }

    const saved = await saveAnalysis({
      ...body,
      analyzed_at: body.analyzed_at || new Date().toISOString(),
    });

    return NextResponse.json({ ok: true, analysis: saved });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Speichern der Analyse.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

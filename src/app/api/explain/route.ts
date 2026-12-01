import { NextResponse, type NextRequest } from 'next/server';
import { getMoveExplanation, saveMoveExplanation } from '@/lib/db';
import {
  generateDetailedMoveExplanation,
  type ExplainMovePayload,
} from '@/lib/gemini';

interface ExplainRequestBody extends ExplainMovePayload {
  gameId: string;
  ply: number;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as ExplainRequestBody;
    if (!body?.gameId || typeof body.ply !== 'number' || !body.fenBefore || !body.fenAfter) {
      return NextResponse.json(
        { error: 'Unvollständige Zugdaten für die KI-Erklärung.' },
        { status: 400 }
      );
    }

    // 1. Check Supabase / local cache first
    const cached = await getMoveExplanation(body.gameId, body.ply);
    if (cached) {
      return NextResponse.json({
        ok: true,
        explanation: cached,
        cached: true,
        isFallback: false,
      });
    }

    // 2. Call Gemini API (or structured fallback when GEMINI_API_KEY is unset)
    const result = await generateDetailedMoveExplanation({
      fenBefore: body.fenBefore,
      fenAfter: body.fenAfter,
      moveNumber: body.moveNumber,
      color: body.color,
      playedMoveSan: body.playedMoveSan,
      playedMoveSanDe: body.playedMoveSanDe,
      classificationLabel: body.classificationLabel,
      evalBeforeLabel: body.evalBeforeLabel,
      evalAfterLabel: body.evalAfterLabel,
      bestMoveSan: body.bestMoveSan,
      bestMoveSanDe: body.bestMoveSanDe,
      pvLineSan: Array.isArray(body.pvLineSan) ? body.pvLineSan : [],
      pvLineSanDe: Array.isArray(body.pvLineSanDe) ? body.pvLineSanDe : [],
      ruleExplanation: body.ruleExplanation || '',
    });

    // 3. Persist real Gemini explanations permanently in move_explanations
    if (!result.isFallback) {
      await saveMoveExplanation(body.gameId, body.ply, result.text);
    }

    return NextResponse.json({
      ok: true,
      explanation: result.text,
      cached: false,
      isFallback: result.isFallback,
      model: result.model,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Fehler bei der KI-Zugerklärung.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

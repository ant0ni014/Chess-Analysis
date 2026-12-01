export interface ExplainMovePayload {
  fenBefore: string;
  fenAfter: string;
  moveNumber: number;
  color: 'w' | 'b';
  playedMoveSan: string;
  playedMoveSanDe: string;
  classificationLabel: string;
  evalBeforeLabel: string;
  evalAfterLabel: string;
  bestMoveSan: string | null;
  bestMoveSanDe: string | null;
  pvLineSan: string[];
  pvLineSanDe: string[];
  ruleExplanation: string;
}

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

function isGeminiKeyConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!key) return false;
  if (key.includes('your-gemini') || key.startsWith('<')) return false;
  return true;
}

export function getGeminiModelName(): string {
  return (process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
}

/**
 * Cleanly encapsulated Google Gemini API client for "Warum genau?" move explanations.
 * Passes strictly factual chess state & Stockfish PV lines so the model never hallucinates moves.
 */
export async function generateDetailedMoveExplanation(
  payload: ExplainMovePayload
): Promise<{ text: string; isFallback: boolean; model: string }> {
  const model = getGeminiModelName();

  if (!isGeminiKeyConfigured()) {
    const pvDisplay =
      payload.pvLineSanDe.length > 0
        ? payload.pvLineSanDe.join(' → ')
        : payload.bestMoveSanDe || 'keine tiefere Folgevariante';

    const sideDe = payload.color === 'w' ? 'Weiß' : 'Schwarz';
    const fallbackText = [
      `**Analyse zu Zug ${payload.moveNumber} (${sideDe}: ${payload.playedMoveSanDe} — ${payload.classificationLabel})**`,
      '',
      payload.ruleExplanation,
      '',
      `- **Bewertung:** ${payload.evalBeforeLabel} vor dem Zug → ${payload.evalAfterLabel} nach dem Zug.`,
      payload.bestMoveSanDe
        ? `- **Bester Engine-Zug:** \`${payload.bestMoveSanDe}\` (Folgevariante: ${pvDisplay}).`
        : '- **Engine-Empfehlung:** Keine bessere Alternative verfügbar.',
      '- **Hinweis:** Trage deinen `GEMINI_API_KEY` in `.env.local` ein, um hier ausführliche KI-Erklärungen von Gemini 2.5 Flash zu erhalten.',
    ].join('\n');

    return { text: fallbackText, isFallback: true, model: 'fallback' };
  }

  const systemPrompt = [
    'Du bist ein erfahrener, präziser Schachtrainer (Stil: Chess.com Game Review Coach).',
    'Erkläre auf prägnantem, leicht verständlichem Deutsch (3–5 Sätze plus optional 2–3 kurze Bulletpoints):',
    '1. WARUM der gespielte Zug stark oder schwach war.',
    '2. WIE die konkrete Stockfish-Folgevariante taktisch oder strategisch funktioniert.',
    'WICHTIGE REGELN:',
    '- Erfinde NIEMALS Züge, Drohungen oder Figurenstellungen, die nicht exakt aus den übergebenen FENs und der Engine-Variante hervorgehen.',
    '- Nutze deutsche Schachnotation (K=König, D=Dame, T=Turm, L=Läufer, S=Springer).',
    '- Halte den Ton motivierend, klar und direkt auf den Punkt — kein langes Intro.',
  ].join('\n');

  const sideDe = payload.color === 'w' ? 'Weiß' : 'Schwarz';
  const userPrompt = [
    `Zug: ${payload.moveNumber}. ${sideDe} spielte ${payload.playedMoveSanDe} (EN: ${payload.playedMoveSan})`,
    `Klassifizierung: ${payload.classificationLabel}`,
    `Bewertung vorher: ${payload.evalBeforeLabel}`,
    `Bewertung nachher: ${payload.evalAfterLabel}`,
    `FEN vor dem Zug: ${payload.fenBefore}`,
    `FEN nach dem Zug: ${payload.fenAfter}`,
    `Bester Engine-Zug vor diesem Zug: ${
      payload.bestMoveSanDe ? `${payload.bestMoveSanDe} (EN: ${payload.bestMoveSan})` : 'unbekannt'
    }`,
    `Exakte Stockfish-Folgevariante (PV, DE): ${
      payload.pvLineSanDe.length > 0 ? payload.pvLineSanDe.join(' ') : 'nicht vorhanden'
    }`,
    `Exakte Stockfish-Folgevariante (PV, EN): ${
      payload.pvLineSan.length > 0 ? payload.pvLineSan.join(' ') : 'nicht vorhanden'
    }`,
    `Kurz-Zusammenfassung: ${payload.ruleExplanation}`,
  ].join('\n');

  const apiKey = process.env.GEMINI_API_KEY!.trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.35,
        maxOutputTokens: 450,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini API Fehler (HTTP ${response.status}): ${errText.slice(0, 180)}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
  };

  const text =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim() ?? '';

  if (!text) {
    throw new Error('Gemini hat keine Erklärung zurückgegeben.');
  }

  return { text, isFallback: false, model };
}

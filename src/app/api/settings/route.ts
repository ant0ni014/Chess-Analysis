import { NextResponse, type NextRequest } from 'next/server';
import { getSettings, getStorageMode, updateSettings } from '@/lib/db';
import type { AnalysisPreset } from '@/types/chess';

const VALID_PRESETS = new Set<AnalysisPreset>(['fast', 'standard', 'deep']);

export async function GET() {
  try {
    const settings = await getSettings();
    return NextResponse.json({ settings, storageMode: getStorageMode() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Laden der Einstellungen.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      chess_username?: string;
      analysis_preset?: AnalysisPreset;
      auto_poll?: boolean;
      sound_enabled?: boolean;
      show_player_bars?: boolean;
    };

    const patch: Parameters<typeof updateSettings>[0] = {};

    if (typeof body.chess_username === 'string' && body.chess_username.trim()) {
      patch.chess_username = body.chess_username.trim();
    }
    if (body.analysis_preset && VALID_PRESETS.has(body.analysis_preset)) {
      patch.analysis_preset = body.analysis_preset;
    }
    if (typeof body.auto_poll === 'boolean') {
      patch.auto_poll = body.auto_poll;
    }
    if (typeof body.sound_enabled === 'boolean') {
      patch.sound_enabled = body.sound_enabled;
    }
    if (typeof body.show_player_bars === 'boolean') {
      patch.show_player_bars = body.show_player_bars;
    }

    const settings = await updateSettings(patch);
    return NextResponse.json({ ok: true, settings, storageMode: getStorageMode() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fehler beim Speichern der Einstellungen.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

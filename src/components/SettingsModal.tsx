'use client';

import { useState, useEffect } from 'react';
import { X, Volume2, VolumeX, Radio, Cpu, User, Rows3, Database, Lock, Trash2 } from 'lucide-react';
import {
  ANALYSIS_PRESETS,
  type AnalysisPreset,
  type UserSettings,
} from '@/types/chess';
import {
  clearClientAnalysesCache,
  formatBytes,
  getClientStorageStats,
  saveClientSettings,
  type StorageStats,
} from '@/lib/client-store';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: UserSettings;
  storageMode: 'supabase' | 'local';
  pinEnabled?: boolean;
  onSaved: (updated: UserSettings, usernameChanged: boolean) => void;
  onCacheCleared?: () => void;
}

export function SettingsModal({
  open,
  onClose,
  settings,
  storageMode,
  pinEnabled = false,
  onSaved,
  onCacheCleared,
}: SettingsModalProps) {
  const [username, setUsername] = useState(settings.chess_username);
  const [preset, setPreset] = useState<AnalysisPreset>(settings.analysis_preset);
  const [autoPoll, setAutoPoll] = useState(settings.auto_poll);
  const [soundEnabled, setSoundEnabled] = useState(settings.sound_enabled);
  const [showPlayerBars, setShowPlayerBars] = useState(settings.show_player_bars);
  const [saving, setSaving] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUsername(settings.chess_username);
      setPreset(settings.analysis_preset);
      setAutoPoll(settings.auto_poll);
      setSoundEnabled(settings.sound_enabled);
      setShowPlayerBars(settings.show_player_bars);
      setError(null);
      void getClientStorageStats().then(setStorageStats);
    }
  }, [open, settings]);

  if (!open) return null;

  async function handleSave() {
    const cleanUser = username.trim();
    if (!cleanUser) {
      setError('Bitte einen Chess.com-Benutzernamen eingeben.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const patch = {
        chess_username: cleanUser,
        analysis_preset: preset,
        auto_poll: autoPoll,
        sound_enabled: soundEnabled,
        show_player_bars: showPlayerBars,
      };

      const savedLocal = await saveClientSettings(patch);
      let finalSettings = savedLocal;

      if (storageMode === 'supabase') {
        const res = await fetch('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as { settings?: UserSettings; error?: string };
        if (res.ok && data.settings) {
          finalSettings = data.settings;
        }
      }

      const usernameChanged =
        cleanUser.toLowerCase() !== settings.chess_username.toLowerCase();
      onSaved(finalSettings, usernameChanged);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClearCache() {
    setClearingCache(true);
    try {
      await clearClientAnalysesCache();
      const updated = await getClientStorageStats();
      setStorageStats(updated);
      onCacheCleared?.();
    } finally {
      setClearingCache(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[520px] max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#1c1c1e] border border-white/[0.08] shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.08] bg-[#1c1c1e] px-4 py-3.5">
          <h2 className="text-base font-extrabold text-white">Einstellungen</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 p-4">
          {/* Chess.com Username */}
          <div>
            <label className="mb-1.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#a1a1a6]">
              <User className="h-3.5 w-3.5 text-[#81b64c]" />
              Chess.com Benutzername
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="antonPN"
              className="w-full rounded-xl bg-[#141416] px-3.5 py-2.5 text-sm font-semibold text-white ring-1 ring-white/[0.08] focus:outline-none focus:ring-2 focus:ring-[#81b64c]"
            />
          </div>

          {/* Engine Analysis Preset */}
          <div>
            <label className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#a1a1a6]">
              <Cpu className="h-3.5 w-3.5 text-[#81b64c]" />
              Stockfish-Analyse-Preset
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['fast', 'standard', 'deep'] as AnalysisPreset[]).map((key) => {
                const cfg = ANALYSIS_PRESETS[key];
                const active = preset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPreset(key)}
                    className={`flex flex-col items-start rounded-xl p-2.5 text-left transition-all ${
                      active
                        ? 'bg-[#81b64c]/20 ring-2 ring-[#81b64c] text-white'
                        : 'bg-[#141416] ring-1 ring-white/[0.08] text-[#a1a1a6] hover:bg-[#0f0f11]'
                    }`}
                  >
                    <span className="text-sm font-extrabold text-white">{cfg.label}</span>
                    <span className="mt-0.5 text-[11px] font-semibold text-[#81b64c]">
                      {cfg.approxDuration}
                    </span>
                    <span className="mt-1 text-[10px] leading-tight text-[#8e8e93]">
                      {cfg.movetimeMs} ms · T{cfg.maxDepth}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-[#8e8e93]">
              {ANALYSIS_PRESETS[preset].description}
            </p>
          </div>

          {/* Toggles */}
          <div className="space-y-2.5 rounded-xl bg-[#141416] p-3 ring-1 ring-white/[0.06]">
            <ToggleRow
              icon={<Radio className="h-4 w-4 text-[#81b64c]" />}
              title="Live-Polling (alle 30 Sek.)"
              subtitle="Ruft automatisch neue Partien ab, solange der Tab aktiv ist"
              checked={autoPoll}
              onChange={setAutoPoll}
            />
            <div className="h-px bg-white/5" />
            <ToggleRow
              icon={
                soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-[#81b64c]" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#8e8e93]" />
                )
              }
              title="Zug-Sounds"
              subtitle="Ziehen, Schlagen, Schach, Rochade & Spielende"
              checked={soundEnabled}
              onChange={setSoundEnabled}
            />
            <div className="h-px bg-white/5" />
            <ToggleRow
              icon={<Rows3 className="h-4 w-4 text-[#81b64c]" />}
              title="Spielerzeilen im Review-Brett"
              subtitle="Geschlagene Figuren, Materialvorteil & Restzeit einblenden"
              checked={showPlayerBars}
              onChange={setShowPlayerBars}
            />
          </div>

          {/* System Status & Browser Storage */}
          <div className="rounded-xl bg-[#141416] p-3 ring-1 ring-white/[0.06] space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8e8e93]">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1c1c1e] px-2.5 py-1 ring-1 ring-white/[0.08]">
                <Database className="h-3 w-3 text-[#81b64c]" />
                Speicher:{' '}
                <strong className="text-white">
                  {storageMode === 'supabase' ? 'Supabase Cloud' : 'Browser (IndexedDB)'}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1c1c1e] px-2.5 py-1 ring-1 ring-white/[0.08]">
                <Lock className="h-3 w-3 text-[#81b64c]" />
                PIN: <strong className="text-white">{pinEnabled ? 'Aktiv' : 'Aus'}</strong>
              </span>
            </div>

            {storageStats && (
              <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-[#a1a1a6]">
                <span>
                  Lokal gespeichert: <strong className="text-white">{storageStats.gamesCount}</strong> Partien ·{' '}
                  <strong className="text-white">{storageStats.analysesCount}</strong> Analysen (
                  <strong className="text-[#81b64c]">{formatBytes(storageStats.approxBytes)}</strong>)
                </span>
                {storageStats.analysesCount > 0 && (
                  <button
                    type="button"
                    disabled={clearingCache}
                    onClick={() => void handleClearCache()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0f0f11] px-2 py-1 text-[10px] font-bold text-[#ff9b90] hover:bg-[#ca3431]/25 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    {clearingCache ? 'Leert…' : 'Cache leeren'}
                  </button>
                )}
              </div>
            )}
          </div>

          {error && (
            <p className="rounded-lg bg-[#ca3431]/20 px-3 py-2 text-xs font-semibold text-[#ff7769]">
              {error}
            </p>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="border-t border-white/[0.08] bg-[#1c1c1e] px-4 py-3 safe-bottom">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="btn-chess-primary w-full rounded-xl py-3 text-sm"
          >
            {saving ? 'Speichert…' : 'Einstellungen speichern'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  icon,
  title,
  subtitle,
  checked,
  onChange,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 py-1 text-left"
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 shrink-0">{icon}</div>
        <div>
          <div className="text-sm font-bold text-white">{title}</div>
          <div className="text-[11px] leading-snug text-[#8e8e93]">{subtitle}</div>
        </div>
      </div>
      <div
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-[#81b64c]' : 'bg-[#2c2c2e]'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </div>
    </button>
  );
}

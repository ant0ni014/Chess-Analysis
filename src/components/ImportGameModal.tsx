'use client';

import { useState } from 'react';
import { X, Upload, Link2, FileText } from 'lucide-react';
import type { GameListItem } from '@/types/chess';

interface ImportGameModalProps {
  open: boolean;
  username: string;
  onClose: () => void;
  onImported: (game: GameListItem | null, games: GameListItem[]) => void;
}

export function ImportGameModal({ open, username, onClose, onImported }: ImportGameModalProps) {
  const [mode, setMode] = useState<'pgn' | 'url'>('pgn');
  const [pgn, setPgn] = useState('');
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'pgn' ? { pgn, username } : { url, username }
        ),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        game?: GameListItem | null;
        games?: GameListItem[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Import fehlgeschlagen.');
      }
      onImported(data.game ?? null, data.games ?? []);
      setPgn('');
      setUrl('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Import.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[520px] rounded-t-2xl sm:rounded-2xl bg-[#1c1c1e] border border-white/[0.08] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-[#81b64c]" />
            <h2 className="text-base font-extrabold text-white">Partie importieren</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#141416] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('pgn');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                mode === 'pgn'
                  ? 'bg-[#2c2c2e] text-white'
                  : 'text-[#8e8e93] hover:text-white'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              PGN einfügen
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('url');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                mode === 'url'
                  ? 'bg-[#2c2c2e] text-white'
                  : 'text-[#8e8e93] hover:text-white'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Chess.com URL
            </button>
          </div>

          {mode === 'pgn' ? (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#a1a1a6]">
                Beliebige PGN (z. B. von Chess.com, Lichess oder OTB)
              </label>
              <textarea
                rows={7}
                value={pgn}
                onChange={(e) => setPgn(e.target.value)}
                placeholder={`[Event "Live Chess"]\n[White "antonPN"]\n[Black "Gegner"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ...`}
                className="w-full rounded-xl bg-[#141416] p-3 font-mono text-xs text-white ring-1 ring-white/[0.08] focus:outline-none focus:ring-2 focus:ring-[#81b64c]"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#a1a1a6]">
                Chess.com Game-URL (aus deinen letzten 6 Monatsarchiven)
              </label>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.chess.com/game/live/1234567890"
                className="w-full rounded-xl bg-[#141416] px-3.5 py-2.5 text-sm text-white ring-1 ring-white/[0.08] focus:outline-none focus:ring-2 focus:ring-[#81b64c]"
              />
            </div>
          )}

          {error && (
            <p className="rounded-lg bg-[#ca3431]/20 px-3 py-2 text-xs font-semibold text-[#ff7769]">
              {error}
            </p>
          )}
        </div>

        <div className="border-t border-white/[0.08] px-4 py-3 safe-bottom">
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={loading || (mode === 'pgn' ? !pgn.trim() : !url.trim())}
            className="btn-chess-primary w-full rounded-xl py-3 text-sm"
          >
            {loading ? 'Importiert…' : 'Partie importieren'}
          </button>
        </div>
      </div>
    </div>
  );
}

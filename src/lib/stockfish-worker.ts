'use client';

import type { EvalScore } from '@/types/chess';

export interface EngineLine {
  multipv: number;
  depth: number;
  evalScore: EvalScore;
  pvUci: string[];
}

export interface EngineEvaluationResult {
  bestMoveUci: string | null;
  lines: EngineLine[];
}

interface PendingSearch {
  turn: 'w' | 'b';
  linesMap: Map<number, EngineLine>;
  resolve: (result: EngineEvaluationResult) => void;
  reject: (err: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

/**
 * Parses a UCI "info ... score cp/mate ... pv ..." line.
 * Converts score strictly to White's perspective using `turn` (side to move in the FEN).
 */
function parseInfoLine(raw: string, turn: 'w' | 'b'): EngineLine | null {
  if (!raw.startsWith('info ') || !raw.includes(' score ') || !raw.includes(' pv ')) {
    return null;
  }

  // Ignore lowerbound / upperbound unstable aspiration window lines when possible
  // unless we have no exact line yet (caller handles overwrite by depth).
  const isBound = raw.includes(' upperbound') || raw.includes(' lowerbound');

  const depthMatch = raw.match(/\bdepth\s+(\d+)/);
  const multipvMatch = raw.match(/\bmultipv\s+(\d+)/);
  const scoreMatch = raw.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  const pvMatch = raw.match(/\bpv\s+(.+)$/);

  if (!scoreMatch || !pvMatch) return null;

  const depth = depthMatch ? Number.parseInt(depthMatch[1], 10) : 1;
  const multipv = multipvMatch ? Number.parseInt(multipvMatch[1], 10) : 1;
  const scoreType = scoreMatch[1];
  const rawVal = Number.parseInt(scoreMatch[2], 10);
  const sign = turn === 'w' ? 1 : -1;

  let evalScore: EvalScore;
  if (scoreType === 'mate') {
    const whiteMate = rawVal * sign;
    evalScore = {
      cp: whiteMate > 0 ? 10000 : -10000,
      mate: whiteMate,
    };
  } else {
    evalScore = {
      cp: rawVal * sign,
      mate: null,
    };
  }

  const pvUci = pvMatch[1]
    .trim()
    .split(/\s+/)
    .filter((tok) => /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(tok))
    .slice(0, 8);

  if (pvUci.length === 0) return null;

  // Slightly deprioritize bound lines by not overwriting exact same-depth lines
  return {
    multipv,
    depth: isBound ? Math.max(0, depth - 1) : depth,
    evalScore,
    pvUci,
  };
}

/**
 * Browser Web Worker controller for Stockfish Lite Single-Threaded WASM (/public/stockfish/stockfish.js).
 * Works cleanly on iOS Safari & Vercel without SharedArrayBuffer / COOP / COEP headers.
 */
export class StockfishEngine {
  private worker: Worker | null = null;
  private ready = false;
  private readyResolvers: Array<() => void> = [];
  private initPromise: Promise<void> | null = null;
  private pendingSearch: PendingSearch | null = null;
  private liveTurn: 'w' | 'b' = 'w';
  private liveLines = new Map<number, EngineLine>();
  private liveCallback: ((lines: EngineLine[]) => void) | null = null;
  private currentMultiPv = 2;

  async init(multiPv = 2): Promise<void> {
    if (this.ready && this.worker) {
      if (this.currentMultiPv !== multiPv) {
        this.currentMultiPv = multiPv;
        this.send(`setoption name MultiPV value ${multiPv}`);
        await this.waitReady();
      }
      return;
    }

    if (this.initPromise) {
      await this.initPromise;
      return;
    }

    this.currentMultiPv = multiPv;

    this.initPromise = new Promise<void>((resolve, reject) => {
      if (typeof window === 'undefined' || typeof Worker === 'undefined') {
        reject(new Error('Web Worker wird in dieser Umgebung nicht unterstützt.'));
        return;
      }

      try {
        const worker = new Worker('/stockfish/stockfish.js');
        this.worker = worker;

        let uciOkReceived = false;
        const initTimeout = setTimeout(() => {
          reject(new Error('Stockfish WASM Initialisierung Zeitüberschreitung.'));
        }, 25000);

        worker.onerror = (ev) => {
          clearTimeout(initTimeout);
          const msg = ev.message || 'Fehler im Stockfish WASM Worker.';
          if (!this.ready) {
            reject(new Error(msg));
          } else if (this.pendingSearch) {
            const p = this.pendingSearch;
            this.pendingSearch = null;
            clearTimeout(p.timeoutId);
            p.reject(new Error(msg));
          }
        };

        worker.onmessage = (ev: MessageEvent<string>) => {
          const raw = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
          const lines = raw.split(/\r?\n/);

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            if (trimmed === 'uciok' && !uciOkReceived) {
              uciOkReceived = true;
              worker.postMessage(`setoption name MultiPV value ${this.currentMultiPv}`);
              worker.postMessage('setoption name Hash value 32');
              worker.postMessage('isready');
              continue;
            }

            if (trimmed === 'readyok') {
              if (!this.ready) {
                this.ready = true;
                clearTimeout(initTimeout);
                resolve();
              }
              const waiters = this.readyResolvers.splice(0);
              waiters.forEach((fn) => fn());
              continue;
            }

            // Handle batch analysis search
            if (this.pendingSearch) {
              if (trimmed.startsWith('info ')) {
                const parsed = parseInfoLine(trimmed, this.pendingSearch.turn);
                if (parsed) {
                  const existing = this.pendingSearch.linesMap.get(parsed.multipv);
                  if (!existing || parsed.depth >= existing.depth) {
                    this.pendingSearch.linesMap.set(parsed.multipv, parsed);
                  }
                }
              } else if (trimmed.startsWith('bestmove ')) {
                const bestTok = trimmed.split(/\s+/)[1];
                const bestMoveUci =
                  bestTok && bestTok !== '(none)' && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(bestTok)
                    ? bestTok
                    : null;

                const pending = this.pendingSearch;
                this.pendingSearch = null;
                clearTimeout(pending.timeoutId);

                const sortedLines = Array.from(pending.linesMap.values()).sort(
                  (a, b) => a.multipv - b.multipv
                );
                pending.resolve({ bestMoveUci, lines: sortedLines });
              }
              continue;
            }

            // Handle live interactive analysis mode (Screen C free analysis)
            if (this.liveCallback && trimmed.startsWith('info ')) {
              const parsed = parseInfoLine(trimmed, this.liveTurn);
              if (parsed) {
                const existing = this.liveLines.get(parsed.multipv);
                if (!existing || parsed.depth >= existing.depth) {
                  this.liveLines.set(parsed.multipv, parsed);
                  const sorted = Array.from(this.liveLines.values()).sort(
                    (a, b) => a.multipv - b.multipv
                  );
                  this.liveCallback(sorted);
                }
              }
            }
          }
        };

        worker.postMessage('uci');
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Stockfish Worker konnte nicht gestartet werden.'));
      }
    });

    await this.initPromise;
  }

  private send(cmd: string) {
    this.worker?.postMessage(cmd);
  }

  private waitReady(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.readyResolvers.push(resolve);
      this.send('isready');
    });
  }

  async newGame(): Promise<void> {
    await this.init(this.currentMultiPv);
    this.send('ucinewgame');
    await this.waitReady();
  }

  async evaluatePosition(
    fen: string,
    options: { movetimeMs: number; maxDepth: number; multiPv?: number }
  ): Promise<EngineEvaluationResult> {
    const multiPv = options.multiPv ?? 2;
    await this.init(multiPv);

    // Stop any previous search
    if (this.liveCallback) {
      this.stopLiveAnalysis();
    }

    const turn: 'w' | 'b' = fen.split(' ')[1] === 'b' ? 'b' : 'w';

    return new Promise<EngineEvaluationResult>((resolve, reject) => {
      const timeoutMs = Math.max(4000, options.movetimeMs * 12);
      const timeoutId = setTimeout(() => {
        if (this.pendingSearch) {
          this.send('stop');
        }
      }, timeoutMs);

      this.pendingSearch = {
        turn,
        linesMap: new Map(),
        resolve,
        reject,
        timeoutId,
      };

      this.send(`position fen ${fen}`);
      this.send(`go movetime ${options.movetimeMs} depth ${options.maxDepth}`);
    });
  }

  /**
   * Starts streaming live Stockfish evaluation for free analysis mode (Screen C Lupe).
   */
  async startLiveAnalysis(
    fen: string,
    onUpdate: (lines: EngineLine[]) => void,
    maxDepth = 18
  ): Promise<void> {
    await this.init(2);
    this.send('stop');
    this.liveTurn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    this.liveLines = new Map();
    this.liveCallback = onUpdate;
    await this.waitReady();
    this.send(`position fen ${fen}`);
    this.send(`go depth ${maxDepth}`);
  }

  stopLiveAnalysis(): void {
    this.liveCallback = null;
    this.liveLines.clear();
    if (this.worker && this.ready) {
      this.send('stop');
    }
  }

  terminate(): void {
    if (this.pendingSearch) {
      clearTimeout(this.pendingSearch.timeoutId);
      this.pendingSearch.reject(new Error('Analyse abgebrochen.'));
      this.pendingSearch = null;
    }
    this.liveCallback = null;
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.initPromise = null;
  }
}

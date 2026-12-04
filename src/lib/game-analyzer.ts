'use client';

import { Chess } from 'chess.js';
import {
  ANALYSIS_PRESETS,
  type AnalysisPreset,
  type AnalyzedMove,
  type EvalScore,
  type GameAnalysis,
  type GameRecord,
  type MoveClassification,
} from '@/types/chess';
import { lookupEcoOpening } from '@/data/eco-openings';
import { extractClockTimesFromPgn, sanToGerman } from '@/lib/pgn';
import { StockfishEngine, type EngineEvaluationResult } from '@/lib/stockfish-worker';
import {
  buildMoveHeadline,
  calculateMoveAccuracy,
  calculatePlayerAccuracy,
  classifyMove,
  computePhaseRatings,
  computeSummaryCounts,
  estimateGameElo,
  generateRuleExplanation,
  uciLineToSan,
  winProbForColor,
} from '@/lib/analysis-engine';

export interface AnalysisProgress {
  completedPlies: number;
  totalPlies: number;
  percent: number;
  phaseLabel: string;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

async function acquireScreenWakeLock(): Promise<WakeLockSentinelLike | null> {
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (nav.wakeLock?.request) {
      return await nav.wakeLock.request('screen');
    }
  } catch {
    // Gracefully ignored if browser denies or does not support Wake Lock
  }
  return null;
}

/**
 * Runs complete client-side Stockfish WASM analysis on a game's PGN,
 * acquires mobile screen Wake Lock during execution, computes CAPS accuracy,
 * classifications, ELO estimates, phase ratings & German rule explanations,
 * and persists the analysis to `/api/analysis`.
 */
export async function analyzeGameWithStockfish(
  game: Pick<
    GameRecord,
    'id' | 'pgn' | 'white_rating' | 'black_rating' | 'opening_eco' | 'opening_name'
  >,
  preset: AnalysisPreset,
  options?: {
    onProgress?: (progress: AnalysisProgress) => void;
    signal?: AbortSignal;
    persist?: boolean;
  }
): Promise<GameAnalysis> {
  const presetCfg = ANALYSIS_PRESETS[preset] ?? ANALYSIS_PRESETS.fast;
  const chess = new Chess();
  chess.loadPgn(game.pgn);

  const verboseMoves = chess.history({ verbose: true });
  const totalPlies = verboseMoves.length;

  if (totalPlies === 0) {
    throw new Error('Diese Partie enthält keine auswertbaren Züge.');
  }

  const clockTimes = extractClockTimesFromPgn(game.pgn);

  // Build FEN snapshots before/after every ply
  const replay = new Chess();
  const fens: string[] = [replay.fen()];
  const sanHistory: string[] = [];

  for (const mv of verboseMoves) {
    replay.move(mv);
    fens.push(replay.fen());
    sanHistory.push(mv.san);
  }

  // Determine continuous opening book plies from move 1
  const bookEntries: Array<{ eco: string; name: string } | null> = [];
  let stillInBook = true;
  let lastBookIndex = -1;
  for (let i = 0; i < totalPlies; i++) {
    if (stillInBook && i < 12) {
      const entry = lookupEcoOpening(sanHistory.slice(0, i + 1));
      if (entry) {
        bookEntries.push(entry);
        lastBookIndex = i;
        continue;
      }
      stillInBook = false;
    }
    bookEntries.push(null);
  }

  const wakeLock = await acquireScreenWakeLock();
  const engine = new StockfishEngine();

  const handleAbort = () => {
    engine.terminate();
  };
  options?.signal?.addEventListener('abort', handleAbort);

  try {
    options?.onProgress?.({
      completedPlies: 0,
      totalPlies,
      percent: 2,
      phaseLabel: 'Starte Stockfish WASM…',
    });

    await engine.init(2);
    await engine.newGame();

    if (options?.signal?.aborted) {
      throw new Error('Analyse abgebrochen.');
    }

    // Evaluate positions 0..totalPlies (reusing position i+1's eval as evalAfter for move i
    // and evalBefore for move i+1 -> halves runtime while keeping full MultiPV=2 accuracy!)
    const positionEvals: Array<{
      evalScore: EvalScore;
      secondBestEval: EvalScore | null;
      bestMoveUci: string | null;
      pvUci: string[];
    }> = [];

    for (let posIdx = 0; posIdx <= totalPlies; posIdx++) {
      if (options?.signal?.aborted) {
        throw new Error('Analyse abgebrochen.');
      }

      const fen = fens[posIdx];
      const boardState = new Chess(fen);

      // Terminal position check (no engine search needed)
      if (boardState.isCheckmate()) {
        // Side to move is checkmated!
        const winnerIsWhite = boardState.turn() === 'b';
        positionEvals.push({
          evalScore: { cp: winnerIsWhite ? 10000 : -10000, mate: 0 },
          secondBestEval: null,
          bestMoveUci: null,
          pvUci: [],
        });
      } else if (boardState.isDraw()) {
        positionEvals.push({
          evalScore: { cp: 0, mate: null },
          secondBestEval: null,
          bestMoveUci: null,
          pvUci: [],
        });
      } else if (posIdx === 0) {
        // Standard starting position baseline (+20 cp)
        positionEvals.push({
          evalScore: { cp: 20, mate: null },
          secondBestEval: { cp: 15, mate: null },
          bestMoveUci: 'e2e4',
          pvUci: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
        });
      } else {
        // Slightly faster evaluation on deep opening book positions while still keeping smooth eval chart
        const isPureBookPos = posIdx <= lastBookIndex;
        const movetimeMs = isPureBookPos
          ? Math.min(70, presetCfg.movetimeMs)
          : presetCfg.movetimeMs;
        const maxDepth = isPureBookPos ? Math.min(11, presetCfg.maxDepth) : presetCfg.maxDepth;

        const res: EngineEvaluationResult = await engine.evaluatePosition(fen, {
          movetimeMs,
          maxDepth,
          multiPv: isPureBookPos ? 1 : 2,
        });

        const line1 = res.lines[0];
        const line2 = res.lines[1] ?? null;
        const primaryPv = line1?.pvUci ?? [];
        const alignedBestUci = primaryPv[0] ?? res.bestMoveUci ?? null;
        const alignedPvUci =
          primaryPv.length > 0 ? primaryPv : alignedBestUci ? [alignedBestUci] : [];

        positionEvals.push({
          evalScore: line1?.evalScore ?? { cp: 0, mate: null },
          secondBestEval: line2?.evalScore ?? null,
          bestMoveUci: alignedBestUci,
          pvUci: alignedPvUci,
        });
      }

      const completed = Math.min(totalPlies, posIdx);
      const percent = Math.min(97, Math.max(4, Math.round((posIdx / (totalPlies + 1)) * 96)));
      options?.onProgress?.({
        completedPlies: completed,
        totalPlies,
        percent,
        phaseLabel: `Analysiere Zug ${Math.ceil(Math.max(1, posIdx) / 2)} von ${Math.ceil(totalPlies / 2)}…`,
      });
    }

    // Build AnalyzedMove list
    const analyzedMoves: AnalyzedMove[] = [];
    let prevClassification: MoveClassification | null = null;

    for (let i = 0; i < totalPlies; i++) {
      const mv = verboseMoves[i];
      const ply = i + 1;
      const moveNumber = Math.floor(i / 2) + 1;
      const color = mv.color;
      const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
      const fenBefore = fens[i];
      const fenAfter = fens[i + 1];

      const beforeInfo = positionEvals[i];
      const afterInfo = positionEvals[i + 1];

      // Handle terminal checkmate evalAfter nicely from winner perspective
      let evalAfter = afterInfo.evalScore;
      const afterChess = new Chess(fenAfter);
      const isCheckmate = afterChess.isCheckmate();
      const isCheck = afterChess.inCheck();
      if (isCheckmate) {
        evalAfter = {
          cp: color === 'w' ? 10000 : -10000,
          mate: color === 'w' ? 0 : 0,
        };
      }

      const wpBefore = winProbForColor(beforeInfo.evalScore, color);
      const wpAfter = isCheckmate ? 100 : winProbForColor(evalAfter, color);
      const moveAcc = isCheckmate ? 100 : calculateMoveAccuracy(wpBefore, wpAfter);

      const bookEntry = bookEntries[i];
      const isBook = bookEntry !== null;
      const isLastBookMove = isBook && i === lastBookIndex;

      const classification = classifyMove({
        ply,
        color,
        uci,
        piece: mv.piece,
        from: mv.from,
        to: mv.to,
        captured: mv.captured,
        isCheckmate,
        fenBefore,
        fenAfter,
        evalBefore: beforeInfo.evalScore,
        evalAfter,
        secondBestEval: beforeInfo.secondBestEval,
        bestMoveUci: beforeInfo.bestMoveUci,
        winProbBefore: wpBefore,
        winProbAfter: wpAfter,
        isBook,
        prevOpponentClassification: prevClassification,
      });

      const pvUci = beforeInfo.pvUci.slice(0, 6);
      const pvConverted = uciLineToSan(fenBefore, pvUci);
      let bestMoveSan = pvConverted.san[0] ?? null;
      let bestMoveSanDe = pvConverted.sanDe[0] ?? null;
      if (!bestMoveSanDe && beforeInfo.bestMoveUci) {
        const single = uciLineToSan(fenBefore, [beforeInfo.bestMoveUci]);
        bestMoveSan = single.san[0] ?? null;
        bestMoveSanDe = single.sanDe[0] ?? null;
      }

      // Best reply from opponent right after our move (light-blue arrow on Screen C)
      const replyMoveUci = afterInfo.bestMoveUci;
      const replyConverted = replyMoveUci ? uciLineToSan(fenAfter, [replyMoveUci]) : { sanDe: [] };
      const replyMoveSanDe = replyConverted.sanDe[0] ?? null;

      const sanDe = sanToGerman(mv.san);
      const isCastle = mv.san === 'O-O' || mv.san === 'O-O-O';
      const openingName = bookEntry?.name ?? (isBook ? game.opening_name : null);
      const openingEco = bookEntry?.eco ?? (isBook ? game.opening_eco : null);

      const headline = buildMoveHeadline({
        sanDe,
        classification,
        isLastBookMove,
      });

      const ruleExplanation = generateRuleExplanation({
        ply,
        color,
        sanDe,
        piece: mv.piece,
        from: mv.from,
        to: mv.to,
        captured: mv.captured && mv.captured !== 'k' ? mv.captured : undefined,
        promotion:
          mv.promotion === 'q' || mv.promotion === 'r' || mv.promotion === 'b' || mv.promotion === 'n'
            ? mv.promotion
            : undefined,
        isCheck,
        isCheckmate,
        isCastle,
        fenBefore,
        fenAfter,
        evalBefore: beforeInfo.evalScore,
        evalAfter,
        bestMoveUci: beforeInfo.bestMoveUci,
        bestMoveSanDe,
        replyMoveSanDe,
        pvLineSanDe: pvConverted.sanDe,
        classification,
        openingName,
        isLastBookMove,
      });

      analyzedMoves.push({
        ply,
        moveNumber,
        color,
        san: mv.san,
        sanDe,
        uci,
        from: mv.from,
        to: mv.to,
        piece: mv.piece,
        captured: mv.captured && mv.captured !== 'k' ? mv.captured : undefined,
        promotion:
          mv.promotion === 'q' || mv.promotion === 'r' || mv.promotion === 'b' || mv.promotion === 'n'
            ? mv.promotion
            : undefined,
        isCheck,
        isCheckmate,
        isCastle,
        fenBefore,
        fenAfter,
        evalBefore: beforeInfo.evalScore,
        evalAfter,
        winProbBefore: Math.round(wpBefore * 10) / 10,
        winProbAfter: Math.round(wpAfter * 10) / 10,
        moveAccuracy: Math.round(moveAcc * 10) / 10,
        bestMoveUci: beforeInfo.bestMoveUci,
        bestMoveSan,
        bestMoveSanDe,
        pvLineUci: pvUci,
        pvLineSan: pvConverted.san,
        pvLineSanDe: pvConverted.sanDe,
        replyMoveUci,
        replyMoveSanDe,
        secondBestEval: beforeInfo.secondBestEval,
        classification,
        ruleExplanation,
        headline,
        openingEco,
        openingName,
        isLastBookMove,
        clockTime: clockTimes[i] ?? null,
      });

      prevClassification = classification;
    }

    const whiteAccuracy = calculatePlayerAccuracy(analyzedMoves, 'w');
    const blackAccuracy = calculatePlayerAccuracy(analyzedMoves, 'b');
    const whiteEstElo = estimateGameElo(game.white_rating, game.black_rating, whiteAccuracy);
    const blackEstElo = estimateGameElo(game.black_rating, game.white_rating, blackAccuracy);
    const summaryCounts = computeSummaryCounts(analyzedMoves);
    const phaseRatings = computePhaseRatings(analyzedMoves);

    const analysis: GameAnalysis = {
      game_id: game.id,
      analysis_preset: preset,
      white_accuracy: whiteAccuracy,
      black_accuracy: blackAccuracy,
      white_est_elo: whiteEstElo,
      black_est_elo: blackEstElo,
      summary_counts: summaryCounts,
      phase_ratings: phaseRatings,
      moves_data: analyzedMoves,
      analyzed_at: new Date().toISOString(),
    };

    if (options?.persist !== false) {
      options?.onProgress?.({
        completedPlies: totalPlies,
        totalPlies,
        percent: 99,
        phaseLabel: 'Speichere Analyse…',
      });

      const res = await fetch('/api/analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(analysis),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Analyse konnte nicht gespeichert werden.');
      }
    }

    options?.onProgress?.({
      completedPlies: totalPlies,
      totalPlies,
      percent: 100,
      phaseLabel: 'Fertig!',
    });

    return analysis;
  } finally {
    options?.signal?.removeEventListener('abort', handleAbort);
    engine.terminate();
    if (wakeLock) {
      await wakeLock.release().catch(() => {});
    }
  }
}

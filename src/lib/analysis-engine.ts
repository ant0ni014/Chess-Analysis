import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type {
  AnalyzedMove,
  EvalScore,
  MoveClassification,
  PhaseGrade,
  PhaseRatingEntry,
  SideCounts,
  SummaryCounts,
} from '@/types/chess';
import { sanToGerman } from '@/lib/pgn';

const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_NAME_DE: Record<PieceSymbol, string> = {
  p: 'Bauer',
  n: 'Springer',
  b: 'Läufer',
  r: 'Turm',
  q: 'Dame',
  k: 'König',
};

const PIECE_ACCUSATIVE_DE: Record<PieceSymbol, string> = {
  p: 'einen Bauern',
  n: 'einen Springer',
  b: 'einen Läufer',
  r: 'einen Turm',
  q: 'die Dame',
  k: 'den König',
};

const PIECE_GENITIVE_DE: Record<PieceSymbol, string> = {
  p: 'den Bauern',
  n: 'den Springer',
  b: 'den Läufer',
  r: 'den Turm',
  q: 'die Dame',
  k: 'den König',
};

// ---------------------------------------------------------------------------
// 1. CAPS-like Win Probability & Move Accuracy
// ---------------------------------------------------------------------------

/**
 * Converts an evaluation (from White's perspective) into White's win probability (0..100).
 * Formula: 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1)
 */
export function winProbWhite(score: EvalScore): number {
  if (score.mate !== null) {
    if (score.mate > 0) return 100;
    if (score.mate < 0) return 0;
    return 50;
  }
  const clampedCp = Math.max(-2000, Math.min(2000, score.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clampedCp)) - 1);
}

/**
 * Returns win probability (0..100) from the specified player's perspective.
 */
export function winProbForColor(score: EvalScore, color: 'w' | 'b'): number {
  const wpWhite = winProbWhite(score);
  return color === 'w' ? wpWhite : 100 - wpWhite;
}

/**
 * CAPS2-calibrated per-move accuracy from Win-Probability loss `delta`.
 * Penalizes mistakes & blunders more realistically like Chess.com CAPS2.
 */
export function calculateMoveAccuracy(winProbBefore: number, winProbAfter: number): number {
  const delta = Math.max(0, winProbBefore - winProbAfter);
  if (delta <= 0.3) return 100;
  const raw = 103.1668 * Math.exp(-0.052 * delta) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

/**
 * Chess.com CAPS2-style player accuracy combining:
 * 1) Harmonic mean (strongly reflects blunders/mistakes, just like CAPS2/Lichess)
 * 2) Volatility-weighted mean (weights critical turning points higher)
 */
export function calculatePlayerAccuracy(moves: AnalyzedMove[], color: 'w' | 'b'): number {
  const sideMoves = moves.filter((m) => m.color === color);
  if (sideMoves.length === 0) return 0;

  let weightedSum = 0;
  let totalWeight = 0;
  let harmonicDenom = 0;
  let harmonicCount = 0;

  for (let i = 0; i < sideMoves.length; i++) {
    const m = sideMoves[i];

    // Book moves count positively with moderate weight
    if (m.classification === 'book') {
      weightedSum += 100 * 0.6;
      totalWeight += 0.6;
      harmonicDenom += 1 / 100;
      harmonicCount += 1;
      continue;
    }

    const acc = Math.max(0, Math.min(100, m.moveAccuracy));

    // Weight sharp/critical positions higher (volatility weight)
    const swing = Math.abs(m.winProbBefore - m.winProbAfter);
    const criticality =
      m.winProbBefore >= 18 && m.winProbBefore <= 82 ? 1.2 : 0.8;
    const weight = Math.max(0.5, Math.min(4.0, criticality + swing * 0.055));

    weightedSum += acc * weight;
    totalWeight += weight;

    // Harmonic mean with floor at 2.0 to prevent division-by-zero on mate blunders
    harmonicDenom += 1 / Math.max(2, acc);
    harmonicCount += 1;
  }

  if (totalWeight <= 0 || harmonicCount <= 0) return 0;

  const volatilityMean = weightedSum / totalWeight;
  const harmonicMean = harmonicCount / harmonicDenom;
  const combined = harmonicMean * 0.52 + volatilityMean * 0.48;

  return Math.round(Math.max(0, Math.min(100, combined)) * 10) / 10;
}

// ---------------------------------------------------------------------------
// 2. Helpers: Material & UCI-to-SAN conversion
// ---------------------------------------------------------------------------

export function materialForColor(fen: string, color: 'w' | 'b'): number {
  const chess = new Chess(fen);
  let total = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (sq && sq.color === color) {
        total += PIECE_VALUE[sq.type];
      }
    }
  }
  return total;
}

export function uciLineToSan(
  startFen: string,
  uciMoves: string[]
): { san: string[]; sanDe: string[] } {
  const chess = new Chess(startFen);
  const san: string[] = [];
  const sanDe: string[] = [];

  for (const uci of uciMoves) {
    if (!uci || uci.length < 4) break;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length >= 5 ? uci[4] : undefined;
    try {
      const moved = chess.move({ from, to, promotion });
      if (!moved) break;
      san.push(moved.san);
      sanDe.push(sanToGerman(moved.san));
    } catch {
      break;
    }
  }

  return { san, sanDe };
}

export function formatEvalLabel(score: EvalScore): string {
  if (score.mate !== null) {
    const absM = Math.abs(score.mate);
    if (absM === 0) return '#';
    return `${score.mate > 0 ? '' : '-'}M${absM}`;
  }
  const pawns = score.cp / 100;
  const sign = pawns > 0.04 ? '+' : '';
  return `${sign}${pawns.toFixed(2).replace('.', ',')}`;
}

// ---------------------------------------------------------------------------
// 3. Move Classification (Exact 10 Categories)
// ---------------------------------------------------------------------------

export interface ClassifyMoveInput {
  ply: number;
  color: 'w' | 'b';
  uci: string;
  piece: PieceSymbol;
  from: string;
  to: string;
  captured?: PieceSymbol;
  isCheckmate: boolean;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EvalScore;
  evalAfter: EvalScore;
  secondBestEval: EvalScore | null;
  bestMoveUci: string | null;
  winProbBefore: number;
  winProbAfter: number;
  isBook: boolean;
  prevOpponentClassification: MoveClassification | null;
}

function isRealSacrifice(input: ClassifyMoveInput): boolean {
  // Don't classify simple pawn pushes or king moves as brilliant sacrifices
  if (input.piece === 'p' || input.piece === 'k') return false;
  if (input.ply <= 6) return false;

  // Check if the moved piece can immediately be captured by a lower-value piece or is undefended
  // while leaving the mover with equal or better engine evaluation.
  const after = new Chess(input.fenAfter);
  const oppMoves = after.moves({ verbose: true });
  const capturesToDest = oppMoves.filter((m) => m.to === input.to && m.captured);
  if (capturesToDest.length === 0) return false;

  const movedVal = PIECE_VALUE[input.piece];
  const capturedVal = input.captured ? PIECE_VALUE[input.captured] : 0;

  // Did we sacrifice at least 2 points of material onto an attacked square?
  const lowestCapturerVal = Math.min(...capturesToDest.map((m) => PIECE_VALUE[m.piece]));

  // Either captured something smaller (or nothing) and opponent can take with a cheaper piece / take undefended
  const netImmediateLoss = movedVal - capturedVal;
  if (netImmediateLoss < 2) return false;

  // Verify the destination square isn't just trivially protected with equal trade
  const attackersOfDest = after.attackers(input.to as Square, input.color === 'w' ? 'b' : 'w');
  const defendersOfDest = after.attackers(input.to as Square, input.color);

  const clearlySacrificed =
    defendersOfDest.length === 0 ||
    lowestCapturerVal < movedVal ||
    attackersOfDest.length > defendersOfDest.length;

  return clearlySacrificed;
}

export function classifyMove(input: ClassifyMoveInput): MoveClassification {
  if (input.isBook) return 'book';

  const delta = Math.max(0, input.winProbBefore - input.winProbAfter);
  const isBestMove = input.bestMoveUci !== null && input.uci === input.bestMoveUci;

  // Check mate situations from mover's perspective
  const sign = input.color === 'w' ? 1 : -1;
  const hadForcedMate = input.evalBefore.mate !== null && input.evalBefore.mate * sign > 0;
  const keptForcedMate = input.evalAfter.mate !== null && input.evalAfter.mate * sign > 0;
  const allowedOppMate = input.evalAfter.mate !== null && input.evalAfter.mate * sign < 0;
  const alreadyOppMate = input.evalBefore.mate !== null && input.evalBefore.mate * sign < 0;

  // Delivered checkmate
  if (input.isCheckmate) return 'best';

  // Allowed forced mate when opponent didn't have one before -> Blunder
  if (allowedOppMate && !alreadyOppMate) {
    return 'blunder';
  }

  // Missed forced checkmate
  if (hadForcedMate && !keptForcedMate) {
    // Still winning strongly? -> Miss; threw away game? -> Blunder
    return input.winProbAfter >= 60 ? 'miss' : 'blunder';
  }

  // 1. Brilliant (!!) — real material sacrifice keeping/improving win prob in a non-trivial position
  if (
    delta <= 2.5 &&
    input.winProbBefore >= 25 &&
    input.winProbBefore <= 86 &&
    input.winProbAfter >= input.winProbBefore - 2.0 &&
    isRealSacrifice(input)
  ) {
    return 'brilliant';
  }

  // 2. Great (!) — only good move (huge gap between best and 2nd best in MultiPV=2)
  if ((isBestMove || delta <= 1.0) && input.secondBestEval && input.winProbBefore >= 18 && input.winProbBefore <= 85) {
    const wpBest = input.winProbBefore;
    const wpSecond = winProbForColor(input.secondBestEval, input.color);
    const gap = wpBest - wpSecond;
    if (gap >= 15) {
      return 'great';
    }
  }

  // 3. Best / 4. Excellent / 5. Good
  if (isBestMove || delta <= 0.5) return 'best';
  if (delta <= 2.0) return 'excellent';
  if (delta <= 5.0) return 'good';

  // 6. Inaccuracy
  if (delta <= 10.0) return 'inaccuracy';

  // 7. Miss (Verpasst) vs Mistake vs Blunder
  const oppJustBlundered =
    input.prevOpponentClassification === 'blunder' ||
    input.prevOpponentClassification === 'mistake' ||
    input.prevOpponentClassification === 'miss';

  if (oppJustBlundered && delta > 10.0 && input.winProbBefore >= 58 && input.winProbAfter >= 38) {
    return 'miss';
  }

  // Also classify as "Miss" if player had a clear winning tactic (winProbBefore >= 68) and stayed roughly equal instead of winning
  if (delta > 14.0 && delta <= 26.0 && input.winProbBefore >= 68 && input.winProbAfter >= 45) {
    return 'miss';
  }

  if (delta <= 20.0) return 'mistake';
  return 'blunder';
}

// ---------------------------------------------------------------------------
// 4. Deterministic German Rule-Based Move Explanation Engine (0 ms, free)
// ---------------------------------------------------------------------------

interface HangingPieceInfo {
  piece: PieceSymbol;
  square: string;
}

function findHungPiece(fenAfter: string, moverColor: 'w' | 'b'): HangingPieceInfo | null {
  const chess = new Chess(fenAfter);
  const oppColor = moverColor === 'w' ? 'b' : 'w';
  const board = chess.board();

  let bestHung: HangingPieceInfo | null = null;
  let bestVal = 0;

  for (const row of board) {
    for (const sq of row) {
      if (!sq || sq.color !== moverColor || sq.type === 'k') continue;
      const val = PIECE_VALUE[sq.type];
      if (val < 3) continue; // Focus on minor/major pieces

      const attackers = chess.attackers(sq.square, oppColor);
      if (attackers.length === 0) continue;
      const defenders = chess.attackers(sq.square, moverColor);

      const attackedByCheaper = attackers.some((atkSq) => {
        const p = chess.get(atkSq);
        return p && PIECE_VALUE[p.type] < val;
      });

      if ((defenders.length === 0 || attackedByCheaper) && val > bestVal) {
        bestVal = val;
        bestHung = { piece: sq.type, square: sq.square };
      }
    }
  }

  return bestHung;
}

function detectForkOrHighValueAttack(
  fenAfter: string,
  destSquare: string,
  movedPiece: PieceSymbol,
  moverColor: 'w' | 'b'
): string | null {
  const chess = new Chess(fenAfter);
  const oppColor = moverColor === 'w' ? 'b' : 'w';
  // Temporarily inspect squares attacked by the moved piece on destSquare
  // We check every opponent piece on board to see if `destSquare` is among its attackers.
  const attackedTargets: Array<{ type: PieceSymbol; square: string }> = [];

  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.color !== oppColor) continue;
      if (sq.type === 'p') continue;
      const atks = chess.attackers(sq.square, moverColor);
      if (atks.includes(destSquare as Square)) {
        attackedTargets.push({ type: sq.type, square: sq.square });
      }
    }
  }

  if (attackedTargets.length >= 2) {
    const sorted = attackedTargets.sort((a, b) => PIECE_VALUE[b.type] - PIECE_VALUE[a.type]);
    return `greift gleichzeitig ${PIECE_GENITIVE_DE[sorted[0].type]} auf ${sorted[0].square} und ${PIECE_GENITIVE_DE[sorted[1].type]} auf ${sorted[1].square} an (Gabel/Doppelangriff)`;
  }

  if (attackedTargets.length === 1) {
    const target = attackedTargets[0];
    if (target.type !== 'k' && PIECE_VALUE[target.type] > PIECE_VALUE[movedPiece]) {
      return `greift ${PIECE_GENITIVE_DE[target.type]} auf ${target.square} direkt an`;
    }
  }

  return null;
}

function lostCastlingRight(fenBefore: string, fenAfter: string, color: 'w' | 'b', isCastle: boolean): boolean {
  if (isCastle) return false;
  const castBefore = fenBefore.split(' ')[2] || '-';
  const castAfter = fenAfter.split(' ')[2] || '-';
  const regex = color === 'w' ? /[KQ]/ : /[kq]/;
  return regex.test(castBefore) && !regex.test(castAfter);
}

function wasCapturedPieceUndefended(fenBefore: string, toSquare: string, oppColor: 'w' | 'b'): boolean {
  const before = new Chess(fenBefore);
  const defenders = before.attackers(toSquare as Square, oppColor);
  return defenders.length === 0;
}

export function buildMoveHeadline(move: {
  sanDe: string;
  classification: MoveClassification;
  isLastBookMove: boolean;
}): string {
  if (move.classification === 'book') {
    return move.isLastBookMove
      ? `${move.sanDe} ist der letzte Theoriezug`
      : `${move.sanDe} ist ein Theoriezug`;
  }

  switch (move.classification) {
    case 'brilliant':
      return `${move.sanDe} ist brillant!!`;
    case 'great':
      return `${move.sanDe} ist ein großartiger Zug!`;
    case 'best':
      return `${move.sanDe} ist am besten`;
    case 'excellent':
      return `${move.sanDe} ist exzellent`;
    case 'good':
      return `${move.sanDe} ist gut`;
    case 'inaccuracy':
      return `${move.sanDe} ist ungenau`;
    case 'mistake':
      return `${move.sanDe} ist ein Fehler`;
    case 'miss':
      return `${move.sanDe} verpasst eine Chance`;
    case 'blunder':
      return `${move.sanDe} ist ein Patzer`;
  }
}

const CENTER_SQUARES = new Set(['d4', 'd5', 'e4', 'e5', 'c4', 'c5', 'f4', 'f5']);

function describeBestMoveReason(
  fenBefore: string,
  bestMoveUci: string | null | undefined,
  moverColor: 'w' | 'b',
  ply: number
): string | null {
  if (!bestMoveUci || bestMoveUci.length < 4) return null;
  try {
    const before = new Chess(fenBefore);
    const oppColor = moverColor === 'w' ? 'b' : 'w';
    const from = bestMoveUci.slice(0, 2) as Square;
    const to = bestMoveUci.slice(2, 4) as Square;
    const promotion = bestMoveUci.length >= 5 ? bestMoveUci[4] : undefined;

    const movingPieceBefore = before.get(from);
    const wasThreatenedBefore =
      movingPieceBefore &&
      PIECE_VALUE[movingPieceBefore.type] >= 3 &&
      before.attackers(from, oppColor).length > before.attackers(from, moverColor).length;
    const targetUndefended =
      Boolean(before.get(to)) && before.attackers(to, oppColor).length === 0;

    const mv = before.move({ from, to, promotion });
    if (!mv) return null;

    if (before.isCheckmate()) return 'setzt sofort schachmatt';
    if (mv.promotion) return `wandelt den Bauern in ${PIECE_ACCUSATIVE_DE[mv.promotion]} um`;
    if (mv.san === 'O-O' || mv.san === 'O-O-O') {
      return 'bringt den König per Rochade in Sicherheit und aktiviert den Turm';
    }
    if (mv.captured && targetUndefended) {
      return `gewinnt ${PIECE_ACCUSATIVE_DE[mv.captured]} auf ${to} umsonst`;
    }
    if (mv.captured && PIECE_VALUE[mv.captured] > PIECE_VALUE[mv.piece]) {
      return `gewinnt Material durch Schlagen auf ${to}`;
    }
    if (wasThreatenedBefore && before.attackers(to, oppColor).length === 0) {
      return `rettet ${PIECE_GENITIVE_DE[mv.piece]} in Sicherheit`;
    }
    const fork = detectForkOrHighValueAttack(before.fen(), to, mv.piece, moverColor);
    if (fork) return fork;
    if (before.inCheck()) return 'setzt den gegnerischen König mit Schach unter Druck';
    if (mv.captured) return `tauscht günstig auf ${to} ab und hält die Initiative`;
    if (ply <= 18 && (mv.piece === 'n' || mv.piece === 'b') && (from[1] === '1' || from[1] === '8')) {
      return `entwickelt ${PIECE_GENITIVE_DE[mv.piece]} aktiv ins Spiel`;
    }
    if (CENTER_SQUARES.has(to)) {
      return `stärkt die Kontrolle über das Zentrum (${to})`;
    }
    if (mv.piece === 'r' && (to[0] === 'd' || to[0] === 'e' || to[0] === 'c')) {
      return `aktiviert den Turm auf einer zentralen Linie (${to})`;
    }
    return null;
  } catch {
    return null;
  }
}

export function generateRuleExplanation(ctx: {
  ply: number;
  color: 'w' | 'b';
  sanDe: string;
  piece: PieceSymbol;
  from: string;
  to: string;
  captured?: PieceSymbol;
  promotion?: PieceSymbol;
  isCheck: boolean;
  isCheckmate: boolean;
  isCastle: boolean;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EvalScore;
  evalAfter: EvalScore;
  bestMoveUci?: string | null;
  bestMoveSanDe: string | null;
  replyMoveSanDe: string | null;
  pvLineSanDe?: string[];
  classification: MoveClassification;
  openingName: string | null;
  isLastBookMove: boolean;
}): string {
  const sign = ctx.color === 'w' ? 1 : -1;
  const oppColor = ctx.color === 'w' ? 'b' : 'w';
  const beforeChess = new Chess(ctx.fenBefore);
  const wasInCheck = beforeChess.inCheck();

  // Checkmate delivered
  if (ctx.isCheckmate) {
    return `Schachmatt! ${ctx.sanDe} beendet die Partie sofort.`;
  }

  // Book move
  if (ctx.classification === 'book') {
    if (ctx.isLastBookMove && ctx.openingName) {
      return `Bekannter Theoriezug in „${ctx.openingName}“. Ab hier beginnt das eigenständige Mittelspiel.`;
    }
    if (ctx.openingName) {
      return `Standard-Theoriezug in „${ctx.openingName}“ mit solider Entwicklung.`;
    }
    return 'Solider, bekannter Theoriezug in der Eröffnung.';
  }

  const hadForcedMate = ctx.evalBefore.mate !== null && ctx.evalBefore.mate * sign > 0;
  const keptForcedMate = ctx.evalAfter.mate !== null && ctx.evalAfter.mate * sign > 0;
  const allowedOppMate = ctx.evalAfter.mate !== null && ctx.evalAfter.mate * sign < 0;

  const bestReason = describeBestMoveReason(ctx.fenBefore, ctx.bestMoveUci, ctx.color, ctx.ply);
  const betterSuffix =
    ctx.bestMoveSanDe && ctx.bestMoveSanDe !== ctx.sanDe
      ? bestReason
        ? ` Besser war ${ctx.bestMoveSanDe} (${bestReason}).`
        : ` Besser war ${ctx.bestMoveSanDe}.`
      : '';

  // --- Negative moves (concrete consequence + actionable improvement) ---
  if (
    ctx.classification === 'blunder' ||
    ctx.classification === 'mistake' ||
    ctx.classification === 'miss' ||
    ctx.classification === 'inaccuracy'
  ) {
    if (allowedOppMate) {
      const m = Math.abs(ctx.evalAfter.mate ?? 1);
      const replyHint = ctx.replyMoveSanDe ? ` nach ${ctx.replyMoveSanDe}` : '';
      return `Lässt ein erzwungenes Matt in ${m} ${m === 1 ? 'Zug' : 'Zügen'}${replyHint} zu.${betterSuffix}`;
    }

    if (hadForcedMate && !keptForcedMate) {
      return `Übersieht ein erzwungenes Matt.${
        ctx.bestMoveSanDe
          ? ` Mit ${ctx.bestMoveSanDe} wäre der Gewinn direkt forciert gewesen.`
          : ''
      }`;
    }

    if (ctx.classification === 'miss') {
      if (ctx.bestMoveSanDe && bestReason) {
        return `Verpasst eine starke taktische Chance: ${ctx.bestMoveSanDe} ${bestReason} und hätte dir klaren Vorteil gesichert.`;
      }
      return `Verpasst einen klaren taktischen Vorteil.${
        ctx.bestMoveSanDe ? ` ${ctx.bestMoveSanDe} hätte die Stellung entscheidend zu deinen Gunsten gekippt.` : ''
      }`;
    }

    const hung = findHungPiece(ctx.fenAfter, ctx.color);
    if (hung) {
      const replyHint = ctx.replyMoveSanDe ? ` (Gegner droht ${ctx.replyMoveSanDe})` : '';
      return `Stellt ${PIECE_ACCUSATIVE_DE[hung.piece]} auf ${hung.square} ungeschützt oder ungünstig ein${replyHint}.${betterSuffix}`;
    }

    if (lostCastlingRight(ctx.fenBefore, ctx.fenAfter, ctx.color, ctx.isCastle)) {
      return `Kostet unnötig das Rochaderecht und lässt den König unsicher im Zentrum stehen.${betterSuffix}`;
    }

    const replyHint = ctx.replyMoveSanDe
      ? ` Der Gegner erhält mit ${ctx.replyMoveSanDe} starkes Gegenspiel.`
      : '';

    if (ctx.classification === 'blunder') {
      return `Gibt entscheidenden Vorteil oder Material ab.${replyHint}${betterSuffix}`;
    }
    if (ctx.classification === 'mistake') {
      return `Schwächt die eigene Stellung spürbar.${replyHint}${betterSuffix}`;
    }
    return `Gibt etwas Initiative oder Figurenaktivität ab.${betterSuffix}`;
  }

  // --- Positive moves (Brilliant, Great, Best, Excellent, Good) ---
  if (ctx.classification === 'brilliant') {
    return `Starkes Materialopfer! Trotz Einsatz übernimmt ${ctx.sanDe} die Initiative und erzeugt unwiderstehlichen Angriffsdruck.`;
  }

  if (ctx.classification === 'great') {
    if (wasInCheck) {
      return `Einziger starker Zug, um das Schach sauber abzuwehren und die Stellung zusammenzuhalten.`;
    }
    return `Der einzige wirklich starke Zug in dieser kritischen Stellung — alle Alternativen hätten klar schlechter gestanden.`;
  }

  if (ctx.promotion) {
    return `Wandelt den Bauern in ${PIECE_ACCUSATIVE_DE[ctx.promotion]} um und schafft entscheidenden Materialvorteil.`;
  }

  if (ctx.isCastle) {
    return 'Bringt den König per Rochade in Sicherheit und verbindet die Türme.';
  }

  if (ctx.captured && wasCapturedPieceUndefended(ctx.fenBefore, ctx.to, oppColor)) {
    return `Schlägt ${PIECE_ACCUSATIVE_DE[ctx.captured]} auf ${ctx.to}, der ungedeckt stand, und gewinnt klares Material.`;
  }

  if (wasInCheck) {
    return `Wehrt das gegnerische Schach sauber ab und stabilisiert die Stellung.`;
  }

  const tacticalNote = detectForkOrHighValueAttack(ctx.fenAfter, ctx.to, ctx.piece, ctx.color);
  if (tacticalNote) {
    return `Starker aktiver Zug: ${ctx.sanDe} ${tacticalNote}.`;
  }

  if (keptForcedMate) {
    const m = Math.abs(ctx.evalAfter.mate ?? 1);
    return `Hält den forcierten Mattangriff in ${m} ${m === 1 ? 'Zug' : 'Zügen'} konsequent aufrecht.`;
  }

  if (ctx.captured) {
    return `Schlägt ${PIECE_ACCUSATIVE_DE[ctx.captured]} auf ${ctx.to} und verbessert die Stellung.`;
  }

  if (ctx.isCheck) {
    return `Setzt den gegnerischen König mit Schach unter Druck und gewinnt wichtiges Tempo.`;
  }

  if (ctx.ply <= 18 && (ctx.piece === 'n' || ctx.piece === 'b') && (ctx.from[1] === '1' || ctx.from[1] === '8')) {
    return `Entwickelt ${PIECE_GENITIVE_DE[ctx.piece]} aktiv ins Spiel und verbessert die Figurenkoordination.`;
  }

  if (CENTER_SQUARES.has(ctx.to)) {
    return `Sichert wichtige Raum- und Zentrumskontrolle auf ${ctx.to} und hält deine Figuren aktiv.`;
  }

  if (ctx.classification === 'best') {
    return 'Stärkster Engine-Zug in dieser Stellung — hält Druck, Sicherheit und Figurenaktivität optimal hoch.';
  }
  if (ctx.classification === 'excellent') {
    return 'Sehr präziser Zug, praktisch genauso stark wie die Top-Empfehlung der Engine.';
  }
  return 'Solider, vernünftiger Zug, der die eigene Struktur intakt hält.';
}

// ---------------------------------------------------------------------------
// 5. Summary Counts, Estimated ELO & Phase Ratings (Screen B)
// ---------------------------------------------------------------------------

export function createEmptySideCounts(): SideCounts {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

export function computeSummaryCounts(moves: AnalyzedMove[]): SummaryCounts {
  const white = createEmptySideCounts();
  const black = createEmptySideCounts();
  for (const m of moves) {
    if (m.color === 'w') white[m.classification]++;
    else black[m.classification]++;
  }
  return { white, black };
}

/**
 * Chess.com-like Estimated Game ELO based on accuracy + rating context.
 * Drops realistically to 100-350 on blunder-heavy (<50%) games and scales to 2800+ on 95%+.
 */
export function estimateGameElo(
  playerRating: number | null,
  opponentRating: number | null,
  accuracy: number
): number {
  const baseRating = opponentRating ?? playerRating ?? 1000;

  let accuracyCurve: number;
  if (accuracy >= 95) {
    accuracyCurve = 2450 + (accuracy - 95) * 120;
  } else if (accuracy >= 85) {
    accuracyCurve = 1750 + (accuracy - 85) * 70;
  } else if (accuracy >= 70) {
    accuracyCurve = 950 + (accuracy - 70) * 53;
  } else if (accuracy >= 55) {
    accuracyCurve = 400 + (accuracy - 55) * 36.6;
  } else if (accuracy >= 40) {
    accuracyCurve = 120 + (accuracy - 40) * 18.6;
  } else {
    accuracyCurve = 100;
  }

  // Context adjustment from game rating (smaller weight when accuracy is very low)
  const ratingContextWeight = accuracy < 55 ? 0.2 : 0.35;
  const ratingAnchored = Math.max(100, baseRating + (accuracy - 72) * 18);

  const blended =
    accuracyCurve * (1 - ratingContextWeight) + ratingAnchored * ratingContextWeight;
  const rounded = Math.round(blended / 50) * 50;
  return Math.max(100, Math.min(3100, rounded));
}

function gradeFromScore(score: number | null): PhaseGrade {
  if (score === null) return 'na';
  if (score >= 85) return 'great';
  if (score >= 70) return 'good';
  if (score >= 52) return 'ok';
  return 'weak';
}

function avgAccuracy(moves: AnalyzedMove[]): number | null {
  if (moves.length === 0) return null;
  const sum = moves.reduce((acc, m) => acc + (m.classification === 'book' ? 96 : m.moveAccuracy), 0);
  return Math.round((sum / moves.length) * 10) / 10;
}

function countNonPawnMaterial(fen: string): number {
  const chess = new Chess(fen);
  let total = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (sq && sq.type !== 'p' && sq.type !== 'k') {
        total += PIECE_VALUE[sq.type];
      }
    }
  }
  return total;
}

export function computePhaseRatings(moves: AnalyzedMove[]): PhaseRatingEntry[] {
  const splitByColor = (list: AnalyzedMove[]) => ({
    w: list.filter((m) => m.color === 'w'),
    b: list.filter((m) => m.color === 'b'),
  });

  // Opening: up to ply 20 or until 2 moves after last book move
  const lastBookPly = moves.reduce((acc, m) => (m.classification === 'book' ? m.ply : acc), 0);
  const openingEndPly = Math.max(16, Math.min(24, lastBookPly + 4));
  const openingMoves = moves.filter((m) => m.ply <= openingEndPly);

  // Endgame: positions where total non-pawn material on board <= 26 (roughly Q+R or less per side)
  const endgameMoves = moves.filter(
    (m) => m.ply > openingEndPly && countNonPawnMaterial(m.fenBefore) <= 26
  );

  // Tactics: sharp moves (captures, checks, promotions, or swings/high MultiPV gap)
  const tacticalMoves = moves.filter(
    (m) =>
      m.classification !== 'book' &&
      (Boolean(m.captured) ||
        m.isCheck ||
        Boolean(m.promotion) ||
        Math.abs(m.winProbBefore - m.winProbAfter) >= 8)
  );

  // Strategy: quiet non-book positional moves
  const strategyMoves = moves.filter(
    (m) =>
      m.classification !== 'book' &&
      !m.captured &&
      !m.isCheck &&
      !m.promotion
  );

  const phases: Array<{
    phase: PhaseRatingEntry['phase'];
    label: string;
    list: AnalyzedMove[];
  }> = [
    { phase: 'opening', label: 'Eröffnung', list: openingMoves },
    { phase: 'tactics', label: 'Taktiken', list: tacticalMoves },
    { phase: 'strategy', label: 'Strategie', list: strategyMoves },
    { phase: 'endgame', label: 'Endspiel', list: endgameMoves },
  ];

  return phases.map(({ phase, label, list }) => {
    const bySide = splitByColor(list);
    const whiteScore = avgAccuracy(bySide.w);
    const blackScore = avgAccuracy(bySide.b);
    return {
      phase,
      label,
      whiteScore,
      blackScore,
      whiteGrade: gradeFromScore(whiteScore),
      blackGrade: gradeFromScore(blackScore),
    };
  });
}

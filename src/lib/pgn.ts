import { Chess, type PieceSymbol } from 'chess.js';
import type { GameRecord } from '@/types/chess';

const PIECE_VALUES: Record<Exclude<PieceSymbol, 'k'>, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
};

const STARTING_COUNTS: Record<Exclude<PieceSymbol, 'k'>, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1,
};

const GERMAN_PIECE_MAP: Record<string, string> = {
  K: 'K',
  Q: 'D',
  R: 'T',
  B: 'L',
  N: 'S',
};

/**
 * Converts English SAN (e.g. "Nf3", "Qxd5+", "e8=Q#") into German SAN ("Sf3", "Dxd5+", "e8=D#").
 */
export function sanToGerman(san: string): string {
  if (!san) return '';
  if (san.startsWith('O-O')) return san;
  let out = san;
  // Leading piece letter
  if (out[0] && GERMAN_PIECE_MAP[out[0]]) {
    out = GERMAN_PIECE_MAP[out[0]] + out.slice(1);
  }
  // Promotion piece (=Q, =R, =B, =N)
  out = out.replace(/=([QRBN])/g, (_, p: string) => `=${GERMAN_PIECE_MAP[p] ?? p}`);
  return out;
}

/**
 * Extracts per-ply [%clk ...] timestamps from a PGN movetext string.
 * Returns an array indexed by 0-based ply (index 0 = ply 1, i.e. White's 1st move).
 */
export function extractClockTimesFromPgn(pgn: string): (string | null)[] {
  if (!pgn) return [];

  // Strip PGN header tags
  const lines = pgn.split(/\r?\n/);
  const moveLines = lines.filter((line) => !line.trim().startsWith('['));
  let movetext = moveLines.join(' ').trim();

  // Remove nested RAV variations (...) iteratively
  let prev = '';
  while (prev !== movetext) {
    prev = movetext;
    movetext = movetext.replace(/\([^()]*\)/g, ' ');
  }

  // Tokenize comments {...} vs regular tokens
  const tokens: Array<{ type: 'comment' | 'token'; value: string }> = [];
  const regex = /\{([^}]*)\}|([^\s{}]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(movetext)) !== null) {
    if (match[1] !== undefined) {
      tokens.push({ type: 'comment', value: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ type: 'token', value: match[2] });
    }
  }

  const clocks: (string | null)[] = [];
  const resultTokens = new Set(['1-0', '0-1', '1/2-1/2', '*']);

  for (const t of tokens) {
    if (t.type === 'comment') {
      const clkMatch = t.value.match(/\[%clk\s+([0-9:.]+)\]/);
      if (clkMatch && clocks.length > 0) {
        clocks[clocks.length - 1] = clkMatch[1];
      }
      continue;
    }

    const v = t.value.trim();
    if (!v) continue;
    // Skip move numbers like "1.", "12...", "1..."
    if (/^\d+\.+$/.test(v)) continue;
    // Skip NAGs like "$1"
    if (/^\$\d+$/.test(v)) continue;
    // Skip game termination markers
    if (resultTokens.has(v)) continue;

    // Strip any leading move number glued to SAN e.g. "1.e4" or "1...e5"
    const cleaned = v.replace(/^\d+\.+/, '');
    if (!cleaned) continue;

    clocks.push(null);
  }

  return clocks;
}

/**
 * Formats a Chess.com [%clk 0:02:45.3] timestamp into compact clock display ("2:45" or "0:18.4").
 */
export function formatClockDisplay(clk: string | null | undefined): string | null {
  if (!clk) return null;
  const parts = clk.trim().split(':');
  if (parts.length !== 3) return clk;

  const hours = Number.parseInt(parts[0], 10) || 0;
  const minutes = Number.parseInt(parts[1], 10) || 0;
  const secFloat = Number.parseFloat(parts[2]) || 0;
  const wholeSec = Math.floor(secFloat);

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(wholeSec).padStart(2, '0')}`;
  }
  if (minutes === 0 && secFloat < 20) {
    const tenths = Math.floor((secFloat - wholeSec) * 10);
    return `0:${String(wholeSec).padStart(2, '0')}.${tenths}`;
  }
  return `${minutes}:${String(wholeSec).padStart(2, '0')}`;
}

export function extractPgnHeader(pgn: string, key: string): string | null {
  const re = new RegExp(`\\[${key}\\s+"([^"]*)"\\]`, 'i');
  const m = pgn.match(re);
  return m ? m[1].trim() : null;
}

export function extractOpeningFromPgnHeaders(pgn: string): {
  eco: string | null;
  name: string | null;
} {
  const eco = extractPgnHeader(pgn, 'ECO');
  const openingHeader = extractPgnHeader(pgn, 'Opening');
  if (openingHeader) {
    return { eco, name: openingHeader };
  }

  const ecoUrl = extractPgnHeader(pgn, 'ECOUrl');
  if (ecoUrl) {
    const slug = ecoUrl.split('/openings/')[1] ?? ecoUrl.split('/').pop() ?? '';
    if (slug) {
      // Remove move list tail like "-1.e4-e5-2.Nf3..." if present
      const withoutMoves = slug.split(/-\d+\./)[0];
      const readable = decodeURIComponent(withoutMoves)
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (readable) {
        return { eco, name: readable };
      }
    }
  }

  return { eco, name: null };
}

export function extractGameIdFromUrl(url: string, fallbackUuid?: string): string {
  if (fallbackUuid && fallbackUuid.trim()) {
    return fallbackUuid.trim();
  }
  const match = url.match(/\/game\/(?:live|daily)\/(\d+)/i);
  if (match) return `chesscom-${match[1]}`;

  const digits = url.match(/(\d{6,})/);
  if (digits) return `chesscom-${digits[1]}`;

  // Deterministic simple hash fallback
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    hash = (hash * 31 + url.charCodeAt(i)) >>> 0;
  }
  return `game-${hash.toString(16)}`;
}

export interface CapturedMaterialInfo {
  /** Pieces captured BY White (i.e. missing Black pieces, ordered Q,R,B,N,P) */
  capturedByWhite: Array<Exclude<PieceSymbol, 'k'>>;
  /** Pieces captured BY Black (i.e. missing White pieces, ordered Q,R,B,N,P) */
  capturedByBlack: Array<Exclude<PieceSymbol, 'k'>>;
  /** Material score difference from White's perspective (+3 means White is up 3) */
  materialDiff: number;
}

export function getCapturedPiecesAndMaterial(fen: string): CapturedMaterialInfo {
  const chess = new Chess(fen);
  const board = chess.board();

  const whiteOnBoard: Record<Exclude<PieceSymbol, 'k'>, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const blackOnBoard: Record<Exclude<PieceSymbol, 'k'>, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };

  let whiteMaterial = 0;
  let blackMaterial = 0;

  for (const row of board) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      if (sq.color === 'w') {
        whiteOnBoard[sq.type]++;
        whiteMaterial += PIECE_VALUES[sq.type];
      } else {
        blackOnBoard[sq.type]++;
        blackMaterial += PIECE_VALUES[sq.type];
      }
    }
  }

  const order: Array<Exclude<PieceSymbol, 'k'>> = ['q', 'r', 'b', 'n', 'p'];
  const capturedByWhite: Array<Exclude<PieceSymbol, 'k'>> = [];
  const capturedByBlack: Array<Exclude<PieceSymbol, 'k'>> = [];

  for (const piece of order) {
    const missingBlack = Math.max(0, STARTING_COUNTS[piece] - blackOnBoard[piece]);
    for (let i = 0; i < missingBlack; i++) capturedByWhite.push(piece);

    const missingWhite = Math.max(0, STARTING_COUNTS[piece] - whiteOnBoard[piece]);
    for (let i = 0; i < missingWhite; i++) capturedByBlack.push(piece);
  }

  return {
    capturedByWhite,
    capturedByBlack,
    materialDiff: whiteMaterial - blackMaterial,
  };
}

export function parseManualPgnToGameRecord(
  rawPgn: string,
  chessUsername: string,
  sourceUrl?: string
): GameRecord {
  const trimmed = rawPgn.trim();
  const chess = new Chess();
  chess.loadPgn(trimmed);

  const history = chess.history();
  if (history.length === 0) {
    throw new Error('Die PGN enthält keine gültigen Schachzüge.');
  }

  const whiteUsername = extractPgnHeader(trimmed, 'White') || 'Weiß';
  const blackUsername = extractPgnHeader(trimmed, 'Black') || 'Schwarz';
  const whiteEloStr = extractPgnHeader(trimmed, 'WhiteElo');
  const blackEloStr = extractPgnHeader(trimmed, 'BlackElo');
  const resultHeader = extractPgnHeader(trimmed, 'Result') || '*';
  const linkHeader = sourceUrl || extractPgnHeader(trimmed, 'Link') || extractPgnHeader(trimmed, 'Site') || '';
  const dateHeader = extractPgnHeader(trimmed, 'UTCDate') || extractPgnHeader(trimmed, 'Date');
  const timeHeader = extractPgnHeader(trimmed, 'EndTime') || extractPgnHeader(trimmed, 'UTCTime');
  const timeControlHeader = extractPgnHeader(trimmed, 'TimeControl') || '';

  let whiteResult = 'draw';
  let blackResult = 'draw';
  if (resultHeader === '1-0') {
    whiteResult = 'win';
    blackResult = 'resigned';
  } else if (resultHeader === '0-1') {
    whiteResult = 'resigned';
    blackResult = 'win';
  }

  let endTime = new Date().toISOString();
  if (dateHeader && /^\d{4}\.\d{2}\.\d{2}$/.test(dateHeader)) {
    const isoDate = dateHeader.replace(/\./g, '-');
    const isoTime = timeHeader && /^\d{2}:\d{2}:\d{2}$/.test(timeHeader) ? timeHeader : '12:00:00';
    const parsed = new Date(`${isoDate}T${isoTime}Z`);
    if (!Number.isNaN(parsed.getTime())) {
      endTime = parsed.toISOString();
    }
  }

  // Classify time control roughly from base seconds
  let timeClass = 'blitz';
  const baseSeconds = Number.parseInt(timeControlHeader.split('+')[0] || '', 10);
  if (!Number.isNaN(baseSeconds)) {
    if (baseSeconds < 180) timeClass = 'bullet';
    else if (baseSeconds < 600) timeClass = 'blitz';
    else if (baseSeconds < 3600) timeClass = 'rapid';
    else timeClass = 'daily';
  }

  const { eco, name } = extractOpeningFromPgnHeaders(trimmed);

  // Deterministic ID based on Link or PGN hash
  let id: string;
  if (linkHeader && linkHeader.includes('chess.com/game/')) {
    id = extractGameIdFromUrl(linkHeader);
  } else {
    let hash = 0;
    const keyStr = `${whiteUsername}|${blackUsername}|${history.join(' ')}`;
    for (let i = 0; i < keyStr.length; i++) {
      hash = (hash * 31 + keyStr.charCodeAt(i)) >>> 0;
    }
    id = `pgn-${hash.toString(16)}`;
  }

  return {
    id,
    chess_username: chessUsername,
    url: linkHeader || `https://www.chess.com/analysis`,
    pgn: trimmed,
    white_username: whiteUsername,
    white_rating: whiteEloStr && /^\d+$/.test(whiteEloStr) ? Number.parseInt(whiteEloStr, 10) : null,
    white_result: whiteResult,
    black_username: blackUsername,
    black_rating: blackEloStr && /^\d+$/.test(blackEloStr) ? Number.parseInt(blackEloStr, 10) : null,
    black_result: blackResult,
    time_class: timeClass,
    end_time: endTime,
    opening_eco: eco,
    opening_name: name,
  };
}

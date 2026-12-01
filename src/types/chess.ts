export type AnalysisPreset = 'fast' | 'standard' | 'deep';

export interface AnalysisPresetConfig {
  id: AnalysisPreset;
  label: string;
  description: string;
  movetimeMs: number;
  maxDepth: number;
  approxDuration: string;
}

export const ANALYSIS_PRESETS: Record<AnalysisPreset, AnalysisPresetConfig> = {
  fast: {
    id: 'fast',
    label: 'Schnell',
    description: 'Ideal für unterwegs — analysiert eine Partie in ca. 10–15 Sek.',
    movetimeMs: 150,
    maxDepth: 14,
    approxDuration: '~10–15 s',
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    description: 'Ausgewogene Tiefe für präzisere Taktik- und Endspielbewertung.',
    movetimeMs: 220,
    maxDepth: 16,
    approxDuration: '~18–25 s',
  },
  deep: {
    id: 'deep',
    label: 'Tief',
    description: 'Maximale Genauigkeit für wichtige oder komplexe Partien.',
    movetimeMs: 320,
    maxDepth: 18,
    approxDuration: '~30–45 s',
  },
};

export interface UserSettings {
  id: string;
  chess_username: string;
  analysis_preset: AnalysisPreset;
  auto_poll: boolean;
  sound_enabled: boolean;
  show_player_bars: boolean;
  updated_at: string;
}

export interface PlayerCacheEntry {
  username: string;
  avatar_url: string | null;
  country_code: string | null;
  fetched_at: string;
}

export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export interface ClassificationMeta {
  key: MoveClassification;
  label: string;
  symbol: string;
  color: string;
  /** Square highlight overlay rgba for origin & destination squares */
  squareHighlightFrom: string;
  squareHighlightTo: string;
  /** Shown in the collapsed 6-row summary table on Screen B */
  isPrimaryRow: boolean;
  /** Whether the "Nochmal" retry button appears on Screen C */
  isRetryable: boolean;
  /** Whether a marker dot is shown on the evaluation graph */
  showGraphMarker: boolean;
}

export const CLASSIFICATIONS: ClassificationMeta[] = [
  {
    key: 'brilliant',
    label: 'Brillant',
    symbol: '!!',
    color: '#1baca6',
    squareHighlightFrom: 'rgba(27, 172, 166, 0.42)',
    squareHighlightTo: 'rgba(27, 172, 166, 0.58)',
    isPrimaryRow: true,
    isRetryable: false,
    showGraphMarker: true,
  },
  {
    key: 'great',
    label: 'Großartig',
    symbol: '!',
    color: '#5c8bb0',
    squareHighlightFrom: 'rgba(92, 139, 176, 0.40)',
    squareHighlightTo: 'rgba(92, 139, 176, 0.56)',
    isPrimaryRow: true,
    isRetryable: false,
    showGraphMarker: false,
  },
  {
    key: 'best',
    label: 'Am besten',
    symbol: '★',
    color: '#96bc4b',
    squareHighlightFrom: 'rgba(150, 188, 75, 0.36)',
    squareHighlightTo: 'rgba(150, 188, 75, 0.52)',
    isPrimaryRow: true,
    isRetryable: false,
    showGraphMarker: false,
  },
  {
    key: 'excellent',
    label: 'Exzellent',
    symbol: '👍',
    color: '#96bc4b',
    squareHighlightFrom: 'rgba(150, 188, 75, 0.30)',
    squareHighlightTo: 'rgba(150, 188, 75, 0.45)',
    isPrimaryRow: false,
    isRetryable: false,
    showGraphMarker: false,
  },
  {
    key: 'good',
    label: 'Gut',
    symbol: '✓',
    color: '#96af8b',
    squareHighlightFrom: 'rgba(246, 246, 105, 0.36)',
    squareHighlightTo: 'rgba(246, 246, 105, 0.50)',
    isPrimaryRow: false,
    isRetryable: false,
    showGraphMarker: false,
  },
  {
    key: 'book',
    label: 'Theoriezug',
    symbol: '📖',
    color: '#a88865',
    squareHighlightFrom: 'rgba(168, 136, 101, 0.36)',
    squareHighlightTo: 'rgba(168, 136, 101, 0.52)',
    isPrimaryRow: false,
    isRetryable: false,
    showGraphMarker: false,
  },
  {
    key: 'inaccuracy',
    label: 'Ungenau',
    symbol: '?!',
    color: '#f7c631',
    squareHighlightFrom: 'rgba(247, 198, 49, 0.38)',
    squareHighlightTo: 'rgba(247, 198, 49, 0.54)',
    isPrimaryRow: false,
    isRetryable: false,
    showGraphMarker: false,
  },
  {
    key: 'mistake',
    label: 'Fehler',
    symbol: '?',
    color: '#e6912c',
    squareHighlightFrom: 'rgba(230, 145, 44, 0.40)',
    squareHighlightTo: 'rgba(230, 145, 44, 0.58)',
    isPrimaryRow: true,
    isRetryable: true,
    showGraphMarker: true,
  },
  {
    key: 'miss',
    label: 'Verpasst',
    symbol: 'X',
    color: '#ff7769',
    squareHighlightFrom: 'rgba(255, 119, 105, 0.42)',
    squareHighlightTo: 'rgba(255, 119, 105, 0.60)',
    isPrimaryRow: true,
    isRetryable: true,
    showGraphMarker: true,
  },
  {
    key: 'blunder',
    label: 'Patzer',
    symbol: '??',
    color: '#ca3431',
    squareHighlightFrom: 'rgba(202, 52, 49, 0.44)',
    squareHighlightTo: 'rgba(202, 52, 49, 0.62)',
    isPrimaryRow: true,
    isRetryable: true,
    showGraphMarker: true,
  },
];

export const CLASSIFICATION_MAP: Record<MoveClassification, ClassificationMeta> =
  CLASSIFICATIONS.reduce(
    (acc, item) => {
      acc[item.key] = item;
      return acc;
    },
    {} as Record<MoveClassification, ClassificationMeta>
  );

/** Evaluation from White's perspective */
export interface EvalScore {
  /** Centipawns from White's perspective (+ favors White, - favors Black) */
  cp: number;
  /** Mate in N moves from White's perspective (+N = White mates in N, -N = Black mates in N) */
  mate: number | null;
}

export interface AnalyzedMove {
  /** 1-based half-move (ply) index */
  ply: number;
  /** Full move number (1, 1, 2, 2, ...) */
  moveNumber: number;
  /** Side that made this move */
  color: 'w' | 'b';
  /** Standard Algebraic Notation (English, from chess.js, e.g. Nf3, Qxd5+) */
  san: string;
  /** German Algebraic Notation for display (e.g. Sf3, Dxd5+) */
  sanDe: string;
  /** UCI move string (e.g. g1f3, e7e8q) */
  uci: string;
  from: string;
  to: string;
  piece: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
  captured?: 'p' | 'n' | 'b' | 'r' | 'q';
  promotion?: 'n' | 'b' | 'r' | 'q';
  isCheck: boolean;
  isCheckmate: boolean;
  isCastle: boolean;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EvalScore;
  evalAfter: EvalScore;
  /** Win probability (0..100) from the mover's perspective before/after the move */
  winProbBefore: number;
  winProbAfter: number;
  /** Accuracy score (0..100) for this individual move */
  moveAccuracy: number;
  /** Engine's best move in the position BEFORE this move was played */
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  bestMoveSanDe: string | null;
  /** Best continuation (PV line) starting from bestMove (UCI strings, 4-6 half-moves) */
  pvLineUci: string[];
  /** PV line in English SAN */
  pvLineSan: string[];
  /** PV line in German SAN */
  pvLineSanDe: string[];
  /** Opponent's best immediate reply after the played move (UCI), for light-blue arrow */
  replyMoveUci: string | null;
  replyMoveSanDe: string | null;
  /** Second-best move eval from White's perspective (for MultiPV=2 "Großartig" detection) */
  secondBestEval: EvalScore | null;
  classification: MoveClassification;
  /** Deterministic German 1-2 sentence explanation */
  ruleExplanation: string;
  /** Optional headline override (e.g. "Sc3 ist der letzte Theoriezug") */
  headline: string;
  /** Opening info if this move is a book move */
  openingEco: string | null;
  openingName: string | null;
  isLastBookMove: boolean;
  /** Remaining clock time extracted from [%clk ...] e.g. "0:03:12.4" */
  clockTime: string | null;
}

export type SideCounts = Record<MoveClassification, number>;

export interface SummaryCounts {
  white: SideCounts;
  black: SideCounts;
}

export type PhaseGrade = 'great' | 'good' | 'ok' | 'weak' | 'na';

export interface PhaseRatingEntry {
  phase: 'opening' | 'tactics' | 'strategy' | 'endgame';
  label: string;
  whiteGrade: PhaseGrade;
  blackGrade: PhaseGrade;
  whiteScore: number | null;
  blackScore: number | null;
}

export interface GameAnalysis {
  game_id: string;
  analysis_preset: AnalysisPreset;
  white_accuracy: number;
  black_accuracy: number;
  white_est_elo: number;
  black_est_elo: number;
  summary_counts: SummaryCounts;
  phase_ratings: PhaseRatingEntry[];
  moves_data: AnalyzedMove[];
  analyzed_at: string;
}

export interface GameRecord {
  id: string;
  chess_username: string;
  url: string;
  pgn: string;
  white_username: string;
  white_rating: number | null;
  white_result: string;
  black_username: string;
  black_rating: number | null;
  black_result: string;
  time_class: string;
  end_time: string;
  opening_eco: string | null;
  opening_name: string | null;
  created_at?: string;
}

export interface GameListItem extends GameRecord {
  white_avatar: string | null;
  black_avatar: string | null;
  analysis_summary: {
    analysis_preset: AnalysisPreset;
    white_accuracy: number;
    black_accuracy: number;
    white_est_elo: number;
    black_est_elo: number;
    analyzed_at: string;
  } | null;
}

export interface OpeningStats {
  eco: string | null;
  name: string;
  gamesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
}

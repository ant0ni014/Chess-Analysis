'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  Search,
  ArrowUpDown,
  Settings,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Play,
  Square as StopIcon,
  Star,
  Sparkles,
  BookOpen,
  Undo2,
  X,
} from 'lucide-react';
import {
  CLASSIFICATION_MAP,
  type AnalyzedMove,
  type EvalScore,
  type GameAnalysis,
  type GameRecord,
  type OpeningStats,
  type UserSettings,
} from '@/types/chess';
import {
  formatEvalLabel,
  uciLineToSan,
  winProbForColor,
  winProbWhite,
} from '@/lib/analysis-engine';
import {
  formatClockDisplay,
  getCapturedPiecesAndMaterial,
  sanToGerman,
} from '@/lib/pgn';
import { playMoveSound } from '@/lib/sounds';
import { StockfishEngine, type EngineLine } from '@/lib/stockfish-worker';
import { ChessBoard, type BoardArrow } from '@/components/ChessBoard';
import { ClassificationBadge } from '@/components/ClassificationBadge';
import { PlayerAvatar } from '@/components/PlayerAvatar';
import { ExplainDrawer } from '@/components/ExplainDrawer';

interface MoveReviewScreenProps {
  game: GameRecord & { white_avatar: string | null; black_avatar: string | null };
  analysis: GameAnalysis;
  settings: UserSettings;
  openingStats: OpeningStats | null;
  initialPly?: number;
  initialFreeAnalysis?: boolean;
  onBackToSummary: () => void;
  onOpenSettings: () => void;
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const CAPTURED_UNICODE: Record<string, string> = {
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};

function MiniPieceIcon({ piece, color }: { piece: string; color: 'w' | 'b' }) {
  if (piece === 'p') return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/pieces/${color}${piece.toUpperCase()}.svg`}
      alt=""
      className="inline-block h-4 w-4 shrink-0 object-contain"
    />
  );
}

/**
 * Screen C: Move-by-Move Game Review — strictly `100dvh`, zero page scrolling.
 * Implements all 6 vertical zones + optional toggleable compact player bars.
 */
export function MoveReviewScreen({
  game,
  analysis,
  settings,
  openingStats,
  initialPly = 1,
  initialFreeAnalysis = false,
  onBackToSummary,
  onOpenSettings,
}: MoveReviewScreenProps) {
  const moves = analysis.moves_data;
  const totalPlies = moves.length;

  // Auto-orient board so antonPN (chess_username) is always at the bottom
  const defaultOrientation: 'white' | 'black' = useMemo(() => {
    const lowerUser = settings.chess_username.trim().toLowerCase();
    if (game.black_username.toLowerCase() === lowerUser) return 'black';
    return 'white';
  }, [game.black_username, settings.chess_username]);

  const [orientation, setOrientation] = useState<'white' | 'black'>(defaultOrientation);
  const [currentPly, setCurrentPly] = useState<number>(() =>
    Math.max(0, Math.min(totalPlies, initialPly))
  );

  // Overlay & Feature States
  const [showBestArrow, setShowBestArrow] = useState(false);
  const [explainOpen, setExplainOpen] = useState(false);

  // "Nochmal" (Interactive Retry) State
  const [retryState, setRetryState] = useState<{
    active: boolean;
    fen: string;
    evaluating: boolean;
    feedback: { status: 'prompt' | 'good' | 'tryAgain'; text: string } | null;
    lastAttemptMove?: { from: string; to: string } | null;
  }>({
    active: false,
    fen: START_FEN,
    evaluating: false,
    feedback: null,
    lastAttemptMove: null,
  });

  // "Anzeigen" (Animated PV Line Playback) State
  const [pvPlayback, setPvPlayback] = useState<{
    active: boolean;
    fens: string[];
    movesUci: string[];
    movesSanDe: string[];
    stepIndex: number;
  }>({
    active: false,
    fens: [],
    movesUci: [],
    movesSanDe: [],
    stepIndex: 0,
  });
  const pvTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Free Analysis Mode (Lupe) State
  const [freeMode, setFreeMode] = useState(initialFreeAnalysis);
  const [freeHistory, setFreeHistory] = useState<
    Array<{ fen: string; lastMove?: { from: string; to: string } | null }>
  >([]);
  const [liveLines, setLiveLines] = useState<EngineLine[]>([]);
  const liveEngineRef = useRef<StockfishEngine | null>(null);

  // Move strip auto-centering ref
  const activeMoveBtnRef = useRef<HTMLButtonElement | null>(null);

  const currentMove: AnalyzedMove | null =
    currentPly >= 1 && currentPly <= totalPlies ? moves[currentPly - 1] : null;

  // Stop PV playback helper
  const stopPvPlayback = useCallback(() => {
    if (pvTimerRef.current) {
      clearInterval(pvTimerRef.current);
      pvTimerRef.current = null;
    }
    setPvPlayback({
      active: false,
      fens: [],
      movesUci: [],
      movesSanDe: [],
      stepIndex: 0,
    });
  }, []);

  // Reset transient overlays whenever currentPly changes
  const navigateToPly = useCallback(
    (targetPly: number, playAudio = true) => {
      const clamped = Math.max(0, Math.min(totalPlies, targetPly));
      stopPvPlayback();
      setRetryState({ active: false, fen: START_FEN, evaluating: false, feedback: null, lastAttemptMove: null });
      setShowBestArrow(false);
      setCurrentPly(clamped);

      if (playAudio && clamped >= 1 && clamped <= totalPlies) {
        const mv = moves[clamped - 1];
        playMoveSound(mv, settings.sound_enabled);
      }
    },
    [moves, settings.sound_enabled, stopPvPlayback, totalPlies]
  );

  // Auto-scroll active move into center of the horizontal Move Strip
  useEffect(() => {
    activeMoveBtnRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [currentPly]);

  // Keyboard ArrowLeft / ArrowRight navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (explainOpen || freeMode) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        navigateToPly(currentPly + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        navigateToPly(currentPly - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPly, explainOpen, freeMode, navigateToPly]);

  // Cleanup PV timer & live Stockfish worker on unmount
  useEffect(() => {
    return () => {
      if (pvTimerRef.current) clearInterval(pvTimerRef.current);
      liveEngineRef.current?.terminate();
      liveEngineRef.current = null;
    };
  }, []);

  // Manage Free Analysis Mode (Lupe) Live Stockfish streaming
  const activeFreeFen =
    freeHistory.length > 0
      ? freeHistory[freeHistory.length - 1].fen
      : currentMove?.fenAfter ?? START_FEN;

  useEffect(() => {
    if (!freeMode) {
      liveEngineRef.current?.stopLiveAnalysis();
      setLiveLines([]);
      return;
    }

    let cancelled = false;
    const run = async () => {
      if (!liveEngineRef.current) {
        liveEngineRef.current = new StockfishEngine();
      }
      try {
        await liveEngineRef.current.startLiveAnalysis(
          activeFreeFen,
          (lines) => {
            if (!cancelled) setLiveLines(lines);
          },
          18
        );
      } catch {
        // ignore abort/termination
      }
    };

    void run();
    return () => {
      cancelled = true;
      liveEngineRef.current?.stopLiveAnalysis();
    };
  }, [freeMode, activeFreeFen]);

  function toggleFreeAnalysis() {
    if (freeMode) {
      setFreeMode(false);
      setFreeHistory([]);
      setLiveLines([]);
    } else {
      stopPvPlayback();
      setRetryState({ active: false, fen: START_FEN, evaluating: false, feedback: null, lastAttemptMove: null });
      const baseFen = currentMove?.fenAfter ?? START_FEN;
      setFreeHistory([{ fen: baseFen, lastMove: currentMove ? { from: currentMove.from, to: currentMove.to } : null }]);
      setFreeMode(true);
    }
  }

  // Handle "Anzeigen" (PV Line step-by-step animation)
  function handleShowPvLine() {
    if (!currentMove || currentMove.pvLineUci.length === 0) return;

    if (pvPlayback.active) {
      stopPvPlayback();
      return;
    }

    setRetryState({ active: false, fen: START_FEN, evaluating: false, feedback: null, lastAttemptMove: null });

    // Build FEN sequence from fenBefore playing pvLineUci (3-6 half-moves)
    const replay = new Chess(currentMove.fenBefore);
    const fens: string[] = [currentMove.fenBefore];
    const playedUci: string[] = [];
    const playedSanDe: string[] = [];

    for (const uci of currentMove.pvLineUci.slice(0, 6)) {
      if (uci.length < 4) break;
      try {
        const mv = replay.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci.length >= 5 ? uci[4] : undefined,
        });
        if (!mv) break;
        fens.push(replay.fen());
        playedUci.push(uci);
        playedSanDe.push(sanToGerman(mv.san));
      } catch {
        break;
      }
    }

    if (playedUci.length === 0) return;

    // Immediately step to first PV move (index 1)
    setPvPlayback({
      active: true,
      fens,
      movesUci: playedUci,
      movesSanDe: playedSanDe,
      stepIndex: 1,
    });
    playMoveSound({}, settings.sound_enabled);

    let step = 1;
    pvTimerRef.current = setInterval(() => {
      step++;
      if (step > playedUci.length) {
        if (pvTimerRef.current) {
          clearInterval(pvTimerRef.current);
          pvTimerRef.current = null;
        }
        return;
      }
      setPvPlayback((prev) => (prev.active ? { ...prev, stepIndex: step } : prev));
      playMoveSound({}, settings.sound_enabled);
    }, 800);
  }

  // Handle "Nochmal" (Interactive Retry for Mistake / Miss / Blunder)
  function handleStartRetry() {
    if (!currentMove) return;
    if (retryState.active) {
      setRetryState({ active: false, fen: START_FEN, evaluating: false, feedback: null, lastAttemptMove: null });
      return;
    }

    stopPvPlayback();
    setShowBestArrow(false);
    const sideLabel = currentMove.color === 'w' ? 'Weiß' : 'Schwarz';
    setRetryState({
      active: true,
      fen: currentMove.fenBefore,
      evaluating: false,
      feedback: {
        status: 'prompt',
        text: `Finde einen besseren Zug für ${sideLabel}! Tippe oder ziehe eine Figur auf dem Brett.`,
      },
      lastAttemptMove: null,
    });
  }

  async function handleInteractiveMove(
    from: string,
    to: string,
    promotion?: 'q' | 'r' | 'b' | 'n'
  ) {
    // 1. Free Analysis Mode (Lupe)
    if (freeMode) {
      const chess = new Chess(activeFreeFen);
      try {
        const mv = chess.move({ from, to, promotion });
        if (!mv) return;
        playMoveSound(
          {
            isCheckmate: chess.isCheckmate(),
            isCheck: chess.inCheck(),
            isCastle: mv.san === 'O-O' || mv.san === 'O-O-O',
            captured: mv.captured,
            promotion: mv.promotion,
          },
          settings.sound_enabled
        );
        setFreeHistory((prev) => [
          ...prev,
          { fen: chess.fen(), lastMove: { from, to } },
        ]);
      } catch {
        // illegal move ignored
      }
      return;
    }

    // 2. "Nochmal" Retry Mode
    if (retryState.active && currentMove) {
      const chess = new Chess(currentMove.fenBefore);
      let mv;
      try {
        mv = chess.move({ from, to, promotion });
      } catch {
        return;
      }
      if (!mv) return;

      const attemptUci = `${from}${to}${promotion ?? ''}`;
      const attemptSanDe = sanToGerman(mv.san);
      const newFen = chess.fen();

      playMoveSound(
        {
          isCheckmate: chess.isCheckmate(),
          isCheck: chess.inCheck(),
          isCastle: mv.san === 'O-O' || mv.san === 'O-O-O',
          captured: mv.captured,
          promotion: mv.promotion,
        },
        settings.sound_enabled
      );

      // Instant match if player played the exact engine best move!
      if (currentMove.bestMoveUci && attemptUci === currentMove.bestMoveUci) {
        setRetryState({
          active: true,
          fen: newFen,
          evaluating: false,
          lastAttemptMove: { from, to },
          feedback: {
            status: 'good',
            text: `Besser! ${attemptSanDe} ist der stärkste Zug in dieser Stellung!`,
          },
        });
        return;
      }

      // Instant match if player repeated the exact same mistake
      if (attemptUci === currentMove.uci) {
        setRetryState({
          active: true,
          fen: currentMove.fenBefore,
          evaluating: false,
          lastAttemptMove: null,
          feedback: {
            status: 'tryAgain',
            text: `Das war der ursprüngliche Zug (${attemptSanDe}). Probiere eine stärkere Idee!`,
          },
        });
        return;
      }

      // Evaluate user's alternative quickly with Stockfish WASM
      setRetryState({
        active: true,
        fen: newFen,
        evaluating: true,
        lastAttemptMove: { from, to },
        feedback: {
          status: 'prompt',
          text: `Prüfe ${attemptSanDe} mit Stockfish…`,
        },
      });

      const tempEngine = new StockfishEngine();
      try {
        await tempEngine.init(1);
        const evalRes = await tempEngine.evaluatePosition(newFen, {
          movetimeMs: 220,
          maxDepth: 13,
          multiPv: 1,
        });
        const attemptScore = chess.isCheckmate()
          ? { cp: currentMove.color === 'w' ? 10000 : -10000, mate: 0 }
          : evalRes.lines[0]?.evalScore ?? { cp: 0, mate: null };

        const attemptWp = chess.isCheckmate()
          ? 100
          : winProbForColor(attemptScore, currentMove.color);
        const lossVsBest = Math.max(0, currentMove.winProbBefore - attemptWp);

        if (lossVsBest <= 5.5 || attemptWp >= currentMove.winProbAfter + 8) {
          setRetryState({
            active: true,
            fen: newFen,
            evaluating: false,
            lastAttemptMove: { from, to },
            feedback: {
              status: 'good',
              text: `Besser! ${attemptSanDe} verbessert deine Stellung deutlich gegenüber ${currentMove.sanDe}.`,
            },
          });
        } else {
          setRetryState({
            active: true,
            fen: currentMove.fenBefore,
            evaluating: false,
            lastAttemptMove: null,
            feedback: {
              status: 'tryAgain',
              text: `Noch nicht ganz — ${attemptSanDe} löst das Problem nicht. Versuche es nochmal oder tippe auf „Am besten“.`,
            },
          });
        }
      } catch {
        setRetryState({
          active: true,
          fen: currentMove.fenBefore,
          evaluating: false,
          lastAttemptMove: null,
          feedback: {
            status: 'tryAgain',
            text: `Noch nicht ganz — probiere eine andere Idee oder tippe auf „Am besten“.`,
          },
        });
      } finally {
        tempEngine.terminate();
      }
    }
  }

  // -------------------------------------------------------------------------
  // Derived Board State (FEN, Eval, Highlights, Badge, Arrows)
  // -------------------------------------------------------------------------

  // Compute actual resulting position when "Am besten" preview is toggled ON
  const bestMovePreview = useMemo(() => {
    if (
      !showBestArrow ||
      freeMode ||
      pvPlayback.active ||
      retryState.active ||
      !currentMove ||
      !currentMove.bestMoveUci ||
      currentMove.bestMoveUci.length < 4
    ) {
      return null;
    }
    try {
      const c = new Chess(currentMove.fenBefore);
      const from = currentMove.bestMoveUci.slice(0, 2);
      const to = currentMove.bestMoveUci.slice(2, 4);
      const promotion =
        currentMove.bestMoveUci.length >= 5 ? currentMove.bestMoveUci[4] : undefined;
      const mv = c.move({ from, to, promotion });
      if (!mv) return null;
      return {
        fenAfter: c.fen(),
        from,
        to,
        sanDe: sanToGerman(mv.san),
      };
    } catch {
      return null;
    }
  }, [currentMove, freeMode, pvPlayback.active, retryState.active, showBestArrow]);

  const displayedFen = useMemo(() => {
    if (freeMode) return activeFreeFen;
    if (pvPlayback.active && pvPlayback.fens[pvPlayback.stepIndex]) {
      return pvPlayback.fens[pvPlayback.stepIndex];
    }
    if (retryState.active) return retryState.fen;
    if (bestMovePreview) return bestMovePreview.fenAfter;
    return currentMove ? currentMove.fenAfter : START_FEN;
  }, [activeFreeFen, bestMovePreview, currentMove, freeMode, pvPlayback, retryState]);

  const displayedEval: EvalScore = useMemo(() => {
    if (freeMode && liveLines[0]) return liveLines[0].evalScore;
    if (bestMovePreview && currentMove) return currentMove.evalBefore;
    if (retryState.active && currentMove) return currentMove.evalBefore;
    if (currentMove) return currentMove.evalAfter;
    return { cp: 20, mate: null };
  }, [bestMovePreview, currentMove, freeMode, liveLines, retryState.active]);

  const whiteBarPercent = useMemo(() => {
    const wp = winProbWhite(displayedEval);
    return Math.max(4, Math.min(96, wp));
  }, [displayedEval]);

  const evalLabel = formatEvalLabel(displayedEval);
  const whiteAdvantage = displayedEval.mate !== null ? displayedEval.mate >= 0 : displayedEval.cp >= 0;

  // Highlighted squares (Layer 1)
  const highlightMove = useMemo(() => {
    if (freeMode) {
      const last = freeHistory[freeHistory.length - 1]?.lastMove;
      return last ? { from: last.from, to: last.to } : null;
    }
    if (pvPlayback.active && pvPlayback.stepIndex > 0) {
      const uci = pvPlayback.movesUci[pvPlayback.stepIndex - 1];
      if (uci && uci.length >= 4) {
        return { from: uci.slice(0, 2), to: uci.slice(2, 4), classification: 'best' as const };
      }
      return null;
    }
    if (retryState.active) {
      return retryState.lastAttemptMove
        ? {
            from: retryState.lastAttemptMove.from,
            to: retryState.lastAttemptMove.to,
            classification:
              retryState.feedback?.status === 'good' ? ('best' as const) : undefined,
          }
        : null;
    }
    if (bestMovePreview) {
      return {
        from: bestMovePreview.from,
        to: bestMovePreview.to,
        classification: 'best' as const,
      };
    }
    if (!currentMove) return null;
    return {
      from: currentMove.from,
      to: currentMove.to,
      classification: currentMove.classification,
    };
  }, [bestMovePreview, currentMove, freeHistory, freeMode, pvPlayback, retryState]);

  // Classification badge on destination square (Layer 2)
  const badgeSquare = useMemo(() => {
    if (freeMode || pvPlayback.active || retryState.active || !currentMove) return null;
    if (bestMovePreview) {
      return {
        square: bestMovePreview.to,
        classification: 'best' as const,
      };
    }
    return {
      square: currentMove.to,
      classification: currentMove.classification,
    };
  }, [bestMovePreview, currentMove, freeMode, pvPlayback.active, retryState.active]);

  // Multi-color SVG arrows (Layer 3)
  const boardArrows = useMemo<BoardArrow[]>(() => {
    const list: BoardArrow[] = [];

    if (freeMode) {
      const top1 = liveLines[0]?.pvUci[0];
      const top2 = liveLines[1]?.pvUci[0];
      if (top1 && top1.length >= 4) {
        list.push({ from: top1.slice(0, 2), to: top1.slice(2, 4), color: 'green' });
      }
      if (top2 && top2.length >= 4 && top2 !== top1) {
        list.push({ from: top2.slice(0, 2), to: top2.slice(2, 4), color: 'gold' });
      }
      return list;
    }

    if (pvPlayback.active) {
      const nextUci = pvPlayback.movesUci[pvPlayback.stepIndex];
      if (nextUci && nextUci.length >= 4) {
        list.push({ from: nextUci.slice(0, 2), to: nextUci.slice(2, 4), color: 'gold' });
      }
      return list;
    }

    if (retryState.active) {
      if (showBestArrow && currentMove?.bestMoveUci && currentMove.bestMoveUci.length >= 4) {
        list.push({
          from: currentMove.bestMoveUci.slice(0, 2),
          to: currentMove.bestMoveUci.slice(2, 4),
          color: 'green',
        });
      }
      return list;
    }

    if (!currentMove) return list;

    // When "Am besten" preview is active, show green arrow for the played best move
    // and light-blue arrow for the opponent's best reply to THAT move (pvLineUci[1]).
    if (bestMovePreview) {
      list.push({
        from: bestMovePreview.from,
        to: bestMovePreview.to,
        color: 'green',
      });
      const pvReply = currentMove.pvLineUci[1];
      if (pvReply && pvReply.length >= 4) {
        list.push({
          from: pvReply.slice(0, 2),
          to: pvReply.slice(2, 4),
          color: 'blue',
        });
      }
      return list;
    }

    const isSuboptimal = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(
      currentMove.classification
    );
    const hasDifferentBest =
      Boolean(currentMove.bestMoveUci) && currentMove.bestMoveUci !== currentMove.uci;

    // Green Arrow: Best Engine Move on suboptimal moves
    if (hasDifferentBest && isSuboptimal && currentMove.bestMoveUci) {
      list.push({
        from: currentMove.bestMoveUci.slice(0, 2),
        to: currentMove.bestMoveUci.slice(2, 4),
        color: 'green',
      });
    }

    // Light Blue Arrow: Opponent's best immediate reply / threat after the played move
    if (
      currentMove.replyMoveUci &&
      currentMove.replyMoveUci.length >= 4 &&
      (isSuboptimal || currentMove.classification === 'brilliant' || currentMove.classification === 'great')
    ) {
      list.push({
        from: currentMove.replyMoveUci.slice(0, 2),
        to: currentMove.replyMoveUci.slice(2, 4),
        color: 'blue',
      });
    }

    return list;
  }, [bestMovePreview, currentMove, freeMode, liveLines, pvPlayback, retryState.active, showBestArrow]);

  // Captured pieces, material advantage & clocks for compact player bars
  const materialInfo = useMemo(() => getCapturedPiecesAndMaterial(displayedFen), [displayedFen]);

  const { whiteClock, blackClock } = useMemo(() => {
    let wClk: string | null = null;
    let bClk: string | null = null;
    const limit = Math.min(currentPly, moves.length);
    for (let i = 0; i < limit; i++) {
      const m = moves[i];
      if (m.clockTime) {
        if (m.color === 'w') wClk = m.clockTime;
        else bClk = m.clockTime;
      }
    }
    return {
      whiteClock: formatClockDisplay(wClk),
      blackClock: formatClockDisplay(bClk),
    };
  }, [currentPly, moves]);

  const topColor: 'w' | 'b' = orientation === 'white' ? 'b' : 'w';
  const bottomColor: 'w' | 'b' = orientation === 'white' ? 'w' : 'b';

  const renderPlayerBar = (side: 'w' | 'b') => {
    const username = side === 'w' ? game.white_username : game.black_username;
    const rating = side === 'w' ? game.white_rating : game.black_rating;
    const avatar = side === 'w' ? game.white_avatar : game.black_avatar;
    const clock = side === 'w' ? whiteClock : blackClock;
    const captured = side === 'w' ? materialInfo.capturedByWhite : materialInfo.capturedByBlack;
    const advantage = side === 'w' ? materialInfo.materialDiff : -materialInfo.materialDiff;

    return (
      <div className="flex h-6 lg:h-7 shrink-0 items-center justify-between gap-2 bg-[#1c1c1e] px-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <PlayerAvatar username={username} avatarUrl={avatar} size="xs" />
          <span className="truncate text-[11px] lg:text-xs font-extrabold text-white max-w-[115px] lg:max-w-[180px]">
            {username}
          </span>
          {rating && (
            <span className="shrink-0 text-[10.5px] lg:text-[11px] font-semibold text-[#8e8e93]">
              ({rating})
            </span>
          )}
          {/* Captured Pieces + Material Advantage (+3, +10) */}
          <div className="flex items-center gap-0.5 overflow-hidden text-[11px] leading-none text-[#c9c7c3]">
            <span className="truncate tracking-[-1.5px]">
              {captured.slice(0, 10).map((p, i) => (
                <span key={`${p}-${i}`}>{CAPTURED_UNICODE[p]}</span>
              ))}
            </span>
            {advantage > 0 && (
              <span className="ml-1 shrink-0 text-[10.5px] font-extrabold text-[#d4d2cf]">
                +{advantage}
              </span>
            )}
          </div>
        </div>

        {clock && (
          <span className="shrink-0 rounded bg-[#121214] px-1.5 py-0.5 font-mono text-[10.5px] lg:text-[11px] font-bold text-[#e5e5e5] ring-1 ring-white/[0.08]">
            {clock}
          </span>
        )}
      </div>
    );
  };

  // Group moves into pairs for the Desktop 2-column move table
  const movePairs = useMemo(() => {
    const pairs: Array<{ moveNumber: number; white?: AnalyzedMove; black?: AnalyzedMove }> = [];
    for (const m of moves) {
      let pair = pairs[pairs.length - 1];
      if (!pair || pair.moveNumber !== m.moveNumber) {
        pair = { moveNumber: m.moveNumber };
        pairs.push(pair);
      }
      if (m.color === 'w') pair.white = m;
      else pair.black = m;
    }
    return pairs;
  }, [moves]);

  // Determine contextual Button 1 ("Nochmal" vs "Details")
  const canRetryCurrent =
    !freeMode &&
    currentMove !== null &&
    CLASSIFICATION_MAP[currentMove.classification].isRetryable;

  const bestButtonDisabled =
    freeMode ||
    !currentMove ||
    !currentMove.bestMoveUci ||
    currentMove.bestMoveUci === currentMove.uci;

  const canShowPv = !freeMode && currentMove !== null && currentMove.pvLineUci.length > 0;

  // Shared Coach Bubble inner content (compact on mobile, generous on desktop)
  const renderCoachBubbleContent = (isDesktop: boolean) => {
    if (freeMode) {
      return (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#262421]">
              Live-Stockfish (Tiefe {liveLines[0]?.depth ?? '…'})
            </span>
            <div className="flex items-center gap-1">
              {freeHistory.length > 1 && (
                <button
                  type="button"
                  onClick={() => setFreeHistory((prev) => prev.slice(0, -1))}
                  className="inline-flex items-center gap-0.5 rounded bg-[#eceae6] px-1.5 py-0.5 text-[10px] font-bold text-[#262421] hover:bg-[#dfddd8]"
                >
                  <Undo2 className="h-3 w-3" /> Zurück
                </button>
              )}
              <button
                type="button"
                onClick={toggleFreeAnalysis}
                className="inline-flex items-center gap-0.5 rounded bg-[#1c1c1e] px-1.5 py-0.5 text-[10px] font-bold text-white"
              >
                <X className="h-3 w-3" /> Beenden
              </button>
            </div>
          </div>
          {liveLines.length > 0 ? (
            <div className="space-y-0.5">
              {liveLines.slice(0, 2).map((line) => {
                const sanList = uciLineToSan(activeFreeFen, line.pvUci.slice(0, 5)).sanDe;
                return (
                  <div key={line.multipv} className="flex items-center gap-1.5 text-[11px]">
                    <span className="shrink-0 rounded bg-[#eceae6] px-1.5 py-0.2 font-black text-[#262421]">
                      {formatEvalLabel(line.evalScore)}
                    </span>
                    <span className="truncate font-semibold text-[#45423e]">
                      {sanList.join(' ')}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] font-medium text-[#5c5955]">
              Spiele beliebige Züge auf dem Brett — Stockfish rechnet live mit.
            </p>
          )}
        </div>
      );
    }

    if (pvPlayback.active) {
      return (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#45752a]">
              Engine-Variante ({pvPlayback.stepIndex}/{pvPlayback.movesSanDe.length})
            </span>
            <button
              type="button"
              onClick={stopPvPlayback}
              className="rounded-md bg-[#1c1c1e] px-2 py-0.5 text-[10px] font-bold text-white"
            >
              Zurück zur Partie
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {pvPlayback.movesSanDe.map((san, idx) => (
              <span
                key={`${san}-${idx}`}
                className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${
                  idx + 1 === pvPlayback.stepIndex
                    ? 'bg-[#81b64c] text-white'
                    : 'bg-[#eceae6] text-[#312e2b]'
                }`}
              >
                {san}
              </span>
            ))}
          </div>
        </div>
      );
    }

    if (retryState.active && retryState.feedback) {
      return (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-xs font-extrabold ${
                retryState.feedback.status === 'good'
                  ? 'text-[#45752a]'
                  : retryState.feedback.status === 'tryAgain'
                    ? 'text-[#c9591a]'
                    : 'text-[#262421]'
              }`}
            >
              {retryState.feedback.status === 'good'
                ? 'Stark gefunden!'
                : retryState.feedback.status === 'tryAgain'
                  ? 'Noch nicht ganz'
                  : 'Nochmal versuchen'}
            </span>
            <button
              type="button"
              onClick={() =>
                setRetryState({
                  active: false,
                  fen: START_FEN,
                  evaluating: false,
                  feedback: null,
                  lastAttemptMove: null,
                })
              }
              className="rounded-md bg-[#eceae6] px-2 py-0.5 text-[10px] font-bold text-[#262421]"
            >
              Fertig
            </button>
          </div>
          <p className="text-[11.5px] lg:text-xs font-semibold leading-snug text-[#3d3a36]">
            {retryState.feedback.text}
          </p>
        </div>
      );
    }

    if (bestMovePreview && currentMove) {
      return (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <ClassificationBadge classification="best" size="sm" />
              <span className="truncate text-[12.5px] lg:text-[13px] font-extrabold text-[#45752a]">
                Stärkster Zug: {bestMovePreview.sanDe}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowBestArrow(false)}
              className="shrink-0 rounded-md bg-[#1c1c1e] px-2 py-0.5 text-[10px] font-bold text-white hover:bg-[#2c2c2e]"
            >
              Mein Zug ({currentMove.sanDe})
            </button>
          </div>
          {currentMove.pvLineSanDe.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {currentMove.pvLineSanDe.slice(0, 5).map((san, idx) => (
                <span
                  key={`${san}-${idx}`}
                  className={`rounded px-1.5 py-0.2 text-[10.5px] font-bold ${
                    idx === 0
                      ? 'bg-[#81b64c]/25 text-[#355f1d]'
                      : 'bg-[#eceae6] text-[#3d3a36]'
                  }`}
                >
                  {san}
                </span>
              ))}
            </div>
          )}
          <p className="text-[11px] font-medium leading-snug text-[#54514c]">
            Statt {currentMove.sanDe} ({formatEvalLabel(currentMove.evalAfter)}) hält{' '}
            <strong className="text-[#262421]">{bestMovePreview.sanDe}</strong> die Bewertung bei{' '}
            <strong className="text-[#45752a]">{formatEvalLabel(currentMove.evalBefore)}</strong>.
          </p>
        </div>
      );
    }

    if (currentMove) {
      return (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <ClassificationBadge classification={currentMove.classification} size="sm" />
              <MiniPieceIcon piece={currentMove.piece} color={currentMove.color} />
              <span className="truncate text-[12.5px] lg:text-[13.5px] font-extrabold leading-tight text-[#262421]">
                {currentMove.headline}
              </span>
            </div>
            <span className="shrink-0 rounded-md bg-[#eceae6] px-1.5 py-0.5 text-[11px] font-black text-[#312e2b]">
              {formatEvalLabel(currentMove.evalAfter)}
            </span>
          </div>

          {currentMove.classification === 'book' && currentMove.openingName ? (
            <div className="rounded-lg bg-[#efeeec] px-2 py-1 text-[11px] leading-snug text-[#3d3a36]">
              <div className="flex items-center gap-1 font-extrabold text-[#262421]">
                <BookOpen className="h-3 w-3 shrink-0 text-[#a88865]" />
                <span className="truncate">
                  {currentMove.openingName}
                  {currentMove.openingEco ? ` (${currentMove.openingEco})` : ''}
                </span>
              </div>
              {openingStats && openingStats.gamesPlayed > 0 && (
                <div className="text-[10px] font-semibold text-[#64615c]">
                  {openingStats.gamesPlayed} Mal gespielt · {openingStats.winRate} % Gewinnquote
                </div>
              )}
            </div>
          ) : (
            <p
              className={`${
                isDesktop ? '' : 'line-clamp-2'
              } text-[11.5px] lg:text-[12.5px] font-medium leading-snug text-[#3d3a36]`}
            >
              {currentMove.ruleExplanation}
            </p>
          )}

          <div className="flex items-center justify-between pt-0.5">
            <button
              type="button"
              onClick={() => setExplainOpen(true)}
              className="inline-flex items-center gap-1 rounded-full bg-[#1c1c1e] px-2.5 py-0.5 text-[10.5px] font-bold text-white hover:bg-[#2c2c2e] active:scale-95"
            >
              <Sparkles className="h-3 w-3 text-[#81b64c]" />
              Warum genau?
            </button>
            {currentMove.bestMoveSanDe &&
              currentMove.bestMoveSanDe !== currentMove.sanDe &&
              currentMove.classification !== 'book' && (
                <button
                  type="button"
                  onClick={() => setShowBestArrow((v) => !v)}
                  className="text-[10.5px] font-bold text-[#6e6b66] hover:text-[#262421]"
                >
                  Best: <strong className="text-[#45752a] underline decoration-[#81b64c]/60">{currentMove.bestMoveSanDe}</strong>
                </button>
              )}
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-1">
        <div className="text-[13px] font-extrabold text-[#262421]">Ausgangsstellung</div>
        <p className="text-[11.5px] font-medium text-[#45423e]">
          Tippe auf „Nächste“, nutze die Pfeiltasten oder wische nach links, um Zug für Zug durch die Partie zu gehen.
        </p>
      </div>
    );
  };

  // Shared Action Buttons (used in Mobile Footer and Desktop Right Panel Footer)
  const renderActionButtons = (compact: boolean) => (
    <div className="grid grid-cols-[1fr_1fr_1fr_1.45fr] gap-1.5">
      {canRetryCurrent ? (
        <button
          type="button"
          onClick={handleStartRetry}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-xl ${
            compact ? 'py-1.5 text-[10.5px]' : 'py-2 text-[11px]'
          } font-bold transition-colors ${
            retryState.active
              ? 'bg-[#e6912c] text-white ring-1 ring-[#e6912c]/60'
              : 'btn-chess-dark'
          }`}
        >
          <RotateCcw className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
          <span>Nochmal</span>
        </button>
      ) : (
        <button
          type="button"
          disabled={!currentMove || freeMode}
          onClick={() => setExplainOpen(true)}
          className={`btn-chess-dark flex flex-col items-center justify-center gap-0.5 rounded-xl ${
            compact ? 'py-1.5 text-[10.5px]' : 'py-2 text-[11px]'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 lg:h-4 lg:w-4 text-[#81b64c]" />
          <span>Details</span>
        </button>
      )}

      <button
        type="button"
        disabled={!canShowPv}
        onClick={handleShowPvLine}
        className={`flex flex-col items-center justify-center gap-0.5 rounded-xl ${
          compact ? 'py-1.5 text-[10.5px]' : 'py-2 text-[11px]'
        } font-bold transition-colors ${
          pvPlayback.active
            ? 'bg-[#5c8bb0] text-white ring-1 ring-[#5c8bb0]/60'
            : 'btn-chess-dark'
        }`}
      >
        {pvPlayback.active ? (
          <StopIcon className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
        ) : (
          <Play className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
        )}
        <span>{pvPlayback.active ? 'Stopp' : 'Anzeigen'}</span>
      </button>

      <button
        type="button"
        disabled={bestButtonDisabled}
        onClick={() => {
          stopPvPlayback();
          setShowBestArrow((v) => !v);
        }}
        className={`flex flex-col items-center justify-center gap-0.5 rounded-xl ${
          compact ? 'py-1.5 text-[10.5px]' : 'py-2 text-[11px]'
        } font-bold transition-colors ${
          showBestArrow && !bestButtonDisabled
            ? 'bg-[#81b64c]/30 text-[#c7eb9b] ring-1 ring-[#81b64c] ring-1 ring-[#5ea83c]/60'
            : 'btn-chess-dark'
        }`}
      >
        <Star className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
        <span>Am besten</span>
      </button>

      <button
        type="button"
        onClick={() => {
          if (freeMode) {
            toggleFreeAnalysis();
            return;
          }
          if (currentPly >= totalPlies) {
            onBackToSummary();
          } else {
            navigateToPly(currentPly + 1);
          }
        }}
        className={`btn-chess-primary flex items-center justify-center gap-1 rounded-xl px-3 ${
          compact ? 'py-1.5 text-[13px]' : 'py-2 text-sm'
        }`}
      >
        <span>
          {freeMode ? 'Zur Partie' : currentPly >= totalPlies ? 'Übersicht' : 'Nächste'}
        </span>
        {!freeMode && currentPly < totalPlies && <ChevronRight className="h-4 w-4" />}
      </button>
    </div>
  );

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#0f0f11]">
      {/* TOP NAVIGATION BAR — Frosted Apple Glass */}
      <header className="shrink-0 border-b border-white/[0.08] bg-[#161618]/80 backdrop-blur-xl safe-top">
        <div className="mx-auto flex h-10 lg:h-11 max-w-[1240px] items-center justify-between px-2 lg:px-4">
          <button
            type="button"
            onClick={onBackToSummary}
            aria-label="Zurück zur Übersicht"
            className="flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white active:scale-95"
          >
            <ArrowLeft className="h-4 w-4 lg:h-5 lg:w-5" />
          </button>

          <div className="flex items-center gap-2">
            <h1 className="text-[13px] lg:text-sm font-extrabold tracking-tight text-white">
              {freeMode ? 'Freie Analyse' : 'Game Review'}
            </h1>
            {freeMode && (
              <span className="rounded-full bg-[#81b64c]/25 px-2 py-0.5 text-[10px] font-extrabold text-[#b4e87e]">
                Live
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={toggleFreeAnalysis}
              title={freeMode ? 'Freie Analyse beenden' : 'Freie Analyse (Live-Stockfish)'}
              className={`flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-lg active:scale-95 ${
                freeMode
                  ? 'bg-[#81b64c] text-white'
                  : 'text-[#a1a1a6] hover:bg-white/10 hover:text-white'
              }`}
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
              title="Brett drehen"
              className="flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white active:scale-95"
            >
              <ArrowUpDown className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              title="Einstellungen"
              className="flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white active:scale-95"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* =====================================================================
          MOBILE & TABLET LAYOUT (< lg): Compact 100dvh vertical stack
         ===================================================================== */}
      <div className="flex flex-1 min-h-0 flex-col lg:hidden mx-auto w-full max-w-[520px]">
        {/* Mobile Horizontal Evaluation Bar */}
        <div className="shrink-0 px-2 pt-1 pb-1">
          <div className="relative flex h-4 w-full overflow-hidden rounded bg-[#403d39] ring-1 ring-black/40">
            <div
              style={{ width: `${whiteBarPercent}%` }}
              className="h-full bg-[#f0f0ee] transition-[width] duration-300 ease-out"
            />
            <span
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-[10px] font-black leading-none tracking-tight ${
                whiteAdvantage ? 'left-1.5 text-[#262421]' : 'right-1.5 text-white'
              }`}
            >
              {evalLabel}
            </span>
          </div>
        </div>

        {/* Mobile Coach Avatar + Fixed-Height Speech Bubble */}
        <section className="flex h-[96px] shrink-0 items-start gap-2 px-2 pb-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/coach.svg"
            alt="Coach"
            className="mt-0.5 h-10 w-10 shrink-0 rounded-lg shadow ring-1 ring-white/15"
          />
          <div className="coach-bubble relative flex h-full flex-1 flex-col rounded-xl bg-white px-2.5 py-1.5 text-[#262421] shadow-md min-w-0">
            <div className="no-scrollbar h-full overflow-y-auto">
              {renderCoachBubbleContent(false)}
            </div>
          </div>
        </section>

        {/* Mobile Chessboard + Slim Player Bars */}
        <section
          style={{ containerType: 'size' }}
          className="flex flex-1 min-h-0 w-full flex-col items-center justify-center overflow-hidden"
        >
          <div
            style={{
              width: settings.show_player_bars
                ? 'min(100cqw, calc(100cqh - 48px))'
                : 'min(100cqw, 100cqh)',
            }}
            className="flex flex-col"
          >
            {settings.show_player_bars && renderPlayerBar(topColor)}

            <ChessBoard
              fen={displayedFen}
              orientation={orientation}
              highlightMove={highlightMove}
              badgeSquare={badgeSquare}
              arrows={boardArrows}
              interactive={freeMode || (retryState.active && !retryState.evaluating)}
              allowedColor={retryState.active && currentMove ? currentMove.color : null}
              onUserMove={(from, to, promo) => void handleInteractiveMove(from, to, promo)}
              onSwipeNext={() => navigateToPly(currentPly + 1)}
              onSwipePrev={() => navigateToPly(currentPly - 1)}
            />

            {settings.show_player_bars && renderPlayerBar(bottomColor)}
          </div>
        </section>

        {/* Mobile Horizontal Move Strip */}
        <nav
          aria-label="Zugliste"
          className="flex h-9 shrink-0 items-center border-t border-white/[0.08] bg-[#1c1c1e] px-1"
        >
          <button
            type="button"
            onClick={() => navigateToPly(currentPly - 1)}
            disabled={currentPly <= 0 || freeMode}
            aria-label="Vorheriger Zug"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white disabled:opacity-30"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div className="no-scrollbar flex flex-1 items-center gap-1 overflow-x-auto px-1">
            {moves.map((m) => {
              const isActive = !freeMode && currentPly === m.ply;
              const meta = CLASSIFICATION_MAP[m.classification];
              const showDot = ['brilliant', 'great', 'mistake', 'miss', 'blunder', 'inaccuracy', 'book'].includes(
                m.classification
              );

              return (
                <button
                  key={m.ply}
                  ref={isActive ? activeMoveBtnRef : null}
                  type="button"
                  onClick={() => {
                    if (freeMode) toggleFreeAnalysis();
                    navigateToPly(m.ply);
                  }}
                  className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-bold transition-colors ${
                    isActive
                      ? 'bg-[#3a3a3c] text-white ring-1 ring-white/25'
                      : 'text-[#a1a1a6] hover:bg-white/5 hover:text-white'
                  }`}
                >
                  {m.color === 'w' && (
                    <span className="text-[10px] font-semibold text-[#6e6e73]">
                      {m.moveNumber}.
                    </span>
                  )}
                  <span>{m.sanDe}</span>
                  {showDot && (
                    <span
                      style={{ backgroundColor: meta.color }}
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => navigateToPly(currentPly + 1)}
            disabled={currentPly >= totalPlies || freeMode}
            aria-label="Nächster Zug"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#a1a1a6] hover:bg-white/10 hover:text-white disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </nav>

        {/* Mobile Bottom Action Bar */}
        <footer className="shrink-0 border-t border-white/[0.08] bg-[#1c1c1e] px-2 pt-1.5 safe-bottom">
          {renderActionButtons(true)}
        </footer>
      </div>

      {/* =====================================================================
          PC / DESKTOP LAYOUT (>= lg): True 2-Column Chess.com Review Layout
         ===================================================================== */}
      <div className="hidden lg:grid lg:grid-cols-[1fr_390px] xl:grid-cols-[1fr_430px] flex-1 min-h-0 mx-auto w-full max-w-[1240px] gap-5 px-5 py-3.5 overflow-hidden">
        {/* LEFT COLUMN: Vertical Eval Bar + Large Square Board + Player Bars */}
        <section
          style={{ containerType: 'size' }}
          className="flex h-full min-h-0 w-full items-center justify-center overflow-hidden"
        >
          <div className="flex items-stretch gap-2.5">
            {/* Vertical Eval Bar */}
            <div
              style={{
                height: settings.show_player_bars
                  ? 'calc(min(calc(100cqw - 38px), calc(100cqh - 56px)) + 56px)'
                  : 'min(calc(100cqw - 38px), 100cqh)',
              }}
              className="relative flex w-6 shrink-0 flex-col overflow-hidden rounded-md bg-[#403d39] ring-1 ring-black/40"
            >
              <div
                style={{
                  height:
                    orientation === 'white'
                      ? `${100 - whiteBarPercent}%`
                      : `${whiteBarPercent}%`,
                }}
                className={`w-full transition-[height] duration-300 ease-out ${
                  orientation === 'white' ? 'bg-[#403d39]' : 'bg-[#f0f0ee]'
                }`}
              />
              <div
                className={`flex-1 w-full ${
                  orientation === 'white' ? 'bg-[#f0f0ee]' : 'bg-[#403d39]'
                }`}
              />
              <span
                className={`pointer-events-none absolute left-1/2 -translate-x-1/2 text-[9px] font-black leading-none tracking-tight ${
                  (orientation === 'white' && whiteAdvantage) ||
                  (orientation === 'black' && !whiteAdvantage)
                    ? `bottom-1.5 ${whiteAdvantage ? 'text-[#262421]' : 'text-white'}`
                    : `top-1.5 ${whiteAdvantage ? 'text-[#262421]' : 'text-white'}`
                }`}
              >
                {evalLabel}
              </span>
            </div>

            {/* Board + Player Bars */}
            <div
              style={{
                width: settings.show_player_bars
                  ? 'min(calc(100cqw - 38px), calc(100cqh - 56px))'
                  : 'min(calc(100cqw - 38px), 100cqh)',
              }}
              className="flex flex-col overflow-hidden rounded-lg shadow-2xl ring-1 ring-black/40"
            >
              {settings.show_player_bars && renderPlayerBar(topColor)}

              <ChessBoard
                fen={displayedFen}
                orientation={orientation}
                highlightMove={highlightMove}
                badgeSquare={badgeSquare}
                arrows={boardArrows}
                interactive={freeMode || (retryState.active && !retryState.evaluating)}
                allowedColor={retryState.active && currentMove ? currentMove.color : null}
                onUserMove={(from, to, promo) => void handleInteractiveMove(from, to, promo)}
                onSwipeNext={() => navigateToPly(currentPly + 1)}
                onSwipePrev={() => navigateToPly(currentPly - 1)}
              />

              {settings.show_player_bars && renderPlayerBar(bottomColor)}
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Coach Card + 2-Column Scrollable Move Table + Controls */}
        <aside className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl bg-[#1c1c1e] ring-1 ring-white/[0.08] shadow-xl">
          {/* Desktop Coach Section */}
          <div className="shrink-0 border-b border-white/[0.08] p-3.5">
            <div className="flex items-start gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/coach.svg"
                alt="Coach"
                className="mt-0.5 h-12 w-12 shrink-0 rounded-xl shadow ring-1 ring-white/15"
              />
              <div className="coach-bubble relative min-h-[108px] max-h-[168px] flex-1 rounded-xl bg-white px-3 py-2.5 text-[#262421] shadow-md min-w-0">
                <div className="no-scrollbar max-h-[146px] overflow-y-auto">
                  {renderCoachBubbleContent(true)}
                </div>
              </div>
            </div>
          </div>

          {/* Desktop 2-Column Move Table */}
          <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2">
            <div className="space-y-0.5">
              {movePairs.map((pair) => (
                <div
                  key={pair.moveNumber}
                  className="grid grid-cols-[34px_1fr_1fr] items-center gap-1 rounded-lg px-1.5 py-0.5 text-xs odd:bg-white/[0.02]"
                >
                  <span className="font-mono text-[11px] font-semibold text-[#6e6e73]">
                    {pair.moveNumber}.
                  </span>

                  {[pair.white, pair.black].map((m, sideIdx) => {
                    if (!m) return <div key={sideIdx} />;
                    const isActive = !freeMode && currentPly === m.ply;
                    const meta = CLASSIFICATION_MAP[m.classification];
                    const showDot = ['brilliant', 'great', 'mistake', 'miss', 'blunder', 'inaccuracy', 'book'].includes(
                      m.classification
                    );
                    return (
                      <button
                        key={m.ply}
                        type="button"
                        onClick={() => {
                          if (freeMode) toggleFreeAnalysis();
                          navigateToPly(m.ply);
                        }}
                        className={`flex items-center justify-between gap-1 rounded-md px-2 py-1 text-left font-bold transition-colors ${
                          isActive
                            ? 'bg-[#3a3a3c] text-white ring-1 ring-white/25'
                            : 'text-[#d4d2cf] hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        <span className="truncate">{m.sanDe}</span>
                        {showDot && (
                          <span
                            style={{ backgroundColor: meta.color }}
                            title={meta.label}
                            className="h-2 w-2 shrink-0 rounded-full"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          {/* Desktop Bottom Navigation & Action Controls */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#141416] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => navigateToPly(0)}
                disabled={currentPly <= 0 || freeMode}
                className="rounded-lg bg-[#0f0f11] px-2.5 py-1 text-[11px] font-bold text-[#a1a1a6] hover:bg-[#2c2c2e] hover:text-white disabled:opacity-35"
              >
                Start
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => navigateToPly(currentPly - 1)}
                  disabled={currentPly <= 0 || freeMode}
                  aria-label="Vorheriger Zug"
                  className="flex h-8 w-10 items-center justify-center rounded-lg bg-[#0f0f11] text-[#d4d2cf] hover:bg-[#2c2c2e] hover:text-white disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="min-w-[60px] text-center font-mono text-[11px] font-bold text-[#8e8e93]">
                  {currentPly}/{totalPlies}
                </span>
                <button
                  type="button"
                  onClick={() => navigateToPly(currentPly + 1)}
                  disabled={currentPly >= totalPlies || freeMode}
                  aria-label="Nächster Zug"
                  className="flex h-8 w-10 items-center justify-center rounded-lg bg-[#0f0f11] text-[#d4d2cf] hover:bg-[#2c2c2e] hover:text-white disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => navigateToPly(totalPlies)}
                disabled={currentPly >= totalPlies || freeMode}
                className="rounded-lg bg-[#0f0f11] px-2.5 py-1 text-[11px] font-bold text-[#a1a1a6] hover:bg-[#2c2c2e] hover:text-white disabled:opacity-35"
              >
                Ende
              </button>
            </div>

            {renderActionButtons(false)}
          </div>
        </aside>
      </div>

      {/* On-Demand AI Explanation Sheet ("Warum genau?") */}
      <ExplainDrawer
        open={explainOpen}
        onClose={() => setExplainOpen(false)}
        gameId={game.id}
        move={currentMove}
      />
    </div>
  );
}

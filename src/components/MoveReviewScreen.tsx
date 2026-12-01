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

  const displayedFen = useMemo(() => {
    if (freeMode) return activeFreeFen;
    if (pvPlayback.active && pvPlayback.fens[pvPlayback.stepIndex]) {
      return pvPlayback.fens[pvPlayback.stepIndex];
    }
    if (retryState.active) return retryState.fen;
    return currentMove ? currentMove.fenAfter : START_FEN;
  }, [activeFreeFen, currentMove, freeMode, pvPlayback, retryState]);

  const displayedEval: EvalScore = useMemo(() => {
    if (freeMode && liveLines[0]) return liveLines[0].evalScore;
    if (retryState.active && currentMove) return currentMove.evalBefore;
    if (currentMove) return currentMove.evalAfter;
    return { cp: 20, mate: null };
  }, [currentMove, freeMode, liveLines, retryState.active]);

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
    if (!currentMove) return null;
    return {
      from: currentMove.from,
      to: currentMove.to,
      classification: currentMove.classification,
    };
  }, [currentMove, freeHistory, freeMode, pvPlayback, retryState]);

  // Classification badge on destination square (Layer 2)
  const badgeSquare = useMemo(() => {
    if (freeMode || pvPlayback.active || retryState.active || !currentMove) return null;
    return {
      square: currentMove.to,
      classification: currentMove.classification,
    };
  }, [currentMove, freeMode, pvPlayback.active, retryState.active]);

  // Multi-color SVG arrows (Layer 3):
  // - Green: Best engine move (automatically on mistakes/inaccuracies/misses/blunders, or when toggled via "Am besten", or top live line in Free Analysis)
  // - Light Blue: Opponent's best immediate reply / threat
  // - Yellow/Gold: Tactical follow-up line (e.g. PV move #3 / second live line)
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
      // Show green arrow for next PV move about to play if any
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

    const isSuboptimal = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(
      currentMove.classification
    );
    const hasDifferentBest =
      Boolean(currentMove.bestMoveUci) && currentMove.bestMoveUci !== currentMove.uci;

    // Green Arrow: Best Engine Move
    if (hasDifferentBest && (isSuboptimal || showBestArrow) && currentMove.bestMoveUci) {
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

    // Gold Arrow: Tactical follow-up / attack line when best move is shown and PV has depth >= 3
    if (
      showBestArrow &&
      currentMove.pvLineUci.length >= 3 &&
      currentMove.pvLineUci[2].length >= 4
    ) {
      const tac = currentMove.pvLineUci[2];
      list.push({
        from: tac.slice(0, 2),
        to: tac.slice(2, 4),
        color: 'gold',
      });
    }

    return list;
  }, [currentMove, freeMode, liveLines, pvPlayback, retryState.active, showBestArrow]);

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
      <div className="flex h-7 shrink-0 items-center justify-between gap-2 bg-[#262421] px-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <PlayerAvatar username={username} avatarUrl={avatar} size="xs" />
          <span className="truncate text-xs font-extrabold text-white max-w-[115px]">
            {username}
          </span>
          {rating && (
            <span className="shrink-0 text-[11px] font-semibold text-[#9c9a97]">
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
              <span className="ml-1 shrink-0 text-[11px] font-extrabold text-[#d4d2cf]">
                +{advantage}
              </span>
            )}
          </div>
        </div>

        {clock && (
          <span className="shrink-0 rounded bg-[#1d1b19] px-2 py-0.5 font-mono text-[11px] font-bold text-[#e5e5e5] ring-1 ring-white/10">
            {clock}
          </span>
        )}
      </div>
    );
  };

  // Determine contextual Button 1 ("Nochmal" vs "Warum?")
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

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#312e2b]">
      {/* ZONE 1: Top Navigation Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-white/10 bg-[#262421] px-2 safe-top">
        <button
          type="button"
          onClick={onBackToSummary}
          aria-label="Zurück zur Übersicht"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-2">
          <h1 className="text-sm font-extrabold tracking-tight text-white">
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
            className={`flex h-9 w-9 items-center justify-center rounded-lg active:scale-95 ${
              freeMode
                ? 'bg-[#81b64c] text-white'
                : 'text-[#bababa] hover:bg-white/10 hover:text-white'
            }`}
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
            title="Brett drehen"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
          >
            <ArrowUpDown className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Einstellungen"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white active:scale-95"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* ZONE 2: Horizontal Evaluation Bar */}
      <div className="shrink-0 px-2.5 pt-1.5 pb-1">
        <div className="relative flex h-5 w-full overflow-hidden rounded-md bg-[#403d39] ring-1 ring-black/40">
          <div
            style={{ width: `${whiteBarPercent}%` }}
            className="h-full bg-[#f0f0ee] transition-[width] duration-300 ease-out"
          />
          {/* Eval Label inside bar */}
          <span
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-[11px] font-black leading-none tracking-tight ${
              whiteAdvantage
                ? 'left-2 text-[#262421]'
                : 'right-2 text-white'
            }`}
          >
            {evalLabel}
          </span>
        </div>
      </div>

      {/* ZONE 3: Coach Avatar + White Speech Bubble */}
      <section className="flex shrink-0 items-start gap-2.5 px-2.5 pb-1.5 min-h-[82px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/coach.svg"
          alt="Coach"
          className="mt-0.5 h-12 w-12 shrink-0 rounded-xl shadow ring-1 ring-white/15"
        />

        <div className="coach-bubble relative flex-1 rounded-xl bg-white px-3 py-2 text-[#262421] shadow-md min-w-0">
          {/* Case A: Free Analysis Mode */}
          {freeMode ? (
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
                    className="inline-flex items-center gap-0.5 rounded bg-[#262421] px-1.5 py-0.5 text-[10px] font-bold text-white"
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
          ) : pvPlayback.active ? (
            /* Case B: Animated PV Playback ("Anzeigen") */
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#45752a]">
                  Engine-Variante ({pvPlayback.stepIndex}/{pvPlayback.movesSanDe.length})
                </span>
                <button
                  type="button"
                  onClick={stopPvPlayback}
                  className="rounded-md bg-[#262421] px-2 py-0.5 text-[10px] font-bold text-white"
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
          ) : retryState.active && retryState.feedback ? (
            /* Case C: Interactive "Nochmal" Retry Mode */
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
              <p className="text-[12px] font-semibold leading-snug text-[#3d3a36]">
                {retryState.feedback.text}
              </p>
            </div>
          ) : currentMove ? (
            /* Case D: Standard Move Review Bubble */
            <div className="space-y-1">
              {/* Header row: badge + piece icon + move headline + light-grey eval pill */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ClassificationBadge classification={currentMove.classification} size="sm" />
                  <MiniPieceIcon piece={currentMove.piece} color={currentMove.color} />
                  <span className="truncate text-[13px] font-extrabold leading-tight text-[#262421]">
                    {currentMove.headline}
                  </span>
                </div>
                <span className="shrink-0 rounded-md bg-[#eceae6] px-1.5 py-0.5 text-[11px] font-black text-[#312e2b]">
                  {formatEvalLabel(currentMove.evalAfter)}
                </span>
              </div>

              {/* Special Case: Book Move embedded opening + personal winrate box */}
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
                      {openingStats.gamesPlayed} Mal gespielt. {openingStats.winRate} % Gewinnquote.
                    </div>
                  )}
                </div>
              ) : (
                <p className="line-clamp-2 text-[11.5px] font-medium leading-snug text-[#3d3a36]">
                  {currentMove.ruleExplanation}
                </p>
              )}

              {/* Compact "Warum genau?" AI Trigger */}
              <div className="flex items-center justify-between pt-0.5">
                <button
                  type="button"
                  onClick={() => setExplainOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full bg-[#262421] px-2.5 py-0.5 text-[10.5px] font-bold text-white hover:bg-[#3c3934] active:scale-95"
                >
                  <Sparkles className="h-3 w-3 text-[#81b64c]" />
                  Warum genau?
                </button>
                {currentMove.bestMoveSanDe &&
                  currentMove.bestMoveSanDe !== currentMove.sanDe &&
                  currentMove.classification !== 'book' && (
                    <span className="text-[10px] font-bold text-[#6e6b66]">
                      Best: <strong className="text-[#45752a]">{currentMove.bestMoveSanDe}</strong>
                    </span>
                  )}
              </div>
            </div>
          ) : (
            /* Start Position (Ply 0) */
            <div className="space-y-1">
              <div className="text-[13px] font-extrabold text-[#262421]">Ausgangsstellung</div>
              <p className="text-[11.5px] font-medium text-[#45423e]">
                Tippe auf „Nächste“ oder wische nach links, um Zug für Zug durch die Partie zu gehen.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* ZONE 4: Chessboard (Full Width, Aspect Square) + Toggleable Compact Player Bars */}
      <section
        style={{ containerType: 'size' }}
        className="flex flex-1 min-h-0 w-full flex-col items-center justify-center overflow-hidden"
      >
        <div
          style={{
            width: settings.show_player_bars
              ? 'min(100cqw, calc(100cqh - 56px))'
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

      {/* ZONE 5: Horizontal Move Strip */}
      <nav
        aria-label="Zugliste"
        className="flex h-10 shrink-0 items-center border-t border-white/10 bg-[#262421] px-1"
      >
        <button
          type="button"
          onClick={() => navigateToPly(currentPly - 1)}
          disabled={currentPly <= 0 || freeMode}
          aria-label="Vorheriger Zug"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white disabled:opacity-30"
        >
          <ChevronLeft className="h-5 w-5" />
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
                className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-bold transition-colors ${
                  isActive
                    ? 'bg-[#4b4742] text-white ring-1 ring-white/25'
                    : 'text-[#bababa] hover:bg-white/5 hover:text-white'
                }`}
              >
                {m.color === 'w' && (
                  <span className="text-[10px] font-semibold text-[#8b8987]">
                    {m.moveNumber}.
                  </span>
                )}
                <span>{m.sanDe}</span>
                {showDot && (
                  <span
                    style={{ backgroundColor: meta.color }}
                    className="h-2 w-2 shrink-0 rounded-full"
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
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#bababa] hover:bg-white/10 hover:text-white disabled:opacity-30"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </nav>

      {/* ZONE 6: Contextual Bottom Action Bar (4 Elements, Safe-Area-aware) */}
      <footer className="shrink-0 border-t border-white/10 bg-[#262421] px-2 pt-2 safe-bottom">
        <div className="grid grid-cols-[1fr_1fr_1fr_1.45fr] gap-1.5">
          {/* Button 1: Contextual ("Nochmal" on Mistakes/Miss/Blunder, else "Details/Warum?") */}
          {canRetryCurrent ? (
            <button
              type="button"
              onClick={handleStartRetry}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[11px] font-bold transition-colors ${
                retryState.active
                  ? 'bg-[#e6912c] text-white border-b-3 border-[#9e5d13]'
                  : 'btn-chess-dark'
              }`}
            >
              <RotateCcw className="h-4 w-4" />
              <span>Nochmal</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!currentMove || freeMode}
              onClick={() => setExplainOpen(true)}
              className="btn-chess-dark flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[11px]"
            >
              <Sparkles className="h-4 w-4 text-[#81b64c]" />
              <span>Details</span>
            </button>
          )}

          {/* Button 2: "Anzeigen" (Animated Stockfish PV Line playback) */}
          <button
            type="button"
            disabled={!canShowPv}
            onClick={handleShowPvLine}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[11px] font-bold transition-colors ${
              pvPlayback.active
                ? 'bg-[#5c8bb0] text-white border-b-3 border-[#395e7a]'
                : 'btn-chess-dark'
            }`}
          >
            {pvPlayback.active ? (
              <StopIcon className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            <span>{pvPlayback.active ? 'Stopp' : 'Anzeigen'}</span>
          </button>

          {/* Button 3: "Am besten" (Toggle green best-move engine arrow) */}
          <button
            type="button"
            disabled={bestButtonDisabled}
            onClick={() => setShowBestArrow((v) => !v)}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[11px] font-bold transition-colors ${
              showBestArrow && !bestButtonDisabled
                ? 'bg-[#81b64c]/30 text-[#c7eb9b] ring-1 ring-[#81b64c] border-b-3 border-[#45752a]'
                : 'btn-chess-dark'
            }`}
          >
            <Star className="h-4 w-4" />
            <span>Am besten</span>
          </button>

          {/* Button 4: Primary CTA "Nächste" (wide 3D green button) */}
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
            className="btn-chess-primary flex items-center justify-center gap-1 rounded-xl px-3 py-2 text-sm"
          >
            <span>
              {freeMode ? 'Zur Partie' : currentPly >= totalPlies ? 'Übersicht' : 'Nächste'}
            </span>
            {!freeMode && currentPly < totalPlies && <ChevronRight className="h-4 w-4" />}
          </button>
        </div>
      </footer>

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

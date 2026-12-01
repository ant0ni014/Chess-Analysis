-- Chess Game Review — Supabase PostgreSQL Schema
-- Import via Supabase SQL Editor (Project -> SQL Editor -> New Query -> Run)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. User Settings (singleton row id = 'default')
CREATE TABLE IF NOT EXISTS public.user_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  chess_username TEXT NOT NULL DEFAULT 'antonPN',
  analysis_preset TEXT NOT NULL DEFAULT 'fast'
    CHECK (analysis_preset IN ('fast', 'standard', 'deep')),
  auto_poll BOOLEAN NOT NULL DEFAULT TRUE,
  sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  show_player_bars BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.user_settings (id, chess_username, analysis_preset, auto_poll, sound_enabled, show_player_bars)
VALUES ('default', 'antonPN', 'fast', TRUE, TRUE, TRUE)
ON CONFLICT (id) DO NOTHING;

-- 2. Player Avatar & Profile Cache (7-day TTL against Chess.com 429 rate limits)
CREATE TABLE IF NOT EXISTS public.player_cache (
  username TEXT PRIMARY KEY,
  avatar_url TEXT,
  country_code TEXT,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Synchronized Chess.com / Imported Games
CREATE TABLE IF NOT EXISTS public.games (
  id TEXT PRIMARY KEY,
  chess_username TEXT NOT NULL,
  url TEXT NOT NULL,
  pgn TEXT NOT NULL,
  white_username TEXT NOT NULL,
  white_rating INTEGER,
  white_result TEXT NOT NULL,
  black_username TEXT NOT NULL,
  black_rating INTEGER,
  black_result TEXT NOT NULL,
  time_class TEXT NOT NULL DEFAULT 'blitz',
  end_time TIMESTAMPTZ NOT NULL,
  opening_eco TEXT,
  opening_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_games_username_endtime
  ON public.games (LOWER(chess_username), end_time DESC);

CREATE INDEX IF NOT EXISTS idx_games_opening_eco
  ON public.games (LOWER(chess_username), opening_eco);

-- 4. Cached Stockfish Game Analyses
CREATE TABLE IF NOT EXISTS public.game_analyses (
  game_id TEXT PRIMARY KEY REFERENCES public.games(id) ON DELETE CASCADE,
  analysis_preset TEXT NOT NULL DEFAULT 'fast'
    CHECK (analysis_preset IN ('fast', 'standard', 'deep')),
  white_accuracy DOUBLE PRECISION NOT NULL,
  black_accuracy DOUBLE PRECISION NOT NULL,
  white_est_elo INTEGER NOT NULL,
  black_est_elo INTEGER NOT NULL,
  summary_counts JSONB NOT NULL,
  phase_ratings JSONB NOT NULL,
  moves_data JSONB NOT NULL,
  analyzed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Cached On-Demand Gemini Move Explanations ("Warum genau?")
CREATE TABLE IF NOT EXISTS public.move_explanations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id TEXT NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  ply INTEGER NOT NULL,
  detailed_explanation TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_move_explanations_game_ply UNIQUE (game_id, ply)
);

CREATE INDEX IF NOT EXISTS idx_move_explanations_game
  ON public.move_explanations (game_id);

-- Security: Enable Row Level Security on all tables with no anon/public policies.
-- All reads and writes run exclusively server-side through Next.js API routes
-- using the SUPABASE_SERVICE_ROLE_KEY (which bypasses RLS safely).
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.move_explanations ENABLE ROW LEVEL SECURITY;

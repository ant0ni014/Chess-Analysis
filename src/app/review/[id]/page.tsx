import {
  getAnalysis,
  getGameWithPlayers,
  getOpeningStats,
  getSettings,
  getStorageMode,
  isSupabaseConfigured,
} from '@/lib/db';
import { isPinProtectionEnabled } from '@/lib/auth';
import { ReviewContainer } from '@/components/ReviewContainer';

export const dynamic = 'force-dynamic';

export default async function ReviewGamePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const gameId = decodeURIComponent(id);
  const storageMode = getStorageMode();

  let game = null;
  let analysis = null;
  let settings = null;
  let openingStats = null;

  if (isSupabaseConfigured()) {
    const [g, a, s] = await Promise.all([
      getGameWithPlayers(gameId),
      getAnalysis(gameId),
      getSettings(),
    ]);
    game = g;
    analysis = a;
    settings = s;

    if (game && settings) {
      const lastBookMove = analysis?.moves_data
        ? [...analysis.moves_data].reverse().find((m) => m.classification === 'book' && m.openingName)
        : null;
      const eco = lastBookMove?.openingEco ?? game.opening_eco;
      const openingName = lastBookMove?.openingName ?? game.opening_name;
      openingStats = await getOpeningStats(settings.chess_username, eco, openingName);
    }
  }

  return (
    <ReviewContainer
      gameId={gameId}
      initialGame={game}
      initialAnalysis={analysis}
      initialSettings={settings}
      initialOpeningStats={openingStats}
      storageMode={storageMode}
      pinEnabled={isPinProtectionEnabled()}
    />
  );
}

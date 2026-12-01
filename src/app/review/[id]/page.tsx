import { notFound } from 'next/navigation';
import {
  getAnalysis,
  getGameWithPlayers,
  getOpeningStats,
  getSettings,
  getStorageMode,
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

  const [game, analysis, settings] = await Promise.all([
    getGameWithPlayers(gameId),
    getAnalysis(gameId),
    getSettings(),
  ]);

  if (!game) {
    notFound();
  }

  const lastBookMove = analysis?.moves_data
    ? [...analysis.moves_data].reverse().find((m) => m.classification === 'book' && m.openingName)
    : null;

  const eco = lastBookMove?.openingEco ?? game.opening_eco;
  const openingName = lastBookMove?.openingName ?? game.opening_name;
  const openingStats = await getOpeningStats(settings.chess_username, eco, openingName);

  return (
    <ReviewContainer
      game={game}
      initialAnalysis={analysis}
      initialSettings={settings}
      initialOpeningStats={openingStats}
      storageMode={getStorageMode()}
      pinEnabled={isPinProtectionEnabled()}
    />
  );
}

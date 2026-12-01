import {
  getSettings,
  getStorageMode,
  listGamesWithAnalysis,
} from '@/lib/db';
import { isPinProtectionEnabled } from '@/lib/auth';
import { HomeClient } from '@/components/HomeClient';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const settings = await getSettings();
  const games = await listGamesWithAnalysis(settings.chess_username);

  return (
    <HomeClient
      initialSettings={settings}
      initialGames={games}
      initialStorageMode={getStorageMode()}
      initialPinEnabled={isPinProtectionEnabled()}
    />
  );
}

import {
  getSettings,
  getStorageMode,
  isSupabaseConfigured,
  listGamesWithAnalysis,
} from '@/lib/db';
import { isPinProtectionEnabled } from '@/lib/auth';
import { HomeClient } from '@/components/HomeClient';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const storageMode = getStorageMode();
  const useServerDb = isSupabaseConfigured();

  const settings = useServerDb ? await getSettings() : null;
  const games = useServerDb && settings ? await listGamesWithAnalysis(settings.chess_username) : [];

  return (
    <HomeClient
      initialSettings={settings}
      initialGames={games}
      initialStorageMode={storageMode}
      initialPinEnabled={isPinProtectionEnabled()}
    />
  );
}

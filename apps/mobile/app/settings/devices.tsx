import { Redirect, useLocalSearchParams } from 'expo-router';

// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { SettingsPrivateChatsScreen } from '@/features/settings/screens/settings-private-chats-screen';
import { CHATS_PASSKEY_OPEN } from '@/lib/chats-passkey-open';
import { searchParamOf } from '@/lib/navigation';

export default function SettingsDevicesRoute() {
  const { remove } = useLocalSearchParams<{ remove?: string | string[] }>();
  if (!CHATS_PASSKEY_OPEN) return <Redirect href="/settings" />;
  return <SettingsPrivateChatsScreen asksToLeave={searchParamOf(remove) !== null} />;
}

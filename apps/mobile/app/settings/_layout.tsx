import { Stack } from 'expo-router';

// The screen's own modules, not the feature's index, so the route carries no other screen (D-994).
import { useSettingsPanes } from '@/features/settings/components/use-settings-panes';
import { SettingsLayout } from '@/features/settings/screens/settings-layout';

export default function SettingsRouteLayout() {
  // Beside the list a page takes the place of another in the same pane, with no slide.
  const inPane = useSettingsPanes() !== null;
  return (
    <SettingsLayout>
      <Stack screenOptions={{ headerShown: false, ...(inPane ? { animation: 'none' } : {}) }} />
    </SettingsLayout>
  );
}

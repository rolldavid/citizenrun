// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { SettingsBlockedScreen } from '@/features/settings/screens/settings-blocked-screen';

export default function SettingsBlockedRoute() {
  return <SettingsBlockedScreen />;
}

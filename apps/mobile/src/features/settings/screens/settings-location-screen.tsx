import type { JSX } from 'react';

import type { SettingsLocationViewModel } from '@/features/settings/view-models/settings-location.types';
import { useSettingsLocationViewModel } from '@/features/settings/view-models/use-settings-location-view-model';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

/** SCR-settings-location: set, change or remove the place. A scaffold until the screen is drawn. */
export function SettingsLocationScreenView(_props: { vm: SettingsLocationViewModel }): JSX.Element {
  return (
    <Screen testID="settings.location">
      <Skeleton shape="row" />
      <Skeleton shape="row" />
      <Skeleton shape="row" />
    </Screen>
  );
}

export function SettingsLocationScreen(): JSX.Element {
  const vm = useSettingsLocationViewModel();
  return <SettingsLocationScreenView vm={vm} />;
}

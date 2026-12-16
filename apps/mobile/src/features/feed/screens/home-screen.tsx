import type { JSX } from 'react';

import type { HomeViewModel } from '@/features/feed/view-models/home.types';
import { Screen } from '@/ui/components/screen';

/** SCR-home's frame, drawn empty until the feed's visual layer replaces it. */
export function HomeScreenView({ vm }: { vm: HomeViewModel }): JSX.Element {
  return (
    <Screen
      width="feed"
      scroll={false}
      appBar={null}
      offline={vm.status === 'ready' && vm.stale}
      testID="feed.screen"
    >
      {null}
    </Screen>
  );
}

export function HomeScreen(): JSX.Element {
  return <HomeScreenView vm={{ status: 'loading' }} />;
}

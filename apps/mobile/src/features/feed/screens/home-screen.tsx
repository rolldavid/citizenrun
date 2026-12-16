import { lazy, Suspense } from 'react';
import type { JSX } from 'react';
import type { HomeViewModel } from '../view-models/home.types';

const Feed = lazy(() =>
  import('./home-feed-screen').then((screen) => ({ default: screen.HomeScreen })),
);
const Preview = lazy(() =>
  import('./home-feed-screen').then((screen) => ({ default: screen.HomeScreenView })),
);

export function HomeScreen(): JSX.Element {
  return (
    <Suspense fallback={null}>
      <Feed />
    </Suspense>
  );
}
export function HomeScreenView({ vm }: { vm: HomeViewModel }): JSX.Element {
  return (
    <Suspense fallback={null}>
      <Preview vm={vm} />
    </Suspense>
  );
}

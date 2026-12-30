import { Suspense, lazy } from 'react';
import type { ComponentProps, JSX } from 'react';

import type * as DevScreens from './screens';

// Every development screen is in one chunk that loads when one of them is opened. A route file that
// imported its screen would make the web build split the modules all routes share by which of these
// screens draw them too, and every page would load that many more files (D-448). The chunk
// fetches the words of the share window and of a thread itself: named here, their loader would split those modules too.
const load = async (): Promise<typeof DevScreens> => {
  const screens = await import('./screens');
  await Promise.all([screens.loadShareCatalogs(), screens.loadMessageCatalogs()]);
  return screens;
};

const Art = lazy(async () => ({ default: (await load()).ArtScreen }));
const AuthButtons = lazy(async () => ({ default: (await load()).AuthButtonsScreen }));
const CardSpike = lazy(async () => ({ default: (await load()).CardSpikeScreen }));
const Fixture = lazy(async () => ({ default: (await load()).FixtureScreen }));
const Gallery = lazy(async () => ({ default: (await load()).GalleryScreen }));

export function ArtScreen(): JSX.Element {
  return (
    <Suspense fallback={null}>
      <Art />
    </Suspense>
  );
}

export function AuthButtonsScreen(): JSX.Element {
  return (
    <Suspense fallback={null}>
      <AuthButtons />
    </Suspense>
  );
}

export function CardSpikeScreen(): JSX.Element {
  return (
    <Suspense fallback={null}>
      <CardSpike />
    </Suspense>
  );
}

export function FixtureScreen(props: ComponentProps<typeof DevScreens.FixtureScreen>): JSX.Element {
  return (
    <Suspense fallback={null}>
      <Fixture {...props} />
    </Suspense>
  );
}

export function GalleryScreen(props: ComponentProps<typeof DevScreens.GalleryScreen>): JSX.Element {
  return (
    <Suspense fallback={null}>
      <Gallery {...props} />
    </Suspense>
  );
}

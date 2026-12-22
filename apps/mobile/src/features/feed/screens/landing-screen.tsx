import { lazy, Suspense } from 'react';
import type { JSX } from 'react';

import type { LandingViewModel } from '../view-models/landing.types';

// The page loads on demand, as Home does: a signed-in visitor's `/` never carries it.
const Page = lazy(() =>
  import('../components/landing-page').then((page) => ({ default: page.LandingPage })),
);
const Preview = lazy(() =>
  import('../components/landing-page').then((page) => ({ default: page.LandingPageView })),
);

/** SCR-landing. `next` is the route's `next` query parameter, or null when it has none. */
export function LandingScreen({ next }: { next: string | null }): JSX.Element {
  return (
    <Suspense fallback={null}>
      <Page next={next} />
    </Suspense>
  );
}

/** SCR-landing from a view-model, for the fixture registry and tests. */
export function LandingScreenView({ vm }: { vm: LandingViewModel }): JSX.Element {
  return (
    <Suspense fallback={null}>
      <Preview vm={vm} />
    </Suspense>
  );
}

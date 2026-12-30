import { Suspense } from 'react';

import { LandingScreen } from '@/features/landing';

import { useFramePresence } from '@/lib/session-state';

/** The start of the site (D-1184): the landing for a visitor. The guard leads everyone else to Explore. */
export default function StartRoute() {
  if (useFramePresence() !== 'absent') return null;
  return (
    <Suspense fallback={null}>
      <LandingScreen />
    </Suspense>
  );
}

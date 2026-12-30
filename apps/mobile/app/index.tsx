import { Suspense } from 'react';

import { LandingScreen } from '@/features/landing';

import { useFramePresence } from '@/lib/session-state';

/**
 * The start of the site (D-1184): the landing for a visitor. It stands under the tabs and not in them,
 * so the way back from Explore is to where the visitor was. The guard leads everyone else to Explore.
 */
export default function StartRoute() {
  if (useFramePresence() !== 'absent') return null;
  return (
    <Suspense fallback={null}>
      <LandingScreen />
    </Suspense>
  );
}

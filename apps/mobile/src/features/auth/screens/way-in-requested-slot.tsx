import { Suspense, lazy } from 'react';
import type { JSX } from 'react';

import { useMe } from '@/features/system';

const WayInRequested = lazy(() =>
  import('./way-in-requested').then((module) => ({ default: module.WayInRequested })),
);

/**
 * Tells every other device of the account once that a new way in was asked for (D-1241). It loads
 * nothing while there is none.
 */
export function WayInRequestedSlot(): JSX.Element | null {
  const { me } = useMe();
  const waiting = me?.waitingWayIn ?? null;
  return waiting === null || waiting.askedHere ? null : (
    <Suspense fallback={null}>
      <WayInRequested key={waiting.startsAt} startsAt={waiting.startsAt} />
    </Suspense>
  );
}

import { Suspense, lazy } from 'react';
import type { JSX } from 'react';

import { usePendingActionResult } from '@/lib/pending-action';

// Without a connection its code may not come; the page a person is on stays, with nothing said over it.
const FinishedActionToast = lazy(() =>
  import('./finished-action-toast').then(
    (module) => ({ default: module.FinishedActionToast }),
    () => ({ default: () => null }),
  ),
);

/** Draws nothing and loads nothing until a press made before sign-up has ended. */
export function FinishedActionSlot(): JSX.Element | null {
  const result = usePendingActionResult();
  return result === null ? null : (
    <Suspense fallback={null}>
      <FinishedActionToast result={result} />
    </Suspense>
  );
}

import { Suspense, lazy, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';

import { AuthHalvesFrame } from '@/features/auth/components/auth-screen';
import { WaitingAction } from '@/features/auth/components/waiting-action';
import { useHeroOffices } from '@/features/auth/view-models/use-hero-offices';
import { useWaitingAction } from '@/features/auth/view-models/use-waiting-action';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

// The cards' drawing code is asked for only where a window is wide enough to show it, and sign-in
// goes on without them where it does not come.
const HeroOffices = lazy(() =>
  import('@/features/auth/components/hero-offices').then(
    (module) => ({ default: module.HeroOffices }),
    () => ({ default: () => null }),
  ),
);

/**
 * What stands round every sign-in and sign-up step: the panel in the left half of a wide window,
 * which stays while the steps change, and the press that waits for the account. The group's layout
 * draws it once, so both outlive a change of step.
 */
export function AuthHalves({ children }: { children: ReactNode }): JSX.Element {
  const { waiting, look } = useWaitingAction();
  const offices = useHeroOffices(useBreakpoint().breakpoint === 'expanded');
  const row = useMemo(() => (waiting === null ? null : <WaitingAction vm={waiting} />), [waiting]);
  return (
    <AuthHalvesFrame
      tiles={
        offices === null || offices.length === 0 ? null : (
          <Suspense fallback={null}>
            <HeroOffices offices={offices} />
          </Suspense>
        )
      }
      waiting={row}
      onStep={look}
    >
      {children}
    </AuthHalvesFrame>
  );
}

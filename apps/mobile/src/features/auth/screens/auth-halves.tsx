import { usePathname } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import type { JSX, ReactNode } from 'react';

import type { SignUpStep } from '@/features/auth/components/auth-layout';
import { AuthHalvesFrame } from '@/features/auth/components/auth-screen';
import { WaitingAction } from '@/features/auth/components/waiting-action';
import { useHeroOffices } from '@/features/auth/view-models/use-hero-offices';
import { useWaitingAction } from '@/features/auth/view-models/use-waiting-action';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

/** The step each address of the group is; every other one is sign-in, the first. */
const STEP_AT: Readonly<Record<string, SignUpStep>> = {
  '/onboarding/photo': 2,
  '/onboarding/handle': 3,
  '/onboarding/issues': 4,
  '/onboarding/location': 5,
};

/**
 * What stands round every sign-in and sign-up step: the panel in the left half of a wide window,
 * which stays while the steps change and says what the step is for, and the press that waits for the
 * account. The group's layout draws it once, so both outlive a change of step.
 */
export function AuthHalves({ children }: { children: ReactNode }): JSX.Element {
  const { waiting, look } = useWaitingAction();
  // A band over the form asks for them once it has the room to show them.
  const [asked, setAsked] = useState(false);
  const onHeroRoom = useCallback(() => {
    setAsked(true);
  }, []);
  const offices = useHeroOffices(useBreakpoint().breakpoint === 'expanded' || asked);
  const step = STEP_AT[usePathname()] ?? 1;
  const row = useMemo(() => (waiting === null ? null : <WaitingAction vm={waiting} />), [waiting]);
  return (
    <AuthHalvesFrame
      step={step}
      offices={offices}
      waiting={row}
      onStep={look}
      onHeroRoom={onHeroRoom}
    >
      {children}
    </AuthHalvesFrame>
  );
}

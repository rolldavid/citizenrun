import { routeClassOf } from '@citizenrun/shared';
import type { Me, RouteClass } from '@citizenrun/shared';
import Constants from 'expo-constants';
import { useGlobalSearchParams, usePathname, useRootNavigationState } from 'expo-router';
import { useEffect } from 'react';

import {
  exploreMapHref,
  mapOfficeSlug,
  markNavigationReady,
  peekRememberedNext,
  resolveGuard,
  useRevealShowing,
} from '@/lib/navigation';
import type { GuardInput, GuardResult } from '@/lib/navigation';
import { useSessionPresence } from '@/lib/session-state';
import { links } from '@/platform/links';
import type { SessionPresence } from '@/platform/session';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { useMe } from '../data/me';
import { useBoot, useUpgradeBlocked } from '../data/system-state';
import type { BootState } from '../data/system-state';

import { guardSessionOf } from './root.build';

export type GuardState = {
  path: string;
  next: string | null;
  routeClass: RouteClass;
  presence: SessionPresence;
  me: Me | null;
  /** The server was asked who is here and could not say. */
  checkFailed: boolean;
  boot: BootState;
  navigatorReady: boolean;
  input: GuardInput;
  result: GuardResult;
};

function firstString(value: string | readonly string[] | undefined): string | null {
  if (typeof value === 'string') return value;
  return value?.[0] ?? null;
}

/** The root navigator's state has no key until the navigator has mounted. */
function hasMounted(state: { key?: string } | undefined): boolean {
  return state?.key !== undefined;
}

/** The guard's input as the app stands, and its answer (SCR-root-layout guards). */
export function useGuardState(): GuardState {
  const path = usePathname();
  const params = useGlobalSearchParams();
  const next = firstString(params.next);
  const office = path === '/explore' ? mapOfficeSlug(params.office) : null;
  const presence = useSessionPresence();
  const { me, checkFailed } = useMe();
  const boot = useBoot();
  const upgradeBlocked = useUpgradeBlocked();
  const { breakpoint } = useBreakpoint();
  const navigatorReady = hasMounted(useRootNavigationState());
  const revealShowing = useRevealShowing();
  const variant: unknown = Constants.expoConfig?.extra?.variant;

  const input: GuardInput = {
    path: office === null ? path : exploreMapHref(office),
    next,
    rememberedNext: peekRememberedNext(),
    session: guardSessionOf(presence, me),
    upgradeBlocked,
    landingPageSupported: links.appPromotionSupported,
    revealShowing,
    breakpoint,
    devRoutesAllowed: variant !== 'production',
  };

  useEffect(() => {
    if (navigatorReady) markNavigationReady();
  }, [navigatorReady]);

  return {
    path,
    next,
    routeClass: routeClassOf(path),
    presence,
    me,
    checkFailed,
    boot,
    navigatorReady,
    input,
    result: resolveGuard(input),
  };
}

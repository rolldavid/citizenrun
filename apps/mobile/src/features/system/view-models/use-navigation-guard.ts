import { RETIRED_CREATE_PATH, routeClassOf } from '@citizenrun/shared';
import type { RouteClass } from '@citizenrun/shared';
import { useEffect } from 'react';

import { dismissTo, isAtLocation, isLeaving, replaceWith } from '@/lib/navigation';
import { noteRetiredPage } from '@/lib/retired-page';
import { openStartLink } from '@/lib/start-link';

import { useMinorEnded, useUpgradeBlocked } from '../data/system-state';

import { useGuardState } from './guard-state';

/** The classes of the sign-in and onboarding screens, which the person leaves when signed in. */
const SIGN_IN_FLOW: ReadonlySet<RouteClass> = new Set(['auth', 'onboarding']);

/**
 * Whether a redirect leaves the sign-in flow for the app (guard row 10). The flow was pushed over
 * the screen it started from (Explore, or the page `next` names), so leaving it dismisses back to
 * that screen: a replace would stack a second copy of it, and a second map.
 */
function leavesSignInFlow(from: RouteClass, to: string): boolean {
  return SIGN_IN_FLOW.has(from) && !SIGN_IN_FLOW.has(routeClassOf(to));
}

/**
 * Applies the guard's redirects (SCR-root-layout guards), and opens the link that came while the app
 * was starting where they end; the root layout calls it once.
 */
export function useNavigationGuard(): void {
  const { result, path, next, boot, navigatorReady, routeClass } = useGuardState();
  const upgradeBlocked = useUpgradeBlocked();
  const minorEnded = useMinorEnded();
  const target = result.kind === 'redirect' ? result.to : null;
  useEffect(() => {
    if (boot !== 'ready' || !navigatorReady || upgradeBlocked || minorEnded) return;
    if (isLeaving(path)) return;
    if (target === null || isAtLocation(target, path, next)) {
      openStartLink();
      return;
    }
    // Dismissing goes back to the target where the stack holds it, and replaces where it does not.
    if (leavesSignInFlow(routeClass, target)) dismissTo(target);
    else replaceWith(target);
    if (path === RETIRED_CREATE_PATH) noteRetiredPage();
  }, [target, path, next, routeClass, boot, navigatorReady, upgradeBlocked, minorEnded]);
}

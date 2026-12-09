import { useEffect } from 'react';

import { isAtLocation, replaceWith } from '@/lib/navigation';

import { useMinorEnded, useUpgradeBlocked } from '../data/system-state';

import { openCreateDialog } from './create-dialog-store';
import { useGuardState } from './guard-state';

/** Applies the guard's redirects (SCR-root-layout guards); the root layout calls it once. */
export function useNavigationGuard(): void {
  const { result, path, next, boot, navigatorReady, input } = useGuardState();
  const upgradeBlocked = useUpgradeBlocked();
  const minorEnded = useMinorEnded();
  const target = result.kind === 'redirect' ? result.to : null;
  // Guard row 12: `/create` at medium or expanded goes to `/` with the create dialog open.
  const opensCreateDialog = path === '/create' && input.breakpoint !== 'compact' && target === '/';

  useEffect(() => {
    if (boot !== 'ready' || !navigatorReady || upgradeBlocked || minorEnded) return;
    if (target === null || isAtLocation(target, path, next)) return;
    replaceWith(target);
    if (opensCreateDialog) openCreateDialog();
  }, [target, path, next, boot, navigatorReady, upgradeBlocked, minorEnded, opensCreateDialog]);
}

import { assertNever, routeClassOf } from '@citizenrun/shared';
import { usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';

import { useMe } from '@/features/system';
import { useSessionPresence } from '@/lib/session-state';
import { openShare, shareWindow, useSharesOpen } from '@/lib/shares-open';

import { followWaiting, resetShareStore, takeWaiting } from './share-store';

/**
 * Opens a waiting share again, with its words, once a person with an account stands on a page of the
 * app: a visitor's after they signed in, and one that got no answer after the page was loaded anew.
 * One who leaves sign-in without an account gives it up, and signing out forgets it all.
 */
export function useWaitingShare(): void {
  const path = usePathname();
  const presence = useSessionPresence();
  const { me } = useMe();
  const before = useRef(presence);
  const routeClass = routeClassOf(path);
  const inSignIn = routeClass === 'auth' || routeClass === 'onboarding';
  // While sharing is closed the share waits on, for as long as its words are kept.
  const open = useSharesOpen();
  const landed = me?.onboardingStep === 'done' && open && !inSignIn;

  useEffect(() => {
    const last = before.current;
    before.current = presence;
    switch (presence) {
      case 'absent':
        // A session that ends under the open window asks for the account in it, with the words there.
        if (last === 'present' && !shareWindow().open) resetShareStore();
        else followWaiting(inSignIn);
        return;
      case 'present': {
        // The share in the open window is not taken from under it.
        if (!landed || shareWindow().open) return;
        const waiting = takeWaiting();
        if (waiting !== null) openShare(waiting);
        return;
      }
      case 'unknown':
        return;
      default:
        assertNever(presence);
    }
  }, [presence, inSignIn, landed, path]);
}

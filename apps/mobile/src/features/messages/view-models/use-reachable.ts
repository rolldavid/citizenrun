import type { Me } from '@citizenrun/shared';
import { useEffect } from 'react';

import { hasWaiting, isSettled } from '@/lib/private-chats-note';
import { privateStandingOf } from '@/lib/protected-chats';
import { auth } from '@/platform/auth';
import { links } from '@/platform/links';
import { PRIVATE_CORE_RUNS_HERE } from '@/platform/private-core/runs-here';
import { queryClient } from '@/platform/query-client';

import { openPrivateChatsAhead } from '../data/follow-private-chats';

/** Between two looks at whether the page still asks for something of its own. */
const LOOK_AGAIN_MS = 1_000;

const isDone = (person: string): boolean => isSettled(person) && !hasWaiting(person);

/**
 * Nobody can write to a person who has no device yet. So whoever is here gets this one without going to
 * Chats, on any page, once the page has loaded and asks for nothing more. Once in a session: after that
 * nothing of private chats loads outside of Chats, but for a text that has not left yet.
 */
export function useReachable(me: Me | null): void {
  const person = me !== null && privateStandingOf(me) === 'open' ? me.id : null;
  useEffect(() => {
    if (person === null || !PRIVATE_CORE_RUNS_HERE || isDone(person)) return undefined;
    let callOff = (): void => undefined;
    const look = (): void => {
      if (queryClient.get().isFetching() > 0) {
        const timer = setTimeout(look, LOOK_AGAIN_MS);
        callOff = () => {
          clearTimeout(timer);
        };
        return;
      }
      // A page of Chats has them open by then. One with the script of a sign-in in it is not loaded anew
      // for this: the next one does it.
      if (!isDone(person) && !auth.hasScripts()) openPrivateChatsAhead(person);
    };
    const stop = links.whenQuiet(look, { needed: true });
    return () => {
      stop();
      callOff();
    };
  }, [person]);
}

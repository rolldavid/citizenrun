import type { Me } from '@citizenrun/shared';
import { useEffect } from 'react';

import { hasWaiting, isSettled } from '@/lib/private-chats-note';
import { privateChatsNow, privateStandingOf } from '@/lib/protected-chats';
import { auth } from '@/platform/auth';
import { links } from '@/platform/links';
import { PRIVATE_CORE_RUNS_HERE } from '@/platform/private-core/runs-here';
import { queryClient } from '@/platform/query-client';

import { openPrivateChatsAhead } from '../data/follow-private-chats';

/** Between two looks at whether the page still asks for something of its own. */
const LOOK_AGAIN_MS = 1_000;
/** After an opening it is looked whether it went through: soon at first, then ever more seldom. */
const FIRST_TRY_MS = 10_000;
const LAST_TRY_MS = 300_000;

const isDone = (person: string): boolean => isSettled(person) && !hasWaiting(person);

/**
 * Nobody can write to a person who has no device yet. So whoever is here gets this one without going to
 * Chats, on any page, once the page has loaded and asks for nothing more. Once in a session: after that
 * nothing of private chats loads outside of Chats, but for a text that has not left yet. An opening that
 * failed is tried again; once they are open, what runs them tries again by itself.
 */
export function useReachable(me: Me | null): void {
  const person = me !== null && privateStandingOf(me) === 'open' ? me.id : null;
  useEffect(() => {
    if (person === null || !PRIVATE_CORE_RUNS_HERE || isDone(person)) return undefined;
    let callOff = (): void => undefined;
    let pause = FIRST_TRY_MS;
    const lookIn = (ms: number): void => {
      const timer = setTimeout(look, ms);
      callOff = () => {
        clearTimeout(timer);
      };
    };
    const look = (): void => {
      if (isDone(person) || privateChatsNow().status === 'open') return;
      if (queryClient.get().isFetching() > 0) {
        lookIn(LOOK_AGAIN_MS);
        return;
      }
      // A page of Chats has them open by then. One with the script of a sign-in in it is not loaded anew
      // for this: the next one does it.
      if (auth.hasScripts()) return;
      openPrivateChatsAhead(person);
      lookIn(pause);
      pause = Math.min(pause * 2, LAST_TRY_MS);
    };
    const stop = links.whenQuiet(look, { needed: true });
    return () => {
      stop();
      callOff();
    };
  }, [person]);
}

import { routeClassOf } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';

import {
  clearRememberedNext,
  currentPath,
  isLeaving,
  replaceWith,
  signInHref,
  visitorMayStay,
} from '@/lib/navigation';
import { holdSession } from '@/lib/session-generation';
import { getSessionPresence, setSessionPresence } from '@/lib/session-state';
import { links } from '@/platform/links';
import { session } from '@/platform/session';

import { setUpgradeBlocked, setWayRemoved } from './system-state';

let running: { done: Promise<void>; isSameSession: () => boolean } | null = null;

async function endSession(): Promise<void> {
  // Only a session that is here ends. 'unknown' means none was seen in this page load (the web before
  // E-ME-01 answers), and emptying the cache would strand the public queries in flight. After an end
  // the screens start new, and what they ask as nobody is refused: that is no end of its own, or they
  // would start new for ever.
  const sessionSeen = getSessionPresence() === 'present';
  // Absent first, so the Me query stops before the session end empties the cache.
  setSessionPresence('absent');
  clearRememberedNext();
  if (sessionSeen) {
    const ended = session.endLocal('unauthorized'); // CTL-11
    const isSameSession = holdSession();
    await ended;
    // Somebody has signed in meanwhile: where they are is theirs to say.
    if (!isSameSession()) return;
  }
  const path = currentPath();
  if (isLeaving(path)) return;
  const cls = routeClassOf(path);
  // Rule N4; a dev route stays whatever the session (SCR-root-layout guard row D).
  if (!visitorMayStay(cls) && cls !== 'dev') {
    replaceWith(signInHref(path));
  }
}

/**
 * Rule N4: ends the session on this device (when one was seen) and opens sign-in unless a visitor may
 * stay on the route (a public, sign-in or record page) or it is a dev route. Once for each session,
 * however many of its requests are refused. One that ended because a way to sign in was taken off says
 * so (D-1251).
 */
export function handleUnauthorized(code?: ErrorCode): Promise<void> {
  if (code === 'session_closed_way_removed') setWayRemoved(true);
  if (running?.isSameSession() === true) return running.done;
  const done = endSession().finally(() => {
    if (running?.done === done) running = null;
  });
  // Held after the end has begun, which moved the session on.
  running = { done, isSameSession: holdSession() };
  return done;
}

/** 00 section 6.12: the one reload on the web; the update screen when it answers false. */
export function handleUpgradeRequired(): void {
  if (!links.reloadOnce('upgrade_required')) {
    setUpgradeBlocked(true);
  }
}

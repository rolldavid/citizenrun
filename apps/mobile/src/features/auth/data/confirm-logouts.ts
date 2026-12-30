import { isSignedOutCode } from '@citizenrun/shared';
import { logout as postLogout } from '@citizenrun/shared/api';
import type { LogoutBody } from '@citizenrun/shared/api';
import { focusManager, onlineManager } from '@tanstack/react-query';

import { reportOptimisticFailure } from '@/lib/optimistic-failures';
import { holdSession } from '@/lib/session-generation';
import { attempt, failureCode } from '@/lib/view-models/query';
import { push } from '@/platform/push';
import { session } from '@/platform/session';
import type { UnconfirmedEnd } from '@/platform/session';

import { setRunningLogout } from './running-logout';

// Logging out is over for the person at once; the server is told here, and told again until it has
// said that the session is over. A session that began since is never touched: each request names the
// one it ends.

export const LOGOUT_TIMEOUT_MS = 5_000; // PC6C-15
export const PUSH_TOKEN_READ_MS = 1_000; // the share of LOGOUT_TIMEOUT_MS the token read may take
/** The waits between two tries while the app is open; the last one repeats. */
export const LOGOUT_AGAIN_MS = [15_000, 60_000, 300_000, 900_000] as const;

type Round = 'confirmed' | 'unconfirmed' | 'given_way';

// This device's push token, or null when it has none or does not answer in time. The token stays in
// this call's local value and goes only into E-AUTH-09's body.
async function readPushToken(): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const delay = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
    }, PUSH_TOKEN_READ_MS);
  });
  try {
    return await Promise.race([push.getToken().catch(() => null), delay]);
  } finally {
    clearTimeout(timer);
  }
}

/** A browser's request carries whatever cookie there is, so one that names no session is sent only once, at the press. */
function mayRepeat(end: UnconfirmedEnd): boolean {
  return session.credential === 'bearer' || end.signedInAt !== null;
}

function bodyOf(end: UnconfirmedEnd, pushToken: string | null, isRepeat: boolean): LogoutBody {
  return {
    ...(typeof pushToken === 'string' ? { pushToken } : {}),
    ...(end.signedInAt === null ? {} : { signedInAt: end.signedInAt }),
    ...(isRepeat ? { again: true } : {}),
  };
}

/**
 * Tells the server of one session, and answers whether it is over. The server may say that the browser
 * came with another session than the one named: the tab knew an older sign-in than the cookie. At the
 * press that one is named instead, where it is the same person and nobody has signed in since. A later
 * try cannot tell it from a session the person began afterwards, so it ends none and this browser stays
 * logged out.
 */
async function endOne(
  end: UnconfirmedEnd,
  body: LogoutBody,
  signal: AbortSignal,
  mayNameAgain: () => Promise<boolean>,
): Promise<boolean> {
  const outcome = await attempt(() => postLogout(body, { ...end.init, signal }));
  // Refused as unknown: the session is over already.
  if (!outcome.ok) return isSignedOutCode(failureCode(outcome.failure));
  const other = outcome.value;
  if (other === undefined) return true;
  if (end.personId === null) return false;
  // Somebody else signed in here, which ended the session before theirs.
  if (other.personId !== end.personId) return true;
  if (body.again === true || !(await mayNameAgain())) return false;
  return endOne(end, { ...body, signedInAt: other.signedInAt }, signal, () =>
    Promise.resolve(false),
  );
}

let current: { controller: AbortController; done: Promise<Round> } | null = null;

async function tellServer(isRepeat: boolean, controller: AbortController): Promise<Round> {
  const isStillHere = holdSession();
  const ends = (await session.unconfirmedEnds()).filter((end) => !isRepeat || mayRepeat(end));
  if (ends.length === 0) return 'confirmed';
  const wait = { isOver: false };
  const timer = setTimeout(() => {
    wait.isOver = true;
    controller.abort();
  }, LOGOUT_TIMEOUT_MS);
  // It went with the first try. By a later one the person's next session may have the same token.
  const pushToken = isRepeat ? null : await readPushToken();
  const answers = await Promise.all(
    ends.map(async (end) => {
      const mayNameAgain = async () => {
        const now = await session.unconfirmedEnds();
        return isStillHere() && now.some((other) => other.signedInAt === end.signedInAt);
      };
      const body = bodyOf(end, pushToken, isRepeat);
      const isOver = await endOne(end, body, controller.signal, mayNameAgain);
      if (isOver) await end.settle();
      return isOver;
    }),
  );
  clearTimeout(timer);
  if (answers.every(Boolean)) return 'confirmed';
  return controller.signal.aborted && !wait.isOver ? 'given_way' : 'unconfirmed';
}

let timer: ReturnType<typeof setTimeout> | null = null;
let tries = 0;
let stopWatching: (() => void) | null = null;

function rest(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  stopWatching?.();
  stopWatching = null;
  tries = 0;
}

function tryAgainLater(): void {
  if (timer !== null) clearTimeout(timer);
  const wait = LOGOUT_AGAIN_MS[Math.min(tries, LOGOUT_AGAIN_MS.length - 1)];
  tries += 1;
  timer = setTimeout(() => void confirmLogouts(), wait);
  if (stopWatching !== null) return;
  const stops = [
    onlineManager.subscribe((isOnline) => {
      if (isOnline) void confirmLogouts();
    }),
    focusManager.subscribe((isFocused) => {
      if (isFocused) void confirmLogouts();
    }),
  ];
  stopWatching = () => {
    for (const stop of stops) stop();
  };
}

async function round(isRepeat: boolean): Promise<Round> {
  const controller = new AbortController();
  const done = tellServer(isRepeat, controller);
  current = { controller, done };
  setRunningLogout(controller);
  const result = await done;
  current = null;
  setRunningLogout(null);
  if (result === 'confirmed') rest();
  else tryAgainLater();
  return result;
}

/** Tells the server right after the press, and the person when it could not be told. Never rejects. */
export async function confirmNewLogout(): Promise<void> {
  // One that still runs is about an earlier session and speaks for itself.
  if (current !== null) await current.done;
  if ((await round(false)) === 'unconfirmed') {
    reportOptimisticFailure({ action: 'logOutUnconfirmed', code: 'internal' });
  }
}

/** Tries again for the sessions the server has not confirmed as over. Says nothing. Never rejects. */
export async function confirmLogouts(): Promise<void> {
  if (current === null) await round(true);
}

/** Stops every try. Called by tests. */
export function resetLogoutTries(): void {
  current?.controller.abort();
  current = null;
  setRunningLogout(null);
  rest();
}

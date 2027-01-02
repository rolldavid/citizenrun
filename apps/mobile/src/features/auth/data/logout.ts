import { isSignedOutCode } from '@citizenrun/shared';
import type { ErrorCode, LogoutAllResult } from '@citizenrun/shared';
import { logoutAll } from '@citizenrun/shared/api';
import { useCallback, useEffect, useRef, useState } from 'react';

import { clearRememberedNext, leaveForStart } from '@/lib/navigation';
import { onPrivateChats, privateChatsNow } from '@/lib/protected-chats';
import { noteEndAsked, noteEndRefused, noteOpen } from '@/lib/private-chats-note';
import { namedPerson, noteEndedHere, sessionOwner } from '@/lib/session-generation';
import { setSessionPresence } from '@/lib/session-state';
import { attempt, failureCode, useIsOnline } from '@/lib/view-models/query';
import { links } from '@/platform/links';
import { session } from '@/platform/session';
import { storage } from '@/platform/storage';

import { confirmNewLogout, LOGOUT_TIMEOUT_MS } from './confirm-logouts';

/**
 * Forgets the session on this device at once and opens Home (PM-session-tokens; CTL-11; CTL-18), then
 * tells the server (E-AUTH-09). Resolves when this device is done; nobody waits for the server.
 */
export async function logout(): Promise<void> {
  setSessionPresence('absent');
  clearRememberedNext();
  const ended = session.endLocal('logout');
  // In the same moment, so the page the person was on is not drawn once more for nobody.
  leaveForStart();
  await ended;
  void confirmNewLogout();
}

/** SCR-settings onLogout. */
export function useLogout(): { status: 'idle' | 'sending'; run: () => void } {
  const [status, setStatus] = useState<'idle' | 'sending'>('idle');
  const sending = useRef(false);

  const run = useCallback(() => {
    if (sending.current) return;
    sending.current = true;
    setStatus('sending');
    void (async () => {
      await logout();
      sending.current = false;
      setStatus('idle');
    })();
  }, []);

  return { status, run };
}

export type LogoutEverywhereResult = { ok: true } | { ok: false; code: ErrorCode };

/** Waits while they are opening: chats that are new here get their number with that. */
function chatsSettled(): Promise<void> {
  if (privateChatsNow().status !== 'opening') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const stop = onPrivateChats(() => {
      if (privateChatsNow().status === 'opening') return;
      end();
      resolve();
    });
    const timer = setTimeout(() => {
      end();
      reject(new Error('opening'));
    }, LOGOUT_TIMEOUT_MS);
    const end = (): void => {
      clearTimeout(timer);
      stop();
    };
  });
}

/**
 * The private chats of this browser by their number, which the server leaves open; null where there are none
 * that it knows. They are always named, for the server closes every other one (D-1271). Where the browser does
 * not say, nothing may be ended: it would close the chats of whoever asks.
 */
const ownStoreNow = (): Promise<{ store: string | null } | null> =>
  chatsSettled()
    .then(() => session.ownStore(namedPerson() ?? sessionOwner()))
    .then(
      (store) => ({ store }),
      () => null,
    );
/** What is answered where the browser does not say. */
const UNSAID = { ok: false, code: 'internal' } as const;

/**
 * Loads the page anew, once in a visit, where the browser did not say: after a release the code that asks it is
 * no longer there for an open page. The ending that was pressed goes on in the new page. False where it cannot.
 */
function endInNewPage(others: boolean): boolean {
  storage.set('logoutAll.again', { others, at: new Date().toISOString() });
  if (links.reloadOnce('chunk_error')) return true;
  storage.remove('logoutAll.again');
  return false;
}

/**
 * E-AUTH-10; only its 204 ends this device's session (CTL-11). A refusal, a network failure or no answer
 * within LOGOUT_TIMEOUT_MS ends nothing.
 */
export async function logoutEverywhere(): Promise<LogoutEverywhereResult> {
  const own = await ownStoreNow();
  if (own === null) return UNSAID;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, LOGOUT_TIMEOUT_MS);
  // Before the server is asked: another request of this browser may be told first that the session is
  // closed, and that would take the private chats away, as it does on a device somebody has lost.
  const person = namedPerson() ?? sessionOwner();
  if (person !== null) {
    noteEndAsked(person); // the other tabs read it, and this one after a reload
    noteEndedHere(person);
  }
  const outcome = await attempt(() => logoutAll(own, { signal: controller.signal }));
  clearTimeout(timer);
  if (!outcome.ok) {
    const code = failureCode(outcome.failure);
    // They go on here. Where no answer came the server may have done it all the same: that stays noted.
    if (outcome.failure.kind === 'api') noteEndedHere(null);
    if (person !== null && !isSignedOutCode(code)) {
      if (outcome.failure.kind === 'api') noteEndRefused(person);
      else noteOpen(person);
    }
    return { ok: false, code };
  }
  setSessionPresence('absent');
  clearRememberedNext();
  const ended = session.endLocal('logout_all');
  leaveForStart();
  await ended;
  return { ok: true };
}

type OthersResult =
  { ok: true; keptUntil: string | null } | { ok: false; code: ErrorCode | 'closed' };

/** What comes before it, as the touch of a passkey: null once it is done, else why nothing was. */
type Before = () => Promise<ErrorCode | 'closed' | null>;

/**
 * E-AUTH-10 for every device but this one, which goes on as it is (D-1251). One that has just come back into its
 * private chats stays until `keptUntil` (D-1262).
 */
async function logoutOthers(before?: Before): Promise<OthersResult> {
  const refused = before === undefined ? null : await before();
  if (refused !== null) return { ok: false, code: refused };
  const own = await ownStoreNow();
  if (own === null) return UNSAID;
  const outcome = await attempt(() => logoutAll({ keepThis: true, ...own }));
  if (!outcome.ok) return { ok: false, code: failureCode(outcome.failure) };
  // Nothing comes with a 204.
  const left = outcome.value as LogoutAllResult | undefined;
  return { ok: true, keptUntil: left?.keptUntil ?? null };
}

/**
 * SCR-settings-account onLogoutAll. `onSignInFirst`: the server wants the passkey first, where one is
 * the only way back in; it is handed what to do after it (D-1251).
 */
export function useLogoutEverywhere(onSignInFirst?: (again: () => void) => void): {
  status: 'idle' | 'sending';
  errorCode: ErrorCode | null;
  /** The other devices were logged out just now. */
  othersOut: boolean;
  /** One of them is still logged in, and until then only a passkey logs it out from here. */
  keptUntil: string | null;
  run: () => void;
  runOthers: (before?: Before) => void;
} {
  const online = useIsOnline();
  const [status, setStatus] = useState<'idle' | 'sending'>('idle');
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const [othersOut, setOthersOut] = useState(false);
  const [keptUntil, setKeptUntil] = useState<string | null>(null);
  const signInFirst = useRef(onSignInFirst);
  const again = useRef<() => void>(() => undefined);
  const sending = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const send = useCallback(
    (ending: () => Promise<LogoutEverywhereResult | OthersResult>, others: boolean) => {
      if (sending.current || !online) return;
      sending.current = true;
      setStatus('sending');
      setErrorCode(null);
      setOthersOut(false);
      void (async () => {
        const result = await ending();
        // It is still being sent, until the new page is here.
        if (result === UNSAID && endInNewPage(others)) return;
        sending.current = false;
        if (!mounted.current) return;
        setStatus('idle');
        if (result.ok) {
          if (!('keptUntil' in result)) return;
          setOthersOut(result.keptUntil === null);
          setKeptUntil(result.keptUntil);
          return;
        }
        if (result.code === 'closed') return;
        // A 401 has already taken the app's 401 path.
        if (isSignedOutCode(result.code)) return;
        if (result.code === 'recent_sign_in_required' && signInFirst.current !== undefined) {
          signInFirst.current(again.current);
          return;
        }
        setErrorCode(result.code);
      })();
    },
    [online],
  );
  const run = useCallback(() => {
    send(logoutEverywhere, false);
  }, [send]);
  const runOthers = useCallback(
    (before?: Before) => {
      send(() => logoutOthers(before), true);
    },
    [send],
  );
  // What was pressed before the page loaded anew.
  useEffect(() => {
    const again = storage.get('logoutAll.again');
    if (again === null) return;
    storage.remove('logoutAll.again');
    if (again.others) runOthers();
    else run();
  }, [run, runOthers]);
  useEffect(() => {
    signInFirst.current = onSignInFirst;
    again.current = run;
  });

  return { status, errorCode, othersOut, keptUntil, run, runOthers };
}

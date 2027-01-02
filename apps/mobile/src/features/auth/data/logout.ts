import { isSignedOutCode } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { logoutAll } from '@citizenrun/shared/api';
import { useCallback, useEffect, useRef, useState } from 'react';

import { clearRememberedNext, leaveForStart } from '@/lib/navigation';
import { noteEndAsked, noteEndRefused, noteOpen } from '@/lib/private-chats-note';
import { namedPerson, noteEndedHere, sessionOwner } from '@/lib/session-generation';
import { setSessionPresence } from '@/lib/session-state';
import { attempt, failureCode, useIsOnline } from '@/lib/view-models/query';
import { session } from '@/platform/session';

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
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(() => {
    if (sending.current) return;
    sending.current = true;
    setStatus('sending');
    void (async () => {
      await logout();
      sending.current = false;
      if (mounted.current) setStatus('idle');
    })();
  }, []);

  return { status, run };
}

export type LogoutEverywhereResult = { ok: true } | { ok: false; code: ErrorCode };

/**
 * E-AUTH-10; only its 204 ends this device's session (CTL-11). A refusal, a network failure or no answer
 * within LOGOUT_TIMEOUT_MS ends nothing.
 */
export async function logoutEverywhere(): Promise<LogoutEverywhereResult> {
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
  const outcome = await attempt(() => logoutAll({}, { signal: controller.signal }));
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

/** E-AUTH-10 for every device but this one, which goes on as it is (D-1251). */
async function logoutOthers(): Promise<LogoutEverywhereResult> {
  const outcome = await attempt(() => logoutAll({ keepThis: true }));
  return outcome.ok ? { ok: true } : { ok: false, code: failureCode(outcome.failure) };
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
  run: () => void;
  runOthers: () => void;
} {
  const online = useIsOnline();
  const [status, setStatus] = useState<'idle' | 'sending'>('idle');
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const [othersOut, setOthersOut] = useState(false);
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
    (ending: () => Promise<LogoutEverywhereResult>, isOthers: boolean) => {
      if (sending.current || !online) return;
      sending.current = true;
      setStatus('sending');
      setErrorCode(null);
      setOthersOut(false);
      void (async () => {
        const result = await ending();
        sending.current = false;
        if (!mounted.current) return;
        setStatus('idle');
        if (result.ok) {
          setOthersOut(isOthers);
          return;
        }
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
  const runOthers = useCallback(() => {
    send(logoutOthers, true);
  }, [send]);
  useEffect(() => {
    signInFirst.current = onSignInFirst;
    again.current = run;
  });

  return { status, errorCode, othersOut, run, runOthers };
}

import { isSignedOutCode } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { logoutAll } from '@citizenrun/shared/api';
import { useCallback, useEffect, useRef, useState } from 'react';

import { clearRememberedNext, leaveForStart } from '@/lib/navigation';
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
  const outcome = await attempt(() => logoutAll({}, { signal: controller.signal }));
  clearTimeout(timer);
  if (!outcome.ok) {
    return { ok: false, code: failureCode(outcome.failure) };
  }
  setSessionPresence('absent');
  clearRememberedNext();
  const ended = session.endLocal('logout_all');
  leaveForStart();
  await ended;
  return { ok: true };
}

/** SCR-settings-account onLogoutAll. */
export function useLogoutEverywhere(): {
  status: 'idle' | 'sending';
  errorCode: ErrorCode | null;
  run: () => void;
} {
  const online = useIsOnline();
  const [status, setStatus] = useState<'idle' | 'sending'>('idle');
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const sending = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(() => {
    if (sending.current || !online) return;
    sending.current = true;
    setStatus('sending');
    setErrorCode(null);
    void (async () => {
      const result = await logoutEverywhere();
      sending.current = false;
      if (!result.ok && !isSignedOutCode(result.code) && mounted.current) {
        // A 401 has already taken the app's 401 path.
        setErrorCode(result.code);
      }
      if (mounted.current) setStatus('idle');
    })();
  }, [online]);

  return { status, errorCode, run };
}

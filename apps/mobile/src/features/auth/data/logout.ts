import type { ErrorCode } from '@citizenrun/shared';
import { logoutAll, logout as postLogout } from '@citizenrun/shared/api';
import { useCallback, useEffect, useRef, useState } from 'react';

import { clearRememberedNext, replaceWith } from '@/lib/navigation';
import { setSessionPresence } from '@/lib/session-state';
import { attempt, failureCode, useIsOnline } from '@/lib/view-models/query';
import { push } from '@/platform/push';
import { session } from '@/platform/session';

export const LOGOUT_TIMEOUT_MS = 5_000; // PC6C-15
export const PUSH_TOKEN_READ_MS = 1_000; // the share of LOGOUT_TIMEOUT_MS the token read may take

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

/** E-AUTH-09 with this device's push token, then the local session end whatever the answer (PM-session-tokens; CTL-11; CTL-18). */
export async function logout(): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, LOGOUT_TIMEOUT_MS);
  const pushToken = await readPushToken();
  await attempt(() =>
    postLogout(typeof pushToken === 'string' ? { pushToken } : {}, {
      signal: controller.signal,
    }),
  );
  clearTimeout(timer);
  setSessionPresence('absent');
  clearRememberedNext();
  await session.endLocal('logout');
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
      replaceWith('/');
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
  await session.endLocal('logout_all');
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
      if (result.ok) {
        replaceWith('/');
      } else if (result.code !== 'unauthenticated' && mounted.current) {
        // A 401 has already taken the app's 401 path.
        setErrorCode(result.code);
      }
      if (mounted.current) setStatus('idle');
    })();
  }, [online]);

  return { status, errorCode, run };
}

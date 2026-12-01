import { logout as postLogout } from '@citizenrun/shared/api';
import { useCallback, useEffect, useRef, useState } from 'react';

import { clearRememberedNext, replaceWith } from '@/lib/navigation';
import { setSessionPresence } from '@/lib/session-state';
import { attempt } from '@/lib/view-models/query';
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

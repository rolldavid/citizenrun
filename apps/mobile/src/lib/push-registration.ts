import { registerPushToken } from '@citizenrun/shared/api';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { push } from '@/platform/push';
import type { PushErrorCode } from '@/platform/push';

import { holdSession } from './session-generation';

export type PushRegistrationResult =
  | { kind: 'sent' }
  | { kind: 'not_sent'; reason: 'denied' | 'unsupported' | PushErrorCode }
  | { kind: 'send_failed' };

let inFlight: Promise<PushRegistrationResult> | null = null;

// The outcome of the last call that settled: its kind and reason only, never a token.
let lastResult: PushRegistrationResult | null = null;
const lastListeners = new Set<() => void>();

function setLastResult(result: PushRegistrationResult | null): void {
  lastResult = result;
  for (const listener of [...lastListeners]) {
    listener();
  }
}

function subscribeLastResult(listener: () => void): () => void {
  lastListeners.add(listener);
  return () => {
    lastListeners.delete(listener);
  };
}

// D-173, D-195. The token lives only in this call's local variable and goes only into E-ME-15's body
// (D-401); a failure is never logged or shown, and the next foreground tries again.
async function attempt(): Promise<PushRegistrationResult> {
  const isSameSession = holdSession();
  const registration = await push.register();
  // Whoever has signed in since makes a call of their own.
  if (!isSameSession()) return { kind: 'send_failed' };
  switch (registration.kind) {
    case 'registered':
      try {
        await registerPushToken({ token: registration.token, timezone: registration.timezone });
        return { kind: 'sent' };
      } catch {
        return { kind: 'send_failed' };
      }
    case 'denied':
      return { kind: 'not_sent', reason: 'denied' };
    case 'unsupported':
      return { kind: 'not_sent', reason: 'unsupported' };
    case 'failed':
      return { kind: 'not_sent', reason: registration.code };
  }
}

/** Asks the push module for this device's token and zone and, when there is one, sends both to E-ME-15. One call at a time. */
export function registerThisDevice(): Promise<PushRegistrationResult> {
  if (inFlight !== null) {
    return inFlight;
  }
  const call = attempt()
    .catch((): PushRegistrationResult => ({ kind: 'send_failed' }))
    .then((result) => {
      if (inFlight === call) setLastResult(result);
      return result;
    })
    .finally(() => {
      if (inFlight === call) inFlight = null;
    });
  inFlight = call;
  return call;
}

/** The outcome of this process's last registerThisDevice call, or null before the first one settles. */
export function lastPushRegistration(): PushRegistrationResult | null {
  return lastResult;
}

/** The same, re-rendering when it changes (useSyncExternalStore over a module store). */
export function useLastPushRegistration(): PushRegistrationResult | null {
  return useSyncExternalStore(subscribeLastResult, lastPushRegistration, lastPushRegistration);
}

/** Registers after the push module is initialised while signed in, and again on every return to the foreground. */
export function usePushRegistration(input: { signedIn: boolean; initialized: boolean }): void {
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });

  // A call that is still out when the account signs out was the last account's: the next one makes its own.
  useEffect(() => {
    if (!input.signedIn) inFlight = null;
  }, [input.signedIn]);

  useEffect(() => {
    if (input.signedIn && input.initialized) void registerThisDevice();
  }, [input.signedIn, input.initialized]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && latest.current.signedIn && latest.current.initialized) {
        void registerThisDevice();
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);
}

/** Tests only: forgets the call in flight and the last outcome. */
export function resetPushRegistration(): void {
  inFlight = null;
  setLastResult(null);
}

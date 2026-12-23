import { RESTORE_KEY_RP_ID } from '@citizenrun/shared';

import { getSessionPresence, subscribeSessionPresence } from '@/lib/session-state';
import { restoreKey } from '@/platform/restore-key';

// D-1078: the Android key that signs a person back in on a new phone. Nothing here is shown. An
// iPhone and the web have no such key: every function ends at its first line and loads nothing.

/**
 * Signs in with the restore key of this phone's backup, before the first screen. Answers whether a
 * session began; never rejects.
 */
export async function restoreSession(): Promise<boolean> {
  if (!restoreKey.supported || RESTORE_KEY_RP_ID === null) return false;
  if (restoreKey.isClearPending()) {
    // The person signed out here. The probe only finishes the clear, and nobody waits for it.
    void restoreKey.probe(RESTORE_KEY_RP_ID);
    return false;
  }
  const { restoreWithKey } = await import('./restore-key-flow');
  return restoreWithKey(RESTORE_KEY_RP_ID);
}

/** The last attempt to make a key in this process, over or not. */
let lastAttempt: AbortController | null = null;

/** Read again after an await: a narrowed `lastAttempt` would keep its first answer. */
function hasTried(): boolean {
  return lastAttempt !== null;
}

/**
 * Makes this device's key for the session that has just begun, in place of the key of any session
 * before it. One attempt: a failure waits for the next cold start. Never rejects.
 */
export async function renewRestoreKey(): Promise<void> {
  if (!restoreKey.supported || RESTORE_KEY_RP_ID === null) return;
  lastAttempt?.abort();
  const attempt = new AbortController();
  lastAttempt = attempt;
  // The attempt just stopped may have set a mark after the new session was adopted.
  restoreKey.setRegistered(false);
  restoreKey.setGivenUp(false);
  const stopListening = subscribeSessionPresence(() => {
    attempt.abort();
  });
  const { makeKey } = await import('./restore-key-flow');
  await makeKey(RESTORE_KEY_RP_ID, attempt.signal);
  stopListening();
}

/**
 * At start-up: makes the key of a session that has none, unless this process has tried or the session
 * never gets one (D-1081). A pending clear goes first, given up or not: the key of the account before this
 * one must not stay on the phone. Never rejects.
 */
export async function ensureRestoreKey(): Promise<void> {
  if (!restoreKey.supported || RESTORE_KEY_RP_ID === null || hasTried()) return;
  if (getSessionPresence() !== 'present' || restoreKey.isRegistered()) return;
  if (restoreKey.isClearPending()) {
    // The probe only finishes the clear. A sign-in or a logout may come while it runs.
    await restoreKey.probe(RESTORE_KEY_RP_ID);
    if (restoreKey.isClearPending() || hasTried()) return;
    if (getSessionPresence() !== 'present') return;
  } else if (restoreKey.isGivenUp()) {
    return;
  }
  await renewRestoreKey();
}

/** Allows the next start-up attempt. Called by tests. */
export function resetRestoreKeyAttempt(): void {
  lastAttempt?.abort();
  lastAttempt = null;
}

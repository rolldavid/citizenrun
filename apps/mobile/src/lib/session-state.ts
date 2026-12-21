import { useSyncExternalStore } from 'react';

import type { SessionPresence } from '@/platform/session';

const DEFAULT_PRESENCE: SessionPresence = 'unknown';

let presence: SessionPresence = DEFAULT_PRESENCE;
let ending = false;
const listeners = new Set<() => void>();

/**
 * True while this device is ending its own session (an account deletion in flight). The server then
 * closes the live socket with 4401 for that very end, and the flow that ends the session navigates.
 */
export function isSessionEnding(): boolean {
  return ending;
}

export function setSessionEnding(next: boolean): void {
  ending = next;
}

/** Whether a session exists, as the whole app sees it; 'unknown' until set. */
export function getSessionPresence(): SessionPresence {
  return presence;
}

export function setSessionPresence(next: SessionPresence): void {
  if (next === presence) {
    return;
  }
  presence = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

export function subscribeSessionPresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSessionPresence(): SessionPresence {
  return useSyncExternalStore(subscribeSessionPresence, getSessionPresence, getSessionPresence);
}

/** Restores 'unknown'. Called by tests. */
export function resetSessionPresence(): void {
  ending = false;
  setSessionPresence(DEFAULT_PRESENCE);
}

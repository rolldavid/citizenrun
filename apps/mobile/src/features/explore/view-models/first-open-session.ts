// MAP-first-open-sequence: which signed-in users have had the map's first open asked for in this app
// session. Held in memory only and never stored: an app session is the life of the runtime, so a
// relaunch or a page load starts again.
import { useSyncExternalStore } from 'react';

const played = new Set<string>();
const listeners = new Set<() => void>();

/** True once the first-open sequence has been asked for this user in this app session. */
export function hasPlayedFirstOpen(userId: string): boolean {
  return played.has(userId);
}

/** Records it; notifies subscribers only when it was not recorded before. */
export function markFirstOpenPlayed(userId: string): void {
  if (played.has(userId)) return;
  played.add(userId);
  for (const listener of [...listeners]) listener();
}

export function subscribeFirstOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React binding through useSyncExternalStore; false when userId is null. */
export function useFirstOpenOwed(userId: string | null): boolean {
  const read = (): boolean => userId !== null && !hasPlayedFirstOpen(userId);
  return useSyncExternalStore(subscribeFirstOpen, read, read);
}

/** Unit tests only: forget every user. */
export function clearFirstOpenSession(): void {
  played.clear();
}

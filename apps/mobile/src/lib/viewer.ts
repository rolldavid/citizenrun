// The viewer's presence: whether there is a session, as the root view-model last set it.
import { useSyncExternalStore } from 'react';

export type ViewerPresence = 'unknown' | 'signedIn' | 'signedOut';

let presence: ViewerPresence = 'unknown';
const listeners = new Set<() => void>();

/** Called only by the root view-model, from the inputs it gives resolveGuard. */
export function setViewerPresence(next: ViewerPresence): void {
  if (next === presence) {
    return;
  }
  presence = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** The last presence set; 'unknown' before the first call. */
export function getViewerPresence(): ViewerPresence {
  return presence;
}

/** Calls the listener at each change of the presence, until the returned function is called. */
export function onViewerPresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The presence, re-rendering the caller when it changes (useSyncExternalStore). */
export function useViewerPresence(): ViewerPresence {
  return useSyncExternalStore(onViewerPresence, getViewerPresence, getViewerPresence);
}

/** Test seam: back to 'unknown' with no listener. Production code never calls it. */
export function resetViewerPresenceForTests(): void {
  presence = 'unknown';
  listeners.clear();
}

/** Test seam: listens for a change, as the hook does. Production code never calls it. */
export function subscribeViewerPresenceForTests(listener: () => void): () => void {
  return onViewerPresence(listener);
}

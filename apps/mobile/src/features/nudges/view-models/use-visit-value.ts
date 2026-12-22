import { useSyncExternalStore } from 'react';

import { subscribeVisit } from '../data/visit-state';

/**
 * A value the registry derives from the visit and the stored keys, read as the store hook's snapshot:
 * React reads it again on every render and after every notifyVisit(), and renders the caller again
 * when it changes. The React Compiler keeps a plain call made during render for as long as its
 * arguments stay the same, so a registry read outside this hook would keep its first answer.
 * `read` answers a primitive or null, so equal answers compare equal.
 */
export function useVisitValue<T extends boolean | string | null>(read: () => T): T {
  return useSyncExternalStore(subscribeVisit, read, read);
}

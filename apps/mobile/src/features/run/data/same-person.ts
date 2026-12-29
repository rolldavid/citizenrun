import { getGetMeQueryKey } from '@citizenrun/shared/api';
import type { Query, QueryClient } from '@tanstack/react-query';

import { getSessionPresence } from '@/lib/session-state';

/** The record of who is here: another one later is another person. */
export function personOf(client: QueryClient): Query | undefined {
  return client.getQueryCache().find({ queryKey: getGetMeQueryKey() });
}

/** Holds on to the person as they are now; the answer says whether they still are here. */
export function holdPerson(client: QueryClient): () => boolean {
  const person = personOf(client);
  return () =>
    getSessionPresence() !== 'absent' && (person === undefined || personOf(client) === person);
}

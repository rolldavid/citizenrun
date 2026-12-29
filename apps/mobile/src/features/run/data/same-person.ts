import { getGetMeQueryKey } from '@citizenrun/shared/api';
import type { Query, QueryClient } from '@tanstack/react-query';

/** The record of who is here: another one later is another person. */
export function personOf(client: QueryClient): Query | undefined {
  return client.getQueryCache().find({ queryKey: getGetMeQueryKey() });
}

import { replaceEqualDeep, useQueryClient } from '@tanstack/react-query';
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

// One infinite fetch can replace several pages, including pages received before
// the hold. Guard its whole result at cache commit. A later read gets its own
// promise, so the server can remove the hold after review.
type Redaction = (data: unknown) => unknown;
const pending = new WeakMap<Promise<unknown>, Redaction[]>();

export function useRecordSharing(queryKey: QueryKey) {
  const client = useQueryClient();
  return (previous: unknown, incoming: unknown) => {
    const query = client.getQueryCache().find({ queryKey });
    if (query?.promise && query.state.fetchStatus !== 'idle') {
      for (const redact of pending.get(query.promise) ?? []) incoming = redact(incoming);
    }
    return replaceEqualDeep(previous, incoming);
  };
}

/** Apply only to the matching item, including when the first page is still pending. */
export function holdQuery<T>(client: QueryClient, query: Query, redact: (data: T) => T): void {
  const { data, dataUpdatedAt, fetchStatus } = query.state;
  if (data !== undefined) {
    const next = redact(data as T);
    if (next !== data) {
      if (fetchStatus === 'idle') {
        // Keep the query's status, including a 404 or a failed cursor.
        query.setState({ data: next, isInvalidated: true });
      } else {
        // Update the snapshot restored if the reader leaves mid-fetch.
        client.setQueryData(query.queryKey, next, { updatedAt: dataUpdatedAt });
        query.invalidate();
      }
    }
  }
  if (fetchStatus !== 'idle' && query.promise) {
    const holds = pending.get(query.promise) ?? [];
    holds.push((value) => redact(value as T));
    pending.set(query.promise, holds);
  }
}

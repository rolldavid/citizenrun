import type { InfiniteData, QueryClient, QueryFunctionContext } from '@tanstack/react-query';

import { onDemand } from '../on-demand';

import type * as PageReads from './page-reads';
import { holdPageReads, oweWhole, pageReads } from './page-reads-holder';

export const { load: loadPageReads } = onDemand(async () => {
  const parts = await import('./page-reads');
  holdPageReads(parts);
  return parts;
});

type PageFn<Page> = (
  context: QueryFunctionContext<readonly unknown[], string | undefined>,
) => Promise<Page>;

/** The query function of a list of pages: `saving` once its code is there, and `plain`, each page read, until then. */
export function pagesFn<Page>(
  plain: (cursor: string | undefined, signal: AbortSignal) => Promise<Page>,
  saving: (parts: typeof PageReads) => PageFn<Page>,
): PageFn<Page> {
  return async (context) => {
    const parts = pageReads();
    if (parts !== null) return saving(parts)(context);
    loadPageReads().catch(() => undefined);
    const { client, queryKey, pageParam, signal } = context;
    const query = client
      .getQueryCache()
      .find<InfiniteData<Page, string | undefined>>({ queryKey, exact: true });
    const isAgain =
      query?.state.data !== undefined && query.state.fetchMeta?.fetchMore === undefined;
    if (!isAgain) return plain(pageParam, signal);
    const owe = (): void => {
      oweWhole(query as unknown as Parameters<typeof oweWhole>[0]);
    };
    signal.addEventListener('abort', owe, { once: true });
    try {
      return await plain(pageParam, signal);
    } catch (error) {
      if (!signal.aborted) owe();
      throw error;
    }
  };
}

/** Keeps a 429's Retry-After for every read of messages. */
export function noteLimit(client: QueryClient, error: unknown): void {
  const parts = pageReads();
  if (parts !== null) parts.noteLimit(client, error);
  else
    loadPageReads().then(
      (arrived) => {
        arrived.noteLimit(client, error);
      },
      () => undefined,
    );
}

/** True while a limit holds: focus, a reconnect and a mount read no messages then. */
export function isLimited(client: QueryClient): boolean {
  return (pageReads()?.limitedFor(client) ?? 0) > 0;
}

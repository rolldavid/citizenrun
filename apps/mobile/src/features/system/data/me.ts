import { ApiError } from '@citizenrun/shared';
import type { ConsentState, Me } from '@citizenrun/shared';
import { getGetMeQueryKey, useGetMe } from '@citizenrun/shared/api';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { readSessionPersonWith } from '@/lib/session-generation';
import { getSessionPresence, useSessionPresence } from '@/lib/session-state';
import { querySource } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { useBoot } from './system-state';

// E-ME-01
export function meQueryKey(): QueryKey {
  return getGetMeQueryKey();
}

/** The waits between two rounds of asking for a Me that has not come; the last one repeats. */
const ASK_AGAIN_MS = [5_000, 10_000, 20_000, 40_000, 60_000] as const;

/** How long until Me is asked for again: only while no answer has come, and not of a blocked version. */
function askAgainIn(state: {
  data: unknown;
  error: unknown;
  errorUpdateCount: number;
}): number | false {
  const { data, error, errorUpdateCount: rounds } = state;
  if (data !== undefined || rounds === 0) return false;
  if (error instanceof ApiError && error.code === 'upgrade_required') return false;
  return ASK_AGAIN_MS[Math.min(rounds, ASK_AGAIN_MS.length) - 1] ?? false;
}

/**
 * The one Me query. It asks once the platform has started and while a session may exist; the client is
 * the platform module's, so the root view-model may call it outside the query provider. A failed answer
 * is asked for again until one comes, because on the web it alone says who is here.
 */
export function useMe(): {
  me: Me | null;
  source: QuerySource;
  /** The server was asked who is here and could not say. */
  checkFailed: boolean;
  /** The same of anybody: no Me has come, though it was asked for. */
  unanswered: boolean;
} {
  const boot = useBoot();
  const presence = useSessionPresence();
  const query = useGetMe(
    {
      query: {
        enabled: boot === 'ready' && presence !== 'absent',
        refetchInterval: ({ state }) => askAgainIn(state),
      },
    },
    queryClient.get(),
  );
  const unanswered = query.data === undefined && query.errorUpdateCount > 0;
  return {
    // A session end empties the cache only after it sets 'absent' (on phones after an await), so the
    // last Me is never read once the session is gone.
    me: presence === 'absent' ? null : (query.data ?? null),
    source: querySource(query),
    checkFailed: presence === 'unknown' && unanswered,
    unanswered,
  };
}

/** An answer asked for before a change does not know of it: it is dropped, and Me is asked for again. */
function dropOlderAnswer(client: QueryClient): void {
  void client.refetchQueries({ queryKey: meQueryKey(), fetchStatus: 'fetching' });
}

/**
 * Puts a changed Me into the cache. Only of the person who is here: a Me of somebody else, or one that
 * comes when nobody is here any more, is a late answer and changes nothing.
 */
export function writeMeToCache(client: QueryClient, me: Me): void {
  const cached = readMeFromCache(client);
  if (getSessionPresence() === 'absent' || (cached !== null && cached.id !== me.id)) return;
  client.setQueryData<Me>(meQueryKey(), me);
  dropOlderAnswer(client);
}

/** Puts the Me of a session that has just begun into the cache, whoever was here before. */
export function adoptMe(client: QueryClient, me: Me): void {
  client.setQueryData<Me>(meQueryKey(), me);
}

/** The account an answer holds, or null when it is not one. The schemas are loaded only for this. */
export async function meFromAnswer(answer: unknown): Promise<Me | null> {
  const parts = await import('./me-answer').catch(() => null);
  return parts?.meOf(answer) ?? null;
}

/** Replaces the cached Me's consents; leaves the cache alone when no Me is cached. */
export function writeConsentsToCache(client: QueryClient, consents: ConsentState): void {
  client.setQueryData<Me>(meQueryKey(), (cached) =>
    cached === undefined ? undefined : { ...cached, consents },
  );
  dropOlderAnswer(client);
}

export function readMeFromCache(client: QueryClient): Me | null {
  return client.getQueryData<Me>(meQueryKey()) ?? null;
}

readSessionPersonWith(() => {
  const me = readMeFromCache(queryClient.get());
  return me === null ? null : { id: me.id, signedInAt: me.session.authenticatedAt };
});

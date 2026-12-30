import { apiFetch } from '@citizenrun/shared';
import type { LandingHighlights } from '@citizenrun/shared';

import { queryClient } from '@/platform/query-client';

/** The key `GET /v1/landing` is kept under, so an answer the landing has read is not asked for again. */
const LANDING_KEY = ['/v1/landing'] as const;
/** What is open changes by a switch, a few times a year. */
const FRESH_MS = 5 * 60_000;

/**
 * The longest a press waits to learn whether discussions can be joined. After that nothing is said of
 * them.
 */
export const JOINS_WAIT_MS = 400;

/** The answer that is here already, or null: a page then says at once what it knows. */
export function joinsOpenKnown(): boolean | null {
  return queryClient.get().getQueryData<LandingHighlights>(LANDING_KEY)?.open.rooms ?? null;
}

/**
 * Whether anybody can join a discussion today, for a visitor, whom no chat's own answer tells. Null
 * where the answer does not come in time.
 */
export async function joinsOpenNow(): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
    }, JOINS_WAIT_MS);
  });
  const read = queryClient
    .get()
    .query({
      queryKey: LANDING_KEY,
      queryFn: ({ signal }) =>
        apiFetch<LandingHighlights>('/v1/landing', { method: 'GET', signal }),
      staleTime: FRESH_MS,
      retry: false,
    })
    .then(
      ({ open }) => open.rooms,
      () => null,
    );
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}

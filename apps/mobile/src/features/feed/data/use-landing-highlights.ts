import type { LandingHighlights } from '@citizenrun/shared';
import { useGetLanding } from '@citizenrun/shared/api';

import { useAssumedPresence } from '@/lib/session-state';

const STALE_MS = 300_000;

/**
 * E-EXP-07: a few offices whose filing closes soon and a strip of public posts and candidates. Either
 * list can be empty, and a failed read answers null: the page then leaves the section out. It starts once
 * the session is known, or nobody can say: a session that has ended would be refused.
 */
export function useLandingHighlights(): {
  status: 'loading' | 'ready' | 'error';
  highlights: LandingHighlights | null;
} {
  const isKnown = useAssumedPresence() !== 'unknown';
  const query = useGetLanding<LandingHighlights, Error>({
    query: { enabled: isKnown, staleTime: STALE_MS, retry: false },
  });
  if (query.data !== undefined) {
    return { status: 'ready', highlights: query.data };
  }
  return { status: query.isError ? 'error' : 'loading', highlights: null };
}

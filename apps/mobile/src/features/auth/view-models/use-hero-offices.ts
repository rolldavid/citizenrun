import type { LandingHighlights, OfficeSummary } from '@citizenrun/shared';
import { useGetLanding } from '@citizenrun/shared/api';

const STALE_MS = 300_000; // as the landing page reads the same offices
const SHOWN = 3;

/**
 * Up to three real offices whose filing closes soon, for the foot of the sign-in half. Null until they
 * come, and where nothing shows them; empty where there are none. A failed read shows none.
 */
export function useHeroOffices(shown: boolean): readonly OfficeSummary[] | null {
  const { data } = useGetLanding<LandingHighlights, Error>({
    query: { staleTime: STALE_MS, retry: false, enabled: shown },
  });
  return shown && data !== undefined ? data.offices.slice(0, SHOWN) : null;
}

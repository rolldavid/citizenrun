import type { LandingHighlights, OfficeSummary } from '@citizenrun/shared';
import { useGetLanding } from '@citizenrun/shared/api';

const STALE_MS = 300_000; // as the landing page reads the same offices
const SHOWN = 3;

/**
 * Up to three real offices whose filing closes soon, for the hero of sign-in. Null until they
 * come, and where nothing shows them; empty where there are none and where they could not be read,
 * a device without a connection included.
 */
export function useHeroOffices(shown: boolean): readonly OfficeSummary[] | null {
  const { data, isError, isPaused } = useGetLanding<LandingHighlights, Error>({
    query: { staleTime: STALE_MS, retry: false, enabled: shown },
  });
  if (!shown) return null;
  if (data !== undefined) return data.offices.slice(0, SHOWN);
  return isError || isPaused ? [] : null;
}

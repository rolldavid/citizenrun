import { useListCorrections } from '@citizenrun/shared/api';
import type { CorrectionsPage } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/**
 * E-REC-06 with limit=1, read once each time the screen opens: no focus or reconnect refetch, and
 * nothing kept once the screen is left. Its 404 means funding_on and records_on are both off.
 */
export function useCorrectionsProbe(): UseQueryResult<CorrectionsPage> {
  return useListCorrections<CorrectionsPage, Error>(
    { limit: 1 },
    { query: { refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 0 } },
  );
}

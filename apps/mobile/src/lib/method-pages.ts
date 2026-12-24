import { useListCorrections } from '@citizenrun/shared/api';
import type { CorrectionsPage } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

import { queryClient } from '@/platform/query-client';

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

/**
 * Whether "How we count" and the corrections page are there to be linked: the same question, asked once
 * in a visit and only while `wanted`. False until the server has said so, so no link leads nowhere. The
 * client is the platform module's, so the root view-model may call it outside the query provider.
 */
export function useMethodPagesOpen(wanted: boolean): boolean {
  const { status } = useListCorrections<CorrectionsPage, Error>(
    { limit: 1 },
    {
      query: {
        enabled: wanted,
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      },
    },
    queryClient.get(),
  );
  return wanted && status === 'success';
}

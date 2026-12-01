import type { OfficeDetail } from '@citizenrun/shared';
import { useGetOffice } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/**
 * E-OFF-01 by slug, with no `issue` parameter, so its key is the one Run primes and the office page
 * uses in personal mode; the run plan reads the office's viewer flags from it.
 */
export function useOfficeForRun(slug: string): UseQueryResult<OfficeDetail> {
  // Typed as the shared OfficeDetail, the response's schema.
  return useGetOffice<OfficeDetail, Error>(slug);
}

import type { OfficeDetail } from '@citizenrun/shared';
import { useGetOffice } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

export function useOfficeForMap(officeSlug: string | null): UseQueryResult<OfficeDetail> {
  // The data is typed as the shared OfficeDetail, the response's schema.
  return useGetOffice<OfficeDetail, Error>(officeSlug ?? '', undefined, {
    query: { enabled: officeSlug !== null },
  });
}

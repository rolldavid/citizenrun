import type { MeasureDetail } from '@citizenrun/shared';
import { useGetMeasure } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-REC-03: one measure by its page slug. Typed as the shared MeasureDetail, the response's schema. */
export function useMeasureQuery(slug: string, enabled: boolean): UseQueryResult<MeasureDetail> {
  return useGetMeasure<MeasureDetail, Error>(slug, { query: { enabled } });
}

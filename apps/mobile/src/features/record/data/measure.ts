import type { MeasureDetail } from '@citizenrun/shared';
import { getGetMeasureQueryKey, getMeasure, useGetMeasure } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

import { useRecordSharing } from './hold-query';
import { holdRecordVotes } from './vote-holds';

/** E-REC-03: one measure by its page slug. Typed as the shared MeasureDetail, the response's schema. */
export function useMeasureQuery(slug: string, enabled: boolean): UseQueryResult<MeasureDetail> {
  return useGetMeasure<MeasureDetail, Error>(slug, {
    query: {
      enabled,
      structuralSharing: useRecordSharing(getGetMeasureQueryKey(slug)),
      queryFn: async ({ client, signal }) => {
        const measure = await getMeasure(slug, { signal });
        const held = measure.labels.find((label) => label.underReview);
        if (!signal.aborted && held) holdRecordVotes(client, null, [held.reportTarget], 'read');
        return measure;
      },
    },
  });
}

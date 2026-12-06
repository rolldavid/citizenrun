import type { CommitteeDetail } from '@citizenrun/shared';
import { useGetCommittee } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

import { FEC_COMMITTEE_ID } from '../view-models/constants';

/**
 * E-FND-03 by FEC id. An id that is not an FEC committee id is never sent. Typed as the shared
 * CommitteeDetail, the response's schema.
 */
export function useCommitteeQuery(fecId: string): UseQueryResult<CommitteeDetail> {
  return useGetCommittee<CommitteeDetail, Error>(fecId, {
    query: { enabled: FEC_COMMITTEE_ID.test(fecId) },
  });
}

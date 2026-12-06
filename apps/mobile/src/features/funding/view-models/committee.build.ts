import type { CommitteeDetail } from '@citizenrun/shared';

import { readApiFailure } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';

import { FEC_COMMITTEE_ID } from './constants';
import type { CommitteeReadyData, CommitteeViewModel } from './committee.types';

/** Whether an id can name a committee page at all; any other id is answered without a request. */
export function isCommitteeId(fecId: string): boolean {
  return FEC_COMMITTEE_ID.test(fecId);
}

/** E-FND-03's 400 (an id it refuses) and 404 (the switch off, no such committee, no page). */
export function committeeNotFound(error: unknown): boolean {
  const failure = readApiFailure(error);
  return failure.kind === 'api' && (failure.status === 404 || failure.status === 400);
}

/** SCR-committees-id from E-FND-03's state; the committee is passed through unchanged. */
export function buildCommittee(input: {
  fecId: string;
  committee: ViewState<CommitteeDetail>;
  error: unknown;
  bind: Omit<CommitteeReadyData, 'committee'>;
}): CommitteeViewModel {
  const { committee } = input;
  if (!isCommitteeId(input.fecId)) {
    return { status: 'notFound' };
  }
  // Also after a refetch: an open page whose committee is gone reads as not found.
  if (input.error !== null && committeeNotFound(input.error)) {
    return { status: 'notFound' };
  }
  if (committee.status !== 'ready') {
    return committee;
  }
  return {
    status: 'ready',
    data: { committee: committee.data, ...input.bind },
    refreshing: committee.refreshing,
    stale: committee.stale,
  };
}

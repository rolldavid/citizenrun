import { isIssueId } from '@citizenrun/shared';
import type { CommitteeDetail } from '@citizenrun/shared';

import type { ItemFocus } from '@/features/record';
import { searchParamOf } from '@/lib/navigation';
import type { Href } from '@/lib/view-models/common.types';

import { readApiFailure } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';

import { FEC_COMMITTEE_ID, TOPIC_LIST_HREF_PREFIX } from './constants';
import type { CommitteeReadyData, CommitteeViewModel } from './committee.types';

/** Whether an id can name a committee page at all; any other id is answered without a request. */
export function isCommitteeId(fecId: string): boolean {
  return FEC_COMMITTEE_ID.test(fecId);
}

/** Where a topic's name on the committee page leads: that topic's list on SCR-how-we-count. */
export function topicListHref(issueId: string): Href {
  return TOPIC_LIST_HREF_PREFIX + issueId;
}

type Param = string | readonly string[] | undefined;

/**
 * Where SCR-committees-id lands: the first present of `fact` (an entity link key), `platform=1`
 * and `topic` (an issue id); anything else is no focus. An array takes its first item.
 */
export function committeeFocusFrom(params: {
  fact?: Param;
  platform?: Param;
  topic?: Param;
}): ItemFocus {
  const fact = searchParamOf(params.fact);
  if (fact !== null) return { param: 'fact', value: fact };
  if (searchParamOf(params.platform) === '1') return { param: 'platform', value: '1' };
  const topic = searchParamOf(params.topic);
  return topic !== null && isIssueId(topic) ? { param: 'topic', value: topic } : null;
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

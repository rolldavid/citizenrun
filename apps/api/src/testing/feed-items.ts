import { officeItemKey, paidItemKey, postItemKey, spotlightItemKey } from '@citizenrun/shared';
import type { FeedSnapshotItem } from '@citizenrun/shared';

// Stored feed items in 03c section 3.9's shape, for the event and hide suites. Each names the ids
// the affinity step reads: the issue, the office type and the card type.

export type StoredItemOptions = {
  issueId?: string | null;
  officeTypeId?: string | null;
  explore?: boolean;
};

function stored(options: StoredItemOptions) {
  return {
    reason: 'popular' as const,
    reason_ref: null,
    explore: options.explore ?? false,
    issue_id: options.issueId === undefined ? null : options.issueId,
    office_type_id: options.officeTypeId === undefined ? null : options.officeTypeId,
    score: 1,
    features: null,
  };
}

/** A `post` item of the post. */
export function postSnapshotItem(
  postId: string,
  options: StoredItemOptions = {},
): FeedSnapshotItem {
  return { ...stored(options), key: postItemKey(postId), type: 'post', ref: { post_id: postId } };
}

/** A `run_against` item of the office, with no featured person. */
export function runAgainstSnapshotItem(
  officeId: string,
  options: StoredItemOptions = {},
): FeedSnapshotItem {
  return {
    ...stored(options),
    key: officeItemKey(officeId),
    type: 'run_against',
    ref: { office_id: officeId, person_id: null },
  };
}

/** An `issue_spotlight` carousel of the offices, in the viewer's districts. */
export function spotlightSnapshotItem(
  issueId: string,
  officeIds: readonly string[],
  options: StoredItemOptions = {},
): FeedSnapshotItem {
  return {
    ...stored({ issueId, ...options }),
    key: spotlightItemKey(issueId),
    type: 'issue_spotlight',
    ref: { issue_id: issueId, scope: 'districts', office_ids: [...officeIds] },
  };
}

/** A `paid_offices` carousel of the offices, in the viewer's state. */
export function paidSnapshotItem(
  officeIds: readonly string[],
  options: StoredItemOptions = {},
): FeedSnapshotItem {
  return {
    ...stored(options),
    key: paidItemKey('state'),
    type: 'paid_offices',
    ref: { scope: 'state', office_ids: [...officeIds] },
  };
}

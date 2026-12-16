import { assertNever } from '../errors.ts';
import type { FeedSnapshotItem } from '../schemas/feed.ts';
import type { PacedItem } from './pace.ts';
import { feedReason, feedReasonRef } from './reasons.ts';

// L-feed-snapshot-item: one placed item in the stored shape of FeedSnapshotItem (D-424).

/** The value of a field the item's card type needs; throws RangeError naming the field when it is null. */
function required<T>(value: T | null, field: string, item: PacedItem): T {
  if (value === null) {
    throw new RangeError(`A ${item.cardType} item needs ${field}.`);
  }
  return value;
}

/** One placed item as the stored element of feed_snapshots.items; throws RangeError when an id its type needs is null. */
export function toSnapshotItem(
  item: PacedItem,
  features: Record<string, number> | null,
): FeedSnapshotItem {
  const reason = feedReason(item);
  const common = {
    reason,
    reason_ref: feedReasonRef(item, reason),
    explore: item.explore,
    issue_id: item.itemIssue,
    office_type_id: item.officeTypeId,
  };
  const scored = { score: item.score, features };
  switch (item.cardType) {
    case 'post':
    case 'office_share':
      return {
        key: item.key,
        type: item.cardType,
        ...common,
        ref: { post_id: required(item.postId, 'postId', item) },
        ...scored,
      };
    case 'repost':
      return {
        key: item.key,
        type: 'repost',
        ...common,
        ref: { post_id: required(item.postId, 'postId', item), repost_ids: [...item.repostIds] },
        ...scored,
      };
    case 'run_against':
      return {
        key: item.key,
        type: 'run_against',
        ...common,
        ref: { office_id: required(item.officeId, 'officeId', item), person_id: item.personId },
        ...scored,
      };
    case 'sleeper_win':
      return {
        key: item.key,
        type: 'sleeper_win',
        ...common,
        ref: {
          office_id: required(item.officeId, 'officeId', item),
          result_id: required(item.resultId, 'resultId', item),
          sleeper: required(item.sleeper, 'sleeper', item),
        },
        ...scored,
      };
    case 'issue_spotlight':
      return {
        key: item.key,
        type: 'issue_spotlight',
        ...common,
        ref: {
          issue_id: required(item.itemIssue, 'itemIssue', item),
          scope: required(item.scope, 'scope', item),
          office_ids: [...item.officeIds],
        },
        ...scored,
      };
    case 'deadline':
      return {
        key: item.key,
        type: 'deadline',
        ...common,
        ref: {
          office_id: required(item.officeId, 'officeId', item),
          election_id: required(item.electionId, 'electionId', item),
          trigger: required(item.trigger, 'trigger', item),
          pinned: item.pinned,
        },
        ...scored,
      };
    case 'new_filing':
      return {
        key: item.key,
        type: 'new_filing',
        ...common,
        ref: {
          office_id: required(item.officeId, 'officeId', item),
          candidacy_id: required(item.candidacyId, 'candidacyId', item),
        },
        ...scored,
      };
    case 'paid_offices':
      return {
        key: item.key,
        type: 'paid_offices',
        ...common,
        ref: { scope: required(item.scope, 'scope', item), office_ids: [...item.officeIds] },
        ...scored,
      };
    case 'results':
      return {
        key: item.key,
        type: 'results',
        ...common,
        ref: {
          office_id: required(item.officeId, 'officeId', item),
          result_id: required(item.resultId, 'resultId', item),
        },
        ...scored,
      };
    case 'nationwide_story':
      return {
        key: item.key,
        type: 'nationwide_story',
        ...common,
        ref: {
          office_type_id: required(item.officeTypeId, 'officeTypeId', item),
          election_year: required(item.electionYear, 'electionYear', item),
          states: [...item.states],
          office_ids: [...item.storyOfficeIds],
        },
        ...scored,
      };
    case 'suggested_follows':
      if (item.targets.length === 0) {
        throw new RangeError('A suggested_follows item needs targets.');
      }
      return {
        key: item.key,
        type: 'suggested_follows',
        ...common,
        // The stored target holds no reason (FeedSnapshotItem).
        ref: { targets: item.targets.map(({ type, id }) => ({ type, id })) },
        ...scored,
      };
    case 'set_location':
    case 'confirm_districts':
      return { key: item.key, type: item.cardType, ...common, ref: {}, ...scored };
    default:
      return assertNever(item.cardType);
  }
}

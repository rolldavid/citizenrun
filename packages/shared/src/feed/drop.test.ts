import { describe, expect, it } from 'vitest';
import { fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import type { FeedCandidate } from './candidate.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { dropCandidates } from './drop.ts';
import type { DropContext } from './drop.ts';
import {
  CONFIRM_DISTRICTS_ITEM_KEY,
  deadlineItemKey,
  officeItemKey,
  postItemKey,
  SET_LOCATION_ITEM_KEY,
  spotlightItemKey,
} from './item-key.ts';

const R = FEED_CONSTANTS.relationship;

function ctx(overrides: Partial<Record<keyof DropContext, readonly string[]>> = {}): DropContext {
  return {
    hiddenKeys: new Set(overrides.hiddenKeys ?? []),
    recentlySeenKeys: new Set(overrides.recentlySeenKeys ?? []),
    servedKeys: new Set(overrides.servedKeys ?? []),
  };
}

const post = fxCandidate({
  key: postItemKey(fxId(1)),
  cardType: 'post',
  source: 'issue_posts',
  r: R.district,
  postId: fxId(1),
});
const runAgainst = fxCandidate({
  key: officeItemKey(fxId(2)),
  cardType: 'run_against',
  source: 'office_cards',
  r: R.district,
  officeIds: [fxId(2)],
  officeId: fxId(2),
});
const sleeper = fxCandidate({
  key: officeItemKey(fxId(3)),
  cardType: 'sleeper_win',
  source: 'office_cards',
  r: R.district,
  officeIds: [fxId(3)],
  officeId: fxId(3),
  resultId: fxId(30),
  sleeper: 'close',
});
const deadline = fxCandidate({
  key: deadlineItemKey(fxId(40)),
  cardType: 'deadline',
  source: 'deadline_cards',
  r: R.district,
  officeIds: [fxId(4)],
  officeId: fxId(4),
  electionId: fxId(40),
  trigger: 'closing',
});
const spotlight = fxCandidate({
  key: spotlightItemKey('rent-housing'),
  cardType: 'issue_spotlight',
  source: 'spotlights',
  r: R.district,
  itemIssue: 'rent-housing',
  officeIds: [fxId(11), fxId(12), fxId(13), fxId(14)],
  scope: 'districts',
});
const notice = fxCandidate({
  key: SET_LOCATION_ITEM_KEY,
  cardType: 'set_location',
  source: 'notice',
  r: R.nation,
});

function keys(list: readonly FeedCandidate[]): string[] {
  return list.map((c) => c.key);
}

describe('dropCandidates', () => {
  it('drops hidden keys', () => {
    const out = dropCandidates(
      [post, runAgainst, deadline],
      ctx({ hiddenKeys: [post.key, deadline.key] }),
    );
    expect(keys(out)).toEqual([runAgainst.key]);
  });

  it('drops office cards seen in the last seven days', () => {
    const out = dropCandidates(
      [runAgainst, sleeper, post],
      ctx({ recentlySeenKeys: [runAgainst.key, sleeper.key, post.key] }),
    );
    expect(keys(out)).toEqual([post.key]);
  });

  it('trims a carousel and keeps it with three', () => {
    const out = dropCandidates([spotlight], ctx({ recentlySeenKeys: [officeItemKey(fxId(11))] }));
    expect(out).toHaveLength(1);
    expect(out[0]?.officeIds).toEqual([fxId(12), fxId(13), fxId(14)]);
    expect(out[0]).not.toBe(spotlight);
    expect(spotlight.officeIds).toHaveLength(4);
  });

  it('trims hidden member offices too', () => {
    const out = dropCandidates([spotlight], ctx({ hiddenKeys: [officeItemKey(fxId(13))] }));
    expect(out[0]?.officeIds).toEqual([fxId(11), fxId(12), fxId(14)]);
  });

  it('drops a carousel left with two', () => {
    const out = dropCandidates(
      [spotlight, post],
      ctx({ recentlySeenKeys: [officeItemKey(fxId(11))], hiddenKeys: [officeItemKey(fxId(14))] }),
    );
    expect(keys(out)).toEqual([post.key]);
  });

  it('keeps an untrimmed carousel as it is', () => {
    const out = dropCandidates([spotlight], ctx({ recentlySeenKeys: [officeItemKey(fxId(99))] }));
    expect(out[0]).toBe(spotlight);
  });

  it('drops a notice seen in the last seven days', () => {
    const confirm = fxCandidate({
      key: CONFIRM_DISTRICTS_ITEM_KEY,
      cardType: 'confirm_districts',
      source: 'notice',
      r: R.nation,
    });
    expect(dropCandidates([notice], ctx({ recentlySeenKeys: [notice.key] }))).toEqual([]);
    expect(
      keys(dropCandidates([notice, confirm], ctx({ recentlySeenKeys: [notice.key] }))),
    ).toEqual([confirm.key]);
  });

  it('drops served keys only on continuation repeats', () => {
    expect(keys(dropCandidates([post, runAgainst], ctx({ servedKeys: [post.key] })))).toEqual([
      runAgainst.key,
    ]);
    expect(keys(dropCandidates([post, runAgainst], ctx()))).toEqual([post.key, runAgainst.key]);
  });

  it('keeps deadline cards that were recently seen', () => {
    expect(keys(dropCandidates([deadline], ctx({ recentlySeenKeys: [deadline.key] })))).toEqual([
      deadline.key,
    ]);
  });

  it('never reorders and never mutates', () => {
    const input = [notice, spotlight, deadline, sleeper, runAgainst, post];
    const before = structuredClone(input);
    const out = dropCandidates(
      input,
      ctx({ recentlySeenKeys: [officeItemKey(fxId(12)), sleeper.key] }),
    );
    expect(keys(out)).toEqual([notice.key, spotlight.key, deadline.key, runAgainst.key, post.key]);
    expect(input).toEqual(before);
  });
});

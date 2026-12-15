import { describe, expect, it } from 'vitest';
import { fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import type { FeedCandidate } from './candidate.ts';
import { collapseCandidates } from './collapse.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { officeItemKey, postItemKey } from './item-key.ts';

const R = FEED_CONSTANTS.relationship;
const ORIGINAL = fxId(1);
const KEY = postItemKey(ORIGINAL);

function repost(n: number, overrides: Partial<FeedCandidate> = {}): FeedCandidate {
  return fxCandidate({
    key: KEY,
    cardType: 'repost',
    source: 'follow_posts',
    r: R.followedAccount,
    postId: ORIGINAL,
    repostIds: [fxId(n)],
    fromFollow: true,
    authorFollowed: true,
    ...overrides,
  });
}

function original(overrides: Partial<FeedCandidate> = {}): FeedCandidate {
  return fxCandidate({
    key: KEY,
    cardType: 'post',
    source: 'follow_posts',
    r: R.followedAccount,
    postId: ORIGINAL,
    ...overrides,
  });
}

describe('collapseCandidates', () => {
  it('makes reposts of one post one item', () => {
    const out = collapseCandidates([repost(101), repost(103), repost(102)]);
    expect(out).toHaveLength(1);
    expect(out[0]?.cardType).toBe('repost');
    expect(out[0]?.postId).toBe(ORIGINAL);
    expect(out[0]?.repostIds).toEqual([fxId(103), fxId(102), fxId(101)]);
  });

  it('keeps the newest ten of twelve reposts', () => {
    const out = collapseCandidates(Array.from({ length: 12 }, (_, k) => repost(101 + k)));
    expect(out[0]?.repostIds).toEqual(Array.from({ length: 10 }, (_, k) => fxId(112 - k)));
  });

  it('makes it a post when the original is by a followed author', () => {
    const out = collapseCandidates([repost(101), original({ authorFollowed: true }), repost(102)]);
    expect(out).toHaveLength(1);
    expect(out[0]?.cardType).toBe('post');
    expect(out[0]?.postId).toBe(ORIGINAL);
    expect(out[0]?.repostIds).toEqual([]);
  });

  it('keeps it a repost when the original is by an unfollowed author', () => {
    const out = collapseCandidates([
      original({ source: 'issue_posts', r: R.state, authorFollowed: false }),
      repost(101),
      repost(102),
    ]);
    expect(out[0]?.cardType).toBe('repost');
    expect(out[0]?.postId).toBe(ORIGINAL);
    expect(out[0]?.repostIds).toEqual([fxId(102), fxId(101)]);
    expect(out[0]?.authorFollowed).toBe(true);
  });

  it('takes the highest r and breaks ties by the earlier source', () => {
    const tagged = original({
      source: 'tagged_posts',
      r: R.followedOffice,
      reasonRefs: { follow: { type: 'office', id: fxId(50) }, district: null, state: null },
    });
    const followed = original({
      source: 'follow_posts',
      r: R.followedAccount,
      reasonRefs: { follow: { type: 'user', id: fxId(51) }, district: null, state: null },
    });
    const byR = collapseCandidates([tagged, followed]);
    expect(byR[0]?.r).toBe(R.followedAccount);
    expect(byR[0]?.reasonRefs).toEqual(followed.reasonRefs);
    expect(byR[0]?.source).toBe('follow_posts');

    const issue = original({
      source: 'issue_posts',
      r: R.district,
      reasonRefs: { follow: null, district: fxId(60), state: null },
      itemIssue: 'climate',
    });
    const taggedDistrict = original({
      source: 'tagged_posts',
      r: R.district,
      reasonRefs: { follow: null, district: fxId(61), state: null },
      itemIssue: 'schools',
    });
    const bySource = collapseCandidates([issue, taggedDistrict]);
    expect(bySource[0]?.source).toBe('tagged_posts');
    expect(bySource[0]?.reasonRefs).toEqual(taggedDistrict.reasonRefs);
    expect(bySource[0]?.itemIssue).toBe('schools');
  });

  it('breaks a tie on r and source by input order', () => {
    const first = original({ source: 'issue_posts', r: R.state, itemIssue: 'climate' });
    const second = original({ source: 'issue_posts', r: R.state, itemIssue: 'schools' });
    expect(collapseCandidates([first, second])[0]?.itemIssue).toBe('climate');
  });

  it('merges flags and issues', () => {
    const out = collapseCandidates([
      original({
        source: 'issue_posts',
        r: R.state,
        issueIds: ['schools', 'climate'],
        ageHours: 9,
      }),
      original({
        source: 'tagged_posts',
        r: R.district,
        issueIds: ['climate', 'transit'],
        ageHours: null,
      }),
      original({ fromFollow: true, issueIds: ['water-land', 'schools'], ageHours: 4 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.fromFollow).toBe(true);
    expect(out[0]?.issueIds).toEqual(['schools', 'climate', 'transit', 'water-land']);
    expect(out[0]?.ageHours).toBe(4);
  });

  it('gives a group with no known age a null age', () => {
    const out = collapseCandidates([original({ ageHours: null }), original({ ageHours: null })]);
    expect(out[0]?.ageHours).toBeNull();
  });

  it('returns a single candidate unchanged', () => {
    const single = repost(101);
    const card = fxCandidate({
      key: officeItemKey(fxId(2)),
      cardType: 'run_against',
      source: 'office_cards',
      r: R.district,
    });
    const out = collapseCandidates([single, card]);
    expect(out[0]).toBe(single);
    expect(out[1]).toBe(card);
  });

  it('keeps the order in which keys first appear', () => {
    const a = fxCandidate({
      key: officeItemKey(fxId(2)),
      cardType: 'run_against',
      source: 'office_cards',
      r: R.district,
    });
    const out = collapseCandidates([repost(101), a, repost(102)]);
    expect(out.map((c) => c.key)).toEqual([KEY, a.key]);
  });
});

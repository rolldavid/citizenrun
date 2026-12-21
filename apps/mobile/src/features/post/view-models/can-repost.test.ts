import { describe, expect, it } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';

import { canRepost } from './can-repost';

const POST = fixturePost();

describe('canRepost', () => {
  it("another author's live post", () => {
    expect(POST.viewer.isAuthor).toBe(false);
    expect(canRepost(POST, true)).toBe(true);
  });

  it('own post', () => {
    expect(canRepost({ ...POST, viewer: { ...POST.viewer, isAuthor: true } }, true)).toBe(false);
  });

  it('logged out', () => {
    expect(canRepost(POST, false)).toBe(false);
  });

  it('an office share', () => {
    const share = { ...POST, kind: 'office_share' as const, sharedOffice: fixtureOfficeSummary() };
    expect(canRepost(share, true)).toBe(false);
  });

  it('a held post', () => {
    expect(canRepost({ ...POST, status: 'held' }, true)).toBe(false);
    expect(canRepost({ ...POST, status: 'removed' }, true)).toBe(false);
  });

  it('a repost itself', () => {
    expect(
      canRepost({ ...POST, kind: 'repost', repostOf: { ...POST, repostOf: null } }, true),
    ).toBe(false);
  });
});

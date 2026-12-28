import { describe, expect, it } from 'vitest';

import { isSharedOut, sharedAgain } from '@/lib/share-target';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import {
  sharedHeld,
  sharedOffice,
  sharedPerson,
  sharedVote,
} from '@/ui/present/shared-thing.fixtures';

const POST = fixturePost();
type Shared = NonNullable<typeof POST.shared>;
const shareOf = (shared: Shared) => ({ ...POST, kind: 'share' as const, shared });

describe('sharing a share again', () => {
  it('passes on the thing itself, never the first words', () => {
    const post = { ...shareOf(sharedVote), body: 'The first words.' };
    const again = sharedAgain(post);
    expect(again).toMatchObject({ type: 'vote', key: sharedVote.key, known: sharedVote });
    expect(again).not.toHaveProperty('note');
    expect(isSharedOut(post)).toBe(false);
  });

  it('a message carries the post of a vote, and an office as itself', () => {
    const post = shareOf(sharedVote);
    expect(sharedAgain(post)?.message).toEqual({ type: 'post', post });
    expect(sharedAgain(shareOf(sharedOffice))?.message).toBeUndefined();
    const office = fixtureOfficeSummary();
    const shared = { ...POST, kind: 'office_share' as const, sharedOffice: office };
    expect(sharedAgain(shared)).toEqual({
      type: 'office',
      key: office.id,
      path: `/office/${office.slug}`,
      message: { type: 'office', office },
    });
  });

  it('a held thing and one no longer on record are passed on by nobody', () => {
    for (const state of ['under_review', 'gone'] as const) {
      const post = shareOf({ ...sharedHeld, state });
      expect(sharedAgain(post)).toBeNull();
      expect(isSharedOut(post)).toBe(true);
    }
  });

  it('a corrected thing is asked for as it stands now', () => {
    const again = sharedAgain(shareOf({ ...sharedPerson, state: 'changed' }));
    expect(again).toMatchObject({ type: 'person', key: sharedPerson.key, known: null });
  });

  it('a post of photos is no share', () => {
    expect(sharedAgain(POST)).toBeNull();
    expect(isSharedOut(POST)).toBe(false);
  });
});

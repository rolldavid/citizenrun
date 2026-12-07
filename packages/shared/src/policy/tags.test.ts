import { describe, expect, it } from 'vitest';
import type { TagPolicy } from '../schemas/me.ts';
import { LIMITS } from './limits.ts';
import { MAX_TAGS_PER_POST, canTagUser } from './tags.ts';
import type { TagUserInput } from './tags.ts';

const POLICIES: readonly TagPolicy[] = ['everyone', 'following', 'none'];

const OPEN: TagUserInput = {
  blockedEitherWay: false,
  targetTagPolicy: 'everyone',
  targetFollowsAuthor: false,
  targetActive: true,
  self: false,
};

describe('L-tag-policy', () => {
  it('blocked pairs never tag, whatever the policy, oneself included', () => {
    for (const targetTagPolicy of POLICIES) {
      for (const self of [false, true]) {
        expect(
          canTagUser({
            ...OPEN,
            blockedEitherWay: true,
            targetTagPolicy,
            targetFollowsAuthor: true,
            self,
          }),
        ).toBe(false);
      }
    }
  });

  it('inactive targets are never tagged: a suspended target with everyone', () => {
    expect(canTagUser({ ...OPEN, targetActive: false })).toBe(false);
  });

  it('oneself is always allowed: self with policy none', () => {
    expect(canTagUser({ ...OPEN, targetTagPolicy: 'none', self: true })).toBe(true);
  });

  it('the three policies', () => {
    expect(canTagUser({ ...OPEN, targetTagPolicy: 'everyone' })).toBe(true);
    expect(canTagUser({ ...OPEN, targetTagPolicy: 'none', targetFollowsAuthor: true })).toBe(false);
    expect(canTagUser({ ...OPEN, targetTagPolicy: 'following', targetFollowsAuthor: true })).toBe(
      true,
    );
    expect(canTagUser({ ...OPEN, targetTagPolicy: 'following', targetFollowsAuthor: false })).toBe(
      false,
    );
  });

  it('five tags at most', () => {
    expect(MAX_TAGS_PER_POST).toBe(5);
    expect(MAX_TAGS_PER_POST).toBe(LIMITS.tagsPerPost);
  });
});

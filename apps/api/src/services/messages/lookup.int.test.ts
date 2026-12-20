import { insertBlock, insertFollow, insertUser } from '@citizenrun/db/testing';
import type { DmPolicy, StartMode } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { canStartConversation } from './lookup.ts';

// canStartConversation, the one reading of who may be messaged (INV-26).

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const POLICIES: readonly DmPolicy[] = ['everyone', 'following', 'none'];
const BLOCKS = ['no block', 'viewer blocks', 'recipient blocks'] as const;

// S-08 to S-13, written by hand.
const EXPECTED_MODE: Record<DmPolicy, { follows: StartMode; notFollowing: StartMode }> = {
  everyone: { follows: 'active', notFollowing: 'request' },
  following: { follows: 'active', notFollowing: 'not_allowed' },
  none: { follows: 'not_allowed', notFollowing: 'not_allowed' },
};

describe('canStartConversation', () => {
  it('canStartConversation covers every policy, follow and block state', async () => {
    const { db } = testApp.deps;
    let cases = 0;
    for (const policy of POLICIES) {
      for (const follows of [true, false]) {
        for (const block of BLOCKS) {
          const viewer = await insertUser(db);
          const recipient = await insertUser(db, { dmPolicy: policy });
          if (follows) {
            await insertFollow(db, {
              followerId: recipient.id,
              targetType: 'user',
              targetId: viewer.id,
            });
          }
          if (block === 'viewer blocks') {
            await insertBlock(db, { blockerId: viewer.id, blockedId: recipient.id });
          } else if (block === 'recipient blocks') {
            await insertBlock(db, { blockerId: recipient.id, blockedId: viewer.id });
          }
          const facts = await canStartConversation(db, {
            viewerId: viewer.id,
            recipientId: recipient.id,
          });
          const label = `${policy}, ${follows ? 'follows' : 'not following'}, ${block}`;
          if (block === 'no block') {
            expect(facts, label).toEqual({
              recipient: 'visible',
              policy,
              recipientFollowsSender: follows,
              mode: EXPECTED_MODE[policy][follows ? 'follows' : 'notFollowing'],
            });
          } else {
            expect(facts, label).toEqual({
              recipient: 'not_visible',
              policy: null,
              recipientFollowsSender: false,
              mode: null,
            });
          }
          cases += 1;
        }
      }
    }
    expect(cases).toBe(18);
  });

  it('a suspended, deleting, unfinished or missing user is not visible', async () => {
    const { db } = testApp.deps;
    const viewer = await insertUser(db);
    const recipients = [
      await insertUser(db, {
        status: 'suspended',
        suspendedAt: testApp.deps.clock.now(),
        suspendedReason: 'other',
      }),
      await insertUser(db, { status: 'deleting' }),
      await insertUser(db, { onboardingStep: 'issues', onboardedAt: null }),
    ].map((row) => row.id);
    for (const recipientId of [...recipients, '00000000-0000-7000-8000-00000000ffff']) {
      expect((await canStartConversation(db, { viewerId: viewer.id, recipientId })).recipient).toBe(
        'not_visible',
      );
    }
  });

  it('self needs no query', async () => {
    const viewer = await insertUser(testApp.deps.db);
    testApp.resetStatementCount();
    expect(
      await canStartConversation(testApp.deps.db, { viewerId: viewer.id, recipientId: viewer.id }),
    ).toEqual({ recipient: 'self', policy: null, recipientFollowsSender: false, mode: null });
    expect(testApp.statementCount()).toBe(0);
  });
});

import { randomUUID } from 'node:crypto';
import { moderationFlags, reports } from '@citizenrun/db';
import { getTestDb, insertBlock, insertFollow } from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { chatting, openProtected, refused } from '../../testing/protected-chats.ts';
import { TestPhone } from '../../testing/protected-phone.ts';

// Reports from protected chats, and what follows when several people turn somebody away.

let testApp: TestApp;

beforeEach(async () => {
  await openProtected(true);
  testApp = await createTestApp();
});

describe('a report', () => {
  const report = (from: TestPhone, person: string) =>
    from.post('/protected-reports', { id: randomUUID(), person });

  it('says which account it is about, once, and nothing of the chat', async () => {
    const { ann, ben, chat } = await chatting(testApp);
    for (let time = 0; time < 2; time += 1) {
      expect(await ben.took(await report(ben, ann.account))).toEqual({ received: true });
    }
    const stored = await getTestDb().select().from(reports);
    expect(stored).toMatchObject([
      {
        reporterId: ben.account,
        targetType: 'user',
        targetId: ann.account,
        reason: 'other',
        note: null,
        // The profile as it was then, and nothing besides.
        context: {
          avatar_key: null,
          bio: null,
          handle: ann.handle,
          link: null,
          name: expect.any(String),
        },
        reporterAddrHash: null,
        status: 'open',
      },
    ]);
    expect(JSON.stringify(stored)).not.toContain(chat);
    for (const more of [{ chat }, { note: 'words' }]) {
      const body = { id: randomUUID(), person: ann.account, ...more };
      await refused(await ben.post('/protected-reports', body), 'invalid_request');
    }
  });

  it('is taken after a block too, and only about somebody one has a chat with', async () => {
    const { ann, ben } = await chatting(testApp);
    await insertBlock(testApp.deps.db, { blockerId: ben.account, blockedId: ann.account });
    expect((await report(ben, ann.account)).status).toBe(200);
    const cat = await TestPhone.ready(testApp);
    await refused(await report(cat, ann.account), 'not_found');
    await refused(await report(ann, ann.account), 'cannot_report_self');
    expect(await getTestDb().$count(reports)).toBe(1);
  });
});

describe('after three people turned somebody away', () => {
  const HOUR_MS = 3_600_000;
  const report = (from: TestPhone, person: string) =>
    from.post('/protected-reports', { id: randomUUID(), person });
  const writeTo = (from: TestPhone, to: TestPhone) =>
    from.post('/protected-chats', from.chatWith(to).chat);
  const block = (from: TestPhone, who: TestPhone) =>
    insertBlock(testApp.deps.db, {
      blockerId: from.account,
      blockedId: who.account,
      createdAt: testApp.deps.clock.now(),
    });
  /** Writes to somebody new, who declines. */
  const declined = async (from: TestPhone) => {
    const other = await TestPhone.ready(testApp);
    const begun = await from.took<{ conversationId: string }>(await writeTo(from, other));
    await other.took(await other.post(`/conversations/${begun.conversationId}/decline`));
    return other;
  };

  it('counts whom that person wrote to first within a day, and each of them once', async () => {
    const { clock } = testApp.deps;
    const ann = await TestPhone.ready(testApp);
    // Written to more than a day before.
    const late = await TestPhone.ready(testApp);
    await ann.took(await writeTo(ann, late));
    clock.advance(25 * HOUR_MS);
    await block(late, ann);
    // One who does all three.
    const ben = await declined(ann);
    await ben.took(await report(ben, ann.account));
    clock.advance(1_000);
    await block(ben, ann);
    await declined(ann);
    // Strangers, and somebody who wrote first themselves.
    for (let stranger = 0; stranger < 3; stranger += 1) {
      await block(await TestPhone.signedIn(testApp), ann);
    }
    const first = await TestPhone.ready(testApp);
    await first.took(await writeTo(first, ann));
    await first.took(await report(first, ann.account));
    await block(first, ann);
    expect((await writeTo(ann, await TestPhone.ready(testApp))).status).toBe(200);
  });

  it('stops new requests alone, for a day from the third, and says no more than any limit', async () => {
    const { clock, db } = testApp.deps;
    const { ann, chat } = await chatting(testApp);
    const asking = await TestPhone.ready(testApp);
    const asked = await asking.took<{ chat: string; conversationId: string }>(
      await writeTo(asking, ann),
    );
    const turned = [await declined(ann)];
    clock.advance(HOUR_MS);
    turned.push(await declined(ann));
    clock.advance(HOUR_MS);
    const third = await TestPhone.ready(testApp);
    await ann.took(await writeTo(ann, third));
    await third.took(await report(third, ann.account));
    turned.push(third);

    const other = await TestPhone.ready(testApp);
    const refusal = await writeTo(ann, other);
    // No time from which the hour of a refusal could be told.
    expect(refusal.headers.get('retry-after')).toBe('86400');
    const said = await refusal.text();
    expect(said).not.toMatch(/declin|block|report/i);
    for (const { account } of turned) {
      expect(said).not.toContain(account);
    }
    await refused(await writeTo(ann, other), 'daily_limit_reached');

    // Open chats, answers and somebody who follows this person go on.
    expect((await ann.post(`/chat-queues/${chat}/texts`, ann.text().body)).status).toBe(200);
    await ann.took(await ann.post(`/conversations/${asked.conversationId}/accept`));
    expect((await ann.post(`/chat-queues/${asked.chat}/texts`, ann.text().body)).status).toBe(200);
    const follower = await TestPhone.ready(testApp);
    await insertFollow(db, {
      followerId: follower.account,
      targetType: 'user',
      targetId: ann.account,
    });
    expect((await writeTo(ann, follower)).status).toBe(200);

    // Nothing but the report that somebody made reaches those who review.
    expect(await db.$count(reports)).toBe(1);
    expect(await db.$count(moderationFlags)).toBe(0);

    // The first two are more than a day ago by then; the day of the third counts.
    clock.advance(24 * HOUR_MS - 1_000);
    await refused(await writeTo(ann, other), 'daily_limit_reached');
    clock.advance(1_000);
    expect((await writeTo(ann, other)).status).toBe(200);
  });
});

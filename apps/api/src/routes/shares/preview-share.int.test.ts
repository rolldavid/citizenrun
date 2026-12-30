import { posts } from '@citizenrun/db';
import { idAt, insertOffice, insertPost, insertUser, itWithFeedOpen } from '@citizenrun/db/testing';
import { SharePreviewSchema, moneyShareKey } from '@citizenrun/shared';
import type { SharePreview } from '@citizenrun/shared';
import { findForbiddenKeys } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectEnvelope } from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-SHR-02 (D-1160): the card before anything is shared. What each kind says and refuses is proved
// with E-SHR-01, which reads it the same way.

const DAY_MS = 24 * 60 * 60 * 1000;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';

let testApp: TestApp;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  await testApp.deps.db.execute(sql`update app_flags set enabled = true where key = 'shares_open'`);
});

function ask(query: Record<string, string>, auth: TestAuth | null = null): Promise<TestResponse> {
  return testApp.request.get('/v1/shares/preview', { auth, query });
}

async function previewOf(key: string, auth: TestAuth | null = null): Promise<SharePreview> {
  const response = await ask({ type: 'office', key }, auth);
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  const parsed = SharePreviewSchema.parse(body);
  expect(parsed).toStrictEqual(body);
  expect(findForbiddenKeys(parsed.shared)).toEqual([]);
  return parsed;
}

describe('GET /v1/shares/preview', () => {
  itWithFeedOpen('draws the card for a visitor and writes nothing', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db);
    expect(await previewOf(office.id)).toMatchObject({
      shared: { type: 'office', key: office.id, state: 'ok', href: `/office/${office.slug}` },
      refusal: null,
      earlier: null,
      open: true,
    });
    expect(await db.select().from(posts)).toEqual([]);
  });

  itWithFeedOpen('names the earlier share to the one who made it alone', async () => {
    const { db, clock } = testApp.deps;
    const office = await insertOffice(db);
    const author = await insertUser(db);
    const other = await insertUser(db);
    const createdAt = new Date(clock.now().getTime() - DAY_MS);
    const share = await insertPost(db, {
      id: idAt(createdAt),
      authorId: author.id,
      sharedOfficeId: office.id,
      caption: 'A fixture note.',
      createdAt,
    });
    expect((await previewOf(office.id, await signIn(db, author, 'bearer'))).earlier).toEqual({
      postId: share.id,
      createdAt: createdAt.toISOString(),
      note: 'A fixture note.',
      replaceable: false,
    });
    expect((await previewOf(office.id, await signIn(db, other, 'bearer'))).earlier).toBeNull();
    expect((await previewOf(office.id)).earlier).toBeNull();
  });

  itWithFeedOpen('says that sharing is closed while either switch is off', async () => {
    const { db, clock } = testApp.deps;
    const office = await insertOffice(db);
    for (const key of ['shares_open', 'posting_open']) {
      await db.execute(sql`update app_flags set enabled = (key <> ${key})
                           where key in ('shares_open', 'posting_open')`);
      clock.advance(31_000);
      expect((await previewOf(office.id)).open, key).toBe(false);
    }
  });

  it('sends the card of an office out of use with the reason, and tells it from no office', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db);
    await db.execute(sql`update offices set retired_at = now() where id = ${office.id}::uuid`);
    expect(await previewOf(office.id)).toMatchObject({
      refusal: 'not_shareable',
      shared: { state: 'ok', statement: { template: 'share.office_retired' } },
    });
    await expectEnvelope(await ask({ type: 'office', key: UNKNOWN_ID }), 'not_found');
  });

  it('answers 404 for a key nobody made and 400 for no kind', async () => {
    const money = moneyShareKey({ personId: UNKNOWN_ID, scope: 'federal', cycle: 2026 });
    for (const [type, key] of [
      ['office', UNKNOWN_ID],
      ['person', UNKNOWN_ID],
      ['result', 'no such key'],
      ['vote', 'no such key'],
      ['money', money],
    ] as const) {
      await expectEnvelope(await ask({ type, key }), 'not_found');
    }
    await expectEnvelope(await ask({ type: 'committee', key: UNKNOWN_ID }), 'invalid_request');
    await expectEnvelope(await ask({ type: 'office' }), 'invalid_request');
  });
});

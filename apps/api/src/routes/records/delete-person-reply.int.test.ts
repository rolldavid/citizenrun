import {
  insertPerson,
  insertPersonReply,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectEnvelope } from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { signIn, signInAdmin } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-10: TEST-api-REC for DELETE /v1/people/:id/replies/:issueId. Only the claimed owner
// removes a reply; an admin's removal is the admin service's (D-801).

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** record.reply: 20 an hour per user. */
const REPLIES_PER_HOUR = 20;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';

let testApp: TestApp;
let f: RecordFixture;
let owner: { userId: string; auth: TestAuth };

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
  f = await insertRecordFixture(testApp.deps.db);
  await testApp.deps.db.execute(
    sql`insert into state_rules (state) values ('ZZ') on conflict (state) do nothing`,
  );
  await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, {
    records: true,
    lists: { US: 'on' },
    directions: ['US'],
  });
  resetRecordContextCache();
  owner = await user();
  await testApp.deps.db.execute(
    sql`update people set claimed_by = ${owner.userId}::uuid where id = ${f.member.id}::uuid`,
  );
});

/** A finished user a month old, signed in by bearer unless told otherwise. */
async function user(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - 30 * DAY_MS);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function del(
  personId: string = f.member.id,
  options: TestRequestOptions = {},
  issueId: string = f.issueId,
): Promise<TestResponse> {
  return testApp.request.delete(`/v1/people/${personId}/replies/${issueId}`, options);
}

async function replyCount(): Promise<number> {
  const [row] = await testApp.deps.db.execute<{ n: number }>(
    sql`select count(*)::int as n from person_replies where person_id = ${f.member.id}::uuid`,
    'objects',
  );
  return row?.n ?? 0;
}

async function storeReply(issueId: string = f.issueId): Promise<void> {
  await insertPersonReply(testApp.deps.db, {
    person: { id: f.member.id, sourceKey: f.member.key },
    issueId,
    authorId: owner.userId,
    body: 'Fixture reply',
  });
}

async function expectNoContent(response: TestResponse): Promise<void> {
  expect(response.status, await response.text()).toBe(204);
  expect(response.headers.get('cache-control')).toBe('no-store');
}

describe('DELETE /v1/people/:id/replies/:issueId', () => {
  it('the owner deletes', async () => {
    await storeReply();
    await storeReply('schools');
    await expectNoContent(await del(f.member.id, { auth: owner.auth }));
    // Only the topic named goes.
    const rows = await testApp.deps.db.execute<{ issue_id: string }>(
      sql`select issue_id from person_replies where person_id = ${f.member.id}::uuid`,
      'objects',
    );
    expect(rows.map((row) => row.issue_id)).toEqual(['schools']);
  });

  it("a merged id removes the survivor's reply", async () => {
    await storeReply();
    const merged = await insertPerson(testApp.deps.db, { mergedInto: f.member.id });
    await expectNoContent(await del(merged.id, { auth: owner.auth }));
    expect(await replyCount()).toBe(0);
  });

  it('an admin who is not the claimed owner is 403 and no admin_actions row is written', async () => {
    await storeReply();
    const admin = await signInAdmin(testApp.deps.db, 'bearer');
    await expectEnvelope(await del(f.member.id, { auth: admin.auth }), 'forbidden');
    expect(await replyCount()).toBe(1);
    const [actions] = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from admin_actions`,
      'objects',
    );
    expect(actions?.n).toBe(0);
  });

  it('another user is 403', async () => {
    await storeReply();
    const other = await user();
    await expectEnvelope(await del(f.member.id, { auth: other.auth }), 'forbidden');
    expect(await replyCount()).toBe(1);
    // The owner of another person is no owner here.
    await testApp.deps.db.execute(
      sql`update people set claimed_by = ${other.userId}::uuid where id = ${f.other.id}::uuid`,
    );
    await expectEnvelope(await del(f.member.id, { auth: other.auth }), 'forbidden');
    expect(await replyCount()).toBe(1);
  });

  it('deleting twice is 204', async () => {
    await storeReply();
    await expectNoContent(await del(f.member.id, { auth: owner.auth }));
    await expectNoContent(await del(f.member.id, { auth: owner.auth }));
    expect(await replyCount()).toBe(0);
  });

  it('the owner deletes with the flag off', async () => {
    await storeReply();
    await storeReply('schools');
    await testApp.deps.db.execute(
      sql`update state_rules set candidate_tools = false where state = 'ZZ'`,
    );
    testApp.deps.clock.advance(30 * SECOND_MS);
    await expectNoContent(await del(f.member.id, { auth: owner.auth }));
    // Records off too: the owner can always remove a reply.
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, { records: false });
    resetRecordContextCache();
    await expectNoContent(await del(f.member.id, { auth: owner.auth }, 'schools'));
    expect(await replyCount()).toBe(0);
  });

  it('an unknown person is 404', async () => {
    await expectEnvelope(await del(UNKNOWN_ID, { auth: owner.auth }), 'not_found');
  });

  it('requires a session', async () => {
    await storeReply();
    await expectEnvelope(await del(), 'unauthenticated');
    expect(await replyCount()).toBe(1);
  });

  it('needs finished onboarding', async () => {
    await storeReply();
    const unfinished = await user({ onboardingStep: 'issues', onboardedAt: null });
    await testApp.deps.db.execute(
      sql`update people set claimed_by = ${unfinished.userId}::uuid where id = ${f.member.id}::uuid`,
    );
    await expectEnvelope(
      await del(f.member.id, { auth: unfinished.auth }),
      'onboarding_incomplete',
    );
    expect(await replyCount()).toBe(1);
  });

  it('checks origin on cookie writes', async () => {
    await storeReply();
    const cookie = await user({}, 'cookie');
    await testApp.deps.db.execute(
      sql`update people set claimed_by = ${cookie.userId}::uuid where id = ${f.member.id}::uuid`,
    );
    await expectEnvelope(
      await del(f.member.id, { auth: cookie.auth, origin: null }),
      'origin_rejected',
    );
    expect(await replyCount()).toBe(1);
    await expectNoContent(await del(f.member.id, { auth: cookie.auth }));
  });

  it('suspended accounts cannot write', async () => {
    await storeReply();
    await testApp.deps.db.execute(
      sql`update users set status = 'suspended', suspended_at = now(), suspended_reason = 'other'
          where id = ${owner.userId}::uuid`,
    );
    await expectEnvelope(await del(f.member.id, { auth: owner.auth }), 'account_suspended');
    expect(await replyCount()).toBe(1);
  });

  it('rate-limited', async () => {
    await storeReply();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${owner.userId}:record_reply:1h`,
      windowStart,
      count: REPLIES_PER_HOUR,
    });
    const response = await del(f.member.id, { auth: owner.auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await replyCount()).toBe(1);
  });

  it('rejects invalid input', async () => {
    await expectEnvelope(await del('not a person', { auth: owner.auth }), 'invalid_request');
    await expectEnvelope(
      await del(f.member.id, { auth: owner.auth }, 'NOT-AN-ISSUE!'),
      'invalid_request',
    );
  });
});

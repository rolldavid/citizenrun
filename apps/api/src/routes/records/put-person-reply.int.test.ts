import {
  insertPerson,
  insertRateCounter,
  insertRecordBody,
  insertRecordBodyMember,
  insertUser,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import { ISSUE_IDS, PersonRecordSchema, PersonReplySchema, newId } from '@citizenrun/shared';
import type { PersonReply } from '@citizenrun/shared';
import { findForbiddenKeys } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import { expectEnvelope, invalidFields } from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

// E-REC-09: TEST-api-REC, INV-89 and CTL-114 for PUT /v1/people/:id/replies/:issueId.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** record.reply: 20 an hour per user. */
const REPLIES_PER_HOUR = 20;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const TEXT = 'Fixture reply: my vote followed the committee text.';

let testApp: TestApp;
let f: RecordFixture;
let owner: { userId: string; auth: TestAuth };

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + 5 * SECOND_MS));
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
  await claim(f.member.id, owner.userId);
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

async function claim(personId: string, userId: string | null): Promise<void> {
  await testApp.deps.db.execute(
    sql`update people set claimed_by = ${userId}::uuid where id = ${personId}::uuid`,
  );
}

function put(
  options: TestRequestOptions = {},
  personId: string = f.member.id,
  issueId: string = f.issueId,
): Promise<TestResponse> {
  return testApp.request.put(`/v1/people/${personId}/replies/${issueId}`, {
    body: { text: TEXT },
    ...options,
  });
}

type ReplyDbRow = { id: string; issue_id: string; author_id: string; body: string };

async function storedReplies(personId: string = f.member.id): Promise<ReplyDbRow[]> {
  return testApp.deps.db.execute<ReplyDbRow>(
    sql`select id, issue_id, author_id, body from person_replies
        where person_id = ${personId}::uuid order by issue_id`,
    'objects',
  );
}

/** A 200 `PersonReply` with `no-store` and no forbidden key. */
async function ok(response: TestResponse): Promise<PersonReply> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const parsed: unknown = JSON.parse(text);
  expect(findForbiddenKeys(parsed)).toEqual([]);
  return PersonReplySchema.parse(parsed);
}

async function counts(): Promise<{ jobs: number; notifications: number }> {
  const [row] = await testApp.deps.db.execute<{ jobs: number; notifications: number }>(
    sql`select (select count(*)::int from pgboss.job) as jobs,
               (select count(*)::int from notifications) as notifications`,
    'objects',
  );
  return row ?? { jobs: 0, notifications: 0 };
}

describe('PUT /v1/people/:id/replies/:issueId', () => {
  it('ok', async () => {
    const reply = await ok(await put({ auth: owner.auth }));
    expect(reply).toEqual({
      issueId: f.issueId,
      text: TEXT,
      updatedAt: testApp.deps.clock.now().toISOString(),
    });
    expect(await storedReplies()).toEqual([
      expect.objectContaining({ issue_id: f.issueId, author_id: owner.userId, body: TEXT }),
    ]);
  });

  it('rejects invalid input', async () => {
    const cases: Array<[unknown, string]> = [
      [{}, 'text'],
      [{ text: '' }, 'text'],
      [{ text: '   \n  ' }, 'text'],
      [{ text: 42 }, 'text'],
    ];
    for (const [input, field] of cases) {
      expect(await invalidFields(await put({ auth: owner.auth, body: input })), field).toContain(
        field,
      );
    }
    await expectEnvelope(await put({ auth: owner.auth }, 'not-a-uuid'), 'invalid_request');
    await expectEnvelope(
      await put({ auth: owner.auth }, f.member.id, 'no-such-issue'),
      'invalid_request',
    );
    expect(await storedReplies()).toEqual([]);
  });

  it('501 characters is 400', async () => {
    const fields = await invalidFields(
      await put({ auth: owner.auth, body: { text: 'a'.repeat(501) } }),
    );
    expect(fields).toEqual(['text']);
    // 500 characters after trimming are accepted.
    await ok(await put({ auth: owner.auth, body: { text: `  ${'a'.repeat(500)}  ` } }));
  });

  it('six line breaks is 400', async () => {
    const six = ['1', '2', '3', '4', '5', '6', '7'].join('\n');
    expect(await invalidFields(await put({ auth: owner.auth, body: { text: six } }))).toEqual([
      'text',
    ]);
    const five = ['1', '2', '3', '4', '5', '6'].join('\r\n');
    expect((await ok(await put({ auth: owner.auth, body: { text: five } }))).text).toBe(
      ['1', '2', '3', '4', '5', '6'].join('\n'),
    );
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await put(), 'unauthenticated');
    await expectEnvelope(await put({ auth: owner.auth, body: {} }), 'invalid_request');
    await expectEnvelope(await put({ auth: owner.auth }, UNKNOWN_ID), 'not_found');
    const other = await user();
    await expectEnvelope(await put({ auth: other.auth }), 'forbidden');
    await expectEnvelope(
      await put({ auth: owner.auth, body: { text: `A ${FIXTURE_SLUR} reply` } }),
      'text_not_allowed',
    );
    await testApp.deps.db.execute(
      sql`update state_rules set candidate_tools = false where state = 'ZZ'`,
    );
    testApp.deps.clock.advance(30 * SECOND_MS);
    await expectEnvelope(await put({ auth: owner.auth }), 'candidate_tools_off');
  });

  it('requires a session', async () => {
    await expectEnvelope(await put(), 'unauthenticated');
    expect(await storedReplies()).toEqual([]);
  });

  it('needs finished onboarding', async () => {
    const unfinished = await user({ onboardingStep: 'issues', onboardedAt: null });
    await claim(f.member.id, unfinished.userId);
    await expectEnvelope(await put({ auth: unfinished.auth }), 'onboarding_incomplete');
    expect(await storedReplies()).toEqual([]);
  });

  it('checks origin on cookie writes', async () => {
    const cookie = await user({}, 'cookie');
    await claim(f.member.id, cookie.userId);
    await expectEnvelope(await put({ auth: cookie.auth, origin: null }), 'origin_rejected');
    expect(await storedReplies()).toEqual([]);
    await ok(await put({ auth: cookie.auth }));
  });

  it('suspended accounts cannot write', async () => {
    await testApp.deps.db.execute(
      sql`update users set status = 'suspended', suspended_at = now(), suspended_reason = 'other'
          where id = ${owner.userId}::uuid`,
    );
    await expectEnvelope(await put({ auth: owner.auth }), 'account_suspended');
    expect(await storedReplies()).toEqual([]);
  });

  it('acts only on own resources', async () => {
    // The owner of one member writes nothing on the other member.
    await expectEnvelope(await put({ auth: owner.auth }, f.other.id), 'forbidden');
    expect(await storedReplies(f.other.id)).toEqual([]);
  });

  it('a non-owner is 403', async () => {
    const other = await user();
    await expectEnvelope(await put({ auth: other.auth }), 'forbidden');
    await claim(f.member.id, null);
    await expectEnvelope(await put({ auth: owner.auth }), 'forbidden');
    expect(await storedReplies()).toEqual([]);
  });

  it('the flag off is 403 candidate_tools_off', async () => {
    await testApp.deps.db.execute(
      sql`update state_rules set candidate_tools = false where state = 'ZZ'`,
    );
    testApp.deps.clock.advance(30 * SECOND_MS);
    await expectEnvelope(await put({ auth: owner.auth }), 'candidate_tools_off');
    expect(await storedReplies()).toEqual([]);
  });

  it('rate-limited', async () => {
    for (let i = 0; i < REPLIES_PER_HOUR; i += 1) {
      await ok(await put({ auth: owner.auth, body: { text: `${TEXT} ${String(i)}` } }));
    }
    const response = await put({ auth: owner.auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
    const other = await user();
    const now = testApp.deps.clock.now();
    await insertRateCounter(testApp.deps.db, {
      key: `u:${other.userId}:record_reply:1h`,
      windowStart: new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS),
      count: REPLIES_PER_HOUR,
    });
    await expectEnvelope(await put({ auth: other.auth }), 'rate_limited');
  });

  it('no-store', async () => {
    await expectEnvelope(await put({ auth: owner.auth }, UNKNOWN_ID), 'not_found');
    await ok(await put({ auth: owner.auth }));
  });

  it('no forbidden key', async () => {
    const reply = await ok(await put({ auth: owner.auth }));
    expect(Object.keys(reply).sort()).toEqual(['issueId', 'text', 'updatedAt']);
  });

  it('a keyword hit is 422 and nothing is stored', async () => {
    await expectEnvelope(
      await put({ auth: owner.auth, body: { text: `A ${FIXTURE_SLUR.toUpperCase()} reply` } }),
      'text_not_allowed',
    );
    expect(await storedReplies()).toEqual([]);
    // A stored reply is not replaced by a refused one.
    await ok(await put({ auth: owner.auth }));
    await expectEnvelope(
      await put({ auth: owner.auth, body: { text: FIXTURE_SLUR } }),
      'text_not_allowed',
    );
    expect((await storedReplies())[0]?.body).toBe(TEXT);
    expect(testApp.fakes.outbound.calls).toEqual([]);
  });

  it('the same body twice leaves the same row', async () => {
    await ok(await put({ auth: owner.auth }));
    const [first] = await storedReplies();
    testApp.deps.clock.advance(MINUTE_MS);
    const second = await ok(await put({ auth: owner.auth }));
    const rows = await storedReplies();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(first?.id);
    expect(rows[0]?.body).toBe(TEXT);
    expect(second.updatedAt).toBe(testApp.deps.clock.now().toISOString());
  });

  it('a merged id writes on the survivor', async () => {
    const merged = await insertPerson(testApp.deps.db, { mergedInto: f.member.id });
    await ok(await put({ auth: owner.auth }, merged.id));
    expect(await storedReplies()).toHaveLength(1);
    expect(await storedReplies(merged.id)).toEqual([]);
  });

  it('the reply appears on E-REC-01 for a logged-out reader, also on a topic with no row', async () => {
    await ok(await put({ auth: owner.auth }));
    await ok(
      await put(
        { auth: owner.auth, body: { text: 'Fixture reply on schools.' } },
        f.member.id,
        'schools',
      ),
    );
    const response = await testApp.request.get(`/v1/people/${f.member.id}/record`);
    expect(response.status).toBe(200);
    const record = PersonRecordSchema.parse(await response.json());
    const byIssue = new Map(record.topics.map((topic) => [topic.issueId, topic]));
    expect(byIssue.get(f.issueId)?.reply).toMatchObject({ issueId: f.issueId, text: TEXT });
    expect(byIssue.get('schools')?.reply).toMatchObject({
      issueId: 'schools',
      text: 'Fixture reply on schools.',
    });
  });

  it('a reply on any of the 19 issues is accepted', async () => {
    for (const issueId of ISSUE_IDS) {
      const reply = await ok(await put({ auth: owner.auth }, f.member.id, issueId));
      expect(reply.issueId).toBe(issueId);
    }
    expect(await storedReplies()).toHaveLength(ISSUE_IDS.length);
  });

  it('a marker in the text appears in no log line', async () => {
    const marker = `fixture-marker-${newId()}`;
    await ok(await put({ auth: owner.auth, body: { text: `Reply ${marker}` } }));
    await expectEnvelope(
      await put({ auth: owner.auth, body: { text: `${FIXTURE_SLUR} ${marker}` } }),
      'text_not_allowed',
    );
    const other = await user();
    await expectEnvelope(
      await put({ auth: other.auth, body: { text: `Reply ${marker}` } }),
      'forbidden',
    );
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker);
    }
  });

  it('no notification, job or feed row is written', async () => {
    const before = await counts();
    await ok(await put({ auth: owner.auth }));
    await ok(await put({ auth: owner.auth, body: { text: 'Fixture second reply.' } }));
    expect(await counts()).toEqual(before);
  });

  it('records off is 404', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, { records: false });
    resetRecordContextCache();
    await expectEnvelope(await put({ auth: owner.auth }), 'not_found');
    expect(await storedReplies()).toEqual([]);
  });

  it('a person with no Record section is 404', async () => {
    // A person with no record scope has no section, so not even its owner can reply.
    const outsider = await insertPerson(testApp.deps.db);
    await claim(f.member.id, null);
    await claim(outsider.id, owner.userId);
    await expectEnvelope(await put({ auth: owner.auth }, outsider.id), 'not_found');
  });

  it("an earlier office opens no reply, with the seat's own scope off or with no seat", async () => {
    const db = testApp.deps.db;
    const senate = await insertRecordBody(db, { stage: 'listed', listedOn: '2026-06-01' });
    await insertRecordBodyMember(db, {
      body: { id: senate.id, sourceKey: senate.sourceKey },
      person: { id: f.member.id, sourceKey: f.member.key },
      firstDay: '2019-01-14',
      lastDay: '2020-12-31',
      isCurrent: false,
    });
    await db.execute(
      sql`insert into record_scope_rules (scope, lists, directions)
          values (${senate.scope}, 'on', 'off') on conflict (scope) do nothing`,
    );
    await setRecordScopeRule(db, 'US', { lists: 'off', directions: 'off' });
    await turnRecordSwitches(db, testApp.deps.clock, { records: true });
    resetRecordContextCache();
    // The section itself shows, by the earlier office.
    expect((await testApp.request.get(`/v1/people/${f.member.id}/record`)).status).toBe(200);
    await expectEnvelope(await put({ auth: owner.auth }), 'not_found');
    expect(await storedReplies()).toEqual([]);
    // Nor does it for a person with no seat and no candidacy, whose Record it is.
    const former = await insertPerson(db);
    await insertRecordBodyMember(db, {
      body: { id: senate.id, sourceKey: senate.sourceKey },
      person: { id: former.id, sourceKey: former.sourceKey },
      firstDay: '2019-01-14',
      lastDay: '2020-12-31',
      isCurrent: false,
    });
    await claim(f.member.id, null);
    await claim(former.id, owner.userId);
    expect((await testApp.request.get(`/v1/people/${former.id}/record`)).status).toBe(200);
    await expectEnvelope(await put({ auth: owner.auth }, former.id), 'not_found');
    expect(await storedReplies()).toEqual([]);
  });
});

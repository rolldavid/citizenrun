import type { Db } from '@citizenrun/db';
import {
  insertIssueFamily,
  insertPersonQuote,
  insertRateCounter,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import { ISSUE_IDS, PersonQuotePageSchema } from '@citizenrun/shared';
import type { PersonQuote, PersonQuotePage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-08: TEST-api-REC for GET /v1/people/:id/quotes.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
});

async function on(lists: Record<string, 'on' | 'off'> = {}): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists });
  resetRecordContextCache();
}

function get(
  personId: string,
  query = '',
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${personId}/quotes${query}`, options);
}

async function page(personId: string, query = ''): Promise<PersonQuotePage> {
  return PersonQuotePageSchema.parse(await okBody(await get(personId, query)));
}

function memberRef() {
  return { id: f.member.id, sourceKey: f.member.key };
}

async function fixtureQuoteId(): Promise<string> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from person_quotes where source_key = ${f.quoteKey}`,
    'objects',
  );
  const id = rows[0]?.id;
  if (id === undefined) {
    throw new Error('no fixture quote');
  }
  return id;
}

/** An earlier quote of the member on the fixture's issue, replaced by the fixture's current one. */
async function earlierQuote(pageDate: string | null) {
  return insertPersonQuote(db, {
    person: memberRef(),
    issueId: f.issueId,
    pageDate,
    replacedBy: await fixtureQuoteId(),
  });
}

function summary(items: readonly PersonQuote[]): Array<[string, string, boolean]> {
  return items.map((item) => [item.issueId, item.pageDate, item.current]);
}

describe('GET /v1/people/:id/quotes', () => {
  it('ok', async () => {
    await on();
    const body = await page(f.member.id);
    expect(body.nextCursor).toBeNull();
    expect(body.items).toHaveLength(1);
    const [quote] = body.items;
    expect(quote).toMatchObject({
      issueId: f.issueId,
      topicName: 'Fixture housing topic',
      sourceKind: 'official_site',
      sourceDomain: 'fixture.example.test',
      pageDate: '2026-01-15',
      current: true,
      underReview: false,
      reportTarget: { targetType: 'person_quote', targetKey: f.quoteKey },
      itemUrl: `/c/${f.member.slug}/record/${f.issueId}?quote=${encodeURIComponent(f.quoteKey)}`,
    });
    expect(quote?.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(quote?.line).toEqual({
      template: 'record.has_said',
      values: { quote: quote?.quote, source: 'fixture.example.test', date: '2026-01-15' },
    });
  });

  it('rejects invalid input', async () => {
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
    expect(await invalidFields(await get(f.member.id, '?issueId=no-such-issue'))).toContain(
      'issueId',
    );
    expect(await invalidFields(await get(f.member.id, '?limit=0'))).toContain('limit');
  });

  it('envelope on every error', async () => {
    await on();
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(f.member.id, '?cursor=@@'), 'invalid_cursor');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await on();
    expect((await get(f.member.id)).status).toBe(200);
  });

  it('hides what the viewer may not see', async () => {
    await on();
    const { auth } = await viewerAuth(testApp);
    await insertRecordHold(db, {
      targetType: 'person_quote',
      targetKey: f.quoteKey,
      targetId: await fixtureQuoteId(),
      personId: f.member.id,
    });
    const body = PersonQuotePageSchema.parse(await okBody(await get(f.member.id, '', { auth })));
    expect(body.items.map((item) => item.quote)).toEqual(['']);
    // Another member's quotes are not on this member's list.
    expect((await page(f.other.id)).items).toEqual([]);
  });

  it('rate-limited', async () => {
    await on();
    const { userId, auth } = await viewerAuth(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, {
      key: `u:${userId}:record_read:1m`,
      windowStart,
      count: RECORD_READS_PER_MINUTE,
    });
    const response = await get(f.member.id, '', { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('pages with cursors', async () => {
    await on();
    const fixtureId = await fixtureQuoteId();
    for (const pageDate of ['2025-01-01', '2025-02-01', '2025-03-01', '2025-04-01']) {
      await insertPersonQuote(db, {
        person: memberRef(),
        issueId: f.issueId,
        pageDate,
        replacedBy: fixtureId,
      });
    }
    const first = await page(f.member.id, '?limit=2');
    const second = await page(f.member.id, `?limit=2&cursor=${first.nextCursor ?? ''}`);
    const third = await page(f.member.id, `?limit=2&cursor=${second.nextCursor ?? ''}`);
    expect(third.nextCursor).toBeNull();
    expect([...first.items, ...second.items, ...third.items].map((item) => item.pageDate)).toEqual([
      '2026-01-15',
      '2025-04-01',
      '2025-03-01',
      '2025-02-01',
      '2025-01-01',
    ]);
    await expectEnvelope(await get(f.member.id, '?cursor=eyJ4IjoxfQ'), 'invalid_cursor');
  });

  it('switch off is 404 with the body of an unknown id', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const off = await expectEnvelope(await get(f.member.id), 'not_found');
    const unknown = await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    expect(off).toEqual(unknown);
  });

  it('no-store on a 200 and on a 404', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(f.member.id), 'not_found');
    await on();
    await okBody(await get(f.member.id));
  });

  it('no forbidden key', async () => {
    await on();
    await page(f.member.id);
  });

  it('a newer quote is current and both are listed', async () => {
    await on();
    const older = await earlierQuote('2025-06-01');
    const body = await page(f.member.id);
    expect(summary(body.items)).toEqual([
      [f.issueId, '2026-01-15', true],
      [f.issueId, '2025-06-01', false],
    ]);
    expect(body.items[1]?.id).toBe(older.id);
  });

  it('a quote without a page date is never served', async () => {
    await on();
    const undated = await earlierQuote(null);
    const body = await page(f.member.id);
    expect(body.items.map((item) => item.id)).not.toContain(undated.id);
    expect(body.items).toHaveLength(1);
  });

  it('a held quote hides its text', async () => {
    await on();
    await insertRecordHold(db, {
      targetType: 'person_quote',
      targetKey: f.quoteKey,
      targetId: await fixtureQuoteId(),
      personId: f.member.id,
    });
    const [quote] = (await page(f.member.id)).items;
    expect(quote?.underReview).toBe(true);
    expect(quote?.quote).toBe('');
    expect(quote?.line).toEqual({ template: 'record.under_review', values: {} });
  });

  it('a withdrawn quote is absent', async () => {
    await on();
    await insertRecordOverride(db, {
      targetType: 'person_quote',
      targetKey: f.quoteKey,
      targetId: await fixtureQuoteId(),
      personId: f.member.id,
      action: 'withdraw',
      value: { target_type: 'person_quote', action: 'withdraw' },
    });
    expect((await page(f.member.id)).items).toEqual([]);
  });

  it('quotes are ordered by issue, then newest page date', async () => {
    const later = ISSUE_IDS[6];
    await insertIssueFamily(db, { issueId: later, issueTopicName: 'Fixture later topic' });
    await insertPersonQuote(db, { person: memberRef(), issueId: later, pageDate: '2026-05-01' });
    await earlierQuote('2025-06-01');
    await on();
    const sorts = await db.execute<{ id: string; sort: number }>(
      sql`select id, sort from issues where id in (${f.issueId}, ${later})`,
      'objects',
    );
    const sortOf = new Map(sorts.map((row) => [row.id, row.sort]));
    const [firstIssue, secondIssue] = [f.issueId, later].sort(
      (a, b) => (sortOf.get(a) ?? 0) - (sortOf.get(b) ?? 0),
    );
    const expected: Array<[string, string]> = [];
    for (const issueId of [firstIssue, secondIssue]) {
      if (issueId === f.issueId) {
        expected.push([f.issueId, '2026-01-15'], [f.issueId, '2025-06-01']);
      } else if (issueId !== undefined) {
        expected.push([issueId, '2026-05-01']);
      }
    }
    const body = await page(f.member.id);
    expect(body.items.map((item) => [item.issueId, item.pageDate])).toEqual(expected);
    const filtered = await page(f.member.id, `?issueId=${later}`);
    expect(filtered.items.map((item) => item.issueId)).toEqual([later]);
  });

  it("own words follow the scope's lists rule", async () => {
    await on();
    await page(f.member.id);
    await on({ US: 'off' });
    await expectEnvelope(await get(f.member.id), 'not_found');
    await on({ US: 'on' });
    await page(f.member.id);
  });
});

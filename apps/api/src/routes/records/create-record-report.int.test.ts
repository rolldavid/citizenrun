import { activeHoldsFor, activeOverridesFor } from '@citizenrun/db/records';
import {
  insertElection,
  insertRateCounter,
  insertRecordReport,
  insertUser,
} from '@citizenrun/db/testing';
import { RecordReportCreatedSchema, newId } from '@citizenrun/shared';
import type { MoneyTargetType, RecordReportCreated, RecordReportReason } from '@citizenrun/shared';
import { applyMoneyChanges, buildMoneyChanges } from '@citizenrun/shared/funding';
import {
  disputeDue,
  findForbiddenKeys,
  fundingNoneKey,
  reasonsFor,
} from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectEnvelope, invalidFields } from '../../services/funding/testing/routes.ts';
import {
  insertWorkedExamples,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../../services/funding/testing/worked-examples.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-05: TEST-api-REC and the API rows of TEST-record-disputes for
// POST /v1/record-reports on the five money targets.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** record.report: 5 a minute per user. */
const REPORTS_PER_MINUTE = 5;
/** The daily product limit of 10 reports in 24 hours. */
const REPORTS_PER_DAY = 10;
const FEC_SOURCE = 'https://www.fec.gov/data/committee/C99000001/?cycle=2026';
const OFF_LIST_SOURCE = 'https://news.example.org/fixture-story';

let testApp: TestApp;
let w: WorkedExamples;

// The clock stays at the real time: a stored report's id is a version 7 uuid of the real clock.
beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
  w = await insertWorkedExamples(testApp.deps.db);
});

type Target = { targetType: string; targetKey: string };
type MoneyTarget = { targetType: MoneyTargetType; targetKey: string };

function targets(): Record<MoneyTargetType, MoneyTarget> {
  return {
    money_row: { targetType: 'money_row', targetKey: w.rows.gottheimerDirect.sourceKey },
    entity_link: { targetType: 'entity_link', targetKey: w.links.udpFunder.sourceKey },
    entity_platform: { targetType: 'entity_platform', targetKey: w.committees.udp.sourceKey },
    finance_link: {
      targetType: 'finance_link',
      targetKey: w.people.gottheimer.link.sourceKey,
    },
    funding_none: {
      targetType: 'funding_none',
      targetKey: fundingNoneKey(w.people.gottheimer.person.sourceKey, 'federal', 2026, 'ie_none'),
    },
  };
}

/** A finished user `ageMs` old at the clock's time, signed in by bearer unless told otherwise. */
async function user(
  ageMs: number = 30 * DAY_MS,
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

function post(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post('/v1/record-reports', options);
}

function body(
  target: Target,
  reason: RecordReportReason,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { ...target, reason, sourceUrl: FEC_SOURCE, ...extra };
}

/** A 201 with `no-store` and no forbidden key. */
async function created(response: TestResponse): Promise<RecordReportCreated> {
  const text = await response.text();
  expect(response.status, text).toBe(201);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const parsed: unknown = JSON.parse(text);
  expect(findForbiddenKeys(parsed)).toEqual([]);
  return RecordReportCreatedSchema.parse(parsed);
}

/** Files one report from a new user (each user has 5 a minute). */
async function report(target: Target, reason: RecordReportReason, extra = {}) {
  const { auth } = await user();
  return post({ auth, body: body(target, reason, extra) });
}

type ReportDbRow = {
  id: string;
  reporter_id: string | null;
  channel: string;
  removal_request_id: string | null;
  target_type: string;
  target_key: string;
  target_id: string | null;
  person_id: string | null;
  source_url: string;
  source_host: string;
  reason: string;
  note: string | null;
  status: string;
  due_at: string;
  election_window: boolean;
  resolution: string | null;
  source_check: string | null;
};

async function reportsOn(target: Target): Promise<ReportDbRow[]> {
  return testApp.deps.db.execute<ReportDbRow>(
    sql`select * from record_reports
        where target_type = ${target.targetType} and target_key = ${target.targetKey}
        order by id`,
    'objects',
  );
}

type HoldDbRow = {
  id: string;
  report_id: string | null;
  target_type: string;
  target_id: string | null;
  person_id: string | null;
  status: string;
  placed_by: string;
};

async function holdsOn(target: Target): Promise<HoldDbRow[]> {
  return testApp.deps.db.execute<HoldDbRow>(
    sql`select * from record_holds
        where target_type = ${target.targetType} and target_key = ${target.targetKey}
        order by id`,
    'objects',
  );
}

async function jobCount(): Promise<number> {
  const [row] = await testApp.deps.db.execute<{ n: number }>(
    sql`select count(*)::int as n from pgboss.job`,
    'objects',
  );
  return row?.n ?? 0;
}

describe('POST /v1/record-reports', () => {
  it('ok', async () => {
    await turnFundingOn(testApp);
    const answer = await created(await report(targets().money_row, 'wrong_value'));
    expect(answer.held).toBe(true);
    expect(new Date(answer.dueAt).getTime()).toBeGreaterThan(testApp.deps.clock.now().getTime());
  });

  it('rejects invalid input', async () => {
    await turnFundingOn(testApp);
    const row = targets().money_row;
    const cases: Array<[unknown, string]> = [
      [{ ...body(row, 'wrong_value'), targetType: 'vote' }, 'targetType'],
      [{ ...body(row, 'wrong_value'), reason: 'other' }, 'reason'],
      [{ ...body(row, 'wrong_value'), targetKey: 'k'.repeat(301) }, 'targetKey'],
      [{ ...body(row, 'wrong_value'), note: 'n'.repeat(1001) }, 'note'],
      [{ ...body(row, 'wrong_value'), note: '   ' }, 'note'],
      [{ targetType: 'money_row', targetKey: row.targetKey, reason: 'wrong_value' }, 'sourceUrl'],
    ];
    // A new user each time: every request counts toward the 5 a minute.
    for (const [input, field] of cases) {
      const { auth } = await user();
      expect(await invalidFields(await post({ auth, body: input })), field).toContain(field);
    }
    expect(await reportsOn(row)).toEqual([]);
  });

  it('a reason the target does not take is 400 on the reason', async () => {
    await turnFundingOn(testApp);
    const t = targets();
    expect(await invalidFields(await report(t.funding_none, 'wrong_value'))).toEqual(['reason']);
    expect(await invalidFields(await report(t.finance_link, 'not_netted'))).toEqual(['reason']);
    expect(await invalidFields(await report(t.entity_platform, 'missing'))).toEqual(['reason']);
    expect(await reportsOn(t.funding_none)).toEqual([]);
  });

  it('envelope on every error', async () => {
    const row = targets().money_row;
    await expectEnvelope(await post({ body: body(row, 'wrong_value') }), 'unauthenticated');
    const { auth } = await user();
    await expectEnvelope(await post({ auth, body: {} }), 'invalid_request');
    await expectEnvelope(await post({ auth, body: body(row, 'wrong_value') }), 'not_found');
    await turnFundingOn(testApp);
    await expectEnvelope(
      await report({ targetType: 'money_row', targetKey: 'fec:2026:C1:C2:direct' }, 'wrong_value'),
      'not_found',
    );
    const young = await user(2 * HOUR_MS);
    await expectEnvelope(
      await post({ auth: young.auth, body: body(row, 'wrong_value') }),
      'account_too_new',
    );
    const invalid = await expectEnvelope(
      await report(row, 'wrong_value', { sourceUrl: 'http://docquery.fec.gov/cgi-bin/x' }),
      'link_invalid',
    );
    expect(invalid).toMatchObject({ error: { fields: { sourceUrl: 'invalid_format' } } });
    expect(JSON.stringify(invalid)).not.toContain('docquery');
    const offList = await expectEnvelope(
      await report(row, 'wrong_value', { sourceUrl: OFF_LIST_SOURCE }),
      'source_not_official',
    );
    expect(offList).toMatchObject({ error: { fields: { sourceUrl: 'not_allowed' } } });
    expect(JSON.stringify(offList)).not.toContain('news.example.org');
  });

  it('requires a session', async () => {
    await turnFundingOn(testApp);
    const row = targets().money_row;
    await expectEnvelope(await post({ body: body(row, 'wrong_value') }), 'unauthenticated');
    const stored = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, stored, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(
      await post({ auth: expired, body: body(row, 'wrong_value') }),
      'unauthenticated',
    );
    expect(await reportsOn(row)).toEqual([]);
  });

  it('needs finished onboarding', async () => {
    await turnFundingOn(testApp);
    const row = targets().money_row;
    const { auth } = await user(30 * DAY_MS, { onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(
      await post({ auth, body: body(row, 'wrong_value') }),
      'onboarding_incomplete',
    );
    expect(await reportsOn(row)).toEqual([]);
  });

  it('checks origin on cookie writes', async () => {
    await turnFundingOn(testApp);
    const row = targets().money_row;
    const { auth } = await user(30 * DAY_MS, {}, 'cookie');
    await expectEnvelope(
      await post({ auth, origin: null, body: body(row, 'wrong_value') }),
      'origin_rejected',
    );
    expect(await reportsOn(row)).toEqual([]);
    await created(await post({ auth, body: body(row, 'wrong_value') }));
  });

  it('suspended accounts cannot write', async () => {
    await turnFundingOn(testApp);
    const row = targets().money_row;
    const { auth } = await user(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await post({ auth, body: body(row, 'wrong_value') }), 'account_suspended');
    expect(await reportsOn(row)).toEqual([]);
  });

  it('rate-limited', async () => {
    await turnFundingOn(testApp);
    const row = targets().money_row;
    const { userId, auth } = await user();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:record_report:1m`,
      windowStart,
      count: REPORTS_PER_MINUTE,
    });
    const response = await post({ auth, body: body(row, 'wrong_value') });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await reportsOn(row)).toEqual([]);
  });

  it('switch off is 404', async () => {
    const off = await report(targets().money_row, 'wrong_value');
    expect(off.status).toBe(404);
    const offText = await off.text();
    expect(await reportsOn(targets().money_row)).toEqual([]);
    await turnFundingOn(testApp);
    const unknown = await report(
      { targetType: 'money_row', targetKey: 'fec:2026:C99999999:C99999998:direct' },
      'wrong_value',
    );
    expect(offText).toBe(await unknown.text());
    await created(await report(targets().money_row, 'wrong_value'));
  });

  it('no-store', async () => {
    await expectEnvelope(await report(targets().money_row, 'wrong_value'), 'not_found');
    await turnFundingOn(testApp);
    await expectEnvelope(
      await report(targets().money_row, 'wrong_value', { sourceUrl: OFF_LIST_SOURCE }),
      'source_not_official',
    );
    await created(await report(targets().money_row, 'wrong_value'));
  });

  it('no forbidden key', async () => {
    await turnFundingOn(testApp);
    const answer = await created(
      await report(targets().money_row, 'wrong_value', { note: 'Fixture note' }),
    );
    expect(Object.keys(answer).sort()).toEqual(['dueAt', 'held', 'id']);
  });

  it('each money target with each reason it takes and an allowed host', async () => {
    await turnFundingOn(testApp);
    const expectedHeld: Record<string, boolean> = {
      money_row: true,
      entity_link: true,
      entity_platform: false,
      finance_link: true,
      funding_none: true,
    };
    const sources: Record<string, string> = {
      money_row: 'https://docquery.fec.gov/cgi-bin/fecimg/?99000001',
      entity_link: 'https://aipac.example.test/statement',
      entity_platform: 'https://fec.gov/data/committee/C99000003/',
      finance_link: FEC_SOURCE,
      funding_none: 'https://www.fec.gov/data/independent-expenditures/?cycle=2026',
    };
    for (const [type, target] of Object.entries(targets())) {
      for (const reason of reasonsFor(target.targetType)) {
        const answer = await created(await report(target, reason, { sourceUrl: sources[type] }));
        expect(answer.held, `${type} ${reason}`).toBe(expectedHeld[type]);
      }
      const rows = await reportsOn(target);
      expect(
        rows.map((row) => row.reason),
        type,
      ).toEqual([...reasonsFor(target.targetType)]);
      expect(
        rows.every((row) => row.status === 'open' && row.channel === 'app'),
        type,
      ).toBe(true);
      expect(await holdsOn(target), type).toHaveLength(expectedHeld[type] === true ? 1 : 0);
    }
  });

  it('each money target refuses a host not on its list', async () => {
    await turnFundingOn(testApp);
    for (const target of Object.values(targets())) {
      const [reason] = reasonsFor(target.targetType);
      if (reason === undefined) {
        throw new Error('Every target takes a reason.');
      }
      await expectEnvelope(
        await report(target, reason, { sourceUrl: OFF_LIST_SOURCE }),
        'source_not_official',
      );
      await expectEnvelope(
        await report(target, reason, {
          sourceUrl: 'https://docquery.fec.gov.example.com/cgi-bin/x',
        }),
        'source_not_official',
      );
      expect(await reportsOn(target)).toEqual([]);
      expect(await holdsOn(target)).toEqual([]);
    }
  });

  it('an http link is 422 link_invalid', async () => {
    await turnFundingOn(testApp);
    const row = targets().money_row;
    await expectEnvelope(
      await report(row, 'wrong_value', { sourceUrl: 'http://docquery.fec.gov/cgi-bin/x' }),
      'link_invalid',
    );
    await expectEnvelope(
      await report(row, 'wrong_value', { sourceUrl: `https://www.fec.gov/${'a'.repeat(200)}` }),
      'link_invalid',
    );
    expect(await reportsOn(row)).toEqual([]);
  });

  it('a record target is 404', async () => {
    await turnFundingOn(testApp);
    await expectEnvelope(
      await report({ targetType: 'member_vote', targetKey: 'rc:1|person:1' }, 'wrong_value'),
      'not_found',
    );
    await expectEnvelope(
      await report({ targetType: 'topic_line', targetKey: 'person:1|housing' }, 'missing'),
      'not_found',
    );
  });

  it('the hold is active when the response arrives', async () => {
    await turnFundingOn(testApp);
    const target = targets().money_row;
    const { userId, auth } = await user();
    const answer = await created(
      await post({ auth, body: body(target, 'wrong_value', { note: '  The amount differs.  ' }) }),
    );
    const [stored] = await reportsOn(target);
    expect(stored).toMatchObject({
      id: answer.id,
      reporter_id: userId,
      channel: 'app',
      removal_request_id: null,
      target_type: 'money_row',
      target_key: target.targetKey,
      target_id: w.rows.gottheimerDirect.id,
      person_id: w.people.gottheimer.person.id,
      source_url: FEC_SOURCE,
      source_host: 'www.fec.gov',
      reason: 'wrong_value',
      note: 'The amount differs.',
      status: 'open',
      resolution: null,
      source_check: null,
    });
    expect(new Date(stored?.due_at ?? 0).toISOString()).toBe(answer.dueAt);
    expect(await holdsOn(target)).toEqual([
      expect.objectContaining({
        report_id: answer.id,
        target_type: 'money_row',
        target_id: w.rows.gottheimerDirect.id,
        person_id: w.people.gottheimer.person.id,
        status: 'active',
        placed_by: 'report',
      }),
    ]);

    // The read-time layer marks the row held on the next read.
    const refs = [target];
    const changes = buildMoneyChanges(
      await activeHoldsFor(testApp.deps.db, refs),
      await activeOverridesFor(testApp.deps.db, refs),
    );
    const [shown] = applyMoneyChanges(
      [
        {
          key: target.targetKey,
          entityKey: w.committees.aipac.sourceKey,
          financeLinkKey: w.people.gottheimer.link.sourceKey,
          channel: 'direct' as const,
          cycle: 2026,
          countKind: 'none' as const,
          smallGroup: false,
          amountNetCents: 1_000_000,
          count: null,
          electionsInCycle: null,
        },
      ],
      changes,
    );
    expect(shown).toMatchObject({ held: true, hidden: false });
  });

  it('a finance link report holds the link with its person', async () => {
    await turnFundingOn(testApp);
    const target = targets().finance_link;
    await created(await report(target, 'wrong_person'));
    expect(await holdsOn(target)).toEqual([
      expect.objectContaining({
        target_id: w.people.gottheimer.link.id,
        person_id: w.people.gottheimer.person.id,
      }),
    ]);
    const none = targets().funding_none;
    await created(await report(none, 'missing'));
    expect(await holdsOn(none)).toEqual([
      expect.objectContaining({ target_id: null, person_id: w.people.gottheimer.person.id }),
    ]);
  });

  it('a second report joins and creates no second hold', async () => {
    await turnFundingOn(testApp);
    const target = targets().money_row;
    const first = await created(await report(target, 'wrong_value'));
    const second = await created(await report(target, 'not_netted'));
    expect(second.held).toBe(true);
    const holds = await holdsOn(target);
    expect(holds).toHaveLength(1);
    expect(holds[0]?.report_id).toBe(first.id);
    expect(await reportsOn(target)).toHaveLength(2);
  });

  it('two concurrent reports create one hold', async () => {
    await turnFundingOn(testApp);
    const target = targets().entity_link;
    const a = await user();
    const b = await user();
    const answers = await Promise.all([
      post({ auth: a.auth, body: body(target, 'wrong_value') }),
      post({ auth: b.auth, body: body(target, 'wrong_value') }),
    ]);
    for (const response of answers) {
      expect((await created(response)).held).toBe(true);
    }
    expect(await holdsOn(target)).toHaveLength(1);
    expect(await reportsOn(target)).toHaveLength(2);
  });

  it('a platform report places no hold', async () => {
    await turnFundingOn(testApp);
    const target = targets().entity_platform;
    const answer = await created(await report(target, 'wrong_value'));
    expect(answer.held).toBe(false);
    expect(await holdsOn(target)).toEqual([]);
    expect(await reportsOn(target)).toEqual([
      expect.objectContaining({
        id: answer.id,
        target_id: w.committees.udp.id,
        person_id: null,
        status: 'open',
      }),
    ]);
  });

  it('the 10th is accepted', async () => {
    await turnFundingOn(testApp);
    const { userId, auth } = await user();
    const now = testApp.deps.clock.now();
    for (let i = 0; i < REPORTS_PER_DAY - 1; i += 1) {
      await insertRecordReport(testApp.deps.db, {
        reporterId: userId,
        createdAt: new Date(now.getTime() - (2 + i) * HOUR_MS),
      });
    }
    await created(await post({ auth, body: body(targets().money_row, 'wrong_value') }));
  });

  it('the 11th report in 24 hours is 429 with Retry-After', async () => {
    await turnFundingOn(testApp);
    const { userId, auth } = await user();
    const now = testApp.deps.clock.now();
    // One older than 24 hours does not count.
    await insertRecordReport(testApp.deps.db, {
      reporterId: userId,
      createdAt: new Date(now.getTime() - 25 * HOUR_MS),
    });
    for (let i = 0; i < REPORTS_PER_DAY; i += 1) {
      await insertRecordReport(testApp.deps.db, {
        reporterId: userId,
        createdAt: new Date(now.getTime() - (20 - i) * HOUR_MS),
      });
    }
    const response = await post({ auth, body: body(targets().money_row, 'wrong_value') });
    await expectEnvelope(response, 'daily_limit_reached');
    // The oldest counted report is 20 hours old: it leaves the window in 4 hours.
    expect(response.headers.get('retry-after')).toBe(String((4 * HOUR_MS) / SECOND_MS));
    expect(await reportsOn(targets().money_row)).toEqual([]);
    expect(await holdsOn(targets().money_row)).toEqual([]);
  });

  it('a 2-hour-old account is 422', async () => {
    await turnFundingOn(testApp);
    const { auth } = await user(2 * HOUR_MS);
    await expectEnvelope(
      await post({ auth, body: body(targets().money_row, 'wrong_value') }),
      'account_too_new',
    );
    expect(await reportsOn(targets().money_row)).toEqual([]);
    const { auth: older } = await user(25 * HOUR_MS);
    await created(await post({ auth: older, body: body(targets().money_row, 'wrong_value') }));
  });

  it("the due date is 5 business days, or 2 inside 60 days of the person's election", async () => {
    await turnFundingOn(testApp);
    const now = testApp.deps.clock.now();
    // Susan Collins has no upcoming election: 5 business days.
    const collinsRow = { targetType: 'money_row', targetKey: w.rows.collinsDirect.sourceKey };
    const far = await created(await report(collinsRow, 'wrong_value'));
    expect(far.dueAt).toBe(disputeDue(now, []).dueAt.toISOString());
    expect((await reportsOn(collinsRow))[0]?.election_window).toBe(false);

    // Josh Gottheimer's seat is elected in 30 days: 2 business days.
    const date = new Date(now.getTime() + 30 * DAY_MS).toISOString().slice(0, 10);
    await insertElection(testApp.deps.db, {
      officeId: w.people.gottheimer.officeId,
      electionDate: date,
    });
    const row = targets().money_row;
    const near = await created(await report(row, 'wrong_value'));
    const expected = disputeDue(now, [{ date, zone: 'America/New_York' }]);
    expect(expected.electionWindow).toBe(true);
    expect(near.dueAt).toBe(expected.dueAt.toISOString());
    expect(new Date(near.dueAt).getTime()).toBeLessThan(new Date(far.dueAt).getTime());
    expect((await reportsOn(row))[0]?.election_window).toBe(true);
  });

  it('a marker in the note appears in no log line and no job row', async () => {
    await turnFundingOn(testApp);
    const marker = `fixture-marker-${newId()}`;
    await created(
      await report(targets().money_row, 'wrong_value', {
        note: `Note ${marker}`,
        sourceUrl: `https://www.fec.gov/data/${marker}/`,
      }),
    );
    await expectEnvelope(
      await report(targets().money_row, 'wrong_value', {
        note: `Note ${marker}`,
        sourceUrl: `https://${marker}.example.org/`,
      }),
      'source_not_official',
    );
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker);
    }
    const [jobs] = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job where data::text like ${`%${marker}%`}`,
      'objects',
    );
    expect(jobs?.n).toBe(0);
  });

  it('the outbound fetch fake records no call', async () => {
    await turnFundingOn(testApp);
    for (const [type, target] of Object.entries(targets())) {
      const [reason] = reasonsFor(target.targetType);
      if (reason === undefined) {
        throw new Error(type);
      }
      await created(await report(target, reason, { sourceUrl: FEC_SOURCE }));
    }
    expect(testApp.fakes.outbound.calls).toEqual([]);
  });

  it('nothing is enqueued', async () => {
    await turnFundingOn(testApp);
    const before = await jobCount();
    await created(await report(targets().money_row, 'wrong_value'));
    await created(
      await report(targets().entity_platform, 'wrong_value', {
        sourceUrl: 'https://fec.gov/data/committee/C99000003/',
      }),
    );
    expect(await jobCount()).toBe(before);
  });
});

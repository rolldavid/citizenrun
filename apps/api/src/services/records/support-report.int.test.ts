import { insertRecordReport } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { RecordTargetType } from '@citizenrun/shared';
import { disputeDue, itemUrl } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertWorkedExamples, turnFundingOn } from '../funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../funding/testing/worked-examples.ts';
import { resetRecordContextCache, resolveRecordContext } from './context.ts';
import { prepareReport } from './create-report.ts';
import {
  createSupportItemRequest,
  createSupportMoneyRequest,
  supportKindsShown,
} from './support-report.ts';
import type { SupportItemInput, SupportItemResult, SupportKind } from './support-report.ts';
import { resolveTarget } from './targets.ts';
import { insertRecordFixture, turnRecordSwitches } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';

// The `/support` form's money and record kinds (E-WEB-31): the kind's switch, the
// per-sender limit shared by both kinds, the duplicate check, the item and the source, then the
// linked request, report and hold in one transaction.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const FEC_SOURCE = 'https://www.fec.gov/data/committee/C99000001/?cycle=2026';
const CLERK_PAGE = 'https://clerk.house.gov/Votes/2025101';

let testApp: TestApp;
let w: WorkedExamples;

beforeEach(async () => {
  testApp = await createTestApp();
  w = await insertWorkedExamples(testApp.deps.db);
});

function rowUrl(key = w.rows.gottheimerDirect.sourceKey): string {
  return (
    testApp.deps.env.PUBLIC_URL +
    itemUrl({
      targetType: 'money_row',
      targetKey: key,
      personSlug: 'josh-gottheimer',
      committeeFecId: null,
    })
  );
}

function input(overrides: Partial<SupportItemInput> = {}): SupportItemInput {
  return {
    kind: 'money',
    fullName: 'Fixture Requester',
    contact: 'requester@example.test',
    description: 'The amount on this row is not what the filing shows.',
    itemUrl: rowUrl(),
    sourceUrl: FEC_SOURCE,
    ...overrides,
  };
}

async function submit(value: SupportItemInput): Promise<SupportItemResult> {
  const now = testApp.deps.clock.now();
  const ctx = await resolveRecordContext(testApp.deps, now);
  return testApp.deps.db.transaction((tx) =>
    createSupportItemRequest(tx, testApp.deps, ctx, value, now),
  );
}

type RequestDbRow = {
  id: string;
  number: string;
  kind: string;
  requester_name: string;
  requester_contact: string;
  target_url: string;
  description: string;
  statement: string | null;
  target_type: string;
  target_id: string;
  status: string;
  received_at: string;
  due_at: string;
};

async function requests(): Promise<RequestDbRow[]> {
  return testApp.deps.db.execute<RequestDbRow>(
    sql`select * from removal_requests order by number`,
    'objects',
  );
}

async function reports(): Promise<Record<string, unknown>[]> {
  return testApp.deps.db.execute(sql`select * from record_reports order by id`, 'objects');
}

async function activeHolds(): Promise<Record<string, unknown>[]> {
  return testApp.deps.db.execute(
    sql`select * from record_holds where status = 'active' order by id`,
    'objects',
  );
}

/**
 * Ten requests from `contact` received `hoursAgo` hours ago and later, of the kind `kindOf` gives
 * the i-th (money by default).
 */
async function earlierRequests(
  contact: string,
  oldestHoursAgo: number,
  kindOf: (i: number) => SupportKind = () => 'money',
): Promise<void> {
  const now = testApp.deps.clock.now().getTime();
  for (let i = 0; i < 10; i += 1) {
    const received = new Date(now - (oldestHoursAgo - i) * HOUR_MS).toISOString();
    await testApp.deps.db.execute(
      sql`insert into removal_requests (id, kind, requester_name, requester_contact, target_url,
                                        description, status, received_at, due_at)
          values (${newId()}::uuid, ${kindOf(i)}, 'Fixture Requester', ${contact},
                  ${`https://app.example.test/c/x/funding?row=${String(i)}`}, 'Fixture request',
                  'open', ${received}::timestamptz, ${received}::timestamptz)`,
    );
  }
}

describe('the /support money kind', () => {
  it('the money kind shows while funding is on', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, {
      funding: false,
      records: false,
    });
    const now = testApp.deps.clock.now();
    expect(await supportKindsShown(testApp.deps, now)).toEqual({ money: false, record: false });
    await turnFundingOn(testApp);
    expect(await supportKindsShown(testApp.deps, testApp.deps.clock.now())).toEqual({
      money: true,
      record: false,
    });
  });

  it('the money entry point files a money request', async () => {
    await turnFundingOn(testApp);
    const now = testApp.deps.clock.now();
    const { kind, ...money } = input();
    expect(kind).toBe('money');
    const ctx = await resolveRecordContext(testApp.deps, now);
    const result = await testApp.deps.db.transaction((tx) =>
      createSupportMoneyRequest(tx, testApp.deps, ctx, money, now),
    );
    expect(result).toMatchObject({ ok: true });
    expect((await requests()).map((row) => row.kind)).toEqual(['money']);
  });

  it('a valid money request stores the request and the linked report and holds the row', async () => {
    await turnFundingOn(testApp);
    const result = await submit(input());
    expect(result).toMatchObject({ ok: true });
    const [request] = await requests();
    const [report] = await reports();
    expect(request).toMatchObject({
      kind: 'money',
      requester_name: 'Fixture Requester',
      requester_contact: 'requester@example.test',
      target_url: rowUrl(),
      statement: null,
      target_type: 'record_report',
      target_id: report?.['id'],
      status: 'open',
    });
    expect(result).toEqual({ ok: true, number: Number(request?.number) });
    expect(report).toMatchObject({
      channel: 'support_form',
      reporter_id: null,
      removal_request_id: request?.id,
      target_type: 'money_row',
      target_key: w.rows.gottheimerDirect.sourceKey,
      target_id: w.rows.gottheimerDirect.id,
      person_id: w.people.gottheimer.person.id,
      source_url: FEC_SOURCE,
      source_host: 'www.fec.gov',
      reason: 'wrong_value',
      note: null,
      status: 'open',
    });
    expect(await activeHolds()).toEqual([
      expect.objectContaining({
        report_id: report?.['id'],
        target_type: 'money_row',
        target_key: w.rows.gottheimerDirect.sourceKey,
        placed_by: 'report',
      }),
    ]);
    const [counter] = await testApp.deps.db.execute<{ count: string }>(
      sql`select count from usage_counters where name = 'removal.public.day'`,
      'objects',
    );
    expect(Number(counter?.count)).toBe(1);
  });

  it('the reason is the first the target takes', async () => {
    await turnFundingOn(testApp);
    const { person, link } = w.people.gottheimer;
    const base = testApp.deps.env.PUBLIC_URL;
    const linkUrl =
      base +
      itemUrl({
        targetType: 'finance_link',
        targetKey: link.sourceKey,
        personSlug: person.slug,
        committeeFecId: null,
      });
    expect(await submit(input({ itemUrl: linkUrl }))).toMatchObject({ ok: true });
    expect(
      await submit(
        input({
          itemUrl: `${base}/c/${person.slug}/funding?none=ie_none&cycle=2026`,
          contact: 'second@example.test',
        }),
      ),
    ).toMatchObject({ ok: true });
    expect((await reports()).map((row) => [row['target_type'], row['reason']])).toEqual(
      expect.arrayContaining([
        ['finance_link', 'wrong_person'],
        ['funding_none', 'missing'],
      ]),
    );
    expect(await activeHolds()).toHaveLength(2);
  });

  it('a committee platform request holds nothing', async () => {
    await turnFundingOn(testApp);
    const url = `${testApp.deps.env.PUBLIC_URL}/committees/C99000003?platform=1`;
    expect(await submit(input({ itemUrl: url }))).toMatchObject({ ok: true });
    expect(await reports()).toHaveLength(1);
    expect(await activeHolds()).toEqual([]);
  });

  it('the due date follows the dispute clock', async () => {
    await turnFundingOn(testApp);
    const now = testApp.deps.clock.now();
    await submit(input());
    const due = disputeDue(now, []).dueAt.getTime();
    const [request] = await requests();
    const [report] = await reports();
    expect(new Date(request?.due_at ?? 0).getTime()).toBe(due);
    expect(new Date(String(report?.['due_at'])).getTime()).toBe(due);
    expect(report?.['election_window']).toBe(false);
  });

  it('an item link from another site re-shows the form with the item error', async () => {
    await turnFundingOn(testApp);
    const foreign = rowUrl().replace(testApp.deps.env.PUBLIC_URL, 'https://other.example.org');
    const itemError = {
      ok: false,
      field: 'itemUrl',
      errorKey: 'common:legalPages.fieldErrorItemUrl',
    };
    expect(await submit(input({ itemUrl: foreign }))).toEqual(itemError);
    expect(await submit(input({ itemUrl: rowUrl('fec:2026:C1:C2:direct') }))).toEqual(itemError);
    // A row of another person under this person's path.
    expect(await submit(input({ itemUrl: rowUrl(w.rows.collinsDirect.sourceKey) }))).toEqual(
      itemError,
    );
    expect(await requests()).toEqual([]);
    expect(await reports()).toEqual([]);
  });

  it('the money kind is refused while funding is off', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, { funding: false });
    expect(await submit(input())).toEqual({
      ok: false,
      field: 'itemUrl',
      errorKey: 'common:legalPages.fieldErrorItemUrl',
    });
    expect(await requests()).toEqual([]);
  });

  it('a source off the list re-shows the form with the source error', async () => {
    await turnFundingOn(testApp);
    expect(await submit(input({ sourceUrl: 'https://news.example.org/story' }))).toEqual({
      ok: false,
      field: 'sourceUrl',
      errorKey: 'errors:source_not_official',
    });
    expect(await submit(input({ sourceUrl: 'http://www.fec.gov/data/' }))).toEqual({
      ok: false,
      field: 'sourceUrl',
      errorKey: 'common:legalPages.fieldErrorSourceUrl',
    });
    expect(await requests()).toEqual([]);
    expect(await activeHolds()).toEqual([]);
  });

  it('the 11th money request from one contact in 24 hours is 429', async () => {
    await turnFundingOn(testApp);
    await earlierRequests('limited@example.test', 20);
    const result = await submit(input({ contact: 'limited@example.test' }));
    // The oldest counted request is 20 hours old: it leaves the window in 4 hours.
    expect(result).toEqual({
      ok: false,
      limited: true,
      retryAfterSeconds: (4 * HOUR_MS) / SECOND_MS,
    });
    expect(await reports()).toEqual([]);
    expect(await submit(input({ contact: 'someone-else@example.test' }))).toMatchObject({
      ok: true,
    });
  });

  it('the 10th money request from one contact is accepted', async () => {
    await turnFundingOn(testApp);
    await earlierRequests('ten@example.test', 30);
    // Requests older than 24 hours do not count: the six newest remain.
    expect(await submit(input({ contact: 'ten@example.test' }))).toMatchObject({ ok: true });
  });

  it('contacts differing only in case share the limit', async () => {
    await turnFundingOn(testApp);
    await earlierRequests('Mixed.Case@Example.test', 20);
    expect(await submit(input({ contact: 'mixed.case@example.TEST' }))).toMatchObject({
      ok: false,
      limited: true,
    });
  });

  it('a resubmission within 10 minutes shows the same number', async () => {
    await turnFundingOn(testApp);
    const first = await submit(input());
    if (!first.ok) {
      throw new Error('The first request was refused.');
    }
    testApp.deps.clock.advance(9 * MINUTE_MS);
    expect(await submit(input({ contact: 'REQUESTER@example.test' }))).toEqual({
      ok: false,
      duplicateOf: first.number,
    });
    expect(await requests()).toHaveLength(1);
    expect(await reports()).toHaveLength(1);
    testApp.deps.clock.advance(2 * MINUTE_MS);
    expect(await submit(input())).toMatchObject({ ok: true });
    expect(await requests()).toHaveLength(2);
  });

  it('no field value appears in a log line and no alert job is queued', async () => {
    await turnFundingOn(testApp);
    const marker = `fixture-marker-${newId()}`;
    await submit(
      input({
        fullName: `Requester ${marker}`,
        contact: `${marker}@example.test`,
        description: `Description ${marker}`,
        sourceUrl: `https://www.fec.gov/data/${marker}/`,
      }),
    );
    await submit(
      input({ contact: `${marker}-2@example.test`, sourceUrl: `https://${marker}.org/` }),
    );
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker);
    }
    const [jobs] = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job`,
      'objects',
    );
    expect(jobs?.n).toBe(0);
    expect(testApp.fakes.outbound.calls).toEqual([]);
  });
});

describe('the /support record kind', () => {
  let f: RecordFixture;

  beforeEach(async () => {
    // The scope rules are kept per database handle for 30 seconds: start each case afresh.
    resetRecordContextCache();
    f = await insertRecordFixture(testApp.deps.db);
  });

  async function recordsOn(): Promise<void> {
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, {
      records: true,
      lists: { US: 'on' },
    });
  }

  function recordUrl(
    targetType: RecordTargetType,
    targetKey: string,
    measureSlug?: string,
  ): string {
    return (
      testApp.deps.env.PUBLIC_URL +
      itemUrl({
        targetType,
        targetKey,
        personSlug: f.member.slug,
        committeeFecId: null,
        issueId: f.issueId,
        measureSlug: measureSlug ?? null,
      })
    );
  }

  function first(): RecordFixture['measures'][number] {
    const measure = f.measures[0];
    if (measure === undefined) {
      throw new Error('no fixture measure');
    }
    return measure;
  }

  function voteKey(): string {
    return `${first().rollCallKey}|${f.member.key}`;
  }

  function voteUrl(): string {
    return recordUrl('member_vote', voteKey());
  }

  function recordInput(overrides: Partial<SupportItemInput> = {}): SupportItemInput {
    return input({ kind: 'record', itemUrl: voteUrl(), sourceUrl: CLERK_PAGE, ...overrides });
  }

  const itemError = {
    ok: false,
    field: 'itemUrl',
    errorKey: 'common:legalPages.fieldErrorItemUrl',
  };

  it('the record kind shows while records is on and is absent while it is off', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, {
      funding: false,
      records: false,
    });
    expect((await supportKindsShown(testApp.deps, testApp.deps.clock.now())).record).toBe(false);
    expect(await submit(recordInput())).toEqual(itemError);
    await recordsOn();
    expect(await supportKindsShown(testApp.deps, testApp.deps.clock.now())).toEqual({
      money: false,
      record: true,
    });
    expect(await requests()).toEqual([]);
  });

  it('a valid record request on a vote stores the request and the linked report and holds the vote', async () => {
    await recordsOn();
    const result = await submit(recordInput());
    expect(result).toMatchObject({ ok: true });
    const [request] = await requests();
    const [report] = await reports();
    expect(request).toMatchObject({
      kind: 'record',
      requester_name: 'Fixture Requester',
      requester_contact: 'requester@example.test',
      target_url: voteUrl(),
      statement: null,
      target_type: 'record_report',
      target_id: report?.['id'],
      status: 'open',
    });
    expect(result).toEqual({ ok: true, number: Number(request?.number) });
    expect(report).toMatchObject({
      channel: 'support_form',
      reporter_id: null,
      removal_request_id: request?.id,
      target_type: 'member_vote',
      target_key: voteKey(),
      person_id: f.member.id,
      source_url: CLERK_PAGE,
      source_host: 'clerk.house.gov',
      reason: 'wrong_value',
      note: null,
      status: 'open',
    });
    expect(await activeHolds()).toEqual([
      expect.objectContaining({
        report_id: report?.['id'],
        target_type: 'member_vote',
        target_key: voteKey(),
        placed_by: 'report',
      }),
    ]);
  });

  it('a request on a measure holds the measure', async () => {
    await recordsOn();
    const url = recordUrl('measure_label', first().key, first().slug);
    expect(await submit(recordInput({ itemUrl: url }))).toMatchObject({ ok: true });
    const [report] = await reports();
    expect(report).toMatchObject({ target_type: 'measure_label', target_key: first().key });
    expect(await activeHolds()).toEqual([
      expect.objectContaining({ target_type: 'measure_label', target_key: first().key }),
    ]);
  });

  it('a request on a claim queues and holds nothing', async () => {
    // A claim shows on a directed body only.
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, {
      records: true,
      lists: { US: 'on' },
      directions: ['US'],
    });
    const url = recordUrl('claim', f.claimKeys.member);
    expect(await submit(recordInput({ itemUrl: url }))).toMatchObject({ ok: true });
    const [report] = await reports();
    expect(report).toMatchObject({
      target_type: 'claim',
      target_key: f.claimKeys.member,
      reason: 'wrong_value',
      measure_id: null,
    });
    expect(await activeHolds()).toEqual([]);
  });

  it('a quote request holds the quote', async () => {
    await recordsOn();
    const url = recordUrl('person_quote', f.quoteKey);
    // A quote is disputed with a page of the person's own sites, the quote's page among them.
    const [quote] = await testApp.deps.db.execute<{ source_url: string }>(
      sql`select source_url from person_quotes where source_key = ${f.quoteKey}`,
      'objects',
    );
    const result = await submit(recordInput({ itemUrl: url, sourceUrl: quote?.source_url ?? '' }));
    expect(result).toMatchObject({ ok: true });
    const [report] = await reports();
    expect(report).toMatchObject({ target_type: 'person_quote', reason: 'not_theirs' });
    expect(await activeHolds()).toEqual([
      expect.objectContaining({ target_type: 'person_quote', target_key: f.quoteKey }),
    ]);
  });

  it('the due date follows the dispute clock', async () => {
    await recordsOn();
    const now = testApp.deps.clock.now();
    const ctx = await resolveRecordContext(testApp.deps, now);
    const target = await resolveTarget(testApp.deps.db, ctx, {
      targetType: 'member_vote',
      targetKey: voteKey(),
    });
    if (target === null) {
      throw new Error('the vote does not resolve');
    }
    const expected = await testApp.deps.db.transaction(async (tx) => {
      const prepared = await prepareReport(tx, {
        target,
        reason: 'wrong_value',
        sourceUrl: CLERK_PAGE,
        now,
      });
      if (!prepared.ok) {
        throw new Error('the report is refused');
      }
      return prepared.report;
    });
    await submit(recordInput());
    const [request] = await requests();
    const [report] = await reports();
    expect(new Date(request?.due_at ?? 0).getTime()).toBe(expected.dueAt.getTime());
    expect(new Date(String(report?.['due_at'])).getTime()).toBe(expected.dueAt.getTime());
    expect(expected.dueAt.getTime()).toBeGreaterThan(now.getTime());
  });

  it('an item link of a money row sent as a record request re-shows the form with the item error', async () => {
    await recordsOn();
    await turnFundingOn(testApp);
    expect(await submit(recordInput({ itemUrl: rowUrl(), sourceUrl: FEC_SOURCE }))).toEqual(
      itemError,
    );
    // And the other way round: a vote's link sent as a money request.
    expect(await submit(input({ itemUrl: voteUrl(), sourceUrl: CLERK_PAGE }))).toEqual(itemError);
    // A roll call this member did not vote on (the seventh measure reverses the family).
    const unvoted = f.measures[6]?.rollCallKey ?? '';
    const noVote = recordUrl('member_vote', `${unvoted}|${f.member.key}`);
    expect(await submit(recordInput({ itemUrl: noVote }))).toEqual(itemError);
    expect(await requests()).toEqual([]);
    expect(await reports()).toEqual([]);
  });

  it("a source off the body's hosts re-shows the form with the source error", async () => {
    await recordsOn();
    expect(await submit(recordInput({ sourceUrl: 'https://news.example.org/story' }))).toEqual({
      ok: false,
      field: 'sourceUrl',
      errorKey: 'errors:source_not_official',
    });
    expect(await submit(recordInput({ sourceUrl: 'http://clerk.house.gov/Votes' }))).toEqual({
      ok: false,
      field: 'sourceUrl',
      errorKey: 'common:legalPages.fieldErrorSourceUrl',
    });
    expect(await requests()).toEqual([]);
    expect(await activeHolds()).toEqual([]);
  });

  it('a measure rejected 10 days ago with the same page re-shows the form with the measure_recently_reviewed error', async () => {
    await recordsOn();
    const now = testApp.deps.clock.now();
    await insertRecordReport(testApp.deps.db, {
      targetType: 'measure_label',
      targetKey: first().key,
      targetId: first().id,
      measureId: first().id,
      sourceUrl: CLERK_PAGE,
      sourceHost: 'clerk.house.gov',
      status: 'rejected',
      resolution: null,
      decidedAt: new Date(now.getTime() - 10 * DAY_MS),
    });
    const before = await reports();
    const url = recordUrl('measure_label', first().key, first().slug);
    expect(await submit(recordInput({ itemUrl: url }))).toEqual({
      ok: false,
      field: 'sourceUrl',
      errorKey: 'errors:measure_recently_reviewed',
    });
    expect(await reports()).toEqual(before);
    expect(await requests()).toEqual([]);
    expect(await activeHolds()).toEqual([]);
  });

  it('ten money and record requests from one contact in 24 hours make the eleventh 429', async () => {
    await recordsOn();
    await earlierRequests('mixed-kinds@example.test', 20, (i) =>
      i % 2 === 0 ? 'money' : 'record',
    );
    expect(await submit(recordInput({ contact: 'mixed-kinds@example.test' }))).toEqual({
      ok: false,
      limited: true,
      retryAfterSeconds: (4 * HOUR_MS) / SECOND_MS,
    });
    expect(await reports()).toEqual([]);
  });

  it('contacts differing only in case share the limit', async () => {
    await recordsOn();
    await earlierRequests('Record.Case@Example.test', 20, () => 'record');
    expect(await submit(recordInput({ contact: 'record.case@example.TEST' }))).toMatchObject({
      ok: false,
      limited: true,
    });
    // Requests of the other kinds do not count.
    await earlierRequests('photo-sender@example.test', 20, () => 'record');
    await testApp.deps.db.execute(
      sql`update removal_requests set kind = 'photo'
          where requester_contact = 'photo-sender@example.test'`,
    );
    expect(await submit(recordInput({ contact: 'photo-sender@example.test' }))).toMatchObject({
      ok: true,
    });
  });

  it('no field value appears in a log line and no alert job is queued', async () => {
    await recordsOn();
    const marker = `fixture-marker-${newId()}`;
    await submit(
      recordInput({
        fullName: `Requester ${marker}`,
        contact: `${marker}@example.test`,
        description: `Description ${marker}`,
        sourceUrl: `https://clerk.house.gov/${marker}`,
      }),
    );
    await submit(
      recordInput({ contact: `${marker}-2@example.test`, sourceUrl: `https://${marker}.org/` }),
    );
    expect(await requests()).toHaveLength(1);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(marker);
    }
    const [jobs] = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job`,
      'objects',
    );
    expect(jobs?.n).toBe(0);
    expect(testApp.fakes.outbound.calls).toEqual([]);
  });
});

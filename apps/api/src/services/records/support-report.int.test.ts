import { newId } from '@citizenrun/shared';
import { disputeDue, itemUrl } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertWorkedExamples, turnFundingOn } from '../funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../funding/testing/worked-examples.ts';
import { createSupportMoneyRequest, supportMoneyKindShown } from './support-report.ts';
import type { SupportMoneyInput, SupportMoneyResult } from './support-report.ts';

// The `/support` form's money kind (E-WEB-31): the per-sender limit, the duplicate check, the item
// and the source, then the linked request, report and hold in one transaction.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const FEC_SOURCE = 'https://www.fec.gov/data/committee/C99000001/?cycle=2026';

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

function input(overrides: Partial<SupportMoneyInput> = {}): SupportMoneyInput {
  return {
    fullName: 'Fixture Requester',
    contact: 'requester@example.test',
    description: 'The amount on this row is not what the filing shows.',
    itemUrl: rowUrl(),
    sourceUrl: FEC_SOURCE,
    ...overrides,
  };
}

function submit(value: SupportMoneyInput): Promise<SupportMoneyResult> {
  const now = testApp.deps.clock.now();
  return testApp.deps.db.transaction((tx) =>
    createSupportMoneyRequest(tx, testApp.deps, value, now),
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

/** Ten money requests from `contact` received `hoursAgo` hours ago and later. */
async function earlierRequests(contact: string, oldestHoursAgo: number): Promise<void> {
  const now = testApp.deps.clock.now().getTime();
  for (let i = 0; i < 10; i += 1) {
    const received = new Date(now - (oldestHoursAgo - i) * HOUR_MS).toISOString();
    await testApp.deps.db.execute(
      sql`insert into removal_requests (id, kind, requester_name, requester_contact, target_url,
                                        description, status, received_at, due_at)
          values (${newId()}::uuid, 'money', 'Fixture Requester', ${contact},
                  ${`https://app.example.test/c/x/funding?row=${String(i)}`}, 'Fixture request',
                  'open', ${received}::timestamptz, ${received}::timestamptz)`,
    );
  }
}

describe('the /support money kind', () => {
  it('the money kind shows while funding is on', async () => {
    const now = testApp.deps.clock.now();
    expect(await supportMoneyKindShown(testApp.deps, now)).toBe(false);
    await turnFundingOn(testApp);
    expect(await supportMoneyKindShown(testApp.deps, testApp.deps.clock.now())).toBe(true);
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

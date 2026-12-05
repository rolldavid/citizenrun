import { insertRecordOverride, insertUser } from '@citizenrun/db/testing';
import { CorrectionsPageSchema, PersonMoneySchema } from '@citizenrun/shared';
import type { MoneyRow, PersonMoney } from '@citizenrun/shared';
import { fundingNoneKey, itemUrl, reasonsFor } from '@citizenrun/shared/record';
import type { MoneyTargetType } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertWorkedExamples, turnFundingOn } from '../funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../funding/testing/worked-examples.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache } from './context.ts';
import { createSupportMoneyRequest } from './support-report.ts';

// TEST-record-disputes, the public API half end to end (CTL-103, INV-82): a sourced dispute hides
// its item on the next request, a decision shows it again or corrects it at once, a hold never
// times out, and the switch closes every route. The admin's decisions are written here as the
// admin routes leave them; the admin half of the suite runs beside those routes. Nothing here
// fetches a cited link.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const FLAG_CACHE_MS = 30_000;
const FEC_SOURCE = 'https://www.fec.gov/data/committee/C99000001/?cycle=2026';
const CORRECTED_CENTS = 1_234_500;

let app: TestApp;
let w: WorkedExamples;

beforeEach(async () => {
  app = await createTestApp();
  const now = app.deps.clock.now();
  app.deps.clock.set(new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS));
  w = await insertWorkedExamples(app.deps.db);
  await turnFundingOn(app);
});

afterEach(() => {
  // No outbound fetch happens in any of it (INV-88).
  expect(app.fakes.outbound.calls).toEqual([]);
});

function gottheimerId(): string {
  return w.people.gottheimer.person.id;
}

async function funding(): Promise<PersonMoney> {
  const response = await app.request.get(`/v1/people/${gottheimerId()}/money`);
  expect(response.status).toBe(200);
  return PersonMoneySchema.parse(await response.json());
}

function rowsOf(money: PersonMoney): MoneyRow[] {
  return money.periods.flatMap((period) => period.groups.flatMap((group) => group.rows));
}

async function rowOf(key: string): Promise<MoneyRow | undefined> {
  return rowsOf(await funding()).find((row) => row.key === key);
}

/** Files a report as a reader a month old; the answer's report id. */
async function report(targetType: MoneyTargetType, targetKey: string): Promise<string> {
  const createdAt = new Date(app.deps.clock.now().getTime() - 30 * DAY_MS);
  const user = await insertUser(app.deps.db, { createdAt, onboardedAt: createdAt });
  const auth = await signIn(app.deps.db, user, 'bearer');
  const response = await app.request.post('/v1/record-reports', {
    auth,
    body: { targetType, targetKey, sourceUrl: FEC_SOURCE, reason: reasonsFor(targetType)[0] },
  });
  const text = await response.text();
  expect(response.status, text).toBe(201);
  return (JSON.parse(text) as { id: string }).id; // the 201 body of E-REC-05
}

/** The admin's decision on a report, as the decision route leaves it: closed, and its hold released. */
async function decide(reportId: string, status: 'upheld' | 'rejected'): Promise<void> {
  const now = app.deps.clock.now().toISOString();
  await app.deps.db.execute(
    sql`update record_reports set status = ${status}, decided_at = ${now}::timestamptz
        where id = ${reportId}::uuid`,
  );
  await app.deps.db.execute(
    sql`update record_holds set status = 'released', released_at = ${now}::timestamptz,
               release_reason = ${status}
        where report_id = ${reportId}::uuid and status = 'active'`,
  );
}

function directKey(): string {
  return w.rows.gottheimerDirect.sourceKey;
}

/** An active correction of the Gottheimer direct row to CORRECTED_CENTS. */
async function correct(reportId: string | null) {
  return insertRecordOverride(app.deps.db, {
    reportId,
    targetType: 'money_row',
    targetKey: directKey(),
    targetId: w.rows.gottheimerDirect.id,
    personId: gottheimerId(),
    action: 'set',
    value: { target_type: 'money_row', action: 'set', amount_net_cents: CORRECTED_CENTS, count: 2 },
    sourceUrl: FEC_SOURCE,
  });
}

describe('TEST-record-disputes', () => {
  it('a sourced report hides its row on the next request', async () => {
    const before = await rowOf(directKey());
    expect(before).toMatchObject({ underReview: false, amountCents: 1_000_000 });
    await report('money_row', directKey());
    const after = await rowOf(directKey());
    expect(after).toMatchObject({ underReview: true, amountCents: null, links: [] });
  });

  it('a report on a finance link turns every row it carries under review', async () => {
    await report('finance_link', w.people.gottheimer.link.sourceKey);
    const rows = rowsOf(await funding()).filter((row) =>
      ['direct', 'earmarked_through'].includes(row.channel),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row, row.key).toMatchObject({ underReview: true, amountCents: null, links: [] });
    }
  });

  it('a report on a none line reads under review', async () => {
    const key = fundingNoneKey(w.people.gottheimer.person.sourceKey, 'federal', 2026, 'ie_none');
    await report('funding_none', key);
    const period = (await funding()).periods.find((each) => each.cycle === 2026);
    expect(period?.ieNone?.template).toBe('money.under_review');
  });

  it('a rejection shows the row again', async () => {
    const reportId = await report('money_row', directKey());
    expect((await rowOf(directKey()))?.underReview).toBe(true);
    await decide(reportId, 'rejected');
    expect(await rowOf(directKey())).toMatchObject({
      underReview: false,
      amountCents: 1_000_000,
    });
  });

  it("an upheld correction shows the filing's figure at once and lists itself on corrections", async () => {
    const reportId = await report('money_row', directKey());
    await decide(reportId, 'upheld');
    await correct(reportId);
    expect(await rowOf(directKey())).toMatchObject({
      underReview: false,
      amountCents: CORRECTED_CENTS,
    });
    const response = await app.request.get('/v1/corrections');
    expect(response.status).toBe(200);
    const page = CorrectionsPageSchema.parse(await response.json());
    expect(page.items.filter((item) => item.kind === 'correction')).toHaveLength(1);
  });

  it('a same-day correction applies at once', async () => {
    await correct(null);
    expect((await rowOf(directKey()))?.amountCents).toBe(CORRECTED_CENTS);
  });

  it('a withdrawn correction restores the stored figure', async () => {
    const override = await correct(null);
    expect((await rowOf(directKey()))?.amountCents).toBe(CORRECTED_CENTS);
    await app.deps.db.execute(
      sql`update record_overrides set status = 'retired', retired_at = now(),
                 retire_reason = 'withdrawn'
          where id = ${override.id}::uuid`,
    );
    expect((await rowOf(directKey()))?.amountCents).toBe(1_000_000);
  });

  it('a hold never times out', async () => {
    await report('money_row', directKey());
    app.deps.clock.advance(30 * DAY_MS);
    resetRecordContextCache();
    expect(await rowOf(directKey())).toMatchObject({ underReview: true, amountCents: null });
  });

  it('a support request holds the row too', async () => {
    const url = `${app.deps.env.PUBLIC_URL}${itemUrl({
      targetType: 'money_row',
      targetKey: directKey(),
      personSlug: 'josh-gottheimer',
      committeeFecId: null,
    })}`;
    const now = app.deps.clock.now();
    const result = await app.deps.db.transaction((tx) =>
      createSupportMoneyRequest(
        tx,
        app.deps,
        {
          fullName: 'Fixture Requester',
          contact: 'requester@example.test',
          description: 'The amount is not what the filing shows.',
          itemUrl: url,
          sourceUrl: FEC_SOURCE,
        },
        now,
      ),
    );
    expect(result.ok).toBe(true);
    expect(await rowOf(directKey())).toMatchObject({ underReview: true, amountCents: null });
  });

  it('turning the switch off answers 404 on every funding and correction route and every record page within 30 seconds', async () => {
    const committee = w.committees.udp.fecCommitteeId ?? '';
    const reads = [
      `/v1/people/${gottheimerId()}/money`,
      `/v1/people/${gottheimerId()}/money/rows?cycle=2026&channel=direct&recipientKind=campaign`,
      `/v1/committees/${committee}`,
      '/v1/money/method',
      '/v1/corrections',
    ];
    const pages = [
      '/c/josh-gottheimer/funding',
      `/committees/${committee}`,
      '/how-we-count',
      '/corrections',
    ];
    for (const path of reads) {
      const response = await app.request.get(path);
      expect(response.status, path).toBe(200);
      await response.text();
    }
    for (const path of pages) {
      const response = await app.request.get(path, { client: null });
      expect(response.status, path).toBe(200);
      await response.text();
    }
    await app.deps.db.execute(sql`update app_flags set enabled = false where key = 'funding_on'`);
    resetRecordContextCache();
    app.deps.clock.advance(FLAG_CACHE_MS);
    for (const path of reads) {
      const response = await app.request.get(path);
      expect(response.status, path).toBe(404);
      expect(response.headers.get('cache-control'), path).toBe('no-store');
      await response.text();
    }
    for (const path of pages) {
      const response = await app.request.get(path, { client: null });
      expect(response.status, path).toBe(404);
      expect(await response.text(), path).not.toContain('os-page-data');
    }
    // A report on a money target is refused as a target that does not exist.
    const createdAt = new Date(app.deps.clock.now().getTime() - 30 * DAY_MS);
    const user = await insertUser(app.deps.db, { createdAt, onboardedAt: createdAt });
    const auth = await signIn(app.deps.db, user, 'bearer');
    const refused = await app.request.post('/v1/record-reports', {
      auth,
      body: {
        targetType: 'money_row',
        targetKey: directKey(),
        sourceUrl: FEC_SOURCE,
        reason: 'wrong_value',
      },
    });
    expect(refused.status).toBe(404);
  });
});

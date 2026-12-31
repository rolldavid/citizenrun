import { insertRecordHold, insertRecordOverride, insertUser } from '@citizenrun/db/testing';
import {
  CorrectionsPageSchema,
  MeasureDetailSchema,
  PersonMoneySchema,
  PersonRecordSchema,
  RecordVoteRowPageSchema,
} from '@citizenrun/shared';
import type {
  FamilyClaim,
  MoneyRow,
  PersonMoney,
  RecordTargetType,
  RecordVoteRow,
} from '@citizenrun/shared';
import {
  fundingNoneKey,
  itemUrl,
  memberVoteKey,
  personClaimsKey,
  reasonsFor,
} from '@citizenrun/shared/record';
import type { MoneyTargetType } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertWorkedExamples, turnFundingOn } from '../funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../funding/testing/worked-examples.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from './context.ts';
import { createSupportItemRequest, createSupportMoneyRequest } from './support-report.ts';
import { insertRecordFixture, turnRecordSwitches } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';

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
    const recordCtx = await resolveRecordContext(app.deps, now);
    const result = await app.deps.db.transaction((tx) =>
      createSupportMoneyRequest(
        tx,
        app.deps,
        recordCtx,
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
    await app.deps.db.execute(
      sql`update app_flags set enabled = false where key in ('funding_on', 'records_on')`,
    );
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

// TEST-record-disputes, the record half end to end (CTL-103, INV-82): on the shared record fixture
// (a `directed` House body with two members), a sourced report hides its item from every count on
// the next request, an active override applies at once, a hold never times out, and the switch
// closes every record route and page. Overrides and holds an admin decision or a split writes are
// written with the dispute tables' factories; the cases through the admin routes run beside them.

/** A roll-call page of the fixture body's official host. */
const CLERK_SOURCE = 'https://clerk.house.gov/Votes/2025101';

describe('TEST-record-disputes, the Record', () => {
  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(app.deps.db);
    await turnRecordSwitches(app.deps.db, app.deps.clock, {
      records: true,
      lists: { US: 'on' },
      directions: ['US'],
    });
    resetRecordContextCache();
  });

  function measure(index: number): RecordFixture['measures'][number] {
    const found = f.measures[index];
    if (found === undefined) {
      throw new Error('no such fixture measure');
    }
    return found;
  }

  /** Files a record report as a reader a month old; the answer's report id. */
  async function recordReport(targetType: RecordTargetType, targetKey: string): Promise<string> {
    const createdAt = new Date(app.deps.clock.now().getTime() - 30 * DAY_MS);
    const user = await insertUser(app.deps.db, { createdAt, onboardedAt: createdAt });
    const auth = await signIn(app.deps.db, user, 'bearer');
    const response = await app.request.post('/v1/record-reports', {
      auth,
      body: { targetType, targetKey, sourceUrl: CLERK_SOURCE, reason: reasonsFor(targetType)[0] },
    });
    const text = await response.text();
    expect(response.status, text).toBe(201);
    return (JSON.parse(text) as { id: string }).id; // the 201 body of E-REC-05
  }

  /** The person's one family line on the fixture issue (E-REC-01). */
  async function familyOf(personId: string): Promise<FamilyClaim> {
    const response = await app.request.get(`/v1/people/${personId}/record`);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const record = PersonRecordSchema.parse(JSON.parse(text));
    const family = record.topics.find((topic) => topic.issueId === f.issueId)?.families[0];
    if (family === undefined) {
      throw new Error('no family line on the fixture issue');
    }
    return family;
  }

  /** The person's vote row on one roll call (E-REC-02, the first page). */
  async function voteRow(personId: string, rollCallKey: string): Promise<RecordVoteRow> {
    const response = await app.request.get(`/v1/people/${personId}/record/${f.issueId}/votes`);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const row = RecordVoteRowPageSchema.parse(JSON.parse(text)).items.find(
      (item) => item.rollCallKey === rollCallKey,
    );
    if (row === undefined) {
      throw new Error('no such vote row');
    }
    return row;
  }

  function counts(family: FamilyClaim) {
    return {
      advances: family.advances,
      reverses: family.reverses,
      mCounted: family.mCounted,
      heldCount: family.heldCount,
      category: family.category,
    };
  }

  it("a sourced label report hides the measure from every member's counts on the next request", async () => {
    const m = measure(0);
    expect(counts(await familyOf(f.member.id))).toMatchObject({ mCounted: 6, heldCount: 0 });
    expect(counts(await familyOf(f.other.id))).toMatchObject({ mCounted: 6, heldCount: 0 });
    await recordReport('measure_label', m.key);
    // E-REC-01: the measure leaves both members' counts at once.
    expect(counts(await familyOf(f.member.id))).toMatchObject({
      mCounted: 5,
      advances: { for: 5, of: 5 },
      heldCount: 1,
    });
    expect(counts(await familyOf(f.other.id))).toMatchObject({ mCounted: 5, heldCount: 1 });
    // E-REC-02: each member's vote and the motion stay; the label reads under review.
    for (const [personId, option] of [
      [f.member.id, 'yes'],
      [f.other.id, 'yes'],
    ] as const) {
      const row = await voteRow(personId, m.rollCallKey);
      expect(row).toMatchObject({ option, label: null, underReview: true, motion: 'On passage' });
    }
    // E-REC-03: the quote and the effect are hidden.
    const response = await app.request.get(`/v1/measures/${m.slug}`);
    expect(response.status).toBe(200);
    const detail = MeasureDetailSchema.parse(await response.json());
    expect(detail.labels.length).toBeGreaterThan(0);
    for (const label of detail.labels) {
      expect(label).toMatchObject({ underReview: true, quote: null, effect: null });
    }
  });

  it("a vote report changes one member's counts only", async () => {
    const otherBefore = counts(await familyOf(f.other.id));
    await recordReport(
      'member_vote',
      memberVoteKey({ rollCallKey: measure(0).rollCallKey, personKey: f.member.key }),
    );
    expect(counts(await familyOf(f.member.id))).toMatchObject({ mCounted: 5, heldCount: 1 });
    expect(counts(await familyOf(f.other.id))).toEqual(otherBefore);
    expect(await voteRow(f.member.id, measure(0).rollCallKey)).toMatchObject({
      option: null,
      underReview: true,
    });
    expect((await voteRow(f.other.id, measure(0).rollCallKey)).underReview).toBe(false);
  });

  it('an active withdraw override keeps the measure out of every count and lists itself on corrections', async () => {
    const m = measure(0);
    const override = await insertRecordOverride(app.deps.db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
      action: 'withdraw',
      value: { target_type: 'measure_label', action: 'withdraw' },
      sourceUrl: CLERK_SOURCE,
    });
    // heldCount counts what holds and overrides take out (12c 3.3).
    expect(counts(await familyOf(f.member.id))).toMatchObject({ mCounted: 5, heldCount: 1 });
    expect(counts(await familyOf(f.other.id))).toMatchObject({ mCounted: 5, heldCount: 1 });
    const response = await app.request.get('/v1/corrections');
    expect(response.status).toBe(200);
    const page = CorrectionsPageSchema.parse(await response.json());
    expect(page.items.map((item) => item.id)).toContain(override.id);
  });

  it('an active member vote set override applies at once', async () => {
    const m = measure(0);
    const before = counts(await familyOf(f.member.id));
    expect(before.advances).toEqual({ for: 6, of: 6 });
    await insertRecordOverride(app.deps.db, {
      targetType: 'member_vote',
      targetKey: memberVoteKey({ rollCallKey: m.rollCallKey, personKey: f.member.key }),
      targetId: m.id,
      personId: f.member.id,
      measureId: m.id,
      action: 'set',
      value: { target_type: 'member_vote', action: 'set', option: 'no' },
      sourceUrl: CLERK_SOURCE,
    });
    expect((await familyOf(f.member.id)).advances).toEqual({ for: 5, of: 6 });
    expect((await voteRow(f.member.id, m.rollCallKey)).option).toBe('no');
  });

  it('a hold never times out', async () => {
    await recordReport('measure_label', measure(0).key);
    app.deps.clock.advance(30 * DAY_MS);
    resetRecordContextCache();
    expect(counts(await familyOf(f.member.id))).toMatchObject({ mCounted: 5, heldCount: 1 });
    expect((await voteRow(f.member.id, measure(0).rollCallKey)).underReview).toBe(true);
  });

  it('a support record request holds the vote too', async () => {
    const m = measure(0);
    const key = memberVoteKey({ rollCallKey: m.rollCallKey, personKey: f.member.key });
    const url = `${app.deps.env.PUBLIC_URL}${itemUrl({
      targetType: 'member_vote',
      targetKey: key,
      personSlug: f.member.slug,
      committeeFecId: null,
      issueId: f.issueId,
    })}`;
    const now = app.deps.clock.now();
    const recordCtx = await resolveRecordContext(app.deps, now);
    const result = await app.deps.db.transaction((tx) =>
      createSupportItemRequest(
        tx,
        app.deps,
        recordCtx,
        {
          kind: 'record',
          fullName: 'Fixture Requester',
          contact: 'requester@example.test',
          description: 'The vote is not what the roll call shows.',
          itemUrl: url,
          sourceUrl: CLERK_SOURCE,
        },
        now,
      ),
    );
    expect(result.ok).toBe(true);
    expect(await voteRow(f.member.id, m.rollCallKey)).toMatchObject({
      option: null,
      underReview: true,
    });
    expect(counts(await familyOf(f.member.id))).toMatchObject({ mCounted: 5, heldCount: 1 });
  });

  it('a person-wide claim hold puts every family under review', async () => {
    await insertRecordHold(app.deps.db, {
      targetType: 'claim',
      targetKey: personClaimsKey(f.member.key),
      targetId: f.member.id,
      personId: f.member.id,
      placedBy: 'split',
    });
    const family = await familyOf(f.member.id);
    expect(family.lines.map((line) => line.template)).toEqual(['record.under_review']);
    expect(family).toMatchObject({ mCounted: 0, category: null, sideRule: null });
    // The other member's line is untouched.
    expect((await familyOf(f.other.id)).mCounted).toBe(6);
  });

  it('turning records off answers 404 on every record route and record page within 30 seconds', async () => {
    const m = measure(0);
    const reads = [
      `/v1/people/${f.member.id}/record`,
      `/v1/people/${f.member.id}/record/${f.issueId}/votes`,
      `/v1/measures/${m.slug}`,
      `/v1/people/${f.member.id}/quotes`,
      '/v1/rubric',
      '/v1/records/coverage',
    ];
    const pages = [
      `/c/${f.member.slug}/record`,
      `/c/${f.member.slug}/record/${f.issueId}`,
      `/measures/${m.slug}`,
    ];
    for (const path of reads) {
      const response = await app.request.get(path);
      expect(response.status, path).toBe(200);
      await response.text();
    }
    await app.deps.db.execute(sql`update app_flags set enabled = false where key = 'records_on'`);
    app.deps.clock.advance(FLAG_CACHE_MS);
    resetRecordContextCache();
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
    // A report on a record target is refused as a target that does not exist.
    const createdAt = new Date(app.deps.clock.now().getTime() - 30 * DAY_MS);
    const user = await insertUser(app.deps.db, { createdAt, onboardedAt: createdAt });
    const auth = await signIn(app.deps.db, user, 'bearer');
    const refused = await app.request.post('/v1/record-reports', {
      auth,
      body: {
        targetType: 'measure_label',
        targetKey: m.key,
        sourceUrl: CLERK_SOURCE,
        reason: 'wrong_value',
      },
    });
    expect(refused.status).toBe(404);
  });

  it('no outbound fetch happens in any of it', async () => {
    await recordReport('measure_label', measure(0).key);
    await recordReport(
      'member_vote',
      memberVoteKey({ rollCallKey: measure(1).rollCallKey, personKey: f.member.key }),
    );
    await familyOf(f.member.id);
    await voteRow(f.member.id, measure(0).rollCallKey);
    expect(app.fakes.outbound.calls).toEqual([]);
  });
});

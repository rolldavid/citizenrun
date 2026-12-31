import { issues, powers } from '@citizenrun/db';
import {
  insertBlock,
  insertCandidacy,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
  insertOfficePower,
  insertOfficeholder,
  insertPerson,
  insertRateCounter,
  insertResult,
  insertUser,
  setOfficeIssues,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  CandidacyViewPageSchema,
  EASE_WEIGHTS,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  localDateTimeIn,
  OfficeDetailSchema,
  OfficeSummarySchema,
  scoreOffice,
} from '@citizenrun/shared';
import type { ErrorCode, OfficeDetail, OfficeScoringInput } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { asc, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { civicReadContextOf, loadOfficeSummaries } from '../../services/civic/loaders.ts';
import {
  insertCoveredCycle,
  insertFederalScope,
  turnFundingOff,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import {
  countDeclaredRunners,
  listDeclaredRunners,
} from '../../services/offices/declared-runners.ts';
import { loadOfficeDetail } from '../../services/offices/get-office.ts';
import { buildWinPathMoney } from '../../services/offices/win-path-money.ts';
import type * as WinPathMoney from '../../services/offices/win-path-money.ts';
import { buildWinPathRecord } from '../../services/offices/win-path-record.ts';
import type * as WinPathRecord from '../../services/offices/win-path-record.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// The win path's two builders, through the module seam: the real ones unless a test says otherwise.
vi.mock('../../services/offices/win-path-money.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof WinPathMoney>();
  return { ...actual, buildWinPathMoney: vi.fn(actual.buildWinPathMoney) };
});
vi.mock('../../services/offices/win-path-record.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof WinPathRecord>();
  return { ...actual, buildWinPathRecord: vi.fn(actual.buildWinPathRecord) };
});

afterEach(() => {
  vi.mocked(buildWinPathMoney).mockClear();
  vi.mocked(buildWinPathRecord).mockClear();
});

// E-OFF-01: TEST-api-OFF for GET /v1/offices/:idOrSlug. Every civic row is a factory row of ZZ.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ZONE = 'America/Chicago';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// civic_read: 600 a minute per signed-in user.
const CIVIC_PER_MINUTE = 600;
const PROOF = {
  source_url: 'https://example.test/fixture-proof',
  quote: 'Fixture quote.',
  confidence: 'medium',
  checked_at: '2026-01-01T08:00:00.000Z',
} as const;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Early in a minute, so a burst of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

/** The UTC date `days` days after the clock, as YYYY-MM-DD; offsets of 2 days or more stay clear of the zone. */
function day(days: number): string {
  return new Date(testApp.deps.clock.now().getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

type Place = {
  jurisdiction?: Parameters<typeof insertJurisdiction>[1];
  district?: Parameters<typeof insertDistrict>[1];
};

/** An office of a Chicago-zoned fixture city. */
async function cityOffice(overrides: Parameters<typeof insertOffice>[1] = {}, place: Place = {}) {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, {
    kind: 'city',
    name: 'Fixture City',
    timezone: ZONE,
    ...place.jurisdiction,
  });
  const district = await insertDistrict(db, {
    jurisdictionId: jurisdiction.id,
    level: 'local',
    ...place.district,
  });
  return insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
    ...overrides,
  });
}

/** An election of the office on `electionDay` with one track opening and closing on the given days. */
async function electionWithTrack(
  officeId: string,
  input: {
    electionDay: number;
    opensDay?: number;
    closesDay: number;
    closesTime?: string | null;
    kind?: 'primary' | 'general' | 'special';
  },
) {
  const { db } = testApp.deps;
  const election = await insertElection(db, {
    officeId,
    kind: input.kind ?? 'general',
    electionDate: day(input.electionDay),
  });
  await insertFilingTrack(db, {
    electionId: election.id,
    opensOn: day(input.opensDay ?? input.closesDay - 30),
    closesOn: day(input.closesDay),
    closesTime: input.closesTime ?? null,
  });
  return election;
}

async function signedIn(): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db);
  return { userId: user.id, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

function get(idOrSlug: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/offices/${idOrSlug}`, options);
}

async function detailOf(idOrSlug: string, options: TestRequestOptions = {}): Promise<OfficeDetail> {
  const response = await get(idOrSlug, options);
  expect(response.status).toBe(200);
  return OfficeDetailSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

async function issueIds(): Promise<string[]> {
  const rows = await testApp.deps.db
    .select({ id: issues.id })
    .from(issues)
    .orderBy(asc(issues.sort));
  return rows.map((row) => row.id);
}

function at<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) {
    throw new Error('The fixture list is too short.');
  }
  return value;
}

describe('GET /v1/offices/:idOrSlug', () => {
  it('ok', async () => {
    const office = await cityOffice();
    const response = await get(office.slug);
    expect(response.status).toBe(200);
    const detail = OfficeDetailSchema.parse(await response.json());
    expect(detail.id).toBe(office.id);
    expect(detail.officeTypeName.length).toBeGreaterThan(0);
  });

  it('rejects invalid input', async () => {
    const office = await cityOffice();
    const badIssue = await get(office.slug, { query: { issue: 'not-an-issue' } });
    const text = await expectEnvelope(badIssue, 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { issue: 'invalid_value' } } });
    const long = await get('a'.repeat(201));
    const longText = await expectEnvelope(long, 'invalid_request');
    expect(JSON.parse(longText)).toMatchObject({ error: { fields: { idOrSlug: 'too_long' } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await get('fixture-no-such-office'), 'not_found');
    await expectEnvelope(await get('a'.repeat(201)), 'invalid_request');
    await expectEnvelope(
      await get('fixture-no-such-office', { client: null }),
      'client_header_required',
    );
  });

  it('allows logged-out reads', async () => {
    const office = await cityOffice();
    const detail = await detailOf(office.slug);
    expect(detail.viewer).toEqual({
      following: false,
      bookmarked: false,
      running: false,
      declarationId: null,
    });
  });

  it('hides what the viewer may not see', async () => {
    const unknown = await expectEnvelope(await get('fixture-no-such-office'), 'not_found');
    const malformed = await expectEnvelope(
      await get(encodeURIComponent('Not A Slug!')),
      'not_found',
    );
    expect(unknown).toBe(malformed);
  });

  it('rate-limited', async () => {
    const office = await cityOffice();
    const { userId, auth } = await signedIn();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:civic:1m`,
      windowStart,
      count: CIVIC_PER_MINUTE,
    });
    const response = await get(office.slug, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it("logged out uses the office's strongest issue", async () => {
    const office = await cityOffice();
    const ids = await issueIds();
    const strongest = at(ids, 4);
    const other = at(ids, 1);
    await setOfficeIssues(testApp.deps.db, office.id, [
      { issueId: other, relevance: 1 },
      { issueId: strongest, relevance: 3 },
    ]);
    const response = await get(office.slug);
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
    const detail = OfficeDetailSchema.parse(await response.json());
    expect(detail.impactMode).toBe('single_issue');
    expect(detail.impactIssueId).toBe(strongest);
    expect(detail.impact).toBeNull();
    expect(detail.viewer.following).toBe(false);
    expect(detail.viewer.bookmarked).toBe(false);

    const chosen = await detailOf(office.slug, { query: { issue: other } });
    expect(chosen.impactIssueId).toBe(other);
    expect(chosen.headlineIssueId).toBe(other);

    const { auth } = await signedIn();
    const signedInResponse = await get(office.slug, { auth });
    expect(signedInResponse.status).toBe(200);
    expect(signedInResponse.headers.get('cache-control')).toBe('no-store');
  });

  it('id and slug give the same body', async () => {
    const office = await cityOffice({ payAnnualCents: 1_200_000 });
    expect(await detailOf(office.id)).toEqual(await detailOf(office.slug));
  });

  it("an unknown slug and 'not a slug' answer 404", async () => {
    await expectEnvelope(await get('fixture-no-such-office'), 'not_found');
    await expectEnvelope(await get(encodeURIComponent('not a slug')), 'not_found');
    await expectEnvelope(await get('00000000-0000-7000-8000-00000000ffff'), 'not_found');
  });

  it('a 201-character path answers 400', async () => {
    await expectEnvelope(await get('a'.repeat(201)), 'invalid_request');
  });

  it('a retired office answers 200 with retiredAt', async () => {
    const retiredAt = new Date('2026-01-02T03:04:05.000Z');
    const office = await cityOffice({ retiredAt });
    expect((await detailOf(office.slug)).retiredAt).toBe(retiredAt.toISOString());
  });

  it('a placeholder answers 200 with every act-on field null', async () => {
    const office = await cityOffice({ placeholder: true });
    const detail = await detailOf(office.slug);
    expect(detail.placeholder).toBe(true);
    for (const key of [
      'payAnnualCents',
      'payAmountCents',
      'hoursPerWeek',
      'filingFeeCents',
      'signaturesRequired',
      'whereToFile',
      'filingDeadline',
      'nextElection',
      'nextElectionDetail',
    ] as const) {
      expect(detail[key], key).toBeNull();
    }
    expect(detail.fieldMeta).toEqual({});
    expect(detail.filingStatus).toBe('no_election');
  });

  it('every act-on field is a value with its proof or null with none', async () => {
    const office = await cityOffice({
      payAnnualCents: 1_500_000,
      payKind: 'salary',
      payAmountCents: 1_500_000,
      payPeriod: 'year',
      hoursPerWeek: '10',
      filingFeeCents: 5_000,
      signaturesRequired: 50,
      whereToFile: 'Fixture City Clerk',
      fieldMeta: {
        pay_annual_cents: PROOF,
        pay_kind: PROOF,
        pay_amount_cents: PROOF,
        pay_period: PROOF,
        hours_per_week: PROOF,
        filing_fee_cents: PROOF,
        signatures_required: PROOF,
        where_to_file: PROOF,
        seats: PROOF,
      },
    });
    await electionWithTrack(office.id, { electionDay: 120, closesDay: 40 });
    const detail = await detailOf(office.slug);
    const values: Record<string, unknown> = { ...detail };
    for (const [key, meta] of Object.entries(detail.fieldMeta)) {
      expect(values[key], key).not.toBeNull();
      expect(meta?.confidence, key).toBeDefined();
    }
    for (const key of [
      'payAnnualCents',
      'payKind',
      'payAmountCents',
      'payPeriod',
      'hoursPerWeek',
      'filingFeeCents',
      'signaturesRequired',
      'whereToFile',
      'seats',
      'filingDeadline',
    ]) {
      if (values[key] !== null) {
        expect(Object.keys(detail.fieldMeta), key).toContain(key);
      }
    }
    expect(detail.fieldMeta.filingDeadline).toBeDefined();

    // A stored proof for a value that is not known is never sent.
    const unknownFee = await cityOffice({
      filingFeeCents: null,
      fieldMeta: { filing_fee_cents: PROOF },
    });
    expect((await detailOf(unknownFee.slug)).fieldMeta).not.toHaveProperty('filingFeeCents');
  });

  it('the closing time is sent only when sourced', async () => {
    const untimed = await cityOffice();
    await electionWithTrack(untimed.id, { electionDay: 120, closesDay: 40 });
    expect((await detailOf(untimed.slug)).filingDeadline).toEqual({
      date: day(40),
      time: null,
      timezone: ZONE,
    });

    const noon = await cityOffice();
    await electionWithTrack(noon.id, { electionDay: 120, closesDay: 40, closesTime: '12:00' });
    expect((await detailOf(noon.slug)).filingDeadline).toEqual({
      date: day(40),
      time: '12:00',
      timezone: ZONE,
    });

    const two = await cityOffice();
    const election = await electionWithTrack(two.id, {
      electionDay: 120,
      closesDay: 40,
      closesTime: '17:00',
    });
    await insertFilingTrack(testApp.deps.db, {
      electionId: election.id,
      track: 'independent',
      opensOn: day(10),
      closesOn: day(40),
      closesTime: null,
    });
    expect((await detailOf(two.slug)).filingDeadline?.time).toBe('17:00');
  });

  it('the next fileable election is found without a stored id', async () => {
    const office = await cityOffice();
    await electionWithTrack(office.id, { electionDay: 20, opensDay: -40, closesDay: -3 });
    const future = await electionWithTrack(office.id, {
      electionDay: 120,
      opensDay: -5,
      closesDay: 40,
    });
    const detail = await detailOf(office.slug);
    expect(detail.nextElection?.id).toBe(future.id);
    expect(detail.nextElectionDetail?.id).toBe(future.id);
    expect(detail.filingDeadline?.date).toBe(day(40));
    expect(detail.filingStatus).toBe(detail.nextElectionDetail?.filingStatus);
    expect(detail.filingStatus).not.toBe('closed');
  });

  it('a runoff is never chosen', async () => {
    const office = await cityOffice();
    await electionWithTrack(office.id, {
      kind: 'primary',
      electionDay: 30,
      opensDay: -40,
      closesDay: -2,
    });
    await insertElection(testApp.deps.db, {
      officeId: office.id,
      kind: 'primary_runoff',
      electionDate: day(60),
    });
    const general = await electionWithTrack(office.id, {
      electionDay: 150,
      opensDay: -5,
      closesDay: 80,
    });
    const detail = await detailOf(office.slug);
    expect(detail.nextElection?.id).toBe(general.id);
    expect(detail.nextElectionDetail?.id).toBe(general.id);
    expect(detail.filingDeadline?.date).toBe(day(80));
  });

  it('a conflict carries both values', async () => {
    const office = await cityOffice();
    const election = await insertElection(testApp.deps.db, {
      officeId: office.id,
      electionDate: day(120),
      deadlineConflict: [
        {
          track: 'nonpartisan',
          field: 'closes_on',
          computed: { value: day(40), rule_citation: 'Fixture Code 1-2' },
          scraped: {
            value: day(41),
            source_url: 'https://example.test/fixture-calendar',
            quote: 'Fixture calendar quote.',
            checked_at: '2026-01-03T10:00:00.000Z',
          },
        },
      ],
    });
    await insertFilingTrack(testApp.deps.db, {
      electionId: election.id,
      opensOn: day(-5),
      closesOn: day(40),
    });
    const detail = await detailOf(office.slug);
    expect(detail.nextElectionDetail?.deadlineConflict).toEqual([
      {
        track: 'nonpartisan',
        field: 'closes_on',
        computed: { value: day(40), ruleCitation: 'Fixture Code 1-2' },
        scraped: {
          value: day(41),
          sourceUrl: 'https://example.test/fixture-calendar',
          quote: 'Fixture calendar quote.',
          checkedAt: '2026-01-03T10:00:00.000Z',
        },
      },
    ]);
    // The office in short says no day that the two do not share, and hides no more than it.
    expect(detail.filingDeadline).toBeNull();
    expect(detail.fieldMeta.filingDeadline ?? null).toBeNull();
    expect(detail.filingOpens).toBe(day(-5));
    expect(detail.nextElection?.id).toBe(election.id);
    expect(detail.filingStatus).toBe('open');
  });

  it('board control', async () => {
    const board = await cityOffice({ seats: 3, bodySize: 7, seatsUpNext: 3, partisan: false });
    expect((await detailOf(board.slug)).boardControl).toEqual({
      seats: 3,
      bodySize: 7,
      seatsUpNext: 3,
      majority: 4,
      partySplit: null,
    });

    const partisan = await cityOffice({ seats: 4, bodySize: 7, seatsUpNext: 4, partisan: true });
    for (const party of ['democratic', 'democratic', 'republican', null]) {
      const person = await insertPerson(testApp.deps.db, { party });
      await insertOfficeholder(testApp.deps.db, { officeId: partisan.id, personId: person.id });
    }
    expect((await detailOf(partisan.slug)).boardControl?.partySplit).toEqual([
      { party: 'democratic', count: 2 },
      { party: 'republican', count: 1 },
      { party: null, count: 1 },
    ]);

    const single = await cityOffice();
    expect((await detailOf(single.slug)).boardControl).toBeNull();
  });

  it('negotiates daily pay while keeping the separate maximum, rank and unrelated proof', async () => {
    const office = await cityOffice({
      payKind: 'stipend',
      payPeriod: 'day',
      payAmountCents: 12500,
      payMaxCents: 15000,
      payMaxPeriod: 'day',
      hoursPerWeek: '5',
      fieldMeta: {
        pay_kind: PROOF,
        pay_amount_cents: PROOF,
        pay_period: PROOF,
        pay_max_cents: PROOF,
        pay_max_period: PROOF,
        hours_per_week: PROOF,
      },
    });
    const [old, current] = await Promise.all([
      detailOf(office.slug, { client: 'web/1.4.0' }),
      detailOf(office.slug, { client: 'web/1.4.0', headers: { 'X-OS-Pay-Period': 'day' } }),
    ]);
    expect(current).toMatchObject({ payKind: 'stipend', payPeriod: 'day', payAmountCents: 12500 });
    expect(old).toMatchObject({
      payKind: null,
      payPeriod: null,
      payAmountCents: null,
      payAnnualCents: null,
      termPayCents: null,
      effectiveHourlyCents: null,
      payMaxPeriod: 'day',
      payMaxCents: 15000,
      paySort: current.paySort,
      rankInputs: current.rankInputs,
    });
    for (const key of ['payKind', 'payPeriod', 'payAmountCents'] as const) {
      expect(old.fieldMeta[key]).toBeUndefined();
      expect(current.fieldMeta[key]).toBeDefined();
    }
    for (const key of ['payMaxCents', 'payMaxPeriod', 'hoursPerWeek'] as const) {
      expect(old.fieldMeta[key]).toBeDefined();
      expect(old.fieldMeta[key]).toEqual(current.fieldMeta[key]);
    }
  });

  it('term pay and hourly pay', async () => {
    const paid = await cityOffice({
      payAnnualCents: 5_294_100,
      termYears: '4',
      hoursPerWeek: '20',
    });
    const detail = await detailOf(paid.slug);
    expect(detail.termPayCents).toBe(21_176_400);
    expect(detail.effectiveHourlyCents).toBe(5_090);

    const perMeeting = await cityOffice({
      payKind: 'per_meeting',
      payAmountCents: 5_000,
      payPeriod: 'meeting',
      termYears: '4',
      hoursPerWeek: '5',
    });
    const meeting = await detailOf(perMeeting.slug);
    expect(meeting.termPayCents).toBeNull();
    expect(meeting.effectiveHourlyCents).toBeNull();
  });

  it('upcoming elections, results and holders are ordered and capped', async () => {
    const { db } = testApp.deps;
    const office = await cityOffice({}, { district: { population18: 10_000 } });
    await insertElection(db, { officeId: office.id, electionDate: day(-30) });
    const expected: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      const general = await insertElection(db, {
        officeId: office.id,
        kind: 'general',
        electionDate: day(10 + index * 10),
      });
      const primary = await insertElection(db, {
        officeId: office.id,
        kind: 'primary',
        electionDate: day(10 + index * 10),
      });
      expected.push(primary.id, general.id);
    }
    const resultIds: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      const result = await insertResult(db, {
        officeId: office.id,
        electionDate: day(-40 * (index + 1)),
        totalVotes: 100 * (index + 1),
      });
      resultIds.push(result.id);
    }
    const holderOld = await insertPerson(db, { name: 'Fixture Holder Old' });
    const holderUp = await insertPerson(db, { name: 'Fixture Holder Up' });
    const roster = await insertPerson(db, { name: 'Fixture Roster Director', rosterOnly: true });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: holderOld.id,
      seatUpNext: false,
      since: '2020-01-01',
    });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: roster.id,
      seatUpNext: null,
    });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: holderUp.id,
      seatUpNext: true,
      since: '2022-01-01',
    });

    const detail = await detailOf(office.slug);
    expect(detail.upcomingElections.map((election) => election.id)).toEqual(expected.slice(0, 10));
    expect(detail.results.map((result) => result.id)).toEqual(resultIds.slice(0, 10));
    expect(detail.results.map((result) => result.turnoutPct)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(detail.officeholders.map((holder) => holder.person.id)).toEqual([
      holderUp.id,
      holderOld.id,
      roster.id,
    ]);
    expect(detail.officeholders[2]?.person.rosterOnly).toBe(true);
  });

  it('powers list their issues', async () => {
    const { db } = testApp.deps;
    const office = await cityOffice();
    const linked = await db.execute<{ powerId: string }>(
      sql`select power_id as "powerId" from issue_powers group by power_id order by power_id limit 3`,
      'objects',
    );
    expect(linked).toHaveLength(3);
    const [strong, ...rest] = linked.map((row) => row.powerId);
    if (strong === undefined) {
      throw new Error('No power has an issue.');
    }
    await insertOfficePower(db, { officeId: office.id, powerId: strong, relevance: 3 });
    for (const powerId of rest) {
      await insertOfficePower(db, { officeId: office.id, powerId, relevance: 2 });
    }
    const byName = await db.execute<{ id: string }>(
      sql`select id from ${powers} where id = any(${sql.param(rest)}::text[]) order by name`,
      'objects',
    );
    const detail = await detailOf(office.slug);
    expect(detail.powers.map((power) => power.powerId)).toEqual([
      strong,
      ...byName.map((row) => row.id),
    ]);
    for (const power of detail.powers) {
      const expected = await db.execute<{ issueId: string }>(
        sql`select ip.issue_id as "issueId" from issue_powers ip
            join issues i on i.id = ip.issue_id
            where ip.power_id = ${power.powerId}
            order by i.sort`,
        'objects',
      );
      expect(power.issueIds).toEqual(expected.map((row) => row.issueId));
    }
  });

  it('a party seat filled by caucus has no election', async () => {
    const office = await cityOffice({
      officeTypeId: 'party-precinct-committee',
      partySelection: 'caucus',
      fieldMeta: { party_selection: PROOF },
    });
    const detail = await detailOf(office.slug);
    expect(detail.partySelection).toBe('caucus');
    expect(detail.filingStatus).toBe('no_election');
    expect(detail.fieldMeta.partySelection).toMatchObject({ confidence: 'medium' });
  });

  it('later keys have their empty forms', async () => {
    const office = await cityOffice();
    const detail = await detailOf(office.slug);
    expect(detail.headlineIssue).toBeNull();
    expect(detail.impactInputs).toEqual({
      issues: [],
      scale: null,
      pivot: null,
      termFactor: null,
      population: null,
      populationSource: null,
      label: null,
    });
    expect(detail.declaredRunners).toEqual([]);
    expect(detail.declaredRunnersCount).toBe(0);
    expect(detail.viewer.running).toBe(false);
    expect(detail.candidates).toEqual([]);
    expect(detail.candidatesCount).toBe(0);
  });

  it('the loader gives the same summary as the page', async () => {
    const office = await cityOffice({
      payAnnualCents: 2_400_000,
      hoursPerWeek: '15',
      fieldMeta: { pay_annual_cents: PROOF, hours_per_week: PROOF },
    });
    await electionWithTrack(office.id, { electionDay: 120, closesDay: 40 });
    const holder = await insertPerson(testApp.deps.db);
    await insertOfficeholder(testApp.deps.db, { officeId: office.id, personId: holder.id });
    const { userId, auth } = await signedIn();
    const detail = await detailOf(office.slug, { auth });
    const summaries = await loadOfficeSummaries(testApp.deps.db, {
      ids: [office.id],
      viewerId: userId,
      now: testApp.deps.clock.now(),
      ctx: civicReadContextOf(testApp.deps),
    });
    expect(OfficeSummarySchema.parse(detail)).toEqual(
      OfficeSummarySchema.parse(summaries.get(office.id)),
    );
  });
});

// E-OFF-01's score cases: the scores of the office page.
describe('GET /v1/offices/:idOrSlug candidates', () => {
  it('OfficeDetail holds at most 20 candidates and candidatesCount counts them all', async () => {
    const { db } = testApp.deps;
    const office = await cityOffice();
    const sooner = await insertElection(db, { officeId: office.id, electionDate: day(30) });
    const later = await insertElection(db, { officeId: office.id, electionDate: day(90) });
    const past = await insertElection(db, { officeId: office.id, electionDate: day(-30) });
    for (let n = 0; n < 12; n += 1) {
      await insertCandidacy(db, {
        electionId: later.id,
        status: n % 2 === 0 ? 'on_ballot' : 'committee_registered',
      });
      await insertCandidacy(db, {
        electionId: sooner.id,
        status: n % 3 === 0 ? 'filed' : 'qualified',
      });
    }
    // Neither a past election's candidacy nor a roster-only person is counted.
    await insertCandidacy(db, { electionId: past.id });
    const roster = await insertPerson(db, { rosterOnly: true });
    await insertCandidacy(db, { electionId: sooner.id, personId: roster.id });

    const detail = await detailOf(office.slug);
    expect(detail.candidatesCount).toBe(24);
    expect(detail.candidates).toHaveLength(20);
    // The first 20 of E-OFF-02's order.
    const response = await get(`${office.id}/candidates`, { query: { limit: '20' } });
    const listed = CandidacyViewPageSchema.parse(await response.json());
    expect(detail.candidates.map((item) => item.id)).toEqual(listed.items.map((item) => item.id));
    expect(detail.candidates.slice(0, 12).every((item) => item.electionId === sooner.id)).toBe(
      true,
    );
  });
});

describe('GET /v1/offices/:idOrSlug scores', () => {
  // S = 0.8, P = 1, T = 1, as J-score.offices would store them.
  const SCORED = { scale: '0.8', pivot: '1', termFactor: '1', ease: '50' } as const;
  const E3_CHECKED_AT = '2027-01-04T00:00:00.000Z';
  const E3_NOW = new Date('2027-11-15T18:00:00.000Z');

  function e3Proof(input: string): { sourceUrl: string; checkedAt: string } {
    return { sourceUrl: `https://example.test/fixture-${input}`, checkedAt: E3_CHECKED_AT };
  }

  function e3Result(
    electionDate: string,
    winnerVotes: number,
    totalVotes: number,
    marginVotes: number,
  ): OfficeScoringInput['results'][number] {
    return {
      id: `fixture-result-${electionDate}`,
      electionDate,
      kind: 'general',
      party: null,
      turnoutClass: 'odd_year_general',
      totalVotes,
      winnerVotes,
      marginVotes,
      contested: true,
      hadOpponent: true,
      certified: true,
      sourceUrl: `https://example.test/fixture-result-${electionDate}`,
      checkedAt: E3_CHECKED_AT,
    };
  }

  /** Fixture Office E3: a single-seat city council of 100,000 people, every Ease input known, 20 days to file. */
  const E3: OfficeScoringInput = {
    officeTypeId: 'city-council',
    partisan: false,
    placeholder: false,
    seats: 1,
    seatsKnown: true,
    bodySize: 1,
    seatsUpNext: 1,
    termYears: 4,
    vacantSeatsUpNext: 0,
    districtPopulation: 100_000,
    jurisdictionPopulation: null,
    population18: null,
    geometryQuality: 'exact',
    electorateKind: 'public',
    electorateCount: null,
    leanPoints: null,
    leanBasis: null,
    signaturesRequired: 500,
    filingFeeCents: 150_000,
    notarizationCents: null,
    requiredAdsCents: null,
    elections: [
      {
        id: 'g',
        electionDate: '2028-11-07',
        kind: 'general',
        party: null,
        filingOpens: '2027-11-01',
        filingDeadline: '2027-12-05',
        filingDeadlineTime: null,
        turnoutClass: 'presidential_general',
      },
    ],
    results: [e3Result('2027-11-02', 1_850, 3_700, 296), e3Result('2023-11-07', 1_700, 3_400, 0)],
    holders: [
      {
        personId: 'fixture-holder',
        since: '2020-01-06',
        until: null,
        seatUpNext: null,
        termLimited: false,
        notRunning: false,
        cashOnHandCents: 12_500_000,
        cashAsOf: '2027-09-30',
        cashSourceUrl: 'https://example.test/fixture-cash',
      },
    ],
    zone: 'America/Chicago',
    proofs: {
      signatures: e3Proof('signatures'),
      fee: e3Proof('fee'),
      vacancy: e3Proof('vacancy'),
      lean: e3Proof('lean'),
      population18: { checkedAt: E3_CHECKED_AT },
      deadline: e3Proof('deadline'),
    },
    state: 'ZZ',
    votesModels: null,
  };

  it('signed in with issues, impact equals the SQL', async () => {
    const ids = await issueIds();
    const starred = at(ids, 2);
    const other = at(ids, 6);
    const office = await cityOffice(SCORED);
    await setOfficeIssues(testApp.deps.db, office.id, [
      { issueId: starred, relevance: 3 },
      { issueId: other, relevance: 2 },
    ]);
    const { userId, auth } = await signedIn();
    await setUserIssues(testApp.deps.db, userId, [
      { issueId: other, starred: false },
      { issueId: starred, starred: true },
    ]);
    const detail = await detailOf(office.slug, { auth });
    // 100 × (1 − 0.1 × (1 − 0.7 × 2 ÷ 3)) × 0.8 = 75.73…, sent as 76; Opportunity 37.87…, sent as 38.
    expect(detail.impact).toBe(76);
    expect(detail.opportunity).toBe(38);
    expect(detail.impactMode).toBe('personal');
    expect(detail.impactIssueId).toBeNull();
    expect(detail.headlineIssueId).toBe(starred);
    // 100 × 0.9 × 3 ÷ 3 × 0.8 = 72.
    expect(detail.headlineIssue).toMatchObject({
      issueId: starred,
      a: 0.9,
      relevance: 3,
      impact: 72,
      impactLabel: 'high',
    });
    expect(detail.impactInputs).toEqual({
      issues: [
        { issueId: starred, starred: true, a: 0.9, relevance: 3, relevanceBasis: 'default' },
        { issueId: other, starred: false, a: 0.7, relevance: 2, relevanceBasis: 'default' },
      ],
      scale: 0.8,
      pivot: 1,
      termFactor: 1,
      population: null,
      populationSource: null,
      label: 'high',
    });
  });

  it('logged out, impact is the strongest issue at a = 0.9', async () => {
    const ids = await issueIds();
    const office = await cityOffice({ ...SCORED, termFactor: '1.25' });
    await setOfficeIssues(testApp.deps.db, office.id, [
      { issueId: at(ids, 1), relevance: 1 },
      { issueId: at(ids, 4), relevance: 2 },
    ]);
    const detail = await detailOf(office.slug);
    // round(min(100, 100 × 0.9 × 2 ÷ 3 × 0.8 × 1 × 1.25)) = 60; Opportunity 30.
    expect(detail.impactMode).toBe('single_issue');
    expect(detail.impactIssueId).toBe(at(ids, 4));
    expect(detail.impact).toBe(60);
    expect(detail.opportunity).toBe(30);
    expect(detail.headlineIssue).toMatchObject({ issueId: at(ids, 4), a: 0.9, impact: 60 });
    expect(detail.impactInputs.issues).toEqual([
      { issueId: at(ids, 4), starred: false, a: 0.9, relevance: 2, relevanceBasis: 'default' },
    ]);
  });

  it('?issue=<id> switches the issue', async () => {
    const ids = await issueIds();
    const office = await cityOffice({ ...SCORED, termFactor: '1.25' });
    await setOfficeIssues(testApp.deps.db, office.id, [
      { issueId: at(ids, 1), relevance: 1 },
      { issueId: at(ids, 4), relevance: 2 },
    ]);
    const chosen = await detailOf(office.slug, { query: { issue: at(ids, 1) } });
    // round(min(100, 100 × 0.9 × 1 ÷ 3 × 0.8 × 1 × 1.25)) = 30.
    expect(chosen.impactIssueId).toBe(at(ids, 1));
    expect(chosen.impact).toBe(30);
    expect(chosen.headlineIssue).toMatchObject({ issueId: at(ids, 1), relevance: 1, impact: 30 });
    // An issue the office does not touch: Impact 0 and no headline issue.
    const absent = await detailOf(office.slug, { query: { issue: at(ids, 9) } });
    expect(absent.impactIssueId).toBe(at(ids, 9));
    expect(absent.impact).toBe(0);
    expect(absent.headlineIssueId).toBeNull();
    expect(absent.headlineIssue).toBeNull();
    expect(absent.impactInputs.issues).toEqual([
      { issueId: at(ids, 9), starred: false, a: 0.9, relevance: 0, relevanceBasis: 'default' },
    ]);
  });

  it('ease inputs are the stored rows in camelCase', async () => {
    const scores = scoreOffice(E3, EASE_WEIGHTS, E3_NOW);
    const stored = scores.easeInputs;
    if (stored === null) {
      throw new Error('E3 has ease inputs.');
    }
    const office = await cityOffice({ easeInputs: stored });
    const detail = await detailOf(office.slug);
    expect(detail.easeInputs).toHaveLength(10);
    expect(detail.easeInputs).toEqual(
      stored.map((row) => ({
        key: row.key,
        value: row.value,
        known: row.known,
        sourceUrl: row.source_url,
        checkedAt: row.checked_at,
        contribution: row.contribution,
        note: row.note ?? null,
      })),
    );
    expect(detail.easeInputs?.some((row) => row.note === null)).toBe(true);
  });

  it('effort sends costCents', async () => {
    const { effort } = scoreOffice(E3, EASE_WEIGHTS, E3_NOW);
    const office = await cityOffice({ effort });
    const detail = await detailOf(office.slug);
    expect(detail.effort?.costCents).toBe(692_760);
    expect(detail.effort?.hours).toBe(1_151);
    expect(detail.effort?.assumptions).toHaveLength(6);
    expect(detail.effort?.assumptions).toEqual(effort?.assumptions);
    expect(detail.costToRunCents).toBe(692_760);
  });

  it('lean is approximate unless precinct', async () => {
    const county = await cityOffice({}, { district: { lean: '12.5', leanBasis: 'county' } });
    expect((await detailOf(county.slug)).lean).toEqual({
      points: 12.5,
      basis: 'county',
      approximate: true,
    });
    const precinct = await cityOffice({}, { district: { lean: '-4', leanBasis: 'precinct' } });
    expect((await detailOf(precinct.slug)).lean).toEqual({
      points: -4,
      basis: 'precinct',
      approximate: false,
    });
    const none = await cityOffice();
    expect((await detailOf(none.slug)).lean).toEqual({
      points: null,
      basis: null,
      approximate: false,
    });
  });

  it('votes basis follows votes_estimated', async () => {
    const estimate = await cityOffice({ votesToWin: 1_200, votesEstimated: true });
    expect((await detailOf(estimate.slug)).votesBasis).toBe('estimate');
    const results = await cityOffice({ votesToWin: 1_851, votesEstimated: false });
    expect((await detailOf(results.slug)).votesBasis).toBe('results');
    const none = await cityOffice();
    expect((await detailOf(none.slug)).votesBasis).toBeNull();
  });

  it('population and its source come from the district, else the jurisdiction', async () => {
    const proof = { ...PROOF, population_source: 'acs5' } as const;
    const district = await cityOffice(SCORED, {
      jurisdiction: {
        population: 2_700_000,
        fieldMeta: { population: { ...PROOF, population_source: 'census-gus' } },
      },
      district: { population: 52_000, fieldMeta: { population: proof } },
    });
    expect((await detailOf(district.slug)).impactInputs).toMatchObject({
      population: 52_000,
      populationSource: 'acs5',
    });
    const jurisdiction = await cityOffice(SCORED, {
      jurisdiction: {
        population: 2_700_000,
        fieldMeta: { population: { ...PROOF, population_source: 'census-gus' } },
      },
    });
    expect((await detailOf(jurisdiction.slug)).impactInputs).toMatchObject({
      population: 2_700_000,
      populationSource: 'census-gus',
    });
  });

  it('an unscored office sends not known scores', async () => {
    const ids = await issueIds();
    const office = await cityOffice();
    await setOfficeIssues(testApp.deps.db, office.id, [{ issueId: at(ids, 0), relevance: 3 }]);
    const { userId, auth } = await signedIn();
    await setUserIssues(testApp.deps.db, userId, [{ issueId: at(ids, 0), starred: true }]);
    for (const options of [{}, { auth }]) {
      const detail = await detailOf(office.slug, options);
      expect(detail).toMatchObject({
        impact: null,
        opportunity: null,
        ease: null,
        easeConfidence: null,
        costToRunCents: null,
        votesToWin: null,
        votesBasis: null,
        headlineIssue: null,
        easeInputs: null,
        effort: null,
        entrenched: null,
        decidedIn: null,
      });
      expect(detail.impactInputs).toMatchObject({
        scale: null,
        pivot: null,
        termFactor: null,
        label: null,
      });
    }
  });

  it("no response holds another user's issues", async () => {
    const ids = await issueIds();
    const office = await cityOffice(SCORED);
    await setOfficeIssues(
      testApp.deps.db,
      office.id,
      ids.slice(0, 6).map((issueId) => ({ issueId, relevance: 2 as const })),
    );
    // A's issues are the first three, B's the next two: no response to B or to no one holds A's.
    const a = await signedIn();
    await setUserIssues(testApp.deps.db, a.userId, [
      { issueId: at(ids, 0), starred: true },
      { issueId: at(ids, 1), starred: false },
      { issueId: at(ids, 2), starred: false },
    ]);
    const b = await signedIn();
    await setUserIssues(testApp.deps.db, b.userId, [
      { issueId: at(ids, 3), starred: false },
      { issueId: at(ids, 4), starred: true },
    ]);
    const own = await detailOf(office.slug, { auth: a.auth });
    expect(own.impactInputs.issues.map((issue) => issue.issueId)).toEqual(ids.slice(0, 3));
    const forB = await detailOf(office.slug, { auth: b.auth });
    expect(forB.impactInputs.issues).toEqual([
      { issueId: at(ids, 3), starred: false, a: 0.7, relevance: 2, relevanceBasis: 'default' },
      { issueId: at(ids, 4), starred: true, a: 0.9, relevance: 2, relevanceBasis: 'default' },
    ]);
    expect(forB.headlineIssueId).toBe(at(ids, 4));
    const loggedOut = await detailOf(office.slug);
    expect(loggedOut.impactInputs.issues).toHaveLength(1);
    expect(loggedOut.impactInputs.issues[0]?.starred).toBe(false);
    for (const detail of [forB, loggedOut]) {
      expect(
        detail.impactInputs.issues.some((issue) => issue.starred && issue.issueId === at(ids, 0)),
      ).toBe(false);
      expect(JSON.stringify(detail)).not.toContain(a.userId);
    }
  });
});

// E-OFF-01's Run keys: the public declared runners and their count, and the viewer's own
// declaration in viewer.running.
describe('GET /v1/offices/:idOrSlug declared runners', () => {
  /** A public, open declaration of a new user, announced `minutesAgo` before the clock. */
  async function listed(
    officeId: string,
    minutesAgo = 60,
    overrides: Parameters<typeof insertDeclaration>[1] = {},
  ) {
    const announcedAt = new Date(testApp.deps.clock.now().getTime() - minutesAgo * MINUTE_MS);
    return insertDeclaration(testApp.deps.db, {
      officeId,
      public: true,
      announcedAt,
      ...overrides,
    });
  }

  it('declared runners on the office page', async () => {
    const { db } = testApp.deps;
    const now = testApp.deps.clock.now();
    const office = await cityOffice();
    const shown = await listed(office.id);
    // 15 days before today in the office's zone.
    const today = localDateTimeIn(ZONE, now).date;
    const fifteenDaysPast = new Date(Date.parse(`${today}T00:00:00.000Z`) - 15 * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: day(120),
      filingDeadline: fifteenDaysPast,
    });
    const person = await insertPerson(db);
    const candidacy = await insertCandidacy(db, { electionId: election.id, personId: person.id });
    await listed(office.id, 50, { candidacyId: candidacy.id });
    await listed(office.id, 40, { hiddenAt: now });
    await listed(office.id, 30, { endedAt: now });
    await listed(office.id, 20, { electionId: election.id });
    const { auth } = await signedIn();
    for (const options of [{}, { auth }]) {
      const detail = await detailOf(office.slug, options);
      expect(detail.declaredRunners.map((runner) => runner.id)).toEqual([shown.id]);
      expect(detail.declaredRunnersCount).toBe(1);
      expect(detail.declaredRunners[0]).toMatchObject({
        user: { id: shown.userId },
        office: { id: office.id, slug: office.slug },
        declaredAt: shown.announcedAt?.toISOString(),
      });
    }
  });

  it("the viewer's private declaration", async () => {
    const office = await cityOffice();
    const { userId, auth } = await signedIn();
    const own = await insertDeclaration(testApp.deps.db, { userId, officeId: office.id });
    const response = await get(office.slug, { auth });
    expect(response.status).toBe(200);
    const text = await response.text();
    const detail = OfficeDetailSchema.parse(JSON.parse(text));
    expect(detail.viewer).toMatchObject({ running: true, declarationId: own.id });
    expect(detail.declaredRunners).toEqual([]);
    expect(detail.declaredRunnersCount).toBe(0);
    // The id appears once, as viewer.declarationId, and in no list.
    expect(text.split(own.id)).toHaveLength(2);
    const loggedOut = await get(office.slug);
    expect(await loggedOut.text()).not.toContain(own.id);
  });

  it('twenty on the page, all in the count', async () => {
    const office = await cityOffice();
    const rows = [];
    for (let index = 0; index < 25; index += 1) {
      rows.push(await listed(office.id, 100 - index));
    }
    const detail = await detailOf(office.slug);
    expect(detail.declaredRunners).toHaveLength(20);
    expect(detail.declaredRunners.map((runner) => runner.id)).toEqual(
      rows
        .map((row) => row.id)
        .reverse()
        .slice(0, 20),
    );
    expect(detail.declaredRunnersCount).toBe(25);
  });

  it('no private value in the office page', async () => {
    const { db } = testApp.deps;
    const ids = await issueIds();
    const office = await cityOffice();
    const mark = marker();
    const lower = mark.toLowerCase();
    const declarer = await insertUser(db);
    await setUserIssues(db, declarer.id, [
      { issueId: at(ids, 0), starred: true },
      { issueId: at(ids, 1), starred: false },
      { issueId: at(ids, 2), starred: false },
    ]);
    await listed(office.id, 60, {
      userId: declarer.id,
      ballotLine: `party:${lower}`,
      nameInAlerts: true,
      planState: {
        steps: { [`step_${lower}`]: { done: true, doneAt: '2026-01-01T00:00:00.000Z' } },
      },
    });
    const { auth } = await signedIn();
    for (const options of [{}, { auth }]) {
      const response = await get(office.slug, options);
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(OfficeDetailSchema.parse(JSON.parse(text)).declaredRunners).toHaveLength(1);
      for (const key of ['ballotLine', 'planState', 'nameInAlerts']) {
        expect(text).not.toContain(`"${key}"`);
      }
      expect(text).not.toContain(mark);
      expect(text).not.toContain(lower);
      // The office has no issues, so no issue id of the declarer's picks can appear.
      for (const issueId of ids.slice(0, 3)) {
        expect(text).not.toContain(`"${issueId}"`);
      }
    }
  });

  it('four more statements at most', async () => {
    const { db } = testApp.deps;
    const now = testApp.deps.clock.now();
    const none = await cityOffice();
    const one = await cityOffice();
    const many = await cityOffice();
    await listed(one.id);
    for (let index = 0; index < 25; index += 1) {
      await listed(many.id, 100 - index);
    }
    const runnerReads = async (officeId: string): Promise<number> => {
      testApp.resetStatementCount();
      await listDeclaredRunners(db, {
        officeId,
        viewerId: null,
        cursor: null,
        limit: 20,
        media: testApp.deps.storage.media,
        now,
      });
      await countDeclaredRunners(db, { officeId, viewerId: null, now });
      return testApp.statementCount();
    };
    // With none, the runner page and the count; with runners, the OfficeRef and the user
    // summaries join them.
    expect(await runnerReads(none.id)).toBe(2);
    expect(await runnerReads(one.id)).toBe(4);
    expect(await runnerReads(many.id)).toBe(4);
    // On the page: two more with runners than with none, the same for 1 and for 25. The first
    // request reads the record context, which the next ones take from its cache.
    await detailOf(none.slug);
    expect((await detailOf(none.slug)).declaredRunners).toHaveLength(0);
    const forNone = testApp.statementCount();
    expect((await detailOf(one.slug)).declaredRunners).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await detailOf(many.slug)).declaredRunners).toHaveLength(20);
    const forMany = testApp.statementCount();
    expect(forOne).toBe(forNone + 2);
    expect(forMany).toBe(forOne);
  });
});

describe('GET /v1/offices/:idOrSlug declared runners and blocks', () => {
  const DIRECTIONS = ['a blocks b', 'b blocks a'] as const;

  /** A public, open declaration of `userId` on the office, announced `minutesAgo` before the clock. */
  async function declared(officeId: string, userId: string, minutesAgo: number) {
    const announcedAt = new Date(testApp.deps.clock.now().getTime() - minutesAgo * MINUTE_MS);
    return insertDeclaration(testApp.deps.db, { officeId, userId, public: true, announcedAt });
  }

  function unblock(block: { blockerId: string; blockedId: string }) {
    return testApp.deps.db.execute(
      sql`delete from blocks where blocker_id = ${block.blockerId}::uuid and blocked_id = ${block.blockedId}::uuid`,
    );
  }

  /** Established active users A, B and C, each declared on a fresh office, and the block of `direction`. */
  async function world(direction: (typeof DIRECTIONS)[number]) {
    const { db } = testApp.deps;
    const office = await cityOffice();
    const a = await insertUser(db);
    const b = await insertUser(db);
    const c = await insertUser(db);
    const declarations = {
      a: (await declared(office.id, a.id, 30)).id,
      b: (await declared(office.id, b.id, 20)).id,
      c: (await declared(office.id, c.id, 10)).id,
    };
    const block =
      direction === 'a blocks b'
        ? { blockerId: a.id, blockedId: b.id }
        : { blockerId: b.id, blockedId: a.id };
    await insertBlock(db, block);
    return {
      office,
      ids: { a: a.id, b: b.id, c: c.id },
      declarations,
      block,
      as: {
        a: await signIn(db, a, 'bearer'),
        b: await signIn(db, b, 'bearer'),
        c: await signIn(db, c, 'bearer'),
      },
    };
  }

  function runnerIds(detail: OfficeDetail): string[] {
    return detail.declaredRunners.map((runner) => runner.id).sort();
  }

  it("a blocked pair is not among the other's declared runners", async () => {
    for (const direction of DIRECTIONS) {
      const w = await world(direction);
      for (const idOrSlug of [w.office.id, w.office.slug]) {
        const asA = await detailOf(idOrSlug, { auth: w.as.a });
        expect(runnerIds(asA), direction).toEqual([w.declarations.a, w.declarations.c].sort());
        expect(asA.declaredRunners.map((runner) => runner.user.id)).not.toContain(w.ids.b);
        expect(asA.declaredRunnersCount, direction).toBe(2);
        const asB = await detailOf(idOrSlug, { auth: w.as.b });
        expect(runnerIds(asB), direction).toEqual([w.declarations.b, w.declarations.c].sort());
        expect(asB.declaredRunners.map((runner) => runner.user.id)).not.toContain(w.ids.a);
        expect(asB.declaredRunnersCount, direction).toBe(2);
      }
    }
  });

  it('logged out and a third user see every declared runner', async () => {
    for (const direction of DIRECTIONS) {
      const w = await world(direction);
      const all = [w.declarations.a, w.declarations.b, w.declarations.c].sort();
      for (const options of [{}, { auth: w.as.c }]) {
        const detail = await detailOf(w.office.slug, options);
        expect(runnerIds(detail), direction).toEqual(all);
        expect(detail.declaredRunnersCount, direction).toBe(3);
      }
    }
  });

  it('the count follows the list past the page', async () => {
    for (const direction of DIRECTIONS) {
      const { db } = testApp.deps;
      const office = await cityOffice();
      const viewer = await insertUser(db);
      const declarers: string[] = [];
      for (let index = 0; index < 25; index += 1) {
        const user = await insertUser(db);
        declarers.push(user.id);
        await declared(office.id, user.id, 100 - index);
      }
      // One of the 25 and the viewer block each other; the newest declarer, so it is on page one.
      const other = declarers[24] ?? '';
      await insertBlock(
        db,
        direction === 'a blocks b'
          ? { blockerId: other, blockedId: viewer.id }
          : { blockerId: viewer.id, blockedId: other },
      );
      const auth = await signIn(db, viewer, 'bearer');
      const seen = await detailOf(office.slug, { auth });
      expect(seen.declaredRunners, direction).toHaveLength(20);
      expect(seen.declaredRunners.map((runner) => runner.user.id)).not.toContain(other);
      expect(seen.declaredRunnersCount, direction).toBe(24);
      const loggedOut = await detailOf(office.slug);
      expect(loggedOut.declaredRunners, direction).toHaveLength(20);
      expect(loggedOut.declaredRunners.map((runner) => runner.user.id)).toContain(other);
      expect(loggedOut.declaredRunnersCount, direction).toBe(25);
    }
  });

  it('after the unblock the runner is back', async () => {
    for (const direction of DIRECTIONS) {
      const w = await world(direction);
      expect((await detailOf(w.office.slug, { auth: w.as.a })).declaredRunnersCount).toBe(2);
      await unblock(w.block);
      const detail = await detailOf(w.office.slug, { auth: w.as.a });
      expect(runnerIds(detail), direction).toEqual(
        [w.declarations.a, w.declarations.b, w.declarations.c].sort(),
      );
      expect(detail.declaredRunnersCount, direction).toBe(3);
    }
  });
});

describe('GET /v1/offices/:idOrSlug funding pointer', () => {
  it('every listed person carries the pointer', async () => {
    const { db } = testApp.deps;
    const office = await insertOffice(db, { officeTypeId: 'us-house' });
    const election = await insertElection(db, { officeId: office.id, electionDate: day(60) });
    const holder = await insertPerson(db);
    await insertOfficeholder(db, { personId: holder.id, officeId: office.id });
    const candidates = [await insertPerson(db), await insertPerson(db)];
    for (const person of candidates) {
      await insertCandidacy(db, { personId: person.id, electionId: election.id });
    }
    for (const person of [holder, ...candidates]) {
      await insertCoveredCycle(db, { id: person.id, sourceKey: person.sourceKey });
    }
    await insertFederalScope(db);
    const pointers = (detail: OfficeDetail) => [
      ...detail.officeholders.map((h) => h.fundingPointer),
      ...detail.candidates.map((c) => c.fundingPointer),
    ];
    expect(pointers(await detailOf(office.slug))).toEqual([null, null, null]);
    await turnFundingOn(testApp);
    expect(pointers(await detailOf(office.slug))).toEqual([
      { cycle: 2026 },
      { cycle: 2026 },
      { cycle: 2026 },
    ]);
    // An office that is not federal carries no pointer.
    const city = await cityOffice();
    const cityHolder = await insertPerson(db);
    await insertOfficeholder(db, { personId: cityHolder.id, officeId: city.id });
    expect(pointers(await detailOf(city.slug))).toEqual([null]);
  });
});

describe('GET /v1/offices/:idOrSlug record pointer', () => {
  it('every listed person carries recordPointer beside fundingPointer', async () => {
    resetRecordContextCache();
    const f = await insertRecordFixture(testApp.deps.db);
    const pointers = (detail: OfficeDetail) => [
      ...detail.officeholders.map((h) => [h.person.id, h.recordPointer, h.fundingPointer] as const),
      ...detail.candidates.map((c) => [c.person.id, c.recordPointer, c.fundingPointer] as const),
    ];
    const byPerson = (detail: OfficeDetail) =>
      new Map(pointers(detail).map(([id, record]) => [id, record]));
    const off = pointers(await detailOf(f.officeSlug));
    expect(off).toHaveLength(3);
    expect(off.every(([, record, funding]) => record === null && funding === null)).toBe(true);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      records: true,
      directions: ['US'],
    });
    const on = byPerson(await detailOf(f.officeSlug));
    expect(on.get(f.member.id)).toEqual({ countedVotes: 6, issuesCounted: null });
    expect(on.get(f.other.id)).toEqual({ countedVotes: 6, issuesCounted: null });
    expect(on.get(f.candidate.id)).toBeNull();
    // A signed-in viewer's picks are counted; the picks themselves are never sent.
    const { userId, auth } = await signedIn();
    await setUserIssues(testApp.deps.db, userId, [{ issueId: f.issueId }]);
    const viewer = byPerson(await detailOf(f.officeSlug, { auth }));
    expect(viewer.get(f.member.id)).toEqual({ countedVotes: 6, issuesCounted: 1 });
  });

  it('a logged-out read keeps both pointers, as the public office page carries them (D-949)', async () => {
    resetRecordContextCache();
    const f = await insertRecordFixture(testApp.deps.db);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      records: true,
      directions: ['US'],
    });
    const detail = await detailOf(f.officeSlug);
    for (const holder of detail.officeholders) {
      expect(Object.keys(holder)).toEqual(
        expect.arrayContaining(['recordPointer', 'fundingPointer']),
      );
    }
    expect(detail.officeholders.map((h) => h.recordPointer)).toEqual([
      { countedVotes: 6, issuesCounted: null },
      { countedVotes: 6, issuesCounted: null },
    ]);
  });
});

describe('GET /v1/offices/:idOrSlug positions', () => {
  it('every holder and candidate carries positions, no-store when they are sent', async () => {
    resetRecordContextCache();
    const f = await insertRecordFixture(testApp.deps.db);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await turnFundingOff(testApp);
    const hidden = await get(f.officeSlug);
    expect(hidden.headers.get('cache-control')).toBe('private, no-cache');
    const off = OfficeDetailSchema.parse(await hidden.json());
    expect([...off.officeholders, ...off.candidates].map((item) => item.positions)).toEqual([
      null,
      null,
      null,
    ]);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      records: true,
      lists: { US: 'on' },
      directions: ['US'],
    });
    await setOfficeIssues(testApp.deps.db, f.officeId, [{ issueId: f.issueId, relevance: 3 }]);
    const shown = await get(f.officeSlug);
    expect(shown.headers.get('cache-control')).toBe('no-store');
    const detail = OfficeDetailSchema.parse(await shown.json());
    const byPerson = new Map(
      [...detail.officeholders, ...detail.candidates].map((item) => [
        item.person.id,
        item.positions?.map((entry) => [entry.issueId, entry.method]) ?? null,
      ]),
    );
    // Logged out, each row reads the office's impact issue; the candidate has nothing on it.
    expect(byPerson.get(f.member.id)).toEqual([[f.issueId, 'template']]);
    expect(byPerson.get(f.other.id)).toEqual([[f.issueId, 'template']]);
    expect(byPerson.get(f.candidate.id)).toEqual([]);
  });
});

describe('GET /v1/offices/:idOrSlug win path', () => {
  const NOT_SHOWN = new Set(['not_known', 'not_shown']);

  it('winPath is present for every office', async () => {
    const placeholder = await cityOffice({ placeholder: true });
    const bare = await cityOffice(
      {},
      { jurisdiction: { website: 'https://example.test/fixture-city' } },
    );
    for (const office of [placeholder, bare]) {
      const detail = await detailOf(office.slug);
      const { winPath } = detail;
      for (const part of [
        winPath.result,
        winPath.votes,
        winPath.money,
        winPath.record,
        winPath.ballot,
      ]) {
        expect(NOT_SHOWN.has(part.status)).toBe(true);
      }
      expect(detail.winLine.notKnown).toEqual(['result', 'votes', 'ballot']);
    }
    const bareDetail = await detailOf(bare.slug);
    expect(bareDetail.winPath.result.checkUrl).toBe('https://example.test/fixture-city');
    expect(bareDetail.winPath.ballot.checkUrl).toBe('https://example.test/fixture-city');
  });

  it('parts a, b and e come from the rows of the read', async () => {
    const { db } = testApp.deps;
    const office = await cityOffice({ votesToWin: 2200, votesEstimated: true });
    const election = await electionWithTrack(office.id, {
      electionDay: 120,
      opensDay: -5,
      closesDay: 20,
      closesTime: '12:00',
    });
    await db.execute(
      sql`update filing_tracks set fee_cents = 5000, signatures = 50 where election_id = ${election.id}::uuid`,
    );
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      totalVotes: 52000,
      marginVotes: 5400,
      contested: true,
      certified: true,
    });
    const { winPath } = await detailOf(office.slug);
    expect(winPath.result).toMatchObject({
      status: 'known',
      general: { marginVotes: 5400, marginPoints: 10.4 },
      retention: null,
    });
    expect(winPath.votes).toMatchObject({
      status: 'known',
      votesToWin: 2200,
      estimated: true,
      basis: 'estimate',
      electionDate: day(120),
    });
    expect(winPath.ballot).toMatchObject({
      status: 'known',
      electionDate: day(120),
      deadline: { date: day(20), time: '12:00', timezone: ZONE },
      filingStatus: 'open',
      feeCents: 5000,
      signatures: 50,
    });
  });

  it('the stubs leave money and record not_shown', async () => {
    const { db } = testApp.deps;
    await turnRecordSwitches(db, testApp.fakes.clock, { records: false });
    await turnFundingOff(testApp);
    const office = await cityOffice();
    const holder = await insertPerson(db, { name: 'Fixture Holder' });
    await insertOfficeholder(db, { officeId: office.id, personId: holder.id });
    const { auth } = await signedIn();
    for (const options of [{}, { auth }]) {
      const { winPath, winLine } = await detailOf(office.slug, options);
      expect(winPath.money).toEqual({
        status: 'not_shown',
        holders: [],
        benchmark: null,
        checkUrl: null,
      });
      expect(winPath.record).toEqual({
        status: 'not_shown',
        personId: null,
        name: null,
        topics: [],
        recordHref: null,
        checkUrl: null,
      });
      expect(winLine.money).toBeNull();
      expect(winLine.record).toBeNull();
    }
    // The builders were given the holder up next.
    const input = vi.mocked(buildWinPathMoney).mock.calls[0]?.[1];
    expect(input?.holdersUpNext).toEqual([
      {
        personId: holder.id,
        slug: holder.slug,
        name: 'Fixture Holder',
        cashOnHandCents: null,
        cashAsOf: null,
      },
    ]);
  });

  it('an office whose number of seats is not known has no holder up next but one whose seat is said to be', async () => {
    const { db } = testApp.deps;
    const office = await cityOffice({ seats: 1, bodySize: null, seatsKnown: false });
    const up = await insertPerson(db, { name: 'Fixture Up' });
    for (const personId of [(await insertPerson(db)).id, (await insertPerson(db)).id]) {
      await insertOfficeholder(db, { officeId: office.id, personId });
    }
    const upNextOf = async (): Promise<string[] | undefined> => {
      vi.mocked(buildWinPathMoney).mockClear();
      await detailOf(office.slug);
      return vi
        .mocked(buildWinPathMoney)
        .mock.calls[0]?.[1].holdersUpNext.map((holder) => holder.personId);
    };
    expect((await detailOf(office.slug)).seatsKnown).toBe(false);
    expect(await upNextOf()).toEqual([]);
    await insertOfficeholder(db, { officeId: office.id, personId: up.id, seatUpNext: true });
    expect(await upNextOf()).toEqual([up.id]);
    expect((await detailOf((await cityOffice()).slug)).seatsKnown).toBe(true);
  });

  it("sends the law's minimum with its proof beside a pay that is not known", async () => {
    const quote = 'The salary shall be not less than $30,000 a year.';
    const office = await cityOffice({
      payKind: null,
      payAmountCents: null,
      payPeriod: null,
      payAnnualCents: null,
      payMinCents: 3_000_000,
      payMinPeriod: 'year',
      payMinAnnualCents: 3_000_000,
      fieldMeta: {
        pay_min_cents: {
          source_url: 'https://code.example.test/pay',
          confidence: 'high',
          checked_at: '2026-11-01T00:00:00.000Z',
          quote,
        },
      },
    });
    const detail = await detailOf(office.slug);
    expect(detail).toMatchObject({
      payAnnualCents: null,
      payAmountCents: null,
      payMinCents: 3_000_000,
      payMinPeriod: 'year',
      payMinAnnualCents: 3_000_000,
      paySort: { cents: null, basis: null },
    });
    expect(detail.fieldMeta.payMinCents).toMatchObject({
      quote,
      sourceUrl: 'https://code.example.test/pay',
    });
  });

  it('no-store when a part is known', async () => {
    const office = await cityOffice();
    const logged = await get(office.slug);
    expect(logged.headers.get('cache-control')).toBe('private, no-cache');
    vi.mocked(buildWinPathMoney).mockResolvedValueOnce({
      status: 'known',
      holders: [],
      benchmark: null,
      checkUrl: null,
    });
    const money = await get(office.slug);
    expect(money.status).toBe(200);
    expect(money.headers.get('cache-control')).toBe('no-store');
    expect(OfficeDetailSchema.parse(await money.json()).winPath.money.status).toBe('known');
    vi.mocked(buildWinPathRecord).mockResolvedValueOnce({
      status: 'known',
      personId: null,
      name: null,
      topics: [],
      recordHref: null,
      checkUrl: null,
    });
    const record = await get(office.slug);
    expect(record.headers.get('cache-control')).toBe('no-store');
    // A not_known part keeps the logged-out header.
    vi.mocked(buildWinPathMoney).mockResolvedValueOnce({
      status: 'not_known',
      holders: [],
      benchmark: null,
      checkUrl: 'https://www.fec.gov/data/candidates/',
    });
    expect((await get(office.slug)).headers.get('cache-control')).toBe('private, no-cache');
  });

  it("the public page's win path equals the logged-out read", async () => {
    const { db } = testApp.deps;
    const office = await cityOffice({ votesToWin: 900, votesEstimated: false });
    const ids = await issueIds();
    await setOfficeIssues(db, office.id, [{ issueId: at(ids, 3), relevance: 3 }]);
    const holder = await insertPerson(db, { name: 'Fixture Holder' });
    await insertOfficeholder(db, { officeId: office.id, personId: holder.id });
    const now = testApp.deps.clock.now();
    const read = (publicPage: boolean) =>
      loadOfficeDetail(testApp.deps, {
        idOrSlug: office.slug,
        viewerId: null,
        singleIssueId: null,
        now,
        publicPage,
      });
    const loggedOut = await read(false);
    const publicPage = await read(true);
    expect(publicPage?.winPath).toEqual(loggedOut?.winPath);
    expect(publicPage?.winLine).toEqual(loggedOut?.winLine);
    // Both read part (d) on the office's impactIssueId.
    const calls = vi.mocked(buildWinPathRecord).mock.calls.map((call) => call[1]);
    expect(calls.map((call) => [call.publicPage, call.viewerIssueIds])).toEqual([
      [false, [at(ids, 3)]],
      [true, [at(ids, 3)]],
    ]);
  });

  it("a signed-in viewer's issues reach the record part, starred first", async () => {
    const { db } = testApp.deps;
    const office = await cityOffice();
    const ids = await issueIds();
    const { userId, auth } = await signedIn();
    await setUserIssues(db, userId, [
      { issueId: at(ids, 0), starred: false },
      { issueId: at(ids, 2), starred: true },
    ]);
    await detailOf(office.slug, { auth });
    expect(vi.mocked(buildWinPathRecord).mock.calls[0]?.[1].viewerIssueIds).toEqual([
      at(ids, 2),
      at(ids, 0),
    ]);
  });
});

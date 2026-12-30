import { randomUUID } from 'node:crypto';
import {
  candidacyFilings,
  districtRegistrations,
  electorContests,
  issues,
  offices,
  parties,
  people,
} from '@citizenrun/db';
import {
  insertBookmark,
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
  insertResult,
  insertUser,
  setOfficeIssues,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  CandidacyViewSchema,
  EASE_INPUT_KEYS,
  ElectionViewSchema,
  OfficeDetailSchema,
  OfficeSummarySchema,
  payFactor,
  PersonDetailSchema,
  PersonSummarySchema,
  ResultViewSchema,
} from '@citizenrun/shared';
import { civicPhotoKey } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { CandidacyStatus, OfficeWinLine } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { addNoVoteColumn } from '../../testing/no-vote-column.ts';
import { loadOfficeDetail } from '../offices/get-office.ts';
import { listMyBookmarks } from '../offices/list-my-bookmarks.ts';
import { buildWinLineMoney } from '../offices/win-path-money.ts';
import type * as WinPathMoney from '../offices/win-path-money.ts';
import { buildWinLineRecord } from '../offices/win-path-record.ts';
import type * as WinPathRecord from '../offices/win-path-record.ts';
import { loadPersonDetail } from '../people/get-person.ts';
import {
  civicReadContextOf,
  loadCandidacyViews,
  loadElectionViews,
  loadElectorContests,
  loadOfficeSummaries,
  loadPartyNames,
  loadPersonSummaries,
  loadResultViews,
  winLineNeedsNoStore,
} from './loaders.ts';
import { personSummaryRows } from './person-summary.ts';

// The win line's two builders, through the module seam: the real ones unless a test says otherwise.
vi.mock('../offices/win-path-money.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof WinPathMoney>();
  return { ...actual, buildWinLineMoney: vi.fn(actual.buildWinLineMoney) };
});
vi.mock('../offices/win-path-record.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof WinPathRecord>();
  return { ...actual, buildWinLineRecord: vi.fn(actual.buildWinLineRecord) };
});

afterEach(() => {
  vi.mocked(buildWinLineMoney).mockClear();
  vi.mocked(buildWinLineRecord).mockClear();
});

// Noon on 2027-03-05 in Chicago. Every civic row is a factory row of the fixture state ZZ.
const NOW = new Date('2027-03-05T18:00:00.000Z');
const ZONE = 'America/Chicago';

const PROOF = {
  source_url: 'https://example.test/fixture-pay',
  quote: 'Fixture pay quote.',
  confidence: 'medium',
  checked_at: '2027-02-01T08:00:00.000Z',
} as const;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

function ctx() {
  return civicReadContextOf(testApp.deps);
}

async function issueIds(): Promise<string[]> {
  const rows = await testApp.deps.db
    .select({ id: issues.id })
    .from(issues)
    .orderBy(asc(issues.sort));
  return rows.map((row) => row.id);
}

function at(list: readonly string[], index: number): string {
  const value = list[index];
  if (value === undefined) {
    throw new Error('The fixture list is too short.');
  }
  return value;
}

/** An office of a Chicago-zoned fixture city. */
async function chicagoOffice(overrides: Parameters<typeof insertOffice>[1] = {}) {
  const db = testApp.deps.db;
  const jurisdiction = await insertJurisdiction(db, {
    kind: 'city',
    name: 'Fixture City',
    timezone: ZONE,
    website: 'https://example.test/fixture-city',
  });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'local' });
  return insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
    ...overrides,
  });
}

/** An election closing on 2027-04-01 at noon through one track with the given proof. */
async function electionWithTrack(
  officeId: string,
  track: Parameters<typeof insertFilingTrack>[1] = {},
) {
  const db = testApp.deps.db;
  const election = await insertElection(db, {
    officeId,
    kind: 'general',
    electionDate: '2027-06-01',
  });
  await insertFilingTrack(db, {
    electionId: election.id,
    opensOn: '2027-03-01',
    closesOn: '2027-04-01',
    closesTime: '12:00',
    sourceUrl: 'https://example.test/fixture-calendar',
    quote: 'Fixture calendar quote.',
    confidence: 'high',
    checkedAt: new Date('2027-02-03T10:00:00.000Z'),
    ruleCitation: 'Fixture Code 10-1',
    ...track,
  });
  return election;
}

async function summaryOf(
  officeId: string,
  viewerId: string | null = null,
  singleIssueId?: string | null,
) {
  const summaries = await loadOfficeSummaries(testApp.deps.db, {
    ids: [officeId],
    viewerId,
    now: NOW,
    ctx: ctx(),
    ...(singleIssueId === undefined ? {} : { singleIssueId }),
  });
  const summary = summaries.get(officeId);
  if (summary === undefined) {
    throw new Error('The loader left the office out.');
  }
  return summary;
}

describe('loadOfficeSummaries', () => {
  it('office summaries map every key', async () => {
    const db = testApp.deps.db;
    const ids = await issueIds();
    const office = await chicagoOffice({
      payAnnualCents: 5294100,
      payKind: 'salary',
      payAmountCents: 5294100,
      payPeriod: 'year',
      hoursPerWeek: '20',
      filingFeeCents: 5000,
      signaturesRequired: 25,
      fieldMeta: { pay_annual_cents: PROOF },
    });
    await electionWithTrack(office.id);
    await setOfficeIssues(db, office.id, [{ issueId: at(ids, 0), relevance: 2 }]);
    const holder = await insertPerson(db, {
      photoKey: civicPhotoKey('b'.repeat(64)),
      photoWidth: 320,
      photoHeight: 400,
      photoCredit: 'Fixture Credit',
    });
    await insertOfficeholder(db, { officeId: office.id, personId: holder.id, since: '2023-01-02' });
    const summary = await summaryOf(office.id);
    expect(OfficeSummarySchema.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      id: office.id,
      jurisdiction: { name: 'Fixture City', kind: 'city', state: 'ZZ', timezone: ZONE },
      payAnnualCents: 5294100,
      hoursPerWeek: 20,
      filingFeeCents: 5000,
      signaturesRequired: 25,
      impact: null,
      opportunity: null,
      issues: [{ issueId: at(ids, 0), relevance: 2 }],
      featuredHolderSince: '2023-01-02',
      openSeat: null,
      retiredAt: null,
      endedOn: null,
      viewer: { following: false, bookmarked: false, running: false, declarationId: null },
    });
    expect(summary.outline?.svg).toEqual(expect.any(String));
    expect(summary.outline?.bbox).toHaveLength(4);
    expect(summary.featuredOfficeholder).toMatchObject({
      id: holder.id,
      photoCredit: 'Fixture Credit',
      photo: { kind: 'image', width: 320, height: 400, blurhash: null },
      rosterOnly: false,
      viewer: { following: false },
    });
  });

  it("the filing deadline is the next fileable election's", async () => {
    const office = await chicagoOffice();
    const election = await electionWithTrack(office.id);
    const summary = await summaryOf(office.id);
    expect(summary.nextElection).toEqual({
      id: election.id,
      electionDate: '2027-06-01',
      kind: 'general',
      party: null,
    });
    expect(summary.filingDeadline).toEqual({ date: '2027-04-01', time: '12:00', timezone: ZONE });
    expect(summary.filingStatus).toBe('open');
    // Checked a month before the read: past the 24 hours of an official page (D-945) and the lag (D-1119).
    expect(summary.fieldMeta.filingDeadline).toEqual({
      sourceUrl: 'https://example.test/fixture-calendar',
      quote: 'Fixture calendar quote.',
      confidence: 'high',
      checkedAt: '2027-02-03T10:00:00.000Z',
      ruleCitation: 'Fixture Code 10-1',
      asOf: '2027-02-03',
      stale: true,
      secondSourceUrl: null,
      conflict: null,
    });
  });

  it('a deadline checked two days ago is stale when its track is near, and not when it may lag', async () => {
    const checkedAt = new Date('2027-03-03T12:00:00.000Z');
    const staleOf = async (opensOn: string, closesOn: string, checked = checkedAt) => {
      const office = await chicagoOffice({
        filingFeeCents: 5000,
        fieldMeta: { filing_fee_cents: { ...PROOF, checked_at: checked.toISOString() } },
      });
      await electionWithTrack(office.id, { opensOn, closesOn, checkedAt: checked });
      const { fieldMeta } = await summaryOf(office.id);
      return [fieldMeta.filingDeadline?.stale, fieldMeta.filingFeeCents?.stale];
    };
    // The office's own value may lag either way (D-1119).
    expect(await staleOf('2027-03-20', '2027-04-04')).toEqual([true, false]);
    expect(await staleOf('2027-03-01', '2027-05-20')).toEqual([true, false]);
    expect(await staleOf('2027-04-20', '2027-05-20')).toEqual([false, false]);
    const today = new Date('2027-03-05T06:00:00.000Z');
    expect(await staleOf('2027-03-01', '2027-04-01', today)).toEqual([false, false]);
  });

  it("the headline track's own opening day decides, not an earlier one of another track", async () => {
    const office = await chicagoOffice();
    const checkedAt = new Date('2027-03-03T12:00:00.000Z');
    const election = await electionWithTrack(office.id, {
      track: 'independent',
      opensOn: '2027-04-20',
      closesOn: '2027-05-20',
      closesTime: '12:00',
      checkedAt,
    });
    await insertFilingTrack(testApp.deps.db, {
      electionId: election.id,
      track: 'write_in',
      opensOn: '2027-03-01',
      closesOn: '2027-05-20',
      closesTime: '17:00',
      checkedAt,
    });
    expect((await summaryOf(office.id)).fieldMeta.filingDeadline?.stale).toBe(false);
  });

  it('a headline track with no rule citation still gives fieldMeta.filingDeadline', async () => {
    const office = await chicagoOffice();
    await electionWithTrack(office.id, { ruleCitation: null });
    const summary = await summaryOf(office.id);
    expect(summary.fieldMeta.filingDeadline).toMatchObject({
      confidence: 'high',
      ruleCitation: null,
    });
  });

  it('an office whose elections are all past has no election', async () => {
    const office = await chicagoOffice();
    await insertElection(testApp.deps.db, {
      officeId: office.id,
      electionDate: '2026-11-03',
      filingDeadline: '2026-08-01',
    });
    const summary = await summaryOf(office.id);
    expect(summary).toMatchObject({
      nextElection: null,
      filingDeadline: null,
      filingStatus: 'no_election',
    });
    expect(summary.fieldMeta.filingDeadline).toBeUndefined();
  });

  it('an office whose only upcoming election has no deadline shows dates not known', async () => {
    const office = await chicagoOffice();
    const election = await insertElection(testApp.deps.db, {
      officeId: office.id,
      electionDate: '2027-11-02',
      filingDeadline: null,
    });
    const summary = await summaryOf(office.id);
    expect(summary.nextElection?.id).toBe(election.id);
    expect(summary.filingDeadline).toBeNull();
    expect(summary.filingStatus).toBe('dates_not_known');
    expect(summary.fieldMeta.filingDeadline).toBeUndefined();
  });

  it('sends the opening day, and is open without one only where the law sets none', async () => {
    const db = testApp.deps.db;
    const said = async (track: Parameters<typeof insertFilingTrack>[1]) => {
      const office = await chicagoOffice();
      const election = await electionWithTrack(office.id, track);
      const summary = await summaryOf(office.id);
      const views = await loadElectionViews(db, { ids: [election.id], now: NOW, ctx: ctx() });
      const view = views.get(election.id);
      // The summary and the election say the same of one window.
      expect(view?.filingStatus).toBe(summary.filingStatus);
      expect(view?.filingOpens).toBe(summary.filingOpens);
      return {
        opens: summary.filingOpens,
        status: summary.filingStatus,
        basis: view?.tracks[0]?.openingBasis,
      };
    };
    expect(await said({ opensOn: '2027-03-01' })).toEqual({
      opens: '2027-03-01',
      status: 'open',
      basis: null,
    });
    expect(await said({ opensOn: '2027-03-20' })).toEqual({
      opens: '2027-03-20',
      status: 'not_open_yet',
      basis: null,
    });
    expect(await said({ opensOn: null })).toEqual({
      opens: null,
      status: 'opens_not_known',
      basis: null,
    });
    expect(await said({ opensOn: null, openingBasis: 'not_set_by_law' })).toEqual({
      opens: null,
      status: 'open',
      basis: 'not_set_by_law',
    });
  });

  it('an office with an election to come and nothing to file for is closed', async () => {
    const office = await chicagoOffice();
    await insertElection(testApp.deps.db, {
      officeId: office.id,
      electionDate: '2027-06-01',
      filingDeadline: '2027-03-01',
    });
    const summary = await summaryOf(office.id);
    expect(summary).toMatchObject({ nextElection: null, filingStatus: 'closed' });
  });

  it('a disputed filing is closed only after the later day, on lists as on the page', async () => {
    const db = testApp.deps.db;
    const said = async (scraped: string, track = 'nonpartisan') => {
      const office = await chicagoOffice();
      const election = await electionWithTrack(office.id, {
        opensOn: null,
        openingBasis: 'not_set_by_law',
        closesOn: '2027-03-01',
      });
      await db.execute(
        sql`update elections set deadline_conflict = jsonb_build_array(jsonb_build_object(
              'track', ${track}::text, 'field', 'closes_on',
              'computed', jsonb_build_object('value', '2027-03-01', 'rule_citation', null),
              'scraped', jsonb_build_object('value', ${scraped}::text, 'source_url', null,
                                            'quote', null, 'checked_at', null)))
            where id = ${election.id}::uuid`,
      );
      const summary = await summaryOf(office.id);
      const view = (await loadElectionViews(db, { ids: [election.id], now: NOW, ctx: ctx() })).get(
        election.id,
      );
      expect(view?.filingStatus).toBe(summary.filingStatus);
      return { day: summary.filingDeadline, status: summary.filingStatus };
    };
    // The stored day has passed; a source gives one that has not.
    expect(await said('2027-03-20')).toEqual({ day: null, status: 'open' });
    expect(await said('2027-02-20')).toEqual({ day: null, status: 'closed' });
    // Sources that differ on another track leave the main day as it stands: it has passed.
    expect((await said('2027-03-20', 'write_in')).status).toBe('closed');
  });

  it('every non-null act-on value has its proof and every null one none', async () => {
    const office = await chicagoOffice({
      payAnnualCents: 1200000,
      hoursPerWeek: '10',
      filingFeeCents: null,
      fieldMeta: { pay_annual_cents: PROOF, filing_fee_cents: PROOF },
    });
    const summary = await summaryOf(office.id);
    expect(summary.fieldMeta).toEqual({
      payAnnualCents: {
        sourceUrl: PROOF.source_url,
        quote: PROOF.quote,
        confidence: 'medium',
        checkedAt: PROOF.checked_at,
        ruleCitation: null,
        asOf: '2027-02-01',
        stale: true,
        secondSourceUrl: null,
        conflict: null,
      },
    });
  });

  it('the pay maximum and its proof reach the summary', async () => {
    const statute = {
      source_url: 'https://example.test/fixture-statute',
      quote: 'Fixture statute quote.',
      confidence: 'medium',
      checked_at: '2027-03-04T08:00:00.000Z',
      conflict: [
        {
          value: '7500',
          source_url: 'https://example.test/fixture-agency-table',
          quote: 'Fixture agency quote.',
          checked_at: '2027-03-03T08:00:00.000Z',
        },
      ],
    } as const;
    const office = await chicagoOffice({
      payMaxCents: 10000,
      payMaxPeriod: 'meeting',
      payMaxAnnualCents: 240000,
      fieldMeta: {
        pay_max_cents: statute,
        pay_max_period: statute,
        pay_max_annual_cents: statute,
      },
    });
    const summary = await summaryOf(office.id);
    expect(OfficeSummarySchema.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      payMaxCents: 10000,
      payMaxPeriod: 'meeting',
      payMaxAnnualCents: 240000,
      payAnnualCents: null,
      payAmountCents: null,
      payPeriod: null,
    });
    const meta = {
      sourceUrl: statute.source_url,
      quote: statute.quote,
      confidence: 'medium',
      checkedAt: statute.checked_at,
      ruleCitation: null,
      asOf: '2027-03-04',
      stale: false,
      secondSourceUrl: null,
      conflict: [
        {
          value: '7500',
          sourceUrl: 'https://example.test/fixture-agency-table',
          checkedAt: '2027-03-03T08:00:00.000Z',
        },
      ],
    };
    // The summary carries the proof of the amount; the page carries all three.
    expect(summary.fieldMeta).toEqual({ payMaxCents: meta });
    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: office.id,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    expect(detail?.fieldMeta).toMatchObject({
      payMaxCents: meta,
      payMaxPeriod: meta,
      payMaxAnnualCents: meta,
    });
    // A maximum is never folded into pay or the pay derived from it.
    expect(detail).toMatchObject({ termPayCents: null, effectiveHourlyCents: null });
    const bare = await summaryOf(
      (await chicagoOffice({ fieldMeta: { pay_max_cents: statute } })).id,
    );
    expect(bare).toMatchObject({ payMaxCents: null, payMaxPeriod: null, payMaxAnnualCents: null });
    expect(bare.fieldMeta).toEqual({});
  });

  it("the pay minimum reaches the summary with the law's words, and is no pay", async () => {
    const statute = {
      source_url: 'https://example.test/fixture-statute',
      quote: 'Fixture words: the salary shall be not less than $30,000 a year.',
      confidence: 'high',
      checked_at: '2027-03-04T08:00:00.000Z',
    } as const;
    const office = await chicagoOffice({
      payMinCents: 3_000_000,
      payMinPeriod: 'year',
      payMinAnnualCents: 3_000_000,
      fieldMeta: { pay_min_cents: statute },
    });
    const summary = await summaryOf(office.id);
    expect(OfficeSummarySchema.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      payMinCents: 3_000_000,
      payMinPeriod: 'year',
      payMinAnnualCents: 3_000_000,
      payAnnualCents: null,
      payMaxCents: null,
      paySort: { cents: null, basis: null },
    });
    expect(Object.keys(summary.fieldMeta)).toEqual(['payMinCents']);
    expect(summary.fieldMeta.payMinCents).toMatchObject({
      sourceUrl: statute.source_url,
      quote: statute.quote,
    });
  });

  it('an invalid stored proof is dropped and logged', async () => {
    const office = await chicagoOffice({
      payAnnualCents: 1200000,
      fieldMeta: {
        pay_annual_cents: {
          source_url: PROOF.source_url,
          quote: PROOF.quote,
          checked_at: PROOF.checked_at,
        },
      },
    });
    const before = testApp.logs.length;
    const summary = await summaryOf(office.id);
    expect(summary.fieldMeta.payAnnualCents).toBeUndefined();
    const lines = testApp.logs
      .slice(before)
      .filter((line) => line.parsed.event === 'civic.field_meta_invalid');
    expect(lines).toHaveLength(1);
    const fields = Object.keys(lines[0]?.parsed ?? {}).filter(
      (key) => !['time', 'level', 'service', 'event'].includes(key),
    );
    expect(fields).toEqual(['column']);
    expect(lines[0]?.parsed).toMatchObject({ level: 'warn', column: 'pay_annual_cents' });
  });

  it('logged out uses the strongest issue', async () => {
    const db = testApp.deps.db;
    const ids = await issueIds();
    const office = await chicagoOffice();
    await setOfficeIssues(db, office.id, [
      { issueId: at(ids, 2), relevance: 3 },
      { issueId: at(ids, 1), relevance: 1 },
    ]);
    expect(await summaryOf(office.id)).toMatchObject({
      impactMode: 'single_issue',
      impactIssueId: at(ids, 2),
      headlineIssueId: at(ids, 2),
    });
    expect(await summaryOf(office.id, null, at(ids, 1))).toMatchObject({
      impactMode: 'single_issue',
      impactIssueId: at(ids, 1),
      headlineIssueId: at(ids, 1),
    });
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [{ issueId: at(ids, 1), starred: true }]);
    expect(await summaryOf(office.id, viewer.id)).toMatchObject({
      impactMode: 'personal',
      impactIssueId: null,
      headlineIssueId: at(ids, 1),
    });
  });

  it('a roster-only featured holder gives no featured officeholder', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const director = await insertPerson(db, { rosterOnly: true });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: director.id,
      since: '2022-01-03',
    });
    expect(await summaryOf(office.id)).toMatchObject({
      featuredOfficeholder: null,
      featuredHolderSince: null,
    });
  });

  it('overall is Opportunity times both factors, rounded', async () => {
    const db = testApp.deps.db;
    const ids = await issueIds();
    const viewer = await insertUser(db);
    await setUserIssues(db, viewer.id, [{ issueId: at(ids, 0), starred: true }]);
    // Impact 100 × (0.9 × 3 / 3) × 0.8 = 72 and Ease 84: Opportunity 60.48 (L-overall row R1).
    const scored = { scale: '0.8', pivot: '1', termFactor: '1', ease: '84', rankBase: '0.672' };
    const paid = await chicagoOffice({
      ...scored,
      payKind: 'salary',
      payAnnualCents: 17_400_000,
      paySortCents: 17_400_000,
      paySortBasis: 'annual',
      payFactor: String(payFactor({ cents: 17_400_000, basis: 'annual' })),
      relevanceBasis: 'quoted',
      confidenceFactor: '1',
    });
    // Pay not known (0.6) on the national default map (0.85): 60.48 × 0.51 = 30.8448.
    const unknownPay = await chicagoOffice({
      ...scored,
      payFactor: '0.6',
      relevanceBasis: 'default',
      confidenceFactor: '0.85',
    });
    // Scored before the rank columns were stored: no factor, so no overall.
    const notRescored = await chicagoOffice(scored);
    const noEase = await chicagoOffice({
      ...scored,
      ease: null,
      rankBase: null,
      payFactor: '0.6',
      confidenceFactor: '0.85',
    });
    for (const office of [paid, unknownPay, notRescored, noEase]) {
      await setOfficeIssues(db, office.id, [{ issueId: at(ids, 0), relevance: 3 }]);
    }
    const paidSummary = await summaryOf(paid.id, viewer.id);
    expect(OfficeSummarySchema.parse(paidSummary)).toEqual(paidSummary);
    // 60.48 × 0.9942954106857487 = 60.134986438274076.
    expect(paidSummary).toMatchObject({
      impact: 72,
      opportunity: 60,
      overall: 60,
      paySort: { cents: 17_400_000, basis: 'annual' },
    });
    expect(await summaryOf(unknownPay.id, viewer.id)).toMatchObject({
      opportunity: 60,
      overall: 31,
      paySort: { cents: null, basis: null },
    });
    expect(await summaryOf(notRescored.id, viewer.id)).toMatchObject({
      opportunity: 60,
      overall: null,
    });
    expect(await summaryOf(noEase.id, viewer.id)).toMatchObject({
      opportunity: null,
      overall: null,
    });
  });

  it('a retired office is returned with retiredAt set', async () => {
    const office = await chicagoOffice({ retiredAt: new Date('2027-01-01T00:00:00.000Z') });
    expect((await summaryOf(office.id)).retiredAt).toBe('2027-01-01T00:00:00.000Z');
  });

  it('the last result in words-free numbers', async () => {
    const db = testApp.deps.db;
    const won = await chicagoOffice();
    const result = await insertResult(db, {
      officeId: won.id,
      electionDate: '2024-11-05',
      totalVotes: 10000,
      winnerVotes: 5615,
      marginVotes: 1230,
      contested: true,
      certified: true,
      sourceUrl: 'https://example.test/fixture-results',
      checkedAt: new Date('2027-01-15T10:00:00.000Z'),
    });
    const summary = await summaryOf(won.id);
    expect(OfficeSummarySchema.parse(summary)).toEqual(summary);
    expect(summary.lastResult).toEqual({
      resultId: result.id,
      electionDate: '2024-11-05',
      totalVotes: 10000,
      winnerVotes: 5615,
      marginVotes: 1230,
      marginPoints: 12.3,
      contested: true,
      nobodyElseRan: false,
      certified: true,
      sourceUrl: 'https://example.test/fixture-results',
      checkedAt: '2027-01-15T10:00:00.000Z',
      // The fixture district has no registration count and no adult population.
      turnoutRate: null,
      turnoutBasis: null,
      turnoutDenominator: null,
      turnoutAsOf: null,
      turnoutPopulationYear: null,
      turnoutSourceUrl: null,
      turnoutConflict: null,
    });

    // Half a tenth of a point rounds away from zero: 125 of 10,000 is 1.25 points.
    const half = await chicagoOffice();
    await insertResult(db, { officeId: half.id, totalVotes: 10000, marginVotes: 125 });
    expect((await summaryOf(half.id)).lastResult?.marginPoints).toBe(1.3);

    const noVotes = await chicagoOffice();
    await insertResult(db, { officeId: noVotes.id, totalVotes: 0, marginVotes: 0 });
    expect((await summaryOf(noVotes.id)).lastResult).toMatchObject({
      totalVotes: null,
      marginVotes: null,
      marginPoints: null,
      turnoutRate: null,
    });

    const unknownTotal = await chicagoOffice();
    await insertResult(db, { officeId: unknownTotal.id, totalVotes: null, marginVotes: 40 });
    expect((await summaryOf(unknownTotal.id)).lastResult?.marginPoints).toBeNull();

    const unopposed = await chicagoOffice();
    await insertResult(db, {
      officeId: unopposed.id,
      totalVotes: 31250,
      winnerVotes: 31250,
      marginVotes: null,
      contested: false,
      certified: false,
    });
    expect((await summaryOf(unopposed.id)).lastResult).toMatchObject({
      marginVotes: null,
      marginPoints: null,
      contested: false,
      nobodyElseRan: true,
      certified: false,
      sourceUrl: null,
      checkedAt: null,
    });

    // One name listed, and votes for somebody who is not.
    const listed = await chicagoOffice();
    await insertResult(db, {
      officeId: listed.id,
      totalVotes: 1_000,
      winnerVotes: 940,
      marginVotes: null,
      contested: false,
      candidates: [{ name: 'Fixture One', party: null, votes: 940, winner: true }],
    });
    const alone = await summaryOf(listed.id);
    expect(alone.lastResult).toMatchObject({ contested: false, nobodyElseRan: false });
    expect(alone.winLine.result).toMatchObject({ kind: 'unopposed', nobodyElseRan: false });

    expect((await summaryOf((await chicagoOffice()).id)).lastResult).toBeNull();
  });

  it('lastResult says of a race with no votes on file only what its row bears out', async () => {
    const db = testApp.deps.db;
    const putBack = await addNoVoteColumn(db);
    try {
      const summaryWith = async (row: Parameters<typeof insertResult>[1], noVote?: object) => {
        const office = await chicagoOffice();
        const { id } = await insertResult(db, {
          officeId: office.id,
          electionDate: '2026-11-03',
          contested: false,
          certified: true,
          sourceUrl: 'https://clerk.example.test/fixture-declared',
          ...row,
        });
        if (noVote !== undefined) {
          await db.execute(
            sql`update results set no_vote = ${JSON.stringify(noVote)}::jsonb where id = ${id}::uuid`,
          );
        }
        const { lastResult, winLine } = OfficeSummarySchema.parse(await summaryOf(office.id));
        return {
          contested: lastResult?.contested,
          nobodyElseRan: lastResult?.nobodyElseRan,
          line: winLine.result,
        };
      };
      const one = (votes: number, winner: boolean, name = 'Fixture One') => ({
        candidates: [{ name, party: null, votes, winner }],
      });
      const nothing = { contested: null, nobodyElseRan: false, line: null };
      // Nobody is marked as the winner, the list is empty, or its one line is no name.
      expect(await summaryWith({ totalVotes: 0, winnerVotes: 0, ...one(0, false) })).toEqual(
        nothing,
      );
      expect(await summaryWith(one(0, false))).toEqual(nothing);
      expect(await summaryWith({ candidates: [] })).toEqual(nothing);
      expect(await summaryWith({ totalVotes: 900, winnerVotes: 900, candidates: [] })).toEqual(
        nothing,
      );
      expect(await summaryWith(one(0, true, '0'))).toEqual(nothing);
      expect(await summaryWith({})).toEqual(nothing);

      const listed = {
        contested: false,
        nobodyElseRan: false,
        line: { kind: 'unopposed', year: 2026, nobodyElseRan: false, certified: true },
      };
      // A winner without votes, and the names of a file whose totals are held back.
      expect(await summaryWith(one(0, true))).toEqual(listed);
      expect(await summaryWith(one(900, true))).toEqual(listed);

      // The law declared the winner.
      const law = { seats: 1, law: 'Fixture Election Code 10.515', law_url: null };
      expect(await summaryWith(one(0, true), law)).toEqual({
        contested: false,
        nobodyElseRan: true,
        line: { kind: 'unopposed', year: 2026, nobodyElseRan: true, certified: true },
      });
    } finally {
      await putBack();
    }
  });

  it('E-OFF-01 and a list page carry lastResult', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const result = await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      totalVotes: 52000,
      winnerVotes: 28700,
      marginVotes: 5400,
      contested: true,
      certified: true,
    });
    const expected = {
      resultId: result.id,
      electionDate: '2024-11-05',
      marginVotes: 5400,
      marginPoints: 10.4,
      contested: true,
      nobodyElseRan: false,
      certified: true,
    };
    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: office.slug,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    expect(detail).not.toBeNull();
    expect(OfficeDetailSchema.parse(detail).lastResult).toMatchObject(expected);
    // The page's results history and the card's last result are the same row.
    expect(detail?.results[0]?.id).toBe(result.id);

    const viewer = await insertUser(db);
    await insertBookmark(db, { userId: viewer.id, officeId: office.id });
    const page = await listMyBookmarks(testApp.deps, viewer.id, { limit: 20 }, NOW);
    expect(page.items).toHaveLength(1);
    expect(OfficeSummarySchema.parse(page.items[0]).lastResult).toMatchObject(expected);
  });
});

describe('turnout on the last result', () => {
  /** An office of a fixture district with the given adults, and a 2024 general of `totalVotes`. */
  async function officeWithTurnout(
    totalVotes: number | null,
    population18: number | null,
    marginVotes: number | null = null,
  ) {
    const db = testApp.deps.db;
    const district = await insertDistrict(db, {
      population18,
      fieldMeta: {
        population_18: {
          source_url: 'https://example.test/fixture-population',
          quote: 'Fixture population quote.',
          confidence: 'high',
          checked_at: '2025-01-10T08:00:00.000Z',
          population_year: 2023,
        },
      },
    });
    const office = await insertOffice(db, { districtId: district.id });
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      certified: true,
      totalVotes,
      marginVotes,
    });
    return { office, district };
  }

  async function insertRegistration(
    districtId: string,
    values: { asOf: string; registered: number; basis: 'state_statistics' | 'eavs' },
  ): Promise<void> {
    await testApp.deps.db.insert(districtRegistrations).values({
      id: randomUUID(),
      sourceKey: `fixture-district-${districtId}|${values.asOf}|${values.basis}`,
      districtId,
      asOf: values.asOf,
      registered: values.registered,
      basis: values.basis,
      sourceUrl: `https://example.test/fixture-registration-${values.basis}`,
      checkedAt: new Date('2025-01-10T08:00:00.000Z'),
    });
  }

  it('12,400 of 31,000 registered is 40.0', async () => {
    const { office, district } = await officeWithTurnout(12400, 50000);
    await insertRegistration(district.id, {
      asOf: '2024-10-15',
      registered: 31000,
      basis: 'state_statistics',
    });
    const summary = await summaryOf(office.id);
    expect(OfficeSummarySchema.parse(summary)).toEqual(summary);
    expect(summary.lastResult).toMatchObject({
      totalVotes: 12400,
      turnoutRate: 40,
      turnoutBasis: 'registered',
      turnoutDenominator: 31000,
      turnoutAsOf: '2024-10-15',
      turnoutPopulationYear: null,
      turnoutSourceUrl: 'https://example.test/fixture-registration-state_statistics',
      turnoutConflict: null,
    });
  });

  it('adults when no count is in the window, to one decimal rounded half away from zero', async () => {
    // 9,300 of 24,000 is 38.75%: 38.8.
    const { office, district } = await officeWithTurnout(9300, 24000);
    await insertRegistration(district.id, {
      asOf: '2024-07-01',
      registered: 15000,
      basis: 'eavs',
    });
    expect((await summaryOf(office.id)).lastResult).toMatchObject({
      turnoutRate: 38.8,
      turnoutBasis: 'adults',
      turnoutDenominator: 24000,
      turnoutAsOf: null,
      turnoutPopulationYear: 2023,
      turnoutSourceUrl: 'https://example.test/fixture-population',
      turnoutConflict: null,
    });
  });

  it('a conflicting count of the other basis is sent in camelCase', async () => {
    const { office, district } = await officeWithTurnout(12400, null);
    await insertRegistration(district.id, {
      asOf: '2024-10-15',
      registered: 31000,
      basis: 'state_statistics',
    });
    await insertRegistration(district.id, {
      asOf: '2024-10-12',
      registered: 32000,
      basis: 'eavs',
    });
    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: office.slug,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    const { lastResult, winLine } = OfficeDetailSchema.parse(detail);
    // The one line of a card has no room for the doubt, so it states no turnout.
    expect(winLine.turnout).toBeNull();
    expect(lastResult).toMatchObject({
      turnoutRate: null,
      turnoutDenominator: 31000,
      turnoutConflict: {
        registered: 32000,
        basis: 'eavs',
        asOf: '2024-10-12',
        sourceUrl: 'https://example.test/fixture-registration-eavs',
      },
    });
  });

  it('no exact share leaves in the answer or on the public page while two counts differ', async () => {
    const db = testApp.deps.db;
    const ease = (value: number) =>
      EASE_INPUT_KEYS.map((key) => ({
        key,
        value: key === 'turnout' ? value : null,
        known: key === 'turnout',
        source_url: null,
        checked_at: null,
        contribution: 0,
        ...(key === 'turnout' ? { note: 'turnout_registered' } : {}),
      }));
    // 7,700 of 31,000 is 24.84%; 6,151 of 33,000, a later vote to keep the holder, is 18.64%.
    const exact = [24.8, 24.84, 2484, 18.6, 18.64, 1864];
    const saysExact = (text: string): string[] =>
      text.match(/(?<![\d.,-])(?:24\.84?|2484|18\.64?|1864)(?![\d.,-])/gu) ?? [];

    /** Every number and every text of an answer that is an exact share, with where it stands. */
    const exactIn = (value: unknown, path = ''): string[] => {
      if (typeof value === 'number') {
        return exact.includes(value) ? [path] : [];
      }
      if (typeof value === 'string') {
        return saysExact(value).length > 0 ? [path] : [];
      }
      return typeof value === 'object' && value !== null
        ? Object.entries(value).flatMap(([key, each]) => exactIn(each, `${path}.${key}`))
        : [];
    };

    const read = async (withRetention: boolean, differ: boolean) => {
      const { office, district } = await officeWithTurnout(7700, null, 900);
      const add = (asOf: string, registered: number, second: number): Promise<unknown> =>
        Promise.all([
          insertRegistration(district.id, { asOf, registered, basis: 'state_statistics' }),
          ...(differ
            ? [insertRegistration(district.id, { asOf, registered: second, basis: 'eavs' })]
            : []),
        ]);
      await add('2024-10-15', 31000, 48000);
      if (withRetention) {
        await insertResult(db, {
          officeId: office.id,
          electionDate: '2026-11-03',
          kind: 'retention',
          totalVotes: 6151,
          yesVotes: 4000,
          noVotes: 2151,
          certified: true,
        });
        await add('2026-10-13', 33000, 40000);
      }
      await db
        .update(offices)
        .set({ easeInputs: ease(withRetention ? 1864 : 2484) })
        .where(eq(offices.id, office.id));
      const detail = OfficeDetailSchema.parse(
        await loadOfficeDetail(testApp.deps, {
          idOrSlug: office.slug,
          viewerId: null,
          singleIssueId: null,
          now: NOW,
        }),
      );
      const url = new URL(`/office/${office.slug}`, testApp.deps.env.PUBLIC_URL).toString();
      const response = await testApp.app.request(url, { headers: { 'x-real-ip': '198.51.100.7' } });
      expect(response.status).toBe(200);
      return { detail, html: await response.text() };
    };

    for (const withRetention of [false, true]) {
      // The sweep itself: with one count the exact share is there to find, in each of its places.
      const agreed = await read(withRetention, false);
      expect(exactIn(agreed.detail)).toEqual(
        expect.arrayContaining(['.winLine.turnout.rateBp', '.winPath.result.turnout.rateBp']),
      );
      expect(saysExact(agreed.html)).not.toEqual([]);

      const disputed = await read(withRetention, true);
      expect(exactIn(disputed.detail)).toEqual([]);
      expect(saysExact(disputed.html)).toEqual([]);
      expect(disputed.detail.lastResult?.turnoutConflict?.registered).toBe(48000);
      // The estimate of the votes to win may rest on an older result: a whole percent in any case.
      for (const { detail } of [agreed, disputed]) {
        expect(detail.rankInputs.turnout?.rateBp).toBe(withRetention ? 1900 : 2500);
      }
    }
  });

  it('total votes null gives a null rate; the denominator is still sent', async () => {
    const { office, district } = await officeWithTurnout(null, 50000);
    await insertRegistration(district.id, {
      asOf: '2024-10-15',
      registered: 31000,
      basis: 'state_statistics',
    });
    expect((await summaryOf(office.id)).lastResult).toMatchObject({
      totalVotes: null,
      turnoutRate: null,
      turnoutBasis: 'registered',
      turnoutDenominator: 31000,
    });
    // No count and no adults: no denominator and no rate.
    const unknown = await officeWithTurnout(12400, null);
    expect((await summaryOf(unknown.office.id)).lastResult).toMatchObject({
      turnoutRate: null,
      turnoutBasis: null,
      turnoutDenominator: null,
      turnoutSourceUrl: null,
    });
  });

  it('the results history keeps its adults-based whole percent', async () => {
    const { office, district } = await officeWithTurnout(12400, 50000);
    await insertRegistration(district.id, {
      asOf: '2024-10-15',
      registered: 31000,
      basis: 'state_statistics',
    });
    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: office.slug,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    expect(detail?.lastResult?.turnoutRate).toBe(40);
    // 12,400 of 50,000 adults is 24.8%, a whole 25 (D-532).
    expect(detail?.results[0]?.turnoutPct).toBe(25);
  });
});

describe('term end and its proof', () => {
  // The dataset's date agrees with the cited term-start rule (D-944), checked six hours before the read.
  const SINCE_PROOF = {
    source_url: 'https://example.test/fixture-roster',
    quote: 'Fixture roster quote.',
    confidence: 'high',
    checked_at: '2027-03-05T12:00:00.000Z',
    second_source_url: 'https://example.test/fixture-constitution',
  } as const;
  // The term end disagrees with a second source, checked two days before the read.
  const TERM_END_PROOF = {
    source_url: 'https://example.test/fixture-roster',
    quote: 'Fixture roster quote.',
    confidence: 'medium',
    checked_at: '2027-02-28T12:00:00.000Z',
    conflict: [
      {
        value: '2027-01-11',
        source_url: 'https://example.test/fixture-constitution',
        quote: 'Fixture constitution quote.',
        checked_at: '2027-03-03T11:00:00.000Z',
      },
    ],
  } as const;
  const SINCE_META = {
    sourceUrl: 'https://example.test/fixture-roster',
    quote: 'Fixture roster quote.',
    confidence: 'high',
    checkedAt: '2027-03-05T12:00:00.000Z',
    ruleCitation: null,
    asOf: '2027-03-05',
    stale: false,
    secondSourceUrl: 'https://example.test/fixture-constitution',
    conflict: null,
  };
  const TERM_END_META = {
    sourceUrl: 'https://example.test/fixture-roster',
    quote: 'Fixture roster quote.',
    confidence: 'medium',
    checkedAt: '2027-02-28T12:00:00.000Z',
    ruleCitation: null,
    asOf: '2027-02-28',
    stale: true,
    secondSourceUrl: null,
    conflict: [
      {
        value: '2027-01-11',
        sourceUrl: 'https://example.test/fixture-constitution',
        checkedAt: '2027-03-03T11:00:00.000Z',
      },
    ],
  };

  it('officeholders carry termEnd and the proof of since and termEnd', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const holder = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: holder.id,
      since: '2023-01-02',
      termEnd: '2027-01-04',
      fieldMeta: { since: SINCE_PROOF, term_end: TERM_END_PROOF },
    });
    const summary = await summaryOf(office.id);
    expect(OfficeSummarySchema.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      featuredHolderSince: '2023-01-02',
      featuredHolderTermEnd: '2027-01-04',
      featuredHolderTermEndedOn: null,
    });
    expect(summary.fieldMeta).toEqual({
      featuredHolderSince: SINCE_META,
      featuredHolderTermEnd: TERM_END_META,
    });

    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: office.slug,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    const [sitting] = OfficeDetailSchema.parse(detail).officeholders;
    expect(sitting).toMatchObject({
      since: '2023-01-02',
      termEnd: '2027-01-04',
      fieldMeta: { since: SINCE_META, termEnd: TERM_END_META },
    });

    const person = await loadPersonDetail(testApp.deps, {
      idOrSlug: holder.id,
      viewerId: null,
      now: NOW,
    });
    expect(person?.seats).toMatchObject([
      { since: '2023-01-02', until: null, termEnd: '2027-01-04', current: true },
    ]);
  });

  it('a holder with no dates has no term end and no proof', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    // A proof stored for a date that is not known is never sent.
    await insertOfficeholder(db, {
      officeId: office.id,
      since: null,
      termEnd: null,
      fieldMeta: { term_end: TERM_END_PROOF },
    });
    const summary = await summaryOf(office.id);
    expect(summary).toMatchObject({ featuredHolderSince: null, featuredHolderTermEnd: null });
    expect(summary.fieldMeta).toEqual({});
    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: office.slug,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    expect(detail?.officeholders[0]).toMatchObject({ since: null, termEnd: null, fieldMeta: {} });
  });

  it('a roster-only featured holder sends no term end', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const director = await insertPerson(db, { rosterOnly: true });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: director.id,
      since: '2023-01-02',
      termEnd: '2027-01-04',
      fieldMeta: { since: SINCE_PROOF, term_end: TERM_END_PROOF },
    });
    const summary = await summaryOf(office.id);
    expect(summary).toMatchObject({
      featuredOfficeholder: null,
      featuredHolderSince: null,
      featuredHolderTermEnd: null,
      featuredHolderTermEndedOn: null,
    });
    expect(summary.fieldMeta).toEqual({});
  });
});

describe('retention results', () => {
  it('a retention result carries yes, no, yesPct and retained', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const retention = await insertResult(db, {
      officeId: office.id,
      kind: 'retention',
      electionDate: '2026-11-03',
      totalVotes: 30000,
      yesVotes: 20000,
      noVotes: 10000,
      retained: true,
      winnerVotes: null,
      marginVotes: null,
      contested: null,
      candidates: null,
      certified: true,
    });
    const general = await insertResult(db, { officeId: office.id, electionDate: '2024-11-05' });
    const views = await loadResultViews(db, { ids: [retention.id, general.id], log: ctx().log });
    const view = ResultViewSchema.parse(views.get(retention.id));
    expect(view).toMatchObject({
      kind: 'retention',
      totalVotes: 30000,
      winnerVotes: null,
      marginVotes: null,
      contested: null,
      candidates: null,
      // 100 x 20,000 / 30,000 = 66.666..., one decimal (L-rounding).
      retention: { yesVotes: 20000, noVotes: 10000, yesPct: 66.7, retained: true },
    });
    expect(ResultViewSchema.parse(views.get(general.id)).retention).toBeNull();
  });

  it('yesPct is null when the sum is 0', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const none = await insertResult(db, {
      officeId: office.id,
      kind: 'retention',
      electionDate: '2026-11-03',
      totalVotes: 0,
      yesVotes: 0,
      noVotes: 0,
      retained: null,
      winnerVotes: null,
      marginVotes: null,
      contested: null,
      candidates: null,
    });
    const unknown = await insertResult(db, {
      officeId: office.id,
      kind: 'retention',
      electionDate: '2022-11-08',
      totalVotes: null,
      yesVotes: 4000,
      noVotes: null,
      retained: null,
      winnerVotes: null,
      marginVotes: null,
      contested: null,
      candidates: null,
    });
    const views = await loadResultViews(db, { ids: [none.id, unknown.id], log: ctx().log });
    expect(ResultViewSchema.parse(views.get(none.id)).retention).toEqual({
      yesVotes: 0,
      noVotes: 0,
      yesPct: null,
      retained: null,
    });
    expect(ResultViewSchema.parse(views.get(unknown.id)).retention).toEqual({
      yesVotes: 4000,
      noVotes: null,
      yesPct: null,
      retained: null,
    });
  });
});

describe('person summaries', () => {
  /** A chain of `merges` merged people ending at a survivor; returns the head and the survivor. */
  async function mergeChain(merges: number) {
    const db = testApp.deps.db;
    const survivor = await insertPerson(db);
    let next = survivor.id;
    for (let hop = 0; hop < merges; hop += 1) {
      const merged = await insertPerson(db, {
        mergedInto: next,
        retiredAt: new Date('2027-01-01T00:00:00.000Z'),
      });
      next = merged.id;
    }
    return { head: next, survivor };
  }

  async function personOf(id: string, viewerId: string | null = null) {
    return (
      await loadPersonSummaries(testApp.deps.db, { ids: [id], viewerId, now: NOW, ctx: ctx() })
    ).get(id);
  }

  it('a merged person resolves to the survivor', async () => {
    const { head, survivor } = await mergeChain(1);
    const person = await personOf(head);
    expect(person?.id).toBe(survivor.id);
    expect(PersonSummarySchema.parse(person)).toEqual(person);
  });

  it('a chain of five merges resolves to the survivor', async () => {
    const { head, survivor } = await mergeChain(5);
    expect((await personOf(head))?.id).toBe(survivor.id);
  });

  it('a chain of six merges is left out', async () => {
    const { head } = await mergeChain(6);
    expect(await personOf(head)).toBeUndefined();
  });

  it('a merge cycle is left out', async () => {
    const db = testApp.deps.db;
    const first = await insertPerson(db);
    const second = await insertPerson(db, { mergedInto: first.id });
    await db.update(people).set({ mergedInto: second.id }).where(eq(people.id, first.id));
    expect(await personOf(first.id)).toBeUndefined();
    expect(await personOf(second.id)).toBeUndefined();
  });

  it('an unknown id is left out', async () => {
    const { survivor } = await mergeChain(0);
    const missing = '0195d2c4-0000-7000-8000-00000000abcd';
    const persons = await loadPersonSummaries(testApp.deps.db, {
      ids: [survivor.id, missing],
      viewerId: null,
      now: NOW,
      ctx: ctx(),
    });
    expect([...persons.keys()]).toEqual([survivor.id]);
  });

  it('a roster-only person is left out of the loader and kept when asked', async () => {
    const director = await insertPerson(testApp.deps.db, { rosterOnly: true });
    expect(await personOf(director.id)).toBeUndefined();
    const kept = await personSummaryRows(testApp.deps.db, {
      ids: [director.id],
      viewerId: null,
      includeRosterOnly: true,
      now: NOW,
      ctx: ctx(),
    });
    expect(kept.get(director.id)).toMatchObject({ id: director.id, rosterOnly: true });
  });

  it('a person is followed by a follow of the person, not by one of the account that owns it', async () => {
    const db = testApp.deps.db;
    const viewer = await insertUser(db);
    const owner = await insertUser(db);
    const followed = await insertPerson(db);
    const claimed = await insertPerson(db, { claimedBy: owner.id });
    const other = await insertPerson(db);
    await insertFollow(db, { followerId: viewer.id, targetType: 'person', targetId: followed.id });
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: owner.id });
    const persons = await loadPersonSummaries(db, {
      ids: [followed.id, claimed.id, other.id],
      viewerId: viewer.id,
      now: NOW,
      ctx: ctx(),
    });
    expect(persons.get(followed.id)?.viewer.following).toBe(true);
    expect(persons.get(claimed.id)).toMatchObject({ claimed: true, viewer: { following: false } });
    expect(persons.get(other.id)?.viewer.following).toBe(false);
    const loggedOut = await loadPersonSummaries(db, {
      ids: [followed.id, claimed.id],
      viewerId: null,
      now: NOW,
      ctx: ctx(),
    });
    expect(loggedOut.get(followed.id)?.viewer.following).toBe(false);
    expect(loggedOut.get(claimed.id)?.viewer.following).toBe(false);
  });
});

describe('loadElectionViews', () => {
  it('the proofs of a near track and of its election get no allowance; those of others do', async () => {
    const db = testApp.deps.db;
    const checkedAt = new Date('2027-03-03T12:00:00.000Z');
    const electionOf = async () => {
      const office = await chicagoOffice();
      return insertElection(db, {
        officeId: office.id,
        electionDate: '2027-08-01',
        fieldMeta: { election_date: { ...PROOF, checked_at: checkedAt.toISOString() } },
      });
    };
    const far = { opensOn: '2027-04-20', closesOn: '2027-05-20', checkedAt } as const;
    const mixed = await electionOf();
    const feeEntry = { ...PROOF, checked_at: checkedAt.toISOString() };
    await insertFilingTrack(db, {
      electionId: mixed.id,
      track: 'party_primary',
      opensOn: '2027-03-01',
      closesOn: '2027-05-01',
      feeCents: 2500,
      fieldMeta: { fee_cents: feeEntry },
      checkedAt,
    });
    await insertFilingTrack(db, { electionId: mixed.id, track: 'independent', ...far });
    const later = await electionOf();
    await insertFilingTrack(db, { electionId: later.id, track: 'party_primary', ...far });
    const views = await loadElectionViews(db, { ids: [mixed.id, later.id], now: NOW, ctx: ctx() });
    const staleOf = (id: string) => ({
      election: views.get(id)?.electionDateMeta?.stale,
      tracks: views.get(id)?.tracks.map(({ fieldMeta }) => fieldMeta.closesOn?.stale),
    });
    expect(staleOf(mixed.id)).toEqual({ election: true, tracks: [true, false] });
    expect(views.get(mixed.id)?.tracks[0]?.fieldMeta.feeCents?.stale).toBe(true);
    expect(staleOf(later.id)).toEqual({ election: false, tracks: [false] });
  });

  it('election views order tracks and carry their proof', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: '2027-06-01',
      fieldMeta: {
        election_date: {
          source_url: null,
          quote: null,
          confidence: 'low',
          checked_at: '2027-02-01T08:00:00.000Z',
          rule_citation: 'Fixture Code 1-1',
        },
      },
    });
    const checkedAt = new Date('2027-02-03T10:00:00.000Z');
    const trackProof = {
      opensOn: '2027-03-01',
      closesOn: '2027-04-01',
      sourceUrl: 'https://example.test/fixture-calendar',
      quote: 'Fixture calendar quote.',
      confidence: 'high',
      checkedAt,
      ruleCitation: null,
    } as const;
    await insertFilingTrack(db, { electionId: election.id, track: 'incumbent', ...trackProof });
    const feeEntry = {
      source_url: 'https://example.test/fixture-fee',
      quote: 'Fixture fee quote.',
      confidence: 'medium',
      checked_at: '2027-02-04T10:00:00.000Z',
    };
    await insertFilingTrack(db, {
      electionId: election.id,
      track: 'party_primary',
      ...trackProof,
      feeCents: 2500,
      fieldMeta: { fee_cents: feeEntry },
    });
    await insertFilingTrack(db, {
      electionId: election.id,
      track: 'nonpartisan',
      ...trackProof,
      feeCents: 1000,
    });
    await insertCandidacy(db, { electionId: election.id });
    const view = (await loadElectionViews(db, { ids: [election.id], now: NOW, ctx: ctx() })).get(
      election.id,
    );
    expect(ElectionViewSchema.parse(view)).toEqual(view);
    expect(view?.tracks.map((track) => track.track)).toEqual([
      'party_primary',
      'nonpartisan',
      'incumbent',
    ]);
    const ownProof = {
      sourceUrl: 'https://example.test/fixture-calendar',
      quote: 'Fixture calendar quote.',
      confidence: 'high',
      checkedAt: '2027-02-03T10:00:00.000Z',
      ruleCitation: null,
      asOf: '2027-02-03',
      stale: true,
      secondSourceUrl: null,
      conflict: null,
    };
    expect(view?.tracks[0]?.fieldMeta.feeCents).toEqual({
      sourceUrl: 'https://example.test/fixture-fee',
      quote: 'Fixture fee quote.',
      confidence: 'medium',
      checkedAt: '2027-02-04T10:00:00.000Z',
      ruleCitation: null,
      asOf: '2027-02-04',
      stale: true,
      secondSourceUrl: null,
      conflict: null,
    });
    expect(view?.tracks[1]?.fieldMeta).toEqual({
      opensOn: ownProof,
      closesOn: ownProof,
      feeCents: ownProof,
    });
    expect(view?.tracks[2]?.fieldMeta.feeCents).toBeUndefined();
    expect(view).toMatchObject({
      officeId: office.id,
      electionDateMeta: { confidence: 'low', ruleCitation: 'Fixture Code 1-1' },
      filingOpens: '2027-03-01',
      filingDeadline: { date: '2027-04-01', time: null, timezone: ZONE },
      filingStatus: 'open',
      deadlineConflict: null,
      candidatesCount: 1,
    });
    expect(view?.tracks[0]).toMatchObject({ timezone: ZONE, closesTime: null, feeCents: 2500 });
  });

  it('a deadline conflict is sent in camelCase', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: '2027-06-01',
      deadlineConflict: [
        {
          track: 'nonpartisan',
          field: 'closes_on',
          computed: { value: '2027-04-01', rule_citation: 'Fixture Code 2-2' },
          scraped: {
            value: '2027-04-02',
            source_url: 'https://example.test/fixture-scraped',
            quote: 'Fixture scraped quote.',
            checked_at: '2027-02-05T10:00:00.000Z',
          },
        },
      ],
    });
    const view = (await loadElectionViews(db, { ids: [election.id], now: NOW, ctx: ctx() })).get(
      election.id,
    );
    expect(view?.deadlineConflict).toEqual([
      {
        track: 'nonpartisan',
        field: 'closes_on',
        computed: { value: '2027-04-01', ruleCitation: 'Fixture Code 2-2' },
        scraped: {
          value: '2027-04-02',
          sourceUrl: 'https://example.test/fixture-scraped',
          quote: 'Fixture scraped quote.',
          checkedAt: '2027-02-05T10:00:00.000Z',
        },
      },
    ]);
    expect(view?.filingStatus).toBe('dates_not_known');
  });
});

describe('loadResultViews', () => {
  it('turnout is a whole percent', async () => {
    const db = testApp.deps.db;
    const counted = await insertDistrict(db, { population18: 5000 });
    const empty = await insertDistrict(db, { population18: 0 });
    const first = await insertOffice(db, { districtId: counted.id });
    const second = await insertOffice(db, { districtId: empty.id });
    const known = await insertResult(db, {
      officeId: first.id,
      totalVotes: 1234,
      candidates: [{ name: 'Fixture Winner', party: null, votes: 700, winner: true }],
      checkedAt: new Date('2026-11-10T12:00:00.000Z'),
    });
    const unknown = await insertResult(db, { officeId: second.id, totalVotes: 1234 });
    const views = await loadResultViews(db, { ids: [known.id, unknown.id], log: ctx().log });
    expect(ResultViewSchema.parse(views.get(known.id))).toEqual(views.get(known.id));
    expect(views.get(known.id)).toMatchObject({
      seat: null,
      totalVotes: 1234,
      turnoutPct: 25,
      candidates: [{ name: 'Fixture Winner', party: null, votes: 700, winner: true }],
      checkedAt: '2026-11-10T12:00:00.000Z',
    });
    expect(views.get(unknown.id)?.turnoutPct).toBeNull();
  });

  it('a result has no law of a race without a vote while none is stored', async () => {
    const db = testApp.deps.db;
    const { id: districtId } = await insertDistrict(db);
    const office = await insertOffice(db, { districtId });
    const { id } = await insertResult(db, {
      officeId: office.id,
      totalVotes: null,
      contested: false,
      candidates: [{ name: 'Fixture Winner', party: null, votes: 0, winner: true }],
    });
    const view = (await loadResultViews(db, { ids: [id], log: ctx().log })).get(id);
    expect(ResultViewSchema.parse(view)).toEqual(view);
    expect(view).toMatchObject({ totalVotes: null, noVote: null });
  });

  it('a total of 0 is no count: no votes, no margin and no turnout', async () => {
    const db = testApp.deps.db;
    const { id: districtId } = await insertDistrict(db, { population18: 5000 });
    const office = await insertOffice(db, { districtId });
    const { id } = await insertResult(db, {
      officeId: office.id,
      totalVotes: 0,
      winnerVotes: 0,
      marginVotes: 0,
      contested: true,
      candidates: [
        { name: 'Fixture One', party: null, votes: 0, winner: false },
        { name: 'Fixture Two', party: null, votes: 0, winner: false },
      ],
    });
    const view = (await loadResultViews(db, { ids: [id], log: ctx().log })).get(id);
    expect(view).toMatchObject({
      totalVotes: null,
      winnerVotes: null,
      marginVotes: null,
      turnoutPct: null,
    });
  });

  it('a result says the law of a race without a vote once the column stands', async () => {
    const db = testApp.deps.db;
    const putBack = await addNoVoteColumn(db);
    try {
      // Where the column stands already, putting the table back leaves it: the rows below need it.
      await (
        await addNoVoteColumn(db)
      )();
      const { id: districtId } = await insertDistrict(db);
      const office = await insertOffice(db, { districtId });
      const stored = async (electionDate: string, noVote: unknown) => {
        const { id } = await insertResult(db, {
          officeId: office.id,
          electionDate,
          totalVotes: null,
          contested: false,
          sourceUrl: 'https://clerk.example.test/fixture-declared',
          candidates: [{ name: 'Fixture Winner', party: null, votes: 0, winner: true }],
        });
        await db.execute(
          sql`update results set no_vote = ${JSON.stringify(noVote)}::jsonb where id = ${id}::uuid`,
        );
        return id;
      };
      const law = { seats: 1, law: 'Fixture Election Code 10.515', law_url: null };
      const good = await stored('2026-11-03', law);
      const later = await stored('2024-11-05', { ...law, rule_key: 'fixture' });
      const bad = await stored('2022-11-08', { ...law, seats: 'Fixture Winner' });
      const empty = await stored('2020-11-03', null);
      const ids = [good, later, bad, empty];
      const views = await loadResultViews(db, { ids, log: ctx().log });
      const said = { seats: 1, law: 'Fixture Election Code 10.515', lawUrl: null };
      expect(ids.map((id) => views.get(id)?.noVote)).toEqual([said, said, null, null]);
      const lines = testApp.logs.filter(
        ({ parsed }) => parsed['event'] === 'civic.no_vote_invalid',
      );
      expect(lines.map(({ parsed }) => parsed['resultId'])).toEqual([bad]);
      expect(lines[0]?.raw).not.toContain('Fixture');
    } finally {
      await putBack();
    }
  });

  it('turnout is not known for a seat of a part of the voters', async () => {
    const db = testApp.deps.db;
    const { id: districtId } = await insertDistrict(db, { population18: 5000 });
    const office = await insertOffice(db, { districtId });
    const turnout: Record<string, number | null> = {};
    for (const seat of [
      'seat-3',
      'place-1-short-term',
      'at-large',
      'ward-1',
      'district-2-place-1',
    ]) {
      const { id } = await insertResult(db, { officeId: office.id, seat, totalVotes: 1000 });
      const view = (await loadResultViews(db, { ids: [id], log: ctx().log })).get(id);
      expect(view?.seat).toBe(seat);
      turnout[seat] = view?.turnoutPct ?? null;
    }
    expect(turnout).toEqual({
      'seat-3': 20,
      'place-1-short-term': 20,
      'at-large': 20,
      'ward-1': null,
      'district-2-place-1': null,
    });
  });
});

describe('loadCandidacyViews', () => {
  it('a candidacy carries its office and history; one whose person does not resolve is left out', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const election = await insertElection(db, { officeId: office.id, electionDate: '2027-06-01' });
    const filed = await insertCandidacy(db, {
      electionId: election.id,
      statusHistory: [
        { status: 'filed', on: '2027-02-10', source_url: 'https://example.test/fixture-list' },
      ],
      filedOn: '2027-02-10',
    });
    const director = await insertPerson(db, { rosterOnly: true });
    const hidden = await insertCandidacy(db, { electionId: election.id, personId: director.id });
    const views = await loadCandidacyViews(db, {
      ids: [filed.id, hidden.id],
      viewerId: null,
      now: NOW,
      ctx: ctx(),
    });
    expect([...views.keys()]).toEqual([filed.id]);
    const view = views.get(filed.id);
    expect(CandidacyViewSchema.parse(view)).toEqual(view);
    expect(view).toMatchObject({
      person: { id: filed.personId },
      office: {
        id: office.id,
        slug: office.slug,
        jurisdictionName: 'Fixture City',
        retiredAt: null,
      },
      electionId: election.id,
      electionDate: '2027-06-01',
      electionKind: 'general',
      status: 'filed',
      statusHistory: [
        {
          status: 'filed',
          on: '2027-02-10',
          dayKnown: true,
          sourceUrl: 'https://example.test/fixture-list',
        },
      ],
      filedOn: '2027-02-10',
    });
  });

  it('says which days of a history a source states', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const election = await insertElection(db, { officeId: office.id, electionDate: '2026-11-03' });
    const daysOf = async (
      statuses: readonly (readonly [CandidacyStatus, string])[],
      filedOn: string | null,
    ): Promise<unknown> => {
      const { id } = await insertCandidacy(db, {
        electionId: election.id,
        // The rows as they are stored: nothing in them says whose day it is.
        statusHistory: statuses.map(([status, on]) => ({ status, on, source_url: null })),
        filedOn,
      });
      const views = await loadCandidacyViews(db, {
        ids: [id],
        viewerId: null,
        now: NOW,
        ctx: ctx(),
      });
      return views.get(id)?.statusHistory.map((entry) => [entry.status, entry.on, entry.dayKnown]);
    };
    // A list with no day of its own, read after the election.
    expect(
      await daysOf(
        [
          ['qualified', '2026-12-20'],
          ['won', '2026-11-03'],
        ],
        null,
      ),
    ).toEqual([
      ['qualified', '2026-12-20', false],
      ['won', '2026-11-03', true],
    ]);
    // A list that states the day of the filing, and a later reading of it.
    expect(
      await daysOf(
        [
          ['filed', '2026-08-03'],
          ['on_ballot', '2026-09-20'],
        ],
        '2026-08-03',
      ),
    ).toEqual([
      ['filed', '2026-08-03', true],
      ['on_ballot', '2026-09-20', false],
    ]);
    // First seen as qualified: the stated day is the day of the filing.
    expect(await daysOf([['qualified', '2026-08-03']], '2026-08-03')).toEqual([
      ['qualified', '2026-08-03', false],
    ]);
  });

  it('gives no day of filing to a withdrawn campaign known from its registration alone', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const election = await insertElection(db, { officeId: office.id, electionDate: '2026-11-03' });
    const filedOnFrom = async (source: string): Promise<unknown> => {
      const { id } = await insertCandidacy(db, {
        electionId: election.id,
        source,
        status: 'withdrawn',
        statusHistory: [{ status: 'withdrawn', on: '2026-01-05', source_url: null }],
        filedOn: '2026-01-05',
      });
      const views = await loadCandidacyViews(db, {
        ids: [id],
        viewerId: null,
        now: NOW,
        ctx: ctx(),
      });
      return views.get(id)?.filedOn;
    };
    expect(await filedOnFrom('wa-finance')).toBeNull();
    expect(await filedOnFrom('la-sos')).toBe('2026-01-05');
  });
});

describe('party labels', () => {
  // The holder's party read on a fixture roster six hours before the read, a second publisher agreeing (D-944).
  const PARTY_PROOF = {
    source_url: 'https://example.test/fixture-roster',
    quote: 'Fixture roster party quote.',
    confidence: 'high',
    checked_at: '2027-03-05T12:00:00.000Z',
    second_source_url: 'https://example.test/fixture-results',
  } as const;
  // The proof of a nonpartisan office: its fixture charter.
  const CHARTER_PROOF = {
    source_url: 'https://example.test/fixture-charter',
    quote: 'Fixture charter quote.',
    confidence: 'high',
    checked_at: '2027-03-04T20:00:00.000Z',
  } as const;
  const UNKNOWN = {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  } as const;
  const NONPARTISAN = {
    kind: 'nonpartisan',
    key: null,
    name: null,
    lines: [],
    sourceUrl: 'https://example.test/fixture-charter',
    asOf: '2027-03-04',
    stale: false,
    conflict: false,
  } as const;

  async function addParties() {
    await testApp.deps.db
      .insert(parties)
      .values([
        {
          key: 'democratic',
          name: 'Fixture Democratic Party',
          sourceUrl: 'https://example.test/fixture-party-list',
          checkedAt: new Date('2027-03-01T00:00:00.000Z'),
        },
        {
          key: 'working_families',
          name: 'Fixture Working Families Party',
          sourceUrl: 'https://example.test/fixture-party-list',
          checkedAt: new Date('2027-03-01T00:00:00.000Z'),
        },
      ])
      .onConflictDoNothing();
  }

  /** An office with one current holder; the office summary, the holder on the office page and the person page. */
  async function heldOffice(
    office: Parameters<typeof insertOffice>[1],
    holder: Parameters<typeof insertPerson>[1],
  ) {
    const db = testApp.deps.db;
    const row = await chicagoOffice(office);
    const person = await insertPerson(db, holder);
    await insertOfficeholder(db, { officeId: row.id, personId: person.id, since: '2023-01-02' });
    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: row.slug,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    const page = await loadPersonDetail(testApp.deps, {
      idOrSlug: person.id,
      viewerId: null,
      now: NOW,
    });
    return {
      summary: await summaryOf(row.id),
      holder: OfficeDetailSchema.parse(detail).officeholders[0],
      page: PersonDetailSchema.parse(page),
    };
  }

  it("a nonpartisan office's holder is nonpartisan", async () => {
    await addParties();
    const { summary, holder, page } = await heldOffice(
      { partisan: false, fieldMeta: { partisan: CHARTER_PROOF } },
      { party: 'democratic', fieldMeta: { party: PARTY_PROOF } },
    );
    expect(holder?.partyLabel).toEqual(NONPARTISAN);
    expect(summary.featuredHolderParty).toEqual(NONPARTISAN);
    expect(page.seats[0]?.partyLabel).toEqual(NONPARTISAN);
    // The person keeps their own party (R2): a person's own label is never nonpartisan.
    expect(holder?.person.partyLabel).toMatchObject({ kind: 'party', key: 'democratic' });
    expect(page.partyLabel).toMatchObject({ kind: 'party', key: 'democratic' });
  });

  it("a partisan office's holder carries the party, its name and source", async () => {
    await addParties();
    const { summary, holder, page } = await heldOffice(
      { partisan: true },
      { party: 'democratic', fieldMeta: { party: PARTY_PROOF } },
    );
    const label = {
      kind: 'party',
      key: 'democratic',
      name: 'Fixture Democratic Party',
      lines: [],
      sourceUrl: 'https://example.test/fixture-roster',
      asOf: '2027-03-05',
      stale: false,
      conflict: false,
    };
    expect(holder?.partyLabel).toEqual(label);
    expect(holder?.person.partyLabel).toEqual(label);
    expect(summary.featuredHolderParty).toEqual(label);
    expect(summary.featuredOfficeholder?.partyLabel).toEqual(label);
    expect(page.partyLabel).toEqual(label);
    expect(page.seats[0]?.partyLabel).toEqual(label);
    expect(page.fieldMeta).toEqual({
      party: {
        sourceUrl: 'https://example.test/fixture-roster',
        quote: 'Fixture roster party quote.',
        confidence: 'high',
        checkedAt: '2027-03-05T12:00:00.000Z',
        ruleCitation: null,
        asOf: '2027-03-05',
        stale: false,
        secondSourceUrl: 'https://example.test/fixture-results',
        conflict: null,
      },
    });
    const names = await loadPartyNames(testApp.deps.db, ['democratic', 'democratic', 'absent']);
    expect([...names]).toEqual([
      [
        'democratic',
        { name: 'Fixture Democratic Party', sourceUrl: 'https://example.test/fixture-party-list' },
      ],
    ]);
  });

  it('a party no list names keeps its key with a null name', async () => {
    const { holder } = await heldOffice(
      { partisan: true },
      { party: 'fixture_minor', fieldMeta: { party: PARTY_PROOF } },
    );
    expect(holder?.partyLabel).toMatchObject({ kind: 'party', key: 'fixture_minor', name: null });
  });

  it('an independent holder', async () => {
    const { holder, summary, page } = await heldOffice(
      { partisan: true },
      { party: 'independent', fieldMeta: { party: PARTY_PROOF } },
    );
    const label = {
      kind: 'independent',
      key: null,
      name: null,
      lines: [],
      sourceUrl: 'https://example.test/fixture-roster',
      asOf: '2027-03-05',
      stale: false,
      conflict: false,
    };
    expect(holder?.partyLabel).toEqual(label);
    expect(summary.featuredHolderParty).toEqual(label);
    expect(page.partyLabel).toEqual(label);
  });

  it('unknown reads null key', async () => {
    const { holder, summary, page } = await heldOffice({ partisan: null }, { party: null });
    expect(holder?.partyLabel).toEqual(UNKNOWN);
    expect(summary.featuredHolderParty).toEqual(UNKNOWN);
    expect(page.partyLabel).toEqual(UNKNOWN);
    expect(page.seats[0]?.partyLabel).toEqual(UNKNOWN);
    expect(page.fieldMeta).toEqual({});
  });

  it('a conflict sets the flag', async () => {
    // Five days old, past the holders family's target and the lag of a stored check, and disagreeing with the results.
    const conflicted = {
      source_url: 'https://example.test/fixture-roster',
      quote: 'Fixture roster party quote.',
      confidence: 'medium',
      checked_at: '2027-02-28T12:00:00.000Z',
      conflict: [
        {
          value: 'working_families',
          source_url: 'https://example.test/fixture-results',
          quote: 'Fixture results quote.',
          checked_at: '2027-03-01T12:00:00.000Z',
        },
      ],
    };
    const { holder, page } = await heldOffice(
      { partisan: true },
      { party: 'democratic', fieldMeta: { party: conflicted } },
    );
    expect(holder?.partyLabel).toMatchObject({ kind: 'party', conflict: true, stale: true });
    expect(page.partyLabel).toMatchObject({ conflict: true });
    expect(page.fieldMeta.party?.conflict).toEqual([
      {
        value: 'working_families',
        sourceUrl: 'https://example.test/fixture-results',
        checkedAt: '2027-03-01T12:00:00.000Z',
      },
    ]);
  });

  it('an invalid stored party proof is dropped and logged', async () => {
    const before = testApp.logs.length;
    const { holder } = await heldOffice(
      { partisan: true },
      { party: 'democratic', fieldMeta: { party: { bad: 1 } } },
    );
    expect(holder?.partyLabel).toMatchObject({ kind: 'party', sourceUrl: null, asOf: null });
    const lines = testApp.logs
      .slice(before)
      .filter((line) => line.parsed.event === 'civic.field_meta_invalid');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.parsed).toMatchObject({ level: 'warn', column: 'party' });
    }
  });

  it("a fusion candidate's lines", async () => {
    await addParties();
    const db = testApp.deps.db;
    const office = await chicagoOffice({ partisan: true });
    const election = await insertElection(db, { officeId: office.id, electionDate: '2027-06-01' });
    const candidate = await insertPerson(db, { party: 'democratic' });
    // The working families line was filed later, so the democratic line is the main line.
    const later = await insertCandidacy(db, {
      electionId: election.id,
      personId: candidate.id,
      party: 'working_families',
      filedOn: '2027-02-12',
      sourceUrl: 'https://example.test/fixture-list',
    });
    const earlier = await insertCandidacy(db, {
      electionId: election.id,
      personId: candidate.id,
      party: 'democratic',
      filedOn: '2027-02-10',
      sourceUrl: 'https://example.test/fixture-list',
    });
    const alone = await insertCandidacy(db, {
      electionId: election.id,
      party: 'democratic',
      sourceUrl: 'https://example.test/fixture-list',
    });
    // Each list was last read twelve hours before the read.
    await db
      .update(candidacyFilings)
      .set({ lastSeenAt: new Date('2027-03-05T06:00:00.000Z') })
      .where(inArray(candidacyFilings.candidacyId, [later.id, earlier.id, alone.id]));
    const views = await loadCandidacyViews(db, {
      ids: [later.id, earlier.id, alone.id],
      viewerId: null,
      now: NOW,
      ctx: ctx(),
    });
    const lines = [
      { key: 'democratic', name: 'Fixture Democratic Party' },
      { key: 'working_families', name: 'Fixture Working Families Party' },
    ];
    expect(CandidacyViewSchema.parse(views.get(earlier.id)).partyLabel).toEqual({
      kind: 'party',
      key: 'democratic',
      name: 'Fixture Democratic Party',
      lines,
      sourceUrl: 'https://example.test/fixture-list',
      asOf: '2027-03-05',
      stale: false,
      conflict: false,
    });
    expect(views.get(later.id)?.partyLabel).toMatchObject({
      kind: 'party',
      key: 'working_families',
      name: 'Fixture Working Families Party',
      lines,
    });
    expect(views.get(alone.id)?.partyLabel).toMatchObject({ kind: 'party', lines: [] });
  });

  it("a candidacy's party is stale 24 hours after its list was last read", async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice({ partisan: true });
    const election = await insertElection(db, { officeId: office.id, electionDate: '2027-06-01' });
    const filed = await insertCandidacy(db, {
      electionId: election.id,
      party: 'democratic',
      sourceUrl: 'https://example.test/fixture-list',
    });
    const staleAt = async (lastSeenAt: string) => {
      await db
        .update(candidacyFilings)
        .set({ lastSeenAt: new Date(lastSeenAt) })
        .where(inArray(candidacyFilings.candidacyId, [filed.id]));
      const read = { ids: [filed.id], viewerId: null, now: NOW, ctx: ctx() };
      return (await loadCandidacyViews(db, read)).get(filed.id)?.partyLabel.stale;
    };
    expect(await staleAt('2027-03-04T18:00:00.000Z')).toBe(false);
    expect(await staleAt('2027-03-04T17:00:00.000Z')).toBe(true);
  });

  it('a candidacy in a nonpartisan race is nonpartisan; one with no party is unknown', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice({ partisan: false, fieldMeta: { partisan: CHARTER_PROOF } });
    const election = await insertElection(db, { officeId: office.id, electionDate: '2027-06-01' });
    const filer = await insertCandidacy(db, { electionId: election.id, party: 'democratic' });
    const other = await chicagoOffice({ partisan: true });
    const otherElection = await insertElection(db, {
      officeId: other.id,
      electionDate: '2027-06-01',
    });
    const unstated = await insertCandidacy(db, { electionId: otherElection.id });
    const views = await loadCandidacyViews(db, {
      ids: [filer.id, unstated.id],
      viewerId: null,
      now: NOW,
      ctx: ctx(),
    });
    expect(views.get(filer.id)?.partyLabel).toEqual(NONPARTISAN);
    expect(views.get(unstated.id)?.partyLabel).toEqual(UNKNOWN);
  });
});

describe('statement counts', () => {
  it('fifty ids cost one statement per shape', async () => {
    const db = testApp.deps.db;
    const district = await insertDistrict(db);
    const officeIds: string[] = [];
    const personIds: string[] = [];
    for (let i = 0; i < 50; i += 1) {
      officeIds.push((await insertOffice(db, { districtId: district.id })).id);
      personIds.push((await insertPerson(db)).id);
    }
    const viewer = await insertUser(db);

    testApp.resetStatementCount();
    const offices = await loadOfficeSummaries(db, {
      ids: officeIds,
      viewerId: viewer.id,
      now: NOW,
      ctx: ctx(),
    });
    expect(offices.size).toBe(50);
    expect(testApp.statementCount()).toBe(1);

    testApp.resetStatementCount();
    const persons = await loadPersonSummaries(db, {
      ids: personIds,
      viewerId: viewer.id,
      now: NOW,
      ctx: ctx(),
    });
    expect(persons.size).toBe(50);
    expect(testApp.statementCount()).toBe(2);

    testApp.resetStatementCount();
    await loadPersonSummaries(db, { ids: personIds, viewerId: null, now: NOW, ctx: ctx() });
    expect(testApp.statementCount()).toBe(1);

    testApp.resetStatementCount();
    expect(
      (await loadOfficeSummaries(db, { ids: [], viewerId: null, now: NOW, ctx: ctx() })).size,
    ).toBe(0);
    expect(testApp.statementCount()).toBe(0);
  });
});

describe('the national offices', () => {
  const ARCHIVES = 'https://example.test/fixture-electoral-college';
  const CANDIDATES_PROOF = {
    source_url: ARCHIVES,
    quote: 'Fixture electoral quote.',
    confidence: 'high',
    checked_at: '2027-02-01T08:00:00.000Z',
    conflict: [
      {
        value: 'Fixture Candidate B',
        source_url: 'https://example.test/fixture-precinct-returns',
        quote: 'Fixture returns quote.',
        checked_at: '2027-02-01T08:00:00.000Z',
      },
    ],
  } as const;

  type ContestSpec = {
    state: string;
    unit?: string;
    electoralVotes: number;
    candidates?: { name: string; party: string | null; votes: number | null; ev: number | null }[];
    totalVotes?: number;
    marginVotes?: number;
    fieldMeta?: Record<string, unknown>;
    ballotTracks?: unknown[];
  };

  /** A fixture nation with a President's office whose next election is the 2028 general, and a sheriff. */
  async function nationWithContests(): Promise<{
    presidentId: string;
    sheriffId: string;
    general2028: string;
  }> {
    const db = testApp.deps.db;
    const nation = await insertJurisdiction(db, {
      kind: 'nation',
      name: 'Fixture Nation',
      state: 'US',
      timezone: null,
    });
    const district = await insertDistrict(db, { jurisdictionId: nation.id, level: 'federal' });
    const president = await insertOffice(db, {
      jurisdictionId: nation.id,
      districtId: district.id,
      officeTypeId: 'us-president',
      state: 'US',
      seats: 1,
    });
    const general = await insertElection(db, {
      officeId: president.id,
      kind: 'general',
      electionDate: '2028-11-07',
      turnoutClass: 'presidential_general',
    });
    await db
      .update(offices)
      .set({ nextElectionId: general.id })
      .where(eq(offices.id, president.id));
    const contest = (date: string, electionId: string | null, spec: ContestSpec) => {
      const unit = spec.unit ?? 'state';
      return {
        id: randomUUID(),
        sourceKey: `fixture-national-office|${date}|${spec.state}${unit === 'state' ? '' : `-${unit}`}`,
        officeId: president.id,
        electionId,
        electionDate: date,
        state: spec.state,
        unit,
        allocation: unit === 'state' && spec.state !== 'ZQ' ? 'statewide' : 'district',
        electoralVotes: spec.electoralVotes,
        totalVotes: spec.totalVotes ?? null,
        winnerVotes: null,
        marginVotes: spec.marginVotes ?? null,
        candidates:
          spec.candidates?.map((c) => ({
            name: c.name,
            party: c.party,
            votes: c.votes,
            electoral_votes: c.ev,
            winner: c.ev !== null && c.ev > 0,
          })) ?? null,
        certified: spec.candidates !== undefined,
        ballotTracks: spec.ballotTracks ?? null,
        sourceUrl: spec.candidates === undefined ? null : ARCHIVES,
        checkedAt: spec.candidates === undefined ? null : new Date('2027-02-01T08:00:00.000Z'),
        fieldMeta: spec.fieldMeta ?? {},
      };
    };
    // 2028: eight states of 60, and ZQ's 55 at large and three districts of one: 538 electors.
    const coming: ContestSpec[] = ['ZH', 'ZG', 'ZF', 'ZE', 'ZD', 'ZC', 'ZB', 'ZA'].map((state) => ({
      state,
      electoralVotes: 60,
    }));
    coming.push(
      { state: 'ZQ', unit: 'cd:3', electoralVotes: 1 },
      { state: 'ZQ', electoralVotes: 55 },
      { state: 'ZQ', unit: 'cd:1', electoralVotes: 1 },
      { state: 'ZQ', unit: 'cd:2', electoralVotes: 1 },
    );
    // 2024: candidate A has 30 electoral votes and B 21; ZA's popular margin is 12.5 points.
    const past: ContestSpec[] = [
      {
        state: 'ZB',
        electoralVotes: 20,
        candidates: [
          { name: 'Fixture Candidate B', party: null, votes: 600, ev: 20 },
          { name: 'Fixture Candidate A', party: 'fixture', votes: 400, ev: 0 },
        ],
      },
      {
        state: 'ZA',
        electoralVotes: 30,
        totalVotes: 1000,
        marginVotes: 125,
        candidates: [
          { name: 'Fixture Candidate A', party: 'fixture', votes: 560, ev: 30 },
          { name: 'Fixture Candidate B', party: null, votes: 435, ev: 0 },
        ],
        fieldMeta: { candidates: CANDIDATES_PROOF },
        ballotTracks: [
          {
            track: 'independent',
            opens_on: null,
            closes_on: '2024-08-01',
            closes_time: null,
            petition_opens: null,
            petition_due: '2024-08-01',
            fee_cents: null,
            signatures: 1000,
            where_to_file: null,
            basis: 'computed',
            source_url: 'https://example.test/fixture-ballot-access',
            quote: 'Fixture ballot access quote.',
            rule_citation: 'Fixture Code 1-1',
            confidence: 'high',
            checked_at: '2027-03-03T12:00:00.000Z',
          },
        ],
      },
      {
        state: 'ZC',
        unit: 'cd:1',
        electoralVotes: 1,
        candidates: [{ name: 'Fixture Candidate B', party: null, votes: null, ev: 1 }],
      },
    ];
    // 2020: older, so never the last result.
    const older: ContestSpec[] = [
      {
        state: 'ZA',
        electoralVotes: 30,
        candidates: [{ name: 'Fixture Candidate C', party: null, votes: 700, ev: 30 }],
      },
    ];
    await db
      .insert(electorContests)
      .values([
        ...coming.map((spec) => contest('2028-11-07', general.id, spec)),
        ...past.map((spec) => contest('2024-11-05', null, spec)),
        ...older.map((spec) => contest('2020-11-03', null, spec)),
      ]);
    const sheriff = await chicagoOffice({ officeTypeId: 'sheriff' });
    return { presidentId: president.id, sheriffId: sheriff.id, general2028: general.id };
  }

  it('electoral for the President: 538 electors, 270 to win and the last winner; null for a sheriff', async () => {
    const { presidentId, sheriffId } = await nationWithContests();
    const president = await summaryOf(presidentId);
    expect(OfficeSummarySchema.parse(president).electoral).toEqual({
      electionDate: '2028-11-07',
      totalElectors: 538,
      electoralVotesToWin: 270,
      last: {
        electionDate: '2024-11-05',
        winnerName: 'Fixture Candidate A',
        winnerParty: 'fixture',
        winnerElectoralVotes: 30,
        totalElectoralVotes: 51,
        sourceUrl: ARCHIVES,
        checkedAt: '2027-02-01T08:00:00.000Z',
      },
    });
    // The national offices have no popular votes to win (R1).
    expect(president.votesToWin).toBeNull();
    expect((await summaryOf(sheriffId)).electoral).toBeNull();
  });

  it('a national office with no contests has no electors and no last result', async () => {
    const db = testApp.deps.db;
    const nation = await insertJurisdiction(db, { kind: 'nation', state: 'US', timezone: null });
    const office = await insertOffice(db, {
      jurisdictionId: nation.id,
      officeTypeId: 'us-vice-president',
      state: 'US',
    });
    expect((await summaryOf(office.id)).electoral).toEqual({
      electionDate: null,
      totalElectors: null,
      electoralVotesToWin: null,
      last: null,
    });
  });

  it('a tie for the most electoral votes names no winner', async () => {
    const db = testApp.deps.db;
    const nation = await insertJurisdiction(db, { kind: 'nation', state: 'US', timezone: null });
    const office = await insertOffice(db, {
      jurisdictionId: nation.id,
      officeTypeId: 'us-president',
      state: 'US',
    });
    await db.insert(electorContests).values(
      (['ZA', 'ZB'] as const).map((state, i) => ({
        id: randomUUID(),
        sourceKey: `fixture-tie|2024-11-05|${state}`,
        officeId: office.id,
        electionDate: '2024-11-05',
        state,
        unit: 'state',
        allocation: 'statewide',
        electoralVotes: 10,
        candidates: [
          {
            name: `Fixture Candidate ${String(i)}`,
            party: null,
            votes: null,
            electoral_votes: 10,
            winner: true,
          },
        ],
      })),
    );
    expect((await summaryOf(office.id)).electoral?.last).toEqual({
      electionDate: '2024-11-05',
      winnerName: null,
      winnerParty: null,
      winnerElectoralVotes: null,
      totalElectoralVotes: 20,
      sourceUrl: null,
      checkedAt: null,
    });
  });

  it('electorContests: the target election, then the newest past one, each by state then unit', async () => {
    const { presidentId, sheriffId, general2028 } = await nationWithContests();
    testApp.resetStatementCount();
    const loaded = await loadElectorContests(testApp.deps.db, {
      ids: [presidentId, sheriffId],
      now: NOW,
      ctx: ctx(),
    });
    expect(testApp.statementCount()).toBe(1);
    expect(loaded.has(sheriffId)).toBe(false);
    const contests = loaded.get(presidentId) ?? [];
    expect(contests.map((c) => `${c.electionDate} ${c.state} ${c.unit}`)).toEqual([
      '2028-11-07 ZA state',
      '2028-11-07 ZB state',
      '2028-11-07 ZC state',
      '2028-11-07 ZD state',
      '2028-11-07 ZE state',
      '2028-11-07 ZF state',
      '2028-11-07 ZG state',
      '2028-11-07 ZH state',
      '2028-11-07 ZQ cd:1',
      '2028-11-07 ZQ cd:2',
      '2028-11-07 ZQ cd:3',
      '2028-11-07 ZQ state',
      '2024-11-05 ZA state',
      '2024-11-05 ZB state',
      '2024-11-05 ZC cd:1',
    ]);
    expect(contests.slice(0, 12).reduce((sum, c) => sum + c.electoralVotes, 0)).toBe(538);
    const za = contests.find((c) => c.electionDate === '2024-11-05' && c.state === 'ZA');
    expect(za).toMatchObject({
      allocation: 'statewide',
      electoralVotes: 30,
      totalVotes: 1000,
      marginVotes: 125,
      marginPoints: 12.5,
      certified: true,
      sourceUrl: ARCHIVES,
      checkedAt: '2027-02-01T08:00:00.000Z',
      candidates: [
        {
          name: 'Fixture Candidate A',
          party: 'fixture',
          votes: 560,
          electoralVotes: 30,
          winner: true,
        },
        { name: 'Fixture Candidate B', party: null, votes: 435, electoralVotes: 0, winner: false },
      ],
    });
    // The disagreement between the two sources is shown, never resolved (D-944).
    expect(za?.fieldMeta.candidates?.conflict).toEqual([
      {
        value: 'Fixture Candidate B',
        sourceUrl: 'https://example.test/fixture-precinct-returns',
        checkedAt: '2027-02-01T08:00:00.000Z',
      },
    ]);
    expect(za?.ballotAccess).toHaveLength(1);
    expect(za?.ballotAccess?.[0]).toMatchObject({
      track: 'independent',
      closesOn: '2024-08-01',
      signatures: 1000,
      sourceUrl: 'https://example.test/fixture-ballot-access',
    });
    // Checked two days before the read, and a contest's row is written with its last check.
    expect(za?.ballotAccess?.[0]?.fieldMeta.closesOn?.stale).toBe(true);
    // No rules module defines the ballot tracks: not known yet.
    expect(contests[0]?.ballotAccess).toBeNull();
    expect(contests[0]?.candidates).toBeNull();
    expect(contests[0]?.marginPoints).toBeNull();

    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: presidentId,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    const parsed = OfficeDetailSchema.parse(detail);
    expect(parsed.electorContests).toEqual(contests);
    expect(parsed.nextElection?.id).toBe(general2028);
    expect(parsed.electoral?.electoralVotesToWin).toBe(270);
    const sheriff = OfficeDetailSchema.parse(
      await loadOfficeDetail(testApp.deps, {
        idOrSlug: sheriffId,
        viewerId: null,
        singleIssueId: null,
        now: NOW,
      }),
    );
    expect(sheriff.electorContests).toEqual([]);
    expect(sheriff.electoral).toBeNull();
  });
});

describe('the win line', () => {
  const MONEY_PROOF = {
    sourceUrl: 'https://example.test/fixture-money-summary',
    checkedAt: '2027-01-15T10:00:00.000Z',
  };

  function moneyItem(personId: string, name: string): NonNullable<OfficeWinLine['money']> {
    return {
      personId,
      name,
      cycle: 2026,
      totalReceiptsCents: 152_000_000,
      largestKind: 'individuals',
      benchmarkCents: 98_000_000,
      proof: MONEY_PROOF,
    };
  }

  /** The money builder answering every office with a holder; the record builder answering each shown but not known. */
  function stubBuilders(): void {
    vi.mocked(buildWinLineMoney).mockImplementationOnce((_deps, input) =>
      Promise.resolve(
        new Map(
          input.offices.flatMap((office) =>
            office.holder === null
              ? []
              : [[office.officeId, moneyItem(office.holder.personId, office.holder.name)] as const],
          ),
        ),
      ),
    );
    vi.mocked(buildWinLineRecord).mockImplementationOnce((_deps, input) =>
      Promise.resolve(new Map(input.offices.map((office) => [office.officeId, null] as const))),
    );
  }

  it('winLine for an unopposed office', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      totalVotes: 18000,
      winnerVotes: 18000,
      marginVotes: null,
      contested: false,
      certified: true,
    });
    const summary = await summaryOf(office.id);
    expect(OfficeSummarySchema.parse(summary).winLine.result).toEqual({
      kind: 'unopposed',
      year: 2024,
      nobodyElseRan: true,
      certified: true,
    });
  });

  it('winLine states no number of seats that is not known', async () => {
    const db = testApp.deps.db;
    const resultOf = async (seatsKnown: boolean) => {
      const office = await chicagoOffice({ seats: 1, seatsKnown });
      await insertResult(db, {
        officeId: office.id,
        electionDate: '2024-11-05',
        totalVotes: 4000,
        marginVotes: 410,
        contested: true,
        certified: true,
      });
      const summary = await summaryOf(office.id);
      expect(summary.seatsKnown).toBe(seatsKnown);
      return OfficeSummarySchema.parse(summary).winLine.result;
    };
    expect(await resultOf(true)).toMatchObject({ kind: 'margin', marginVotes: 410, seats: 1 });
    expect(await resultOf(false)).toMatchObject({ kind: 'margin', marginVotes: 410, seats: null });
  });

  it('winLine turnout falls back to adults', async () => {
    const db = testApp.deps.db;
    const district = await insertDistrict(db, { population18: 12000 });
    const office = await insertOffice(db, { districtId: district.id });
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      totalVotes: 3720,
      marginVotes: 410,
      contested: true,
      certified: true,
    });
    expect((await summaryOf(office.id)).winLine).toMatchObject({
      result: { kind: 'margin', year: 2024, marginVotes: 410, marginPoints: 11, seats: 1 },
      turnout: { rateBp: 3100, baseKind: 'adults' },
    });
  });

  it('a newer retention result replaces the general', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2018-11-06',
      marginVotes: 900,
      totalVotes: 40000,
      contested: true,
      certified: true,
    });
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      kind: 'retention',
      yesVotes: 61200,
      noVotes: 28800,
      retained: true,
      certified: true,
    });
    const summary = await summaryOf(office.id);
    expect(summary.winLine.result).toEqual({
      kind: 'retained',
      year: 2024,
      yesPoints: 68,
      certified: true,
    });
    // The general stays the card's last result.
    expect(summary.lastResult?.electionDate).toBe('2018-11-06');
    const lost = await chicagoOffice();
    await insertResult(db, {
      officeId: lost.id,
      electionDate: '2024-11-05',
      kind: 'retention',
      yesVotes: 28800,
      noVotes: 28800,
      retained: false,
    });
    expect((await summaryOf(lost.id)).winLine.result).toMatchObject({
      kind: 'not_retained',
      yesPoints: 50,
      certified: false,
    });
  });

  // D-1049: the stored outcome under the state's cited threshold, never yes against no, and the
  // results list and the win line say the same.
  it('a retention outcome is the stored one: a loss above 50%, a tie kept, none stated', async () => {
    const db = testApp.deps.db;
    const cases = [
      // A 60% rule: 56% yes lost.
      { yesVotes: 56000, noVotes: 44000, retained: false, kind: 'not_retained', yesPoints: 56 },
      // An at_least 50% rule: a tie is kept.
      { yesVotes: 40000, noVotes: 40000, retained: true, kind: 'retained', yesPoints: 50 },
      // No outcome stated: the yes share only.
      { yesVotes: 61200, noVotes: 28800, retained: null, kind: 'retention', yesPoints: 68 },
    ] as const;
    for (const each of cases) {
      const office = await chicagoOffice();
      const row = await insertResult(db, {
        officeId: office.id,
        electionDate: '2024-11-05',
        kind: 'retention',
        yesVotes: each.yesVotes,
        noVotes: each.noVotes,
        retained: each.retained,
        certified: true,
      });
      const line = OfficeSummarySchema.parse(await summaryOf(office.id)).winLine;
      expect(line.result, each.kind).toEqual({
        kind: each.kind,
        year: 2024,
        yesPoints: each.yesPoints,
        certified: true,
      });
      const view = (await loadResultViews(db, { ids: [row.id], log: ctx().log })).get(row.id);
      expect(view?.retention, each.kind).toMatchObject({
        retained: each.retained,
        yesPct: each.yesPoints,
      });
    }
  });

  it('notKnown lists the null parts', async () => {
    const bare = await chicagoOffice();
    expect((await summaryOf(bare.id)).winLine).toEqual({
      result: null,
      turnout: null,
      votes: null,
      ballot: null,
      money: null,
      record: null,
      // The money and record items are not shown (the builders show none), so not listed.
      notKnown: ['result', 'votes', 'ballot'],
    });
    const scored = await chicagoOffice({ votesToWin: 2200, votesEstimated: true });
    await electionWithTrack(scored.id, { feeCents: 5000, signatures: null });
    const line = (await summaryOf(scored.id)).winLine;
    expect(line).toMatchObject({
      votes: { votesToWin: 2200, estimated: true },
      ballot: {
        deadline: { date: '2027-04-01', time: '12:00', timezone: ZONE },
        feeCents: 5000,
        signatures: null,
      },
    });
    expect(line.notKnown).toEqual(['result']);
  });

  it('E-OFF-01 and a list page carry winLine', async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice({ votesToWin: 4523, votesEstimated: false });
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2024-11-05',
      totalVotes: 52000,
      marginVotes: 5400,
      contested: true,
      certified: true,
    });
    const expected = {
      result: {
        kind: 'margin',
        year: 2024,
        marginVotes: 5400,
        marginPoints: 10.4,
        seats: 1,
        certified: true,
      },
      votes: { votesToWin: 4523, estimated: false },
    };
    const detail = await loadOfficeDetail(testApp.deps, {
      idOrSlug: office.slug,
      viewerId: null,
      singleIssueId: null,
      now: NOW,
    });
    expect(OfficeDetailSchema.parse(detail).winLine).toMatchObject(expected);
    const viewer = await insertUser(db);
    await insertBookmark(db, { userId: viewer.id, officeId: office.id });
    const page = await listMyBookmarks(testApp.deps, viewer.id, { limit: 20 }, NOW);
    expect(OfficeSummarySchema.parse(page.items[0]).winLine).toMatchObject(expected);
  });

  it("a list page's winLine carries money and record from the builders", async () => {
    const db = testApp.deps.db;
    const held = await chicagoOffice();
    const holder = await insertPerson(db, { name: 'Fixture Holder' });
    await insertOfficeholder(db, {
      officeId: held.id,
      personId: holder.id,
      cashOnHandCents: 1_250_000,
      cashAsOf: '2026-12-31',
    });
    const empty = await chicagoOffice();
    const ids = await issueIds();
    const viewer = await insertUser(db);
    // Starred first, then issues.sort.
    await setUserIssues(db, viewer.id, [
      { issueId: at(ids, 0), starred: false },
      { issueId: at(ids, 2), starred: true },
    ]);
    stubBuilders();
    const summaries = await loadOfficeSummaries(db, {
      ids: [held.id, empty.id],
      viewerId: viewer.id,
      now: NOW,
      ctx: ctx(),
    });
    // One call of each builder for the whole page.
    expect(vi.mocked(buildWinLineMoney)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(buildWinLineRecord)).toHaveBeenCalledTimes(1);
    const recordInput = vi.mocked(buildWinLineRecord).mock.calls[0]?.[1];
    expect(recordInput?.viewerIssueIds).toEqual([at(ids, 2), at(ids, 0)]);
    expect(recordInput?.publicPage).toBe(false);
    const moneyInput = vi.mocked(buildWinLineMoney).mock.calls[0]?.[1];
    expect(moneyInput?.offices.find((office) => office.officeId === held.id)?.holder).toEqual({
      personId: holder.id,
      slug: holder.slug,
      name: 'Fixture Holder',
      cashOnHandCents: 1_250_000,
      cashAsOf: '2026-12-31',
    });
    const heldLine = OfficeSummarySchema.parse(summaries.get(held.id)).winLine;
    expect(heldLine.money).toEqual(moneyItem(holder.id, 'Fixture Holder'));
    expect(heldLine.record).toBeNull();
    // Shown but not known: the record is listed; the money of the office with no holder is not shown.
    expect(heldLine.notKnown).toEqual(['result', 'votes', 'ballot', 'record']);
    const emptyLine = summaries.get(empty.id)?.winLine;
    expect(emptyLine?.money).toBeNull();
    expect(emptyLine?.notKnown).toEqual(['result', 'votes', 'ballot', 'record']);
    expect(winLineNeedsNoStore(summaries.values())).toBe(true);
  });

  it("a live body's card keeps its holder for the win line's items (12c 13.1)", async () => {
    const db = testApp.deps.db;
    await insertRecordBody(db, { congress: 'us-house', stage: 'listed', listedOn: '2026-01-05' });
    const office = await insertOffice(db, { officeTypeId: 'us-house', seats: 1, bodySize: null });
    const holder = await insertPerson(db, { name: 'Fixture Holder' });
    await insertOfficeholder(db, {
      officeId: office.id,
      personId: holder.id,
      since: '2025-01-03',
      until: null,
    });
    await db.execute(sql`update app_flags set enabled = true where key = 'records_on'`);
    stubBuilders();
    const summary = (
      await loadOfficeSummaries(db, { ids: [office.id], viewerId: null, now: NOW, ctx: ctx() })
    ).get(office.id);
    // L-22 takes the portrait off the card; the win line still names the holder up next.
    expect(summary?.featuredOfficeholder).toBeNull();
    const moneyHolder = vi.mocked(buildWinLineMoney).mock.calls[0]?.[1].offices[0]?.holder;
    expect(moneyHolder).toMatchObject({ personId: holder.id, name: 'Fixture Holder' });
    expect(vi.mocked(buildWinLineRecord).mock.calls[0]?.[1].offices[0]?.holder).toEqual(
      moneyHolder,
    );
    expect(summary?.winLine.money).toEqual(moneyItem(holder.id, 'Fixture Holder'));
  });

  it("the public page's winLine carries money and record as the logged-out read does", async () => {
    const db = testApp.deps.db;
    const office = await chicagoOffice();
    const holder = await insertPerson(db, { name: 'Fixture Holder' });
    await insertOfficeholder(db, { officeId: office.id, personId: holder.id });
    stubBuilders();
    const loggedOut = await loadOfficeSummaries(db, {
      ids: [office.id],
      viewerId: null,
      now: NOW,
      ctx: ctx(),
    });
    stubBuilders();
    const publicPage = await loadOfficeSummaries(db, {
      ids: [office.id],
      viewerId: null,
      now: NOW,
      ctx: ctx(),
      publicPage: true,
    });
    expect(publicPage.get(office.id)?.winLine).toEqual(loggedOut.get(office.id)?.winLine);
    expect(publicPage.get(office.id)?.winLine.money).toEqual(
      moneyItem(holder.id, 'Fixture Holder'),
    );
    const calls = vi.mocked(buildWinLineRecord).mock.calls;
    expect(calls.map((call) => [call[1].publicPage, call[1].viewerIssueIds])).toEqual([
      [false, []],
      [true, []],
    ]);
  });

  it('a list with a known money or record item is no-store', async () => {
    const office = await chicagoOffice();
    const plain = await summaryOf(office.id);
    expect(winLineNeedsNoStore([plain])).toBe(false);
    const withMoney = {
      ...plain,
      winLine: { ...plain.winLine, money: moneyItem(randomUUID(), 'Fixture Holder') },
    };
    expect(winLineNeedsNoStore([plain, withMoney])).toBe(true);
  });
});

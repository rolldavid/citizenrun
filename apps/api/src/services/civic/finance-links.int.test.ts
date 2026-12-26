import { randomUUID } from 'node:crypto';
import {
  campaignLinks,
  financeReportDeadlines,
  offices,
  officeTypes,
  stateRules,
} from '@citizenrun/db';
import type { NewCampaignLinkRow, NewFinanceReportDeadlineRow } from '@citizenrun/db';
import {
  insertCandidacy,
  insertDeclaration,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
} from '@citizenrun/db/testing';
import { addDays } from '@citizenrun/rules';
import { OfficeDetailSchema, PersonDetailSchema, RunPlanSchema } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { loadOfficeDetail } from '../offices/get-office.ts';
import { loadPersonDetail } from '../people/get-person.ts';
import { electionIdOf, insertBallotShape } from '../run/__fixtures__/ballot-shapes.fixtures.ts';
import { buildRunPlan } from '../run/build-run-plan.ts';
import {
  civicReadContextOf,
  loadCampaignLinks,
  loadCandidacyViews,
  loadFinanceReports,
} from './loaders.ts';

// Noon on 2027-03-05 in Chicago, so today in the office's zone is 2027-03-05. Every civic row is
// a factory row of the fixture state ZZ; every URL is a fixture URL.
const NOW = new Date('2027-03-05T18:00:00.000Z');
const ZONE = 'America/Chicago';
const TODAY = '2027-03-05';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

function ctx() {
  return civicReadContextOf(testApp.deps);
}

/** The first two office types of a level, by id. */
async function typesOf(level: string): Promise<[string, string]> {
  const rows = await testApp.deps.db
    .select({ id: officeTypes.id })
    .from(officeTypes)
    .where(eq(officeTypes.level, level))
    .orderBy(asc(officeTypes.id))
    .limit(2);
  const [first, second] = rows;
  if (first === undefined || second === undefined) {
    throw new Error('The reference data has fewer than two office types of the level.');
  }
  return [first.id, second.id];
}

function countyTypes(): Promise<[string, string]> {
  return typesOf('county');
}

let reportSeq = 0;

/** A county report of ZZ due on `dueOn`, a calendar report unless an election is given. */
function report(
  name: string,
  dueOn: string,
  overrides: Partial<NewFinanceReportDeadlineRow> = {},
): NewFinanceReportDeadlineRow {
  reportSeq += 1;
  return {
    id: randomUUID(),
    sourceKey: `fixture-report-${String(reportSeq)}-${randomUUID()}`,
    state: 'ZZ',
    level: 'county',
    officeTypeIds: null,
    electionDate: null,
    electionKind: null,
    ruleId: 'fixture_rule',
    name,
    dueOn,
    periodStart: null,
    periodEnd: null,
    filedWith: 'state_agency',
    agencyName: 'Fixture Finance Agency',
    citation: 'Fixture Code 1-101',
    sourceUrl: 'https://example.test/fixture-statute',
    quote: 'Fixture statute sentence.',
    calendarSourceUrl: null,
    calendarAgrees: null,
    fieldMeta: {},
    checkedAt: new Date('2027-02-01T08:00:00.000Z'),
    retiredAt: null,
    ...overrides,
  };
}

async function insertReports(rows: NewFinanceReportDeadlineRow[]): Promise<void> {
  await testApp.deps.db.insert(financeReportDeadlines).values(rows);
}

/** A county office in Chicago's zone with a primary on 2027-05-04 and a general on 2027-11-02. */
async function countyOffice(officeTypeId: string) {
  const db = testApp.deps.db;
  const jurisdiction = await insertJurisdiction(db, { timezone: ZONE });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, officeTypeId });
  await insertElection(
    db,
    { officeId: office.id, kind: 'primary', electionDate: '2027-05-04' },
    { now: NOW },
  );
  await insertElection(
    db,
    { officeId: office.id, kind: 'general', electionDate: '2027-11-02' },
    { now: NOW },
  );
  return office;
}

async function officeDetail(id: string) {
  const detail = await loadOfficeDetail(testApp.deps, {
    idOrSlug: id,
    viewerId: null,
    singleIssueId: null,
    now: NOW,
  });
  if (detail === null) {
    throw new Error('The fixture office did not resolve.');
  }
  return OfficeDetailSchema.parse(detail);
}

describe('OfficeDetail.financeReports', () => {
  it("lists its level's and its elections' reports due today or later, by due date then name", async () => {
    const [typeId, otherTypeId] = await countyTypes();
    const office = await countyOffice(typeId);
    await insertReports([
      report('Quarterly report', '2027-04-15'),
      report('Due today', TODAY),
      report('Yesterday', '2027-03-04'),
      report('Pre-primary report', '2027-04-24', {
        electionDate: '2027-05-04',
        electionKind: 'primary',
      }),
      // Same date, another kind: not one of the office's elections.
      report('Wrong kind', '2027-04-25', { electionDate: '2027-05-04', electionKind: 'general' }),
      // Another office's election date.
      report('Other election', '2027-05-20', {
        electionDate: '2027-06-01',
        electionKind: 'general',
      }),
      report('Pre-general report', '2027-10-21', {
        electionDate: '2027-11-02',
        electionKind: 'general',
      }),
      report('Its type', '2027-07-15', { officeTypeIds: [typeId, otherTypeId] }),
      report('Another type', '2027-07-15', { officeTypeIds: [otherTypeId] }),
      report('State level', '2027-04-15', { level: 'state' }),
      report('Another state', '2027-04-15', { state: 'YY' }),
      report('Retired', '2027-04-16', { retiredAt: NOW }),
      report('A quarterly report', '2027-04-15'),
    ]);
    const detail = await officeDetail(office.id);
    expect(detail.financeReports.map((item) => [item.dueOn, item.name])).toEqual([
      [TODAY, 'Due today'],
      ['2027-04-15', 'A quarterly report'],
      ['2027-04-15', 'Quarterly report'],
      ['2027-04-24', 'Pre-primary report'],
      ['2027-07-15', 'Its type'],
      ['2027-10-21', 'Pre-general report'],
    ]);
    const loaded = await loadFinanceReports(testApp.deps.db, {
      ids: [office.id],
      now: NOW,
      ctx: ctx(),
    });
    expect(loaded.get(office.id)).toEqual(detail.financeReports);
  });

  it('carries the row as stored, with the stored confidence or the calendar rule', async () => {
    const [typeId] = await countyTypes();
    const office = await countyOffice(typeId);
    await insertReports([
      report('Conflict', '2027-04-15', {
        periodStart: '2027-01-01',
        periodEnd: '2027-03-31',
        calendarSourceUrl: 'https://example.test/fixture-calendar',
        calendarAgrees: false,
        fieldMeta: {
          due_on: {
            source_url: 'https://example.test/fixture-statute',
            quote: 'Fixture statute sentence.',
            confidence: 'low',
            checked_at: '2027-02-01T08:00:00.000Z',
          },
        },
      }),
      report('No calendar', '2027-04-16'),
      report('Agrees', '2027-04-17', {
        filedWith: 'local_filing_officer',
        agencyName: null,
        quote: null,
        calendarSourceUrl: 'https://example.test/fixture-calendar',
        calendarAgrees: true,
      }),
    ]);
    const detail = await officeDetail(office.id);
    expect(detail.financeReports).toEqual([
      {
        name: 'Conflict',
        dueOn: '2027-04-15',
        periodStart: '2027-01-01',
        periodEnd: '2027-03-31',
        filedWith: 'state_agency',
        agencyName: 'Fixture Finance Agency',
        citation: 'Fixture Code 1-101',
        sourceUrl: 'https://example.test/fixture-statute',
        quote: 'Fixture statute sentence.',
        calendarSourceUrl: 'https://example.test/fixture-calendar',
        calendarAgrees: false,
        checkedAt: '2027-02-01T08:00:00.000Z',
        confidence: 'low',
      },
      expect.objectContaining({ name: 'No calendar', calendarAgrees: null, confidence: 'medium' }),
      expect.objectContaining({
        name: 'Agrees',
        filedWith: 'local_filing_officer',
        agencyName: null,
        quote: null,
        calendarAgrees: true,
        confidence: 'high',
      }),
    ]);
  });

  it('lists at most 12, and an office with none gets an empty list', async () => {
    const [typeId] = await countyTypes();
    const office = await countyOffice(typeId);
    // An office of the state level: every report below is a county one.
    const [stateTypeId] = await typesOf('state');
    const bare = await insertOffice(testApp.deps.db, {
      jurisdictionId: (await insertJurisdiction(testApp.deps.db, { timezone: ZONE })).id,
      officeTypeId: stateTypeId,
    });
    await insertReports(
      Array.from({ length: 15 }, (_, index) =>
        report(`Monthly report ${String(index + 1).padStart(2, '0')}`, addDays(TODAY, 30 + index)),
      ),
    );
    const detail = await officeDetail(office.id);
    expect(detail.financeReports).toHaveLength(12);
    expect(detail.financeReports.at(-1)?.name).toBe('Monthly report 12');
    testApp.resetStatementCount();
    const loaded = await loadFinanceReports(testApp.deps.db, {
      ids: [office.id, bare.id],
      now: NOW,
      ctx: ctx(),
    });
    expect(testApp.statementCount()).toBe(1);
    expect(loaded.get(office.id)).toHaveLength(12);
    expect(loaded.get(bare.id)).toEqual([]);
  });
});

describe('RunPlan.financeReports', () => {
  it("gets its election's reports and the calendar reports due before the next general", async () => {
    const db = testApp.deps.db;
    const [typeId] = await countyTypes();
    const ids = await insertBallotShape(db, 'PARTY_PRIMARIES', testApp.deps.clock);
    await db.update(offices).set({ officeTypeId: typeId }).where(eq(offices.id, ids.officeId));
    // The shape's Democratic primary is 120 days out, its other primaries later, its general 300.
    const primaryDate = addDays(ids.today, 120);
    const generalDate = addDays(ids.today, 300);
    await insertReports([
      report('Pre-primary report', addDays(primaryDate, -12), {
        electionDate: primaryDate,
        electionKind: 'primary',
      }),
      report('Same date, general kind', addDays(primaryDate, -11), {
        electionDate: primaryDate,
        electionKind: 'general',
      }),
      report('Pre-general report', addDays(generalDate, -12), {
        electionDate: generalDate,
        electionKind: 'general',
      }),
      report('Quarterly report', addDays(ids.today, 40)),
      report('Late quarterly report', addDays(generalDate, -1)),
      report('Year-end report', addDays(generalDate, 30)),
      report('Yesterday', addDays(ids.today, -1)),
      report('State level', addDays(ids.today, 40), { level: 'state' }),
    ]);
    const declaration = await insertDeclaration(
      db,
      { officeId: ids.officeId, ballotLine: 'party:democratic' },
      { now: NOW },
    );
    const plan = RunPlanSchema.parse(
      await buildRunPlan(
        db,
        {
          id: declaration.id,
          officeId: declaration.officeId,
          ballotLine: declaration.ballotLine,
          planState: declaration.planState,
        },
        NOW,
        ctx(),
      ),
    );
    expect(plan.election?.id).toBe(electionIdOf(ids, 'dem1'));
    expect(plan.financeReports.map((item) => item.name)).toEqual([
      'Quarterly report',
      'Pre-primary report',
      'Late quarterly report',
    ]);
    // Each report's name within the plan, with no due date in it.
    const keys = plan.financeReports.map((item) => item.key);
    expect(new Set(keys).size).toBe(3);
    expect(keys[1]).toBe(`fixture_rule-primary-${primaryDate.slice(0, 4)}`);
  });
});

/** A campaign link of a person, live unless the overrides retire it. */
function link(
  personId: string,
  kind: 'website' | 'donate' | 'volunteer',
  url: string,
  overrides: Partial<NewCampaignLinkRow> = {},
): NewCampaignLinkRow {
  return {
    id: randomUUID(),
    sourceKey: `fixture-link-${randomUUID()}`,
    personId,
    candidacyId: null,
    kind,
    url,
    sourceKind: 'campaign_site',
    sourceUrl: 'https://example.test/fixture-campaign',
    reachable: true,
    fieldMeta: {},
    checkedAt: new Date('2027-02-01T08:00:00.000Z'),
    retiredAt: null,
    ...overrides,
  };
}

/** A candidate of a ZZ office with two candidacies and five links, one of them retired. */
async function candidateWithLinks() {
  const db = testApp.deps.db;
  const person = await insertPerson(db);
  const office = await insertOffice(db);
  const first = await insertElection(
    db,
    { officeId: office.id, kind: 'general', electionDate: '2027-11-02' },
    { now: NOW },
  );
  const second = await insertElection(
    db,
    { officeId: office.id, kind: 'general', electionDate: '2029-11-06' },
    { now: NOW },
  );
  const current = await insertCandidacy(db, { personId: person.id, electionId: first.id });
  const later = await insertCandidacy(db, { personId: person.id, electionId: second.id });
  await db.insert(campaignLinks).values([
    link(person.id, 'volunteer', 'https://example.test/fixture-volunteer', {
      candidacyId: current.id,
    }),
    link(person.id, 'donate', 'https://example.test/fixture-donate'),
    link(person.id, 'website', 'https://example.test/fixture-site', {
      candidacyId: current.id,
      sourceKind: 'fec_form1',
      sourceUrl: 'https://example.test/fixture-form1',
      reachable: null,
    }),
    link(person.id, 'website', 'https://example.test/fixture-later-site', {
      candidacyId: later.id,
      sourceKind: 'state_list',
      sourceUrl: 'https://example.test/fixture-list',
    }),
    link(person.id, 'donate', 'https://example.test/fixture-old-donate', { retiredAt: NOW }),
  ]);
  return { person, current, later };
}

async function personDetail(id: string) {
  const detail = await loadPersonDetail(testApp.deps, { idOrSlug: id, viewerId: null, now: NOW });
  if (detail === null) {
    throw new Error('The fixture person did not resolve.');
  }
  return PersonDetailSchema.parse(detail);
}

describe('campaignLinks', () => {
  it('lists the live links website, donate, volunteer, then by source; a retired link is absent', async () => {
    const { person, current, later } = await candidateWithLinks();
    const detail = await personDetail(person.id);
    expect(detail.campaignLinks).toEqual([
      {
        kind: 'website',
        url: 'https://example.test/fixture-site',
        sourceKind: 'fec_form1',
        sourceUrl: 'https://example.test/fixture-form1',
        reachable: null,
        checkedAt: '2027-02-01T08:00:00.000Z',
      },
      expect.objectContaining({ kind: 'website', sourceKind: 'state_list' }),
      expect.objectContaining({ kind: 'donate', url: 'https://example.test/fixture-donate' }),
      expect.objectContaining({ kind: 'volunteer' }),
    ]);
    expect(detail.campaignLinks.map((item) => item.url)).not.toContain(
      'https://example.test/fixture-old-donate',
    );
    // A candidacy gets its own links and the person's links of no candidacy.
    const views = await loadCandidacyViews(testApp.deps.db, {
      ids: [current.id, later.id],
      viewerId: null,
      now: NOW,
      ctx: ctx(),
    });
    expect(views.get(current.id)?.campaignLinks.map((item) => item.url)).toEqual([
      'https://example.test/fixture-site',
      'https://example.test/fixture-donate',
      'https://example.test/fixture-volunteer',
    ]);
    expect(views.get(later.id)?.campaignLinks.map((item) => item.url)).toEqual([
      'https://example.test/fixture-later-site',
      'https://example.test/fixture-donate',
    ]);
    expect(detail.candidacies.find((item) => item.id === current.id)?.campaignLinks).toEqual(
      views.get(current.id)?.campaignLinks,
    );
  });

  it("drops donate and volunteer links when the state's candidate tools are off, never the website", async () => {
    const { person, current } = await candidateWithLinks();
    await testApp.deps.db
      .update(stateRules)
      .set({ candidateTools: false })
      .where(eq(stateRules.state, 'ZZ'));
    const detail = await personDetail(person.id);
    expect(detail.campaignLinks.map((item) => [item.kind, item.url])).toEqual([
      ['website', 'https://example.test/fixture-site'],
      ['website', 'https://example.test/fixture-later-site'],
    ]);
    expect(detail.candidacies.find((item) => item.id === current.id)?.campaignLinks).toEqual([
      expect.objectContaining({ kind: 'website', url: 'https://example.test/fixture-site' }),
    ]);
  });

  it('a committee for a later year elsewhere does not take the donate link of the race stood in now', async () => {
    const db = testApp.deps.db;
    const { person } = await candidateWithLinks();
    const jurisdiction = await insertJurisdiction(db, { state: 'ZX' });
    const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
    const later = await insertElection(db, { officeId: office.id, electionDate: '2032-11-02' });
    await insertCandidacy(db, {
      personId: person.id,
      electionId: later.id,
      status: 'committee_registered',
    });
    await db.update(stateRules).set({ candidateTools: false }).where(eq(stateRules.state, 'ZX'));
    const kinds = (await personDetail(person.id)).campaignLinks.map((item) => item.kind);
    expect(kinds).toEqual(['website', 'website', 'donate', 'volunteer']);
  });

  it('a person with no tools state gets the website only; a person with no link is left out', async () => {
    const db = testApp.deps.db;
    const person = await insertPerson(db);
    const bare = await insertPerson(db);
    await db
      .insert(campaignLinks)
      .values([
        link(person.id, 'website', 'https://example.test/fixture-site'),
        link(person.id, 'donate', 'https://example.test/fixture-donate'),
      ]);
    testApp.resetStatementCount();
    const loaded = await loadCampaignLinks(db, { ids: [person.id, bare.id], now: NOW });
    expect(testApp.statementCount()).toBe(1);
    expect(loaded.get(person.id)?.map((entry) => entry.view.kind)).toEqual(['website']);
    expect(loaded.has(bare.id)).toBe(false);
  });
});

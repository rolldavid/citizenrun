import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OR_COUNTIES_FIXTURES,
  OR_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/or/counties/index.ts';
import {
  ASSESSOR,
  COMMISSION,
  COURT_COMMISSIONERS,
  DA_HARNEY,
  DA_MARION,
  SHERIFF,
} from '../../__fixtures__/or/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/or/counties/offices.ts';
import { federalHolidays } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  OR_COUNTY_CHARTER,
  OR_COUNTY_COMMISSION,
  OR_COUNTY_CYCLE,
  OR_COUNTY_DA,
  OR_COUNTY_NONPARTISAN,
  OR_COUNTY_PARTISAN,
  OR_COUNTY_RUN_PLAN_TYPES,
  orCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('OR', orCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(OR_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = OR_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// The window's first day is no deadline, so ORS 246.021(1) never moves it; only its last day is
// declared.
const WINDOW_REASON =
  'ORS 249.037(1) closes the window on the 70th day before the primary, the third Tuesday in May (May 15 to 21): a Tuesday from March 6 to 12. No holiday of ORS 187.010 (with its Saturday and Sunday shifts) or of the federal list falls on a Tuesday in that range.';

const INCUMBENT_STATUTE = {
  citation: 'ORS 260.034 (2024 Or. Laws c.9 §17b, operative January 1, 2026)',
  sourceUrl: 'https://www.oregonlegislature.gov/bills_laws/ors/ors260.html',
  quote:
    'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  validFrom: '2026-01-01',
  validTo: null,
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'or.or_county_partisan.party_primary',
    trackSet: OR_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'or.or_county_nonpartisan.nonpartisan',
    trackSet: OR_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'or.or_county_partisan.independent',
    trackSet: OR_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'ORS 249.722(1) opens the certificate of nomination on the 15th day after the primary (a Wednesday from May 30 to June 5) and closes it on the 70th day before the general election, the Tuesday after the first Monday in November (a Tuesday from August 24 to 30). No holiday of ORS 187.010 or of the federal list falls on those weekdays in those ranges: Memorial Day and Labor Day are Mondays, and Juneteenth is June 19.',
    },
  },
  {
    id: 'or.or_county_partisan.incumbent',
    trackSet: OR_COUNTY_PARTISAN,
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 puts the incumbent seven days before the other candidates: the 77th day before the primary, a Tuesday from February 27 to March 5, and the 77th day before the general election, a Tuesday from August 17 to 23. No holiday of ORS 187.010 or of the federal list falls on a Tuesday in those ranges: Presidents Day is a Monday.',
    },
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: INCUMBENT_STATUTE,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 (2024 Or. Laws c.9 §17b) is operative from January 1, 2026 (§23(4)): the 2026 calendar is its first published year.',
    },
  },
  {
    id: 'or.or_county_nonpartisan.incumbent',
    trackSet: OR_COUNTY_NONPARTISAN,
    track: 'incumbent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 puts the nonpartisan incumbent seven days before the other candidates: the 77th day before the primary, a Tuesday from February 27 to March 5. No holiday of ORS 187.010 or of the federal list falls on a Tuesday in that range: Presidents Day is a Monday.',
    },
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: INCUMBENT_STATUTE,
      fields: ['closesOn'],
      reason:
        'ORS 260.034 (2024 Or. Laws c.9 §17b) is operative from January 1, 2026 (§23(4)): the 2026 calendar is its first published year.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'OR',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.oregon.gov', 'www.oregonlegislature.gov'],
  partisanOfficeTypes: ['county-commission'],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string, extra: Partial<OfficeRef> = {}): OfficeRef {
  return { ...fixtureOffice('OR', fixture, id), ...extra };
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(fixture, contest).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
const NONPARTISAN_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2024: ContestRef = { date: '2024-05-21', kind: 'primary', party: 'democratic' };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

function allCases() {
  return OR_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

function contestsOf(fixture: FixtureOffice, year: number, extra: Partial<OfficeRef> = {}) {
  return rules
    .contests({ office: office(fixture, 'contests', extra), year })
    .map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

describe('Oregon counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
    expect(OR_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(orCountiesPart.family).toBe('counties');
    expect(orCountiesPart.schedules).toEqual([
      OR_COUNTY_COMMISSION,
      OR_COUNTY_CYCLE,
      OR_COUNTY_DA,
      OR_COUNTY_CHARTER,
    ]);
    expect(orCountiesPart.trackSets).toEqual([
      OR_COUNTY_PARTISAN,
      OR_COUNTY_NONPARTISAN,
      OR_COUNTY_CHARTER,
    ]);
    // The pipeline's or.counties test checks that the fragment names each id.
    for (const id of [...orCountiesPart.schedules, ...orCountiesPart.trackSets]) {
      expect(id.startsWith('or_county_'), id).toBe(true);
    }
    // ORS 204.116(1): each county's governing body fixes its officers' pay.
    expect(orCountiesPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
  });

  it('the 2026 primary window', () => {
    // ORS 249.037(1): from the 250th to the 70th day before the primary, by 5 p.m. (246.021(1)).
    const party = trackOf(COMMISSION, PRIMARY_2026, 'party_primary');
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2025-09-11', '2026-03-10']);
    expect(party.closesTime?.value).toBe('17:00');
    expect(party.closesTime?.citation.citation).toBe('ORS 246.021(1)');
    expect(party.closesTime?.citation.quote).toContain('not later than 5 p.m.');
    expect(party.closesOn.citation.citation).toBe('ORS 249.037(1)');
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(party.fee?.citation.citation).toBe('ORS 249.056(1)(c)');
    expect(party.whereToFile?.value).toBe('the county elections official');
    expect(party.withdrawalDeadline?.value).toBe('2026-03-13');
    expect(party.alternatives).toEqual([]);
    const independent = trackOf(COMMISSION, GENERAL_2026, 'independent');
    expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
      '2026-06-03',
      '2026-08-25',
    ]);
    expect(independent.whereToFile?.value).toBe('the county clerk');
    expect(independent.withdrawalDeadline?.value).toBe('2026-08-28');
    // No fee is charged for a certificate of nomination; the signature base is not supported yet.
    expect([independent.fee?.value, independent.signatures]).toEqual([{ kind: 'none' }, null]);
  });

  it('incumbents file a week earlier from 2026', () => {
    // ORS 260.034, operative January 1, 2026: the 2026 calendar's March 3 and August 18.
    expect(trackOf(COMMISSION, PRIMARY_2026, 'incumbent').closesOn.value).toBe('2026-03-03');
    expect(trackOf(COMMISSION, GENERAL_2026, 'incumbent').closesOn.value).toBe('2026-08-18');
    expect(trackOf(ASSESSOR, NONPARTISAN_2026, 'incumbent').closesOn.value).toBe('2026-03-03');
    expect(trackOf(ASSESSOR, NONPARTISAN_2026, 'incumbent').closesOn.citation.validFrom).toBe(
      '2026-01-01',
    );
    expect(tracksOf(COMMISSION, PRIMARY_2024).map((t) => t.track)).toEqual(['party_primary']);
    expect(tracksOf(COMMISSION, GENERAL_2024).map((t) => t.track)).toEqual(['independent']);
  });

  it('commissioners are elected at each general election, with both parties’ primaries', () => {
    for (const fixture of [COMMISSION, COURT_COMMISSIONERS]) {
      expect(contestsOf(fixture, 2028)).toEqual([
        ['2028-05-16', 'primary', 'democratic', false],
        ['2028-05-16', 'primary', 'republican', false],
        ['2028-11-07', 'general', null, false],
      ]);
      expect(contestsOf(fixture, 2027)).toEqual([]);
    }
    const general = rules
      .contests({ office: office(COMMISSION, 'cite'), year: 2026 })
      .find((c) => c.kind === 'general');
    expect(general?.dateCitation.citation).toBe('ORS 204.005(1)(e)');
    expect(() => rules.contests({ office: office(COMMISSION, 'early'), year: 2020 })).toThrow(
      RangeError,
    );
  });

  it('a majority at the primary can elect a district attorney', () => {
    // The 2022 abstract puts Marion County's district attorney on the primary ballot, the 2024
    // abstract Harney County's; ORS 8.610 elects each for four years.
    expect(contestsOf(DA_MARION, 2026)).toEqual([
      ['2026-05-19', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(contestsOf(DA_MARION, 2028)).toEqual([]);
    expect(contestsOf(DA_HARNEY, 2028)).toEqual([
      ['2028-05-16', 'primary', null, true],
      ['2028-11-07', 'general', null, false],
    ]);
    expect(contestsOf(DA_HARNEY, 2026)).toEqual([]);
    const da = trackOf(DA_MARION, NONPARTISAN_2026, 'nonpartisan');
    expect(da.whereToFile?.value).toBe('the Secretary of State');
    expect(da.whereToFile?.citation.citation).toBe('ORS 249.035(1)');
    // Nonpartisan candidates file once, before the primary.
    expect(tracksOf(DA_MARION, GENERAL_2026)).toEqual([]);
  });

  it('a county officer has contests only on a derived cycle', () => {
    // No statute read gives the year each county elects its sheriff or assessor (D-923).
    expect(contestsOf(ASSESSOR, 2026)).toEqual([]);
    expect(contestsOf(SHERIFF, 2026)).toEqual([]);
    const derivedCycle = {
      first: 2024,
      every: 4,
      citation: {
        citation: 'a certified general election result',
        sourceUrl: 'https://sos.oregon.gov/elections/',
        quote: 'a result',
        validFrom: '2022-01-01',
        validTo: null,
      },
    };
    expect(contestsOf(ASSESSOR, 2028, { derivedCycle })).toEqual([
      ['2028-05-16', 'primary', null, true],
      ['2028-11-07', 'general', null, false],
    ]);
    // ORS 249.091: a sheriff's primary is held only when more than two file, so it is no contest.
    expect(contestsOf(SHERIFF, 2028, { derivedCycle })).toEqual([
      ['2028-11-07', 'general', null, false],
    ]);
    expect(contestsOf(SHERIFF, 2026, { derivedCycle })).toEqual([]);
    // A county judge whose ballot (partisan or not) is not known yet gets no contest.
    expect(contestsOf(ASSESSOR, 2028, { derivedCycle, partisan: null })).toEqual([]);
    // The sheriff nominated without a primary files the declaration for the general election.
    expect(tracksOf(SHERIFF, GENERAL_2024).map((t) => [t.track, t.closesOn.value])).toEqual([
      ['nonpartisan', '2024-03-12'],
    ]);
  });

  it('a charter or ordinance board gives no contest and no track', () => {
    const charter = {
      ...COMMISSION,
      templateKey: 'board-of-commissioners-local',
      schedule: OR_COUNTY_CHARTER,
      trackSet: OR_COUNTY_CHARTER,
    };
    expect(contestsOf(charter, 2026)).toEqual([]);
    expect(tracksOf(charter, PRIMARY_2026)).toEqual([]);
  });

  it('certification', () => {
    const cert = (fixture: FixtureOffice, contest: ContestRef) =>
      rules.certificationDate({ office: office(fixture, 'cert'), contest });
    // ORS 254.555(1): the 37th day after the election for the offices the Secretary of State
    // receives filings for, as the calendars publish (June 25 and December 10, 2026).
    expect(cert(DA_MARION, NONPARTISAN_2026)?.value).toBe('2026-06-25');
    expect(cert(DA_MARION, GENERAL_2026)?.value).toBe('2026-12-10');
    expect(cert(DA_MARION, GENERAL_2026)?.citation.citation).toBe('ORS 254.555(1)');
    // ORS 254.545(5) gives the county clerk's certificate no day.
    expect(cert(COMMISSION, GENERAL_2026)).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(orCountiesPart.runPlanOfficeTypes).toEqual(OR_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of OR_COUNTY_RUN_PLAN_TYPES) {
      const filers: readonly TrackKind[] =
        officeTypeId === 'county-commission' ? ['party_primary', 'independent'] : ['nonpartisan'];
      for (const on of ['2024-01-15', '2026-01-15', '2026-08-01']) {
        for (const track of filers) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'OR');
          }).not.toThrow();
        }
        expect(rules.runPlan(officeTypeId, null, on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'incumbent', on)).toBeNull();
      }
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('run plans for a party-primary, an independent and a nonpartisan filer', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const plan = (officeTypeId: string, track: TrackKind) => {
      const template = rules.runPlan(officeTypeId, track, '2026-02-01');
      if (template === null) {
        throw new Error(`no ${track} run plan`);
      }
      assertRunPlanTemplate(template, 'OR');
      expect(template.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
      return template;
    };
    const party = plan('county-commission', 'party_primary');
    expect(party.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'ORS 249.046(1)',
    );
    expect(party.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'ORS 249.037(1)',
    );
    const independent = plan('county-commission', 'independent');
    expect(independent.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'ORS 249.740(1)(a)',
    );
    expect(independent.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'ORS 249.722(2)(b)',
    );
    const sheriff = plan('sheriff', 'nonpartisan');
    expect(sheriff.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    const da = plan('district-attorney', 'nonpartisan');
    expect(da.steps.find((s) => s.id === 'check_eligibility')?.note?.ruleCitation).toBe(
      'ORS 8.630',
    );
    expect(da.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'ORS 249.035(1)',
    );
  });

  it('no deadline of the window falls on a holiday', () => {
    // The roll of ORS 246.021(1) never moves these dates (the never-roll declarations above).
    for (let year = 2022; year <= 2060; year += 2) {
      const primary: ContestRef = { date: `${String(year)}-05-01`, kind: 'primary', party: null };
      const contest = rules
        .contests({ office: office(COMMISSION, 'y'), year })
        .find((c) => c.kind === 'primary');
      expect(contest).toBeDefined();
      const track = trackOf(ASSESSOR, { ...primary, date: contest?.date ?? '' }, 'nonpartisan');
      const holidays = federalHolidays(year).map((h) => h.date);
      expect(holidays).not.toContain(track.closesOn.value);
    }
  });

  it('every partisan county office type has both filers', () => {
    const types = (track: TrackKind) =>
      allCases()
        .filter((c) => c.expect.some((e) => e.track === track))
        .map((c) => c.office.officeTypeId);
    expect(types('party_primary')).toContain('county-commission');
    expect(types('independent')).toContain('county-commission');
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's Oregon row is computed_from_statute: 2027-09-09.
    for (const fixture of OR_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toContain('2027-09-09');
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});

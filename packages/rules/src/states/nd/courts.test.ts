import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ND_COURTS_FIXTURES,
  ND_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/nd/courts/index.ts';
import {
  EAST_CENTRAL_1,
  EAST_CENTRAL_10,
  EAST_CENTRAL_2,
  SOUTH_CENTRAL_1,
  SUPREME,
  districtJudge,
} from '../../__fixtures__/nd/courts/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nd/courts/offices.ts';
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
import type { ContestRef, OfficeRef, RulesFixture } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ND_COURT_DISTRICT,
  ND_COURT_JUDICIAL,
  ND_COURT_RUN_PLAN_TYPES,
  ND_COURT_SUPREME,
  ndCourtsPart,
  primaryDay,
} from './courts.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('ND', ndCourtsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(ND_COURTS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = ND_COURTS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nd.nd_court_judicial.nonpartisan',
    trackSet: ND_COURT_JUDICIAL,
    track: 'nonpartisan',
    // The 2024 calendar: "*The first day to file petitions falls on a state holiday making the
    // next business day the first permissible filing day."
    rolled: {
      caseId: 'nd-2024-primary-district-judge-east-central-8',
      field: 'opensOn',
      unrolled: '2024-01-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'nd.nd_court_judicial.write_in',
    trackSet: ND_COURT_JUDICIAL,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A write-in certificate for a statewide or judicial district office is due by 4 p.m. on the twenty-first day before the election (N.D.C.C. § 16.1-12-02.2(1)), a Tuesday: 18 to 24 May before a June primary, 12 to 18 October before a November general. No holiday of N.D.C.C. § 1-03-01 (nor of the federal list) falls on a Tuesday in those ranges. The 2022, 2024 and 2026 calendars show every date unmoved.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'ND',
  rules,
  fixtures,
  declaredRules,
  // The Legislative Assembly's host, and the Secretary of State's hosts of 2022 and since.
  officialHosts: ['ndlegis.gov', 'www.sos.nd.gov', 'vip.sos.nd.gov'],
  // Every judicial office is on the no-party ballot (16.1-11-08, 16.1-11-37).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('ND', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function electedYears(o: OfficeRef, from: number, to: number): number[] {
  const years: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office: o, year }).length > 0) {
      years.push(year);
    }
  }
  return years;
}

const PRIMARY_2026: ContestRef = { date: '2026-06-09', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function allCases() {
  return ND_COURTS_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('North Dakota courts family rules', () => {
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
    expect(ND_COURTS_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(ndCourtsPart.family).toBe('courts');
    expect(ndCourtsPart.schedules).toEqual([ND_COURT_SUPREME, ND_COURT_DISTRICT]);
    expect(ndCourtsPart.trackSets).toEqual([ND_COURT_JUDICIAL]);
    // The pipeline's nd.courts test checks that the fragment names each id.
    for (const id of [...ndCourtsPart.schedules, ...ndCourtsPart.trackSets]) {
      expect(id.startsWith('nd_court_'), id).toBe(true);
    }
    expect(ndCourtsPart.countyPay).toBeUndefined();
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

  it('the petition deadline before the June primary', () => {
    for (const fixture of [SUPREME, EAST_CENTRAL_1]) {
      const tracks = tracksOf(fixture, PRIMARY_2026);
      expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
      const [petition, writeIn] = tracks;
      expect([
        petition?.petitionOpens?.value,
        petition?.opensOn?.value,
        petition?.closesOn.value,
        petition?.petitionDue?.value,
        petition?.closesTime?.value,
        petition?.withdrawalDeadline?.value,
      ]).toEqual(['2026-01-01', '2026-01-02', '2026-04-06', '2026-04-06', '16:00', '2026-04-08']);
      expect(petition?.closesOn.citation.citation).toBe('N.D.C.C. § 16.1-11-06(1)');
      expect(petition?.whereToFile?.value).toBe('Secretary of State');
      // 16.1-11-06(1)(b)(3)(c): "at least three hundred signatures" for a no-party office.
      expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 300 });
      expect(petition?.fee?.value).toEqual({ kind: 'none' });
      expect([writeIn?.closesOn.value, writeIn?.closesTime?.value]).toEqual([
        '2026-05-19',
        '16:00',
      ]);
      expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
      expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    }
    // 2030: the primary on June 11; its sixty-fourth day before is Monday, April 8; January 1 is a
    // Tuesday and New Year's Day, so filing opens on Wednesday, January 2; the write-in
    // certificate is due on Tuesday, May 21.
    const later = tracksOf(EAST_CENTRAL_2, { date: '2030-06-11', kind: 'primary', party: null });
    expect(later.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
      ['nonpartisan', '2030-01-02', '2030-04-08'],
      ['write_in', null, '2030-05-21'],
    ]);
  });

  it('the general election has only the write-in certificate', () => {
    // A no-party office has no independent nomination (16.1-12-02).
    for (const fixture of [SUPREME, EAST_CENTRAL_10]) {
      expect(tracksOf(fixture, GENERAL_2026).map((t) => [t.track, t.closesOn.value])).toEqual([
        ['write_in', '2026-10-13'],
      ]);
    }
    expect(tracksOf(SUPREME, { date: '2026-12-01', kind: 'primary_runoff', party: null })).toEqual(
      [],
    );
    const other = { ...office(SUPREME, 'other'), trackSet: 'nd_county_nonpartisan' };
    expect(rules.filingTracks({ office: other, contest: PRIMARY_2026 })).toEqual([]);
  });

  it('the Supreme Court is on every even-year ballot, its seats by stagger group', () => {
    // Art. VI, § 7: "so arranged that one justice is elected every two years"; the template's
    // stagger groups say which seat.
    const justice = office(SUPREME, 'supreme');
    expect(electedYears(justice, 2022, 2032)).toEqual([2022, 2024, 2026, 2028, 2030, 2032]);
    const [primary, general] = rules.contests({ office: justice, year: 2028 });
    expect([primary?.date, primary?.kind, primary?.party, primary?.electsOutright]).toEqual([
      '2028-06-13',
      'primary',
      null,
      false,
    ]);
    expect([general?.date, general?.kind, general?.dateCitation.citation]).toEqual([
      '2028-11-07',
      'general',
      'N.D. Const. art. VI, § 7',
    ]);
    expect(primary?.dateCitation.citation).toBe('N.D.C.C. § 16.1-11-01');
  });

  it('judgeships follow the calendars, then their six-year rotation', () => {
    const years = (district: string, n: number) =>
      electedYears(office(districtJudge(district, n), `${district}-${String(n)}`), 2022, 2040);
    // Listed in 2022 for a full term: 2022, 2028, 2034, 2040.
    expect(years('east-central', 2)).toEqual([2022, 2028, 2034, 2040]);
    // Listed in 2024 and 2026 ("term ends 12/31/26 for judgeship 6"), then a full term from 2026.
    expect(years('east-central', 6)).toEqual([2024, 2026, 2032, 2038]);
    // "Unexpired 4-Year Term on Numbers 10 and 11" in 2026: the next election is 2030.
    expect(years('east-central', 10)).toEqual([2026, 2030, 2036]);
    // Listed in 2024, "term ends 12/31/28 for judgeship 9".
    expect(years('south-central', 9)).toEqual([2024, 2028, 2034, 2040]);
    // Listed in 2022 and again in 2026 for an unexpired four-year term.
    expect(years('south-central', 2)).toEqual([2022, 2026, 2030, 2036]);
    // The 2026 calendar names the judgeship's own line as the general's proof.
    const [, general] = rules.contests({
      office: office(EAST_CENTRAL_10, 'ec10'),
      year: 2026,
    });
    expect(general?.dateCitation.quote).toContain(
      'East Central 1, 5, 6, 7, 9, 10, 11 Unexpired 4-Year Term on Numbers 10 and 11',
    );
    expect(primaryDay(2026)).toBe('2026-06-09');
  });

  it('a judgeship no calendar lists has no contest of its own', () => {
    // South Central No. 1, North Central No. 1, Northeast No. 4 and Northeast Central No. 4 are on
    // none of the 2022, 2024 and 2026 calendars (D-923).
    for (const [district, n] of [
      ['south-central', 1],
      ['north-central', 1],
      ['northeast', 4],
      ['northeast-central', 4],
    ] as const) {
      expect(electedYears(office(districtJudge(district, n), 'unknown'), 2022, 2060)).toEqual([]);
    }
    // A key the table lacks has none either.
    expect(electedYears(office(districtJudge('east-central', 12), 'x'), 2022, 2040)).toEqual([]);
    // A derived cycle (D-942) gives the years after the last calendar read, never before it.
    const derived: OfficeRef = {
      ...office(SOUTH_CENTRAL_1, 'derived'),
      derivedCycle: {
        first: 2028,
        every: 6,
        citation: {
          citation: 'result',
          sourceUrl: 'https://www.sos.nd.gov/',
          quote: 'fixture',
          validFrom: '2022-01-01',
          validTo: null,
        },
      },
    };
    expect(electedYears(derived, 2022, 2040)).toEqual([2028, 2034, 2040]);
    expect(() => rules.contests({ office: office(SUPREME, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
  });

  it('the state canvassing board certifies within seventeen days', () => {
    const justice = office(SUPREME, 'cert');
    // The 2026 guide: "State Canvassing Board Meets to Certify Election results Must meet by June
    // 26, 2026".
    const primary = rules.certificationDate({ office: justice, contest: PRIMARY_2026 });
    expect([primary?.value, primary?.citation.citation]).toEqual([
      '2026-06-26',
      'N.D.C.C. § 16.1-15-35',
    ]);
    // November 20, 2026, a Friday.
    expect(rules.certificationDate({ office: justice, contest: GENERAL_2026 })?.value).toBe(
      '2026-11-20',
    );
  });

  it('run plans pass the shared check', () => {
    expect(ndCourtsPart.runPlanOfficeTypes).toEqual(ND_COURT_RUN_PLAN_TYPES);
    for (const officeTypeId of ND_COURT_RUN_PLAN_TYPES) {
      for (const track of ['nonpartisan', 'write_in'] as const) {
        for (const on of ['2026-01-15', '2026-08-01']) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'ND');
          }).not.toThrow();
          expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
        }
      }
      expect(rules.runPlan(officeTypeId, null, '2026-01-15')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'party_primary', '2026-01-15')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'independent', '2026-01-15')).toBeNull();
    }
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('run plan for a nonpartisan filer', () => {
    const plan = rules.runPlan('trial-judge', 'nonpartisan', '2026-02-01');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    const noteOf = (id: string) => plan?.steps.find((s) => s.id === id)?.note;
    expect(noteOf('check_eligibility')?.ruleCitation).toBe('N.D. Const. art. VI, § 10');
    expect(noteOf('collect_signatures')?.quote).toContain('at least 300 signatures');
    expect(noteOf('prepare_declaration')?.ruleCitation).toBe('N.D.C.C. § 16.1-11-10');
    expect(noteOf('file_paperwork')?.ruleCitation).toBe('N.D.C.C. § 16.1-11-06(1)');
    const writeIn = rules.runPlan('state-appellate-judge', 'write_in', '2026-02-01');
    expect(writeIn?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'N.D.C.C. § 16.1-12-02.2(1)',
    );
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's ND row (computed_from_statute) is never a fixture.
    for (const fixture of ND_COURTS_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
    // The judgeship with no year known is fixtured only as "not listed".
    const unlisted = ND_COURTS_FIXTURES.flatMap((f) => f.contests).filter(
      (c) => c.office.templateKey === SOUTH_CENTRAL_1.templateKey,
    );
    expect(unlisted.map((c) => c.expect)).toEqual([[]]);
  });
});

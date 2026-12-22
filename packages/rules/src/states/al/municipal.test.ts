import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AL_MUNICIPAL_FIXTURES } from '../../__fixtures__/al/municipal/index.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AL_MUNI_NONPARTISAN,
  AL_MUNI_REGULAR,
  alMunicipalPart,
  electionDates,
  qualifyingCloses,
  qualifyingOpens,
} from './municipal.ts';

// The family test runs on the federal holiday list (no state holidays are passed, D-950). No
// published date of these fixtures moved, so no case is left to the state test. `federalHolidays`
// lists the holidays of 5 U.S.C. 6103 from 2021; the 2016 and 2020 cycles are given no holiday
// here (no date of theirs meets one). The state test runs the same cases on the state's holidays.
const FIRST_FEDERAL_LIST_YEAR = 2021;
const familyHolidays: StateHolidays = (year) => ({
  state: 'AL',
  year,
  holidays: year < FIRST_FEDERAL_LIST_YEAR ? [] : federalHolidays(year),
});
const rules = partRulesForTest('AL', alMunicipalPart, familyHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'al.al_muni_nonpartisan.nonpartisan',
    trackSet: AL_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Qualifying opens on the second Tuesday in June (8 to 14 June) and closes on the fourth Tuesday in June (22 to 28 June) under the text in force since 2022 (11-46-22(a), 11-46-25(g)); no Alabama or federal legal holiday falls on a Tuesday in either range (Jefferson Davis Birthday is the first Monday in June, Juneteenth is 19 June). The earlier text, answered here only for the 2016 and 2020 cycles, put them on the first and third Tuesdays in July: 5 and 19 July 2016, 7 and 21 July 2020, none a holiday',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'AL',
  rules,
  fixtures: AL_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['mtnbrook.org', 'phenixcityal.gov'],
  // Municipal offices are nonpartisan (11-46-3), so no office type of the family has a
  // party-primary or independent filer here.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'AL',
    templateKey: 'municipal-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '01113',
    partisan: false,
    schedule: AL_MUNI_REGULAR,
    trackSet: AL_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL = office({});
const MAYOR = office({ templateKey: 'municipal-mayor', officeTypeId: 'mayor' });

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

const AUGUST_2025: ContestRef = { date: '2025-08-26', kind: 'general', party: null };
const RUNOFF_2025: ContestRef = { date: '2025-09-23', kind: 'general_runoff', party: null };

describe('Alabama municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    for (const [name, check] of checks) {
      it(name, async () => {
        await eachZone(() => {
          expect(check(suite)).toEqual([]);
        });
      });
    }
    it('zone-proof', async () => {
      expect(await checkZoneProof(suite)).toEqual([]);
    });
    it('declares one rule per exercised track set and track', () => {
      const pairs = new Set(
        AL_MUNICIPAL_FIXTURES.flatMap((f) => f.cases).flatMap((c) =>
          c.expect.map((e) => `${c.office.trackSet} ${e.track}`),
        ),
      );
      expect([...pairs]).toEqual(['al_muni_nonpartisan nonpartisan']);
      expect(declaredRules.map((d) => `${d.trackSet} ${d.track}`)).toEqual([...pairs]);
    });
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/al.municipal.test.ts (this package reads no file).
    expect(alMunicipalPart.family).toBe('municipal');
    expect([...alMunicipalPart.schedules, ...alMunicipalPart.trackSets]).toEqual([
      'al_muni_regular',
      'al_muni_nonpartisan',
    ]);
    for (const id of [...alMunicipalPart.schedules, ...alMunicipalPart.trackSets]) {
      expect(id.startsWith('al_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = AL_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBe(8);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(kinds, c.id).toEqual(['nonpartisan']);
    }
  });

  it('run plans pass the shared check', () => {
    expect(alMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    for (const type of alMunicipalPart.runPlanOfficeTypes) {
      const t = alMunicipalPart.runPlan(type, 'nonpartisan', '2025-06-01');
      expect(t, type).not.toBeNull();
      if (t === null) continue;
      assertRunPlanTemplate(t, 'AL');
      expect(t.steps.map((s) => s.id)).toEqual([
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
      expect(t.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
        'Code of Ala. 1975, 11-46-2',
      );
      for (const kind of ['party_primary', 'independent', 'write_in', null] as const) {
        expect(alMunicipalPart.runPlan(type, kind, '2025-06-01'), `${type} ${String(kind)}`).toBe(
          null,
        );
      }
      expect(alMunicipalPart.runPlan(type, 'nonpartisan', '2021-12-31')).toBeNull();
    }
    expect(alMunicipalPart.runPlan('county-commission', 'nonpartisan', '2025-06-01')).toBeNull();
  });

  it('run plan for a municipal filer', () => {
    // The brief's case: runPlan('city-council', 'nonpartisan', <date>), its steps written by hand.
    const t = alMunicipalPart.runPlan('city-council', 'nonpartisan', '2029-06-12');
    expect(t).not.toBeNull();
    if (t === null) return;
    assertRunPlanTemplate(t, 'AL');
    expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(t.steps.map((s) => s.when)).toEqual([
      'always',
      'partisan',
      'signatures',
      'always',
      'fee',
      'always',
      'always',
    ]);
  });

  it('municipal elections follow their cycle', () => {
    // The brief's case: the 2025 election and its runoff; none in 2026.
    expect(contestsOf(COUNCIL, 2025)).toEqual([
      ['2025-08-26', 'general', null],
      ['2025-09-23', 'general_runoff', null],
    ]);
    for (const year of [2021, 2022, 2023, 2024, 2026, 2027, 2028]) {
      expect(contestsOf(COUNCIL, year), String(year)).toEqual([]);
      expect(contestsOf(MAYOR, year), String(year)).toEqual([]);
    }
    // Hand-worked: the fourth Tuesday in August 2029 is 28 August, its fourth Tuesday after is
    // 25 September; in 2033, 23 August and 20 September.
    expect(contestsOf(MAYOR, 2029)).toEqual([
      ['2029-08-28', 'general', null],
      ['2029-09-25', 'general_runoff', null],
    ]);
    expect(electionDates(2033)).toEqual({ election: '2033-08-23', runoff: '2033-09-20' });
    const [general, runoff] = rules.contests({ office: COUNCIL, year: 2025 });
    expect(general?.dateCitation.citation).toBe('Code of Ala. 1975, 11-46-21(a)');
    expect(runoff?.dateCitation.citation).toBe('Code of Ala. 1975, 11-46-21(a) and 11-46-55(d)');
    expect([general?.electsOutright, runoff?.electsOutright]).toEqual([false, false]);
  });

  it('the earlier text: 1984 cycle, runoff in the sixth week', () => {
    // 2016 and 2020: the fourth Tuesday in August and the sixth Tuesday after it.
    expect(contestsOf(COUNCIL, 2016)).toEqual([
      ['2016-08-23', 'general', null],
      ['2016-10-04', 'general_runoff', null],
    ]);
    expect(contestsOf(COUNCIL, 2020)).toEqual([
      ['2020-08-25', 'general', null],
      ['2020-10-06', 'general_runoff', null],
    ]);
    expect(contestsOf(COUNCIL, 2012)).toEqual([]);
    expect(contestsOf(COUNCIL, 2017)).toEqual([]);
  });

  it('qualifying runs from the notice to 5:00 p.m. on the deadline', () => {
    const [qualifying] = tracksOf(COUNCIL, AUGUST_2025);
    expect([
      qualifying?.track,
      qualifying?.opensOn?.value,
      qualifying?.closesOn.value,
      qualifying?.closesTime?.value,
      qualifying?.closesOn.citation.citation,
      qualifying?.whereToFile?.value,
    ]).toEqual([
      'nonpartisan',
      '2025-06-10',
      '2025-06-24',
      '17:00',
      'Code of Ala. 1975, 11-46-25(g)',
      'the mayor',
    ]);
    expect([
      qualifying?.fee,
      qualifying?.signatures?.value,
      qualifying?.petitionDue,
      qualifying?.withdrawalDeadline?.value,
      qualifying?.alternatives,
    ]).toEqual([null, { kind: 'none' }, null, '2025-08-25', []]);
    // Hand-worked: June 2029 has its second Tuesday on 12 June and its fourth on 26 June.
    expect([qualifyingOpens(2029, familyHolidays), qualifyingCloses(2029)]).toEqual([
      '2029-06-12',
      '2029-06-26',
    ]);
  });

  it('the notice moves to the next business day when its Tuesday is a holiday', () => {
    // A calendar that makes 12 June 2029 a holiday: qualifying opens Wednesday 13 June.
    const withHoliday: StateHolidays = (year) => ({
      state: 'AL',
      year,
      holidays:
        year === 2029
          ? [
              {
                date: '2029-06-12',
                name: 'a test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://example.org/',
                  quote: 'test',
                  validFrom: '2029-01-01',
                  validTo: null,
                },
              },
            ]
          : [],
    });
    expect(qualifyingOpens(2029, withHoliday)).toBe('2029-06-13');
  });

  it('a runoff, a partisan office or another day takes no filing', () => {
    expect(tracksOf(COUNCIL, RUNOFF_2025)).toEqual([]);
    expect(tracksOf(office({ partisan: true }), AUGUST_2025)).toEqual([]);
    expect(tracksOf(COUNCIL, { ...AUGUST_2025, date: '2025-08-27' })).toEqual([]);
    expect(tracksOf(COUNCIL, { date: '2024-08-27', kind: 'general', party: null })).toEqual([]);
  });

  it('unknown ids throw', () => {
    expect(() =>
      alMunicipalPart.contests(
        { office: office({ schedule: 'al_muni_other' }), year: 2025 },
        familyHolidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      alMunicipalPart.filingTracks(
        { office: office({ trackSet: 'al_muni_other' }), contest: AUGUST_2025 },
        familyHolidays,
      ),
    ).toThrow(RangeError);
  });

  it('no closing hour without a source', () => {
    for (const c of AL_MUNICIPAL_FIXTURES.flatMap((f) => f.cases)) {
      for (const t of tracksOf(office({ ...c.office }), c.contest)) {
        if (t.closesTime !== null) {
          expect(t.closesTime.citation.quote.toLowerCase(), c.id).toContain('5:00 p.m.');
        }
      }
    }
  });

  it('certification is the canvass on the first Tuesday after the election', () => {
    // The Phenix City copy of the 2025 calendar: canvass on 2 September and 30 September 2025.
    expect(rules.certificationDate({ office: COUNCIL, contest: AUGUST_2025 })?.value).toBe(
      '2025-09-02',
    );
    expect(rules.certificationDate({ office: COUNCIL, contest: RUNOFF_2025 })?.value).toBe(
      '2025-09-30',
    );
    expect(
      rules.certificationDate({ office: COUNCIL, contest: AUGUST_2025 })?.citation.citation,
    ).toBe('Code of Ala. 1975, 11-46-55(a)');
    expect(
      rules.certificationDate({ office: COUNCIL, contest: { ...AUGUST_2025, date: '2026-08-25' } }),
    ).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(AL_MUNICIPAL_FIXTURES);
    expect(text.match(/202[789]-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });
});

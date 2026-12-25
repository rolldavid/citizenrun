import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NM_MUNICIPAL_FIXTURES,
  NM_MUNICIPAL_STATE_TEST_FIXTURES,
} from '../../__fixtures__/nm/municipal/index.ts';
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
import { federalHolidays } from '../../dates.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NM_MUNI_LOCAL,
  NM_MUNI_LOCAL_2025,
  NM_MUNI_LOCAL_2027,
  NM_MUNI_LOCAL_DERIVED,
  NM_MUNI_LOCAL_FILING,
  NM_MUNI_OFFICER,
  NM_MUNI_OFFICER_DERIVED,
  NM_MUNI_OFFICER_2026,
  NM_MUNI_OFFICER_FILING,
  NM_MUNI_UNANCHORED,
  nmMunicipalPart,
} from './municipal.ts';

/**
 * The federal list the family test runs on starts in 2021, and the never-roll walk from the 2021
 * regular local election reads the year before it for rolls across the year's end; no date of this
 * family falls near one, so 2020 is given an empty list. New Mexico's own holidays are the state
 * test's.
 */
const familyHolidays = (year: number) => ({
  state: 'NM',
  year,
  holidays: year < 2021 ? [] : federalHolidays(year),
});
const rules = partRulesForTest('NM', nmMunicipalPart, familyHolidays);

// Every filing day is a whole number of weeks before a Tuesday election, so it is a Tuesday. The
// regular local election falls on 2 to 8 November (NMSA 1978, § 1-22-3(A)), so the declaration day
// (70 days before, § 1-22-7(A)) falls on 24 to 30 August and the write-in day (63 days before,
// § 1-22-8.1(C)) on 31 August to 6 September. The municipal officer election falls on 1 to 7 March
// (§ 1-22-3.1(A)), so the declaration day (56 days before, § 1-22-3.1(E)(3)) falls on 4 to 11
// January and the write-in day (49 days before, § 1-22-3.1(E)(4)) on 11 to 18 January. No holiday
// can fall on a Tuesday in those ranges, so § 1-1-22 never moves them.
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nm.nm_muni_local_filing.nonpartisan',
    trackSet: NM_MUNI_LOCAL_FILING,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The declaration day is the seventieth day before a Tuesday election held on 2 to 8 November: always a Tuesday from 24 to 30 August, when no holiday falls',
    },
  },
  {
    id: 'nm.nm_muni_local_filing.write_in',
    trackSet: NM_MUNI_LOCAL_FILING,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The write-in day is the sixty-third day before a Tuesday election held on 2 to 8 November: always a Tuesday from 31 August to 6 September; Labor Day is a Monday',
    },
  },
  {
    id: 'nm.nm_muni_officer_filing.nonpartisan',
    trackSet: NM_MUNI_OFFICER_FILING,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The declaration day is the fifty-sixth day before the first Tuesday in March: always a Tuesday from 4 to 11 January, after New Year and before the third Monday',
    },
  },
  {
    id: 'nm.nm_muni_officer_filing.write_in',
    trackSet: NM_MUNI_OFFICER_FILING,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The write-in day is the forty-ninth day before the first Tuesday in March: always a Tuesday from 11 to 18 January; Martin Luther King Jr. Day is a Monday',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NM',
  rules,
  fixtures: NM_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: [
    'www.sos.nm.gov',
    'www.taosnm.gov',
    'rrnm.gov',
    'www.santafecountynm.gov',
    'nmonesource.com',
  ],
  // Both elections are nonpartisan (NMSA 1978, § 1-22-3(B); § 1-22-3.1(D)(1)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'NM',
    templateKey: 'governing-body-local',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: NM_MUNI_LOCAL,
    trackSet: NM_MUNI_LOCAL_FILING,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const LOCAL_BODY = office({});
const OFFICER_BODY = office({
  templateKey: 'governing-body-officer',
  schedule: NM_MUNI_OFFICER,
  trackSet: NM_MUNI_OFFICER_FILING,
});
const MAYOR_2025 = office({
  templateKey: 'mayor-local-2025-1',
  officeTypeId: 'mayor',
  schedule: NM_MUNI_LOCAL_2025,
  termYears: 4,
});
const MAYOR_2027 = office({
  templateKey: 'mayor-local-2027-1',
  officeTypeId: 'mayor',
  schedule: NM_MUNI_LOCAL_2027,
  termYears: 4,
});
const MAYOR_2026 = office({
  templateKey: 'mayor-officer-2026-1',
  officeTypeId: 'mayor',
  schedule: NM_MUNI_OFFICER_2026,
  trackSet: NM_MUNI_OFFICER_FILING,
  termYears: 4,
});
const ALBUQUERQUE_DISTRICT = office({
  templateKey: 'albuquerque-council-district',
  schedule: NM_MUNI_LOCAL_DERIVED,
  termYears: 4,
});
const RIO_RANCHO_DISTRICT = office({
  templateKey: 'rio-rancho-council-district',
  schedule: NM_MUNI_OFFICER_DERIVED,
  trackSet: NM_MUNI_OFFICER_FILING,
  termYears: 4,
});
/** A result-derived cycle as stage 4 would set it (D-942): the newest regular general's year. */
function derived(first: number): OfficeRef['derivedCycle'] {
  return {
    first,
    every: 4,
    citation: {
      citation: 'certified result',
      sourceUrl: 'https://www.sos.nm.gov/',
      quote: 'certified result',
      validFrom: `${String(first)}-01-01`,
      validTo: null,
    },
  };
}
const UNANCHORED = office({
  templateKey: 'governing-body-unscheduled',
  schedule: NM_MUNI_UNANCHORED,
});

function dates(target: OfficeRef, years: readonly number[]): string[] {
  return years.flatMap((year) => rules.contests({ office: target, year }).map((c) => c.date));
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function tracks(target: OfficeRef, date: string) {
  return rules
    .filingTracks({ office: target, contest: general(date) })
    .map((t) => [
      t.track,
      t.opensOn?.value,
      t.closesOn.value,
      t.closesTime?.value,
      t.whereToFile?.value,
      t.withdrawalDeadline?.value ?? null,
    ]);
}

describe('New Mexico municipal family', () => {
  // The family's elections fall in odd years (the regular local election) and in March of even
  // years (the municipal officer election); the published 2024 and 2026 cycles check is the state
  // test's, over every family's fixtures.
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
  });

  it("the 2020 case reproduces the notice (New Mexico's holidays are the state test's)", () => {
    // 2020 predates the federal holiday list. No holiday falls on Tuesday 7 or Tuesday 14 January
    // 2020, so a calendar of weekends alone already reproduces the Town of Taos's notice.
    const weekendsOnly = partRulesForTest('NM', nmMunicipalPart, (year) => ({
      state: 'NM',
      year,
      holidays: [],
    }));
    expect(
      checkMatchesCalendar({
        ...suite,
        rules: weekendsOnly,
        fixtures: NM_MUNICIPAL_STATE_TEST_FIXTURES,
      }),
    ).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    const ids = [...nmMunicipalPart.schedules, ...nmMunicipalPart.trackSets];
    expect(ids).toEqual([
      'nm_muni_local',
      'nm_muni_local_2025',
      'nm_muni_local_2027',
      'nm_muni_officer',
      'nm_muni_officer_2026',
      'nm_muni_local_derived',
      'nm_muni_officer_derived',
      'nm_muni_unanchored',
      'nm_muni_local_filing',
      'nm_muni_officer_filing',
    ]);
    for (const id of ids) {
      expect(id.startsWith('nm_muni_'), id).toBe(true);
    }
    expect(nmMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of NM_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds).toEqual(['nonpartisan', 'write_in']);
      }
    }
  });

  it('municipalities on two schedules', () => {
    // § 1-22-3(A): the first Tuesday after the first Monday in November of odd years.
    expect(dates(LOCAL_BODY, [2023, 2024, 2025, 2026, 2027])).toEqual([
      '2023-11-07',
      '2025-11-04',
      '2027-11-02',
    ]);
    // § 1-22-3.1(A): the first Tuesday in March of even years.
    expect(dates(OFFICER_BODY, [2023, 2024, 2025, 2026, 2028])).toEqual([
      '2024-03-05',
      '2026-03-03',
      '2028-03-07',
    ]);
    for (const year of [2025, 2026]) {
      for (const contest of rules.contests({ office: LOCAL_BODY, year })) {
        expect([contest.kind, contest.party, contest.electsOutright]).toEqual([
          'general',
          null,
          false,
        ]);
      }
    }
  });

  it("a mayor is elected in its four-year term's years", () => {
    expect(dates(MAYOR_2025, [2023, 2025, 2027, 2029])).toEqual(['2025-11-04', '2029-11-06']);
    expect(dates(MAYOR_2027, [2023, 2025, 2027, 2029])).toEqual(['2023-11-07', '2027-11-02']);
    expect(dates(MAYOR_2026, [2024, 2026, 2028, 2030])).toEqual(['2026-03-03', '2030-03-05']);
    expect(dates(UNANCHORED, [2025, 2026, 2027, 2028])).toEqual([]);
  });

  it("a district councilor is elected only in its derived cycle's years", () => {
    // Albuquerque's districts are staggered between odd- and even-numbered districts and Rio
    // Rancho's elect in part; no source read gives a district's years, so none without a cycle
    // (D-923), and with one only the regular election of its years (D-942).
    expect(dates(ALBUQUERQUE_DISTRICT, [2023, 2025, 2027, 2029])).toEqual([]);
    expect(dates(RIO_RANCHO_DISTRICT, [2024, 2026, 2028, 2030])).toEqual([]);
    expect(
      dates({ ...ALBUQUERQUE_DISTRICT, derivedCycle: derived(2023) }, [2023, 2025, 2027, 2029]),
    ).toEqual(['2023-11-07', '2027-11-02']);
    expect(
      dates({ ...RIO_RANCHO_DISTRICT, derivedCycle: derived(2026) }, [2024, 2026, 2028, 2030]),
    ).toEqual(['2026-03-03', '2030-03-05']);
    // A cycle that falls in the other election's years gives nothing.
    expect(dates({ ...ALBUQUERQUE_DISTRICT, derivedCycle: derived(2024) }, [2024, 2028])).toEqual(
      [],
    );
  });

  it('before the Local Election Act no contest is modelled', () => {
    // The act's first regular local election was in November 2019 and its first municipal officer
    // election in March 2020; the earlier Municipal Election Code's dates are not modelled.
    expect(dates(LOCAL_BODY, [2015, 2017])).toEqual([]);
    expect(dates(OFFICER_BODY, [2016, 2018])).toEqual([]);
    expect(dates(LOCAL_BODY, [2019])).toEqual(['2019-11-05']);
    expect(dates(OFFICER_BODY, [2020])).toEqual(['2020-03-03']);
  });

  it('the filing days of each election', () => {
    // 2027 by hand: 2 November less 70 days is Tuesday 24 August; less 63 days Tuesday 31 August.
    expect(tracks(LOCAL_BODY, '2027-11-02')).toEqual([
      [
        'nonpartisan',
        '2027-08-24',
        '2027-08-24',
        '17:00',
        'the county clerk of the county in which the candidate resides',
        '2027-08-31',
      ],
      [
        'write_in',
        '2027-08-31',
        '2027-08-31',
        '17:00',
        'the county clerk of the county in which the candidate resides',
        null,
      ],
    ]);
    // 2028 by hand: 7 March less 56 days is Tuesday 11 January; less 49 days Tuesday 18 January;
    // withdrawal seven days after the filing day (§ 1-10-6(D)).
    expect(tracks(OFFICER_BODY, '2028-03-07')).toEqual([
      ['nonpartisan', '2028-01-11', '2028-01-11', '17:00', 'the municipal clerk', '2028-01-18'],
      ['write_in', '2028-01-18', '2028-01-18', '17:00', 'the municipal clerk', null],
    ]);
    const [declaration] = rules.filingTracks({
      office: LOCAL_BODY,
      contest: general('2027-11-02'),
    });
    expect(declaration?.closesOn.citation.citation).toBe('NMSA 1978, § 1-22-7(A)');
    expect(declaration?.fee).toBeNull();
    expect(declaration?.signatures).toBeNull();
    expect(
      rules.filingTracks({
        office: LOCAL_BODY,
        contest: { date: '2027-12-07', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of NM_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const t of rules.filingTracks({
          office: office(fixtureCase.office),
          contest: fixtureCase.contest,
        })) {
          expect(t.closesTime?.value, fixtureCase.id).toBe('17:00');
          expect(t.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
        }
      }
    }
  });

  it('no certification date is computed', () => {
    expect(
      rules.certificationDate({ office: LOCAL_BODY, contest: general('2027-11-02') }),
    ).not.toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's New Mexico row, `basis: computed_from_statute`.
    const computed2028 = '2028-02-01';
    for (const fixture of NM_MUNICIPAL_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text.includes(computed2028), fixture.source.title).toBe(false);
      expect(/\b2028-\d\d-\d\d\b/.test(text), fixture.source.title).toBe(false);
    }
  });

  it('run plans pass the shared check', () => {
    expect(nmMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    const kinds: readonly (TrackKind | null)[] = ['nonpartisan', 'write_in', null];
    for (const type of nmMunicipalPart.runPlanOfficeTypes) {
      for (const kind of kinds) {
        for (const on of ['2025-08-26', '2026-01-06']) {
          const plan = nmMunicipalPart.runPlan(type, kind, on);
          if (kind !== 'nonpartisan') {
            expect(plan).toBeNull();
            continue;
          }
          expect(plan).not.toBeNull();
          if (plan === null) continue;
          assertRunPlanTemplate(plan, 'NM');
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
        }
      }
    }
    expect(nmMunicipalPart.runPlan('mayor', 'nonpartisan', '2019-01-01')).toBeNull();
    expect(nmMunicipalPart.runPlan('school-board', 'nonpartisan', '2025-08-26')).toBeNull();
  });
});

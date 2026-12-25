import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { KY_MUNICIPAL_FIXTURES } from '../../__fixtures__/ky/municipal/index.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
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
import { fixtureDerivedCycle, withDerivedCycle } from '../../testing/derived-cycle.ts';
import { TUESDAY, federalHolidays } from '../../dates.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  KY_MUNI_BIENNIAL,
  KY_MUNI_METRO,
  KY_MUNI_NONPARTISAN,
  KY_MUNI_NONPARTISAN_NO_PRIMARY,
  KY_MUNI_PARTISAN,
  KY_MUNI_QUADRENNIAL,
  KY_MUNI_URBAN_COUNTY,
  KY_MUNI_URBAN_COUNTY_FILING,
  filingOpens,
  juneFilingDeadline,
  kyMunicipalPart,
  primaryDay,
  primaryFilingDeadline,
} from './municipal.ts';

// The family test runs on the federal holiday list (D-950) with the one day of KRS 2.110(1) that can
// meet a date of this family: the third day of June, Confederate Memorial Day, on which the
// independent's June Tuesday falls when 2 June is a Monday. The state's whole list is the statewide
// family's; the state test runs these fixtures on it.
const KRS_2_110 = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=46';
const JUNE_THIRD = (year: number) => ({
  date: `${String(year)}-06-03`,
  name: 'Confederate Memorial Day',
  citation: {
    citation: 'KRS 2.110(1)',
    sourceUrl: KRS_2_110,
    quote: 'the third day of June (Confederate Memorial Day, and Jefferson Davis Day)',
    validFrom: '1992-07-14',
    validTo: null,
  },
});
const rules = partRulesForTest('KY', kyMunicipalPart, (year) => ({
  state: 'KY',
  year,
  holidays: [...federalHolidays(year), JUNE_THIRD(year)],
}));

// The closing dates only: the opening Wednesday of the 2022 cycle falls in 2021, whose holiday
// calendar needs the 2020 federal list, which the module does not hold.
const FIELDS = ['closesOn', 'petitionDue'] as const;

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ky.ky_muni_partisan.party_primary',
    trackSet: KY_MUNI_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: [...FIELDS],
      reason: `Papers close on the first Friday following the first Monday in January (KRS 83A.045(1)(a)), always January 5 to 11, when no holiday falls on a Friday (New Year's Day is January 1, Martin Luther King Jr. Day the third Monday); the 2022 calendar's one-year date, January 25, 2022, was a Tuesday`,
    },
  },
  {
    id: 'ky.ky_muni_partisan.independent',
    trackSet: KY_MUNI_PARTISAN,
    track: 'independent',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: TUESDAY },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-06-03', expected: '2036-06-04' },
      reason:
        "An independent's papers close on the first Tuesday after the first Monday in June (KRS 83A.045(1)(b)), June 2 to 8; it falls on 3 June, Confederate Memorial Day (KRS 2.110(1)), when 2 June is a Monday, and KRS 446.030(1)(a) carries it to the next day. The 2022, 2024 and 2026 calendars show no move (June 7, 4 and 2), and 2036 is the first even year that has it.",
    },
  },
  {
    id: 'ky.ky_muni_nonpartisan.nonpartisan',
    trackSet: KY_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: [...FIELDS],
      reason: `Nonpartisan papers close on the first Friday following the first Monday in January (KRS 83A.045(2)(a)), always January 5 to 11, when no holiday falls on a Friday; the 2022 calendar's one-year date, January 25, 2022, was a Tuesday`,
    },
  },
  {
    id: 'ky.ky_muni_nonpartisan_no_primary.nonpartisan',
    trackSet: KY_MUNI_NONPARTISAN_NO_PRIMARY,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: TUESDAY },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-06-03', expected: '2036-06-04' },
      reason:
        'Nonpartisan cities that waive the primary close on the first Tuesday after the first Monday in June (KRS 83A.045(2)(b)), June 2 to 8; it falls on 3 June, Confederate Memorial Day (KRS 2.110(1)), when 2 June is a Monday, and KRS 446.030(1)(a) carries it to the next day. The 2022, 2024 and 2026 calendars show no move (June 7, 4 and 2), and 2036 is the first even year that has it.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'KY',
  rules,
  fixtures: KY_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['elect.ky.gov', 'apps.legislature.ky.gov'],
  partisanOfficeTypes: ['mayor', 'city-council'],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'KY',
    templateKey: 'ky-muni-legislative-body',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '21111',
    partisan: true,
    schedule: KY_MUNI_BIENNIAL,
    trackSet: KY_MUNI_PARTISAN,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COUNCIL = office({});
const NONPARTISAN_COUNCIL = office({
  templateKey: 'ky-muni-nonpartisan-council',
  partisan: false,
  trackSet: KY_MUNI_NONPARTISAN,
});
const NONPARTISAN_JUNE_COUNCIL = office({
  templateKey: 'ky-muni-legislative-body-nonpartisan-june',
  partisan: false,
  trackSet: KY_MUNI_NONPARTISAN_NO_PRIMARY,
});
const MAYOR = office({
  templateKey: 'ky-muni-mayor',
  officeTypeId: 'mayor',
  schedule: KY_MUNI_QUADRENNIAL,
  termYears: 4,
});
const METRO_COUNCIL = office({
  templateKey: 'ky-muni-louisville-council',
  partisan: false,
  schedule: KY_MUNI_METRO,
  trackSet: KY_MUNI_NONPARTISAN,
  termYears: 4,
});
const URBAN_COUNTY_COUNCIL = office({
  templateKey: 'ky-muni-lexington-council-district',
  countyGeoid: '21067',
  partisan: null,
  schedule: KY_MUNI_URBAN_COUNTY,
  trackSet: KY_MUNI_URBAN_COUNTY_FILING,
});

const PRIMARY_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function tracksOf(target: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: target, contest });
}

function trackOf(target: OfficeRef, contest: ContestRef, kind: TrackKind) {
  return tracksOf(target, contest).find((t) => t.track === kind);
}

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

describe('Kentucky municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the published 2024 and 2026 calendars are present', checkCyclesPresent],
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

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of the fragment is asserted where the fragment is read:
    // pipeline/stages/pilots/ky.municipal.test.ts (this package reads no file).
    expect(kyMunicipalPart.family).toBe('municipal');
    expect([...kyMunicipalPart.schedules, ...kyMunicipalPart.trackSets]).toEqual([
      'ky_muni_biennial',
      'ky_muni_quadrennial',
      'ky_muni_metro',
      'ky_muni_urban_county',
      'ky_muni_partisan',
      'ky_muni_nonpartisan',
      'ky_muni_nonpartisan_no_primary',
      'ky_muni_urban_county_filing',
    ]);
    for (const id of [...kyMunicipalPart.schedules, ...kyMunicipalPart.trackSets]) {
      expect(id.startsWith('ky_muni_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const cases = KY_MUNICIPAL_FIXTURES.flatMap((f) => f.cases);
    expect(cases.length).toBe(16);
    for (const c of cases) {
      const kinds = tracksOf(office({ ...c.office }), c.contest).map((t) => t.track);
      expect(kinds.length, c.id).toBe(1);
      expect(new Set(kinds).size, c.id).toBe(kinds.length);
    }
    expect(tracksOf(COUNCIL, PRIMARY_2026).map((t) => t.track)).toEqual(['party_primary']);
    expect(tracksOf(COUNCIL, GENERAL_2026).map((t) => t.track)).toEqual(['independent']);
    expect(tracksOf(NONPARTISAN_COUNCIL, GENERAL_2026).map((t) => t.track)).toEqual([
      'nonpartisan',
    ]);
    // A nonpartisan office has no primary contest to file for.
    expect(tracksOf(NONPARTISAN_COUNCIL, PRIMARY_2026)).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    expect(kyMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    for (const type of kyMunicipalPart.runPlanOfficeTypes) {
      for (const kind of ['party_primary', 'independent', 'nonpartisan'] as const) {
        const t = kyMunicipalPart.runPlan(type, kind, '2026-01-09');
        expect(t, `${type} ${kind}`).not.toBeNull();
        if (t === null) continue;
        assertRunPlanTemplate(t, 'KY');
        expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(t.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
          'KRS 83A.045(1)(a)',
        );
      }
      expect(kyMunicipalPart.runPlan(type, 'write_in', '2026-01-09')).toBeNull();
      expect(kyMunicipalPart.runPlan(type, null, '2026-01-09')).toBeNull();
      expect(kyMunicipalPart.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    expect(kyMunicipalPart.runPlan('county-clerk', 'party_primary', '2026-01-09')).toBeNull();
  });

  it('the primary filing window', () => {
    const t = trackOf(COUNCIL, PRIMARY_2026, 'party_primary');
    expect([
      t?.opensOn?.value,
      t?.closesOn.value,
      t?.petitionOpens?.value,
      t?.petitionDue?.value,
      t?.closesTime?.value,
    ]).toEqual(['2025-11-05', '2026-01-09', '2025-11-05', '2026-01-09', '16:00']);
    expect(t?.closesOn.citation.citation).toBe('KRS 83A.045(1)(a) and (2)(a)');
    expect(t?.closesTime?.citation.quote).toContain('4 p.m. local time');
    expect(t?.whereToFile?.value).toBe('the county clerk');
    expect(t?.signatures?.value).toEqual({ kind: 'fixed', count: 2 });
    expect(t?.fee).toBeNull();
    // The 2022 calendar's one-year deadline (HB 172).
    const t2022 = trackOf(COUNCIL, { ...PRIMARY_2026, date: '2022-05-17' }, 'party_primary');
    expect([t2022?.opensOn?.value, t2022?.closesOn.value]).toEqual(['2021-11-03', '2022-01-25']);
    expect(t2022?.closesOn.citation.quote).toContain('changed by HB 172');
    // The 2028 dates the statute's arithmetic gives, which the Secretary of State's 2028 packets
    // print; asserted here, never in a fixture.
    expect([filingOpens(2028), primaryFilingDeadline(2028), juneFilingDeadline(2028)]).toEqual([
      '2027-11-03',
      '2028-01-07',
      '2028-06-06',
    ]);
    expect(primaryDay(2028)).toBe('2028-05-16');
  });

  it("an independent's petition is due in June", () => {
    const t = trackOf(COUNCIL, GENERAL_2026, 'independent');
    expect([
      t?.opensOn?.value,
      t?.closesOn.value,
      t?.closesTime?.value,
      t?.signatures?.value,
    ]).toEqual(['2025-11-05', '2026-06-02', '16:00', { kind: 'fixed', count: 2 }]);
    expect(t?.closesOn.citation.citation).toBe('KRS 83A.045(1)(b)');
  });

  it('the June deadline moves past Confederate Memorial Day', () => {
    // 2036: 2 June is a Monday, so the first Tuesday after it is 3 June (KRS 2.110(1)); KRS
    // 446.030(1)(a) carries the deadline to Wednesday 4 June. 2028's Tuesday is 6 June.
    expect(juneFilingDeadline(2036)).toBe('2036-06-03');
    const t2036 = trackOf(COUNCIL, { ...GENERAL_2026, date: '2036-11-04' }, 'independent');
    expect([t2036?.closesOn.value, t2036?.petitionDue?.value]).toEqual([
      '2036-06-04',
      '2036-06-04',
    ]);
    const t2028 = trackOf(COUNCIL, { ...GENERAL_2026, date: '2028-11-07' }, 'independent');
    expect(t2028?.closesOn.value).toBe('2028-06-06');
  });

  it("the county clerk's fee is given from the 2028 cycle", () => {
    // KRS 64.012(1)(v) as in force from 15 July 2026: $50.00 for a candidate for "other office".
    const primary2028 = { date: '2028-05-16', kind: 'primary', party: 'democratic' } as const;
    const general2028 = { date: '2028-11-07', kind: 'general', party: null } as const;
    for (const [target, contest, kind] of [
      [COUNCIL, primary2028, 'party_primary'],
      [COUNCIL, general2028, 'independent'],
      [NONPARTISAN_COUNCIL, general2028, 'nonpartisan'],
    ] as const) {
      const fee = trackOf(target, contest, kind)?.fee;
      expect(fee?.value, kind).toEqual({ kind: 'fixed', cents: 5000 });
      expect(fee?.citation.citation).toBe('KRS 64.012(1)(v)');
      expect(fee?.citation.quote.endsWith('$50.00')).toBe(true);
    }
    // The text in force before 15 July 2026 was not read: no fee for the 2026 cycle.
    expect(trackOf(COUNCIL, PRIMARY_2026, 'party_primary')?.fee).toBeNull();
  });

  it('a nonpartisan candidate files by the primary deadline with two signers', () => {
    const t = trackOf(NONPARTISAN_COUNCIL, GENERAL_2026, 'nonpartisan');
    expect([t?.opensOn?.value, t?.closesOn.value, t?.signatures?.value]).toEqual([
      '2025-11-05',
      '2026-01-09',
      { kind: 'fixed', count: 2 },
    ]);
    expect(t?.signatures?.citation.citation).toBe('KRS 83A.170(3)');
  });

  it('a nonpartisan city that waives the primary files by the early-June deadline', () => {
    const t2026 = trackOf(NONPARTISAN_JUNE_COUNCIL, GENERAL_2026, 'nonpartisan');
    expect([
      t2026?.opensOn?.value,
      t2026?.closesOn.value,
      t2026?.closesTime?.value,
      t2026?.signatures?.value,
    ]).toEqual(['2025-11-05', '2026-06-02', '16:00', { kind: 'fixed', count: 2 }]);
    expect(t2026?.closesOn.citation.citation).toBe('KRS 83A.045(2)(b)');
    expect(t2026?.signatures?.citation.citation).toBe('KRS 83A.170(3)');
    expect(tracksOf(NONPARTISAN_JUNE_COUNCIL, PRIMARY_2026)).toEqual([]);

    const t2028 = trackOf(
      NONPARTISAN_JUNE_COUNCIL,
      { date: '2028-11-07', kind: 'general', party: null },
      'nonpartisan',
    );
    expect([t2028?.opensOn?.value, t2028?.closesOn.value, t2028?.fee?.value]).toEqual([
      '2027-11-03',
      '2028-06-06',
      { kind: 'fixed', cents: 5000 },
    ]);

    const t2036 = trackOf(
      NONPARTISAN_JUNE_COUNCIL,
      { date: '2036-11-04', kind: 'general', party: null },
      'nonpartisan',
    );
    expect([t2036?.closesOn.value, t2036?.petitionDue?.value]).toEqual([
      '2036-06-04',
      '2036-06-04',
    ]);
  });

  it('councils are elected at every regular election', () => {
    expect(contestsOf(COUNCIL, 2028)).toEqual([
      ['2028-05-16', 'primary', 'democratic'],
      ['2028-05-16', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    for (const year of [2025, 2027, 2029]) {
      expect(contestsOf(COUNCIL, year)).toEqual([]);
    }
    // No cited calendar is held for the cycles before 2022.
    expect(contestsOf(COUNCIL, 2020)).toEqual([]);
    expect(rules.contests({ office: COUNCIL, year: 2028 }).every((c) => !c.electsOutright)).toBe(
      true,
    );
  });

  it('a nonpartisan city primary is not a contest', () => {
    expect(contestsOf(NONPARTISAN_COUNCIL, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(NONPARTISAN_COUNCIL, 2028)).toEqual([['2028-11-07', 'general', null]]);
  });

  it('mayors are elected only on their derived cycle', () => {
    // No source anchors a city's four-year years (D-923).
    for (const year of [2026, 2028, 2030]) {
      expect(contestsOf(MAYOR, year)).toEqual([]);
    }
    const onCycle = withDerivedCycle(MAYOR, fixtureDerivedCycle(2022, 4));
    expect(contestsOf(onCycle, 2030)).toEqual([
      ['2030-05-21', 'primary', 'democratic'],
      ['2030-05-21', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    expect(contestsOf(onCycle, 2028)).toEqual([]);
    // A cycle in odd years meets no regular election.
    expect(contestsOf(withDerivedCycle(MAYOR, fixtureDerivedCycle(2023, 4)), 2027)).toEqual([]);
    // A two-year council keeps its years whatever its derived cycle.
    expect(contestsOf(withDerivedCycle(COUNCIL, fixtureDerivedCycle(2024, 4)), 2026)).toHaveLength(
      3,
    );
  });

  it("the consolidated local government's nonpartisan elections begin in 2026", () => {
    expect(contestsOf(METRO_COUNCIL, 2026)).toEqual([]);
    const onCycle = withDerivedCycle(METRO_COUNCIL, fixtureDerivedCycle(2022, 4));
    expect(contestsOf(onCycle, 2022)).toEqual([]);
    expect(contestsOf(onCycle, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(onCycle, 2030)).toEqual([['2030-11-05', 'general', null]]);
    expect(contestsOf(onCycle, 2028)).toEqual([]);
    const [general] = rules.contests({ office: onCycle, year: 2026 });
    expect(general?.dateCitation.citation).toBe('KRS 67C.105(2)(a)');
    expect(tracksOf(onCycle, GENERAL_2026).map((t) => t.track)).toEqual(['nonpartisan']);
  });

  it("the urban county government's offices have no filing track", () => {
    expect(contestsOf(URBAN_COUNTY_COUNCIL, 2026)).toEqual([]);
    const onCycle = withDerivedCycle(URBAN_COUNTY_COUNCIL, fixtureDerivedCycle(2024, 2));
    expect(contestsOf(onCycle, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(tracksOf(onCycle, GENERAL_2026)).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const c of KY_MUNICIPAL_FIXTURES.flatMap((f) => f.cases)) {
      for (const t of tracksOf(office({ ...c.office }), c.contest)) {
        if (t.closesTime !== null) {
          expect(t.closesTime.value, c.id).toBe('16:00');
          expect(t.closesTime.citation.quote, c.id).toContain('4 p.m.');
          expect(c.quote, c.id).toContain('4:00 PM');
        }
      }
    }
  });

  it('an unknown schedule or track set is refused by the part', () => {
    const holidays = (year: number) => ({ state: 'KY', year, holidays: [] });
    expect(() =>
      kyMunicipalPart.contests(
        { office: office({ schedule: 'ky_muni_other' }), year: 2026 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      kyMunicipalPart.filingTracks(
        { office: office({ trackSet: 'ky_muni_other' }), contest: GENERAL_2026 },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('certification has no date', () => {
    expect(rules.certificationDate({ office: COUNCIL, contest: GENERAL_2026 })).not.toBeNull();
  });

  it('no computed 2028 or later date in a fixture', () => {
    const text = JSON.stringify(KY_MUNICIPAL_FIXTURES);
    expect(text.match(/20(2[89]|[3-9]\d)-\d\d-\d\d/g)).toBeNull();
    expect(text.match(/20\d\d-\d\d-\d\d/g)?.length).toBeGreaterThan(0);
  });
});

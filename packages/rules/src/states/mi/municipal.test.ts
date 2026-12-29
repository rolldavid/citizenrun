// Michigan's municipal family part, run alone on the federal holiday list (a family other than the
// statewide one gives none). Every expected date is worked by hand from the calendars the fixtures
// quote and the sections the part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MI_MUNICIPAL_FIXTURES,
  MI_MUNICIPAL_STATUTE_CASES,
} from '../../__fixtures__/mi/municipal/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MI_MUNI_CITY_EVEN_NONPARTISAN,
  MI_MUNI_CITY_ODD_NONPARTISAN,
  MI_MUNI_DETROIT,
  MI_MUNI_GR_BIENNIAL,
  MI_MUNI_GR_GUBERNATORIAL,
  MI_MUNI_GR_PRESIDENTIAL,
  MI_MUNI_TOWNSHIP,
  MI_MUNI_TOWNSHIP_PARTISAN,
  MI_MUNI_VILLAGE,
  MI_MUNI_VILLAGE_NONPARTISAN,
  MI_MUNI_WARREN,
  miMunicipalPart,
  miMuniPrimary,
} from './municipal.ts';

const rules = partRulesForTest('MI', miMunicipalPart);
const EVERY_FIXTURE = [...MI_MUNICIPAL_FIXTURES, ...MI_MUNICIPAL_STATUTE_CASES];

const APRIL_TUESDAY_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The petition is due by 4 p.m. of the fifteenth Tuesday before the August primary (MCL 168.349(1), 168.644f(1), 168.646a(1)). The primary is the Tuesday after the first Monday in August, 2 to 8 August, so the deadline is a Tuesday from 19 to 25 April. MCL 168.13 moves a day off a Saturday, Sunday or legal holiday, but no holiday of MCL 435.101 or of the federal list falls in April.',
};
const QUALIFYING_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'A qualifying petition is due by 4 p.m. of the 110th day before the November election (MCL 168.590c(2)). The election is a Tuesday from 2 to 8 November, so the deadline is a Thursday from 15 to 21 July. The only July holiday is July 4, with the Monday after it when it is a Sunday (MCL 435.102), so no deadline can meet one.',
};
const VILLAGE_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'A village nominating petition is due by 4 p.m. on the fifteenth Tuesday before the general November election (MCL 168.381(4)). The election is a Tuesday from 2 to 8 November, so the deadline is a Tuesday from 19 to 25 July, after July 4 and the Monday that observes it. The 2022, 2024 and 2026 calendars show 26 July, 23 July and 21 July, none moved.',
};
const WRITE_IN_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    "A write-in candidate's declaration of intent is due by 4 p.m. on the second Friday before the election (MCL 168.737a(1)): for an August primary on 2 to 8 August a Friday from 22 to 28 July, for a November general on 2 to 8 November a Friday from 23 to 29 October. No holiday falls on either range (Columbus Day is a Monday, Veterans Day November 11).",
};
const TOWNSHIP_AWAITED =
  "The Bureau of Elections' 2016 and 2020 Michigan Election Dates booklets (read on Montcalm County's site: 19 April 2016 and 21 April 2020 for the petitions) wait for a Michigan holiday list that reaches those years; the 2028 calendar, once published, replaces the statute cases.";
const CITY_ODD_AWAITED =
  "The Bureau of Elections' 2021 and 2023 Michigan Election Dates booklets on michigan.gov, which answered every automated request with an Access Denied page; each replaces a statute case when a copy is read from an election authority's own host.";

const sparse = (
  publishedYears: readonly number[],
  awaited: string,
  roll: RuleDeclaration['rolled'],
  reason: string,
): RuleDeclaration['rolled'] => {
  if ('sparse' in roll) {
    throw new Error('a sparse declaration wraps a roll proof');
  }
  return { sparse: true, publishedYears, awaited, roll, reason };
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mi.mi_muni_township_partisan.party_primary',
    trackSet: MI_MUNI_TOWNSHIP_PARTISAN,
    track: 'party_primary',
    rolled: sparse(
      [2024],
      TOWNSHIP_AWAITED,
      APRIL_TUESDAY_NEVER_ROLLS,
      'Township officers are elected every fourth year from 1980 (MCL 168.358(1), 168.362(1)); 2024 is the published year the holiday lists reach, and the 2032 and 2036 statute cases are worked by hand from MCL 168.349 and 168.351.',
    ),
  },
  {
    id: 'mi.mi_muni_township_partisan.independent',
    trackSet: MI_MUNI_TOWNSHIP_PARTISAN,
    track: 'independent',
    rolled: sparse(
      [2024],
      TOWNSHIP_AWAITED,
      QUALIFYING_NEVER_ROLLS,
      'Township officers are elected every fourth year from 1980; 2024 is the published year the holiday lists reach, and the 2032 and 2036 statute cases are worked by hand from MCL 168.590c.',
    ),
  },
  {
    id: 'mi.mi_muni_township_partisan.write_in',
    trackSet: MI_MUNI_TOWNSHIP_PARTISAN,
    track: 'write_in',
    rolled: sparse(
      [2024],
      TOWNSHIP_AWAITED,
      WRITE_IN_NEVER_ROLLS,
      'Township officers are elected every fourth year from 1980; 2024 is the published year the holiday lists reach, and the 2032 and 2036 statute cases are worked by hand from MCL 168.737a(1).',
    ),
  },
  {
    id: 'mi.mi_muni_village_nonpartisan.nonpartisan',
    trackSet: MI_MUNI_VILLAGE_NONPARTISAN,
    track: 'nonpartisan',
    rolled: VILLAGE_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_muni_village_nonpartisan.write_in',
    trackSet: MI_MUNI_VILLAGE_NONPARTISAN,
    track: 'write_in',
    rolled: WRITE_IN_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_muni_city_even_nonpartisan.nonpartisan',
    trackSet: MI_MUNI_CITY_EVEN_NONPARTISAN,
    track: 'nonpartisan',
    rolled: APRIL_TUESDAY_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_muni_city_even_nonpartisan.write_in',
    trackSet: MI_MUNI_CITY_EVEN_NONPARTISAN,
    track: 'write_in',
    rolled: WRITE_IN_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_muni_city_odd_nonpartisan.nonpartisan',
    trackSet: MI_MUNI_CITY_ODD_NONPARTISAN,
    track: 'nonpartisan',
    rolled: sparse(
      [2025],
      CITY_ODD_AWAITED,
      APRIL_TUESDAY_NEVER_ROLLS,
      "The Grand Haven City Clerk's 2025 notice is the one odd year publication in reach; the 2029 and 2033 statute cases are worked by hand from MCL 168.644f(1) and 168.322a.",
    ),
  },
];

/** Township officers are nominated at each party's primary, so both township types are partisan. */
const PARTISAN_OFFICE_TYPES = ['township-board', 'township-officer'];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'MI',
    rules,
    fixtures: EVERY_FIXTURE,
    declaredRules,
    // The Legislature's host, the county clerks' hosts that publish the Bureau's calendars, and the
    // city clerk's host that publishes its 2025 notice.
    officialHosts: [
      'www.legislature.mi.gov',
      'www.cheboygancounty.net',
      'montcalmcountymi.gov',
      'www.waynecountymi.gov',
      'grandhaven.org',
    ],
    partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MI',
    templateKey: 'mi-muni-township-supervisor',
    officeTypeId: 'township-board',
    jurisdictionKind: 'township',
    countyGeoid: null,
    partisan: true,
    schedule: MI_MUNI_TOWNSHIP,
    trackSet: MI_MUNI_TOWNSHIP_PARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: 4_000,
    derivedCycle: null,
    ...partial,
  };
}

const SUPERVISOR = office({});
const VILLAGE_TRUSTEES = office({
  templateKey: 'mi-muni-village-trustees',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  partisan: false,
  schedule: MI_MUNI_VILLAGE,
  trackSet: MI_MUNI_VILLAGE_NONPARTISAN,
});
const DETROIT_MAYOR = office({
  templateKey: 'detroit-mayor',
  officeTypeId: 'mayor',
  jurisdictionKind: 'city',
  partisan: false,
  schedule: MI_MUNI_DETROIT,
  trackSet: MI_MUNI_CITY_ODD_NONPARTISAN,
  population: 645_705,
});
const DETROIT_COUNCIL = office({
  ...DETROIT_MAYOR,
  templateKey: 'detroit-council-district',
  officeTypeId: 'city-council',
});
const WARREN_MAYOR = office({
  ...DETROIT_MAYOR,
  templateKey: 'warren-mayor',
  schedule: MI_MUNI_WARREN,
});
const GR = (templateKey: string, schedule: string) =>
  office({
    templateKey,
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    partisan: null,
    schedule,
    trackSet: MI_MUNI_CITY_EVEN_NONPARTISAN,
    termYears: null,
  });

const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
const kinds = (o: OfficeRef, c: ContestRef): TrackKind[] =>
  rules.filingTracks({ office: o, contest: c }).map((t) => t.track);
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });
const primary = (date: string, party: string | null = null): ContestRef => ({
  date,
  kind: 'primary',
  party,
});

describe('MI municipal part', () => {
  it('ids carry the family prefix', () => {
    const ids = [...miMunicipalPart.schedules, ...miMunicipalPart.trackSets];
    expect(ids).toEqual([
      'mi_muni_township',
      'mi_muni_village',
      'mi_muni_detroit',
      'mi_muni_warren',
      'mi_muni_city_odd_biennial',
      'mi_muni_city_odd_2023',
      'mi_muni_city_odd_2025',
      'mi_muni_gr_presidential',
      'mi_muni_gr_gubernatorial',
      'mi_muni_gr_biennial',
      'mi_muni_township_partisan',
      'mi_muni_village_nonpartisan',
      'mi_muni_city_odd_nonpartisan',
      'mi_muni_city_even_nonpartisan',
    ]);
    // Each is named by an entry of data/templates/mi/municipal.yaml: the family's expansion test
    // (pipeline/stages/pilots/mi.municipal.test.ts) checks it, as this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('mi_muni_'), id).toBe(true);
    }
    expect(miMunicipalPart.family).toBe('municipal');
  });

  it('odd-year home rule city schedules produce 2027 elections with April 20, 2027 filing deadline', () => {
    const biennialMayor = office({
      templateKey: 'mi-city-odd-biennial-mayor',
      officeTypeId: 'mayor',
      schedule: 'mi_muni_city_odd_biennial',
      trackSet: 'mi_muni_city_odd_nonpartisan',
      termYears: 2,
    });
    const cycle2023Mayor = office({
      templateKey: 'mi-city-odd-2023-mayor',
      officeTypeId: 'mayor',
      schedule: 'mi_muni_city_odd_2023',
      trackSet: 'mi_muni_city_odd_nonpartisan',
      termYears: 4,
    });
    const cycle2025Mayor = office({
      templateKey: 'mi-city-odd-2025-mayor',
      officeTypeId: 'mayor',
      schedule: 'mi_muni_city_odd_2025',
      trackSet: 'mi_muni_city_odd_nonpartisan',
      termYears: 4,
    });

    const odd2027 = [
      ['2027-08-03', 'primary', null],
      ['2027-11-02', 'general', null],
    ];
    expect(rules.contests({ office: biennialMayor, year: 2026 })).toEqual([]);
    expect(
      rules.contests({ office: biennialMayor, year: 2027 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual(odd2027);
    expect(
      rules.contests({ office: cycle2023Mayor, year: 2027 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual(odd2027);
    expect(rules.contests({ office: cycle2025Mayor, year: 2027 })).toEqual([]);
    expect(
      rules.contests({ office: cycle2025Mayor, year: 2029 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2029-08-07', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);

    // MCL 168.644f(1): fifteenth Tuesday before the August 3, 2027 primary is April 20, 2027.
    const [petition] = rules.filingTracks({
      office: biennialMayor,
      contest: primary('2027-08-03'),
    });
    expect([petition?.track, petition?.closesOn.value, petition?.closesTime?.value]).toEqual([
      'nonpartisan',
      '2027-04-20',
      '16:00',
    ]);
  });

  it('the primary date is computed from the code', () => {
    // MCL 168.345, 168.641(1)(b): the Tuesday after the first Monday in August.
    expect([2022, 2024, 2025, 2026].map(miMuniPrimary)).toEqual([
      '2022-08-02',
      '2024-08-06',
      '2025-08-05',
      '2026-08-04',
    ]);
  });

  it('township officers are elected every fourth year from 1980', () => {
    // MCL 168.358(1), 168.362(1): 1980 and every fourth year, so 2024 and 2032, never 2026 or
    // 2030. In 2032 the first Monday in August is 2 August and the first in November 1 November.
    const cycle = (p: string, g: string) => [
      `${p} primary democratic`,
      `${p} primary republican`,
      `${g} general null`,
    ];
    expect(dates(SUPERVISOR, 2024)).toEqual(cycle('2024-08-06', '2024-11-05'));
    expect(dates(SUPERVISOR, 2025)).toEqual([]);
    expect(dates(SUPERVISOR, 2026)).toEqual([]);
    expect(dates(SUPERVISOR, 2030)).toEqual([]);
    expect(dates(SUPERVISOR, 2032)).toEqual(cycle('2032-08-03', '2032-11-02'));
  });

  it('a township candidate files a petition or pays $100, by population', () => {
    // MCL 168.349: the petition or the $100 fee; MCL 168.544f's partisan column for a township of
    // 4,000 (3 to 10) and of 60,000 (100 to 200).
    const [petition] = rules.filingTracks({
      office: SUPERVISOR,
      contest: primary('2024-08-06', 'democratic'),
    });
    expect([petition?.track, petition?.fee?.value, petition?.signatures?.value]).toEqual([
      'party_primary',
      { kind: 'fixed', cents: 10_000 },
      { kind: 'none' },
    ]);
    expect(petition?.alternatives).toEqual([
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: expect.objectContaining({ value: { kind: 'range', min: 3, max: 10 } }),
      },
    ]);
    const [large] = rules.filingTracks({
      office: office({ population: 60_000 }),
      contest: primary('2024-08-06', 'republican'),
    });
    expect(large?.alternatives[0]?.signatures.value).toEqual({ kind: 'range', min: 100, max: 200 });
    const [unknown] = rules.filingTracks({
      office: office({ population: null }),
      contest: primary('2024-08-06', 'republican'),
    });
    expect(unknown?.alternatives).toEqual([]);
  });

  it('an independent township candidate files a qualifying petition by population', () => {
    // MCL 168.544f and 168.590b(1): 15 to 30 signatures under 10,000 people (9-30 table with the
    // 15-signature floor), 60 to 150 for 10,000-24,999, 300 to 600 for 50,000-74,999, null when
    // population is unknown; due 110 days before the general (MCL 168.590c(2)).
    const [qualifying] = rules.filingTracks({ office: SUPERVISOR, contest: general('2024-11-05') });
    expect([
      qualifying?.track,
      qualifying?.closesOn.value,
      qualifying?.signatures?.value,
      qualifying?.signatures?.citation.citation,
    ]).toEqual([
      'independent',
      '2024-07-18',
      { kind: 'range', min: 15, max: 30 },
      'MCL 168.544f; MCL 168.590b(1)',
    ]);
    const [mid] = rules.filingTracks({
      office: office({ population: 15_000 }),
      contest: general('2024-11-05'),
    });
    expect([mid?.signatures?.value, mid?.signatures?.citation.citation]).toEqual([
      { kind: 'range', min: 60, max: 150 },
      'MCL 168.544f',
    ]);
    const [large] = rules.filingTracks({
      office: office({ population: 60_000 }),
      contest: general('2024-11-05'),
    });
    expect(large?.signatures?.value).toEqual({ kind: 'range', min: 300, max: 600 });
    const [unknown] = rules.filingTracks({
      office: office({ population: null }),
      contest: general('2024-11-05'),
    });
    expect(unknown?.signatures).toBeNull();
  });

  it('villages are elected at every even year general, with no primary', () => {
    // MCL 168.642(5).
    expect(dates(VILLAGE_TRUSTEES, 2024)).toEqual(['2024-11-05 general null']);
    expect(dates(VILLAGE_TRUSTEES, 2025)).toEqual([]);
    expect(dates(VILLAGE_TRUSTEES, 2026)).toEqual(['2026-11-03 general null']);
    expect(kinds(VILLAGE_TRUSTEES, general('2026-11-03'))).toEqual(['nonpartisan', 'write_in']);
    const [petition] = rules.filingTracks({
      office: VILLAGE_TRUSTEES,
      contest: general('2026-11-03'),
    });
    expect([
      petition?.closesOn.citation.citation,
      petition?.fee?.value,
      petition?.signatures?.value,
      petition?.signatures?.citation.citation,
    ]).toEqual([
      'MCL 168.381(4)',
      { kind: 'none' },
      { kind: 'range', min: 6, max: 20 },
      'MCL 168.544f',
    ]);

    const [largeVillage] = rules.filingTracks({
      office: { ...VILLAGE_TRUSTEES, population: 15_000 },
      contest: general('2026-11-03'),
    });
    expect(largeVillage?.signatures?.value).toEqual({ kind: 'range', min: 40, max: 100 });

    const [unknownVillage] = rules.filingTracks({
      office: { ...VILLAGE_TRUSTEES, population: null },
      contest: general('2026-11-03'),
    });
    expect(unknownVillage?.signatures).toBeNull();
  });

  it("Detroit's officers are elected in 2013 and every fourth year", () => {
    // Detroit City Charter, sec. 3-105.
    expect(dates(DETROIT_MAYOR, 2025)).toEqual([
      '2025-08-05 primary null',
      '2025-11-04 general null',
    ]);
    expect(dates(DETROIT_MAYOR, 2027)).toEqual([]);
    expect(dates(DETROIT_MAYOR, 2029)).toEqual([
      '2029-08-07 primary null',
      '2029-11-06 general null',
    ]);
    expect(rules.contests({ office: DETROIT_MAYOR, year: 2025 })[1]?.dateCitation.citation).toBe(
      'Detroit City Charter, sec. 3-105',
    );
  });

  it("a Detroit mayor's petition counts from the last vote for the office", () => {
    const [petition] = rules.filingTracks({
      office: DETROIT_MAYOR,
      contest: primary('2025-08-05'),
    });
    expect([petition?.track, petition?.closesOn.value, petition?.signatures?.value]).toEqual([
      'nonpartisan',
      '2025-04-22',
      { kind: 'percent_of_votes', percent: 0.25, base: 'last_same_office' },
    ]);
    const [council] = rules.filingTracks({
      office: DETROIT_COUNCIL,
      contest: primary('2025-08-05'),
    });
    expect(council?.signatures).toBeNull();
    // The nominees go to the general; only a write-in files for it.
    expect(kinds(DETROIT_MAYOR, general('2025-11-04'))).toEqual(['write_in']);
  });

  it("Warren's officers are elected in 2023 and every fourth year", () => {
    expect(dates(WARREN_MAYOR, 2023)).toEqual([
      '2023-08-08 primary null',
      '2023-11-07 general null',
    ]);
    expect(dates(WARREN_MAYOR, 2025)).toEqual([]);
    expect(dates(WARREN_MAYOR, 2027)).toEqual([
      '2027-08-03 primary null',
      '2027-11-02 general null',
    ]);
  });

  it("Grand Rapids's offices follow the presidential and governor cycles", () => {
    const presidential = GR('grand-rapids-mayor', MI_MUNI_GR_PRESIDENTIAL);
    const gubernatorial = GR('grand-rapids-comptroller', MI_MUNI_GR_GUBERNATORIAL);
    const biennial = GR('grand-rapids-library-commission', MI_MUNI_GR_BIENNIAL);
    expect(dates(presidential, 2024)).toEqual([
      '2024-08-06 primary null',
      '2024-11-05 general null',
    ]);
    expect(dates(presidential, 2026)).toEqual([]);
    expect(dates(gubernatorial, 2026)).toEqual([
      '2026-08-04 primary null',
      '2026-11-03 general null',
    ]);
    expect(dates(gubernatorial, 2024)).toEqual([]);
    expect(dates(biennial, 2024)).toHaveLength(2);
    expect(dates(biennial, 2026)).toHaveLength(2);
    expect(dates(biennial, 2025)).toEqual([]);
    const [petition] = rules.filingTracks({ office: presidential, contest: primary('2024-08-06') });
    expect([petition?.closesOn.value, petition?.closesOn.citation.citation]).toEqual([
      '2024-04-23',
      'MCL 168.646a(1)',
    ]);
  });

  it('results are canvassed by the fourteenth day after a general', () => {
    // MCL 168.822(1): 5 November 2024 + 14 = 19 November.
    expect(
      rules.certificationDate({ office: SUPERVISOR, contest: general('2024-11-05') })?.value,
    ).toBe('2024-11-19');
    expect(
      rules.certificationDate({ office: SUPERVISOR, contest: primary('2024-08-06', 'democratic') }),
    ).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of EVERY_FIXTURE) {
      for (const fixtureCase of fixture.cases) {
        const got = kinds(office(fixtureCase.office), fixtureCase.contest);
        expect(new Set(got).size, fixtureCase.id).toBe(got.length);
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of EVERY_FIXTURE) {
      for (const fixtureCase of fixture.cases) {
        for (const t of rules.filingTracks({
          office: office(fixtureCase.office),
          contest: fixtureCase.contest,
        })) {
          expect(t.closesTime?.citation.quote, fixtureCase.id).toMatch(/4 p\.m\.|4 o'clock/);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(miMunicipalPart.runPlanOfficeTypes).toEqual([
      'township-board',
      'township-officer',
      'mayor',
      'city-council',
      'city-officer',
    ]);
    const answered: [string, TrackKind][] = [
      ['township-board', 'party_primary'],
      ['township-board', 'independent'],
      ['township-officer', 'party_primary'],
      ['township-officer', 'independent'],
      ['mayor', 'nonpartisan'],
      ['city-council', 'nonpartisan'],
      ['city-officer', 'nonpartisan'],
    ];
    for (const [type, kind] of answered) {
      const t = miMunicipalPart.runPlan(type, kind, '2026-06-01');
      expect(t, `${type} ${kind}`).not.toBeNull();
      if (t !== null) {
        assertRunPlanTemplate(t, 'MI');
      }
    }
    expect(miMunicipalPart.runPlan('township-board', 'nonpartisan', '2026-06-01')).toBeNull();
    expect(miMunicipalPart.runPlan('mayor', 'party_primary', '2026-06-01')).toBeNull();
    expect(miMunicipalPart.runPlan('mayor', null, '2026-06-01')).toBeNull();
    expect(miMunicipalPart.runPlan('school-board', 'nonpartisan', '2026-06-01')).toBeNull();
    expect(miMunicipalPart.runPlan('mayor', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const t = miMunicipalPart.runPlan('township-officer', 'party_primary', '2024-03-01');
    expect(t?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(t?.steps[2]?.note?.ruleCitation).toBe('MCL 168.349(1)');
  });

  it('run plan for an independent filer', () => {
    const t = miMunicipalPart.runPlan('township-board', 'independent', '2024-03-01');
    expect(t?.steps[2]?.note?.ruleCitation).toBe('MCL 168.590c(2)');
  });

  it('run plan for a nonpartisan filer', () => {
    const t = miMunicipalPart.runPlan('city-council', 'nonpartisan', '2025-03-01');
    expect(t?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'register_committee',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(t?.steps[2]?.note?.ruleCitation).toBe('MCL 168.644f(1)');
  });

  it('no computed date in a fixture', () => {
    // The unverified "by Apr 20, 2027" and any 2028 date are in no fixture; no MI row of
    // data/wave-dates.yaml exists (D-380).
    const text = JSON.stringify(EVERY_FIXTURE);
    expect(text).not.toContain('2027-04-20');
    expect(text).not.toMatch(/2028-/);
  });

  it('unknown ids and years outside the rules throw', async () => {
    await eachZone(() => {
      expect(() =>
        miMunicipalPart.contests(
          { office: office({ schedule: 'mi_muni_nope' }), year: 2024 },
          (year) => rules.holidays(year),
        ),
      ).toThrow(RangeError);
      expect(() =>
        miMunicipalPart.filingTracks(
          { office: office({ trackSet: 'mi_muni_nope' }), contest: general('2024-11-05') },
          (year) => rules.holidays(year),
        ),
      ).toThrow(RangeError);
      expect(() => rules.contests({ office: SUPERVISOR, year: 2020 })).toThrow(RangeError);
    });
  });
});

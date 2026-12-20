// Michigan's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (MCL 435.101 and 435.102, off which MCL 168.13 moves a thing the
// election law requires by a day certain), and the Michigan cases through the composed module.
// Every expected date is written by hand from the cited sections and the Bureau of Elections'
// calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MI_COURTS_2020_FIXTURES,
  MI_FIXTURES,
  MI_PARTY_STATE_TEST_CASES,
  MI_SPECIAL_DISTRICTS_DECLARED_RULES,
  MI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../__fixtures__/mi/index.ts';
import { JUSTICE } from '../__fixtures__/mi/courts/offices.ts';
import { PRECINCT_DELEGATE } from '../__fixtures__/mi/party/offices.ts';
import { CONSERVATION_DIRECTORS } from '../__fixtures__/mi/special-districts/index.ts';
import { ATTORNEY_GENERAL, GOVERNOR } from '../__fixtures__/mi/statewide/offices.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { miRules } from './mi.ts';
import { MI_COUNTY_PARTISAN, MI_COUNTY_RUN_PLAN_TYPES, miCountiesPart } from './mi/counties.ts';
import {
  MI_COURT_APPEALS,
  MI_COURT_CIRCUIT,
  MI_COURT_DISTRICT,
  MI_COURT_PROBATE,
  MI_COURT_PROBATE_DISTRICT,
  MI_COURT_SUPREME,
  miCourtsPart,
} from './mi/courts.ts';
import { miHolidays } from './mi/holidays.ts';
import {
  MI_MUNI_CITY_EVEN_NONPARTISAN,
  MI_MUNI_CITY_ODD_NONPARTISAN,
  MI_MUNI_TOWNSHIP_PARTISAN,
  MI_MUNI_VILLAGE_NONPARTISAN,
  miMunicipalPart,
} from './mi/municipal.ts';
import { MI_PARTY_PRECINCT_DELEGATE, miPartyPart } from './mi/party.ts';
import {
  MI_SCHOOL_CONVENTION,
  MI_SCHOOL_NONPARTISAN,
  MI_SCHOOL_WCCCD_TRACKS,
  miSchoolsPart,
} from './mi/schools.ts';
import { miSpecialDistrictsPart } from './mi/special-districts.ts';
import { MI_CONVENTION, MI_PARTISAN, miStatewidePart } from './mi/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  miStatewidePart,
  miCountiesPart,
  miMunicipalPart,
  miSchoolsPart,
  miSpecialDistrictsPart,
  miCourtsPart,
  miPartyPart,
] as const;

type Rolled = RuleDeclaration['rolled'];

/** A never-roll proof of the closing day. */
const never = (reason: string): Rolled => ({ never: true, fields: ['closesOn'], reason });

/** A sparse declaration around a never-roll proof (D-967, D-969). */
const sparse = (
  publishedYears: readonly number[],
  awaited: string,
  roll: Rolled,
  reason: string,
): Rolled => {
  if ('sparse' in roll) {
    throw new Error('a sparse declaration wraps a roll proof');
  }
  return { sparse: true, publishedYears, awaited, roll, reason };
};

// The families' declarations, each as its family test has it; only the Supreme Court incumbent's
// changes, because the 2020 calendar now runs here (below).
const APRIL_PETITION = never(
  "A party candidate's nominating petition is due by 4 p.m. of the fifteenth Tuesday before the August primary (MCL 168.53, 168.93, 168.133, 168.163, 168.193(1), 168.349(1), 168.644f(1), 168.646a(1)). The primary is the Tuesday after the first Monday in August, 2 to 8 August, so the deadline is a Tuesday from 19 to 25 April, and no holiday of MCL 435.101 falls in April. The 2022, 2024 and 2026 calendars show 19 April, 23 April and 21 April, none moved.",
);
const QUALIFYING = never(
  'A qualifying petition is due by 4 p.m. of the 110th day before the November election (MCL 168.590c(2)). The election is a Tuesday from 2 to 8 November, so the deadline is a Thursday from 15 to 21 July. The only July holiday of MCL 435.101 is July 4, with the Monday after it when it is a Sunday (MCL 435.102). The 2022, 2024 and 2026 calendars show 21 July, 18 July and 16 July, none moved.',
);
const WRITE_IN = never(
  "A write-in candidate's declaration of intent is due by 4 p.m. on the second Friday before the election (MCL 168.737a(1)): a Friday from 22 to 28 July for an August primary, from 23 to 29 October for a November general. No holiday of MCL 435.101 falls on either range (Columbus Day is a Monday, Veterans Day November 11). The 2022, 2024 and 2026 calendars show 22 July and 28 October, 26 July and 25 October, 24 July and 23 October.",
);
const VILLAGE = never(
  'A village nominating petition is due by 4 p.m. on the fifteenth Tuesday before the general November election (MCL 168.381(4)). The election is a Tuesday from 2 to 8 November, so the deadline is a Tuesday from 19 to 25 July, after July 4 and the Monday that observes it. The 2022, 2024 and 2026 calendars show 26 July, 23 July and 21 July, none moved.',
);
const BOARD = never(
  "A school or community college board candidate's petition is due by 4 p.m. on the fifteenth Tuesday before the election (MCL 168.303(1)). The general November election is a Tuesday from 2 to 8 November, so the deadline is a Tuesday from 20 to 26 July, and the only July holiday of MCL 435.101 is July 4. The 2022, 2024 and 2026 calendars show 26 July, 23 July and 21 July, none moved.",
);
const WCCCD_PETITION = never(
  "A Wayne County Community College trustee's petition is due by 4 p.m. of the fifteenth Tuesday before the primary (MCL 389.83(2)): a Tuesday from 19 to 25 April, and MCL 435.101 has no April holiday. The 2022, 2024 and 2026 calendars show 19 April, 23 April and 21 April.",
);
const TRIAL_INCUMBENT = never(
  "An incumbent judge's affidavit of candidacy is due not less than 134 days before the August primary (MCL 168.409b(6), 168.413a(1), 168.433a(1), 168.467c(1)): a Monday from 21 to 27 March, and no holiday of MCL 435.101 falls in March. The 2020, 2022, 2024 and 2026 calendars show 23, 21, 25 and 23 March, none moved.",
);
const TRIAL_PETITION = never(
  'A nominating petition is due by 4 p.m. of the fifteenth Tuesday before the August primary (MCL 168.409b(1), 168.413(1), 168.433(1), 168.467b(1)): a Tuesday from 19 to 25 April, and no holiday of MCL 435.101 falls in April. The 2020, 2022, 2024 and 2026 calendars show 21, 19, 23 and 21 April, none moved.',
);
const DELEGATE_AFFIDAVIT = never(
  'The affidavit is due on the thirteenth Tuesday (91 days) before a primary on August 2 to 8, a Tuesday from May 3 to 9; no holiday of MCL 435.101 falls on those days, so MCL 168.13 never moves it.',
);
const DELEGATE_WRITE_IN = never(
  'The declaration is due on the Friday immediately before a primary on August 2 to 8, a Friday from July 29 to August 4; no holiday of MCL 435.101 falls on those days, so MCL 168.13 never moves it.',
);
const CONVENTION_AWAITED =
  "The Bureau of Elections' 2018 Michigan Election Dates booklet on michigan.gov, which answered every automated request with an Access Denied page; it replaces the 2030 statute case when a copy is read from an election authority's own host.";
const TOWNSHIP_AWAITED =
  "The Bureau of Elections' 2016 and 2020 Michigan Election Dates booklets (read on Montcalm County's site) are not fixtured; the 2028 calendar, once published, replaces the statute cases.";
const CITY_ODD_AWAITED =
  "The Bureau of Elections' 2021 and 2023 Michigan Election Dates booklets on michigan.gov, which answered every automated request with an Access Denied page; each replaces a statute case when a copy is read from an election authority's own host.";
const TOWNSHIP_REASON =
  'Township officers are elected every fourth year from 1980 (MCL 168.358(1), 168.362(1)); 2024 is the published year fixtured, and the 2032 and 2036 statute cases are worked by hand from the cited sections.';

const TRIAL_SETS = [
  MI_COURT_APPEALS,
  MI_COURT_CIRCUIT,
  MI_COURT_PROBATE,
  MI_COURT_PROBATE_DISTRICT,
  MI_COURT_DISTRICT,
] as const;

/** The union of the families' declarations, in the family order. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  {
    id: 'mi.mi_partisan.party_primary',
    trackSet: MI_PARTISAN,
    track: 'party_primary',
    rolled: APRIL_PETITION,
  },
  {
    id: 'mi.mi_partisan.independent',
    trackSet: MI_PARTISAN,
    track: 'independent',
    rolled: QUALIFYING,
  },
  { id: 'mi.mi_partisan.write_in', trackSet: MI_PARTISAN, track: 'write_in', rolled: WRITE_IN },
  {
    id: 'mi.mi_convention.independent',
    trackSet: MI_CONVENTION,
    track: 'independent',
    rolled: sparse(
      [2022, 2026],
      CONVENTION_AWAITED,
      QUALIFYING,
      'The Secretary of State and the Attorney General are elected only in gubernatorial years, so the 2022 and 2026 calendars are the published years in reach; the 2030 statute case is worked by hand from MCL 168.590c(2).',
    ),
  },
  {
    id: 'mi.mi_convention.write_in',
    trackSet: MI_CONVENTION,
    track: 'write_in',
    rolled: sparse(
      [2022, 2026],
      CONVENTION_AWAITED,
      WRITE_IN,
      'The Secretary of State and the Attorney General are elected only in gubernatorial years, so the 2022 and 2026 calendars are the published years in reach; the 2030 statute case is worked by hand from MCL 168.737a(1).',
    ),
  },
  // Counties.
  {
    id: 'mi.mi_county_partisan.party_primary',
    trackSet: MI_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: APRIL_PETITION,
  },
  {
    id: 'mi.mi_county_partisan.independent',
    trackSet: MI_COUNTY_PARTISAN,
    track: 'independent',
    rolled: QUALIFYING,
  },
  {
    id: 'mi.mi_county_partisan.write_in',
    trackSet: MI_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: WRITE_IN,
  },
  // Municipal.
  {
    id: 'mi.mi_muni_township_partisan.party_primary',
    trackSet: MI_MUNI_TOWNSHIP_PARTISAN,
    track: 'party_primary',
    rolled: sparse([2024], TOWNSHIP_AWAITED, APRIL_PETITION, TOWNSHIP_REASON),
  },
  {
    id: 'mi.mi_muni_township_partisan.independent',
    trackSet: MI_MUNI_TOWNSHIP_PARTISAN,
    track: 'independent',
    rolled: sparse([2024], TOWNSHIP_AWAITED, QUALIFYING, TOWNSHIP_REASON),
  },
  {
    id: 'mi.mi_muni_township_partisan.write_in',
    trackSet: MI_MUNI_TOWNSHIP_PARTISAN,
    track: 'write_in',
    rolled: sparse([2024], TOWNSHIP_AWAITED, WRITE_IN, TOWNSHIP_REASON),
  },
  {
    id: 'mi.mi_muni_village_nonpartisan.nonpartisan',
    trackSet: MI_MUNI_VILLAGE_NONPARTISAN,
    track: 'nonpartisan',
    rolled: VILLAGE,
  },
  {
    id: 'mi.mi_muni_village_nonpartisan.write_in',
    trackSet: MI_MUNI_VILLAGE_NONPARTISAN,
    track: 'write_in',
    rolled: WRITE_IN,
  },
  {
    id: 'mi.mi_muni_city_even_nonpartisan.nonpartisan',
    trackSet: MI_MUNI_CITY_EVEN_NONPARTISAN,
    track: 'nonpartisan',
    rolled: APRIL_PETITION,
  },
  {
    id: 'mi.mi_muni_city_even_nonpartisan.write_in',
    trackSet: MI_MUNI_CITY_EVEN_NONPARTISAN,
    track: 'write_in',
    rolled: WRITE_IN,
  },
  {
    id: 'mi.mi_muni_city_odd_nonpartisan.nonpartisan',
    trackSet: MI_MUNI_CITY_ODD_NONPARTISAN,
    track: 'nonpartisan',
    rolled: sparse(
      [2025],
      CITY_ODD_AWAITED,
      APRIL_PETITION,
      "The Grand Haven City Clerk's 2025 notice is the one odd year publication in reach; the 2029 and 2033 statute cases are worked by hand from MCL 168.644f(1) and 168.322a.",
    ),
  },
  // Schools.
  {
    id: 'mi.mi_school_nonpartisan.nonpartisan',
    trackSet: MI_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: BOARD,
  },
  {
    id: 'mi.mi_school_nonpartisan.write_in',
    trackSet: MI_SCHOOL_NONPARTISAN,
    track: 'write_in',
    rolled: WRITE_IN,
  },
  {
    id: 'mi.mi_school_wcccd.nonpartisan',
    trackSet: MI_SCHOOL_WCCCD_TRACKS,
    track: 'nonpartisan',
    rolled: WCCCD_PETITION,
  },
  {
    id: 'mi.mi_school_wcccd.write_in',
    trackSet: MI_SCHOOL_WCCCD_TRACKS,
    track: 'write_in',
    rolled: WRITE_IN,
  },
  {
    id: 'mi.mi_school_convention.independent',
    trackSet: MI_SCHOOL_CONVENTION,
    track: 'independent',
    rolled: QUALIFYING,
  },
  {
    id: 'mi.mi_school_convention.write_in',
    trackSet: MI_SCHOOL_CONVENTION,
    track: 'write_in',
    rolled: WRITE_IN,
  },
  // Special districts: none (no fixture exercises a track).
  ...MI_SPECIAL_DISTRICTS_DECLARED_RULES,
  // Courts.
  ...TRIAL_SETS.flatMap((set): RuleDeclaration[] => [
    { id: `mi.${set}.incumbent`, trackSet: set, track: 'incumbent', rolled: TRIAL_INCUMBENT },
    { id: `mi.${set}.nonpartisan`, trackSet: set, track: 'nonpartisan', rolled: TRIAL_PETITION },
    { id: `mi.${set}.write_in`, trackSet: set, track: 'write_in', rolled: WRITE_IN },
  ]),
  {
    // With the 2020 calendar fixtured, the rule has three published years (2020, 2022, 2026), so
    // the family's sparse declaration becomes its roll form: the term expires on January 1 after
    // the general (MCL 168.399); 180 days before January 1, 2027 is Sunday July 5, 2026, which MCL
    // 168.13 moves to Monday July 6.
    id: `mi.${MI_COURT_SUPREME}.incumbent`,
    trackSet: MI_COURT_SUPREME,
    track: 'incumbent',
    rolled: {
      caseId: 'mi-court-2026-justice-incumbent',
      field: 'closesOn',
      unrolled: '2026-07-05',
      direction: 'next_business_day',
    },
  },
  {
    id: `mi.${MI_COURT_SUPREME}.nonpartisan`,
    trackSet: MI_COURT_SUPREME,
    track: 'nonpartisan',
    rolled: QUALIFYING,
  },
  {
    id: `mi.${MI_COURT_SUPREME}.write_in`,
    trackSet: MI_COURT_SUPREME,
    track: 'write_in',
    rolled: WRITE_IN,
  },
  // Party.
  {
    id: 'mi.mi_party_precinct_delegate.party_primary',
    trackSet: MI_PARTY_PRECINCT_DELEGATE,
    track: 'party_primary',
    rolled: DELEGATE_AFFIDAVIT,
  },
  {
    id: 'mi.mi_party_precinct_delegate.write_in',
    trackSet: MI_PARTY_PRECINCT_DELEGATE,
    track: 'write_in',
    rolled: DELEGATE_WRITE_IN,
  },
];

const SUITE: StateSuiteInput = {
  state: 'MI',
  rules: miRules,
  fixtures: MI_FIXTURES,
  declaredRules,
  // The Legislature's host, the county clerks' hosts that publish the Bureau's calendars, and the
  // Grand Haven city clerk's host that publishes its 2025 notice.
  officialHosts: [
    'legislature.mi.gov',
    'cheboygancounty.net',
    'montcalmcountymi.gov',
    'waynecountymi.gov',
    'grandhaven.org',
  ],
  partisanOfficeTypes: [
    // The statewide family's (the convention offices are nominated by the parties' fall state
    // conventions, MCL 168.72, and are left out).
    'governor',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
    // The counties family's.
    ...MI_COUNTY_RUN_PLAN_TYPES,
    // The municipal family's township offices, nominated at each party's primary.
    'township-board',
    'township-officer',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** A fixture office with the OfficeRef keys its fixtures leave unstated. */
function office(fixture: Parameters<typeof fixtureOffice>[1], id: string): OfficeRef {
  return fixtureOffice('MI', fixture, id);
}

const governor = office(GOVERNOR, 'governor');
const attorneyGeneral = office(ATTORNEY_GENERAL, 'attorney general');
const justice = office(JUSTICE, 'justice');
const delegate = office(PRECINCT_DELEGATE, 'delegate');
const directors = office(CONSERVATION_DIRECTORS, 'directors');

function contestRows(target: OfficeRef, year: number) {
  return miRules
    .contests({ office: target, year })
    .map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

function trackKinds(target: OfficeRef, contest: ContestRef): TrackKind[] {
  return miRules.filingTracks({ office: target, contest }).map((t) => t.track);
}

function only(target: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = miRules.filingTracks({ office: target, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      out.push({
        id: fixtureCase.id,
        tracks: miRules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        }),
      });
    }
    for (const contest of fixture.contests) {
      const target = office(contest.office, contest.id);
      for (const found of miRules.contests({ office: target, year: contest.year })) {
        out.push({
          id: `${contest.id} ${found.date} ${String(found.party)}`,
          tracks: miRules.filingTracks({
            office: target,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

describe('Michigan composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(miRules.state).toBe('MI');
    expect(miRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(miRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(miRules.holidays(2026)).toEqual(miHolidays(2026));
    // The counties family gives no countyPay: county_pay is local (each county board sets it).
    expect(PARTS.some((part) => part.countyPay !== undefined)).toBe(false);
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 6 + 1 statute fixture, counties 6, municipal 4 + 2 statute fixtures, schools 6,
      // special districts 0, courts 2 (2020) + 6 + 1 statute fixture, party 3.
      expect(MI_FIXTURES).toHaveLength(37);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a fixture case whose published date moved over a holiday of MCL 435.101
      // that the federal list lacks.
      expect([...MI_PARTY_STATE_TEST_CASES, ...MI_SPECIAL_DISTRICTS_STATE_TEST_CASES]).toEqual([]);
      // The courts family's 2020 calendar runs here, now that the state's holidays reach 2019,
      // the year its roll walk reads (D-1000 item 3).
      expect(checkMatchesCalendar({ ...SUITE, fixtures: MI_COURTS_2020_FIXTURES })).toEqual([]);
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // MCL 435.101(1)(c): Lincoln's Birthday, Thursday February 12, 2026, which the federal list
      // lacks.
      expect(miRules.holidays(2026).holidays.map((h) => h.date)).toContain('2026-02-12');
      expect(federalHolidays(2026).map((h) => h.date)).not.toContain('2026-02-12');
      // The 2019 and 2020 calendars are served, 2018 is not; Juneteenth is not a holiday before
      // 2023 PA 54 (12 July 2023).
      expect(miRules.holidays(2020).holidays.map((h) => h.date)).toContain('2020-07-04');
      expect(miRules.holidays(2020).holidays.map((h) => h.date)).not.toContain('2020-06-19');
      expect(miRules.holidays(2019).holidays.map((h) => h.date)).toContain('2019-12-25');
      expect(() => miRules.holidays(2018)).toThrow(RangeError);
    });
  });

  it("a justice's 2020 affidavit moves off a Sunday", async () => {
    await eachZone(() => {
      // The term expires on January 1, 2021 (MCL 168.399); the 180th day before is Sunday July 5,
      // 2020, so MCL 168.13 moves it to Monday July 6, as the 2020 booklet prints it ("By 5:00
      // p.m., July 6, 2020 Incumbent Supreme Court Justices file Affidavit of Identity").
      const track = only(
        justice,
        { date: '2020-11-03', kind: 'general', party: null },
        'incumbent',
      );
      expect(track.closesOn.value).toBe('2020-07-06');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(100);
    });
  });

  it('the 2026 partisan cycle', async () => {
    await eachZone(() => {
      // MCL 168.534: the August primary on the Tuesday after the first Monday in August (August 4,
      // 2026); MCL 168.641: the general on the Tuesday after the first Monday in November
      // (November 3, 2026). The Governor is elected in 2026, not 2024.
      expect(contestRows(governor, 2026)).toEqual([
        ['2026-08-04', 'primary', 'democratic', false],
        ['2026-08-04', 'primary', 'republican', false],
        ['2026-11-03', 'general', null, false],
      ]);
      expect(contestRows(governor, 2024)).toEqual([]);
      // The fifteenth Tuesday before August 4, 2026 is April 21.
      const party = only(
        governor,
        { date: '2026-08-04', kind: 'primary', party: 'democratic' },
        'party_primary',
      );
      expect([party.closesOn.value, party.closesTime?.value]).toEqual(['2026-04-21', '16:00']);
    });
  });

  it('a convention office has a general contest only and no party primary track', async () => {
    await eachZone(() => {
      // The Attorney General is nominated at each party's fall state convention (MCL 168.72): no
      // primary, and the general takes a qualifying petition (the 110th day before, Thursday July
      // 16, 2026) or a write-in declaration (the second Friday before, October 23, 2026).
      expect(contestRows(attorneyGeneral, 2026)).toEqual([['2026-11-03', 'general', null, false]]);
      const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      expect(trackKinds(attorneyGeneral, general).sort()).toEqual(['independent', 'write_in']);
      expect(only(attorneyGeneral, general, 'independent').closesOn.value).toBe('2026-07-16');
      expect(only(attorneyGeneral, general, 'write_in').closesOn.value).toBe('2026-10-23');
    });
  });

  it('precinct delegates are on the August primary ballot', async () => {
    await eachZone(() => {
      // MCL 168.624: delegates are elected at the August primary of an even year; the affidavit
      // of identity is due on the thirteenth Tuesday before it (May 5, 2026) and a write-in
      // declaration on the Friday before it (July 31, 2026).
      const rows = contestRows(delegate, 2026);
      expect(rows.length).toBeGreaterThan(0);
      for (const [date, kind] of rows) {
        expect([date, kind]).toEqual(['2026-08-04', 'primary']);
      }
      expect(contestRows(delegate, 2027)).toEqual([]);
      const [first] = miRules.contests({ office: delegate, year: 2026 });
      if (first === undefined) {
        throw new Error('no 2026 delegate contest');
      }
      const contest: ContestRef = { date: first.date, kind: first.kind, party: first.party };
      expect(only(delegate, contest, 'party_primary').closesOn.value).toBe('2026-05-05');
      expect(only(delegate, contest, 'write_in').closesOn.value).toBe('2026-07-31');
    });
  });

  it("a conservation district's directors have no contest", () => {
    // Each board sets its annual meeting (MCL 324.9307(2)), so no year gives a contest.
    for (const year of [2024, 2026, 2027, 2028]) {
      expect(miRules.contests({ office: directors, year }), String(year)).toEqual([]);
    }
  });

  it('binds write-ins to the office filing rule without imposing petition or registration steps', () => {
    for (const type of [
      'township-officer',
      'township-board',
      'city-council',
      'county-clerk',
      'school-board',
      'trial-judge',
      'us-house',
    ]) {
      const plan = miRules.runPlan(type, 'write_in', '2026-12-20');
      expect(plan?.steps.find((s) => s.id === 'prepare_declaration')).toMatchObject({
        anchor: 'closes_on',
        formKinds: ['declaration'],
        note: { ruleCitation: 'MCL 168.737a(1)', quote: expect.stringContaining('second Friday') },
      });
      expect(plan?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
        'MCL 168.737a(4)',
      );
      expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.when).toBe('signatures');
      expect(plan?.steps.some((s) => s.id === 'register_committee')).toBe(false);
    }
    for (const type of [
      'statewide-executive-other',
      'soil-water-conservation-board',
      'pension-board',
      'party-committee',
    ]) {
      expect(miRules.runPlan(type, 'write_in', '2026-12-20')).toBeNull();
    }
  });

  it('run plans pass the state-template rules', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('MI', part, miHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-01-10', '2024-05-01', '2025-12-15', '2026-05-01', '2027-12-15']) {
            for (const kind of tracks) {
              const template = miRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'MI');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(40);
    });
  });

  it('no computed date in a fixture', () => {
    // D-380: no 2028 calendar of Michigan's is published, so no fixture holds a 2028 date.
    for (const fixture of SUITE.fixtures) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

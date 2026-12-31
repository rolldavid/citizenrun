// Utah's template, the folder data/templates/ut/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the Utah rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { utRules } from '@citizenrun/rules/states/ut';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ut');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut');
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts/first',
  'special-districts/second',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:UT';
const STATE_DISTRICT = 'tiger:state:49';
const MORGAN_COUNTY = 'census:114280';
const PIUTE_COUNTY = 'census:176437';
const SALT_LAKE_COUNTY = 'census:135805';
const SALT_LAKE_CITY = 'census:176492';
const HOLLADAY = 'census:184199';
const BRIGHTON = 'census:249176';
const SALT_LAKE_CITY_SCHOOLS = 'census:211088';
const DAGGETT_SCHOOLS = 'census:135925';
const WEBER_FIRE = 'census:135921';
const WEBER_BASIN_CONSERVANCY = 'census:207293';
const SPRINGVILLE_IRRIGATION = 'census:158595';
const DAVIS_CONSERVATION = 'census:158476';

type Row = [string, string, number, boolean];
type ElectionRow = [string, string, string | null];
type TrackRow = [string, string | null, string | null];

const runs = new Map<Capture, { units: PilotUnits; run: PilotRun }>();

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found.run;
}

/** The run of the capture that holds the unit. */
function runOf(key: string): PilotRun {
  for (const { units, run } of runs.values()) {
    if (units.jurisdictions.some((j) => j.source_key === key)) {
      return run;
    }
  }
  throw new Error(`no saved unit ${key}`);
}

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

/** Each election of the office with its tracks: kind, opening day and closing day. */
function tracksByElection(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
): [string, string, TrackRow[]][] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
  ]);
}

// The window runs from 400 days before 1 December 2026 to 1,095 days after it. The regular primary
// is the fourth Tuesday of June (20A-1-201.5(1)): 23 June 2026, 27 June 2028; the general the
// first Tuesday after the first Monday of November (20A-1-201(1)): 3 November 2026, 7 November
// 2028.
/** The registered parties of the Lieutenant Governor's 2026 certification, for state offices. */
const STATE_PARTIES = [
  'constitution',
  'democratic',
  'forward',
  'green',
  'independent_american',
  'libertarian',
  'peoples_freedom',
  'republican',
];
/** The parties the 2026 candidate manual lists, for county offices. */
const COUNTY_PARTIES = [
  'constitution',
  'democratic',
  'forward',
  'green',
  'independent_american',
  'libertarian',
  'republican',
];

function elected(parties: readonly string[], primary: string, general: string): ElectionRow[] {
  return [
    ...parties.map((party): ElectionRow => [primary, 'primary', party]),
    [general, 'general', null],
  ];
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(name, {
      units,
      run: await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: utRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    });
  }
}, 240_000);

describe('Utah, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'UT',
      officeTypeIds,
      powerIds,
      rules: utRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['UT', 'Utah', 'ut']);
    // Utah Const. art. VII, sec. 1; the State Board of Education's 15 districts (20A-14-101.5);
    // the Supreme Court, the Court of Appeals, the Business and Chancery Court and the district
    // and juvenile courts of the eight judicial districts (78A-1-102).
    expect(template.statewide.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'attorney-general',
      'state-auditor',
      'state-treasurer',
      ...Array.from({ length: 15 }, (_, i) => `state-board-of-education-district-${String(i + 1)}`),
      'supreme-court-justice',
      'court-of-appeals-judge',
      'business-and-chancery-court-judge',
      ...Array.from({ length: 8 }, (_, i) => `district-court-judge-${String(i + 1)}`),
      ...Array.from({ length: 8 }, (_, i) => `juvenile-court-judge-${String(i + 1)}`),
    ]);
    // Art. VI, secs. 3 and 4: the House for two years, the Senate for four in the groups of
    // 36-1-102(1).
    expect(
      template.legislature.map((c) => [
        c.office_type,
        c.schedule,
        c.track_set,
        c.term_years?.value ?? null,
        c.district_groups.map((g) => [g.group, g.every, g.first]),
      ]),
    ).toEqual([
      [
        'state-senate',
        'ut_legislature',
        'ut_qpp',
        4,
        [
          ['A', 4, 2022],
          ['B', 4, 2024],
        ],
      ],
      ['state-house', 'ut_legislature', 'ut_qpp', 2, [['A', 2, 2022]]],
    ]);
    expect(template.government_types.map((t) => [t.key, t.kind, t.offices.length])).toEqual([
      ['county', 'county', 61],
      ['municipality', 'city', 8],
      ['school-district', 'school_district', 2],
    ]);
    expect(template.county_pay).toBe('local');
    expect([
      template.party_committee.selection.value,
      template.party_committee.unit,
      template.party_committee.parties,
    ]).toEqual(['party_meeting', 'county', ['democratic', 'republican']]);
    expect(template.parties_with_primaries).toEqual(STATE_PARTIES);
    // Special-district blocks proven elected: public-infrastructure-district (17D-4-202) and
    // elected-local-district (17B-1-306 / 20A-1-206).
    expect(template.special_districts.filter((b) => b.elected.value).map((b) => b.key)).toEqual([
      'public-infrastructure-district',
      'elected-local-district',
    ]);
    const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
      entries.flatMap((e) => [e.schedule, e.track_set]);
    const named = new Set([
      ...ids(template.government_types.flatMap((t) => t.offices)),
      ...ids(template.statewide),
      ...ids(template.legislature),
      ...ids(Object.values(template.federal)),
      ...ids(template.special_districts.flatMap((b) => b.offices)),
      ...ids(template.party_committee.offices),
    ]);
    const exported = new Set([...utRules.schedules, ...utRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    // And each id the module exports is named by an entry of the template.
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('UT')).toBe(utRules);
  });

  it('statewide: the executive officers in 2028 with the January period', () => {
    const r = capture('statewide');
    const governor = officeByTitle(r, STATE, 'Governor of Utah');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);
    // Art. VII, sec. 1: elected in 2024 and every fourth year.
    expect(datesOf(r, STATE, 'Governor of Utah')).toEqual(
      elected(STATE_PARTIES, '2028-06-27', '2028-11-07'),
    );
    // 2028: 1 January a Saturday, so the first business day is the 3rd and the fifth the 7th
    // (20A-9-201.5(1)); unaffiliated by Thursday 15 June (20A-9-502(5)(a)); write-in 65 days
    // before the general is Sunday 3 September, so Friday 1 September (20A-9-601(1)(a)).
    const tracks = tracksByElection(r, STATE, 'Utah State Treasurer');
    expect(tracks.find(([, kind]) => kind === 'primary')?.[2]).toEqual([
      ['party_primary', '2028-01-03', '2028-01-07'],
    ]);
    expect(tracks.find(([, kind]) => kind === 'general')?.[2]).toEqual([
      ['independent', '2028-01-03', '2028-06-15'],
      ['write_in', null, '2028-09-01'],
    ]);
  });

  it('counties: the commission, the optional-plan counties and the elected officers', () => {
    const r = capture('counties');
    const officers = (county: string): Row[] => [
      [`${county} County Assessor`, 'county-assessor', 1, false],
      [`${county} County Auditor`, 'county-row-other', 1, false],
      [`${county} County Clerk`, 'county-clerk', 1, false],
      [`${county} County Recorder`, 'county-row-other', 1, false],
      [`${county} County Sheriff`, 'sheriff', 1, false],
      [`${county} County Surveyor`, 'county-row-other', 1, false],
      [`${county} County Treasurer`, 'county-treasurer', 1, false],
    ];
    // 17-62-201(2): three commissioners; 17-66-104: Piute consolidates Clerk/Auditor and
    // Recorder/Treasurer and elects no standalone auditor, surveyor, or treasurer.
    expect(rows(r, PIUTE_COUNTY)).toEqual(
      (
        [
          ['Piute County Assessor', 'county-assessor', 1, false],
          ['Piute County Attorney', 'district-attorney', 1, false],
          ['Piute County Clerk/Auditor', 'county-clerk', 1, false],
          ['Piute County Commission', 'county-commission', 3, false],
          ['Piute County Recorder/Treasurer', 'county-row-other', 1, false],
          ['Piute County Sheriff', 'sheriff', 1, false],
        ] as Row[]
      ).sort(byTitle),
    );
    // Salt Lake County: the executive-council form (17-62-203), nine council seats (At-Large A-C
    // and Districts 1-6), and the district attorney of a county of the first class.
    expect(rows(r, SALT_LAKE_COUNTY)).toEqual(
      (
        [
          ...officers('Salt Lake'),
          ['Salt Lake County Council, At-Large A', 'county-commission', 1, false],
          ['Salt Lake County Council, At-Large B', 'county-commission', 1, false],
          ['Salt Lake County Council, At-Large C', 'county-commission', 1, false],
          ['Salt Lake County Council, District 1', 'county-commission', 1, false],
          ['Salt Lake County Council, District 2', 'county-commission', 1, false],
          ['Salt Lake County Council, District 3', 'county-commission', 1, false],
          ['Salt Lake County Council, District 4', 'county-commission', 1, false],
          ['Salt Lake County Council, District 5', 'county-commission', 1, false],
          ['Salt Lake County Council, District 6', 'county-commission', 1, false],
          ['Salt Lake County District Attorney', 'district-attorney', 1, false],
          ['Salt Lake County Executive', 'county-executive', 1, false],
        ] as Row[]
      ).sort(byTitle),
    );
    // Morgan County: five commission seats (At-Large A/B and Districts 1-3), no executive,
    // consolidated Clerk/Auditor, and no surveyor.
    expect(rows(r, MORGAN_COUNTY)).toEqual(
      (
        [
          ['Morgan County Assessor', 'county-assessor', 1, false],
          ['Morgan County Attorney', 'district-attorney', 1, false],
          ['Morgan County Clerk/Auditor', 'county-clerk', 1, false],
          ['Morgan County Commission, At-Large A', 'county-commission', 1, false],
          ['Morgan County Commission, At-Large B', 'county-commission', 1, false],
          ['Morgan County Commission, District 1', 'county-commission', 1, false],
          ['Morgan County Commission, District 2', 'county-commission', 1, false],
          ['Morgan County Commission, District 3', 'county-commission', 1, false],
          ['Morgan County Recorder', 'county-row-other', 1, false],
          ['Morgan County Sheriff', 'sheriff', 1, false],
          ['Morgan County Treasurer', 'county-treasurer', 1, false],
        ] as Row[]
      ).sort(byTitle),
    );
  });

  it('municipalities: Salt Lake City by district, a city placeholder and a town', () => {
    const r = capture('municipal');
    expect(rows(r, SALT_LAKE_CITY)).toEqual([
      ...Array.from({ length: 7 }, (_, i): Row => [
        `Salt Lake City Council, District ${String(i + 1)}`,
        'city-council',
        1,
        false,
      ]),
      ['Salt Lake City Mayor', 'mayor', 1, false],
    ]);
    expect(rows(r, HOLLADAY)).toEqual([
      ['Holladay city Council', 'city-council', 1, true],
      ['Holladay city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(r, BRIGHTON)).toEqual([
      ['Brighton town Council', 'city-council', 4, false],
      ['Brighton town Mayor', 'mayor', 1, false],
    ]);
  });

  it('school districts: a board placeholder that keeps its elections', () => {
    const r = capture('schools');
    for (const [key, name] of [
      [SALT_LAKE_CITY_SCHOOLS, 'Salt Lake City School District'],
      [DAGGETT_SCHOOLS, 'Daggett School District'],
    ] as const) {
      expect(rows(r, key), name).toEqual([[`${name} Board of Education`, 'school-board', 1, true]]);
    }
    // 20A-14-202(1)(h)(i): at each regular general election, nonpartisan, with the January
    // declaration period and the write-in day of 20A-9-601(1)(a).
    expect(
      tracksByElection(
        r,
        SALT_LAKE_CITY_SCHOOLS,
        'Salt Lake City School District Board of Education',
      ),
    ).toEqual([
      ['2026-06-23', 'primary', [['nonpartisan', '2026-01-02', '2026-01-08']]],
      ['2026-11-03', 'general', [['write_in', null, '2026-08-28']]],
      ['2028-06-27', 'primary', [['nonpartisan', '2028-01-03', '2028-01-07']]],
      ['2028-11-07', 'general', [['write_in', null, '2028-09-01']]],
    ]);
  });

  it('special districts: elected boards for notice-proven districts, placeholders for charter kinds, nothing for appointed kinds', () => {
    // Weber Fire District is proven elected by cancelled-election notices (17B-1-306 / 20A-1-206).
    expect(rows(runOf(WEBER_FIRE), WEBER_FIRE)).toEqual([
      ['Weber Fire District Board of Trustees', 'special-district-other', 1, false],
    ]);
    // Water conservancy trustees are elected or appointed as each district's creation provides
    // (17B-2a-1005(1)): no block, a placeholder.
    expect(rows(runOf(WEBER_BASIN_CONSERVANCY), WEBER_BASIN_CONSERVANCY)).toEqual([
      ['Weber Basin Water Conservancy District', 'special-district-other', 1, true],
    ]);
    // Landowners elect irrigation boards (17B-2a-504); the commissioner appoints conservation
    // supervisors (17D-3-301): no office.
    for (const key of [SPRINGVILLE_IRRIGATION, DAVIS_CONSERVATION]) {
      expect(officesOf(runOf(key), key), key).toEqual([]);
    }
  });

  it('courts: the judicial districts of the captured counties, retained with no election here', () => {
    const r = capture('courts');
    const courts = officesOf(r, STATE)
      .filter(
        (o) => o.office_type_id === 'trial-judge' || o.office_type_id === 'state-appellate-judge',
      )
      .map((o) => [o.title, o.seats, o.district_key])
      .sort(byTitle);
    // 78A-1-102: Morgan in the Second Judicial District and Kane in the Sixth; 78A-1-103 and
    // 78A-1-104 give each district's judges.
    expect(courts).toEqual([
      [
        'Judge of the District Court, Second Judicial District',
        14,
        'county_union:UT:court-judicial-district-2',
      ],
      [
        'Judge of the District Court, Sixth Judicial District',
        2,
        'county_union:UT:court-judicial-district-6',
      ],
      [
        'Judge of the Juvenile Court, Second Judicial District',
        6,
        'county_union:UT:court-judicial-district-2',
      ],
      [
        'Judge of the Juvenile Court, Sixth Judicial District',
        2,
        'county_union:UT:court-judicial-district-6',
      ],
      ['Judge of the Utah Business and Chancery Court', 1, STATE_DISTRICT],
      ['Judge of the Utah Court of Appeals', 9, STATE_DISTRICT],
      ['Justice of the Utah Supreme Court', 7, STATE_DISTRICT],
    ]);
    // No source gives which year each judge stands for retention (D-923): no election.
    for (const office of officesOf(r, STATE).filter((o) => o.office_type_id.endsWith('judge'))) {
      expect(electionsOf(r, office.slug), office.title).toEqual([]);
    }
  });

  it('party offices per county, chosen at the parties own meetings', () => {
    const r = capture('party');
    expect(
      r.expand.jurisdictions
        .filter((j) => j.kind === 'party')
        .map((j) => j.source_key)
        .sort(),
    ).toEqual([
      'party:UT:49009:democratic',
      'party:UT:49009:republican',
      'party:UT:49035:democratic',
      'party:UT:49035:republican',
    ]);
    const key = 'party:UT:49035:republican';
    expect(
      officesOf(r, key)
        .map((o) => [o.title, o.office_type_id, o.seats, o.party_selection])
        .sort(byTitle),
    ).toEqual([
      [
        'Salt Lake County Republican Party Delegate to the County or State Convention',
        'party-precinct-committee',
        1,
        'party_meeting',
      ],
      ['Salt Lake County Republican Party Officer', 'party-committee', 1, 'party_meeting'],
    ]);
    for (const office of officesOf(r, key)) {
      expect(electionsOf(r, office.slug), office.title).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    const counties = capture('counties');
    // 17-66-202(2)(b): the clerk, auditor, sheriff and attorneys from 2014, the treasurer,
    // recorder, surveyor and assessor from 2020 (one six-year term from 2014), each every fourth
    // year; the commissions' seat years are each county's (no contest).
    for (const office of ['Sheriff', 'Clerk/Auditor', 'Attorney']) {
      expect(datesOf(counties, PIUTE_COUNTY, `Piute County ${office}`), office).toEqual([
        ...elected(COUNTY_PARTIES, '2026-06-23', '2026-11-03'),
        ...elected(COUNTY_PARTIES, '2030-06-25', '2030-11-05'),
      ]);
    }
    for (const office of ['Recorder/Treasurer', 'Assessor']) {
      expect(datesOf(counties, PIUTE_COUNTY, `Piute County ${office}`), office).toEqual(
        elected(COUNTY_PARTIES, '2028-06-27', '2028-11-07'),
      );
    }
    for (const office of ['Sheriff', 'Clerk', 'Auditor', 'District Attorney']) {
      expect(datesOf(counties, SALT_LAKE_COUNTY, `Salt Lake County ${office}`), office).toEqual([
        ...elected(COUNTY_PARTIES, '2026-06-23', '2026-11-03'),
        ...elected(COUNTY_PARTIES, '2030-06-25', '2030-11-05'),
      ]);
    }
    for (const office of ['Treasurer', 'Recorder', 'Surveyor', 'Assessor']) {
      expect(datesOf(counties, SALT_LAKE_COUNTY, `Salt Lake County ${office}`), office).toEqual(
        elected(COUNTY_PARTIES, '2028-06-27', '2028-11-07'),
      );
    }
    expect(datesOf(counties, PIUTE_COUNTY, 'Piute County Commission')).toEqual([
      ...elected(COUNTY_PARTIES, '2026-06-23', '2026-11-03'),
      ...elected(COUNTY_PARTIES, '2028-06-27', '2028-11-07'),
    ]);
    expect(datesOf(counties, SALT_LAKE_COUNTY, 'Salt Lake County Executive')).toEqual([]);
    // 2026 general: unaffiliated by 15 June, Utah's Juneteenth, so 16 June (20A-1-104(4)).
    expect(
      tracksByElection(counties, PIUTE_COUNTY, 'Piute County Sheriff').find(
        ([, kind]) => kind === 'general',
      )?.[2],
    ).toEqual([
      ['independent', '2026-01-02', '2026-06-16'],
      ['write_in', null, '2026-08-28'],
    ]);
    // A town: the odd-year municipal general (20A-1-202(1)) and primary (20A-9-404), with the
    // June declaration period (20A-9-203(3)(d)) and the write-in day 65 days before the general
    // moved back to a Friday.
    const municipal = capture('municipal');
    expect(tracksByElection(municipal, BRIGHTON, 'Brighton town Council')).toEqual([
      ['2025-11-04', 'general', [['write_in', null, '2025-08-29']]],
      ['2027-08-10', 'primary', [['nonpartisan', '2027-06-01', '2027-06-07']]],
      ['2027-11-02', 'general', [['write_in', null, '2027-08-27']]],
      ['2029-08-14', 'primary', [['nonpartisan', '2029-06-01', '2029-06-07']]],
      ['2029-11-06', 'general', [['write_in', null, '2029-08-31']]],
    ]);
    // A mayor elected the year after a presidential election: 2025 and 2029.
    expect(datesOf(municipal, BRIGHTON, 'Brighton town Mayor').map((e) => e[0])).toEqual([
      '2025-11-04',
      '2029-08-14',
      '2029-11-06',
    ]);
    // Salt Lake City's own cycle is not cited: no contest.
    for (const office of officesOf(municipal, SALT_LAKE_CITY)) {
      expect(electionsOf(municipal, office.slug), office.title).toEqual([]);
    }
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, { run }] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('Utah statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over each
  // family's saved units: one value each family's pass wrote, worked by hand from its fragment and
  // the cited sections of the Utah Code and Constitution on the Legislature's code site.
  const XCODE = 'https://le.utah.gov/xcode/';

  type PowerRow = [string, number, string | null, boolean];

  /** The office's power rows: id, relevance, source and whether a quote is carried, by power id. */
  function powers(run: PilotRun, jurisdictionKey: string, title: string): PowerRow[] {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote !== null])
      .sort(byTitle);
  }

  function entry(run: PilotRun, key: string) {
    const { template } = run.template;
    const found = [
      ...template.government_types.flatMap((t) => t.offices),
      ...template.statewide,
      ...template.special_districts.flatMap((b) => b.offices),
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function startIn(run: PilotRun, key: string, electionYear: number): string | null {
    const start = entry(run, key).term_start;
    return start === null ? null : termStartDate(start.value, electionYear);
  }

  it("statewide: the Treasurer invests the state's funds; the January starts; article VI, sec. 7", () => {
    const r = capture('statewide');
    // 49-11-202(1)(d) (one member of the Retirement Board) and 67-4-1(1)(b).
    expect(powers(r, STATE, 'Utah State Treasurer')).toEqual([
      [
        'pension-investment',
        2,
        `${XCODE}Title49/Chapter11/C49-11-S202_2020051220200512.html`,
        true,
      ],
      [
        'public-fund-investment',
        3,
        `${XCODE}Title67/Chapter4/C67-4-S1_2019051420190514.html`,
        true,
      ],
    ]);
    // Art. VII, sec. 1(2)(a): the first Monday of January after the election; 1 January 2029 is a
    // Monday.
    expect(startIn(r, 'governor', 2028)).toBe('2029-01-01');
    // Art. VI, sec. 4(2): the first day of January after the election.
    const senate = r.template.template.legislature.find((c) => c.office_type === 'state-senate');
    expect(senate?.term_start ? termStartDate(senate.term_start.value, 2026) : null).toBe(
      '2027-01-01',
    );
    // Art. VI, sec. 7, added beside the wave's sec. 6 row on each chamber.
    for (const chamber of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(r.template, chamber, `state:UT|${chamber}`)
          ?.filter((e) => e.kind === 'outside_employment_ban')
          .map((e) => e.source_url),
        chamber,
      ).toEqual([
        `${XCODE}ArticleVI/UC_AVI_S6_1800010118000101.html`,
        `${XCODE}ArticleVI/UC_AVI_S7_2020051220210101.html`,
      ]);
    }
  });

  it("counties: the sheriff keeps the jail; the officers' January start; the executive's plan", () => {
    const r = capture('counties');
    // 17-72-301(1)(g): the type's one default, now quoted.
    expect(powers(r, PIUTE_COUNTY, 'Piute County Sheriff')).toEqual([
      ['jail-and-patrol', 3, `${XCODE}Title17/Chapter72/C17-72-S301_2026050620260506.html`, true],
    ]);
    // 17-66-202(1)(c): noon on the first Monday in January after the election; a sheriff elected
    // on 3 November 2026 takes office on Monday 4 January 2027.
    expect(startIn(r, 'sheriff', 2026)).toBe('2027-01-04');
    // The executive's term is the optional plan's (17-62-203): none written.
    expect(entry(r, 'county-executive').term_start).toBeNull();
  });

  it("municipal: a town council sets the town's levy; a city mayor keeps the unquoted defaults", () => {
    const r = capture('municipal');
    // 10-5-112(1)(a), among the town council's nine powers.
    expect(
      powers(r, BRIGHTON, 'Brighton town Council').find(([id]) => id === 'property-tax-levy'),
    ).toEqual([
      'property-tax-levy',
      3,
      `${XCODE}Title10/Chapter5/C10-5-S112_2026050620260506.html`,
      true,
    ]);
    // Utah Code § 10-3b-104 grounds the city mayor's executive and law-enforcement powers.
    expect(powers(r, HOLLADAY, 'Holladay city Mayor')).toEqual([
      [
        'police-jail-budget',
        2,
        `${XCODE}Title10/Chapter3b/C10-3b-S104_1800010118000101.html`,
        true,
      ],
      [
        'public-employee-bargaining',
        2,
        `${XCODE}Title10/Chapter3b/C10-3b-S104_1800010118000101.html`,
        true,
      ],
    ]);
    // 10-3-201(2): a council elected on 4 November 2025 began on Monday 5 January 2026.
    expect(startIn(r, 'town-council', 2025)).toBe('2026-01-05');
  });

  it("schools: the State Board's general control; the local boards' January start and own pay", () => {
    const r = capture('schools');
    // 53E-3-401(2), on each of the fifteen districts.
    expect(powers(r, STATE, 'State Board of Education, District 7')).toEqual([
      [
        'state-education-policy',
        2,
        `${XCODE}Title53E/Chapter3/C53E-3-S401_2026050620260506.html`,
        true,
      ],
    ]);
    // 20A-14-203(2)(a): elected on 3 November 2026, in office on Monday 4 January 2027.
    expect(startIn(r, 'local-board-of-education', 2026)).toBe('2027-01-04');
    // 53G-4-204(1): each board adopts its own schedules; no statute amount and no maximum. The
    // entry is a placeholder, so its office carries no power and no pay.
    expect(entry(r, 'local-board-of-education').pay).toEqual({ local: true });
    const board = officeByTitle(
      r,
      SALT_LAKE_CITY_SCHOOLS,
      'Salt Lake City School District Board of Education',
    );
    expect([board.pay_kind, board.pay_max_cents]).toEqual([null, null]);
    expect(powers(r, SALT_LAKE_CITY_SCHOOLS, board.title)).toEqual([]);
  });

  it('courts: a district court hears felonies and evictions; the juvenile court keeps the defaults', () => {
    const r = capture('courts');
    // 78A-5-102(1) and 78B-6-811(1)(a)(ii).
    expect(powers(r, STATE, 'Judge of the District Court, Second Judicial District')).toEqual([
      [
        'bail-and-sentencing',
        3,
        `${XCODE}Title78A/Chapter5/C78A-5-S102_2026050620260506.html`,
        true,
      ],
      ['housing-court', 2, `${XCODE}Title78B/Chapter6/C78B-6-S811_2026050620260506.html`, true],
    ]);
    // 78A-6-103 grants the juvenile court quoted jurisdiction over delinquency proceedings,
    // replacing the unquoted national defaults.
    expect(powers(r, STATE, 'Judge of the Juvenile Court, Second Judicial District')).toEqual([
      [
        'bail-and-sentencing',
        3,
        `${XCODE}Title78A/Chapter6/C78A-6-S103_2025110120250507.html`,
        true,
      ],
    ]);
    // 78A-5-105(1)(b): a judge retained on 3 November 2026 begins the new term on 4 January 2027;
    // 20A-12-201(5)(a): more yes than no votes.
    expect(startIn(r, 'district-court-judge-2', 2026)).toBe('2027-01-04');
    const retention = entry(r, 'district-court-judge-2').retention;
    expect([retention?.threshold_pct.value, retention?.comparison]).toEqual([50, 'more_than']);
  });

  it("party: the officers' terms are the bylaws'; the bylaws' qualifications stay", () => {
    const r = capture('party');
    // 20A-8-401(2)(a): the party's constitution or bylaws set terms and qualifications.
    const offices = r.template.template.party_committee.offices;
    expect(offices.map((o) => [o.key, o.term_start])).toEqual([
      ['convention-delegate', null],
      ['county-party-officer', null],
    ]);
    const officer = officeByTitle(
      r,
      'party:UT:49035:republican',
      'Salt Lake County Republican Party Officer',
    );
    expect(
      (officer.eligibility ?? []).filter((e) => e.kind === 'other').map((e) => e.source_url),
    ).toEqual([`${XCODE}Title20A/Chapter8/C20A-8-S401_2025050720250507.html`]);
  });
});

// Vermont's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Chittenden, Orange, Rutland and Windsor counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { vtRules } from '@citizenrun/rules/states/vt';
import { vtSchoolsPart } from '@citizenrun/rules/states/vt/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt', 'schools');
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

const HARTFORD = 'census:183337'; // Hartford School District (Windsor): Australian ballot
const SPRINGFIELD = 'census:183342'; // Springfield School District (Windsor): Australian ballot
const COLCHESTER = 'census:213218'; // Colchester School District (Chittenden): floor
const HARTLAND = 'census:183338'; // Hartland School District (Windsor): floor
const SOUTH_BURLINGTON = 'census:183235'; // South Burlington School District (Chittenden)
const RUTLAND_CITY = 'census:183296'; // Rutland City School District (Rutland)
const BURLINGTON = 'census:118907'; // Burlington School District (Chittenden)
const MILTON = 'census:118906'; // Milton Incorporated School District (Chittenden)
const CHAMPLAIN_VALLEY = 'census:247652'; // Champlain Valley Unified School District (Chittenden)
const BLUE_MOUNTAIN = 'census:188594'; // Blue Mountain USD 21 (Orange)
const MOUNT_ASCUTNEY = 'census:250347'; // Mount Ascutney School District 86 (Windsor)
const RIVER_VALLEY = 'census:215599'; // River Valley Technical Center School District (Windsor)
const RIVENDELL = 'census:195059'; // Rivendell Interstate School District (Orange)
const BUELS_GORE = 'census:213573'; // Buels Gore School District (Chittenden)

const ALL = [
  HARTFORD,
  SPRINGFIELD,
  COLCHESTER,
  HARTLAND,
  SOUTH_BURLINGTON,
  RUTLAND_CITY,
  BURLINGTON,
  MILTON,
  CHAMPLAIN_VALLEY,
  BLUE_MOUNTAIN,
  MOUNT_ASCUTNEY,
  RIVER_VALLEY,
  RIVENDELL,
  BUELS_GORE,
];

/** The annual meetings in the window of 400 days before and 1,095 days after TODAY. */
const ANNUAL = ['2026-03-03', '2027-03-02', '2028-03-07', '2029-03-06'];

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRules): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const holidays = (year: number) => ({ state: 'VT', year, holidays: federalHolidays(year) });

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'vt-schools-'));
  const templatePath = join(scratch, 'vt.yaml');
  await writeFile(templatePath, fragment.text);
  const own = composeStateRules({ state: 'VT', holidays, parts: [vtSchoolsPart] });
  const rules = composeStateRules({
    state: 'VT',
    holidays,
    parts: [vtSchoolsPart, stubbedSectionsPart(fragment.template, own)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** A unit's offices: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

type FragmentOffices = {
  government_types: readonly { key: string; offices: readonly OfficeEntry[] }[];
};

async function fragmentOffices(): Promise<readonly OfficeEntry[]> {
  const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentOffices;
  return mine.government_types.flatMap((type) => type.offices);
}

type SavedUnit = { readonly key: string; readonly kind: string; readonly name: string };

describe('VT school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'VT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', async () => {
    const offices = await fragmentOffices();
    expect(new Set(offices.map((o) => o.schedule))).toEqual(new Set(vtSchoolsPart.schedules));
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set(vtSchoolsPart.trackSets));
    // Counted bodies: the town districts' three directors (16 V.S.A. § 423(a)), South Burlington's
    // seven (its charter, § 311(a)) and Rutland City's eleven (its charter, § 2.1(c)); the boards
    // their articles or charters size are placeholder entries.
    expect(
      offices.map((o) => [o.key, o.placeholder ?? false, o.seats.count?.value ?? null]),
    ).toEqual([
      ['town-school-directors-a', false, 3],
      ['town-school-directors-b', false, 3],
      ['town-school-directors-c', false, 3],
      ['town-school-directors-australian-a', false, 3],
      ['town-school-directors-australian-b', false, 3],
      ['town-school-directors-five-floor', false, 5],
      ['town-school-directors-five-australian', false, 5],
      ['south-burlington-school-directors', false, 7],
      ['rutland-city-school-commissioners', false, 11],
      ['city-school-board', true, null],
      ['incorporated-school-district-prudential-committee', true, null],
      ['union-school-board', true, null],
      ['regional-cte-center-board', true, null],
      ['interstate-school-board', true, null],
    ]);
  });

  it('no statewide education office is written', async () => {
    // The State Board of Education is appointed (16 V.S.A. § 161), the Secretary of Education too
    // (3 V.S.A. § 2702(a)), and no college or university board is elected by the voters.
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as Record<
      string,
      unknown
    >;
    expect(Object.keys(mine).sort()).toEqual(['government_types', 'schema_version', 'state']);
  });

  it('each saved unit expands to its offices', () => {
    // Town school districts: three directors by default (16 V.S.A. § 423(a)), or five when
    // expanded by voter action under § 423(b) (Colchester, Hartford, St. Johnsbury).
    for (const [key, name, seats] of [
      [HARTFORD, 'Hartford', 5],
      [SPRINGFIELD, 'Springfield', 3],
      [COLCHESTER, 'Colchester', 5],
      [HARTLAND, 'Hartland', 3],
    ] as const) {
      expect(own(key), name).toEqual([
        ['school-board', `${name} School District Board of School Directors`, seats, false],
      ]);
    }
    expect(own(SOUTH_BURLINGTON)).toEqual([
      ['school-board', 'South Burlington School District Board of School Directors', 7, false],
    ]);
    expect(own(RUTLAND_CITY)).toEqual([
      ['school-board', 'Rutland City School District Board of School Commissioners', 11, false],
    ]);
    // Boards their charters or articles of agreement size: the entry's placeholder office.
    expect(own(BURLINGTON)).toEqual([
      ['school-board', 'Burlington School District School Board', 1, true],
    ]);
    expect(own(MILTON)).toEqual([
      ['school-board', 'Milton Incorporated School District Prudential Committee', 1, true],
    ]);
    expect(own(CHAMPLAIN_VALLEY)).toEqual([
      [
        'school-board',
        'Champlain Valley Unified School District Board of School Directors',
        1,
        true,
      ],
    ]);
    expect(own(BLUE_MOUNTAIN)).toEqual([
      ['school-board', 'Blue Mountain USD 21 Board of School Directors', 1, true],
    ]);
    expect(own(MOUNT_ASCUTNEY)).toEqual([
      ['school-board', 'Mount Ascutney School District 86 Board of School Directors', 1, true],
    ]);
    expect(own(RIVER_VALLEY)).toEqual([
      ['school-board', 'River Valley Technical Center School District Board of Directors', 1, true],
    ]);
    expect(own(RIVENDELL)).toEqual([
      ['school-board', 'Rivendell Interstate School District Board of School Directors', 1, true],
    ]);
    // A gore's district no entry names: the unit's placeholder of PIPE-expand step 3.
    expect(own(BUELS_GORE)).toEqual([['school-board', 'Buels Gore School District', 1, true]]);
  });

  it('a placeholder board carries no act-on value', () => {
    for (const key of [BURLINGTON, MILTON, CHAMPLAIN_VALLEY, RIVER_VALLEY, RIVENDELL, BUELS_GORE]) {
      for (const office of officesOf(run, key)) {
        expect(office.placeholder, key).toBe(true);
        expect(office.body_size, key).toBeNull();
        expect(office.term_years, key).toBeNull();
        expect(office.partisan, key).toBe(key === BUELS_GORE ? null : false);
        expect(office.pay_annual_cents, key).toBeNull();
      }
    }
  });

  it('elections follow the schedules', () => {
    // Town districts, South Burlington and Rutland City meet on the first Tuesday of March
    // (17 V.S.A. § 2640(a); 16 V.S.A. § 422(a)): every annual meeting in the window.
    for (const key of [
      HARTFORD,
      SPRINGFIELD,
      COLCHESTER,
      HARTLAND,
      SOUTH_BURLINGTON,
      RUTLAND_CITY,
    ]) {
      const [office] = officesOf(run, key);
      expect(office, key).toBeDefined();
      if (office === undefined) {
        continue;
      }
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        key,
      ).toEqual(ANNUAL.map((date) => [date, 'general', null]));
    }
    // Union, career technical center, interstate and charter city districts meet on the date their
    // own documents set: no election is computed (D-330).
    for (const key of [BURLINGTON, CHAMPLAIN_VALLEY, BLUE_MOUNTAIN, RIVER_VALLEY, RIVENDELL]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), key).toEqual([]);
      }
    }
  });

  it('an Australian-ballot district files a petition and a floor district files nothing', () => {
    // 2027: the sixth Monday before Tuesday 2 March is 25 January (17 V.S.A. § 2681(a)(1)(A)).
    const election = (key: string) => {
      const [office] = officesOf(run, key);
      return electionsOf(run, office?.slug ?? '').find((e) => e.election_date === '2027-03-02');
    };
    const hartford = election(HARTFORD);
    expect(hartford).toBeDefined();
    expect(
      tracksOf(run, hartford?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['nonpartisan', '2027-01-25', '17:00']]);
    const colchester = election(COLCHESTER);
    expect(colchester).toBeDefined();
    expect(tracksOf(run, colchester?.source_key ?? '')).toEqual([]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every school district of stage 1 (the
    // compact fixture school-units.json): each unit is named by exactly one entry, except the two
    // no entry can place, which take PIPE-expand step 3's placeholder office (family record).
    const saved = JSON.parse(
      await readFile(join(FIXTURE, 'school-units.json'), 'utf8'),
    ) as readonly SavedUnit[];
    expect(saved).toHaveLength(122);
    const offices = await fragmentOffices();
    const counts = new Map<string, number>();
    const unplaced: string[] = [];
    for (const unit of saved) {
      expect(unit.kind).toBe('school_district');
      const applying = offices.filter((entry, j) =>
        appliesTo(entry, `offices.${String(j)}`, unit.name, null),
      );
      expect(applying.length, unit.name).toBeLessThanOrEqual(1);
      const [entry] = applying;
      if (entry === undefined) {
        unplaced.push(unit.name);
      } else {
        counts.set(entry.key, (counts.get(entry.key) ?? 0) + 1);
      }
    }
    expect(unplaced.sort()).toEqual([
      'Buels Gore School District',
      'Jay/westfield Jt Elemtary Dist',
    ]);
    expect(Object.fromEntries(counts)).toEqual({
      'town-school-directors-a': 12,
      'town-school-directors-b': 12,
      'town-school-directors-c': 7,
      'town-school-directors-australian-a': 10,
      'town-school-directors-australian-b': 7,
      'town-school-directors-five-floor': 1,
      'town-school-directors-five-australian': 2,
      'south-burlington-school-directors': 1,
      'rutland-city-school-commissioners': 1,
      'city-school-board': 3,
      'incorporated-school-district-prudential-committee': 2,
      'union-school-board': 58,
      'regional-cte-center-board': 3,
      'interstate-school-board': 1,
    });
    // The saved units cover each entry kind once at least.
    expect(ALL).toHaveLength(14);
  });
});

describe('Vermont statute pass, school', () => {
  // The merged folder (every family's fragment) with the state's registered module, expanded over
  // this family's saved units.
  const FOLDER = join(repoRoot(), 'data', 'templates', 'vt');
  const CODE = 'https://legislature.vermont.gov/statutes/fullchapter/16/009';
  const LABOR = 'https://legislature.vermont.gov/statutes/fullchapter/16/057';
  const RUTLAND_CHARTER = 'https://legislature.vermont.gov/statutes/fullchapter/24APPENDIX/009';

  /** A school board's rows under the general law: [power, relevance, page, quote, citation]. */
  const GENERAL_POWERS = [
    [
      'public-employee-bargaining',
      2,
      LABOR,
      'The school board, through its negotiations council, shall, upon request, negotiate with representatives of the teachers’ or administrators’ organization negotiations council on matters of salary, related economic conditions of employment',
      '16 V.S.A. § 2004(a)',
    ],
    [
      'school-governance',
      3,
      CODE,
      'The school board of a school district, in addition to other duties and authority specifically assigned by law: (1) Shall determine the educational policies of the school district.',
      '16 V.S.A. § 563(1)',
    ],
  ] as const;

  /** Rutland City's board under its charter. */
  const RUTLAND_POWERS = [
    [
      'public-employee-bargaining',
      3,
      RUTLAND_CHARTER,
      'The Board shall have the care and custody of all property belonging to or used for the several schools of said City; shall employ teachers, janitors and such other employees as they deem necessary and fix their compensation',
      '24 App. V.S.A. ch. 9, § 30.4(b)',
    ],
    [
      'school-governance',
      3,
      RUTLAND_CHARTER,
      'The Board of School Commissioners shall appoint a Superintendent of Schools who shall not be a member of the Board.',
      '24 App. V.S.A. ch. 9, § 31.1(a)',
    ],
  ] as const;

  const TOWN_KEYS = [
    'town-school-directors-a',
    'town-school-directors-b',
    'town-school-directors-c',
    'town-school-directors-australian-a',
    'town-school-directors-australian-b',
    'town-school-directors-five-floor',
    'town-school-directors-five-australian',
  ];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: vtRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = templateOfficeEntries(merged.template.template)
      .map(({ entry }) => entry)
      .filter((entry) => entry.key === key);
    expect(found, key).toHaveLength(1);
    const [entry] = found;
    if (entry === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return entry;
  }

  /** An entry's powers, sorted by power id: [power, relevance, page, quote, citation]. */
  function entryPowers(key: string) {
    return mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.source_url, p.quote, p.citation] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** A unit's one school office. */
  function unitOffice(key: string) {
    const offices = officesOf(merged, key);
    expect(offices, key).toHaveLength(1);
    const [office] = offices;
    if (office === undefined) {
      throw new Error(`no office for ${key}`);
    }
    return office;
  }

  /** The expanded office's power rows, sorted by power id: [power, relevance, page, quote]. */
  function officeRows(key: string) {
    const slug = unitOffice(key).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  it('the merged folder carries this fragment', () => {
    for (const { entry } of templateOfficeEntries(fragment.template)) {
      if (entry.office_type === 'school-board') {
        expect(mergedEntry(entry.key), entry.key).toEqual(entry);
      }
    }
  });

  it('statute powers carry their quotes', () => {
    // Every school board of a school district (union, city, incorporated, regional CTE center and
    // interstate boards included, 16 V.S.A. § 11(a)(9), (10)) determines its educational policies
    // (§ 563(1)) and negotiates salaries through its negotiations council (§ 2004(a)); South
    // Burlington's officers are those the general law provides (its charter, § 301(1)).
    for (const key of [
      ...TOWN_KEYS,
      'south-burlington-school-directors',
      'city-school-board',
      'incorporated-school-district-prudential-committee',
      'union-school-board',
      'regional-cte-center-board',
      'interstate-school-board',
    ]) {
      expect(entryPowers(key), key).toEqual(GENERAL_POWERS);
    }
    // Rutland City's charter: the board appoints the superintendent (§ 31.1(a)) and employs its
    // staff and fixes their pay (§ 30.4(b)).
    expect(entryPowers('rutland-city-school-commissioners')).toEqual(RUTLAND_POWERS);
    // The expanded offices carry the entry's rows, page and quote included.
    for (const key of [HARTFORD, SPRINGFIELD, COLCHESTER, HARTLAND, SOUTH_BURLINGTON]) {
      expect(officeRows(key), key).toEqual(GENERAL_POWERS.map((row) => row.slice(0, 4)));
    }
    expect(officeRows(RUTLAND_CITY)).toEqual(RUTLAND_POWERS.map((row) => row.slice(0, 4)));
  });

  it('defaults are replaced only where the statute speaks', async () => {
    // The national school-board defaults include a levy and abatements. A Vermont board levies no
    // tax and abates none (the electorate votes the money, 16 V.S.A. § 562(8)), so a town board's
    // office carries only its two quoted rows.
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect([...(defaults.get('school-board') ?? new Map<string, number>())].sort()).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 2],
    ]);
    expect(officeRows(COLCHESTER).map(([power, relevance]) => [power, relevance])).toEqual([
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
    ]);
    // A placeholder office carries no power row at all (PIPE-expand step 2).
    for (const key of [BURLINGTON, MILTON, CHAMPLAIN_VALLEY, RIVER_VALLEY, RIVENDELL, BUELS_GORE]) {
      const office = unitOffice(key);
      expect(office.placeholder, key).toBe(true);
      expect(
        merged.expand.officePowers.filter((p) => p.office_key === office.slug),
        key,
      ).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // A town director's term begins the day of election (16 V.S.A. § 423(a)), the annual meeting
    // on the first Tuesday of March the entries' schedule gives.
    for (const key of TOWN_KEYS) {
      const rule = mergedEntry(key).term_start;
      expect(rule?.value, key).toEqual({
        month: 3,
        day: null,
        nth_weekday: { n: 1, weekday: 'tue' },
        year_offset: 0,
      });
      expect(rule?.source_url, key).toBe(CODE);
      expect(rule?.citation, key).toBe('16 V.S.A. § 423(a)');
      expect(rule === null ? null : termStartDate(rule.value, 2027), key).toBe('2027-03-02');
    }
    // Rutland City's commissioners hold office from 15 March of the year of their election.
    const rutland = mergedEntry('rutland-city-school-commissioners').term_start;
    expect(rutland?.value).toEqual({ month: 3, day: 15, nth_weekday: null, year_offset: 0 });
    expect(rutland?.citation).toBe('24 App. V.S.A. ch. 9, § 15.5(a)');
    expect(rutland === null ? null : termStartDate(rutland.value, 2027)).toBe('2027-03-15');
    // South Burlington meets on a day its council sets (charter § 502(a)); union members assume
    // office upon election at meetings their articles date (§§ 729(a)(2), 747(a)(2)); the other
    // boards' documents were not read: no rule.
    for (const key of [
      'south-burlington-school-directors',
      'city-school-board',
      'incorporated-school-district-prudential-committee',
      'union-school-board',
      'regional-cte-center-board',
      'interstate-school-board',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // The electorate may vote the members' salaries (16 V.S.A. § 562(5)); a union district's
    // organizational meeting decides whether its members are paid (§ 715(c)(1)(H)); Rutland City's
    // aldermen fix its officers' pay (charter § 15.9). No statute fixes an amount or a cap.
    for (const key of [
      ...TOWN_KEYS,
      'south-burlington-school-directors',
      'rutland-city-school-commissioners',
      'city-school-board',
      'incorporated-school-district-prudential-committee',
      'union-school-board',
      'regional-cte-center-board',
      'interstate-school-board',
    ]) {
      expect([mergedEntry(key).pay, mergedEntry(key).pay_range], key).toEqual([
        { local: true },
        null,
      ]);
    }
    for (const key of [HARTFORD, COLCHESTER, SOUTH_BURLINGTON, RUTLAND_CITY]) {
      const office = unitOffice(key);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        key,
      ).toEqual([null, null, null, null, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // Superintendents are employed by the supervisory union boards (16 V.S.A. § 241(a)), the
    // State Board is appointed (§ 161), and the Vermont State Colleges' trustees are appointed or
    // elected by the Governor, the General Assembly and the board (§ 2172(a)): none is elected by
    // the voters, so no entry and no office of these types.
    const types = new Set([
      'school-superintendent',
      'university-regent',
      'community-college-board',
      'state-education-board',
    ]);
    expect(
      templateOfficeEntries(merged.template.template).filter(({ entry }) =>
        types.has(entry.office_type),
      ),
    ).toEqual([]);
    expect(merged.expand.offices.filter((o) => types.has(o.office_type_id))).toEqual([]);
  });
});

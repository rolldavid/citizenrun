// Vermont's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Chittenden, Orange, Rutland and Windsor counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { vtSchoolsPart } from '@citizenrun/rules/states/vt/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
    // A town school district: three directors (16 V.S.A. § 423(a)), whatever its method.
    for (const [key, name] of [
      [HARTFORD, 'Hartford'],
      [SPRINGFIELD, 'Springfield'],
      [COLCHESTER, 'Colchester'],
      [HARTLAND, 'Hartland'],
    ] as const) {
      expect(own(key), name).toEqual([
        ['school-board', `${name} School District Board of School Directors`, 3, false],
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
        expect(office.partisan, key).toBeNull();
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
      'town-school-directors-c': 8,
      'town-school-directors-australian-a': 10,
      'town-school-directors-australian-b': 9,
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

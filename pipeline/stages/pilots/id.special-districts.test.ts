// Idaho's special-district fragment checked alone, its classifier run over every Idaho special
// district of the 2026 Government Units Listing (saved with its sidecar), and the fragment expanded
// over captured stage 1 units of Ada (16001), Canyon (16027) and Power (16077) counties: one district
// of each block (two countywide highway districts) and one no block classifies, before the folder is
// the state (D-950, D-951). Every expected value below is worked by hand from the fragment, the
// part and the saved rows.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { idSpecialDistrictsPart } from '@citizenrun/rules/states/id/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'id',
  'special-districts',
);
const UNITS = join(FIXTURE, 'units');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

type ListingRow = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly function_name: string | null;
  readonly county_geoid: string | null;
  readonly active: boolean;
};

async function listing(): Promise<readonly ListingRow[]> {
  return JSON.parse(await readFile(join(FIXTURE, 'listing.json'), 'utf8')) as ListingRow[];
}

function unitOf(row: ListingRow): ExpandUnit {
  const key = `census:${row.pid6}`;
  return {
    key,
    kind: 'special_district',
    name: row.unit_name,
    population: null,
    censusActive: row.active,
    timezone: null,
    unitTypeCode: null,
    functionName: row.function_name,
    schoolLevel: null,
    countyGeoid: row.county_geoid,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${key}`,
    exactViaKeys: [],
  };
}

/** The key of the block a listing row falls in, or null when none classifies it. */
function blockOf(row: ListingRow, template: StateTemplate): string | null {
  const match = matchUnit(unitOf(row), template);
  return match.kind === 'special_district'
    ? (template.special_districts[match.index]?.key ?? null)
    : null;
}

/** The part with the ids of the sections fragmentTemplateForTest stubs, which give nothing. */
function withStubbedIds(template: StateTemplate): StateRules {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...templateOfficeEntries(template).map(({ entry }) => entry),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(entries.map((e) => e.schedule))].filter(
      (id) => !idSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !idSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'ID',
    holidays: (year) => ({ state: 'ID', year, holidays: federalHolidays(year) }),
    parts: [idSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'id-special-districts-'));
  const templatePath = join(tmp, 'id.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubbedIds(whole.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(pid6: string) {
  return officesOf(run, `census:${pid6}`).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function board(pid6: string, title: string, type: string, seats: number) {
  return [[title, type, seats, false, `county_approx:census:${pid6}`]];
}

function electionDates(pid6: string): readonly (readonly [string, string])[] {
  return officesOf(run, `census:${pid6}`).flatMap((o) =>
    electionsOf(run, o.slug).map((e) => [e.election_date, e.kind] as const),
  );
}

describe('Idaho special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'ID' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...idSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...idSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it("blocks keep D-321's order and each elected board has its statutory size", async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.offices.map((o) => [
          o.office_type,
          o.seats.count?.value ?? null,
          o.term_years?.value ?? null,
          o.schedule,
        ]),
      ]),
    ).toEqual([
      [
        'fire-protection-district',
        true,
        [['fire-district-board', 3, 4, 'id_district_november_odd']],
      ],
      ['water-sewer-district', true, [['water-district-board', 5, 6, 'id_district_may_odd']]],
      ['ground-water-district', false, []],
      ['irrigation-district', false, []],
      ['water-district-watermaster', false, []],
      ['drainage-district', false, []],
      ['flood-control-district', false, []],
      ['hospital-district', true, [['hospital-district-board', 7, 6, 'id_district_may_odd']]],
      [
        'soil-water-conservation-district',
        true,
        [['soil-water-conservation-board', 5, 4, 'id_district_november_odd']],
      ],
      [
        'cemetery-maintenance-district',
        true,
        [['special-district-other', 3, 4, 'id_district_november_odd']],
      ],
      [
        'countywide-highway-district',
        true,
        [
          ['special-district-other', 5, 4, 'id_district_ada_highway'],
          ['special-district-other', 3, 4, 'id_district_general_even'],
        ],
      ],
      ['highway-district', true, [['special-district-other', 3, 4, 'id_district_may_odd']]],
      ['library-district', true, [['special-district-other', 5, 4, 'id_district_may_odd']]],
      ['recreation-district', true, [['special-district-other', 3, 4, 'id_district_november_odd']]],
      ['housing-authority', false, []],
      ['auditorium-district', true, [['special-district-other', 5, 6, 'id_district_may_odd']]],
      ['regional-public-transportation-authority', false, []],
    ]);
    // Each board is elected in parts with no split a source gives per district (D-993 item 1).
    for (const block of template.special_districts) {
      for (const office of block.offices) {
        expect(office.stagger, office.key).toEqual([]);
        expect(office.elected_in_part?.value, office.key).toBe(true);
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(803);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'auditorium-district active': 4,
      'cemetery-maintenance-district active': 183,
      'countywide-highway-district active': 3,
      'drainage-district active': 32,
      'fire-protection-district active': 155,
      'flood-control-district active': 14,
      'ground-water-district active': 13,
      'highway-district active': 60,
      'hospital-district active': 13,
      'housing-authority active': 11,
      'irrigation-district active': 61,
      'irrigation-district inactive': 1,
      'library-district active': 57,
      'none active': 17,
      'recreation-district active': 35,
      'regional-public-transportation-authority active': 1,
      'soil-water-conservation-district active': 50,
      'water-district-watermaster active': 3,
      'water-sewer-district active': 89,
      'water-sewer-district inactive': 1,
    });
  });

  it('the listing fixture carries its sidecar', async () => {
    const meta = SidecarSchema.parse(
      JSON.parse(await readFile(join(FIXTURE, 'listing.json.meta.json'), 'utf8')),
    );
    const text = await readFile(join(FIXTURE, 'listing.json'), 'utf8');
    expect(meta.url).toBe(
      'https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip',
    );
    expect(meta.transformations?.join(' ')).toContain('803 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a special district of each block gets its board', () => {
    expect(unitOffices('102412')).toEqual(
      board(
        '102412',
        'Whitney Fire Protection District Board of Commissioners',
        'fire-district-board',
        3,
      ),
    );
    expect(unitOffices('144988')).toEqual(
      board('144988', 'Eagle Sewer District Board of Directors', 'water-district-board', 5),
    );
    expect(unitOffices('145338')).toEqual(
      board(
        '145338',
        'Power County Hospital District Board of Trustees',
        'hospital-district-board',
        7,
      ),
    );
    expect(unitOffices('192472')).toEqual(
      board(
        '192472',
        'Ada Soil and Water Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
      ),
    );
    expect(unitOffices('144977')).toEqual(
      board(
        '144977',
        'Meridian Cemetery District Board of Commissioners',
        'special-district-other',
        3,
      ),
    );
    expect(unitOffices('145105')).toEqual(
      board(
        '145105',
        'Nampa Highway District 1 Board of Commissioners',
        'special-district-other',
        3,
      ),
    );
    expect(unitOffices('144992')).toEqual(
      board('144992', 'Meridian Library District Board of Trustees', 'special-district-other', 5),
    );
    expect(unitOffices('201594')).toEqual(
      board(
        '201594',
        'Western Ada Recreation District Board of Directors',
        'special-district-other',
        3,
      ),
    );
    expect(unitOffices('144991')).toEqual(
      board(
        '144991',
        'Greater Boise Auditorium District Board of Directors',
        'special-district-other',
        5,
      ),
    );
  });

  it('countywide highway districts take the size their section sets', () => {
    // 40-1404A gives the Ada County Highway District five subdistricts; 40-1404 gives three.
    expect(unitOffices('102416')).toEqual(
      board(
        '102416',
        'Ada County Highway District Board of Commissioners',
        'special-district-other',
        5,
      ),
    );
    expect(unitOffices('124808')).toEqual(
      board(
        '124808',
        'Power County Highway District Board of Commissioners',
        'special-district-other',
        3,
      ),
    );
  });

  it('a district whose board is not elected by its voters gets no office', () => {
    // Ground water (42-5210: votes per cubic foot per second), irrigation (43-111: votes per acre),
    // drainage (42-2910: the court appoints), flood control (42-3111: the board appoints), housing
    // authorities (50-1910: the mayor appoints) and the regional transit authority (40-2106).
    for (const pid6 of ['198383', '144979', '102410', '145110', '201593', '214395']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(unitOffices('137861')).toEqual([
      [
        'Caldwell Irrigation Lateral District',
        'special-district-other',
        1,
        true,
        'county_approx:census:137861',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // Today is 7 December 2026; the expansion writes the elections from 400 days before it to 1,095
    // days after (2 November 2025 to 6 December 2029). The May boards elect on the third Tuesday in
    // May of odd years (18 May 2027, 15 May 2029); the November boards on the Tuesday after the first
    // Monday in November of odd years (4 November 2025, 2 November 2027, 6 November 2029); Power
    // County's countywide board at the even-year general elections (3 November 2026, 7 November
    // 2028); the Ada County Highway District at the 2026 general and no contest written from 2028
    // (40-1404A(3)).
    const may: readonly (readonly [string, string])[] = [
      ['2027-05-18', 'general'],
      ['2029-05-15', 'general'],
    ];
    const november: readonly (readonly [string, string])[] = [
      ['2025-11-04', 'general'],
      ['2027-11-02', 'general'],
      ['2029-11-06', 'general'],
    ];
    for (const pid6 of ['144988', '145338', '145105', '144992', '144991']) {
      expect(electionDates(pid6), pid6).toEqual(may);
    }
    for (const pid6 of ['102412', '192472', '144977', '201594']) {
      expect(electionDates(pid6), pid6).toEqual(november);
    }
    expect(electionDates('124808')).toEqual([
      ['2026-11-03', 'general'],
      ['2028-11-07', 'general'],
    ]);
    expect(electionDates('102416')).toEqual([['2026-11-03', 'general']]);
    expect(electionDates('137861')).toEqual([]);
  });

  it('each elected board has its seats up unknown', () => {
    for (const pid6 of ['102412', '144988', '145338', '124808']) {
      for (const office of officesOf(run, `census:${pid6}`)) {
        expect(office.seats_up_next, pid6).toBeNull();
      }
    }
  });
});

// New Mexico's special-district fragment checked alone, and its classifier run over every New Mexico
// special district of the 2026 Government Units Listing (saved with its sidecar), before the folder
// is the state (D-950, D-951). Every expected value below is worked by hand from the fragment and
// the saved listing rows; then the fragment expanded over captured stage 1 units of Bernalillo
// (35001), Lea (35025) and Sandoval (35043) counties: one district of each block and three no
// block classifies.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nmSpecialDistrictsPart } from '@citizenrun/rules/states/nm/special-districts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nm', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nm',
  'special-districts',
);
const UNITS = join(FIXTURE, 'units');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const WATER_SANITATION = 'census:152499'; // Ranchos De Placitas Water and Sanitation District
const MUTUAL_DOMESTIC = 'census:195861'; // Carnuel Mutual Domestic Water and Wastewater Association
const CONSERVANCY = 'census:152496'; // Middle Rio Grande Conservancy District
const ACEQUIA = 'census:152709'; // Canon Community Ditch
const HOSPITAL = 'census:220407'; // Eunice Special Hospital District
const CONSERVATION = 'census:212661'; // Ciudad Soil and Water Conservation District
const AMAFCA = 'census:152498'; // Albuquerque Metropolitan Arroyo Flood Control Authority
const SSCAFCA = 'census:152702'; // Southern Sandoval County Arroyo Flood Control Authority
const LAND_GRANT = 'census:195093'; // Atrisco Land Grant
const TRANSIT = 'census:220410'; // Rio Metro Regional Transit District
const IMPROVEMENT = 'census:236086'; // Montecito Estates Public Improvement District
const ESCAFCA = 'census:220700'; // Eastern Sandoval County Arroyo Flood Control Authority
const SOLID_WASTE = 'census:223615'; // Lea County Solid Waste Authority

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

async function blockByPid6(): Promise<ReadonlyMap<string, string | null>> {
  const { template } = await fragmentTemplateForTest(FRAGMENT);
  return new Map((await listing()).map((row) => [row.pid6, blockOf(row, template)]));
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
      (id) => !nmSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !nmSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NM',
    holidays: (year) => ({ state: 'NM', year, holidays: federalHolidays(year) }),
    parts: [nmSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'nm-special-districts-'));
  const templatePath = join(tmp, 'nm.yaml');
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

type Row = [string, string, number, boolean, string];

function offices(key: string): Row[] {
  return officesOf(run, key).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function dates(key: string): string[][] {
  return officesOf(run, key).map((o) =>
    electionsOf(run, o.slug).map((e) => `${e.election_date} ${e.kind}`),
  );
}

describe('New Mexico special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NM' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...nmSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...nmSpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321 and each elected board has its statutory size', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.offices.map((o) => [
          o.office_type,
          o.seats.arrangement,
          o.seats.count?.value ?? o.seats.district_count?.value ?? null,
          o.term_years?.value ?? null,
          o.track_set,
          o.elected_in_part?.value ?? false,
        ]),
      ]),
    ).toEqual([
      [
        'water-and-sanitation-district',
        true,
        [['water-district-board', 'at_large', 3, 6, 'nm_district_local', true]],
      ],
      ['mutual-domestic-water-consumers-association', false, []],
      ['artesian-conservancy-district', false, []],
      ['conservancy-district', false, []],
      ['irrigation-district', false, []],
      ['acequia-community-ditch', false, []],
      ['eastern-new-mexico-water-utility-authority', false, []],
      [
        'special-hospital-district',
        true,
        [['hospital-district-board', 'at_large', 5, 4, 'nm_district_local', true]],
      ],
      [
        'soil-and-water-conservation-district',
        true,
        [['soil-water-conservation-board', 'at_large', 5, 4, 'nm_district_local', true]],
      ],
      [
        'albuquerque-metropolitan-arroyo-flood-control-authority',
        true,
        [['special-district-other', 'by_district', 5, 6, 'nm_district_flood_petition', false]],
      ],
      [
        'southern-sandoval-county-arroyo-flood-control-authority',
        true,
        [['special-district-other', 'at_large', 5, 6, 'nm_district_flood_petition', true]],
      ],
      ['land-grant-merced', false, []],
      ['regional-transit-district', false, []],
      ['cotton-boll-weevil-control-district', false, []],
    ]);
    // No source gives a board's groups, so none is staggered (D-923, D-993 item 1).
    for (const block of template.special_districts) {
      for (const office of block.offices) {
        expect(office.stagger, office.key).toEqual([]);
        expect(office.partisan?.value, office.key).toBe(false);
        expect(office.wikidata_position, office.key).toBeNull();
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(775);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual(
      EXPECTED_COUNTS,
    );
  });

  it('a district of each block falls in its block', async () => {
    const blocks = await blockByPid6();
    expect(blocks.get('152499')).toBe('water-and-sanitation-district'); // 91, Ranchos De Placitas
    expect(blocks.get('152574')).toBe('water-and-sanitation-district'); // 91, Alpine Village Sanitation District
    expect(blocks.get('152579')).toBe('water-and-sanitation-district'); // 80, Williams Acres
    expect(blocks.get('131087')).toBe('water-and-sanitation-district'); // 99, Timberon
    expect(blocks.get('248588')).toBe('mutual-domestic-water-consumers-association'); // Canyon MDWCA
    expect(blocks.get('152509')).toBe('artesian-conservancy-district'); // filed under 88
    expect(blocks.get('152496')).toBe('conservancy-district'); // Middle Rio Grande
    expect(blocks.get('109338')).toBe('irrigation-district'); // Elephant Butte
    expect(blocks.get('152709')).toBe('acequia-community-ditch'); // 51, Canon Community Ditch
    expect(blocks.get('152695')).toBe('acequia-community-ditch'); // 59, Rio Vallecitos Acequia
    expect(blocks.get('131127')).toBe('acequia-community-ditch'); // 91, Aztec Ditch
    expect(blocks.get('236085')).toBe('eastern-new-mexico-water-utility-authority');
    expect(blocks.get('204946')).toBe('special-hospital-district'); // 32 - HEALTH, Jal
    expect(blocks.get('152538')).toBe('special-hospital-district'); // 40, Artesia
    expect(blocks.get('152700')).toBe('soil-and-water-conservation-district'); // Roosevelt NRCD
    expect(blocks.get('152498')).toBe('albuquerque-metropolitan-arroyo-flood-control-authority');
    expect(blocks.get('152702')).toBe('southern-sandoval-county-arroyo-flood-control-authority');
    expect(blocks.get('152698')).toBe('land-grant-merced'); // 86, Rosario San Fernando
    expect(blocks.get('152629')).toBe('land-grant-merced'); // 99, Abiquiu
    expect(blocks.get('220443')).toBe('regional-transit-district'); // North Central
    expect(blocks.get('223610')).toBe('cotton-boll-weevil-control-district');
  });

  it('a kind with no block is left to the placeholder', async () => {
    // The Eastern Sandoval authority's three single-member districts carry no label in a source
    // read; public improvement districts are governed as each governing body chooses (5-11-9);
    // solid waste authorities, utility authorities, flood districts whose act was not confirmed,
    // the electric generating facility district and a conservancy district filed under another
    // name were not placed in a statute read.
    const blocks = await blockByPid6();
    for (const pid6 of [
      '220700', // Eastern Sandoval County Arroyo Flood Control Authority
      '236086', // Montecito Estates Public Improvement District
      '223615', // Lea County Solid Waste Authority
      '251498', // Camino Real Regional Utility Authority
      '235954', // Lower Rio Grande Public Water Works Authority
      '152856', // Rio San Jose Flood Control District
      '152539', // Artesia Eagle Draw Flood District
      '251537', // McKinley County Electric Generating Facility Economic District
      '152626', // Arch Hurley Conservation District, filed under 64
      '152533', // Tellez Group
    ]) {
      expect(blocks.get(pid6), pid6).toBeNull();
    }
  });

  it('the listing fixture carries its sidecar', async () => {
    const meta = SidecarSchema.parse(
      JSON.parse(await readFile(join(FIXTURE, 'listing.json.meta.json'), 'utf8')),
    );
    const text = await readFile(join(FIXTURE, 'listing.json'), 'utf8');
    expect(meta.url).toBe(
      'https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip',
    );
    expect(meta.transformations?.join(' ')).toContain('775 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a special district of each block gets its board', () => {
    expect(offices(WATER_SANITATION)).toEqual([
      [
        'Ranchos De Placitas Water and Sanitation District Board of Directors',
        'water-district-board',
        3,
        false,
        `county_approx:${WATER_SANITATION}`,
      ],
    ]);
    expect(offices(HOSPITAL)).toEqual([
      [
        'Eunice Special Hospital District Board of Trustees',
        'hospital-district-board',
        5,
        false,
        `county_approx:${HOSPITAL}`,
      ],
    ]);
    expect(offices(CONSERVATION)).toEqual([
      [
        'Ciudad Soil and Water Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
        false,
        `county_approx:${CONSERVATION}`,
      ],
    ]);
    expect(offices(SSCAFCA)).toEqual([
      [
        'Southern Sandoval County Arroyo Flood Control Authority Board of Directors',
        'special-district-other',
        5,
        false,
        `county_approx:${SSCAFCA}`,
      ],
    ]);
  });

  it("the Albuquerque authority's directors sit by district", () => {
    // 72-16-8 and 72-16-10 (A): five directors from single-member districts, numbered as the
    // Secretary of State's proclamation numbers them; no layer is loaded for them.
    expect(offices(AMAFCA)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Albuquerque Metropolitan Arroyo Flood Control Authority Director, District ${String(n)}`,
        'special-district-other',
        1,
        false,
        `parent_fallback:${AMAFCA}:district-${String(n)}`,
      ]),
    );
    // No cited source gives each district's years (D-923): no election.
    expect(dates(AMAFCA)).toEqual([[], [], [], [], []]);
  });

  it('a non-voter electorate or an appointed board gets no office', () => {
    // Members (3-29-12), landowners (73-14-20), water-right holders (73-2-14), land grant members
    // (49-1-5) and member governments' officials (73-25-5) choose these boards.
    for (const key of [MUTUAL_DOMESTIC, CONSERVANCY, ACEQUIA, LAND_GRANT, TRANSIT]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(IMPROVEMENT)).toEqual([
      [
        'Montecito Estates Public Improvement District',
        'special-district-other',
        1,
        true,
        `county_approx:${IMPROVEMENT}`,
      ],
    ]);
    expect(offices(ESCAFCA)).toEqual([
      [
        'Eastern Sandoval County Arroyo Flood Control Authority',
        'special-district-other',
        1,
        true,
        `county_approx:${ESCAFCA}`,
      ],
    ]);
    expect(offices(SOLID_WASTE)).toEqual([
      [
        'Lea County Solid Waste Authority',
        'special-district-other',
        1,
        true,
        `county_approx:${SOLID_WASTE}`,
      ],
    ]);
    expect(dates(IMPROVEMENT)).toEqual([[]]);
  });

  it('a board elected in parts is elected at each regular local election, seats up unknown (D-993)', () => {
    // 1-22-3 (A): the first Tuesday after the first Monday in November of each odd year. The
    // window runs from 400 days before 7 December 2026 (2 November 2025) to 1,095 days after
    // (6 December 2029): 4 November 2025, 2 November 2027 and 6 November 2029.
    for (const key of [WATER_SANITATION, HOSPITAL, CONSERVATION, SSCAFCA]) {
      expect(dates(key), key).toEqual([
        ['2025-11-04 general', '2027-11-02 general', '2029-11-06 general'],
      ]);
      expect(
        officesOf(run, key).map((o) => o.seats_up_next),
        key,
      ).toEqual([null]);
    }
  });
});

/** The family's share of the full-state check: every row by block and active flag. */
const EXPECTED_COUNTS: Readonly<Record<string, number>> = {
  'acequia-community-ditch active': 476,
  'acequia-community-ditch inactive': 2,
  'albuquerque-metropolitan-arroyo-flood-control-authority active': 1,
  'artesian-conservancy-district active': 1,
  'conservancy-district active': 4,
  'cotton-boll-weevil-control-district active': 4,
  'eastern-new-mexico-water-utility-authority active': 1,
  'irrigation-district active': 11,
  'land-grant-merced active': 17,
  'mutual-domestic-water-consumers-association active': 157,
  // Eight solid waste authorities and the landfill district, four public improvement districts,
  // three flood districts or authorities, two utility authorities, the electric generating
  // facility district, Arch Hurley, and five irrigation or drainage groups with no ditch name.
  'none active': 24,
  'none inactive': 1,
  'regional-transit-district active': 3,
  'soil-and-water-conservation-district active': 47,
  'southern-sandoval-county-arroyo-flood-control-authority active': 1,
  'special-hospital-district active': 5,
  'water-and-sanitation-district active': 20,
};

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
import { nmRules } from '@citizenrun/rules/states/nm';
import { nmSpecialDistrictsPart } from '@citizenrun/rules/states/nm/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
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
      ['conservancy-or-irrigation-district', false, []],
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
    expect(blocks.get('152626')).toBe('conservancy-or-irrigation-district'); // Arch Hurley
  });

  it('a kind with no block is left to the placeholder', async () => {
    // The Eastern Sandoval authority's three single-member districts carry no label in a source
    // read; public improvement districts are governed as each governing body chooses (5-11-9);
    // solid waste authorities, utility authorities, flood districts whose act was not confirmed,
    // and the electric generating facility district were not placed in a statute read.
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
  'conservancy-or-irrigation-district active': 1,
  'cotton-boll-weevil-control-district active': 4,
  'eastern-new-mexico-water-utility-authority active': 1,
  'irrigation-district active': 11,
  'land-grant-merced active': 17,
  'mutual-domestic-water-consumers-association active': 157,
  // Eight solid waste authorities and the landfill district, four public improvement districts,
  // three flood districts or authorities, two utility authorities, the electric generating
  // facility district, and five irrigation or drainage groups with no ditch name.
  'none active': 23,
  'none inactive': 1,
  'regional-transit-district active': 3,
  'soil-and-water-conservation-district active': 47,
  'southern-sandoval-county-arroyo-flood-control-authority active': 1,
  'special-hospital-district active': 5,
  'water-and-sanitation-district active': 20,
};

describe('New Mexico statute pass, special-district', () => {
  // The merged template with the registered module, over the family's saved units (D-942, A1).
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: join(repoRoot(), 'data', 'templates', 'nm'),
      rules: nmRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.special_districts
      .flatMap((block) => block.offices)
      .find((office) => office.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  type PowerRow = [string, number, string | null, string | null];

  function powerRows(slug: string): PowerRow[] {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  it('statute powers carry their quotes', () => {
    // Each board's entry names the powers its enabling act grants, with the granting passage; the
    // expansion writes exactly those rows, in power-id order, in place of the national defaults.
    const cases: [string, string, [string, number, string][]][] = [
      [
        WATER_SANITATION,
        'water-and-sanitation-district-directors',
        [
          ['water-supply-rates', 3, 'NMSA 1978, § 73-21-16(L)'],
          ['property-tax-levy', 3, 'NMSA 1978, § 73-21-17'],
        ],
      ],
      [
        HOSPITAL,
        'special-hospital-district-trustees',
        [
          ['public-hospital-governance', 3, 'NMSA 1978, § 4-48A-9(A)'],
          ['public-employee-bargaining', 3, 'NMSA 1978, § 4-48A-9(G)'],
          // The voters authorize the tax and the county commission levies the certified amount.
          ['property-tax-levy', 2, 'NMSA 1978, § 4-48A-16(B)'],
        ],
      ],
      [
        CONSERVATION,
        'soil-and-water-conservation-district-supervisors',
        [
          ['soil-water-conservation', 3, 'NMSA 1978, § 73-20-44(F)'],
          ['public-employee-bargaining', 3, 'NMSA 1978, § 73-20-41(A)'],
          // A referendum and the commission's written approval stand before any levy.
          ['property-tax-levy', 2, 'NMSA 1978, § 73-20-46(A)'],
        ],
      ],
      [
        AMAFCA,
        'amafca-directors',
        [
          ['property-tax-levy', 3, 'NMSA 1978, § 72-16-23'],
          ['public-employee-bargaining', 3, 'NMSA 1978, § 72-16-14(D)'],
        ],
      ],
      [
        SSCAFCA,
        'sscafca-directors',
        [
          ['property-tax-levy', 3, 'NMSA 1978, § 72-19-23'],
          ['public-employee-bargaining', 3, 'NMSA 1978, § 72-19-14(D)'],
        ],
      ],
    ];
    for (const [unit, key, expected] of cases) {
      const powers = entry(key).powers;
      expect(
        powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual(expected);
      for (const p of powers) {
        expect(p.source_url, key).toMatch(/^https:\/\/nmonesource\.com\/nmos\/nmsa-unanno\/en\//);
        expect(p.quote.length, key).toBeGreaterThan(40);
      }
      const want = powers
        .map((p): PowerRow => [p.power, p.relevance, p.quote, p.source_url])
        .sort((a, b) => a[0].localeCompare(b[0]));
      const offices = officesOf(merged, unit);
      expect(offices.length, key).toBeGreaterThan(0);
      // Every office of the district, each of AMAFCA's five seats included, carries the rows.
      for (const office of offices) {
        expect(office.placeholder, office.title).toBe(false);
        expect(powerRows(office.slug), office.title).toEqual(want);
      }
    }
    expect(officesOf(merged, AMAFCA)).toHaveLength(5);
    // The defaults of the three typed boards are carried, now quoted; no default is dropped.
    const defaults: [string, string][] = [
      [WATER_SANITATION, 'water-supply-rates'],
      [HOSPITAL, 'public-hospital-governance'],
      [CONSERVATION, 'soil-water-conservation'],
    ];
    for (const [unit, id] of defaults) {
      const [office] = officesOf(merged, unit);
      const row = powerRows(office?.slug ?? '').find((r) => r[0] === id);
      expect(row?.[1], unit).toBe(3);
      expect(row?.[2], unit).not.toBeNull();
    }
    // A district no block classifies keeps its placeholder, with no powers.
    for (const unit of [IMPROVEMENT, ESCAFCA, SOLID_WASTE]) {
      const [office] = officesOf(merged, unit);
      expect(office?.placeholder, unit).toBe(true);
      expect(powerRows(office?.slug ?? ''), unit).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // 1-22-18: a term won at a regular local election begins on January 1 after the election.
    const rule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const key of [
      'water-and-sanitation-district-directors',
      'special-hospital-district-trustees',
      'soil-and-water-conservation-district-supervisors',
      'amafca-directors',
      'sscafca-directors',
    ]) {
      const start = entry(key).term_start;
      expect(start?.value, key).toEqual(rule);
      expect(start?.citation, key).toBe('NMSA 1978, § 1-22-18');
      expect(start === null ? null : termStartDate(start.value, 2025), key).toBe('2026-01-01');
      expect(start === null ? null : termStartDate(start.value, 2027), key).toBe('2028-01-01');
    }
  });

  it('school and district pay and ceilings', () => {
    type PayRow = [string | null, number | null, string | null, number | null, number | null];
    function pay(unit: string): PayRow[] {
      return officesOf(merged, unit).map((o): PayRow => [
        o.pay_kind,
        o.pay_amount_cents,
        o.pay_period,
        o.pay_annual_cents,
        o.pay_max_cents,
      ]);
    }
    const unpaid: PayRow = ['none', 0, 'year', 0, null];
    // 4-48A-8(B), 73-20-40, 72-16-17 and 72-19-17: unpaid boards; no statute sets a maximum.
    expect(pay(HOSPITAL)).toEqual([unpaid]);
    expect(pay(CONSERVATION)).toEqual([unpaid]);
    expect(pay(AMAFCA)).toEqual([unpaid, unpaid, unpaid, unpaid, unpaid]);
    expect(pay(SSCAFCA)).toEqual([unpaid]);
    // 73-21-12: "without compensation unless otherwise provided by the petition and order creating
    // the district", so the pay is each district's own: left to the body, no figure and no cap.
    expect(entry('water-and-sanitation-district-directors').pay).toEqual({ local: true });
    expect(pay(WATER_SANITATION)).toEqual([[null, null, null, null, null]]);
  });
});

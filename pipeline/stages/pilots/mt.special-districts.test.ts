// Montana's special-district fragment checked alone, and its classifier run over every Montana
// special district of the 2026 Government Units Listing (saved with its sidecar), before the folder
// is the state (D-950, D-951). Every expected value below is worked by hand from the fragment and
// the saved listing rows; then the fragment expanded over captured stage 1 units of Beaverhead
// (30001) and Gallatin (30031) counties: one district of each block and three no block classifies.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtRules } from '@citizenrun/rules/states/mt';
import { mtSpecialDistrictsPart } from '@citizenrun/rules/states/mt/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'mt',
  'special-districts',
);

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

const UNITS = join(FIXTURE, 'units');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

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
      (id) => !mtSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !mtSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'MT',
    holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
    parts: [mtSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'mt-special-districts-'));
  const templatePath = join(tmp, 'mt.yaml');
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

describe('Montana special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'MT' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...mtSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...mtSpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321 and each elected board has its statutory size', async () => {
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
      ['rural-fire-district', true, [['fire-district-board', 5, 3, 'mt_district_may']]],
      ['county-water-sewer-district', true, [['water-district-board', 5, 4, 'mt_district_may']]],
      ['irrigation-district', false, []],
      ['drainage-district', false, []],
      [
        'conservation-district',
        true,
        [['soil-water-conservation-board', 5, 4, 'mt_district_conservation']],
      ],
      ['resort-area-district', true, [['special-district-other', 5, 4, 'mt_district_may']]],
      ['hospital-district', true, [['hospital-district-board', null, 3, 'mt_district_may']]],
      ['housing-authority', false, []],
      ['airport-authority', false, []],
      [
        'county-water-and-sewer-district',
        true,
        [['water-district-board', null, 4, 'mt_district_may']],
      ],
      ['irrigation-or-drainage-district', false, []],
      ['library-district', true, [['special-district-other', 5, 4, 'mt_district_may']]],
    ]);
    // A board whose groups no source gives stands with no stagger, so its years read "not known
    // yet" (D-923).
    for (const block of template.special_districts) {
      for (const office of block.offices) {
        expect(office.stagger, office.key).toEqual([]);
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(740);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'airport-authority active': 8,
      'conservation-district active': 57,
      'county-water-and-sewer-district active': 7,
      'county-water-sewer-district active': 154,
      'county-water-sewer-district inactive': 3,
      'drainage-district active': 18,
      'hospital-district active': 17,
      'housing-authority active': 13,
      'irrigation-district active': 50,
      'irrigation-or-drainage-district active': 2,
      'library-district active': 3,
      'none active': 219,
      'resort-area-district active': 3,
      'rural-fire-district active': 186,
    });
  });

  it('a district of each block falls in its block', async () => {
    const blocks = await blockByPid6();
    expect(blocks.get('151233')).toBe('rural-fire-district'); // Arlee-Jocko Rural Fire District
    expect(blocks.get('186343')).toBe('rural-fire-district'); // Lima Fire District 1
    expect(blocks.get('204872')).toBe('county-water-sewer-district'); // Pablo (Lake County) Water and Sewer District
    expect(blocks.get('236780')).toBe('county-water-sewer-district'); // Jette Meadows / Lake Co Water & Sewer Dist
    expect(blocks.get('190767')).toBe('conservation-district'); // Lake County Conservation District
    expect(blocks.get('206806')).toBe('conservation-district'); // filed under 64 - IRRIGATION
    expect(blocks.get('216800')).toBe('resort-area-district'); // Big Sky Resort Area District
    expect(blocks.get('216801')).toBe('resort-area-district'); // filed under 80 - SEWERAGE
    expect(blocks.get('130085')).toBe('hospital-district'); // Ruby Valley Hospital District
    expect(blocks.get('151190')).toBe('county-water-and-sewer-district'); // Riverside Sewer and Water Maintenance District
    expect(blocks.get('108128')).toBe('county-water-and-sewer-district'); // Beaverhead-Jackson Water & Sewer
    expect(blocks.get('151292')).toBe('county-water-and-sewer-district'); // Mill Creek Water District
    expect(blocks.get('220169')).toBe('library-district'); // Plains Public Library District (Sanders County, 30089)
    expect(blocks.get('236782')).toBe('library-district'); // North Lake County Public Library District (Lake County, 30047)
    expect(blocks.get('236794')).toBe('library-district'); // North Valley Independent Library District (Ravalli County, 30081)
    const byPid6 = new Map((await listing()).map((row) => [row.pid6, row]));
    expect(byPid6.get('236794')?.county_geoid).toBe('30081'); // Ravalli County
  });

  it('a landowner-voter district falls in a block with no office', async () => {
    // Irrigation district electors vote one vote per irrigable acre (85-7-1710), drainage district
    // electors one per 40 acres (85-8-305).
    const blocks = await blockByPid6();
    expect(blocks.get('108172')).toBe('irrigation-district'); // Flathead Irrigation District
    expect(blocks.get('151139')).toBe('irrigation-district'); // the listing's "Irriation"
    expect(blocks.get('108162')).toBe('drainage-district'); // filed under 64 - IRRIGATION
  });

  it('an unclassified special district gets the placeholder', async () => {
    // Fire service areas are governed as the county commissioners choose (7-33-2403), cemetery and
    // television districts by the governing body's choice (7-11-1021), and regional water
    // authorities were not read: no block, so each gets the placeholder office.
    const blocks = await blockByPid6();
    for (const pid6 of [
      '250281', // Chief Cliff Fire Service Area
      '151191', // Big Sky Fire Department
      '151244', // Augusta Cemetery District
      '130071', // Basin Television District
      '214132', // Dry Prairie Rural Water Authority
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
    expect(meta.transformations?.join(' ')).toContain('740 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });
  it('a special district of each block gets its board', () => {
    expect(unitOffices('219163')).toEqual([
      [
        'Amsterdam Rural Fire District Board of Trustees',
        'fire-district-board',
        5,
        false,
        'county_approx:census:219163',
      ],
    ]);
    expect(unitOffices('219165')).toEqual([
      [
        'Rae Subdivision County Water and Sewer District Board of Directors',
        'water-district-board',
        5,
        false,
        'county_approx:census:219165',
      ],
    ]);
    expect(unitOffices('130059')).toEqual([
      [
        'Gallatin Valley Soil and Water Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
        false,
        'county_approx:census:130059',
      ],
    ]);
    expect(unitOffices('216800')).toEqual([
      [
        'Big Sky Resort Area District Board of Directors',
        'special-district-other',
        5,
        false,
        'county_approx:census:216800',
      ],
    ]);
    expect(unitOffices('195037')).toEqual([
      [
        'Public Hospital District of Beaverhead County Board of Trustees',
        'hospital-district-board',
        1,
        false,
        'county_approx:census:195037',
      ],
    ]);
  });

  it('a landowner-voter district gets no office', () => {
    // Irrigation (85-7-1710) and drainage (85-8-305) districts: votes by acreage, not by electors.
    expect(unitOffices('151084')).toEqual([]);
    expect(unitOffices('151181')).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    // A cemetery district and a fire service area: each body's size or choice is the governing
    // body's (7-11-1021, 7-33-2403), so each gets a placeholder office.
    expect(unitOffices('151182')).toEqual([
      [
        'Meadow View Cemetery District',
        'special-district-other',
        1,
        true,
        'county_approx:census:151182',
      ],
    ]);
    expect(unitOffices('219167')).toEqual([
      [
        'Clarkston Fire Service Area',
        'special-district-other',
        1,
        true,
        'county_approx:census:219167',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // Rural fire districts (MCA 7-33-2106(1)(a), elected in part every year) and hospital
    // districts with unknown seat count receive the annual May special-district schedule
    // (MCA 13-1-504(1)); the remaining fixed-size staggered boards without cited groups and
    // placeholders have no schedule.
    const offices = run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'));
    expect(offices).toHaveLength(7);
    for (const office of offices) {
      if (
        office.jurisdiction_key === 'census:195037' ||
        office.jurisdiction_key === 'census:219163'
      ) {
        expect(
          electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
          office.title,
        ).toEqual([
          ['2026-05-05', 'general', null],
          ['2027-05-04', 'general', null],
          ['2028-05-02', 'general', null],
          ['2029-05-08', 'general', null],
        ]);
      } else {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/mt), expanded with the
// registered Montana module over this family's saved units. Every expected value is written by
// hand from the fragment's cited sections of the Montana Code Annotated.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mt');
const MCA = 'https://mca.legmt.gov/bills/mca/';
const FIRE = 'census:219163'; // Amsterdam Rural Fire District
const WATER = 'census:219165'; // Rae Subdivision County Water and Sewer District
const CONSERVATION = 'census:130059'; // Gallatin Valley Soil and Water Conservation District
const RESORT = 'census:216800'; // Big Sky Resort Area District
const CEMETERY = 'census:151182'; // Meadow View Cemetery District (placeholder)

type PowerRow = [string, number, string | null, string | null];

/** The expansion's row order is not the template's; compare by power id. */
function byPowerId(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  [FIRE]: [
    [
      'property-tax-levy',
      2,
      'shall prepare annual budgets and request special levies for the budgets.',
      `${MCA}title_0070/chapter_0330/part_0210/section_0050/0070-0330-0210-0050.html`,
    ],
  ],
  [WATER]: [
    [
      'water-supply-rates',
      3,
      'The board of directors shall fix all water and sewer rates and shall, through the general manager, collect the sewer charges and the charges for the sale and distribution of water to all users.',
      `${MCA}title_0070/chapter_0130/part_0230/section_0010/0070-0130-0230-0010.html`,
    ],
    [
      'property-tax-levy',
      2,
      'cause taxes to be levied in the manner provided for in part 23 and this part for the purpose of paying any obligation of the district',
      `${MCA}title_0070/chapter_0130/part_0220/section_0210/0070-0130-0220-0210.html`,
    ],
    [
      'public-employee-bargaining',
      3,
      'The general manager and secretary must receive the compensation that the board determines, and each shall serve at the pleasure of the board.',
      `${MCA}title_0070/chapter_0130/part_0220/section_0770/0070-0130-0220-0770.html`,
    ],
  ],
  [CONSERVATION]: [
    [
      'soil-water-conservation',
      3,
      'develop comprehensive plans for the conservation of soil resources and for the control and prevention of soil erosion and for flood prevention and conservation, development, utilization, and disposal of water within the district',
      `${MCA}title_0760/chapter_0150/part_0040/section_0020/0760-0150-0040-0020.html`,
    ],
    [
      'public-employee-bargaining',
      3,
      'The supervisors may employ a secretary and other officers, agents, and employees, permanent and temporary, that they may require and shall determine their qualifications, duties, and compensation.',
      `${MCA}title_0760/chapter_0150/part_0030/section_0150/0760-0150-0030-0150.html`,
    ],
    [
      'property-tax-levy',
      2,
      'The supervisors of the district shall on or before the first Monday of July of each year furnish the board of county commissioners an estimate in writing of the amount of money to be raised by assessment which is needed for the next ensuing fiscal year.',
      `${MCA}title_0760/chapter_0150/part_0050/section_0110/0760-0150-0050-0110.html`,
    ],
  ],
};

describe('Montana statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: mtRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    expect(found, jurisdictionKey).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office for ${jurisdictionKey}`);
    }
    return office;
  }

  function powersOf(jurisdictionKey: string): PowerRow[] {
    const office = onlyOffice(jurisdictionKey);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPowerId);
  }

  function entryOf(blockKey: string) {
    const block = merged.template.template.special_districts.find((b) => b.key === blockKey);
    const [entry] = block?.offices ?? [];
    if (entry === undefined) {
      throw new Error(`no office entry in ${blockKey}`);
    }
    return entry;
  }

  it('statute powers carry their quotes', () => {
    for (const [key, expected] of Object.entries(STATUTE_POWERS)) {
      expect(powersOf(key), key).toEqual([...expected].sort(byPowerId));
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Resort area directors carry their cited MCA § 7-6-1541 bond-and-contract power; a
    // placeholder office carries no power rows.
    expect(powersOf(RESORT)).toEqual([
      [
        'public-fund-investment',
        2,
        'A resort area district may: (a) have perpetual succession; (b) sue and be sued in any court of competent jurisdiction; (c) acquire by any legal means real and personal property necessary to the full exercise of its powers; (d) make contracts, employ labor, and do all acts necessary for the full exercise of its powers; and (e) issue and repay bonds as provided in 7-6-1542.',
        `${MCA}title_0070/chapter_0060/part_0150/section_0410/0070-0060-0150-0410.html`,
      ],
    ]);
    expect(powersOf(CEMETERY)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 7-13-2234(1): the first Monday of the month after the May election.
    const water = entryOf('county-water-sewer-district');
    expect(water.term_start).toEqual({
      value: { month: 6, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 0 },
      source_url: `${MCA}title_0070/chapter_0130/part_0220/section_0340/0070-0130-0220-0340.html`,
      quote:
        "The term of office of a director begins on the first Monday of the month following the date of the director's election or appointment.",
      citation: 'MCA 7-13-2234(1)',
    });
    if (water.term_start !== null) {
      expect(termStartDate(water.term_start.value, 2026)).toBe('2026-06-01');
      expect(termStartDate(water.term_start.value, 2027)).toBe('2027-06-07');
    }
    // Rural fire trustees begin on election day itself (MCA 7-33-2106(1)(d)); resort, hospital,
    // and conservation districts stay null.
    expect(entryOf('rural-fire-district').term_start?.value).toEqual({
      kind: 'days_after_election',
      days: 0,
      nth_weekday: null,
    });
    expect(entryOf('rural-fire-district').term_start?.citation).toBe('MCA 7-33-2106(1)(d)');
    for (const key of ['resort-area-district', 'conservation-district', 'hospital-district']) {
      expect(entryOf(key).term_start, key).toBeNull();
    }
    const hospital = entryOf('hospital-district');
    expect(hospital.legal_sizes?.value).toEqual([3, 5]);
    expect(hospital.elected_in_part?.value).toBe(true);
    expect(hospital.pay).toMatchObject({ kind: 'none', amount_cents: 0, period: 'year' });
  });

  it('school and district pay and ceilings', () => {
    // Water directors' monthly salary is capped by district population unless the voters approve
    // more (7-13-2273), and conservation supervisors are paid only as the board unanimously
    // approves (76-15-313(3)): both are set by each body, so no statute amount and no pay columns.
    expect(entryOf('county-water-sewer-district').pay).toEqual({ local: true });
    expect(entryOf('conservation-district').pay).toEqual({ local: true });
    for (const key of [WATER, CONSERVATION, FIRE, RESORT]) {
      const office = onlyOffice(key);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_annual_cents,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        key,
      ).toEqual([null, null, null, null, null, null]);
    }
  });
});

// Oregon's special-district fragment checked alone, its classifier run over every Oregon special
// district of the 2026 Government Units Listing (saved with its sidecar), and the fragment expanded
// over captured stage 1 units of Deschutes (41017), Douglas (41019), Multnomah (41051) and Tillamook
// (41057) counties, with Malheur (41045) in a second capture for its road assessment district: one
// district of each block and one no block classifies, before the folder is the state (D-950). Every
// expected value below is worked by hand from the fragment, the part and the saved rows.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { orRules } from '@citizenrun/rules/states/or';
import { orSpecialDistrictsPart } from '@citizenrun/rules/states/or/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'or',
  'special-districts',
);
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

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
      (id) => !orSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !orSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'OR',
    holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
    parts: [orSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let malheur: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'or-special-districts-'));
  const templatePath = join(tmp, 'or.yaml');
  await writeFile(templatePath, whole.text);
  const rules = withStubbedIds(whole.template);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(join(FIXTURE, 'units')),
    today: TODAY,
    now: NOW,
  });
  malheur = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(join(FIXTURE, 'units-malheur')),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(pid6: string, from: PilotRun = run) {
  return officesOf(from, `census:${pid6}`).map((o) => [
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

function placeholder(pid6: string, title: string) {
  return [[title, 'special-district-other', 1, true, `county_approx:census:${pid6}`]];
}

function electionDates(pid6: string, from: PilotRun = run): readonly (readonly [string, string])[] {
  return officesOf(from, `census:${pid6}`).flatMap((o) =>
    electionsOf(from, o.slug).map((e) => [e.election_date, e.kind] as const),
  );
}

describe('Oregon special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'OR' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...orSpecialDistrictsPart.schedules, 'or_county_cycle'].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...orSpecialDistrictsPart.trackSets, 'or_county_nonpartisan'].sort(),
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
          o.track_set,
        ]),
      ]),
    ).toEqual([
      [
        'rural-fire-protection-district',
        true,
        [['fire-district-board', 5, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'domestic-water-supply-district',
        true,
        [['water-district-board', 5, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      ['irrigation-district', false, []],
      ['drainage-district', false, []],
      [
        'sanitary-district',
        true,
        [['water-district-board', null, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'water-control-district',
        true,
        [['water-district-board', null, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'water-improvement-district',
        true,
        [['special-district-other', null, null, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'joint-water-and-sanitary-authority',
        true,
        [['special-district-other', null, null, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'sanitary-authority',
        true,
        [['water-district-board', 5, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'water-authority',
        true,
        [['water-district-board', null, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'health-district',
        true,
        [['hospital-district-board', 5, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'soil-and-water-conservation-district',
        true,
        [
          [
            'soil-water-conservation-board',
            null,
            4,
            'or_district_general_even',
            'or_district_swcd',
          ],
        ],
      ],
      [
        'special-road-district',
        true,
        [['special-district-other', null, null, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'cemetery-maintenance-district',
        true,
        [['special-district-other', null, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'park-and-recreation-district',
        true,
        [['special-district-other', null, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'library-district',
        true,
        [['special-district-other', 5, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'port',
        true,
        [['special-district-other', 5, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      ['housing-authority', false, []],
      [
        'peoples-utility-district',
        true,
        [
          ['public-power-board', 5, 4, 'or_district_general_even', 'or_district_pud'],
          ['public-power-board', null, 4, 'or_district_general_even', 'or_district_pud'],
        ],
      ],
      [
        'transportation-district',
        true,
        [['transit-board', 7, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      [
        'road-assessment-district',
        true,
        [['special-district-other', null, null, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      ['county-service-district', false, []],
      ['mass-transit-district', false, []],
      [
        '9-1-1-communications-district',
        true,
        [['special-district-other', null, 4, 'or_district_may_odd', 'or_district_nonpartisan']],
      ],
      ['port-of-portland', false, []],
      ['intergovernmental-body', false, []],
      ['district-improvement-company', false, []],
      ['joint-dispatch-agency', false, []],
      [
        'metropolitan-service-district',
        true,
        [
          ['special-district-other', 1, 4, 'or_county_cycle', 'or_county_nonpartisan'],
          ['special-district-other', null, 4, 'or_county_cycle', 'or_county_nonpartisan'],
        ],
      ],
    ]);
    // Fixed-size boards are elected in parts with no split stated per district; unsized boards
    // mark seat_count_known: false. None carries stagger groups.
    for (const block of template.special_districts) {
      if (block.key === 'metropolitan-service-district') continue;
      for (const office of block.offices) {
        if (office.placeholder === true) continue;
        expect(office.stagger, office.key).toEqual([]);
        if (office.seat_count_known === false) {
          expect(office.elected_in_part, office.key).toBeUndefined();
        } else {
          expect(office.elected_in_part?.value, office.key).toBe(true);
        }
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(1029);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      '9-1-1-communications-district active': 3,
      'cemetery-maintenance-district active': 65,
      'county-service-district active': 3,
      'district-improvement-company active': 14,
      'domestic-water-supply-district active': 108,
      'drainage-district active': 36,
      'health-district active': 30,
      'housing-authority active': 18,
      'intergovernmental-body active': 48,
      'irrigation-district active': 57,
      'joint-dispatch-agency active': 4,
      'joint-water-and-sanitary-authority active': 6,
      'library-district active': 26,
      'mass-transit-district active': 3,
      'metropolitan-service-district active': 1,
      'none active': 11,
      'park-and-recreation-district active': 54,
      'peoples-utility-district active': 12,
      'port active': 22,
      'port-of-portland active': 1,
      'road-assessment-district active': 4,
      'rural-fire-protection-district active': 265,
      'sanitary-authority active': 2,
      'sanitary-district active': 34,
      'soil-and-water-conservation-district active': 46,
      'special-road-district active': 104,
      'transportation-district active': 10,
      'water-authority active': 1,
      'water-control-district active': 31,
      'water-improvement-district active': 10,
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
    expect(meta.transformations?.join(' ')).toContain('1029 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a special district of each block with a statutory board gets its board', () => {
    expect(unitOffices('133284')).toEqual(
      board(
        '133284',
        'Deschutes County Rural Fire Protection District 2 Board of Directors',
        'fire-district-board',
        5,
      ),
    );
    expect(unitOffices('154740')).toEqual(
      board(
        '154740',
        'Winston Dillard Water District Board of Commissioners',
        'water-district-board',
        5,
      ),
    );
    expect(unitOffices('133293')).toEqual(
      board('133293', 'Roseburg Urban Sanitary Authority Board', 'water-district-board', 5),
    );
    expect(unitOffices('205232')).toEqual(
      board(
        '205232',
        'Lower Umpqua Hospital District Board of Directors',
        'hospital-district-board',
        5,
      ),
    );
    expect(unitOffices('219970')).toEqual(
      board('219970', 'Deschutes Public Library District Board', 'special-district-other', 5),
    );
    expect(unitOffices('207072')).toEqual(
      board('207072', 'Port of Umpqua Board of Commissioners', 'special-district-other', 5),
    );
    expect(unitOffices('249969')).toEqual(
      board('249969', 'Umpqua Public Transportation District Board', 'transit-board', 7),
    );
    expect(unitOffices('155027')).toEqual(
      board(
        '155027',
        'Tillamook Peoples Utility District Board of Directors',
        'public-power-board',
        5,
      ),
    );
  });

  it('a district whose board size its formation sets gets an unsized board or placeholder', () => {
    // Sanitary (450.045), water control (553.210), water authority (450.650), soil and water
    // conservation (568.560), cemetery (265.050), park and recreation (266.310) and 9-1-1
    // communications (403.310) districts now get an unsized board entry on the May odd-year
    // schedule; water improvement, joint water and sanitary authority, special road and road
    // assessment districts keep the placeholder.
    const may: readonly (readonly [string, string])[] = [
      ['2027-05-18', 'general'],
      ['2029-05-15', 'general'],
    ];
    const evenNovember: readonly (readonly [string, string])[] = [
      ['2026-11-03', 'general'],
      ['2028-11-07', 'general'],
    ];
    const unsized: readonly [string, string, string, readonly (readonly [string, string])[]][] = [
      ['239797', 'Glide-idleyld Sanitary District Board', 'water-district-board', may],
      ['139691', 'Sutherlin Water Control District Board', 'water-district-board', may],
      ['198513', 'Sunrise Water Authority Board', 'water-district-board', may],
      [
        '154739',
        'Umpqua Soil and Water Conservation District Board',
        'soil-water-conservation-board',
        evenNovember,
      ],
      ['154750', 'Riddle Cemetery Maintenance District Board', 'special-district-other', may],
      ['219967', 'Redmond Area Park and Recreation District Board', 'special-district-other', may],
      [
        '155030',
        'Tillamook County Emergency Communications District Board',
        'special-district-other',
        may,
      ],
    ];
    for (const [pid6, title, type, expectedDates] of unsized) {
      expect(unitOffices(pid6), pid6).toEqual(board(pid6, title, type, 1));
      expect(officesOf(run, `census:${pid6}`)[0]?.seat_count_known, pid6).toBe(false);
      expect(electionDates(pid6), pid6).toEqual(expectedDates);
    }
    const placeholders: readonly [string, string, PilotRun][] = [
      ['218173', 'Alsea Riviera Water Improvement District', run],
      ['154737', 'Tri City Water and Sanitary Authority', run],
      ['218185', 'Sunforest Estates Special Road District', run],
      ['154940', 'Nyssa Road Assessment District 2', malheur],
    ];
    for (const [pid6, title, from] of placeholders) {
      expect(unitOffices(pid6, from), pid6).toEqual(placeholder(pid6, title));
      expect(electionDates(pid6, from), pid6).toEqual(may);
    }
  });

  it('a district whose board is not elected by its voters gets no office', () => {
    // Irrigation (545.002(3): landowners vote), drainage (547.105(4): one vote per acre), housing
    // authorities (456.095: appointed), county service districts (451.485: the county court), mass
    // transit districts (267.090: the Governor appoints) and the Port of Portland (778.215).
    for (const pid6 of ['154714', '133387', '212770', '154723', '133380', '212896']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(unitOffices('252614')).toEqual(placeholder('252614', 'Tumalo Basin Sewer Disrict'));
  });

  it('elections follow the schedules', () => {
    // Today is 9 December 2026; the expansion writes the elections from 400 days before it to 1,095
    // days after (4 November 2025 to 8 December 2029). The regular district election is the third
    // Tuesday in May of odd years (18 May 2027, 15 May 2029); people's utility district directors are
    // elected at the general elections of 3 November 2026 and 7 November 2028.
    const may: readonly (readonly [string, string])[] = [
      ['2027-05-18', 'general'],
      ['2029-05-15', 'general'],
    ];
    for (const pid6 of ['133284', '154740', '133293', '205232', '219970', '207072', '249969']) {
      expect(electionDates(pid6), pid6).toEqual(may);
    }
    expect(electionDates('155027')).toEqual([
      ['2026-11-03', 'general'],
      ['2028-11-07', 'general'],
    ]);
    expect(electionDates('252614')).toEqual([]);
  });

  it('each elected board has its seats up unknown', () => {
    for (const pid6 of ['133284', '154740', '205232', '155027']) {
      for (const office of officesOf(run, `census:${pid6}`)) {
        expect(office.seats_up_next, pid6).toBeNull();
      }
    }
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/or/, expanded with the
// registered module over the same saved units. Every expected value is worked by hand from the
// chapter pages each entry cites on the Legislature's host.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'or');
const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';

type PowerCase = readonly [power: string, relevance: number, citation: string];

// The elected board of each block that writes one, with the unit of the saved sample it expands on.
const STATUTE_POWERS: readonly (readonly [
  pid6: string,
  key: string,
  page: string,
  powers: readonly PowerCase[],
])[] = [
  [
    '133284',
    'rural-fire-protection-district-directors',
    'ors478.html',
    [
      ['property-tax-levy', 3, 'ORS 478.410(1)'],
      ['public-employee-bargaining', 2, 'ORS 478.260(1)'],
      ['public-fund-investment', 1, 'ORS 478.390'],
    ],
  ],
  [
    '154740',
    'domestic-water-supply-district-commissioners',
    'ors264.html',
    [
      ['water-supply-rates', 3, 'ORS 264.310'],
      ['property-tax-levy', 2, 'ORS 264.300(1)'],
      ['public-employee-bargaining', 3, 'ORS 264.430(3)'],
    ],
  ],
  [
    '133293',
    'sanitary-authority-board',
    'ors450.html',
    [
      ['property-tax-levy', 2, 'ORS 450.885(4)'],
      ['public-employee-bargaining', 3, 'ORS 450.815(6)'],
    ],
  ],
  [
    '205232',
    'health-district-directors',
    'ors440.html',
    [
      ['public-hospital-governance', 3, 'ORS 440.320(1)(a)(A)'],
      ['property-tax-levy', 2, 'ORS 440.395(1)'],
    ],
  ],
  ['219970', 'library-district-board', 'ors357.html', [['property-tax-levy', 2, 'ORS 357.261(4)']]],
  [
    '207072',
    'port-commissioners',
    'ors777.html',
    [
      ['property-tax-levy', 2, 'ORS 777.430(1)'],
      ['public-employee-bargaining', 3, 'ORS 777.150'],
    ],
  ],
  [
    '155027',
    'peoples-utility-district-directors',
    'ors261.html',
    [
      ['public-power-governance', 3, 'ORS 261.465(1)'],
      ['property-tax-levy', 2, 'ORS 261.305(9)'],
      ['public-employee-bargaining', 3, 'ORS 261.345(3)'],
    ],
  ],
  [
    '249969',
    'transportation-district-board',
    'ors267.html',
    [
      ['transit-service-fares', 3, 'ORS 267.570(1)(d)'],
      ['property-tax-levy', 2, 'ORS 267.620(1)'],
      ['public-employee-bargaining', 3, 'ORS 267.570(1)(c)'],
    ],
  ],
];

function byPowerId(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Oregon statute pass, special-district', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: orRules,
      units: await loadPilotUnits(join(FIXTURE, 'units')),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(key: string) {
    const found = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === key);
    if (found === undefined) throw new Error(`no special-district entry ${key}`);
    return found;
  }

  function onlyOffice(pid6: string) {
    const found = officesOf(merged, `census:${pid6}`);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office for ${pid6}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(pid6: string) {
    const office = onlyOffice(pid6);
    return merged.expand.officePowers.filter((p) => p.office_key === office.slug);
  }

  it('statute powers carry their quotes', () => {
    for (const [pid6, key, page, powers] of STATUTE_POWERS) {
      const written = entry(key);
      expect(
        written.powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual(powers);
      // Every power cites the chapter of the district's own act on the Legislature's host.
      for (const power of written.powers) {
        expect(power.source_url, `${key} ${power.power}`).toBe(`${ORS}${page}`);
      }
      const rows = powersOf(pid6);
      // A rural fire protection district's rows are written only where each quote is grounded
      // (the expand stage's district scope); this run carries no grounding marks, so none.
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPowerId),
        key,
      ).toEqual(
        key === 'rural-fire-protection-district-directors'
          ? []
          : written.powers
              .map((p) => [p.power, p.relevance, p.quote, p.source_url])
              .sort(byPowerId),
      );
    }
    expect(
      powersOf('155027')
        .filter((r) => r.power_id === 'public-power-governance')
        .map((r) => r.quote),
    ).toEqual([
      '(1) The board shall supervise and regulate every utility owned, operated or owned and operated by the district, including the fixing and adjusting of rates, rentals, charges and classifications, contracts, practices and schedules, for or in connection with any service, product or commodity owned or controlled by the district.',
    ]);
    expect(
      powersOf('154740')
        .filter((r) => r.power_id === 'water-supply-rates')
        .map((r) => r.quote),
    ).toEqual([
      'A district shall charge consumers for the water furnished and fix and collect the rates therefor. Rates charged may be fixed and classified according to the type of use and according to the amount of water used.',
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // A sanitary authority board is typed `water-district-board` (sewer service), but chapter 450
    // gives it sewer charges (450.880), not water rates: the type's default is not carried.
    expect(defaults.get('water-district-board')?.has('water-supply-rates')).toBe(true);
    expect(powersOf('133293').map((r) => r.power_id)).not.toContain('water-supply-rates');
    // Chapter 261 speaks of no large-load terms, so the public-power default of that id is not
    // carried; the board's own rate power is.
    expect(defaults.get('public-power-board')?.has('large-load-contracts')).toBe(true);
    expect(powersOf('155027').map((r) => r.power_id)).not.toContain('large-load-contracts');
    // Every row of every elected board is quoted.
    for (const [pid6] of STATUTE_POWERS) {
      expect(
        powersOf(pid6).every((r) => r.quote !== null),
        pid6,
      ).toBe(true);
    }
    // A placeholder office is typed `special-district-other`, which has no default, and takes no
    // row; unsized statutory boards with no statute powers written carry their office type's
    // unquoted national default.
    expect(defaults.get('special-district-other')).toBeUndefined();
    expect(powersOf('154737')).toEqual([]);
    expect(powersOf('252614')).toEqual([]);
    expect(powersOf('239797').map((r) => [r.power_id, r.relevance, r.quote, r.confidence])).toEqual(
      [['water-supply-rates', 3, null, 'low']],
    );
    expect(powersOf('154739').map((r) => [r.power_id, r.relevance, r.quote, r.confidence])).toEqual(
      [['soil-water-conservation', 3, null, 'low']],
    );
  });

  it('terms start as the law says', () => {
    // ORS 261.420: people's utility district directors begin on the first Monday in January after
    // the general election that elects them.
    const pud = entry('peoples-utility-district-directors').term_start;
    expect(pud).toEqual({
      value: { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
      source_url: `${ORS}ors261.html`,
      quote:
        'The terms of directors shall commence on the first Monday in January next following their election.',
      citation: 'ORS 261.420',
    });
    // ORS 357.236(2): library district board members hold office from July 1 after the regular
    // district election in May.
    const library = entry('library-district-board').term_start;
    expect(library).toEqual({
      value: { month: 7, day: 1, nth_weekday: null, year_offset: 0 },
      source_url: `${ORS}ors357.html`,
      quote:
        '(2) Each district board member elected shall take an oath of office and shall hold office from July 1, next following election.',
      citation: 'ORS 357.236(2)',
    });
    if (pud !== null && library !== null) {
      // Elected 3 November 2026 and 7 November 2028; 18 May 2027.
      expect(termStartDate(pud.value, 2026)).toBe('2027-01-04');
      expect(termStartDate(pud.value, 2028)).toBe('2029-01-01');
      expect(termStartDate(library.value, 2027)).toBe('2027-07-01');
    }
    // Regular district boards elected in May odd years commence July 1 following election (ORS 255.335(4)).
    for (const key of [
      'rural-fire-protection-district-directors',
      'domestic-water-supply-district-commissioners',
      'sanitary-authority-board',
      'health-district-directors',
      'port-commissioners',
      'transportation-district-board',
    ]) {
      expect(entry(key).term_start?.value, key).toEqual({
        month: 7,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
    }
  });

  it('school and district pay and ceilings', () => {
    // ORS 198.190 lets a district pay its board members up to $50 a day, so each board sets its
    // members' pay within that cap; people's utility districts, which 198.180 leaves out, set
    // their directors' compensation themselves (261.305(10)). A maximum is not a template field,
    // so no office carries a pay or maximum column.
    for (const [pid6, key] of STATUTE_POWERS) {
      expect(entry(key).pay, key).toEqual({ local: true });
      const office = onlyOffice(pid6);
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

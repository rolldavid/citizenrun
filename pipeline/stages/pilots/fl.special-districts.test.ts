// Florida's special-district fragment checked alone and expanded in process over saved special
// districts of Brevard, Broward and Lee (one per block, a water control district a special act
// elects, a community development district and two that no block classifies) with the family's own
// rules part, before the folder is the state (D-950). Every expected value below is worked by hand
// from the fragment, the saved listing rows and the part; the test asserts on this family's offices
// only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { flRules } from '@citizenrun/rules/states/fl';
import { FL_COUNTY_PARTISAN, flCountiesPart } from '@citizenrun/rules/states/fl/counties';
import { flSpecialDistrictsPart } from '@citizenrun/rules/states/fl/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadUnitOverrides } from '../../lib/data-files.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'fl',
  'special-districts',
);

// One saved unit per block.
const SANIBEL_FIRE = 'census:102059';
const SAN_CARLOS_WATER_CONTROL = 'census:144561';
const BROWARD_SOIL = 'census:144462';
const LEE_MOSQUITO = 'census:183712';
const PORT_MALABAR_RECREATION = 'census:144443';
const LEE_HOUSING = 'census:102061';
const BROWARD_WORKFORCE = 'census:216968';
const LEE_HOUSING_FINANCE = 'census:102060';
const BROWARD_CHILDRENS_COUNCIL = 'census:213960';
// A Broward County water control district elected by resident voters under its special act, a
// community development district, and two that no block classifies.
const CENTRAL_BROWARD_WATER_CONTROL = 'census:144464';
const PEMBROKE_HARBOR_CDD = 'census:235973';
const NORTH_BROWARD_HOSPITAL = 'census:144448';
const CORAL_SPRINGS_IMPROVEMENT = 'census:189821';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set([...flSpecialDistrictsPart.schedules, ...flCountiesPart.schedules]);
  const trackSets = new Set([...flSpecialDistrictsPart.trackSets, ...flCountiesPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !schedules.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !trackSets.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'FL',
    holidays: (year) => ({ state: 'FL', year, holidays: federalHolidays(year) }),
    parts: [flSpecialDistrictsPart, flCountiesPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'fl-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'fl.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean];

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

describe('Florida special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'FL' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...flSpecialDistrictsPart.schedules, FL_COUNTY_PARTISAN].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...flSpecialDistrictsPart.trackSets, FL_COUNTY_PARTISAN].sort(),
    );
  });

  it('blocks keep the order of D-321', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['st-lucie-county-fire-district', false],
      ['south-walton-fire-control-district', true],
      ['three-member-fire-control-district', true],
      ['independent-special-fire-control-district', true],
      ['water-control-district', false],
      ['soil-and-water-conservation-district', true],
      ['lee-county-mosquito-control-district', true],
      ['anastasia-mosquito-control-district', true],
      ['collier-mosquito-control-district', true],
      ['florida-keys-mosquito-control-district', true],
      ['mosquito-control-district-stagger-1-2', true],
      ['mosquito-control-district-stagger-2-1', true],
      ['mosquito-control-district', true],
      ['mobile-home-park-recreation-district', true],
      ['west-volusia-hospital-authority', true],
      ['indian-river-county-hospital-district', true],
      ['canaveral-port-authority', true],
      ['sebastian-inlet-district', true],
      ['emerald-coast-utilities-authority', true],
      ['homosassa-special-water-district', true],
      ['lehigh-acres-municipal-services-improvement-district', true],
      ['central-county-water-control-district', true],
      ['south-broward-drainage-district', true],
      ['central-broward-water-control-district', true],
      ['sunshine-water-control-district', true],
      ['pine-tree-water-control-district', true],
      ['housing-authority', false],
      ['local-workforce-development-board', false],
      ['housing-finance-authority', false],
      ['childrens-services-council', false],
      ['water-control-or-drainage-district', false],
      ['water-management-district', false],
      ['inland-navigation-district', false],
      ['elected-special-district-9-stagger-5-4', true],
      ['elected-special-district-7-stagger-4-3', true],
      ['elected-special-district-7-stagger-3-4', true],
      ['elected-special-district-7-elected-in-part', true],
      ['elected-special-district-5-stagger-3-2', true],
      ['elected-special-district-5-stagger-2-3', true],
      ['elected-special-district-5-cycle-2026', true],
      ['elected-special-district-3-stagger-1-2', true],
      ['elected-special-district-2-stagger-1-1', true],
      ['county-water-and-sewer-district', true],
      ['community-redevelopment-agency', false],
    ]);
  });

  it('a special district of each block gets its board', () => {
    // s. 191.005(1)(a): a five-member board.
    expect(offices(SANIBEL_FIRE)).toEqual([
      ['Sanibel Island Fire Control District Commissioner', 'fire-district-board', 5, false],
    ]);
    // s. 582.19(1): five supervisors; the Broward district is filed under the multi-function code.
    expect(offices(BROWARD_SOIL)).toEqual([
      [
        'Broward Soil and Water Conservation District Supervisor',
        'soil-water-conservation-board',
        5,
        false,
      ],
    ]);
    // Lee County Mosquito Control District elects seven commissioners across seven staggered areas.
    expect(offices(LEE_MOSQUITO)).toEqual([
      ['Lee County Mosquito Control District Commissioner', 'special-district-other', 7, false],
    ]);
    // s. 418.302(1): nine trustees.
    expect(offices(PORT_MALABAR_RECREATION)).toEqual([
      [
        'Port Malabar Holiday Park Mobile Home Recreation District Trustee',
        'special-district-other',
        9,
        false,
      ],
    ]);
    // ch. 2002-362, s. 1: six zone commissioners elected by qualified electors.
    expect(offices(CENTRAL_BROWARD_WATER_CONTROL)).toEqual([
      ['Central Broward Water Control District Commissioner', 'water-district-board', 6, false],
    ]);
  });

  it('a landowner district gets no office', () => {
    // s. 298.11(2): one vote per acre of assessable land.
    expect(offices(SAN_CARLOS_WATER_CONTROL)).toEqual([]);
  });

  it('an appointed district gets no office', () => {
    // ss. 421.05(1), 445.007(1), 159.605(1), 125.901(1)(a).
    for (const key of [
      LEE_HOUSING,
      BROWARD_WORKFORCE,
      LEE_HOUSING_FINANCE,
      BROWARD_CHILDRENS_COUNCIL,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('a community development district gets a placeholder', () => {
    // s. 190.006(3): its seats move from landowners to electors by thresholds the listing does not
    // carry, so no block classifies it.
    const [office] = officesOf(run, PEMBROKE_HARBOR_CDD);
    expect(offices(PEMBROKE_HARBOR_CDD)).toEqual([
      ['Pembroke Harbor Community Development Dist', 'special-district-other', 1, true],
    ]);
    expect(office?.term_years).toBeNull();
    expect(office?.partisan).toBeNull();
    expect(office?.pay_annual_cents).toBeNull();
    expect(elections(PEMBROKE_HARBOR_CDD)).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    // A hospital district whose act was not read and an improvement district: no block.
    expect(offices(NORTH_BROWARD_HOSPITAL)).toEqual([
      ['North Broward Hospital District', 'special-district-other', 1, true],
    ]);
    expect(offices(CORAL_SPRINGS_IMPROVEMENT)).toEqual([
      ['Coral Springs Improvement District', 'special-district-other', 1, true],
    ]);
    for (const key of [NORTH_BROWARD_HOSPITAL, CORAL_SPRINGS_IMPROVEMENT]) {
      expect(elections(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // Today 2026-12-14: the window holds 2026's general election and 2028's. The fire and soil
    // boards are elected in part at every general election (ss. 191.005(1)(b)3., 582.18(1)); Lee
    // County Mosquito Control elects staggered groups in both 2026 (3 seats) and 2028 (4 seats);
    // the trustees on an ordinance date, which gives none.
    expect(elections(SANIBEL_FIRE)).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections(BROWARD_SOIL)).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections(CENTRAL_BROWARD_WATER_CONTROL)).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections(LEE_MOSQUITO)).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections(PORT_MALABAR_RECREATION)).toEqual([]);
  });

  it('resign-to-run is a cited restriction', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const qualifying = template.special_districts
      .flatMap((b) => b.offices)
      .filter((o) => o.track_set === 'fl_district_qualifying');
    expect(qualifying.length).toBeGreaterThanOrEqual(21);
    expect(qualifying.map((o) => o.key)).toEqual(
      expect.arrayContaining([
        'fire-control-district-commissioners',
        'south-walton-fire-control-district-commissioners',
        'three-member-fire-control-district-commissioners',
        'soil-water-conservation-district-supervisors',
        'lee-county-mosquito-control-district-commissioners',
        'anastasia-mosquito-control-district-commissioners',
        'collier-mosquito-control-district-commissioners',
        'florida-keys-mosquito-control-district-commissioners',
        'mosquito-control-district-stagger-1-2-commissioners',
        'mosquito-control-district-stagger-2-1-commissioners',
        'mosquito-control-district-commissioners',
        'west-volusia-hospital-authority-commissioners',
        'indian-river-county-hospital-district-trustees',
        'sebastian-inlet-district-commissioners',
        'homosassa-special-water-district-commissioners',
        'lehigh-acres-msid-commissioners',
        'central-county-wcd-popular-supervisors',
        'south-broward-drainage-district-commissioners',
        'central-broward-water-control-district-commissioners',
        'sunshine-water-control-district-supervisors',
        'pine-tree-water-control-district-supervisors',
      ]),
    );
    for (const o of qualifying) {
      expect(
        o.job_restrictions.map((r) => [r.kind, r.citation]),
        o.key,
      ).toEqual([['resign_to_run', 's. 99.012(3)(a), F.S.']]);
    }
  });

  it('matches all seven verified fire/mosquito size overrides, staggered mosquito cycles, and added elected boards', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const makeUnit = (key: string, name: string, functionName: string | null): ExpandUnit => ({
      key,
      kind: 'special_district',
      name,
      population: null,
      censusActive: true,
      timezone: 'America/New_York',
      unitTypeCode: null,
      functionName,
      schoolLevel: null,
      countyGeoid: '12071',
      placeGeoid: null,
      ownDistrictKey: `county_approx:${key}`,
      exactViaKeys: ['tiger:county:12071'],
    });

    const matchSeatCountAndStagger = (unit: ExpandUnit) => {
      const m = matchUnit(unit, template);
      if (m.kind !== 'special_district') return null;
      const block = template.special_districts[m.index];
      const office = block?.offices[0];
      return {
        blockKey: block?.key ?? null,
        seats: office?.seats.count?.value ?? null,
        stagger: office?.stagger.map((s) => [s.first, s.seats]) ?? [],
      };
    };

    // Seven verified board-size overrides
    expect(
      matchSeatCountAndStagger(
        makeUnit('census:183712', 'Lee County Mosquito Control District', '32 - HEALTH'),
      ),
    ).toEqual({
      blockKey: 'lee-county-mosquito-control-district',
      seats: 7,
      stagger: [
        [2024, 4],
        [2026, 3],
      ],
    });
    expect(
      matchSeatCountAndStagger(
        makeUnit('census:144668', 'Anastasia Mosquito Control District', '32 - HEALTH'),
      ),
    ).toEqual({
      blockKey: 'anastasia-mosquito-control-district',
      seats: 5,
      stagger: [
        [2024, 3],
        [2026, 2],
      ],
    });
    expect(
      matchSeatCountAndStagger(
        makeUnit('census:183711', 'Collier Mosquito Control District', '32 - HEALTH'),
      ),
    ).toEqual({
      blockKey: 'collier-mosquito-control-district',
      seats: 5,
      stagger: [
        [2024, 2],
        [2026, 3],
      ],
    });
    expect(
      matchSeatCountAndStagger(
        makeUnit(
          'census:183713',
          'Florida Keys (monroe County) Mosquito Control District',
          '32 - HEALTH',
        ),
      ),
    ).toEqual({
      blockKey: 'florida-keys-mosquito-control-district',
      seats: 5,
      stagger: [
        [2024, 3],
        [2026, 2],
      ],
    });
    expect(
      matchSeatCountAndStagger(
        makeUnit(
          'census:206248',
          'South Walton Fire Control District',
          '24 - LOCAL FIRE PROTECTION',
        ),
      ),
    ).toEqual({
      blockKey: 'south-walton-fire-control-district',
      seats: 7,
      stagger: [],
    });
    expect(
      matchSeatCountAndStagger(
        makeUnit(
          'census:102058',
          'Boca Grande Fire Control District',
          '24 - LOCAL FIRE PROTECTION',
        ),
      ),
    ).toEqual({
      blockKey: 'three-member-fire-control-district',
      seats: 3,
      stagger: [],
    });
    expect(
      matchSeatCountAndStagger(
        makeUnit(
          'census:124332',
          'Captiva Island Fire Control District',
          '24 - LOCAL FIRE PROTECTION',
        ),
      ),
    ).toEqual({
      blockKey: 'three-member-fire-control-district',
      seats: 3,
      stagger: [],
    });

    // Staggered three-member mosquito boards
    for (const [key, name, expected] of [
      [
        'census:204197',
        'Amelia Island Mosquito Control District',
        [
          [2024, 1],
          [2026, 2],
        ],
      ],
      [
        'census:124305',
        'Citrus County Mosquito Control District',
        [
          [2024, 1],
          [2026, 2],
        ],
      ],
      [
        'census:124340',
        'Manatee County Mosquito Control District',
        [
          [2024, 1],
          [2026, 2],
        ],
      ],
      [
        'census:184778',
        'Fort Myers Beach Mosquito Control Tax District',
        [
          [2024, 2],
          [2026, 1],
        ],
      ],
      [
        'census:124364',
        'Pasco County Mosquito Control District',
        [
          [2024, 2],
          [2026, 1],
        ],
      ],
      [
        'census:206249',
        'South Walton County Mosquito Control District',
        [
          [2024, 2],
          [2026, 1],
        ],
      ],
    ] as const) {
      const result = matchSeatCountAndStagger(makeUnit(key, name, '32 - HEALTH'));
      expect(result?.seats, name).toBe(3);
      expect(result?.stagger, name).toEqual(expected);
    }

    // Non-staggered mosquito board stays on the 3-member 2024 default
    expect(
      matchSeatCountAndStagger(
        makeUnit('census:144502', 'East Flagler Mosquito Control District', '32 - HEALTH'),
      ),
    ).toEqual({
      blockKey: 'mosquito-control-district',
      seats: 3,
      stagger: [[2024, 3]],
    });

    // Verify unit-overrides.yaml fixes Liberty Fire District county and adds the 61 missing boards
    const overrides = await loadUnitOverrides();
    const liberty = overrides.find((o) => o.pid6 === '216724');
    expect(liberty).toMatchObject({
      pid6: '216724',
      fips_county: '131',
      county_area_name: 'Walton',
    });

    const addedFl = overrides.filter((o) => o.add === true && o.fips_state === '12');
    expect(addedFl).toHaveLength(61);
    const addedNames = addedFl.map((o) => o.name ?? '');
    expect(addedNames).not.toContain('Dorcas Fire District');
    expect(addedNames).not.toContain('Lee Memorial Health System Board of Directors');
    expect(addedNames).not.toContain('Greeneway Improvement District');
    expect(addedNames).not.toContain('Reserve Community Development District # 2');

    // Every added FL board and the 10 verified alternate-spelling Census boards match a template block
    for (const o of addedFl) {
      const key = `census:${o.pid6}`;
      const res = matchSeatCountAndStagger(makeUnit(key, o.name ?? key, null));
      expect(res, o.name).not.toBeNull();
      expect(res?.seats ?? 0, o.name).toBeGreaterThanOrEqual(2);
    }
    for (const key of [
      'census:102048',
      'census:195396',
      'census:213956',
      'census:213957',
      'census:214037',
      'census:214540',
      'census:215226',
      'census:217877',
      'census:219615',
      'census:236003',
    ]) {
      const res = matchSeatCountAndStagger(
        makeUnit(key, key, '99 - OTHER MULTI-FUNCTION DISTRICTS'),
      );
      expect(res?.seats, key).toBe(5);
    }
    // Partial-notice districts must remain unclassified placeholders (never forced to 5 seats)
    expect(
      matchSeatCountAndStagger(
        makeUnit(
          'census:217878',
          'Southern Hills Plantation II Community Development District',
          '99 - OTHER MULTI-FUNCTION DISTRICTS',
        ),
      ),
    ).toBeNull();
    expect(
      matchSeatCountAndStagger(
        makeUnit(
          'census:214039',
          'Stone Lake Ranch Community Development District',
          '99 - OTHER MULTI-FUNCTION DISTRICTS',
        ),
      ),
    ).toBeNull();
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/fl), expanded with the
// registered Florida module over this family's saved units. Every expected value is written by hand
// from the fragment's cited sections.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'fl');
const STATUTE = (section: string) => `https://www.flsenate.gov/Laws/Statutes/2025/${section}`;

// An office's power rows, compared sorted by power id.
type PowerRow = [string, number, string | null, string | null];

function byPower(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

// ss. 191.009(1), 191.008(2) and 191.006(16): fire-district-board has no national default, so these
// are the commissioners' only rows.
const FIRE_POWERS: readonly PowerRow[] = (
  [
    [
      'property-tax-levy',
      3,
      'An elected board may levy and assess ad valorem taxes on all taxable property in the district to construct, operate, and maintain district facilities and services, to pay the principal of, and interest on, general obligation bonds of the district, and to provide for any sinking or other funds established in connection with such bonds.',
      STATUTE('191.009'),
    ],
    [
      'public-employee-bargaining',
      3,
      'The compensation and other conditions of employment of the officers and employees of the district shall be provided by the board.',
      STATUTE('191.008'),
    ],
    [
      'public-fund-investment',
      3,
      'To select as a depository for its funds any qualified public depository as defined in s. 280.02 which meets all the requirements of chapter 280 and has been designated by the Chief Financial Officer as a qualified public depository, upon such terms and conditions as to the payment of interest upon the funds deposited as the board deems just and reasonable.',
      STATUTE('191.006'),
    ],
  ] as PowerRow[]
).sort(byPower);

// s. 582.20(2) and (9): the type's default (soil-water-conservation, 3) is carried with its quote,
// and the supervisors' own staff is added.
const SOIL_POWERS: readonly PowerRow[] = (
  [
    [
      'soil-water-conservation',
      3,
      'To conduct agricultural best management practices demonstration projects and projects for the conservation, protection, and restoration of soil and water resources',
      STATUTE('582.20'),
    ],
    [
      'public-employee-bargaining',
      3,
      'The supervisors may also employ additional permanent and temporary staff, as needed, and determine their qualifications, duties, and compensation.',
      STATUTE('582.20'),
    ],
  ] as PowerRow[]
).sort(byPower);

// s. 388.221(1): special-district-other has no national default.
const MOSQUITO_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    3,
    'The board of commissioners of such district may levy upon all of the real and personal taxable property in said district a special tax not exceeding 1 mill on the dollar during each year as maintenance tax to be used solely for the purposes authorized and prescribed by this chapter.',
    STATUTE('388.221'),
  ],
];

describe('Florida statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: flRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function powersOf(jurisdictionKey: string): PowerRow[][] {
    return officesOf(merged, jurisdictionKey).map((office) =>
      merged.expand.officePowers
        .filter((p) => p.office_key === office.slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
        .sort(byPower),
    );
  }

  function entryOf(blockKey: string) {
    const block = merged.template.template.special_districts.find((b) => b.key === blockKey);
    const [entry, ...rest] = block?.offices ?? [];
    expect(rest, blockKey).toEqual([]);
    if (entry === undefined) throw new Error(`no entry in ${blockKey}`);
    return entry;
  }

  it('statute powers carry their quotes', () => {
    expect(powersOf(SANIBEL_FIRE)).toEqual([FIRE_POWERS]);
    expect(powersOf(BROWARD_SOIL)).toEqual([SOIL_POWERS]);
    expect(powersOf(LEE_MOSQUITO)).toEqual([MOSQUITO_POWERS]);
    // s. 418.304: the creating ordinance, not the statute, grants the trustees' powers, so the
    // entry quotes none and its type has no default.
    expect(entryOf('mobile-home-park-recreation-district').powers).toEqual([]);
    expect(powersOf(PORT_MALABAR_RECREATION)).toEqual([[]]);
    // A placeholder of a type with no default gets no power row.
    expect(powersOf(PEMBROKE_HARBOR_CDD)).toEqual([[]]);
    expect(powersOf(NORTH_BROWARD_HOSPITAL)).toEqual([[]]);
  });

  it('terms start as the law says', () => {
    // Soil and water (s. 582.18(1)(c)) and mosquito control (s. 388.101(1)) boards take office on
    // the first Tuesday after the first Monday in January; first Tuesday of January is exact for
    // 2027 and through 2037. Fire districts (10 days after election) and mobile home park
    // recreation districts (no fixed day in statute) stay null.
    const firstTuesdayJan = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' as const },
      year_offset: 1,
    };
    expect(entryOf('soil-and-water-conservation-district').term_start?.value).toEqual(
      firstTuesdayJan,
    );
    expect(entryOf('soil-and-water-conservation-district').term_start?.citation).toBe(
      's. 582.18(1)(c), F.S.',
    );
    expect(entryOf('mosquito-control-district').term_start?.value).toEqual(firstTuesdayJan);
    expect(entryOf('mosquito-control-district').term_start?.citation).toBe('s. 388.101(1), F.S.');
    expect(entryOf('independent-special-fire-control-district').term_start?.value).toEqual({
      kind: 'days_after_election',
      days: 10,
      nth_weekday: null,
    });
    expect(entryOf('independent-special-fire-control-district').term_start?.citation).toBe(
      'Fla. Stat. 191.005(3)',
    );
    expect(entryOf('mobile-home-park-recreation-district').term_start).toBeNull();
  });

  it('school and district pay and ceilings', () => {
    type PayRow = [string | null, number | null, string | null, number | null, number | null];
    function pay(jurisdictionKey: string): PayRow[] {
      return officesOf(merged, jurisdictionKey).map((o): PayRow => [
        o.pay_kind,
        o.pay_amount_cents,
        o.pay_period,
        o.pay_annual_cents,
        o.pay_max_cents,
      ]);
    }
    // s. 191.005(4): a salary the board sets that "may not exceed $500 per month": the entry's pay
    // is the board's, with its range up to $6,000 a year, and the office has no pay column.
    const fire = entryOf('independent-special-fire-control-district');
    expect(fire.pay).toEqual({ local: true });
    expect([
      fire.pay_range?.min_cents,
      fire.pay_range?.max_cents,
      fire.pay_range?.citation,
    ]).toEqual([0, 600_000, 's. 191.005(4), F.S.']);
    expect(pay(SANIBEL_FIRE)).toEqual([[null, null, null, null, null]]);
    // s. 582.19(2) and s. 418.302(4): no compensation.
    expect(pay(BROWARD_SOIL)).toEqual([['none', 0, 'year', 0, null]]);
    expect(pay(PORT_MALABAR_RECREATION)).toEqual([['none', 0, 'year', 0, null]]);
    // s. 388.141(1): a salary by unanimous vote up to $4,800 a year unless a special act allows
    // more, so the board sets it and the fragment writes no range.
    const mosquito = entryOf('mosquito-control-district');
    expect([mosquito.pay, mosquito.pay_range]).toEqual([{ local: true }, null]);
    expect(pay(LEE_MOSQUITO)).toEqual([[null, null, null, null, null]]);
  });
});

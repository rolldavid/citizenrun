// Maine's special-district fragment checked alone and expanded in process over saved special
// districts (each block of the fragment, and the kinds no block classifies: charter districts,
// districts whose board size each district sets, and bodies whose enabling act was not read) with
// the family's own rules part, before the folder is the state (D-950, D-951). Every expected value
// below is worked by hand from the fragment, the saved listing rows and the part; the test asserts
// on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import { meSpecialDistrictsPart } from '@citizenrun/rules/states/me/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'special-districts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'me');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'me',
  'special-districts',
);

// Blocks of the fragment: supervisors elected (12 M.R.S. 101); commissioners and directors appointed
// (30-A M.R.S. 4723, 3504).
const CUMBERLAND_SWCD = 'census:206593';
const WASHINGTON_SWCD = 'census:190425';
const PORTLAND_HOUSING = 'census:149265';
const LEWISTON_HOUSING = 'census:127975';
const GREATER_PORTLAND_TRANSIT = 'census:206594';
// No block: trustees elected or appointed as each charter provides (35-A M.R.S. 6410; 38 M.R.S. 1036).
const YARMOUTH_WATER = 'census:127986';
const PORTLAND_WATER = 'census:149266';
// No block: an elected board whose size each district sets (38 M.R.S. 1104, 2004).
const SCARBOROUGH_SANITARY = 'census:149270';
const LONG_CREEK_WATERSHED = 'census:239967';
// No block: members chosen as the tribe prescribes (30-A M.R.S. 4995), and bodies whose enabling act
// (a joint agreement, a private and special law) was not read.
const INDIAN_TOWNSHIP_HOUSING = 'census:128015';
const LEWISTON_AUBURN_TRANSIT = 'census:149242';
const ECOMAINE = 'census:149268';
const BUSTINS_ISLAND = 'census:149269';

const tmpDirs: string[] = [];
let run: PilotRun;
let named: readonly { schedule: string; track_set: string }[];

/**
 * The family's part with the ids of the stubbed sections (the fixture template's county, township,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; this family's offices name only the part's ids.
 */
function rulesWithStubs(entries: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...meSpecialDistrictsPart.schedules, ...meSpecialDistrictsPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(entries.map((e) => e.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter((id) => !own.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'ME',
    holidays: (year) => ({ state: 'ME', year, holidays: federalHolidays(year) }),
    parts: [meSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'me-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'me.yaml');
  await writeFile(path, text);
  named = [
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

type Row = [string, string, number, boolean, string];

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function placeholder(jurisdictionKey: string, name: string): Row[] {
  return [[name, 'special-district-other', 1, true, `county_approx:${jurisdictionKey}`]];
}

describe('ME special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'ME' })).toEqual({
      ok: true,
    });
  });

  it('the fragment names exactly the part ids', async () => {
    type Fragment = { special_districts: { offices: { schedule: string; track_set: string }[] }[] };
    const fragment = parseYaml(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts.yaml',
    ) as Fragment;
    const entries = fragment.special_districts.flatMap((block) => block.offices);
    expect([...new Set(entries.map((e) => e.schedule))]).toEqual([
      ...meSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((e) => e.track_set))]).toEqual([
      ...meSpecialDistrictsPart.trackSets,
    ]);
    // The stubbed sections name none of the family's ids.
    for (const id of [...meSpecialDistrictsPart.schedules, ...meSpecialDistrictsPart.trackSets]) {
      expect(named.some((e) => e.schedule === id || e.track_set === id)).toBe(false);
    }
  });

  it('each saved unit expands to its offices', () => {
    // Three elected supervisors of a board of five, at large (12 M.R.S. 101(1)).
    expect(offices(CUMBERLAND_SWCD)).toEqual([
      [
        'Cumberland County Soil and Water Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        3,
        false,
        `county_approx:${CUMBERLAND_SWCD}`,
      ],
    ]);
    expect(offices(WASHINGTON_SWCD)).toEqual([
      [
        'Washington County Soil and Water Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        3,
        false,
        `county_approx:${WASHINGTON_SWCD}`,
      ],
    ]);
  });

  it('an appointed board gets no office', () => {
    // Municipal housing authority commissioners (30-A M.R.S. 4723) and transit district directors
    // (30-A M.R.S. 3504) are appointed.
    for (const key of [PORTLAND_HOUSING, LEWISTON_HOUSING, GREATER_PORTLAND_TRANSIT]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('a charter district becomes a placeholder', () => {
    expect(offices(YARMOUTH_WATER)).toEqual(placeholder(YARMOUTH_WATER, 'Yarmouth Water District'));
    expect(offices(PORTLAND_WATER)).toEqual(placeholder(PORTLAND_WATER, 'Portland Water District'));
  });

  it('a sanitary district gets a board, while watershed stays a placeholder', () => {
    expect(offices(SCARBOROUGH_SANITARY)).toEqual([
      [
        'Scarborough Sanitary District Board',
        'water-district-board',
        1,
        false,
        `county_approx:${SCARBOROUGH_SANITARY}`,
      ],
    ]);
    expect(offices(LONG_CREEK_WATERSHED)).toEqual(
      placeholder(LONG_CREEK_WATERSHED, 'Long Creek Watershed Management District'),
    );
  });

  it('a village corporation gets a board and unclassified districts get placeholders', () => {
    expect(offices(BUSTINS_ISLAND)).toEqual([
      [
        'Bustins Island Village Corporation Governing Board',
        'special-district-other',
        1,
        false,
        `county_approx:${BUSTINS_ISLAND}`,
      ],
    ]);
    for (const [key, name] of [
      [INDIAN_TOWNSHIP_HOUSING, 'Indian Township Passamaquoddy Reservation Housing Authority'],
      [LEWISTON_AUBURN_TRANSIT, 'Lewiston-auburn Transit Committee'],
      [ECOMAINE, 'Ecomaine'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('elections follow the schedules', () => {
    // `me_district_swcd` gives no contest: each district conducts its own election at the time it
    // gives notice of (12 M.R.S. 101(1)); a placeholder office has no schedule. So no office of
    // this family has an election.
    const keys = run.expand.offices
      .filter((o) => o.jurisdiction_key.startsWith('census:'))
      .map((o) => o.slug);
    // Two supervisor boards, two boards with unknown seat count and six placeholders.
    expect(keys).toHaveLength(10);
    for (const slug of keys) {
      expect(electionsOf(run, slug), slug).toEqual([]);
    }
  });
});

// The statute pass on the merged template (D-942): the supervisors' powers from 12 M.R.S. 6 and
// their compensation left to each board by 12 M.R.S. 102(1). No section of chapter 1 fixes when a
// supervisor's term begins, so no term-start case is written.
describe('Maine statute pass, special-district', () => {
  const SOIL_WATER_POWER = {
    power: 'soil-water-conservation',
    relevance: 3,
    source_url: 'https://legislature.maine.gov/statutes/12/title12sec6.html',
    quote:
      'To develop comprehensive plans for the conservation of soil resources, for the control and prevention of soil erosion, and for flood prevention or the conservation, development, utilization and disposal of water within the district',
    citation: '12 M.R.S. 6(6)',
  };
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: meRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function supervisorsEntry() {
    const block = merged.template.template.special_districts.find(
      (b) => b.key === 'soil-and-water-conservation-district',
    );
    const entry = block?.offices.find((o) => o.key === 'swcd-supervisors');
    if (entry === undefined) {
      throw new Error('no swcd-supervisors entry in the merged template');
    }
    return entry;
  }

  function supervisors(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey).filter(
      (o) => o.office_type_id === 'soil-water-conservation-board',
    );
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one supervisor board, got ${String(found.length)}`);
    }
    return office;
  }

  it('statute powers carry their quotes', () => {
    expect(supervisorsEntry().powers).toEqual([SOIL_WATER_POWER]);
    for (const key of [CUMBERLAND_SWCD, WASHINGTON_SWCD]) {
      const board = supervisors(key);
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === board.slug)
          .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]),
        key,
      ).toEqual([
        [
          SOIL_WATER_POWER.power,
          SOIL_WATER_POWER.relevance,
          SOIL_WATER_POWER.quote,
          SOIL_WATER_POWER.source_url,
        ],
      ]);
    }
  });

  it('a placeholder district carries no powers', () => {
    // A charter district and a unit no block classifies take the placeholder office: no statute
    // was read for its board, so it has neither a statute's powers nor the national defaults.
    for (const key of [YARMOUTH_WATER, ECOMAINE]) {
      const [office] = officesOf(merged, key);
      expect(office?.placeholder, key).toBe(true);
      expect(
        merged.expand.officePowers.filter((p) => p.office_key === office?.slug),
        key,
      ).toEqual([]);
    }
  });

  it('school and district pay and ceilings', () => {
    // "As determined by the board, and to the extent funds are available for this purpose, a
    // supervisor may receive reasonable compensation" (12 M.R.S. 102(1)): each board sets the pay,
    // with no statutory amount and no maximum, so neither a pay nor a ceiling is stored.
    expect(supervisorsEntry().pay).toEqual({ local: true });
    expect(supervisorsEntry().term_start).toBeNull();
    const board = supervisors(CUMBERLAND_SWCD);
    expect([
      board.pay_kind,
      board.pay_amount_cents,
      board.pay_period,
      board.pay_annual_cents,
      board.pay_max_cents,
      board.pay_max_period,
      board.pay_max_annual_cents,
    ]).toEqual([null, null, null, null, null, null, null]);
  });
});

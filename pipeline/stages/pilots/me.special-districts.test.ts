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

  it('a board whose size each district sets becomes a placeholder', () => {
    expect(offices(SCARBOROUGH_SANITARY)).toEqual(
      placeholder(SCARBOROUGH_SANITARY, 'Scarborough Sanitary District'),
    );
    expect(offices(LONG_CREEK_WATERSHED)).toEqual(
      placeholder(LONG_CREEK_WATERSHED, 'Long Creek Watershed Management District'),
    );
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const [key, name] of [
      [INDIAN_TOWNSHIP_HOUSING, 'Indian Township Passamaquoddy Reservation Housing Authority'],
      [LEWISTON_AUBURN_TRANSIT, 'Lewiston-auburn Transit Committee'],
      [ECOMAINE, 'Ecomaine'],
      [BUSTINS_ISLAND, 'Bustins Island Village Corporation'],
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
    // Two supervisor boards and eight placeholders.
    expect(keys).toHaveLength(10);
    for (const slug of keys) {
      expect(electionsOf(run, slug), slug).toEqual([]);
    }
  });
});

// New Jersey's special-district fragment checked alone, and its classifier run over every New Jersey
// special district of the 2026 Government Units Listing (saved with its sidecar), before the folder
// is the state (D-950). Every expected value below is worked by hand from the fragment and the saved
// listing rows; then the fragment expanded over captured stage 1 units of Monmouth County (34025):
// a district of each block the fragment writes and two no block classifies.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { njSpecialDistrictsPart } from '@citizenrun/rules/states/nj/special-districts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nj', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nj',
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
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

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
      (id) => !njSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !njSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NJ',
    holidays: (year) => ({ state: 'NJ', year, holidays: federalHolidays(year) }),
    parts: [njSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'nj-special-districts-'));
  const templatePath = join(tmp, 'nj.yaml');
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

function officeOf(pid6: string, officeTypeId: string) {
  const office = officesOf(run, `census:${pid6}`).find((o) => o.office_type_id === officeTypeId);
  if (office === undefined) {
    throw new Error(`no ${officeTypeId} office for ${pid6}`);
  }
  return office;
}

describe('New Jersey special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NJ' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...njSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...njSpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321 and the fire board has its statutory size', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.offices.map((o) => [
          o.key,
          o.office_type,
          o.seats.count?.value ?? null,
          o.body_size?.value ?? null,
          o.term_years?.value ?? null,
          o.stagger.length,
          o.elected_in_part?.value ?? null,
          o.schedule,
          o.track_set,
        ]),
      ]),
    ).toEqual([
      [
        'fire-district',
        true,
        [
          [
            'fire-district-commissioners',
            'fire-district-board',
            5,
            5,
            3,
            0,
            true,
            'nj_district_fire',
            'nj_district_fire',
          ],
        ],
      ],
      ['utilities-authority', false, []],
      ['soil-conservation-district', false, []],
      ['sewerage-authority', false, []],
    ]);
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(220);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'fire-district active': 170,
      'none active': 9,
      'sewerage-authority active': 18,
      'soil-conservation-district active': 14,
      'utilities-authority active': 9,
    });
  });

  it('a district of each block falls in its block', async () => {
    const blocks = await blockByPid6();
    expect(blocks.get('152402')).toBe('fire-district'); // Wall Township Fire District 1
    expect(blocks.get('152268')).toBe('fire-district'); // Evesham Township Fire District No 1
    expect(blocks.get('235786')).toBe('fire-district'); // Mantua Twp Fire Dist 1
    expect(blocks.get('130979')).toBe('utilities-authority'); // Western Monmouth (80 - SEWERAGE)
    expect(blocks.get('225402')).toBe('utilities-authority'); // Southeast Monmouth MUA (91)
    expect(blocks.get('109244')).toBe('utilities-authority'); // Union County (81)
    expect(blocks.get('130969')).toBe('soil-conservation-district'); // Freehold
    expect(blocks.get('130978')).toBe('sewerage-authority'); // Bay Shore Regional
    expect(blocks.get('152435')).toBe('sewerage-authority'); // Rockaway Valley Regional Sewage
    expect(blocks.get('152443')).toBe('sewerage-authority'); // Pequannock-Lincoln Park-Fairfield
    expect(blocks.get('152378')).toBe('sewerage-authority'); // Stony Brook Regional Sewer
  });

  it('a district no block classifies gets the placeholder', async () => {
    // No enabling act read for these: each takes PIPE-expand step 3's placeholder office.
    const blocks = await blockByPid6();
    for (const pid6 of [
      '109182', // Northwest Bergen County Utility Authority
      '130972', // Two Rivers Water Reclamation Authority
      '152284', // Delaware River Port Authority
      '152333', // Passaic Valley Sewerage District
      '186575', // Cape May County Bridge Commission
      '192762', // Merchantville Pennsauken Water Commission
      '192769', // Monmouth County Bayshore Outfall Authority
      '202165', // Passaic Valley Water Commission
      '248663', // New Jersey Public Power Authority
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
    expect(meta.transformations?.join(' ')).toContain('220 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a fire district gets its commissioners', () => {
    expect(unitOffices('152402')).toEqual([
      [
        'Wall Township Fire District 1 Board of Fire Commissioners',
        'fire-district-board',
        5,
        false,
        'county_approx:census:152402',
      ],
    ]);
  });

  it('an appointed authority gets no office', () => {
    // Utilities authorities (N.J.S.A. 40:14B-4(a)), a soil conservation district (4:24-18) and a
    // sewerage authority (40:14A-4(b)).
    for (const pid6 of ['130979', '225402', '130969', '130978']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(unitOffices('130972')).toEqual([
      [
        'Two Rivers Water Reclamation Authority',
        'special-district-other',
        1,
        true,
        'county_approx:census:130972',
      ],
    ]);
    expect(unitOffices('192769')).toEqual([
      [
        'Monmouth County Bayshore Outfall Authority',
        'special-district-other',
        1,
        true,
        'county_approx:census:192769',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The commissioners are elected in three classes drawn by lot, so every annual election is
    // theirs with its seats up not known (D-993 item 1): the third Saturday in February, 21 February
    // 2026, 20 February 2027, 19 February 2028, 17 February 2029. A placeholder office has no
    // schedule.
    const wall = officeOf('152402', 'fire-district-board');
    expect(wall.seats_up_next).toBeNull();
    expect(electionsOf(run, wall.slug).map((e) => [e.election_date, e.kind])).toEqual([
      ['2026-02-21', 'general'],
      ['2027-02-20', 'general'],
      ['2028-02-19', 'general'],
      ['2029-02-17', 'general'],
    ]);
    expect(electionsOf(run, officeOf('130972', 'special-district-other').slug)).toEqual([]);
  });
});

// Arizona's special-district fragment checked alone, its classifier run over every Arizona special
// district of the 2026 Government Units Listing (saved with its sidecar), and the fragment expanded
// over captured stage 1 units of Apache (04001), Maricopa (04013), Pima (04019) and Yavapai (04025)
// counties: one district of each block (two special health care districts and two fire districts)
// and one no block classifies, before the folder is the state (D-950, D-951). Every expected value
// below is worked by hand from the fragment, the part and the saved rows.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { azSpecialDistrictsPart } from '@citizenrun/rules/states/az/special-districts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'az', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'az',
  'special-districts',
);
const UNITS = join(FIXTURE, 'units');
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
      (id) => !azSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !azSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'AZ',
    holidays: (year) => ({ state: 'AZ', year, holidays: federalHolidays(year) }),
    parts: [azSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'az-special-districts-'));
  const templatePath = join(tmp, 'az.yaml');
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

function placeholder(pid6: string, title: string) {
  return [[title, 'special-district-other', 1, true, `county_approx:census:${pid6}`]];
}

function electionDates(pid6: string): readonly (readonly [string, string])[] {
  return officesOf(run, `census:${pid6}`).flatMap((o) =>
    electionsOf(run, o.slug).map((e) => [e.election_date, e.kind] as const),
  );
}

describe('Arizona special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'AZ' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...azSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...azSpecialDistrictsPart.trackSets].sort(),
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
          o.elected_in_part?.value ?? false,
        ]),
      ]),
    ).toEqual([
      ['fire-district', true, [['fire-district-board', 5, 4, 'az_district_fire', true]]],
      ['irrigation-water-delivery-district', false, []],
      ['irrigation-district', false, []],
      [
        'hospital-district',
        true,
        [['hospital-district-board', 5, 4, 'az_district_hospital', true]],
      ],
      [
        'special-health-care-district',
        true,
        [
          ['hospital-district-board', 5, 4, 'az_district_general', true],
          ['hospital-district-board', 5, 4, 'az_district_general', false],
        ],
      ],
      ['electrical-district', false, []],
      ['regional-transportation-authority', false, []],
      ['agricultural-improvement-district', false, []],
      ['power-district', false, []],
    ]);
    for (const block of template.special_districts) {
      for (const office of block.offices) {
        expect(office.stagger, office.key).toEqual([]);
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(346);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'agricultural-improvement-district active': 1,
      'electrical-district active': 6,
      'fire-district active': 143,
      'hospital-district active': 10,
      'irrigation-district active': 36,
      'irrigation-district inactive': 1,
      'irrigation-water-delivery-district active': 87,
      'none active': 57,
      'power-district active': 1,
      'regional-transportation-authority active': 1,
      'special-health-care-district active': 3,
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
    expect(meta.transformations?.join(' ')).toContain('346 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a special district of each elected block gets its board', () => {
    expect(unitOffices('224345')).toEqual(
      board(
        '224345',
        'Chandler (maricopa) County Island Fire District Board',
        'fire-district-board',
        5,
      ),
    );
    expect(unitOffices('205803')).toEqual(
      board(
        '205803',
        'Central Yavapai Hospital District Board of Directors',
        'hospital-district-board',
        5,
      ),
    );
    expect(unitOffices('216109')).toEqual(
      board(
        '216109',
        'Maricopa County Special Health Care District Board of Directors',
        'hospital-district-board',
        5,
      ),
    );
    expect(unitOffices('122757')).toEqual(
      board(
        '122757',
        'Northern Apache County Special Health Care District Board of Directors',
        'hospital-district-board',
        5,
      ),
    );
  });

  it('a fire district whose board size no source fixes gets a placeholder', () => {
    // 48-803(A): three or five members by the board of supervisors' population estimate.
    expect(unitOffices('100273')).toEqual(placeholder('100273', 'Daisy Mountain Fire District'));
  });

  it('a district whose board is not elected by its voters gets no office', () => {
    // Irrigation (48-2917: holders of title), irrigation water delivery (48-3444(D): one vote per
    // one-fifth acre), agricultural improvement (48-2309), power (48-1508) and electrical (48-1713)
    // districts: landowners vote; the regional transportation authority (48-5303): the regional
    // council's members govern.
    for (const pid6 of ['122767', '141371', '141360', '192361', '100275', '214891']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(unitOffices('184349')).toEqual(
      placeholder('184349', 'Fountain Hills Sanitary District'),
    );
  });

  it('elections follow the schedules', () => {
    // Today is 9 December 2026; the expansion writes the elections from 400 days before it to
    // 1,095 days after (5 November 2025 to 8 December 2029). The boards elected in part elect at
    // each general election of even years: 3 November 2026 and 7 November 2028. The special health
    // care districts outside the county of two million elect their whole board every fourth year,
    // in years no source read gives, so they have no election (D-923).
    const general: readonly (readonly [string, string])[] = [
      ['2026-11-03', 'general'],
      ['2028-11-07', 'general'],
    ];
    for (const pid6 of ['224345', '205803', '216109']) {
      expect(electionDates(pid6), pid6).toEqual(general);
    }
    expect(electionDates('122757')).toEqual([]);
    expect(electionDates('100273')).toEqual([]);
    expect(electionDates('184349')).toEqual([]);
  });

  it('each board elected in part has its seats up unknown', () => {
    for (const pid6 of ['224345', '205803', '216109']) {
      for (const office of officesOf(run, `census:${pid6}`)) {
        expect(office.seats_up_next, pid6).toBeNull();
      }
    }
  });
});

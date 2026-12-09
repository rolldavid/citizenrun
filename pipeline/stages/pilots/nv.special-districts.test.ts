// Nevada's special-district fragment checked alone, its classifier run over every Nevada special
// district of the 2026 Government Units Listing (saved with its sidecar), and the fragment expanded
// over captured stage 1 units of Churchill (32001), Douglas (32005), Nye (32023) and Washoe (32031)
// counties: one district of each block and one no block classifies, before the folder is the state
// (D-950, D-951). Every expected value below is worked by hand from the fragment, the part and the
// saved rows.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nvSpecialDistrictsPart } from '@citizenrun/rules/states/nv/special-districts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nv',
  'special-districts',
);
const UNITS = join(FIXTURE, 'units');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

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
      (id) => !nvSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !nvSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NV',
    holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
    parts: [nvSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'nv-special-districts-'));
  const templatePath = join(tmp, 'nv.yaml');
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

function electionDates(pid6: string): readonly (readonly [string, string, string | null])[] {
  return officesOf(run, `census:${pid6}`).flatMap((o) =>
    electionsOf(run, o.slug).map((e) => [e.election_date, e.kind, e.party] as const),
  );
}

describe('Nevada special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NV' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...nvSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...nvSpecialDistrictsPart.trackSets].sort(),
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
          o.partisan?.value ?? null,
        ]),
      ]),
    ).toEqual([
      [
        'general-improvement-district-water',
        true,
        [['water-district-board', 5, 4, 'nv_district_biennial', false]],
      ],
      ['irrigation-district', false, []],
      ['water-conservancy-district', false, []],
      [
        'conservation-district',
        true,
        [['soil-water-conservation-board', 5, 4, 'nv_district_conservation', false]],
      ],
      [
        'general-improvement-district',
        true,
        [['special-district-other', 5, 4, 'nv_district_biennial', false]],
      ],
      ['library-district', false, []],
      ['housing-authority', false, []],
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
    expect(rows.length).toBe(134);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'conservation-district active': 28,
      'general-improvement-district active': 24,
      'general-improvement-district-water active': 10,
      'housing-authority active': 2,
      'irrigation-district active': 3,
      'library-district active': 7,
      'none active': 56,
      'none inactive': 1,
      'water-conservancy-district active': 3,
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
    expect(meta.transformations?.join(' ')).toContain('134 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a general improvement district gets its trustees', () => {
    expect(unitOffices('152097')).toEqual(
      board(
        '152097',
        'Kingsbury General Improvement District Board of Trustees',
        'special-district-other',
        5,
      ),
    );
    expect(unitOffices('204915')).toEqual(
      board(
        '204915',
        'Sun Valley General Improvement District Board of Trustees',
        'water-district-board',
        5,
      ),
    );
  });

  it('a conservation district gets its elected supervisors', () => {
    expect(unitOffices('130724')).toEqual(
      board(
        '130724',
        'Washoe-storey Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
      ),
    );
  });

  it('a district whose board is not elected by its voters gets no office', () => {
    // Irrigation (539.123: landowners vote by acreage), water conservancy (541.100: the Governor
    // appoints), library (379.022: the county commissioners appoint) and housing (315.370).
    for (const pid6 of ['195201', '108932', '152144', '152153']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // A fire protection district: NRS 474 elects three or five directors for a district formed by
    // election and makes the county commissioners its board for one formed by ordinance.
    expect(unitOffices('152096')).toEqual([
      [
        'Tahoe Douglas Fire Protection District',
        'special-district-other',
        1,
        true,
        'county_approx:census:152096',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // Today is 8 December 2026; the expansion writes the elections from 400 days before it to 1,095
    // days after (3 November 2025 to 7 December 2029). Trustees stand at the even-year primary
    // (the second Tuesday in June: 9 June 2026, 13 June 2028) and general election (3 November
    // 2026, 7 November 2028), both nonpartisan; conservation supervisors have no computed date.
    const biennial: readonly (readonly [string, string, string | null])[] = [
      ['2026-06-09', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-06-13', 'primary', null],
      ['2028-11-07', 'general', null],
    ];
    for (const pid6 of ['152097', '204915']) {
      expect(electionDates(pid6), pid6).toEqual(biennial);
    }
    expect(electionDates('130724')).toEqual([]);
    expect(electionDates('152096')).toEqual([]);
  });

  it('each elected board has its seats up unknown', () => {
    for (const pid6 of ['152097', '204915', '130724']) {
      for (const office of officesOf(run, `census:${pid6}`)) {
        expect(office.seats_up_next, pid6).toBeNull();
      }
    }
  });
});

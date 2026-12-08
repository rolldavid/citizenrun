// New York's special-district fragment checked alone, and its classifier run over every New York
// special district of the 2026 Government Units Listing (saved with its sidecar), before the folder
// is the state (D-950). Every expected value below is worked by hand from the fragment and the saved
// listing rows; then the fragment expanded over captured stage 1 units of Columbia (36021),
// Jefferson (36045), Nassau (36059) and Suffolk (36103) counties: a district of each kind the
// fragment classifies and one no block classifies.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nySpecialDistrictsPart } from '@citizenrun/rules/states/ny/special-districts';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ny', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ny',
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
      (id) => !nySpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !nySpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NY',
    holidays: (year) => ({ state: 'NY', year, holidays: federalHolidays(year) }),
    parts: [nySpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'ny-special-districts-'));
  const templatePath = join(tmp, 'ny.yaml');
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

describe('New York special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NY' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...nySpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...nySpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321 and each elected board has its statutory size', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const fire = (schedule: string, track: string) => [
      ['fire-district-board', 5, 5, schedule, track],
      ['special-district-other', 1, 3, schedule, track],
    ];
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
        'fire-island-fire-district',
        true,
        fire('ny_district_fire_july', 'ny_district_fire_other_day'),
      ],
      [
        'salisbury-fire-district',
        true,
        fire('ny_district_fire_november', 'ny_district_fire_other_day'),
      ],
      [
        'belfast-fire-district',
        true,
        fire('ny_district_fire_belfast', 'ny_district_fire_other_day'),
      ],
      ['fire-district', true, fire('ny_district_fire', 'ny_district_fire')],
      ['fire-protection-district', false, []],
      ['water-authority-great-neck-north', false, []],
      ['soil-water-conservation-district', false, []],
      ['consolidated-health-district', false, []],
      ['cooperative-library-system', false, []],
      ['library-resources-council', false, []],
      ['county-public-library-system', false, []],
    ]);
  });

  it('the commissioners stand in five one-seat groups, one elected each year', async () => {
    // 174(2): five commissioners, one elected at each annual election for five years. The group
    // letters carry no other meaning: any five consecutive years put exactly one seat up.
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    for (const block of template.special_districts) {
      for (const office of block.offices) {
        if (office.office_type === 'fire-district-board') {
          expect(office.stagger, office.key).toEqual(
            ['A', 'B', 'C', 'D', 'E'].map((group, i) => ({
              group,
              seats: 1,
              every: 5,
              first: 2022 + i,
            })),
          );
          for (let year = 2027; year < 2032; year++) {
            const up = office.stagger.filter((g) => (year - g.first) % g.every === 0);
            expect(
              up.map((g) => g.seats),
              `${office.key} ${String(year)}`,
            ).toEqual([1]);
          }
        } else {
          expect(office.stagger, office.key).toEqual([]);
        }
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(1204);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'belfast-fire-district active': 1,
      'consolidated-health-district active': 37,
      'consolidated-health-district inactive': 1,
      'cooperative-library-system active': 16,
      'county-public-library-system active': 1,
      'fire-district active': 895,
      'fire-island-fire-district active': 5,
      'fire-protection-district active': 3,
      'library-resources-council active': 8,
      'none active': 235,
      'salisbury-fire-district active': 1,
      'water-authority-great-neck-north active': 1,
    });
  });

  it('a district of each block falls in its block', async () => {
    const blocks = await blockByPid6();
    expect(blocks.get('205041')).toBe('fire-island-fire-district'); // Fair Harbor Fire District
    expect(blocks.get('153023')).toBe('salisbury-fire-district'); // Salisbury Fire District 1
    expect(blocks.get('131464')).toBe('belfast-fire-district'); // Belfast Fire District
    expect(blocks.get('206847')).toBe('fire-district'); // Copake Fire District
    expect(blocks.get('153151')).toBe('fire-district'); // Salisbury Mills Fire District (Orange)
    expect(blocks.get('191010')).toBe('fire-district'); // the listing's "Fire Distrit"
    expect(blocks.get('152975')).toBe('fire-district'); // Hyde Park Fire and Water District
    expect(blocks.get('153074')).toBe('fire-district'); // filed under 96 - FIRE PROTECTION AND WATER SUPPLY
    expect(blocks.get('206863')).toBe('fire-protection-district'); // Champion Great Bend
    expect(blocks.get('206873')).toBe('water-authority-great-neck-north');
    expect(blocks.get('109780')).toBe('consolidated-health-district'); // Adams
    expect(blocks.get('153230')).toBe('consolidated-health-district'); // "Conserv Health Dist"
    expect(blocks.get('139430')).toBe('cooperative-library-system'); // Nassau Library System
    expect(blocks.get('221382')).toBe('library-resources-council'); // Long Island
    expect(blocks.get('205039')).toBe('library-resources-council'); // Northern New York Library Network
    expect(blocks.get('139420')).toBe('county-public-library-system'); // Buffalo and Erie County
  });

  it('a district no block classifies gets the placeholder', async () => {
    // Public library trustees are appointed or elected as the library's establishing body or act
    // provides, five to fifteen of them (Education Law 260(1), (2)); fire companies, the
    // public authorities and the lake, utility and water districts below were not read to a
    // statute: no block, so PIPE-expand step 3 gives each the placeholder office.
    const blocks = await blockByPid6();
    for (const pid6 of [
      '153088', // Baldwin Public Library
      '221301', // RCS Community Library District
      '191002', // Voorheesville Central School District Public Library
      '109739', // Fluvanna Fire Association
      '109830', // Valley Cottage District
      '249545', // Manhasset-Lakeville Water District
      '131553', // Sherrill-Kenwood Water District
      '192796', // Western Nassau Water Authority
      '153103', // New York and New Jersey Port Authority
      '152877', // Rushford Lake Recreation District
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
    expect(meta.transformations?.join(' ')).toContain('1204 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a fire district takes five commissioners and its treasurer', () => {
    expect(unitOffices('206847')).toEqual([
      [
        'Copake Fire District Board of Fire Commissioners',
        'fire-district-board',
        5,
        false,
        'county_approx:census:206847',
      ],
      [
        'Copake Fire District Treasurer',
        'special-district-other',
        1,
        false,
        'county_approx:census:206847',
      ],
    ]);
    expect(unitOffices('205041')).toEqual([
      [
        'Fair Harbor Fire District Board of Fire Commissioners',
        'fire-district-board',
        5,
        false,
        'county_approx:census:205041',
      ],
      [
        'Fair Harbor Fire District Treasurer',
        'special-district-other',
        1,
        false,
        'county_approx:census:205041',
      ],
    ]);
  });

  it('a district whose board is not elected by its voters gets no office', () => {
    // Fire protection district (Town Law 184(1)), the water authority of Great Neck north
    // (Public Authorities Law 1197-d(1)), a consolidated health district (Public Health Law
    // 391(1)), a cooperative library system (Education Law 255(2)(f)) and a reference and
    // research library resources system (255(3)(b)).
    for (const pid6 of ['206863', '206873', '109780', '139430', '221378', '221382']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(unitOffices('153088')).toEqual([
      ['Baldwin Public Library', 'special-district-other', 1, true, 'county_approx:census:153088'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The commissioners: one seat up at every annual election of the window, the second Tuesday
    // in December (Copake: 9 December 2025, 8 December 2026, 14 December 2027, 12 December 2028)
    // or, on Fire Island, the second Tuesday in July (Fair Harbor: 14 July 2026, 13 July 2027, 11
    // July 2028, 10 July 2029). The treasurer's three-year term has no cited group, so its years are not known
    // (D-923) and no election is written; a placeholder office has no schedule.
    const copake = officeOf('206847', 'fire-district-board');
    const fairHarbor = officeOf('205041', 'fire-district-board');
    expect(copake.seats_up_next).toBe(1);
    expect(fairHarbor.seats_up_next).toBe(1);
    expect(electionsOf(run, copake.slug).map((e) => [e.election_date, e.kind])).toEqual([
      ['2025-12-09', 'general'],
      ['2026-12-08', 'general'],
      ['2027-12-14', 'general'],
      ['2028-12-12', 'general'],
    ]);
    expect(electionsOf(run, fairHarbor.slug).map((e) => [e.election_date, e.kind])).toEqual([
      ['2026-07-14', 'general'],
      ['2027-07-13', 'general'],
      ['2028-07-11', 'general'],
      ['2029-07-10', 'general'],
    ]);
    expect(electionsOf(run, officeOf('206847', 'special-district-other').slug)).toEqual([]);
    expect(electionsOf(run, officeOf('153088', 'special-district-other').slug)).toEqual([]);
  });
});

// Montana's special-district fragment checked alone, and its classifier run over every Montana
// special district of the 2026 Government Units Listing (saved with its sidecar), before the folder
// is the state (D-950, D-951). Every expected value below is worked by hand from the fragment and
// the saved listing rows. The expansion over saved stage 1 units is not here yet.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mtSpecialDistrictsPart } from '@citizenrun/rules/states/mt/special-districts';
import { describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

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
      'conservation-district active': 57,
      'county-water-sewer-district active': 154,
      'county-water-sewer-district inactive': 3,
      'drainage-district active': 18,
      'irrigation-district active': 50,
      'none active': 269,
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
    // Fire service areas are governed as the county commissioners choose (7-33-2403), hospital
    // district boards have three or five trustees by bylaws (7-34-2115), cemetery and television
    // districts by the governing body's choice (7-11-1021), library district boards have no size
    // in statute (22-1-704, 22-1-706), and regional water authorities and maintenance districts
    // were not read: no block, so PIPE-expand step 3 gives each the placeholder office.
    const blocks = await blockByPid6();
    for (const pid6 of [
      '250281', // Chief Cliff Fire Service Area
      '151191', // Big Sky Fire Department
      '130085', // Ruby Valley Hospital District
      '151244', // Augusta Cemetery District
      '130071', // Basin Television District
      '220169', // Plains Public Library District
      '214132', // Dry Prairie Rural Water Authority
      '151190', // Riverside Sewer and Water Maintenance District
      '108128', // Beaverhead-Jackson Water & Sewer, with no "district" in its name
      '151292', // Mill Creek Water District, filed under 64 - IRRIGATION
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
});

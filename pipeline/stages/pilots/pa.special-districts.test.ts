// Pennsylvania's special-district fragment checked alone, and its classifier run over every
// Pennsylvania special district of the 2026 Government Units Listing (saved with its sidecar), before
// the folder is the state (D-950, D-951). Every expected value below is worked by hand from the
// fragment and the saved listing rows. The expansion over saved stage 1 units is not here yet.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { paSpecialDistrictsPart } from '@citizenrun/rules/states/pa/special-districts';
import { describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'pa',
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

describe('Pennsylvania special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'PA' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...paSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...paSpecialDistrictsPart.trackSets,
    ]);
  });

  it('blocks keep the order of D-321, water and hospital first, then by unit count', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['municipal-authority-water-sewer', false],
      ['municipal-authority-hospital', false],
      ['municipal-authority', false],
      ['industrial-development-authority', false],
      ['housing-authority', false],
      ['parking-authority', false],
      ['redevelopment-authority', false],
      ['philadelphia-parking-authority', false],
      ['metropolitan-transportation-authority', false],
    ]);
  });

  it('appointed authorities get no office', async () => {
    // Every block's board is appointed: 53 Pa.C.S. § 5610(a)(1) (municipal authorities), § 9(a) of
    // the Economic Development Financing Law, § 5(a) of the Housing Authorities Law, 53 Pa.C.S.
    // § 5508(b)(2) and § 5508.1(e)(1) (parking authorities), § 5 of the Urban Redevelopment Law
    // and 74 Pa.C.S. § 1713(a) (the metropolitan transportation authority). So no block has an
    // office entry, and PIPE-expand gives a classified unit neither an office nor a placeholder.
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    for (const block of template.special_districts) {
      expect(block.elected.value, block.key).toBe(false);
      expect(block.offices, block.key).toEqual([]);
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(1697);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'housing-authority active': 82,
      'industrial-development-authority active': 105,
      'industrial-development-authority inactive': 1,
      'metropolitan-transportation-authority active': 1,
      'municipal-authority active': 304,
      'municipal-authority inactive': 5,
      'municipal-authority-hospital active': 41,
      'municipal-authority-hospital inactive': 2,
      'municipal-authority-water-sewer active': 1076,
      'municipal-authority-water-sewer inactive': 5,
      'none active': 47,
      'parking-authority active': 21,
      'philadelphia-parking-authority active': 1,
      'redevelopment-authority active': 6,
    });
  });

  it('a district of each block falls in its block', async () => {
    const blocks = await blockByPid6();
    expect(blocks.get('112322')).toBe('municipal-authority-water-sewer'); // Bonneauville Borough Municipal (Sewer and Water) Authority
    expect(blocks.get('155142')).toBe('municipal-authority-water-sewer'); // Pittsburgh Water and Sewer Authority
    expect(blocks.get('212944')).toBe('municipal-authority-water-sewer'); // Chester Water Authority
    expect(blocks.get('134206')).toBe('municipal-authority-water-sewer'); // Luzerne County Flood Protection Authority
    expect(blocks.get('155376')).toBe('municipal-authority-hospital'); // Doylestown Hospital Authority
    expect(blocks.get('156144')).toBe('municipal-authority-hospital'); // Geisinger Authority
    expect(blocks.get('183664')).toBe('municipal-authority'); // Allegheny County Airport Authority
    expect(blocks.get('155316')).toBe('municipal-authority'); // Berks County Vocational Technical School Authority
    expect(blocks.get('112374')).toBe('municipal-authority'); // Berks County Solid Waste Authority
    expect(blocks.get('112447')).toBe('municipal-authority'); // Southeastern Chester County Refuse Authority
    expect(blocks.get('155680')).toBe('municipal-authority'); // Cumberland-Dauphin-Harrisburg Transit Authority
    expect(blocks.get('155132')).toBe('municipal-authority'); // Quaker Valley Ambulance Authority
    expect(blocks.get('191460')).toBe('municipal-authority'); // Youghiogheny Hydroelectric Authority
    expect(blocks.get('156458')).toBe('municipal-authority'); // York City General Authority, filed under 60
    expect(blocks.get('155206')).toBe('industrial-development-authority'); // Allegheny County Industrial Development Authority
    expect(blocks.get('196218')).toBe('industrial-development-authority'); // the listing's truncated "AUTHORIT"
    expect(blocks.get('156205')).toBe('housing-authority'); // Philadelphia Housing Authority
    expect(blocks.get('133925')).toBe('housing-authority'); // Pittsburgh City Housing Authority
    expect(blocks.get('133935')).toBe('parking-authority'); // Pittsburgh Public Parking Authority
    expect(blocks.get('196319')).toBe('redevelopment-authority'); // Duquesne City Redevelopment Authority, filed under 41
    expect(blocks.get('224480')).toBe('redevelopment-authority'); // West Chester Borough Redevelopment Authority, filed under 89
    expect(blocks.get('187404')).toBe('philadelphia-parking-authority'); // Philadelphia Parking Authority
    expect(blocks.get('156210')).toBe('metropolitan-transportation-authority'); // Southeastern Pennsylvania Transportation Authority
  });

  it('an inactive authority falls in its block', async () => {
    const blocks = await blockByPid6();
    expect(blocks.get('155973')).toBe('municipal-authority-hospital'); // Allentown Area Hospital Authority
    expect(blocks.get('155255')).toBe('municipal-authority'); // Aliquippa School Building Authority of Beaver County
  });

  it('an unclassified special district gets the placeholder', async () => {
    // Bodies created under acts this family did not read (the second class county port authority,
    // the regional and Erie port authorities, the interstate toll bridge commission, convention
    // center, land bank, gaming revenue, business improvement and economic development authorities)
    // and units whose names do not say they are authorities: no block, so PIPE-expand step 3 gives
    // each the placeholder office.
    const blocks = await blockByPid6();
    for (const pid6 of [
      '155195', // Allegheny County Port Authority
      '134279', // Philadelphia Regional Port Authority
      '192884', // Delaware River Joint Toll Bridge Commission of PA and NJ
      '196363', // Lancaster County Convention Center Authority
      '245819', // North East Pennsylvania Land Bank Authority
      '196214', // Letterkenny Industrial Development Authority, filed under 99
      '155653', // Capital Region Water
      '155304', // Wyomissing Valley Joint Municipal (Sewer) Valley
      '196371', // City Avenue Special Services District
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
    expect(meta.transformations?.join(' ')).toContain('1697 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });
});

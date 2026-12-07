// Colorado's special-district fragment checked alone, before the folder is the state (D-950, D-951):
// its keys, its blocks in the order of D-321, the boards it writes, and its classifier on names and
// function values copied from the Census of Governments 2026 listing. The per-unit expansion over
// saved stage outputs is added with its saved units.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { coSpecialDistrictsPart } from '@citizenrun/rules/states/co/special-districts';
import { describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'special-districts.yaml');

/** A special district with only the fields the classifier reads. */
function district(name: string, functionName: string): ExpandUnit {
  return {
    key: 'census:000000',
    kind: 'special_district',
    name,
    population: null,
    censusActive: true,
    timezone: null,
    unitTypeCode: null,
    functionName,
    schoolLevel: null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: 'county_approx:000000',
    exactViaKeys: [],
  };
}

describe('Colorado special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'CO' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...coSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...coSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it('blocks keep the order of D-321', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-protection-district', true],
      ['water-and-sanitation-district', true],
      ['water-district', true],
      ['sanitation-district', true],
      ['water-conservancy-district', false],
      ['health-service-district', true],
      ['conservation-district', false],
      ['metropolitan-district', true],
      ['park-and-recreation-district', true],
      ['cemetery-district', false],
      ['library-district', false],
      ['ambulance-district', true],
      ['regional-transportation-district', true],
    ]);
  });

  it('a special district of each elected block gets a five-member nonpartisan board', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const boards = template.special_districts
      .filter((b) => b.elected.value && b.key !== 'regional-transportation-district')
      .map((b) => {
        const [office] = b.offices;
        return [
          b.key,
          office?.office_type,
          office?.seats.arrangement,
          office?.seats.count?.value,
          office?.term_years?.value,
          office?.partisan?.value,
          office?.schedule,
          office?.track_set,
        ];
      });
    const board = (type: string): unknown[] => [
      type,
      'at_large',
      5,
      4,
      false,
      'co_district_regular',
      'co_district_self_nomination',
    ];
    expect(boards).toEqual([
      ['fire-protection-district', ...board('fire-district-board')],
      ['water-and-sanitation-district', ...board('water-district-board')],
      ['water-district', ...board('water-district-board')],
      ['sanitation-district', ...board('water-district-board')],
      ['health-service-district', ...board('hospital-district-board')],
      ['metropolitan-district', ...board('special-district-other')],
      ['park-and-recreation-district', ...board('special-district-other')],
      ['ambulance-district', ...board('special-district-other')],
    ]);
  });

  it('an appointed, court-appointed or landowner-voter district gets no office', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    for (const block of template.special_districts.filter((b) => !b.elected.value)) {
      expect(block.offices, block.key).toEqual([]);
    }
  });

  it('the transit district directors carry letters', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rtd = template.special_districts.find(
      (b) => b.key === 'regional-transportation-district',
    );
    const [directors] = rtd?.offices ?? [];
    expect(directors?.office_type).toBe('transit-board');
    expect(directors?.seats.arrangement).toBe('by_district');
    expect(directors?.seats.district_count?.value).toBe(15);
    expect(directors?.seats.label_pattern).toBe('District {letter}');
    expect(directors?.schedule).toBe('co_district_rtd');
  });

  it('classifies listing names by function value and name', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const blockOf = (name: string, fn: string): string | null => {
      const match = matchUnit(district(name, fn), template);
      return match.kind === 'special_district'
        ? (template.special_districts[match.index]?.key ?? null)
        : null;
    };
    expect(
      blockOf('SOUTH METRO FIRE RESCUE PROTECTION DISTRICT', '24 - LOCAL FIRE PROTECTION'),
    ).toBe('fire-protection-district');
    expect(blockOf('RED FEATHER LAKES FIRE PROTECT DIST', '24 - LOCAL FIRE PROTECTION')).toBe(
      'fire-protection-district',
    );
    expect(blockOf('POUDRE FIRE AUTHORITY', '24 - LOCAL FIRE PROTECTION')).toBeNull();
    expect(
      blockOf('CLEAR CREEK TRANSIT METRO. DISTRICT #1', '99 - OTHER MULTI-FUNCTION DISTRICTS'),
    ).toBe('metropolitan-district');
    expect(blockOf('LAS ANIMAS COUNTY HEALTH SVC. DISTRICT', '32 - HEALTH')).toBe(
      'health-service-district',
    );
    expect(blockOf('REGIONAL TRANSPORTATION DISTRICT', '94 - PUBLIC MASS TRANSIT UTILITY')).toBe(
      'regional-transportation-district',
    );
    expect(
      blockOf('AURORA REGIONAL TRANSPORTATION AUTHORITY', '94 - PUBLIC MASS TRANSIT UTILITY'),
    ).toBeNull();
    expect(blockOf('ALAMOSA MOSQUITO CONTROL DISTRICT', '32 - HEALTH')).toBeNull();
  });
});

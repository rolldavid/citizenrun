// The District of Columbia's municipal family (D-950, D-671): the fragment
// `data/templates/dc/municipal.yaml` checked alone and read through `fragmentTemplateForTest`. Its
// one government type holds the Advisory Neighborhood Commissioners, one entry per commission and
// one fixed-label entry per single-member district numbered 10 or above, labelled with the official
// ids. Every expected value below is written by hand from the Office of Advisory Neighborhood
// Commissions' published list, never computed by the code under test.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dcMunicipalPart } from '@citizenrun/rules/states/dc/municipal';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'municipal.yaml');

/** Each commission with the number of its single-member districts, from its published list. */
const COMMISSIONS: readonly (readonly [id: string, smds: number])[] = [
  ['1A', 10],
  ['1B', 9],
  ['1C', 9],
  ['1D', 7],
  ['1E', 7],
  ['2A', 9],
  ['2B', 9],
  ['2C', 4],
  ['2D', 2],
  ['2E', 8],
  ['2F', 8],
  ['2G', 6],
  ['3A', 5],
  ['3B', 6],
  ['3C', 8],
  ['3D', 7],
  ['3E', 8],
  ['3F', 6],
  ['3G', 7],
  ['4A', 7],
  ['4B', 10],
  ['4C', 7],
  ['4D', 8],
  ['4E', 6],
  ['5A', 9],
  ['5B', 7],
  ['5C', 7],
  ['5D', 9],
  ['5E', 6],
  ['5F', 7],
  ['6A', 7],
  ['6B', 9],
  ['6C', 7],
  ['6D', 8],
  ['6E', 9],
  ['6/8F', 5],
  ['7B', 9],
  ['7C', 9],
  ['7D', 10],
  ['7E', 7],
  ['7F', 8],
  ['8A', 7],
  ['8B', 7],
  ['8C', 8],
  ['8D', 8],
  ['8E', 9],
];

/** The District's single-member district total, from the published list. */
const SMD_TOTAL = 345;

let fragment: FragmentTemplate;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
}, 60_000);

function municipality() {
  const type = fragment.template.government_types.find((t) => t.key === 'municipality');
  expect(type).toBeDefined();
  return type;
}

/** The labels an entry gives, by PIPE-expand's `{n}` substitution, written out here by hand. */
function labelsOf(pattern: string | null, count: number): string[] {
  if (pattern === null) return [];
  if (!pattern.includes('{n}')) return [pattern];
  return Array.from({ length: count }, (_, i) => pattern.replace('{n}', String(i + 1)));
}

describe('District of Columbia municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'DC' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...dcMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...dcMunicipalPart.trackSets].sort(),
    );
  });

  it('the District is one city type with the commissioners', () => {
    const types = fragment.template.government_types.filter(
      (t) => t.kind === 'city' || t.kind === 'township',
    );
    expect(types.map((t) => [t.key, t.kind, t.elected.value])).toEqual([
      ['municipality', 'city', true],
    ]);
    const offices = municipality()?.offices ?? [];
    // 46 commissions and the three districts numbered 10 (1A10, 4B10, 7D10): 49 of 120 entries.
    expect(offices).toHaveLength(49);
    expect(offices.length).toBeLessThanOrEqual(120);
    for (const o of offices) {
      expect(o.office_type, o.key).toBe('city-council');
      expect(o.title, o.key).toBe(
        'Advisory Neighborhood Commissioner, Single Member District {label}',
      );
      expect([
        o.seats.arrangement,
        o.schedule,
        o.track_set,
        o.partisan?.value,
        o.term_years?.value,
      ]).toEqual(['by_district', 'dc_muni_anc', 'dc_muni_anc_petition', false, 2]);
      expect(o.applies_to, o.key).toBeNull();
      expect(o.placeholder, o.key).toBeUndefined();
    }
  });

  it('ANC offices carry the official ids', () => {
    const offices = municipality()?.offices ?? [];
    const labels = offices.flatMap((o) =>
      labelsOf(o.seats.label_pattern, o.seats.district_count?.value ?? 0),
    );
    const official = COMMISSIONS.flatMap(([id, smds]) =>
      Array.from({ length: smds }, (_, i) => `${id}${String(i + 1).padStart(2, '0')}`),
    );
    expect(official).toHaveLength(SMD_TOTAL);
    expect([...labels].sort()).toEqual([...official].sort());
    expect(new Set(labels).size).toBe(SMD_TOTAL);
    // Entry keys: one per commission, and one per district numbered 10 or above.
    expect(offices.map((o) => o.key).filter((k) => /\d{2}$/.test(k))).toEqual([
      'anc-1a10',
      'anc-4b10',
      'anc-7d10',
    ]);
    expect(offices.find((o) => o.key === 'anc-68f')?.seats.label_pattern).toBe('6/8F0{n}');
    expect(offices.find((o) => o.key === 'anc-34g')?.seats.label_pattern).toBe('3G0{n}');
    expect(offices.find((o) => o.key === 'anc-1a10')?.seats.label_pattern).toBe('1A10');
  });

  it('every count is cited to the published list of its commission', () => {
    for (const o of municipality()?.offices ?? []) {
      const count = o.seats.district_count;
      expect(count?.source_url, o.key).toMatch(
        /^https:\/\/oanc\.dc\.gov\/anc-profile\/anc-[0-9a-g]+$/,
      );
      // The quote is the last id the entry labels, as the list prints it.
      const last = labelsOf(o.seats.label_pattern, count?.value ?? 0).at(-1);
      expect(count?.quote, o.key).toBe(last);
    }
  });
});

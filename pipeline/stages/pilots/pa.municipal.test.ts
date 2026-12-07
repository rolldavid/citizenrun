// Pennsylvania's municipal family (D-950): the fragment `data/templates/pa/municipal.yaml` checked
// alone, its ids against the family's rules part, and which of its entries each kind of unit
// takes by its listing name (PIPE-expand step 2). Every expected value below is written by hand
// from the fragment and its cited sections, never computed by the code under test. Only this
// family's offices are asserted.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { paMunicipalPart } from '@citizenrun/rules/states/pa/municipal';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'municipal.yaml');

let fragment: FragmentTemplate;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
});

function typeOf(key: 'city' | 'township') {
  const found = fragment.template.government_types.find((t) => t.key === key);
  if (found === undefined) {
    throw new Error(`no government type ${key}`);
  }
  return found;
}

function holds(entry: OfficeEntry, name: string): boolean {
  const pattern = entry.applies_to?.name_pattern ?? null;
  return pattern === null || patternMatches(pattern, name);
}

/**
 * The entries a unit of the type takes by its name: every ordinary entry whose `applies_to` holds,
 * and a `placeholder: true` entry only where no other entry of its office type does (PIPE-expand
 * step 2). Population bounds are not used by this fragment.
 */
function entriesFor(key: 'city' | 'township', name: string): string[] {
  const offices = typeOf(key).offices;
  const ordinary = offices.filter((e) => e.placeholder !== true && holds(e, name));
  const types = new Set(ordinary.map((e) => e.office_type));
  const placeholders = offices.filter(
    (e) => e.placeholder === true && holds(e, name) && !types.has(e.office_type),
  );
  return [...ordinary, ...placeholders].map((e) => e.key).sort();
}

describe('Pennsylvania municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'PA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment, and each entry's id is the part's", () => {
    const entries = fragment.template.government_types.flatMap((t) => t.offices);
    const named = new Set(entries.flatMap((o) => [o.schedule, o.track_set]));
    for (const id of [...paMunicipalPart.schedules, ...paMunicipalPart.trackSets]) {
      expect(named.has(id), id).toBe(true);
    }
    const exported = new Set([...paMunicipalPart.schedules, ...paMunicipalPart.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
  });

  it('a borough gets council, mayor, tax collector and auditors', () => {
    // 8 Pa.C.S. § 806(a): a mayor, a tax collector, three auditors and seven members of council.
    // The constable is the counties family's office (county-row-other).
    expect(entriesFor('city', 'Ambler borough')).toEqual([
      'borough-auditors',
      'borough-council',
      'borough-mayor',
      'borough-tax-collector',
    ]);
    const council = typeOf('city').offices.find((e) => e.key === 'borough-council');
    expect([council?.seats.count?.value, council?.term_years?.value]).toEqual([7, 4]);
  });

  it('a city of the third class gets its mayor, council, controller and treasurer', () => {
    // 11 Pa.C.S. § 10701(a)(1).
    expect(entriesFor('city', 'Allentown city')).toEqual([
      'city-controller',
      'city-council',
      'city-mayor',
      'city-treasurer',
    ]);
    const council = typeOf('city').offices.find((e) => e.key === 'city-council');
    expect(council?.stagger.map((g) => [g.seats, g.every])).toEqual([
      [2, 4],
      [2, 4],
    ]);
  });

  it('Philadelphia takes its council by district and at large, and the mayor placeholder', () => {
    expect(entriesFor('city', 'Philadelphia city')).toEqual([
      'municipal-mayor',
      'philadelphia-council-at-large',
      'philadelphia-council-district',
    ]);
    const district = typeOf('city').offices.find((e) => e.key === 'philadelphia-council-district');
    expect([district?.seats.district_count?.value, district?.seats.label_pattern]).toEqual([
      10,
      'District {n}',
    ]);
  });

  it('a city whose class this family does not place gets the placeholder mayor and council', () => {
    for (const name of ['Pittsburgh city', 'Scranton city', 'Bloomsburg town']) {
      expect(entriesFor('city', name), name).toEqual(['municipal-council', 'municipal-mayor']);
    }
  });

  it('a second class township gets three supervisors, a tax collector and three auditors', () => {
    // 53 P.S. § 65402(a); one supervisor and one auditor at each municipal election, six-year
    // terms (§§ 65403, 65404); the tax collector in 1993 and every four years after (§ 65406).
    expect(entriesFor('township', 'Upper Mifflin township')).toEqual([
      'township-auditors',
      'township-supervisors',
      'township-tax-collector',
    ]);
    const offices = typeOf('township').offices;
    const supervisors = offices.find((e) => e.key === 'township-supervisors');
    expect([supervisors?.seats.count?.value, supervisors?.term_years?.value]).toEqual([3, 6]);
    const collector = offices.find((e) => e.key === 'township-tax-collector');
    expect(collector?.stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 1993 }]);
  });

  it('every placeholder entry is shaped as validator rule 3 requires', () => {
    const placeholders = fragment.template.government_types
      .flatMap((t) => t.offices)
      .filter((e) => e.placeholder === true);
    expect(placeholders.map((e) => e.key)).toEqual(['municipal-mayor', 'municipal-council']);
    for (const e of placeholders) {
      expect([
        e.applies_to,
        e.seats.arrangement,
        e.seats.count,
        e.seats.district_count,
        e.seats.label_pattern,
        e.body_size,
        e.stagger,
      ]).toEqual([null, 'at_large', null, null, null, null, []]);
    }
  });
});

// Pennsylvania's school and education boards fragment (D-950, D-951): checked alone and merged into
// the fragment test template with the family's rules part. Every expected value below is written by
// hand from the fragment and the cited sections, never computed by the code under test. Only this
// family's offices are asserted on.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { paSchoolsPart } from '@citizenrun/rules/states/pa/schools';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'schools.yaml');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set(['school-directors']);

let fragment: FragmentTemplate;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
}, 120_000);

function ownEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((entry) => OWN_KEYS.has(entry.key));
}

describe('PA school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'PA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const own = ownEntries();
    expect(own.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(own.map((entry) => entry.schedule))]).toEqual(paSchoolsPart.schedules);
    expect([...new Set(own.map((entry) => entry.track_set))]).toEqual(paSchoolsPart.trackSets);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels, type.offices.length]),
    ).toEqual([
      ['school-district', true, ['03 - ELEMENTARY AND SECONDARY'], 1],
      ['community-college', false, ['04 - POST-SECONDARY'], 0],
      ['career-technical-school', false, ['05 - SPECIAL OR VOCATIONAL EDUCATION'], 0],
    ]);
  });

  it('a school district gets nine directors, four or five elected in each odd year', () => {
    // 24 P.S. § 3-303(a): nine directors elected at large for four years; four at the municipal
    // election of 1985 and every four years after, five at that of 1987 and every four years after.
    const [directors] = ownEntries();
    expect(directors?.office_type).toBe('school-board');
    expect(directors?.seats.arrangement).toBe('at_large');
    expect(directors?.seats.count?.value).toBe(9);
    expect(directors?.body_size?.value).toBe(9);
    expect(directors?.term_years?.value).toBe(4);
    expect(directors?.stagger).toEqual([
      { group: 'A', seats: 4, every: 4, first: 2025 },
      { group: 'B', seats: 5, every: 4, first: 2027 },
    ]);
    expect(directors?.partisan?.value).toBe(true);
    expect(directors?.pay).toMatchObject({ kind: 'none', amount_cents: 0 });
  });

  it('Pittsburgh and Philadelphia are left to the unit placeholder', () => {
    // Pittsburgh's board is elected by districts whose number its apportionment plan sets (24 P.S.
    // § 3-302.1) and Philadelphia's is not elected at large under § 3-303: the default entry does
    // not apply to either, so each gets PIPE-expand step 3's placeholder.
    const pattern = new RegExp(ownEntries()[0]?.applies_to?.name_pattern ?? '');
    expect(pattern.test('Pittsburgh School District')).toBe(false);
    expect(pattern.test('Philadelphia City School District')).toBe(false);
    expect(pattern.test('Abington School District')).toBe(true);
    expect(pattern.test('North Pittsburgh School District')).toBe(true);
  });
});

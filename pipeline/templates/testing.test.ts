import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { ZZ_RULES } from './__fixtures__/zz-rules.ts';
import { copyFragmentFixture, fragmentTemplateForTest } from './testing.ts';
import { validateTemplateText } from './validate.ts';

let root: string;
let ZZ: string;
let EXTENSION: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fragment-test-'));
  ZZ = await copyFragmentFixture('zz', join(root, 'zz'));
  EXTENSION = await copyFragmentFixture('zz-extension', join(root, 'zx'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const STUBBED: Readonly<Record<string, readonly string[]>> = {
  'state.yaml': [
    'county_pay',
    'calendar_pages',
    'parties_with_primaries',
    'government_types',
    'statewide',
    'legislature',
    'federal',
    'county_sets',
    'special_districts',
    'party_committee',
    'eligibility_common',
  ],
  'statewide.yaml': [
    'county_pay',
    'government_types',
    'county_sets',
    'special_districts',
    'party_committee',
  ],
  'counties.yaml': [
    'calendar_pages',
    'parties_with_primaries',
    'statewide',
    'legislature',
    'federal',
    'county_sets',
    'special_districts',
    'party_committee',
    'eligibility_common',
  ],
  'municipal.yaml': [
    'county_pay',
    'calendar_pages',
    'parties_with_primaries',
    'statewide',
    'legislature',
    'federal',
    'county_sets',
    'special_districts',
    'party_committee',
    'eligibility_common',
  ],
  'special-districts.yaml': [
    'county_pay',
    'calendar_pages',
    'parties_with_primaries',
    'government_types',
    'statewide',
    'legislature',
    'federal',
    'county_sets',
    'party_committee',
    'eligibility_common',
  ],
  'courts.yaml': [
    'county_pay',
    'calendar_pages',
    'parties_with_primaries',
    'government_types',
    'legislature',
    'federal',
    'special_districts',
    'party_committee',
    'eligibility_common',
  ],
  'party.yaml': [
    'county_pay',
    'calendar_pages',
    'parties_with_primaries',
    'government_types',
    'statewide',
    'legislature',
    'federal',
    'county_sets',
    'special_districts',
    'eligibility_common',
  ],
};

async function validates(text: string): Promise<boolean> {
  const reference = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(text, {
    state: 'ZZ',
    ...reference,
    rules: ZZ_RULES,
    isFixture: true,
  });
  return result.ok;
}

describe('fragmentTemplateForTest', () => {
  it.each(Object.entries(STUBBED))(
    'a lone fragment becomes a valid template: %s',
    async (file, stubbed) => {
      const result = await fragmentTemplateForTest(join(ZZ, file));
      expect(await validates(result.text)).toBe(true);
      expect(result.stubbed).toEqual(stubbed);
    },
  );

  it('keeps the fragment own entries and only those', async () => {
    const { template } = await fragmentTemplateForTest(join(ZZ, 'courts.yaml'));
    expect(template.statewide.map((entry) => entry.key)).toEqual([
      'trial-judge-east',
      'associate-judge-east',
    ]);
    expect(template.county_sets.map((set) => set.id)).toEqual(['east']);
    expect(template.government_types.map((type) => [type.key, type.offices.length])).toEqual([
      ['township', 0],
    ]);
    expect(template.special_districts).toEqual([]);
  });

  it('stubs the full government type an extension entry needs', async () => {
    const path = join(EXTENSION, 'courts.yaml');
    const result = await fragmentTemplateForTest(path);
    expect(result.stubbed[0]).toBe('government_types:county');
    expect(result.stubbed).not.toContain('government_types');
    expect(result.template.government_types).toHaveLength(1);
    expect(result.template.government_types[0]?.kind).toBe('county');
    expect(result.template.government_types[0]?.unit_type_codes).toBeNull();
    expect(result.template.government_types[0]?.offices.map((o) => o.key)).toEqual([
      'county-trial-judge',
    ]);
    expect(await validates(result.text)).toBe(true);
  });

  it('stubs a government type whose key is not a kind, with the kind given', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fragment-test-'));
    try {
      const text = await readFile(join(EXTENSION, 'courts.yaml'), 'utf8');
      expect(text).toContain('  - key: county\n');
      const path = join(dir, 'courts.yaml');
      await writeFile(path, text.replace('  - key: county\n', '  - key: municipality\n'));
      await expect(fragmentTemplateForTest(path)).rejects.toThrow(
        'fragmentTemplateForTest cannot stub the government type municipality',
      );
      await expect(
        fragmentTemplateForTest(path, { stubKinds: { municipality: 'no-such-kind' as 'city' } }),
      ).rejects.toThrow('fragmentTemplateForTest cannot stub the government type municipality');
      const result = await fragmentTemplateForTest(path, { stubKinds: { municipality: 'city' } });
      expect(result.stubbed[0]).toBe('government_types:municipality');
      expect(
        result.template.government_types.map((t) => [
          t.key,
          t.kind,
          t.unit_type_codes,
          t.offices.map((o) => o.key),
        ]),
      ).toEqual([['municipality', 'city', null, ['county-trial-judge']]]);
      expect(await validates(result.text)).toBe(true);
      // A key that names a kind needs no entry in stubKinds, and one there is not read for it.
      const county = await fragmentTemplateForTest(join(EXTENSION, 'courts.yaml'), {
        stubKinds: { municipality: 'city' },
      });
      expect(county.template.government_types.map((t) => [t.key, t.kind])).toEqual([
        ['county', 'county'],
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("replaces the fixture's state code in the stubbed sections", async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fragment-test-'));
    try {
      const text = await readFile(join(ZZ, 'municipal.yaml'), 'utf8');
      await writeFile(join(dir, 'municipal.yaml'), text.replace('state: ZZ', 'state: YY'));
      const { template } = await fragmentTemplateForTest(join(dir, 'municipal.yaml'));
      expect(template.state).toBe('YY');
      expect(template.rules_module).toBe('yy');
      expect(template.legislature.map((chamber) => chamber.schedule)).toEqual([
        'yy_state_general',
        'yy_state_general',
      ]);
      expect(template.party_committee.offices[0]?.track_set).toBe('yy_party');
      // The fragment's own entries are as written.
      expect(template.government_types[0]?.offices[0]?.schedule).toBe('zz_local_odd');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

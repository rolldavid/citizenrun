import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseYaml } from '../lib/yaml.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { checkFragment, fragmentPath, mergeFragments, serializeTemplate } from './fragments.ts';
import type { FragmentFile, MergeResult } from './fragments.ts';
import { fragmentFixtureFiles } from './testing.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');

async function zzTemplate(): Promise<unknown> {
  return parseYaml(await readFile(join(FIXTURES, 'zz-template.yaml'), 'utf8'), 'zz-template.yaml');
}

async function zzFragment(file: string): Promise<string> {
  const found = (await fragmentFixtureFiles('zz')).find((f) => f.file === file);
  if (found === undefined) throw new Error(`no fixture ${file}`);
  return found.text;
}

async function mergeFolder(name: string): Promise<MergeResult> {
  return mergeFragments(await fragmentFixtureFiles(name));
}

function merged(result: MergeResult): Readonly<Record<string, unknown>> {
  if (!result.ok) {
    throw new Error(`expected a merge, got ${JSON.stringify(result.errors)}`);
  }
  return result.template;
}

const Keyed = z.array(z.looseObject({ key: z.string() }));
const Types = z.array(z.looseObject({ key: z.string(), offices: Keyed }));
const Pages = z.array(z.looseObject({ url: z.string() }));

function header(state = 'ZZ'): string {
  return `schema_version: 1\nstate: ${state}\n`;
}

const STATE_YAML: FragmentFile = {
  file: 'state.yaml',
  text: `${header()}name: Fixture State\nrules_module: zz\nnotes: null\n`,
};

function page(url: string): string {
  return `  - url: ${url}\n    scope: state\n    notes: null\n`;
}

describe('mergeFragments', () => {
  it('the fragments of zz merge into zz-template', async () => {
    const template = merged(await mergeFolder('zz'));
    expect(template).toEqual(await zzTemplate());
    expect(Object.keys(template)).toEqual(
      Object.keys(z.record(z.string(), z.unknown()).parse(await zzTemplate())),
    );
  });

  it('fragments merge in the fixed order', () => {
    // Given out of order: party before statewide; the merge follows FRAGMENT_ORDER.
    const result = mergeFragments([
      {
        file: 'party.yaml',
        text: `${header()}calendar_pages:\n${page('https://example.test/zz/party')}`,
      },
      {
        file: 'courts.yaml',
        text: `${header()}calendar_pages:\n${page('https://example.test/zz/courts')}statewide: []\n`,
      },
      STATE_YAML,
      {
        file: 'statewide.yaml',
        text: `${header()}calendar_pages:\n${page('https://example.test/zz/a')}${page('https://example.test/zz/b')}eligibility_common: []\n`,
      },
    ]);
    const template = merged(result);
    expect(Pages.parse(template['calendar_pages']).map((p) => p.url)).toEqual([
      'https://example.test/zz/a',
      'https://example.test/zz/b',
      'https://example.test/zz/courts',
      'https://example.test/zz/party',
    ]);
    expect(template['statewide']).toEqual([]);
    expect(template['special_districts']).toEqual([]);
    if (result.ok) {
      expect(fragmentPath('calendar_pages.2.url', result.provenance)).toBe(
        'courts.yaml: calendar_pages.0.url',
      );
      expect(fragmentPath('calendar_pages.1', result.provenance)).toBe(
        'statewide.yaml: calendar_pages.1',
      );
      expect(fragmentPath('calendar_pages', result.provenance)).toBe('calendar_pages');
      expect(fragmentPath('name', result.provenance)).toBe('state.yaml: name');
    }
  });

  it('statewide entries concatenate in the fixed order with their provenance', async () => {
    const result = await mergeFolder('zz');
    const template = merged(result);
    expect(Keyed.parse(template['statewide']).map((e) => e.key)).toEqual([
      'governor',
      'treasurer',
      'trial-judge-east',
      'associate-judge-east',
    ]);
    if (result.ok) {
      expect(fragmentPath('statewide.2.term_years.value', result.provenance)).toBe(
        'courts.yaml: statewide.0.term_years.value',
      );
      expect(fragmentPath('government_types.1.offices.0.key', result.provenance)).toBe(
        'municipal.yaml: government_types.0.offices.0.key',
      );
      expect(fragmentPath('party_committee.offices.0', result.provenance)).toBe(
        'party.yaml: party_committee.offices.0',
      );
    }
  });

  it("a special-district block's statewide seats name statewide entries of the folder", async () => {
    const files = await fragmentFixtureFiles('zz');
    // The fire district block's body with no offices, under another key and function.
    function blockBody(text: string): string {
      const start = text.indexOf('    enabling_statute:');
      const end = text.indexOf('    offices:');
      return `${text
        .slice(start, end)
        .replace("'24 - Fire protection'", "'99 - Other'")}    offices: []\n`;
    }
    const withSeats = (keys: string) =>
      files.map((f) =>
        f.file === 'special-districts.yaml'
          ? {
              ...f,
              text: f.text.replace(
                / {2}- key: water-district\n/,
                `  - key: statewide-board\n${blockBody(f.text)}    statewide_seats: [${keys}]\n  - key: water-district\n`,
              ),
            }
          : f,
      );
    expect(merged(mergeFragments(withSeats('governor, treasurer')))).toBeDefined();
    expect(mergeFragments(withSeats('governor, lieutenant-governor'))).toEqual({
      ok: false,
      errors: [
        {
          path: 'special-districts.yaml: special_districts.1.statewide_seats.1',
          message: 'no statewide entry has this key',
        },
      ],
    });
  });

  it('an extension entry adds offices to its government type', async () => {
    const result = await mergeFolder('zz-extension');
    const template = merged(result);
    const types = Types.parse(template['government_types']);
    expect(types).toHaveLength(1);
    expect(types[0]?.key).toBe('county');
    expect(types[0]?.offices.map((office) => office.key)).toEqual([
      'county-commissioner',
      'sheriff',
      'county-trial-judge',
    ]);
    if (result.ok) {
      expect(fragmentPath('government_types.0.offices.2.term_years', result.provenance)).toBe(
        'courts.yaml: government_types.0.offices.0.term_years',
      );
      expect(fragmentPath('government_types.0.offices.1.pay', result.provenance)).toBe(
        'counties.yaml: government_types.0.offices.1.pay',
      );
    }
  });

  it.each([
    [
      'bad-extension-no-full',
      'courts.yaml: government_types.0.key',
      'no full government type has this key',
    ],
    [
      'bad-two-full-entries',
      'municipal.yaml: government_types.0.key',
      'duplicate government type key',
    ],
    ['bad-duplicate-statewide', 'courts.yaml: statewide.0.key', 'duplicate office key'],
    [
      'bad-duplicate-office',
      'courts.yaml: government_types.0.offices.0.key',
      'duplicate office key',
    ],
    ['bad-duplicate-county-set', 'courts.yaml: county_sets.0.id', 'duplicate county set id'],
    [
      'bad-duplicate-special-district',
      'special-districts.yaml: special_districts.2.key',
      'duplicate special district key',
    ],
    [
      'bad-key-not-allowed',
      'party.yaml: eligibility_common',
      'the party fragment may not carry this key',
    ],
    ['bad-state-differs', 'party.yaml: state', "the state differs from state.yaml's"],
    [
      'bad-unknown-file',
      'notes.yaml: file',
      'a template folder holds only state.yaml and the family fragments',
    ],
  ])('the merge error of %s names the fragment file and path', async (folder, path, message) => {
    const result = await mergeFolder(folder);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([{ path, message }]);
    }
  });

  it('an office type outside the family fails', async () => {
    const result = await mergeFolder('bad-office-type-family');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        {
          path: 'counties.yaml: government_types.0.offices.0.office_type',
          message:
            'office type school-board belongs to the schools family, not the counties family',
        },
      ]);
    }
  });

  it('a full entry of a kind another family owns fails', () => {
    const result = mergeFragments([
      STATE_YAML,
      {
        file: 'courts.yaml',
        text: `${header()}government_types:\n  - key: county\n    kind: county\n    unit_type_codes: null\n    school_levels: null\n    elected:\n      value: false\n      source_url: https://example.test/zz/code\n      quote: 'Fixture text: no county government.'\n      citation: ZZ Fixture Code 1\n    offices: []\n`,
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        {
          path: 'courts.yaml: government_types.0.kind',
          message: 'a full county entry belongs to the counties fragment',
        },
      ]);
    }
  });

  it('a folder without state.yaml does not merge', () => {
    expect(mergeFragments([{ file: 'party.yaml', text: header() }])).toEqual({
      ok: false,
      errors: [{ path: 'state.yaml: file', message: 'the folder has no state.yaml' }],
    });
  });

  it('a fragment that does not parse is named with its line', () => {
    const result = mergeFragments([STATE_YAML, { file: 'party.yaml', text: `${header()}a: [\n` }]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.every((error) => error.path.startsWith('party.yaml: line '))).toBe(true);
    }
  });

  it('a shape error inside a government type is named in its fragment', async () => {
    const files = await fragmentFixtureFiles('zz');
    const broken = files.map((f) =>
      f.file === 'municipal.yaml'
        ? { ...f, text: f.text.replace("label_pattern: 'District {n}'", 'label_pattern: 7') }
        : f,
    );
    const result = mergeFragments(broken);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((error) => error.path)).toEqual([
        'municipal.yaml: government_types.0.offices.0.seats.label_pattern',
      ]);
    }
  });

  it('serializes the merged template with the keys in schema order', async () => {
    const template = merged(await mergeFolder('zz'));
    const text = serializeTemplate({ notes: template['notes'], ...template });
    expect(parseYaml(text, 'merged')).toEqual(await zzTemplate());
    expect(text.split('\n')[0]).toBe('schema_version: 1');
  });
});

describe('checkFragment', () => {
  it('passes each family fragment of zz', async () => {
    const reference = await loadReferenceIds(repoRoot());
    for (const family of [
      'statewide',
      'counties',
      'municipal',
      'special-districts',
      'courts',
      'party',
    ] as const) {
      const text = await zzFragment(`${family}.yaml`);
      expect(checkFragment(text, family, reference, { state: 'ZZ' }), family).toEqual({ ok: true });
    }
  });

  it('fails an office type data/office-types.yaml lacks, and one outside the family', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const text = await zzFragment('counties.yaml');
    expect(
      checkFragment(
        text.replace('office_type: sheriff', 'office_type: no-such-type'),
        'counties',
        reference,
      ),
    ).toEqual({
      ok: false,
      errors: [
        {
          path: 'counties.yaml: government_types.0.offices.1.office_type',
          message: 'unknown office type',
        },
      ],
    });
    expect(
      checkFragment(
        text.replace('office_type: sheriff', 'office_type: mayor'),
        'counties',
        reference,
      ),
    ).toEqual({
      ok: false,
      errors: [
        {
          path: 'counties.yaml: government_types.0.offices.1.office_type',
          message: 'office type mayor belongs to the municipal family, not the counties family',
        },
      ],
    });
  });

  it('fails a duplicate key inside the fragment, a foreign key, a placeholder and another state', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const text = await zzFragment('counties.yaml');
    expect(
      checkFragment(
        text.replace('- key: sheriff', '- key: county-commissioner'),
        'counties',
        reference,
      ),
    ).toEqual({
      ok: false,
      errors: [
        {
          path: 'counties.yaml: government_types.0.offices.1.key',
          message: 'duplicate office key',
        },
      ],
    });
    expect(checkFragment(`${text}notes: null\n`, 'counties', reference)).toEqual({
      ok: false,
      errors: [
        { path: 'counties.yaml: notes', message: 'the counties fragment may not carry this key' },
      ],
    });
    const placeholder = text.replace("'{jurisdiction} Sheriff'", "'<<placeholder: title>>'");
    const line = text.split('\n').findIndex((l) => l.includes("'{jurisdiction} Sheriff'")) + 1;
    expect(checkFragment(placeholder, 'counties', reference)).toEqual({
      ok: false,
      errors: [{ path: `counties.yaml: line ${String(line)}`, message: 'placeholder' }],
    });
    expect(checkFragment(placeholder, 'counties', reference, { isFixture: true })).toEqual({
      ok: true,
    });
    expect(checkFragment(text, 'counties', reference, { state: 'YY' })).toEqual({
      ok: false,
      errors: [{ path: 'counties.yaml: state', message: 'the state differs from the folder name' }],
    });
  });

  it("allows the District of Columbia's Mayor as a statewide entry of its statewide fragment only", async () => {
    const reference = await loadReferenceIds(repoRoot());
    const text = await zzFragment('statewide.yaml');
    expect(text).toContain('state: ZZ\n');
    expect(text).toContain('office_type: governor\n');
    const mayor = text.replace('office_type: governor\n', 'office_type: mayor\n');
    const refused = {
      ok: false,
      errors: [
        {
          path: 'statewide.yaml: statewide.0.office_type',
          message: 'office type mayor belongs to the municipal family, not the statewide family',
        },
      ],
    };
    // Another state's statewide fragment may not carry a mayor.
    expect(checkFragment(mayor, 'statewide', reference)).toEqual(refused);
    // The District's may, as a `statewide` entry (08 section 5.6 rule 11).
    const district = mayor.replace('state: ZZ\n', 'state: DC\n');
    expect(checkFragment(district, 'statewide', reference)).toEqual({ ok: true });
    // Not on a county union.
    const onUnion = district.replace(
      /office_type: mayor\n([\s\S]*?)district: null/,
      'office_type: mayor\n$1district: { county_union: east }',
    );
    expect(onUnion).not.toBe(district);
    expect(checkFragment(onUnion, 'statewide', reference)).toEqual(refused);
  });

  it('allows district attorneys and public defenders in the courts fragment only on a county union', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const text = await zzFragment('courts.yaml');
    const first = 'office_type: trial-judge\n    applies_to: null\n    title: Trial Judge,';
    expect(text).toContain(first);
    // On the east judicial district, the union the fragment defines: allowed.
    for (const type of ['district-attorney', 'county-row-other']) {
      const onUnion = text.replace(first, first.replace('trial-judge', type));
      expect(checkFragment(onUnion, 'courts', reference), type).toEqual({ ok: true });
    }
    // The same entry with no county union: refused.
    const district = 'district: { county_union: east }\n    wikidata_position: Q4115189';
    expect(text).toContain(district);
    const statewide = text
      .replace(first, first.replace('trial-judge', 'district-attorney'))
      .replace(district, district.replace('{ county_union: east }', 'null'));
    expect(checkFragment(statewide, 'courts', reference)).toEqual({
      ok: false,
      errors: [
        {
          path: 'courts.yaml: statewide.0.office_type',
          message:
            'office type district-attorney belongs to the counties family, not the courts family',
        },
      ],
    });
    // Another county office on a union: refused.
    const sheriff = text.replace(first, first.replace('trial-judge', 'sheriff'));
    expect(checkFragment(sheriff, 'courts', reference)).toEqual({
      ok: false,
      errors: [
        {
          path: 'courts.yaml: statewide.0.office_type',
          message: 'office type sheriff belongs to the counties family, not the courts family',
        },
      ],
    });
    // In an extension entry of the county type: refused, the county unit is not a district.
    const county = await zzFragment('counties.yaml');
    const start = county.indexOf('    offices:\n');
    const end = county.indexOf('      - key: sheriff');
    expect([start > 0, end > start]).toEqual([true, true]);
    const office = county
      .slice(start, end)
      .replace('office_type: county-commission', 'office_type: district-attorney');
    const extension = `${header()}government_types:\n  - key: county\n${office}`;
    expect(checkFragment(extension, 'courts', reference)).toEqual({
      ok: false,
      errors: [
        {
          path: 'courts.yaml: government_types.0.offices.0.office_type',
          message:
            'office type district-attorney belongs to the counties family, not the courts family',
        },
      ],
    });
    // The counties fragment keeps its own district attorneys in its government type.
    expect(
      checkFragment(
        county.replace('office_type: sheriff', 'office_type: district-attorney'),
        'counties',
        reference,
      ),
    ).toEqual({ ok: true });
  });

  it('allows the counties fragment statewide county offices only on its own county sets', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const county = await zzFragment('counties.yaml');
    const courts = await zzFragment('courts.yaml');
    const start = courts.indexOf('statewide:\n');
    const second = courts.indexOf('  - key: associate-judge-east');
    const sets = courts.indexOf('county_sets:\n');
    expect([start > 0, second > start, sets > second]).toEqual([true, true, true]);
    const first = 'office_type: trial-judge\n    applies_to: null\n    title: Trial Judge,';
    const entry = courts.slice(start, second).replace('key: trial-judge-east', 'key: sheriff-east');
    const withEntry = (type: string, rest: string): string =>
      `${county}${entry.replace(first, first.replace('trial-judge', type))}${rest}`;
    const ownSets = courts.slice(sets);
    // A sheriff, a register and a district attorney on the fragment's own county set: allowed.
    for (const type of ['sheriff', 'county-row-other', 'district-attorney']) {
      expect(checkFragment(withEntry(type, ownSets), 'counties', reference), type).toEqual({
        ok: true,
      });
    }
    // Another county type as a statewide entry: refused.
    expect(checkFragment(withEntry('county-commission', ownSets), 'counties', reference)).toEqual({
      ok: false,
      errors: [
        {
          path: 'counties.yaml: statewide.0.office_type',
          message:
            'a statewide entry of the counties fragment has one of the types sheriff, district-attorney, county-row-other',
        },
      ],
    });
    // Another family's type: refused as before.
    expect(checkFragment(withEntry('trial-judge', ownSets), 'counties', reference)).toEqual({
      ok: false,
      errors: [
        {
          path: 'counties.yaml: statewide.0.office_type',
          message: 'office type trial-judge belongs to the courts family, not the counties family',
        },
      ],
    });
    // No county union: refused.
    const district = 'district: { county_union: east }';
    expect(entry).toContain(district);
    const stateWide = withEntry('sheriff', ownSets).replace(district, 'district: null');
    expect(checkFragment(stateWide, 'counties', reference)).toEqual({
      ok: false,
      errors: [
        {
          path: 'counties.yaml: statewide.0.district',
          message: 'a statewide entry of the counties fragment stands on a county union',
        },
      ],
    });
    // A county set the fragment does not write: refused.
    expect(checkFragment(withEntry('sheriff', ''), 'counties', reference)).toEqual({
      ok: false,
      errors: [
        {
          path: 'counties.yaml: statewide.0.district.county_union',
          message: 'a statewide entry of the counties fragment stands on a county set it writes',
        },
      ],
    });
  });

  it('allows a local pension board in a government type of any family', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const text = await zzFragment('counties.yaml');
    const pension = text.replace('office_type: sheriff', 'office_type: pension-board');
    expect(checkFragment(pension, 'counties', reference)).toEqual({ ok: true });
  });
});

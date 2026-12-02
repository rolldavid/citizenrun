import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StateRules } from '@citizenrun/rules';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZZ_RULES } from '../templates/__fixtures__/zz-rules.ts';
import { citedNodes } from '../templates/cited.ts';
import { readTemplateFile } from '../templates/load.ts';
import { validateTemplateText } from '../templates/validate.ts';
import { checkTemplates } from './s03-templates.ts';
import type { S03Deps } from './s03-templates.ts';
import { loadReferenceIds } from './shared/reference.ts';
import { repoRoot } from './shared/repo.ts';

const FIXTURES = join(import.meta.dirname, '..', 'templates', '__fixtures__');
const FRAGMENTS = join(FIXTURES, 'fragments');

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 's03-check-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function deps(
  rulesFor: (state: string) => StateRules | null = (st) => (st === 'ZZ' ? ZZ_RULES : null),
): S03Deps {
  return { templatesDir: dir, rulesFor, loadReference: () => loadReferenceIds(repoRoot()) };
}

async function edit(path: string, from: string, to: string): Promise<void> {
  const text = await readFile(path, 'utf8');
  expect(text).toContain(from);
  await writeFile(path, text.replace(from, to));
}

describe('checkTemplates with template folders', () => {
  it('checkTemplates checks an unfinished folder by fragment', async () => {
    await cp(join(FRAGMENTS, 'zz-unfinished'), join(dir, 'zz'), { recursive: true });
    await edit(
      join(dir, 'zz', 'party.yaml'),
      'office_type: party-precinct-committee',
      'office_type: sheriff',
    );
    expect(await checkTemplates(deps())).toEqual([
      { state: 'ZZ/counties', ok: true, errors: [] },
      {
        state: 'ZZ/party',
        ok: false,
        errors: [
          {
            path: 'party.yaml: party_committee.offices.0.office_type',
            message: 'office type sheriff belongs to the counties family, not the party family',
          },
        ],
      },
    ]);
  });

  it('an unknown file in an unfinished folder is a failing line', async () => {
    await cp(join(FRAGMENTS, 'zz-unfinished'), join(dir, 'zz'), { recursive: true });
    await writeFile(join(dir, 'zz', 'notes.txt'), 'fixture\n');
    const lines = await checkTemplates(deps());
    expect(lines.map((line) => [line.state, line.ok])).toEqual([
      ['ZZ/counties', true],
      ['ZZ/party', true],
      ['ZZ/notes.txt', false],
    ]);
    expect(lines[2]?.errors).toEqual([
      { path: 'file', message: 'a template folder holds only state.yaml and the family fragments' },
    ]);
  });

  it('a single file beside an unfinished folder is checked with the folder by fragment', async () => {
    await copyFile(join(FIXTURES, 'zz-template.yaml'), join(dir, 'zz.yaml'));
    await cp(join(FRAGMENTS, 'zz-unfinished'), join(dir, 'zz'), { recursive: true });
    expect((await checkTemplates(deps())).map((line) => [line.state, line.ok])).toEqual([
      ['ZZ', true],
      ['ZZ/counties', true],
      ['ZZ/party', true],
    ]);
  });

  it('a folder state validates like its single file', async () => {
    await cp(join(FRAGMENTS, 'zz'), join(dir, 'zz'), { recursive: true });
    expect(await checkTemplates(deps())).toEqual([{ state: 'ZZ', ok: true, errors: [] }]);

    // The same template, the same cited paths, so grounding marks carry over unchanged.
    const reference = await loadReferenceIds(repoRoot());
    const ctx = { state: 'ZZ', ...reference, rules: ZZ_RULES, isFixture: false };
    const folder = validateTemplateText(await readTemplateFile(join(dir, 'zz')), ctx);
    const single = validateTemplateText(
      await readFile(join(FIXTURES, 'zz-template.yaml'), 'utf8'),
      ctx,
    );
    expect(folder.ok && single.ok).toBe(true);
    if (folder.ok && single.ok) {
      expect(folder.template).toEqual(single.template);
      expect(citedNodes(folder.template)).toEqual(citedNodes(single.template));
    }

    await edit(
      join(dir, 'zz', 'municipal.yaml'),
      'track_set: zz_nonpartisan',
      'track_set: zz_none',
    );
    expect(await checkTemplates(deps())).toEqual([
      {
        state: 'ZZ',
        ok: false,
        errors: [
          {
            path: 'municipal.yaml: government_types.0.offices.0.track_set',
            message: 'the rules module exports no such track set',
          },
        ],
      },
    ]);
  });

  it('a shape error of a folder state names the fragment', async () => {
    await cp(join(FRAGMENTS, 'zz'), join(dir, 'zz'), { recursive: true });
    await edit(join(dir, 'zz', 'courts.yaml'), 'value: 6', 'value: 99');
    const [line] = await checkTemplates(deps());
    expect(line?.ok).toBe(false);
    expect(line?.errors.map((error) => error.path)).toEqual([
      'courts.yaml: statewide.0.term_years.value',
    ]);
  });

  it('a merge error fails the state line with its fragment path', async () => {
    await cp(join(FRAGMENTS, 'bad-duplicate-county-set'), join(dir, 'zz'), { recursive: true });
    expect(await checkTemplates(deps())).toEqual([
      {
        state: 'ZZ',
        ok: false,
        errors: [{ path: 'courts.yaml: county_sets.0.id', message: 'duplicate county set id' }],
      },
    ]);
  });

  it('a placeholder in a fragment is named by its file and line', async () => {
    await cp(join(FRAGMENTS, 'zz'), join(dir, 'zz'), { recursive: true });
    await edit(
      join(dir, 'zz', 'party.yaml'),
      'term_years: null',
      "term_years: '<<placeholder: term>>'",
    );
    const [line] = await checkTemplates(deps());
    expect(line?.ok).toBe(false);
    expect(line?.errors.map((error) => error.message)).toEqual(['placeholder']);
    expect(line?.errors[0]?.path).toMatch(/^party\.yaml: line \d+$/);
  });

  it('a file beside a folder holding state.yaml is a failing line', async () => {
    await copyFile(join(FIXTURES, 'zz-template.yaml'), join(dir, 'zz.yaml'));
    await cp(join(FRAGMENTS, 'zz'), join(dir, 'zz'), { recursive: true });
    expect(await checkTemplates(deps())).toEqual([
      {
        state: 'ZZ',
        ok: false,
        errors: [
          {
            path: 'file',
            message: 'the state is both a template file and a folder with state.yaml',
          },
        ],
      },
    ]);
  });
});

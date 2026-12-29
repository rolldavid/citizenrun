import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseYaml } from '../lib/yaml.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { TEMPLATE_KEYS } from './fragments.ts';
import {
  TemplateLayoutError,
  TemplateMergeError,
  listTemplateFiles,
  listTemplateFolders,
  readTemplateFile,
} from './load.ts';
import { copyFragmentFixture } from './testing.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const ZZ_TEMPLATE = join(FIXTURES, 'zz-template.yaml');

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'templates-load-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function copyFolder(name: string, as: string): Promise<void> {
  await copyFragmentFixture(name, join(dir, as));
}

describe('template loader', () => {
  it('a single file reads as before', async () => {
    await copyFile(ZZ_TEMPLATE, join(dir, 'zz.yaml'));
    expect(await readTemplateFile(join(dir, 'zz.yaml'))).toBe(await readFile(ZZ_TEMPLATE, 'utf8'));
  });

  it('a folder reads as the merged template', async () => {
    await copyFolder('zz', 'zz');
    const text = await readTemplateFile(join(dir, 'zz'));
    const parsed = z.record(z.string(), z.unknown()).parse(parseYaml(text, 'merged'));
    expect(parsed).toEqual(parseYaml(await readFile(ZZ_TEMPLATE, 'utf8'), 'zz-template.yaml'));
    expect(Object.keys(parsed)).toEqual(TEMPLATE_KEYS.filter((k) => k in parsed));
    expect(text.indexOf('\nname:')).toBeLessThan(text.indexOf('\ngovernment_types:'));
    expect(text.indexOf('\ngovernment_types:')).toBeLessThan(text.indexOf('\nstatewide:'));
  });

  it('a folder that does not merge throws with its errors', async () => {
    await copyFolder('bad-state-differs', 'zz');
    const read = readTemplateFile(join(dir, 'zz'));
    await expect(read).rejects.toBeInstanceOf(TemplateMergeError);
    await expect(read).rejects.toMatchObject({
      errors: [{ path: 'party.yaml: state', message: "the state differs from state.yaml's" }],
    });
  });

  it('listing skips an unfinished folder', async () => {
    await copyFile(join(repoRoot(), 'data', 'templates', 'wa.yaml'), join(dir, 'wa.yaml'));
    await copyFolder('zz', 'zz');
    await copyFolder('zz-unfinished', 'yy');
    expect(await listTemplateFiles(dir)).toEqual([
      { state: 'WA', path: join(dir, 'wa.yaml') },
      { state: 'ZZ', path: join(dir, 'zz') },
    ]);
    expect(await listTemplateFolders(dir)).toEqual([
      { state: 'YY', path: join(dir, 'yy'), files: ['counties.yaml', 'party.yaml'] },
    ]);
  });

  it('a state in both forms is an error', async () => {
    await copyFile(ZZ_TEMPLATE, join(dir, 'zz.yaml'));
    await copyFolder('zz', 'zz');
    const listing = listTemplateFiles(dir);
    await expect(listing).rejects.toBeInstanceOf(TemplateLayoutError);
    await expect(listing).rejects.toMatchObject({
      state: 'ZZ',
      message: expect.stringContaining('ZZ'),
    });
  });

  it('a single file stays the state beside an unfinished folder', async () => {
    await copyFile(ZZ_TEMPLATE, join(dir, 'zz.yaml'));
    await copyFolder('zz-unfinished', 'zz');
    expect(await listTemplateFiles(dir)).toEqual([{ state: 'ZZ', path: join(dir, 'zz.yaml') }]);
    expect(await listTemplateFolders(dir)).toEqual([
      { state: 'ZZ', path: join(dir, 'zz'), files: ['counties.yaml', 'party.yaml'] },
    ]);
  });

  it('an absent folder lists nothing', async () => {
    expect(await listTemplateFiles(join(dir, 'missing'))).toEqual([]);
    expect(await listTemplateFolders(join(dir, 'missing'))).toEqual([]);
  });
});

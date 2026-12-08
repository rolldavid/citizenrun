import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SEED_EDITION } from '../stages/base/datasets-seed.ts';
import {
  OWNER_SAVES_FILE,
  OWNER_SEED_EDITION,
  OwnerSavesFileSchema,
  loadOwnerSaves,
} from './data-files-owner-saves.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'owner-saves-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const SOURCES = [
  '- id: fixture-dataset',
  '  kind: dataset',
  '- id: fixture-adapter',
  '  kind: adapter',
  '',
].join('\n');

/** One item as YAML lines, with `overrides` replacing its lines by key. */
function item(overrides: Readonly<Record<string, string>> = {}): string {
  const fields: Record<string, string> = {
    id: 'zz-fixture-retention',
    state: 'ZZ',
    title: "'Fixture courts: retention page'",
    url: 'https://www.example.gov/judges/retention',
    folder: 'zz-courts',
    save_as: 'fixture-retention.pdf',
    also_named: "['Fixture Retention.pdf']",
    name_pattern: 'null',
    seed: '{ kind: none }',
    consumer: 'null',
    ...overrides,
  };
  return Object.entries(fields)
    .map(([key, value], i) => `${i === 0 ? '- ' : '  '}${key}: ${value}`)
    .join('\n');
}

async function load(...items: string[]): Promise<unknown> {
  await writeFile(join(dir, 'sources.yaml'), SOURCES);
  await writeFile(
    join(dir, OWNER_SAVES_FILE),
    items.length === 0 ? '[]\n' : `${items.join('\n')}\n`,
  );
  return loadOwnerSaves(dir);
}

async function problemsOf(...items: string[]): Promise<readonly string[]> {
  try {
    await load(...items);
  } catch (error) {
    expect(error).toBeInstanceOf(DataFileError);
    return error instanceof DataFileError ? error.problems : [];
  }
  return [];
}

describe('loadOwnerSaves', () => {
  it('reads an item, with also_named and closed defaulted', async () => {
    const minimal = item({ also_named: '[]' })
      .split('\n')
      .filter((line) => !line.includes('also_named'))
      .join('\n');
    expect(await load(minimal)).toEqual([
      {
        id: 'zz-fixture-retention',
        state: 'ZZ',
        title: 'Fixture courts: retention page',
        url: 'https://www.example.gov/judges/retention',
        folder: 'zz-courts',
        save_as: 'fixture-retention.pdf',
        also_named: [],
        name_pattern: null,
        seed: { kind: 'none' },
        consumer: null,
        closed: false,
      },
    ]);
  });

  it('reads a dataset seed of a dataset source, a form seed and a consumer', async () => {
    const rows = await load(
      item({
        seed: "{ kind: dataset, dataset: fixture-dataset, edition: '2026' }",
        consumer: '{ workflow: pipeline-datasets.yml, job: datasets }',
      }),
      item({ id: 'zz-fixture-form', seed: '{ kind: form, state: ZZ }', closed: 'true' }),
    );
    expect(rows).toEqual([
      expect.objectContaining({
        seed: { kind: 'dataset', dataset: 'fixture-dataset', edition: '2026' },
        consumer: { workflow: 'pipeline-datasets.yml', job: 'datasets' },
      }),
      expect.objectContaining({ seed: { kind: 'form', state: 'ZZ' }, closed: true }),
    ]);
  });

  it("the file's rules", async () => {
    // A folder of another state.
    expect((await problemsOf(item({ state: 'TN', folder: 'tx' }))).join('\n')).toContain(
      "folder's state part",
    );
    // The same id twice.
    expect((await problemsOf(item(), item())).join('\n')).toContain('duplicate id');
    // A dataset that is not a dataset row of the sources file.
    for (const dataset of ['fixture-unknown', 'fixture-adapter']) {
      expect(
        (
          await problemsOf(
            item({ seed: `{ kind: dataset, dataset: ${dataset}, edition: '2026' }` }),
          )
        ).join('\n'),
      ).toContain('not a dataset');
    }
    // An email address in the title, a phone number in a name and a street address.
    expect(
      (await problemsOf(item({ title: "'Write to clerk@example.test for the page'" }))).join('\n'),
    ).toContain('title');
    expect(
      (await problemsOf(item({ also_named: "['Call 615-555-0100.pdf']" }))).join('\n'),
    ).toContain('also_named[0]');
    expect((await problemsOf(item({ title: "'Office at 100 Main Street'" }))).join('\n')).toContain(
      'title',
    );
  });

  it('the empty file parses, and a data folder without the file has no items', async () => {
    expect(await loadOwnerSaves(dir)).toEqual([]);
    expect(await load()).toEqual([]);
    expect(await loadOwnerSaves(dataDir())).toEqual(expect.any(Array));
  });

  it('refuses an http page, an id too short, a name pattern that does not compile and an edition of another form', async () => {
    expect(await problemsOf(item({ url: 'http://www.example.gov/x' }))).not.toEqual([]);
    expect(await problemsOf(item({ id: 'zz' }))).not.toEqual([]);
    expect(await problemsOf(item({ name_pattern: "'retention(.pdf'" }))).not.toEqual([]);
    expect(
      await problemsOf(item({ seed: '{ kind: dataset, dataset: fixture-dataset, edition: x }' })),
    ).not.toEqual([]);
    expect(await problemsOf(item({ save_as: "'../fixture.pdf'" }))).not.toEqual([]);
    expect(await problemsOf(item({ extra: 'x' }))).not.toEqual([]);
  });

  it('the file schema alone leaves the dataset check out', () => {
    const row = {
      id: 'zz-fixture-retention',
      state: 'ZZ',
      title: 'Fixture courts: retention page',
      url: 'https://www.example.gov/judges/retention',
      folder: 'zz',
      save_as: 'fixture-retention.pdf',
      name_pattern: '^fixture.*\\.pdf$',
      seed: { kind: 'dataset', dataset: 'fixture-unknown', edition: '2026-12' },
      consumer: null,
    };
    expect(OwnerSavesFileSchema.safeParse([row]).success).toBe(true);
  });

  it("takes the seed command's edition form", () => {
    expect(OWNER_SEED_EDITION.source).toBe(SEED_EDITION.source);
  });
});

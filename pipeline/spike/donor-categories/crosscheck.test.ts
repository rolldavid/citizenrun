import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseArgs } from '../../lib/args.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { repoRoot } from '../../lib/paths.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import {
  CATEGORY_CACHE_KEY,
  categoryInputHash,
  writeCategoryCache,
} from '../../money/categories/cache.ts';
import type { CategoryCacheEntry } from '../../money/categories/cache.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { parseSpikeDonorsArgs } from './commands.ts';
import {
  crosscheckOutPath,
  drawSample,
  insideRepository,
  isPlanPath,
  parseCodesTable,
  runCrosscheckPart,
  splitOpenSecretsLine,
} from './crosscheck.ts';

const SPIKE = join(repoRoot(), 'pipeline', 'spike', 'donor-categories');
const FIXTURES = join(SPIKE, '__fixtures__', 'crosscheck');
const NOW = new Date('2026-12-15T12:00:00.000Z');
/** Strings that stand for a contributor's or the other side's text in the fixtures. */
const MARKERS = [
  /fixture person/i,
  /fixture employer/i,
  /fixture sector/i,
  /fixture org/i,
  /z000/i,
];

let files: CategoryFiles;
beforeAll(async () => {
  files = await loadCategoryFiles();
});

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function tempDir(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `zz-crosscheck-${name}-`));
  roots.push(dir);
  return dir;
}

/** The fixture tables under the names of the owner's download, in a folder outside the repository. */
async function downloadFolder(form: 'text' | 'zip' = 'text'): Promise<string> {
  const dir = await tempDir('download');
  await mkdir(join(dir, 'campaign'), { recursive: true });
  await copyFile(join(FIXTURES, 'zz-categories.txt'), join(dir, 'CRP_Categories.txt'));
  if (form === 'text') {
    await copyFile(join(FIXTURES, 'zz-indivs26.txt'), join(dir, 'campaign', 'indivs26.txt'));
  } else {
    const data = new Uint8Array(await readFile(join(FIXTURES, 'zz-indivs26.txt')));
    const zip = storedZip([
      { name: 'cmtes26.txt', data: new TextEncoder().encode('|2026|,|C00000000|\n') },
      { name: 'indivs26.txt', data },
    ]);
    await writeFile(join(dir, 'campaign', 'CampaignFin26.zip'), zip);
  }
  return dir;
}

/** A plan folder outside the repository holding the fixture sector map. */
async function planFolder(): Promise<{ dir: string; map: string }> {
  const dir = await tempDir('plan');
  const map = join(dir, 'opensecrets-sectors.yaml');
  await copyFile(join(FIXTURES, 'zz-sectors.yaml'), map);
  return { dir, map };
}

function cacheEntry(text: string, code: string): CategoryCacheEntry {
  return {
    hash: categoryInputHash(files.scheme.scheme_version, DONOR_PROMPT_VERSION, 'employer', text),
    field: 'employer',
    code,
    quote_start: null,
    quote_end: null,
    model: null,
    scheme_version: files.scheme.scheme_version,
    prompt_version: DONOR_PROMPT_VERSION,
    decided_on: '2026-12-15',
  };
}

/** Employer 1 agrees, 2 and 3 disagree (3 through a subsector's ancestor), 6 is not classified. */
async function fixtureBucket(): Promise<MemoryBucket> {
  const bucket = createMemoryBucket();
  const cache = new Map<string, CategoryCacheEntry>();
  for (const [text, code] of [
    ['FIXTURE EMPLOYER 1', 'naics-11'],
    ['FIXTURE EMPLOYER 2', 'naics-23'],
    ['FIXTURE EMPLOYER 3', 'naics-5411'],
  ] as const) {
    const entry = cacheEntry(text, code);
    cache.set(entry.hash, entry);
  }
  await writeCategoryCache(bucket, cache);
  return bucket;
}

async function run(opts: {
  dir: string;
  map: string;
  out: string | null;
  bucket?: MemoryBucket;
  sampleSize?: number;
}) {
  const bucket = opts.bucket ?? (await fixtureBucket());
  const { log, lines } = captureLogger();
  const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now: NOW, log });
  const code = await runCrosscheckPart(
    ctx,
    { cycle: 2026, dir: opts.dir, map: opts.map, out: opts.out },
    {
      files,
      randomBytes: (size) => Buffer.alloc(size, 7),
      ...(opts.sampleSize === undefined ? {} : { sampleSize: opts.sampleSize }),
    },
  );
  return { code, lines, bucket, fetcher: ctx.fetcher };
}

async function listTree(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

describe('the cross-check paths', () => {
  it('a --dir inside the repository is refused', async () => {
    const plan = await planFolder();
    const out = join(plan.dir, 'record.md');
    const result = await run({ dir: FIXTURES, map: plan.map, out });
    expect(result.code).toBe(2);
    expect(result.lines.map((line) => line.parsed.reason)).toContain('dir_inside_repository');
    expect(await listTree(plan.dir)).toEqual(['opensecrets-sectors.yaml']);
    expect(await insideRepository(join(repoRoot(), 'plans', 'anything'))).toBe(true);
    expect(await insideRepository(await tempDir('outside'))).toBe(false);
  });

  it('a map or record inside the repository, outside its plans folder, is refused', async () => {
    const dir = await downloadFolder();
    const plan = await planFolder();
    const mapInside = await run({
      dir,
      map: join(FIXTURES, 'zz-sectors.yaml'),
      out: join(plan.dir, 'record.md'),
    });
    expect(mapInside.code).toBe(2);
    expect(mapInside.lines.map((line) => line.parsed.reason)).toContain('map_inside_repository');
    const outInside = await run({ dir, map: plan.map, out: join(SPIKE, 'zz-record.md') });
    expect(outInside.code).toBe(2);
    expect(outInside.lines.map((line) => line.parsed.reason)).toContain('out_inside_repository');
    expect(await listTree(SPIKE)).not.toContain('zz-record.md');
    expect(await isPlanPath(join(repoRoot(), 'plans', 'docs', 'record.md'))).toBe(true);
    expect(await isPlanPath(join(repoRoot(), 'data', 'record.md'))).toBe(false);
  });

  it('output goes only to the given plan path', async () => {
    const dir = await downloadFolder();
    const plan = await planFolder();
    const out = join(plan.dir, 'nested', 'record.md');
    const before = await listTree(dir);
    const fixturesBefore = await listTree(FIXTURES);
    const result = await run({ dir, map: plan.map, out });
    expect(result.code).toBe(0);
    expect(await listTree(dir)).toEqual(before);
    expect(await listTree(plan.dir)).toEqual(['nested/record.md', 'opensecrets-sectors.yaml']);
    expect(await listTree(FIXTURES)).toEqual(fixturesBefore);
    expect(result.bucket.keys()).toEqual([CATEGORY_CACHE_KEY]);
    const record = await readFile(out, 'utf8');
    expect(record.split('\n')[0]).toBe('Fixture credit line: synthetic tables, no real data.');
  });

  it('the record goes beside the map when --out is absent', async () => {
    const dir = await downloadFolder();
    const plan = await planFolder();
    const result = await run({ dir, map: plan.map, out: null });
    expect(result.code).toBe(0);
    expect(crosscheckOutPath({ cycle: 2026, dir, map: plan.map, out: null })).toBe(
      join(plan.dir, 'opensecrets-crosscheck-2026.md'),
    );
    expect(await listTree(plan.dir)).toEqual([
      'opensecrets-crosscheck-2026.md',
      'opensecrets-sectors.yaml',
    ]);
  });
});

describe('the cross-check comparison', () => {
  it('agreement is computed per sector on the synthetic files', async () => {
    const dir = await downloadFolder();
    const plan = await planFolder();
    const out = join(plan.dir, 'record.md');
    const result = await run({ dir, map: plan.map, out });
    expect(result.code).toBe(0);
    const record = await readFile(out, 'utf8');
    // 40 rows; employer 4 (four rows) is not sampled, so 36 rows are in the sample.
    expect(record).toContain('| 40 | 0 | 8 | 0 | 36 | 5 | 5 | 21 | 11 | 52.4% |');
    expect(record).toContain('| fixture-a | 16 | 16 | 6 | 37.5% | 0 | 0 | below 80% |');
    expect(record).toContain('| fixture-b | 5 | 0 | 0 | n/a | 5 | 0 |  |');
    expect(record).toContain('| fixture-r | 5 | 5 | 5 | 100.0% | 0 | 0 |  |');
    expect(record).toContain('Sample: 7 of 7 employer keys used by 5 or more rows');
    // Employer 3 disagrees too but was used by one contributor only, so it is not listed.
    expect(record).toContain('| FIXTURE EMPLOYER 2 | 5 | fixture-b | fixture-a |');
    expect(record).not.toContain('FIXTURE EMPLOYER 3');
    expect(record).not.toContain('FIXTURE PERSON');
  });

  it('reads the table from the cycle zip the same as from the text file', async () => {
    const plan = await planFolder();
    const fromText = join(plan.dir, 'text.md');
    const fromZip = join(plan.dir, 'zip.md');
    expect(
      (await run({ dir: await downloadFolder('text'), map: plan.map, out: fromText })).code,
    ).toBe(0);
    expect(
      (await run({ dir: await downloadFolder('zip'), map: plan.map, out: fromZip })).code,
    ).toBe(0);
    expect(await readFile(fromZip, 'utf8')).toBe(await readFile(fromText, 'utf8'));
  });

  it('logs no text, code or name from the tables and fetches nothing', async () => {
    const dir = await downloadFolder();
    const plan = await planFolder();
    const result = await run({ dir, map: plan.map, out: join(plan.dir, 'record.md') });
    expect(result.code).toBe(0);
    for (const line of result.lines) {
      for (const marker of MARKERS) expect(line.raw).not.toMatch(marker);
    }
    expect((result.fetcher as unknown as { requests: unknown[] }).requests).toEqual([]);
  });

  it('a sector of the codes table missing from the map fails and lists it in the record only', async () => {
    const dir = await downloadFolder();
    const plan = await planFolder();
    const map = (await readFile(plan.map, 'utf8')).replace(
      'skipped_their_sectors: [Fixture Sector Skip]',
      'skipped_their_sectors: []',
    );
    await writeFile(plan.map, map);
    const out = join(plan.dir, 'record.md');
    const result = await run({ dir, map: plan.map, out });
    expect(result.code).toBe(1);
    expect(await readFile(out, 'utf8')).toContain(
      'their sector "Fixture Sector Skip" is not mapped',
    );
    for (const line of result.lines) expect(line.raw).not.toMatch(/fixture sector/i);
  });

  it('a scheme code missing from the map fails', async () => {
    const dir = await downloadFolder();
    const plan = await planFolder();
    await writeFile(
      plan.map,
      (await readFile(plan.map, 'utf8')).replace('  - st-not-employed\n', ''),
    );
    const out = join(plan.dir, 'record.md');
    expect((await run({ dir, map: plan.map, out })).code).toBe(1);
    expect(await readFile(out, 'utf8')).toContain('our code st-not-employed is not mapped');
  });

  it('a table in another layout fails instead of comparing', async () => {
    const dir = await downloadFolder();
    await writeFile(join(dir, 'campaign', 'indivs26.txt'), '|2026|,|one|,|two|\n'.repeat(10));
    const plan = await planFolder();
    const result = await run({ dir, map: plan.map, out: join(plan.dir, 'record.md') });
    expect(result.code).toBe(1);
    expect(result.lines.map((line) => line.parsed.reason)).toContain('bad_lines');
    expect(await listTree(plan.dir)).toEqual(['opensecrets-sectors.yaml']);
  });

  it('a folder without the tables fails', async () => {
    const dir = await tempDir('empty');
    const plan = await planFolder();
    const result = await run({ dir, map: plan.map, out: join(plan.dir, 'record.md') });
    expect(result.code).toBe(1);
    expect(result.lines.map((line) => line.parsed.reason)).toContain('codes_missing');
  });
});

describe('the cross-check readers', () => {
  it('splits pipe-quoted and bare fields', () => {
    expect(splitOpenSecretsLine('|a, b|,12,|c|,')).toEqual(['a, b', '12', 'c', '']);
    expect(splitOpenSecretsLine('||,|x|')).toEqual(['', 'x']);
    expect(splitOpenSecretsLine('|open')).toBeNull();
    expect(splitOpenSecretsLine('|a|b')).toBeNull();
  });

  it('reads the codes table after its preamble by the header', () => {
    const codes = parseCodesTable(
      'preamble\n\nCatcode\tCatname\tSector\nZ0001\tone\tFixture Sector A\n\nz0002\ttwo\tFixture Sector B\n',
    );
    expect([...codes]).toEqual([
      ['Z0001', 'Fixture Sector A'],
      ['Z0002', 'Fixture Sector B'],
    ]);
    expect(() => parseCodesTable('no header\n')).toThrow('codes_layout');
  });

  it('draws a seeded sample weighted by rows, of keys used five or more times', () => {
    const rows = new Map<string, number>([
      ['A', 4],
      ['B', 5],
      ['C', 50],
      ['D', 500],
      ['E', 7],
    ]);
    const first = drawSample(rows, 'seed', 2);
    expect(first.eligible).toBe(4);
    expect(first.sample.size).toBe(2);
    expect(first.sample.has('A')).toBe(false);
    expect([...drawSample(rows, 'seed', 2).sample]).toEqual([...first.sample]);
    expect(drawSample(rows, 'seed', 10).sample).toEqual(new Set(['B', 'C', 'D', 'E']));
    let heavy = 0;
    for (let i = 0; i < 200; i += 1) {
      if (drawSample(rows, `seed-${String(i)}`, 1).sample.has('D')) heavy += 1;
    }
    expect(heavy).toBeGreaterThan(150);
  });

  it('parses the crosscheck part and needs --dir and --map', () => {
    const parse = (line: string) => parseSpikeDonorsArgs(parseArgs(line.split(' ')));
    expect(
      parse('spike-donors --part crosscheck --cycle 2026 --dir /x --map /y/m.yaml --out /y/o.md'),
    ).toEqual({
      part: 'crosscheck',
      cycle: 2026,
      handCheck: null,
      crosscheck: { dir: '/x', map: '/y/m.yaml', out: '/y/o.md' },
    });
    expect(
      parse('spike-donors --part crosscheck --cycle 2026 --dir /x --map /y')?.crosscheck,
    ).toEqual({ dir: '/x', map: '/y', out: null });
    expect(parse('spike-donors --part crosscheck --cycle 2026 --dir /x')).toBeNull();
    expect(parse('spike-donors --part rules --cycle 2026 --dir /x')).toBeNull();
    expect(
      parse('spike-donors --part crosscheck --cycle 2026 --dir /x --map /y --hand-check 1/2'),
    ).toBeNull();
  });
});

describe('the cross-check source', () => {
  it('no OpenSecrets host appears in the source', async () => {
    const host = ['opensecrets', 'org'].join('.');
    const paths = await listTree(SPIKE);
    expect(paths).toContain('crosscheck.ts');
    for (const path of paths) {
      const text = await readFile(join(SPIKE, path), 'utf8');
      expect(text.toLowerCase().includes(host), path).toBe(false);
    }
  });
});

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DerivedSidecarSchema,
  SavedSampleMismatchError,
  SidecarSchema,
  readDerivedSample,
  readSavedSample,
  sidecarPath,
  writeSavedSample,
} from './saved-sample.ts';
import { loadSources } from '../lib/data-files.ts';
import { PILOT_FILES, loadPilotUnits } from '../stages/pilots/harness.ts';

const PIPELINE_ROOT = join(import.meta.dirname, '..');
const REPO_ROOT = join(PIPELINE_ROOT, '..');
const META = '.meta.json';

/** Every `__fixtures__` folder under the pipeline package, outside node_modules. */
async function fixtureFolders(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) {
      continue;
    }
    const path = join(dir, entry.name);
    if (entry.name === '__fixtures__') {
      found.push(path);
    } else {
      found.push(...(await fixtureFolders(path)));
    }
  }
  return found;
}

async function filesUnder(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await filesUnder(path)));
    } else {
      files.push(path);
    }
  }
  return files;
}

const temps: string[] = [];
afterEach(async () => {
  for (const dir of temps.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'saved-sample-'));
  temps.push(dir);
  return dir;
}

const META_FIELDS = {
  url: 'https://www2.census.gov/geo/tiger/TIGER2026/STATE/',
  fetchedAt: '2026-11-26T19:05:24.205Z',
  contentType: 'text/html',
} as const;

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/**
 * Whether a file's sidecar declares a kind: only the derived kind (D-1023) parses, so any other
 * fails. A missing or unreadable sidecar declares none and is read as a saved sample's.
 */
async function hasDerivedSidecar(file: string): Promise<boolean> {
  try {
    const value: unknown = JSON.parse(await readFile(sidecarPath(file), 'utf8'));
    return typeof value === 'object' && value !== null && 'kind' in value;
  } catch {
    return false;
  }
}

/**
 * A derived file (D-1023) has no fetched original: its sidecar must parse and match the file, each
 * dataset it names must be registered, each fixture it names must hold the bytes it records, and
 * each tool path must exist.
 */
async function derivedProblems(
  file: string,
  repoRoot: string,
  datasets: ReadonlySet<string>,
): Promise<string[]> {
  const { meta } = await readDerivedSample(file);
  const problems: string[] = [];
  for (const input of meta.inputs) {
    if ('dataset' in input) {
      if (!datasets.has(input.dataset)) {
        problems.push(`${file}: names the unregistered dataset ${input.dataset}`);
      }
      continue;
    }
    const path = join(repoRoot, input.fixture);
    if (!(await exists(path))) {
      problems.push(`${file}: names the missing fixture ${input.fixture}`);
    } else if (sha256Hex(await readFile(path)) !== input.sha256) {
      problems.push(
        `${file}: the fixture ${input.fixture} no longer holds the bytes it was built from`,
      );
    }
  }
  for (const path of meta.tool.paths) {
    if (!(await exists(join(repoRoot, path)))) {
      problems.push(`${file}: names the missing tool path ${path}`);
    }
  }
  return problems;
}

/** Every problem of one `__fixtures__` folder, and how many of its files were checked. */
async function folderProblems(
  folder: string,
  repoRoot: string,
  datasets: ReadonlySet<string>,
): Promise<{ problems: string[]; checked: number }> {
  const problems: string[] = [];
  let checked = 0;
  const files = await filesUnder(folder);
  const names = new Set(files);
  // A pilot capture (D-895) is a stage output, not a fetched document: its capture.json is its
  // record, and the files it names are checked through it (schema, presence, row counts).
  const captured = new Set<string>();
  for (const record of files.filter((file) => file.endsWith('/capture.json'))) {
    const dir = dirname(record);
    try {
      await loadPilotUnits(dir);
    } catch (error) {
      problems.push(`${record}: ${error instanceof Error ? error.message : String(error)}`);
    }
    captured.add(record);
    for (const name of PILOT_FILES) {
      captured.add(join(dir, `${name}.ndjson.gz`));
    }
  }
  for (const file of files) {
    if (captured.has(file)) {
      checked += 1;
      continue;
    }
    const base = file.slice(file.lastIndexOf('/') + 1);
    if (file.endsWith(META)) {
      const stem = file.slice(0, -META.length);
      if (!names.has(stem) && !names.has(`${stem}.pdf`)) {
        problems.push(`${file}: a sidecar with no file`);
      }
      continue;
    }
    // A hand-written fixture of the fixture state ZZ: `zz-<name>`, or a per-state data file
    // that must be named for its state (`zz.yaml`).
    if (base.startsWith('zz-') || /^zz\.[a-z]+$/.test(base)) {
      continue;
    }
    // A test that sits beside its fixtures (the crawl registries' checks) is source code, not
    // a fetched document, so it has no sidecar.
    if (base.endsWith('.test.ts')) {
      continue;
    }
    // A derived file (D-1023) is a summary the pipeline measured, not a fetched document: its
    // sidecar is of the derived kind and names its datasets, its fixtures and its tool's commit.
    // No other kind stands in for a fetched original, and a file with no sidecar still fails.
    if (await hasDerivedSidecar(file)) {
      try {
        problems.push(...(await derivedProblems(file, repoRoot, datasets)));
        checked += 1;
      } catch (error) {
        problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
      continue;
    }
    try {
      const { bytes } = await readSavedSample(file);
      // The repository stores text files with LF (`* text=auto eol=lf`), so a text sample
      // holding a carriage return would no longer match its sidecar after a checkout.
      if (!bytes.includes(0) && bytes.includes(13)) {
        problems.push(`${file}: a text sample with CR line endings`);
      }
      checked += 1;
    } catch (error) {
      problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { problems, checked };
}

async function registeredDatasets(): Promise<Set<string>> {
  return new Set((await loadSources()).map((entry) => entry.id));
}

describe('saved samples', () => {
  // It reads and hashes every saved sample in the package, so its time grows with the corpus.
  it('every sidecar under pipeline/**/__fixtures__ is valid and matches its file', async () => {
    const folders = await fixtureFolders(PIPELINE_ROOT);
    expect(folders.length).toBeGreaterThan(0);
    const datasets = await registeredDatasets();
    const problems: string[] = [];
    let checked = 0;
    for (const folder of folders) {
      const found = await folderProblems(folder, REPO_ROOT, datasets);
      problems.push(...found.problems);
      checked += found.checked;
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  }, 60_000);

  it('a changed byte fails', async () => {
    const dir = await tempDir();
    const path = join(dir, 'page.html');
    await writeSavedSample(path, Buffer.from('<html>saved</html>'), META_FIELDS);
    await expect(readSavedSample(path)).resolves.toMatchObject({ meta: META_FIELDS });
    const bytes = await readFile(path);
    bytes[1] = (bytes[1] ?? 0) ^ 1;
    await writeFile(path, bytes);
    await expect(readSavedSample(path)).rejects.toBeInstanceOf(SavedSampleMismatchError);
  });

  it('originalSha256 without transformations fails', async () => {
    const dir = await tempDir();
    const path = join(dir, 'cut.dat');
    const original = 'a'.repeat(64);
    expect(
      SidecarSchema.safeParse({ ...META_FIELDS, sha256: 'b'.repeat(64), originalSha256: original })
        .success,
    ).toBe(false);
    expect(
      SidecarSchema.safeParse({ ...META_FIELDS, sha256: 'b'.repeat(64), transformations: ['cut'] })
        .success,
    ).toBe(false);
    await expect(
      writeSavedSample(path, Buffer.from('x'), { ...META_FIELDS, originalSha256: original }),
    ).rejects.toThrow();
    await writeSavedSample(path, Buffer.from('x'), {
      ...META_FIELDS,
      originalSha256: original,
      transformations: ['kept one byte'],
    });
    const sidecar = JSON.parse(await readFile(sidecarPath(path), 'utf8')) as Record<
      string,
      unknown
    >;
    delete sidecar['transformations'];
    await writeFile(sidecarPath(path), JSON.stringify(sidecar));
    await expect(readSavedSample(path)).rejects.toThrow();
  });

  it('a committed blank form keeps its sidecar beside it as <sha256>.meta.json', () => {
    const sha = 'c'.repeat(64);
    expect(sidecarPath(`/repo/pipeline/forms/__fixtures__/nc/${sha}.pdf`)).toBe(
      `/repo/pipeline/forms/__fixtures__/nc/${sha}.meta.json`,
    );
    expect(sidecarPath('/repo/pipeline/forms/__fixtures__/nc/blank.pdf')).toBe(
      '/repo/pipeline/forms/__fixtures__/nc/blank.pdf.meta.json',
    );
    expect(sidecarPath(`/repo/pipeline/stages/__fixtures__/${sha}.pdf`)).toBe(
      `/repo/pipeline/stages/__fixtures__/${sha}.pdf.meta.json`,
    );
  });

  it('a sidecar with a key it does not define, or a transformation over 200 characters, fails', () => {
    const base = { ...META_FIELDS, sha256: 'b'.repeat(64) };
    expect(SidecarSchema.safeParse(base).success).toBe(true);
    expect(SidecarSchema.safeParse({ ...base, note: 'extra' }).success).toBe(false);
    expect(
      SidecarSchema.safeParse({
        ...base,
        originalSha256: 'a'.repeat(64),
        transformations: ['x'.repeat(201)],
      }).success,
    ).toBe(false);
    expect(
      SidecarSchema.safeParse({ ...base, originalSha256: 'a'.repeat(64), transformations: [] })
        .success,
    ).toBe(false);
    expect(SidecarSchema.safeParse({ ...base, url: 'http://www2.census.gov/' }).success).toBe(
      false,
    );
  });

  describe('a fixture with no fetched original (D-1023)', () => {
    const DATASETS: ReadonlySet<string> = new Set(['medsl-precinct-2024']);
    const TOOL = 'pipeline/stages/zz/measure.ts';
    const INPUT = 'pipeline/stages/zz/input.csv';
    const INPUT_BYTES = Buffer.from('office,groups\nCOUNTY COMMISSION,3\n');

    /** A repository in a temp folder: the tool, one input and an empty `__fixtures__` folder. */
    async function repo(): Promise<{ root: string; fixtures: string }> {
      const root = await tempDir();
      const fixtures = join(root, 'pipeline', 'stages', 'zz', '__fixtures__');
      await mkdir(fixtures, { recursive: true });
      await writeFile(join(root, TOOL), 'export {};\n');
      await writeFile(join(root, INPUT), INPUT_BYTES);
      return { root, fixtures };
    }

    function derived(bytes: Uint8Array, overrides: Record<string, unknown> = {}) {
      return {
        kind: 'derived',
        sha256: sha256Hex(bytes),
        contentType: 'application/json',
        description: 'Local contest groups of the fixture state by year, placed and unplaced',
        inputs: [
          { dataset: 'medsl-precinct-2024', edition: '2026-05-01' },
          { fixture: INPUT, sha256: sha256Hex(INPUT_BYTES) },
        ],
        tool: { commit: 'a'.repeat(40), paths: [TOOL] },
        ...overrides,
      };
    }

    const SUMMARY = Buffer.from('{"state":"ZZ","groups":3}\n');

    async function check(
      sidecar: Record<string, unknown> | null,
      bytes: Uint8Array = SUMMARY,
    ): Promise<{ problems: string[]; checked: number; file: string }> {
      const { root, fixtures } = await repo();
      const file = join(fixtures, 'summary.json');
      await writeFile(file, bytes);
      if (sidecar !== null) {
        await writeFile(sidecarPath(file), JSON.stringify(sidecar));
      }
      return { ...(await folderProblems(fixtures, root, DATASETS)), file };
    }

    it('is refused when it has no sidecar', async () => {
      const { problems, checked, file } = await check(null);
      expect(checked).toBe(0);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`${file}: `);
    });

    it('is accepted with a derived sidecar that names its datasets, fixtures and tool', async () => {
      expect(DerivedSidecarSchema.safeParse(derived(SUMMARY)).success).toBe(true);
      await expect(check(derived(SUMMARY))).resolves.toMatchObject({ problems: [], checked: 1 });
    });

    it('is refused when a byte changed after its derived sidecar was written', async () => {
      const changed = Buffer.from(SUMMARY);
      changed[2] = (changed[2] ?? 0) ^ 1;
      const { problems } = await check(derived(SUMMARY), changed);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('does not match its sidecar');
    });

    it('is refused with a sidecar of another kind, or a derived one that also claims a fetch', async () => {
      for (const sidecar of [
        derived(SUMMARY, { kind: 'capture' }),
        { ...derived(SUMMARY), url: META_FIELDS.url, fetchedAt: META_FIELDS.fetchedAt },
        { ...META_FIELDS, kind: 'derived', sha256: sha256Hex(SUMMARY) },
      ]) {
        const { problems, checked } = await check(sidecar);
        expect(checked, JSON.stringify(sidecar)).toBe(0);
        expect(problems, JSON.stringify(sidecar)).toHaveLength(1);
      }
    });

    it('is refused when it names an unregistered dataset, a changed fixture or a missing tool path', async () => {
      const unregistered = await check(
        derived(SUMMARY, { inputs: [{ dataset: 'medsl-precinct-2016', edition: '2017-01-01' }] }),
      );
      expect(unregistered.problems).toEqual([
        `${unregistered.file}: names the unregistered dataset medsl-precinct-2016`,
      ]);
      const stale = await check(
        derived(SUMMARY, { inputs: [{ fixture: INPUT, sha256: 'b'.repeat(64) }] }),
      );
      expect(stale.problems).toEqual([
        `${stale.file}: the fixture ${INPUT} no longer holds the bytes it was built from`,
      ]);
      const noTool = await check(
        derived(SUMMARY, {
          tool: { commit: 'a'.repeat(40), paths: ['pipeline/stages/zz/gone.ts'] },
        }),
      );
      expect(noTool.problems).toEqual([
        `${noTool.file}: names the missing tool path pipeline/stages/zz/gone.ts`,
      ]);
    });
  });
});

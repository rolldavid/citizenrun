import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MODEL_HOST,
  ModelHashMismatchError,
  fetchModels,
  main,
  modelUrl,
  parseModelManifest,
  sha256OfFile,
} from './fetch-models.ts';
import type { ModelEntry } from './fetch-models.ts';
import { repoRoot } from './lib/repo-root.ts';

const ROOT = repoRoot();

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// Two fixture files standing in for the classifier files; they are not models.
const PRIMARY_BYTES = new TextEncoder().encode('fixture primary model bytes');
const SECOND_BYTES = new TextEncoder().encode('fixture second model bytes, a little longer');

function fixtureEntry(id: 'primary' | 'second', overrides: Partial<ModelEntry> = {}): ModelEntry {
  const bytes = id === 'primary' ? PRIMARY_BYTES : SECOND_BYTES;
  return {
    id,
    repository: id === 'primary' ? 'OwenElliott/image-safety-classifier-l' : 'fixture-org/second',
    revision: (id === 'primary' ? 'a' : 'b').repeat(40),
    path: id === 'primary' ? 'onnx/primary.onnx' : 'onnx/model_int8.onnx',
    file: id === 'primary' ? 'primary-fixture.onnx' : 'second-fixture.onnx',
    bytes: bytes.byteLength,
    sha256: sha256(bytes),
    licence: id === 'primary' ? 'MIT' : 'Apache-2.0',
    input: {},
    output: {},
    facts: {},
    ...overrides,
  };
}

function fixtureManifest(
  models: readonly unknown[] = [fixtureEntry('primary'), fixtureEntry('second')],
) {
  return { version: 1, models };
}

type FakeAnswer = { status: number; body?: Uint8Array } | 'network-error';

/** A fetch that answers each URL from a queue of scripted answers and records every request. */
function fakeFetch(answers: Record<string, FakeAnswer[]>): {
  fetchImpl: typeof fetch;
  requests: string[];
} {
  const requests: string[] = [];
  const fetchImpl = (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    const queue = answers[url];
    const answer = queue === undefined ? undefined : queue.length > 1 ? queue.shift() : queue[0];
    if (answer === undefined) {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (answer === 'network-error') {
      return Promise.reject(new TypeError('fetch failed'));
    }
    return Promise.resolve(new Response(answer.body ?? null, { status: answer.status }));
  };
  return { fetchImpl: fetchImpl, requests };
}

let folder: string | null = null;

function freshFolder(manifest: unknown = fixtureManifest()): string {
  folder = mkdtempSync(join(tmpdir(), 'fetch-models-'));
  writeFileSync(join(folder, 'models.json'), JSON.stringify(manifest));
  return folder;
}

afterEach(() => {
  if (folder !== null) {
    rmSync(folder, { recursive: true, force: true });
    folder = null;
  }
});

describe('parseModelManifest', () => {
  it('parses the committed manifest', () => {
    const manifest = parseModelManifest(
      JSON.parse(readFileSync(join(ROOT, 'apps/worker/models/models.json'), 'utf8')) as unknown,
    );
    expect(manifest.version).toBe(1);
    expect(manifest.models.map((entry) => entry.id)).toEqual(['primary', 'second']);
    expect(manifest.models.map((entry) => entry.licence)).toEqual(['MIT', 'Apache-2.0']);
    for (const entry of manifest.models) {
      expect(entry.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.bytes).toBeGreaterThan(0);
      expect(entry.file).toMatch(/^[a-z0-9][a-z0-9.-]*\.onnx$/);
    }
  });

  it('refuses a malformed manifest', () => {
    const primary = fixtureEntry('primary');
    const second = fixtureEntry('second');
    const cases: [unknown, RegExp][] = [
      [fixtureManifest([{ ...primary, repository: 'a/../b' }, second]), /repository/],
      [fixtureManifest([{ ...primary, revision: 'a'.repeat(39) }, second]), /revision/],
      [fixtureManifest([{ ...primary, sha256: 'A'.repeat(64) }, second]), /sha256/],
      [fixtureManifest([{ ...primary, path: '../x.onnx' }, second]), /path/],
      [fixtureManifest([{ ...primary, path: '/abs/x.onnx' }, second]), /path/],
      [fixtureManifest([{ ...primary, path: 'onnx\\x.onnx' }, second]), /path/],
      [fixtureManifest([{ ...primary, path: 'onnx/x.bin' }, second]), /path/],
      [fixtureManifest([{ ...primary, file: 'X.onnx' }, second]), /file/],
      [fixtureManifest([primary, second, { ...second, file: 'third.onnx' }]), /models/],
      [fixtureManifest([primary, { ...second, licence: 'GPL-3.0' }]), /licence/],
      [fixtureManifest([{ ...primary, licence: 'Apache-2.0' }, second]), /licence/],
      [fixtureManifest([primary, { ...second, id: 'primary' }]), /id/],
      [fixtureManifest([{ ...primary, bytes: 0 }, second]), /bytes/],
      [fixtureManifest([{ ...primary, bytes: 1.5 }, second]), /bytes/],
      [{ ...fixtureManifest(), version: 2 }, /version/],
    ];
    for (const [manifest, field] of cases) {
      expect(() => parseModelManifest(manifest)).toThrow(field);
    }
  });
});

describe('modelUrl', () => {
  it('builds the pinned URL', () => {
    const entry = fixtureEntry('primary', { path: 'onnx/with space/model.onnx' });
    expect(MODEL_HOST).toBe('huggingface.co');
    expect(modelUrl(entry)).toBe(
      `https://huggingface.co/OwenElliott/image-safety-classifier-l/resolve/${'a'.repeat(40)}/onnx/with%20space/model.onnx`,
    );
  });
});

describe('fetchModels', () => {
  it('fetches a missing file and keeps it only when the hash matches', async () => {
    const dest = freshFolder();
    const { fetchImpl, requests } = fakeFetch({
      [modelUrl(fixtureEntry('primary'))]: [{ status: 200, body: PRIMARY_BYTES }],
      [modelUrl(fixtureEntry('second'))]: [{ status: 200, body: SECOND_BYTES }],
    });
    const result = await fetchModels({ dest, fetchImpl, retryDelayMs: 0 });
    expect(result).toEqual({
      present: [],
      fetched: ['primary-fixture.onnx', 'second-fixture.onnx'],
      missing: [],
    });
    expect(requests).toHaveLength(2);
    expect(await sha256OfFile(join(dest, 'primary-fixture.onnx'))).toBe(sha256(PRIMARY_BYTES));
    expect(await sha256OfFile(join(dest, 'second-fixture.onnx'))).toBe(sha256(SECOND_BYTES));
    expect(readdirSync(dest).filter((name) => name.endsWith('.part'))).toEqual([]);
  });

  it('refuses a file whose hash differs', async () => {
    const dest = freshFolder();
    const { fetchImpl } = fakeFetch({
      [modelUrl(fixtureEntry('primary'))]: [
        { status: 200, body: new TextEncoder().encode('other bytes of another length') },
      ],
    });
    const failure = fetchModels({ dest, fetchImpl, retryDelayMs: 0 });
    await expect(failure).rejects.toThrow(ModelHashMismatchError);
    await expect(failure).rejects.toThrow(/primary-fixture\.onnx/);
    await expect(failure).rejects.toMatchObject({ file: 'primary-fixture.onnx' });
    expect(existsSync(join(dest, 'primary-fixture.onnx'))).toBe(false);
    expect(existsSync(join(dest, 'primary-fixture.onnx.part'))).toBe(false);
  });

  it('refuses a file of the right length whose hash differs', async () => {
    const dest = freshFolder();
    const same = new Uint8Array(PRIMARY_BYTES.byteLength).fill(120);
    const { fetchImpl } = fakeFetch({
      [modelUrl(fixtureEntry('primary'))]: [{ status: 200, body: same }],
    });
    await expect(fetchModels({ dest, fetchImpl, retryDelayMs: 0 })).rejects.toThrow(
      new RegExp(`expected SHA-256 ${sha256(PRIMARY_BYTES)}, got ${sha256(same)}`),
    );
    expect(readdirSync(dest)).toEqual(['models.json']);
  });

  it('leaves a present file alone', async () => {
    const dest = freshFolder();
    writeFileSync(join(dest, 'primary-fixture.onnx'), PRIMARY_BYTES);
    writeFileSync(join(dest, 'second-fixture.onnx'), SECOND_BYTES);
    const { fetchImpl, requests } = fakeFetch({});
    const result = await fetchModels({ dest, fetchImpl, retryDelayMs: 0 });
    expect(requests).toEqual([]);
    expect(result.present).toEqual(['primary-fixture.onnx', 'second-fixture.onnx']);
    expect(result.fetched).toEqual([]);
  });

  it('replaces a present file whose hash differs', async () => {
    const dest = freshFolder();
    writeFileSync(join(dest, 'primary-fixture.onnx'), new Uint8Array(PRIMARY_BYTES.byteLength));
    writeFileSync(join(dest, 'second-fixture.onnx'), SECOND_BYTES);
    const { fetchImpl, requests } = fakeFetch({
      [modelUrl(fixtureEntry('primary'))]: [{ status: 200, body: PRIMARY_BYTES }],
    });
    const result = await fetchModels({ dest, fetchImpl, retryDelayMs: 0 });
    expect(requests).toEqual([modelUrl(fixtureEntry('primary'))]);
    expect(result).toEqual({
      present: ['second-fixture.onnx'],
      fetched: ['primary-fixture.onnx'],
      missing: [],
    });
    expect(await sha256OfFile(join(dest, 'primary-fixture.onnx'))).toBe(sha256(PRIMARY_BYTES));
  });

  it('check mode requests nothing', async () => {
    const dest = freshFolder();
    writeFileSync(join(dest, 'second-fixture.onnx'), SECOND_BYTES);
    const { fetchImpl, requests } = fakeFetch({});
    const result = await fetchModels({ dest, fetchImpl, checkOnly: true });
    expect(requests).toEqual([]);
    expect(result).toEqual({
      present: ['second-fixture.onnx'],
      fetched: [],
      missing: ['primary-fixture.onnx'],
    });
    const written: string[] = [];
    const originalWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk: string | Uint8Array): boolean => {
      written.push(String(chunk));
      return true;
    };
    try {
      expect(await main(['--check', '--dest', dest])).toBe(1);
    } finally {
      process.stdout.write = originalWrite;
    }
    expect(written.join('')).toBe(
      'model second-fixture.onnx present\nmodel primary-fixture.onnx missing\n',
    );
  });

  it('retries a 503 and stops on a 404', async () => {
    const dest = freshFolder(fixtureManifest());
    writeFileSync(join(dest, 'second-fixture.onnx'), SECOND_BYTES);
    const url = modelUrl(fixtureEntry('primary'));
    const retried = fakeFetch({
      [url]: [{ status: 503 }, { status: 503 }, { status: 200, body: PRIMARY_BYTES }],
    });
    const result = await fetchModels({ dest, fetchImpl: retried.fetchImpl, retryDelayMs: 0 });
    expect(retried.requests).toEqual([url, url, url]);
    expect(result.fetched).toEqual(['primary-fixture.onnx']);

    rmSync(join(dest, 'primary-fixture.onnx'));
    const refused = fakeFetch({ [url]: [{ status: 404 }] });
    await expect(
      fetchModels({ dest, fetchImpl: refused.fetchImpl, retryDelayMs: 0 }),
    ).rejects.toThrow('model download failed: primary-fixture.onnx 404');
    expect(refused.requests).toEqual([url]);
  });

  it('gives up after the last attempt and retries a network error', async () => {
    const dest = freshFolder();
    writeFileSync(join(dest, 'second-fixture.onnx'), SECOND_BYTES);
    const url = modelUrl(fixtureEntry('primary'));
    const busy = fakeFetch({ [url]: [{ status: 429 }] });
    await expect(
      fetchModels({ dest, fetchImpl: busy.fetchImpl, retryDelayMs: 0, attempts: 2 }),
    ).rejects.toThrow('model download failed: primary-fixture.onnx 429');
    expect(busy.requests).toEqual([url, url]);

    const flaky = fakeFetch({ [url]: ['network-error', { status: 200, body: PRIMARY_BYTES }] });
    const result = await fetchModels({ dest, fetchImpl: flaky.fetchImpl, retryDelayMs: 0 });
    expect(flaky.requests).toEqual([url, url]);
    expect(result.fetched).toEqual(['primary-fixture.onnx']);
  });
});

describe('main', () => {
  it('refuses an unknown argument with the usage line', async () => {
    const written: string[] = [];
    const originalWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk: string | Uint8Array): boolean => {
      written.push(String(chunk));
      return true;
    };
    try {
      expect(await main(['--fast'])).toBe(2);
      expect(await main(['--dest'])).toBe(2);
    } finally {
      process.stderr.write = originalWrite;
    }
    expect(written[0]).toMatch(/^usage: node scripts\/fetch-models\.ts/);
  });
});

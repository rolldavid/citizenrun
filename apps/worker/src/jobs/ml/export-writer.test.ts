import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXPORT_FILE_NAMES, createNdjsonGzWriter } from './export-writer.ts';

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ml-export-writer-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('the export writer', () => {
  it('counts rows and hashes the compressed file', async () => {
    const writer = createNdjsonGzWriter(dir, 'votes.ndjson.gz');
    await writer.write({ a: 1 });
    await writer.write({ b: 'two', c: null });
    await writer.write({ d: [3] });
    const file = await writer.finish();

    const bytes = await readFile(file.path);
    expect(file.name).toBe('votes.ndjson.gz');
    expect(file.path).toBe(join(dir, 'votes.ndjson.gz'));
    expect(file.rows).toBe(3);
    expect(file.bytes).toBe((await stat(file.path)).size);
    expect(file.bytes).toBe(bytes.length);
    expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(gunzipSync(bytes).toString('utf8')).toBe('{"a":1}\n{"b":"two","c":null}\n{"d":[3]}\n');
  });

  it('an empty file is valid gzip', async () => {
    const file = await createNdjsonGzWriter(dir, 'search.ndjson.gz').finish();
    const bytes = await readFile(file.path);
    expect(file.rows).toBe(0);
    expect(file.bytes).toBe(bytes.length);
    expect(file.bytes).toBeGreaterThan(0);
    expect(gunzipSync(bytes).toString('utf8')).toBe('');
  });

  it('a large file is written through the stream, not held whole', async () => {
    const writer = createNdjsonGzWriter(dir, 'feed.ndjson.gz');
    for (let i = 0; i < 20_000; i += 1) {
      await writer.write({ i, pad: 'x'.repeat(64) });
    }
    const file = await writer.finish();
    const lines = gunzipSync(await readFile(file.path))
      .toString('utf8')
      .split('\n');
    expect(file.rows).toBe(20_000);
    expect(lines).toHaveLength(20_001);
    expect(lines[19_999]).toBe(JSON.stringify({ i: 19_999, pad: 'x'.repeat(64) }));
  });

  it('a finished file takes no more lines', async () => {
    const writer = createNdjsonGzWriter(dir, 'ease.ndjson.gz');
    await writer.finish();
    await expect(writer.write({ a: 1 })).rejects.toThrow();
  });

  it('the five files in the order they are written', () => {
    expect(EXPORT_FILE_NAMES).toEqual([
      'feed.ndjson.gz',
      'votes.ndjson.gz',
      'ease.ndjson.gz',
      'matcher.ndjson.gz',
      'search.ndjson.gz',
    ]);
  });
});

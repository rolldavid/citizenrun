import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bucketKeys } from '../bucket.ts';
import { createManifestWriter, readManifest } from './browser-manifest.ts';
import type { BrowserManifestRow } from './types.ts';
import { userAgent } from './user-agent.ts';

const ROW: BrowserManifestRow = {
  source_id: 'fixture-source',
  url: 'https://a.example.test/page?x=1',
  final_url: 'https://a.example.test/page?x=1',
  fetched_at: '2026-12-01T12:00:00.000Z',
  via: 'browser',
  user_agent: userAgent('0.0.0'),
  status: 200,
  sha256: 'a'.repeat(64),
  bytes: 12,
  content_type: 'text/html',
  key: bucketKeys.rawCache('a'.repeat(64), 'html'),
  capture: null,
  run_id: 'run-1',
};

describe('the browser manifest (PIPE-browser)', () => {
  it('writes every row added so far as gzip NDJSON under the run key', async () => {
    const bucket = createMemoryBucket();
    const writer = createManifestWriter(bucket, 'run-1');
    writer.add(ROW);
    writer.add({ ...ROW, status: 403, sha256: null, bytes: null, key: null, content_type: null });
    await writer.flush();
    const key = bucketKeys.browserManifest('run-1');
    expect(key).toBe('pipeline-state/browser/manifests/run-1.ndjson.gz');
    const raw = await bucket.getBytes(key);
    expect(raw).not.toBeNull();
    const lines = gunzipSync(raw ?? new Uint8Array(0))
      .toString('utf8')
      .trim()
      .split('\n');
    expect(lines).toHaveLength(2);
    expect(await readManifest(bucket, 'run-1')).toEqual(writer.rows());
    // A later flush writes the whole file again with the new rows.
    writer.add({ ...ROW, via: 'browser_local' });
    await writer.flush();
    expect((await readManifest(bucket, 'run-1')).map((row) => row.via)).toEqual([
      'browser',
      'browser',
      'browser_local',
    ]);
  });

  it('a run with no row writes nothing', async () => {
    const bucket = createMemoryBucket();
    await createManifestWriter(bucket, 'run-2').flush();
    expect(await bucket.head(bucketKeys.browserManifest('run-2'))).toBeNull();
    expect(await readManifest(bucket, 'run-2')).toEqual([]);
  });

  it('refuses a row with a field the schema has no place for, such as a body', () => {
    const writer = createManifestWriter(createMemoryBucket(), 'run-3');
    expect(() => {
      writer.add({ ...ROW, body: '<p>fixture</p>' } as BrowserManifestRow);
    }).toThrow();
    expect(() => {
      writer.add({ ...ROW, url: 'not a url' });
    }).toThrow();
    expect(writer.rows()).toEqual([]);
  });
});

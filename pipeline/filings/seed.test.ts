import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeAdapter, filingsRunContext, memoryBucket } from '../testing/filings.ts';
import { FilingSidecarSchema, newestArchivedSnapshot } from './raw-snapshot.ts';
import { FilingsSeedError, archiveCapture, seedFilings } from './seed.ts';
import type { SeedManifest } from './seed.ts';
import { readParts } from './state-files.ts';
import { FilingFormatError } from './types.ts';
import type { FilingAdapter, MultiPartSource, RawPart } from './types.ts';

const NOW = '2026-12-06T20:00:00.000Z';
const LIST = 'https://example.test/list.csv';
const CAPTURE = 'https://web.archive.org/web/20261101171812/https://example.test/list.csv';

function savedFile(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'filings-seed-'));
  const file = join(dir, 'list.csv');
  writeFileSync(file, body);
  return file;
}

const EMPTY = { rows: [], errors: 0, partyLabels: [], statusLabels: [] };

function fake(id: string): FilingAdapter {
  return fakeAdapter({
    id,
    state: 'ZZ',
    class: 'single_file',
    conditional: false,
    bodies: [],
    rows: () => EMPTY,
  });
}

function single(): FilingAdapter {
  return fake('zz-list');
}

function multi(): FilingAdapter & MultiPartSource {
  return {
    ...fake('zz-parts'),
    combineParts(parts: readonly RawPart[]): Uint8Array {
      if (parts.some((part) => part.body.byteLength === 0)) {
        throw new FilingFormatError('empty part');
      }
      const text = [...parts]
        .sort((a, b) => (a.url < b.url ? -1 : 1))
        .map((part) => `${part.label ?? ''}|${Buffer.from(part.body).toString('utf8')}`)
        .join('\n');
      return new TextEncoder().encode(text);
    },
  };
}

describe('archiveCapture', () => {
  it('reads the capture instant of a Wayback address of the same URL', () => {
    expect(archiveCapture(CAPTURE, LIST)).toBe('2026-11-01T17:18:12.000Z');
    expect(
      archiveCapture(
        'https://web.archive.org/web/20261101171812id_/https://example.test/list.csv',
        LIST,
      ),
    ).toBe('2026-11-01T17:18:12.000Z');
  });

  it('refuses an address of another URL, another host or no real instant', () => {
    expect(archiveCapture(CAPTURE, 'https://example.test/other.csv')).toBeNull();
    expect(
      archiveCapture(
        'https://archive.example.test/web/20261101171812/https://example.test/list.csv',
        LIST,
      ),
    ).toBeNull();
    expect(
      archiveCapture(
        'https://web.archive.org/web/20261341171812/https://example.test/list.csv',
        LIST,
      ),
    ).toBeNull();
  });
});

describe('seedFilings', () => {
  it('stores a single-file list dated by its archive capture, with the capture in its sidecar', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const manifest: SeedManifest = {
      ext: 'csv',
      parts: [
        {
          file: savedFile('a,b\n1,2\n'),
          url: LIST,
          label: null,
          fetched_at: '2026-11-01T17:18:12.000Z',
          archive_url: CAPTURE,
        },
      ],
    };
    const stored = await seedFilings(ctx, single(), manifest);
    expect(stored.bodyKey).toBe('raw/filings/ZZ/2026-11-01/zz-list/171812Z.csv');
    const sidecar = await bucket.getJson(
      stored.bodyKey.replace(/\.csv$/u, '.json'),
      FilingSidecarSchema,
    );
    expect(sidecar?.fetched_at).toBe('2026-11-01T17:18:12.000Z');
    expect(sidecar?.url).toBe(LIST);
    expect(sidecar?.parts).toBeUndefined();
    expect(sidecar?.seeded).toEqual({
      seeded_at: NOW,
      archived: true,
      parts: [{ url: LIST, fetched_at: '2026-11-01T17:18:12.000Z', archive_url: CAPTURE }],
    });
    const newest = await newestArchivedSnapshot(bucket, 'ZZ', 'zz-list');
    expect(newest?.fetchedAt).toBe('2026-11-01T17:18:12.000Z');
    expect(newest?.bodyKey).toBe(stored.bodyKey);
  });

  it('combines a multi-part list with its own combineParts and records every part', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const manifest: SeedManifest = {
      ext: 'txt',
      parts: [
        {
          file: savedFile('one'),
          url: 'https://example.test/b',
          label: 'B',
          fetched_at: '2026-12-06T18:00:00.000Z',
          archive_url: null,
        },
        {
          file: savedFile('two'),
          url: 'https://example.test/a',
          label: 'A',
          fetched_at: '2026-12-06T18:05:00.000Z',
          archive_url: null,
        },
      ],
    };
    const stored = await seedFilings(ctx, multi(), manifest);
    expect(stored.bodyKey).toBe('raw/filings/ZZ/2026-12-06/zz-parts/180500Z.txt');
    expect(Buffer.from((await bucket.getBytes(stored.bodyKey)) ?? []).toString('utf8')).toBe(
      'A|two\nB|one',
    );
    const sidecar = await bucket.getJson(
      stored.bodyKey.replace(/\.txt$/u, '.json'),
      FilingSidecarSchema,
    );
    expect(sidecar?.parts).toEqual(['https://example.test/b', 'https://example.test/a']);
    expect(sidecar?.seeded?.archived).toBe(false);
    expect(sidecar?.url).toBe('https://example.test/a');
    expect(Object.keys(await readParts(bucket, 'zz-parts'))).toEqual(
      manifest.parts.map((part) => part.url),
    );
    // Parts of one address are told apart by their labels.
    const url = 'https://example.test/one';
    const parts = manifest.parts.map((part) => ({ ...part, url }));
    const other = filingsRunContext({ bucket: memoryBucket(), now: NOW });
    await seedFilings(other, multi(), { ...manifest, parts });
    expect(Object.keys(await readParts(other.bucket, 'zz-parts'))).toEqual([
      `${url}#B`,
      `${url}#A`,
    ]);
  });

  it('refuses a capture that does not match, a future fetch, several parts of a single file, a bad body and a stored key', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: NOW });
    const part = { file: savedFile('a'), url: LIST, label: null, archive_url: null };
    const refused = async (adapter: FilingAdapter, manifest: SeedManifest): Promise<string> => {
      try {
        await seedFilings(ctx, adapter, manifest);
        return 'stored';
      } catch (error) {
        return error instanceof FilingsSeedError ? error.message : 'other';
      }
    };
    expect(
      await refused(single(), {
        ext: 'csv',
        parts: [{ ...part, archive_url: CAPTURE, fetched_at: '2026-11-02T00:00:00.000Z' }],
      }),
    ).toBe('filings_seed.archive_mismatch');
    expect(
      await refused(single(), {
        ext: 'csv',
        parts: [{ ...part, fetched_at: '2026-12-07T00:00:00.000Z' }],
      }),
    ).toBe('filings_seed.future_fetch');
    expect(
      await refused(single(), {
        ext: 'csv',
        parts: [
          { ...part, fetched_at: '2026-12-01T00:00:00.000Z' },
          { ...part, fetched_at: '2026-12-02T00:00:00.000Z' },
        ],
      }),
    ).toBe('filings_seed.single_file_source');
    expect(
      await refused(multi(), {
        ext: 'txt',
        parts: [{ ...part, file: savedFile(''), fetched_at: '2026-12-01T00:00:00.000Z' }],
      }),
    ).toBe('filings_seed.format');
    expect(
      await refused(single(), {
        ext: 'csv',
        parts: [
          {
            ...part,
            file: join(tmpdir(), 'no-such-file.csv'),
            fetched_at: '2026-12-01T00:00:00.000Z',
          },
        ],
      }),
    ).toBe('filings_seed.no_file');
    expect(
      await refused(single(), {
        ext: 'csv',
        parts: [{ ...part, fetched_at: '2026-12-01T00:00:00.000Z' }],
      }),
    ).toBe('stored');
    expect(
      await refused(single(), {
        ext: 'csv',
        parts: [{ ...part, fetched_at: '2026-12-01T00:00:00.000Z' }],
      }),
    ).toBe('filings_seed.key_exists');
  });
});

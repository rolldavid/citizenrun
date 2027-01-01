import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BundleChecksumError,
  BundleManifestTooLargeError,
  BundleObjectMissingError,
  BundlePathError,
} from './errors.ts';
import { KIND_MANIFEST_MAX_BYTES, MANIFEST_MAX_BYTES, diskReader } from './reader.ts';
import type { KindBundleReader } from './reader.ts';

// The disk reader on a temporary folder laid out like B-sample: full/, geometry/ and assets/.

const LINES = Array.from({ length: 2000 }, (_, i) =>
  JSON.stringify({ source_key: `fixture:${String(i)}` }),
);
const GZ = gzipSync(Buffer.from(`${LINES.join('\n')}\n`, 'utf8'));
const EXPECT = { sha256: createHash('sha256').update(GZ).digest('hex'), bytes: GZ.length };

/** A revision 6 money manifest with one file. */
const KIND_MANIFEST = {
  format: 'citizenrun-bundle',
  kind: 'money',
  version: '20260601T110000Z-money',
  schema_version: 1,
  schema_revision: 6,
  created_at: '2026-06-01T11:00:00.000Z',
  git_sha: 'f'.repeat(40),
  scopes: ['federal'],
  bodies: [],
  rule_version: null,
  rubric_version: null,
  files: [
    {
      name: 'money_scopes',
      part: '',
      path: 'money_scopes.ndjson.gz',
      sha256: 'a'.repeat(64),
      bytes: 10,
      rows: 1,
    },
  ],
  datasets: {},
  checks: [],
  reports_path: null,
  attribution_path: null,
};

let root = '';
let reader: KindBundleReader;

async function collect(lines: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const line of lines) {
    out.push(line);
  }
  return out;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'bundle-reader-'));
  await mkdir(join(root, 'sample', 'full'), { recursive: true });
  await mkdir(join(root, 'sample', 'geometry', 'geometry'), { recursive: true });
  await writeFile(join(root, 'sample', 'full', 'offices.ndjson.gz'), GZ);
  const flipped = Buffer.from(GZ);
  const middle = Math.floor(flipped.length / 2);
  flipped[middle] = (flipped[middle] ?? 0) ^ 0xff;
  await writeFile(join(root, 'sample', 'full', 'flipped.ndjson.gz'), flipped);
  await writeFile(join(root, 'sample', 'geometry', 'geometry', 'ZZ.ndjson.gz'), GZ);
  await writeFile(join(root, 'outside.ndjson.gz'), GZ);
  await writeFile(join(root, 'sample', 'full', 'kind.json'), JSON.stringify(KIND_MANIFEST));
  await writeFile(
    join(root, 'sample', 'full', 'kind-large.json'),
    JSON.stringify({ ...KIND_MANIFEST, git_sha: 'a'.repeat(KIND_MANIFEST_MAX_BYTES) }),
  );
  await writeFile(
    join(root, 'sample', 'full', 'kind-bad.json'),
    JSON.stringify({ ...KIND_MANIFEST, kind: 'full' }),
  );
  reader = diskReader(join(root, 'sample', 'full', 'manifest.json'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the disk reader', () => {
  it('a money or records manifest may be as large as a full one, ten million bytes', () => {
    expect(KIND_MANIFEST_MAX_BYTES).toBe(10_000_000);
    expect(KIND_MANIFEST_MAX_BYTES).toBe(MANIFEST_MAX_BYTES);
  });

  it('disk reader verifies sha256 and bytes', async () => {
    expect(await collect(reader.lines('offices.ndjson.gz', EXPECT))).toEqual(LINES);
    expect(await collect(reader.lines('../geometry/geometry/ZZ.ndjson.gz', EXPECT))).toHaveLength(
      LINES.length,
    );
    const seen: string[] = [];
    const wrong = { ...EXPECT, sha256: '0'.repeat(64) };
    await expect(
      (async () => {
        for await (const line of reader.lines('offices.ndjson.gz', wrong)) {
          seen.push(line);
        }
      })(),
    ).rejects.toThrow(BundleChecksumError);
    // The hash is known only at the end: every line came before the failure.
    expect(seen).toHaveLength(LINES.length);
    await expect(
      collect(reader.lines('offices.ndjson.gz', { ...EXPECT, bytes: EXPECT.bytes + 1 })),
    ).rejects.toThrow(BundleChecksumError);
  });

  it('disk reader refuses a file outside the sample folder', async () => {
    await expect(collect(reader.lines('../../../../x', EXPECT))).rejects.toThrow(BundlePathError);
    await expect(collect(reader.lines('../../outside.ndjson.gz', EXPECT))).rejects.toThrow(
      BundlePathError,
    );
    await expect(reader.bytes('../../outside.ndjson.gz', EXPECT)).rejects.toThrow(BundlePathError);
  });

  it('a corrupt gzip is a checksum error', async () => {
    await expect(collect(reader.lines('flipped.ndjson.gz', EXPECT))).rejects.toThrow(
      BundleChecksumError,
    );
  });

  it('a missing file is a checksum error', async () => {
    await expect(collect(reader.lines('nope.ndjson.gz', EXPECT))).rejects.toThrow(
      BundleChecksumError,
    );
    await expect(reader.bytes('nope.ndjson.gz', EXPECT)).rejects.toThrow(BundleChecksumError);
  });

  it('bytes verifies the hash and reads no more than the expected size', async () => {
    expect(Buffer.from(await reader.bytes('offices.ndjson.gz', EXPECT)).equals(GZ)).toBe(true);
    await expect(
      reader.bytes('offices.ndjson.gz', { ...EXPECT, bytes: EXPECT.bytes - 1 }),
    ).rejects.toThrow(BundleChecksumError);
    await expect(
      reader.bytes('offices.ndjson.gz', { ...EXPECT, sha256: 'f'.repeat(64) }),
    ).rejects.toThrow(BundleChecksumError);
  });
});

describe('readKindManifest', () => {
  it('parses a money manifest beside the root manifest', async () => {
    const manifest = await reader.readKindManifest('kind.json');
    expect(manifest.kind).toBe('money');
    expect(manifest.files.map((file) => file.name)).toEqual(['money_scopes']);
  });

  it('refuses a manifest over 1,000,000 bytes', async () => {
    await expect(reader.readKindManifest('kind-large.json')).rejects.toThrow(
      BundleManifestTooLargeError,
    );
  });

  it('throws the schema error for a manifest of another kind, and refuses a missing one', async () => {
    await expect(reader.readKindManifest('kind-bad.json')).rejects.toMatchObject({
      name: 'ZodError',
    });
    await expect(reader.readKindManifest('nope.json')).rejects.toThrow(BundleObjectMissingError);
    await expect(reader.readKindManifest('../../outside.ndjson.gz')).rejects.toThrow(
      BundlePathError,
    );
  });
});

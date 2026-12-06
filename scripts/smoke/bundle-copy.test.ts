import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { BUNDLE_SCHEMA_VERSION, BundleManifestSchema } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copySampleWithMovedTrack, moveTrackInLine, sampleVersionAt } from './bundle-copy.ts';
import { SmokePreconditionError, sha256Hex } from './lib.ts';

// A fixture sample folder: three filing-track lines, a geometry manifest and one asset.
const TRACKS = [
  {
    source_key: 'fixture-track-a',
    track: 'nonpartisan',
    opens_on: '2027-01-04',
    closes_on: '2027-02-01',
    fee_cents: 100,
  },
  {
    source_key: 'fixture-track-b',
    track: 'nonpartisan',
    opens_on: '2027-03-01',
    closes_on: '2027-03-20',
    fee_cents: null,
  },
  {
    source_key: 'fixture-track-c',
    track: 'independent',
    opens_on: null,
    closes_on: '2027-05-01',
    fee_cents: 0,
  },
];
const GEOMETRY_VERSION = 'sample-20270101T000000Z-geometry';

let root: string;
let sampleDir: string;

async function writeSample(lines: readonly object[]): Promise<void> {
  const tracks = gzipSync(Buffer.from(lines.map((line) => JSON.stringify(line)).join('\n') + '\n'));
  await mkdir(join(sampleDir, 'full'), { recursive: true });
  await mkdir(join(sampleDir, 'geometry'), { recursive: true });
  await mkdir(join(sampleDir, 'assets', 'forms'), { recursive: true });
  await writeFile(join(sampleDir, 'full', 'filing_tracks.ndjson.gz'), tracks);
  await writeFile(join(sampleDir, 'geometry', 'manifest.json'), '{"fixture":"geometry"}\n');
  await writeFile(join(sampleDir, 'assets', 'forms', 'fixture.pdf'), '%PDF-fixture');
  const manifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version: 'sample-20270101T000000Z-full',
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: 2,
    created_at: '2027-01-01T00:00:00.000Z',
    git_sha: '0'.repeat(40),
    geometry_version: GEOMETRY_VERSION,
    tiger_vintage: null,
    states: ['NC'],
    files: [
      {
        name: 'filing_tracks',
        state: null,
        path: 'filing_tracks.ndjson.gz',
        sha256: sha256Hex(tracks),
        bytes: tracks.length,
        rows: lines.length,
      },
    ],
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
  BundleManifestSchema.parse(manifest);
  await writeFile(join(sampleDir, 'full', 'manifest.json'), JSON.stringify(manifest, null, 2));
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'smoke-bundle-copy-'));
  sampleDir = join(root, 'repo', 'sample');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const NOW = new Date('2027-01-15T09:08:07.000Z');

describe('bundle-copy', () => {
  it('names the copy by the instant', () => {
    expect(sampleVersionAt(NOW)).toBe('sample-20270115T090807Z-full');
  });

  it('moves one track and leaves the rest', async () => {
    await writeSample(TRACKS);
    const outDir = join(root, 'run', 'smoke-bundle');
    const result = await copySampleWithMovedTrack({
      sampleDir,
      outDir,
      repoRoot: join(root, 'repo'),
      move: { trackSourceKey: 'fixture-track-b', closesOn: '2027-03-25' },
      now: NOW,
    });
    expect(result.moved).toEqual(['closes_on']);
    expect(result.manifestPath).toBe(join(outDir, 'full', 'manifest.json'));

    const before = gunzipSync(await readFile(join(sampleDir, 'full', 'filing_tracks.ndjson.gz')))
      .toString('utf8')
      .split('\n');
    const copied = await readFile(join(outDir, 'full', 'filing_tracks.ndjson.gz'));
    const after = gunzipSync(copied).toString('utf8').split('\n');
    expect(after).toHaveLength(before.length);
    const differing = after.flatMap((line, i) => (line === before[i] ? [] : [i]));
    expect(differing).toEqual([1]);
    const moved = JSON.parse(after[1] ?? '{}') as Record<string, unknown>;
    expect(moved).toEqual({ ...TRACKS[1], closes_on: '2027-03-25' });
    expect(Object.keys(moved)).toEqual(Object.keys(TRACKS[1] ?? {}));

    for (const file of ['geometry/manifest.json', 'assets/forms/fixture.pdf']) {
      expect(await readFile(join(outDir, file))).toEqual(await readFile(join(sampleDir, file)));
    }
    const manifest = BundleManifestSchema.parse(
      JSON.parse(await readFile(result.manifestPath, 'utf8')),
    );
    const entry = manifest.files[0];
    expect(entry?.sha256).toBe(sha256Hex(copied));
    expect(entry?.bytes).toBe(copied.length);
    expect(entry?.rows).toBe(3);
    expect(manifest.version).toMatch(/^sample-\d{8}T\d{6}Z-full$/);
    expect(manifest.version).toBe(result.version);
    expect(manifest.created_at).toBe(NOW.toISOString());
    expect(manifest.geometry_version).toBe(GEOMETRY_VERSION);
  });

  it('clears an opening date after the new deadline', () => {
    const later = moveTrackInLine(JSON.stringify(TRACKS[1]), {
      trackSourceKey: 'fixture-track-b',
      closesOn: '2027-02-15',
    });
    expect(later?.moved).toEqual(['closes_on', 'opens_on']);
    expect(JSON.parse(later?.line ?? '{}')).toMatchObject({
      opens_on: null,
      closes_on: '2027-02-15',
    });
    const earlier = moveTrackInLine(JSON.stringify(TRACKS[0]), {
      trackSourceKey: 'fixture-track-a',
      closesOn: '2027-02-15',
    });
    expect(earlier?.moved).toEqual(['closes_on']);
    expect(JSON.parse(earlier?.line ?? '{}')).toMatchObject({ opens_on: '2027-01-04' });
    expect(
      moveTrackInLine(JSON.stringify(TRACKS[2]), {
        trackSourceKey: 'fixture-track-a',
        closesOn: '2027-02-15',
      }),
    ).toBeNull();
  });

  it('refuses what it must', async () => {
    await writeSample(TRACKS);
    const move = { trackSourceKey: 'fixture-track-b', closesOn: '2027-03-25' };
    await expect(
      copySampleWithMovedTrack({
        sampleDir,
        outDir: join(root, 'repo', 'inside'),
        repoRoot: join(root, 'repo'),
        move,
        now: NOW,
      }),
    ).rejects.toThrow(SmokePreconditionError);
    await expect(
      copySampleWithMovedTrack({
        sampleDir,
        outDir: join(root, 'run', 'none'),
        repoRoot: join(root, 'repo'),
        move: { trackSourceKey: 'fixture-track-x', closesOn: '2027-03-25' },
        now: NOW,
      }),
    ).rejects.toThrow(SmokePreconditionError);
    await writeSample([TRACKS[0], TRACKS[1], TRACKS[1]].filter((t) => t !== undefined));
    await expect(
      copySampleWithMovedTrack({
        sampleDir,
        outDir: join(root, 'run', 'two'),
        repoRoot: join(root, 'repo'),
        move,
        now: NOW,
      }),
    ).rejects.toThrow(SmokePreconditionError);
  });
});

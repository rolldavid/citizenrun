import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { multiPolygonFromWkbHex } from '../stages/base/zip-centroids.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import {
  bafZipBytes,
  fixtureAssignmentText,
  fixtureLayer,
  vtdZipBytes,
  writeFixture,
} from './__fixtures__/tiger-vtd/zz-vtd-zips.ts';
import { DatasetUnavailableError, EditionRecordSchema } from './dataset.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  BAF_ROOT,
  VTD_ROOT,
  VtdCodeSkips,
  VtdFormatError,
  bafFileName,
  ensureVtdEdition,
  readVtd,
  readVtdBlockAssignment,
  vtdFileName,
} from './tiger-vtd.ts';
import type { VtdFeature } from './tiger-vtd.ts';

const temps: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tiger-vtd-test-'));
  temps.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of temps.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function readAll(zipPath: string, skipped?: VtdCodeSkips): Promise<VtdFeature[]> {
  const out: VtdFeature[] = [];
  for await (const feature of readVtd(zipPath, skipped)) out.push(feature);
  return out;
}

describe('readVtd', () => {
  it('reads actual and pseudo districts', async () => {
    const path = await writeFixture(await tempDir(), 'tl_2020_99_vtd20.zip', await vtdZipBytes());
    const features = await readAll(path);
    expect(features.map(({ wkb, ...rest }) => ({ ...rest, shaped: wkb !== null }))).toEqual([
      {
        geoid20: '99001000001',
        name20: 'Fixture North',
        actual: true,
        countyGeoid: '99001',
        shaped: true,
      },
      {
        geoid20: '99001000002',
        name20: 'Fixture 1',
        actual: true,
        countyGeoid: '99001',
        shaped: true,
      },
      {
        geoid20: '99003000001',
        name20: 'Fixture 1',
        actual: true,
        countyGeoid: '99003',
        shaped: true,
      },
      {
        geoid20: '99003ZZZZZZ',
        name20: 'Voting Districts not defined',
        actual: false,
        countyGeoid: '99003',
        shaped: true,
      },
    ]);
    // The shape is the published square, as hex WKB.
    const first = features[0]?.wkb ?? '';
    expect(first).toMatch(/^[0-9a-f]+$/);
    const coords = multiPolygonFromWkbHex(first);
    const points = coords.flat(2);
    expect(Math.min(...points.map(([x]) => x))).toBe(0);
    expect(Math.max(...points.map(([x]) => x))).toBe(1);
    expect(Math.min(...points.map(([, y]) => y))).toBe(0);
    expect(Math.max(...points.map(([, y]) => y))).toBe(1);
  });

  it('a header change fails', async () => {
    const layer = await fixtureLayer();
    for (const feature of layer.features) {
      const { VTDI20, ...rest } = feature.properties;
      feature.properties = { ...rest, VTDI: VTDI20 ?? '' };
    }
    const path = await writeFixture(
      await tempDir(),
      'tl_2020_99_vtd20.zip',
      await vtdZipBytes(layer),
    );
    await expect(readAll(path)).rejects.toThrow(/lacks VTDI20/);
  });

  it('a VTDI20 other than A or P, or a GEOID20 outside its county, fails', async () => {
    const flagged = await fixtureLayer();
    const [first] = flagged.features;
    if (first !== undefined) first.properties['VTDI20'] = 'X';
    const dir = await tempDir();
    await expect(
      readAll(await writeFixture(dir, 'flag.zip', await vtdZipBytes(flagged))),
    ).rejects.toThrow(VtdFormatError);
    const moved = await fixtureLayer();
    const [one] = moved.features;
    if (one !== undefined) one.properties['GEOID20'] = '99005000001';
    await expect(
      readAll(await writeFixture(dir, 'moved.zip', await vtdZipBytes(moved))),
    ).rejects.toThrow(/is not its state, county and code/);
  });

  it('reads a GEOID20 whose code carries punctuation', async () => {
    const layer = await fixtureLayer();
    const [, second] = layer.features;
    if (second !== undefined) second.properties['GEOID20'] = '99001VTD-27';
    const path = await writeFixture(await tempDir(), 'dash.zip', await vtdZipBytes(layer));
    const features = await readAll(path);
    expect(features.map((feature) => feature.geoid20)).toContain('99001VTD-27');
  });

  it('counts unsupported codes while preserving other features and validation', async () => {
    const layer = await fixtureLayer();
    const [first, second] = layer.features;
    if (!first || !second) throw new Error('missing features');
    first.properties['GEOID20'] = '99001#00001';
    const dir = await tempDir();
    const skipped = new VtdCodeSkips();
    const keep = await readAll(
      await writeFixture(dir, 'skip.zip', await vtdZipBytes(layer)),
      skipped,
    );
    expect(keep.map((f) => f.geoid20)).toEqual(['99001000002', '99003000001', '99003ZZZZZZ']);
    expect(skipped.features).toBe(1);
    expect([...skipped.counties]).toEqual(['99001']);
    second.properties['GEOID20'] = '99001#00001';
    await expect(
      readAll(await writeFixture(dir, 'dup.zip', await vtdZipBytes(layer))),
    ).rejects.toThrow(/appears twice/);
    first.properties['VTDI20'] = 'X';
    await expect(
      readAll(await writeFixture(dir, 'flag.zip', await vtdZipBytes(layer))),
    ).rejects.toThrow(/VTDI20/);
  });

  it('a GEOID20 that appears twice fails', async () => {
    const layer = await fixtureLayer();
    const [, second] = layer.features;
    if (second !== undefined) second.properties['GEOID20'] = '99001000001';
    const path = await writeFixture(await tempDir(), 'twice.zip', await vtdZipBytes(layer));
    await expect(readAll(path)).rejects.toThrow(/appears twice/);
  });

  it('a zip with no shapefile is a format error', async () => {
    const path = await writeFixture(
      await tempDir(),
      'empty.zip',
      storedZip([{ name: 'readme.txt', data: Buffer.from('x') }]),
    );
    await expect(readAll(path)).rejects.toThrow(VtdFormatError);
  });
});

describe('readVtdBlockAssignment', () => {
  it('maps each block to its voting district GEOID20', async () => {
    const path = await writeFixture(await tempDir(), 'baf.zip', await bafZipBytes());
    expect([...(await readVtdBlockAssignment(path))]).toEqual([
      ['990010001001000', '99001000001'],
      ['990010001001001', '99001000001'],
      ['990010001002000', '99001000002'],
      ['990030001001000', '99003000001'],
      ['990030001001001', '99003ZZZZZZ'],
    ]);
  });

  it('reads a code with punctuation, as some states write them', async () => {
    const text = `${(await fixtureAssignmentText()).replaceAll('000002', 'VTD-27')}990010001003000|001|0/1.-N\n`;
    const path = await writeFixture(await tempDir(), 'baf.zip', await bafZipBytes(text));
    const assignment = await readVtdBlockAssignment(path);
    expect(assignment.get('990010001002000')).toBe('99001VTD-27');
    expect(assignment.get('990010001003000')).toBe('990010/1.-N');
  });

  it('a header change fails', async () => {
    const text = (await fixtureAssignmentText()).replace(
      'BLOCKID|COUNTYFP|DISTRICT',
      'BLOCKID|COUNTYFP|VTD',
    );
    const path = await writeFixture(await tempDir(), 'baf.zip', await bafZipBytes(text));
    await expect(readVtdBlockAssignment(path)).rejects.toThrow(/header/);
  });

  it('counts unsupported district codes, including short ones, by block', async () => {
    const text = (await fixtureAssignmentText())
      .replace('|000001', '|01')
      .replace('|ZZZZZZ', '|ABC#00');
    const path = await writeFixture(await tempDir(), 'skip.zip', await bafZipBytes(text));
    const skipped = new VtdCodeSkips();
    const assignments = await readVtdBlockAssignment(path, skipped);
    expect([...assignments.keys()]).toEqual([
      '990010001001001',
      '990010001002000',
      '990030001001000',
    ]);
    expect([...skipped.blocks]).toEqual(['990010001001000', '990030001001001']);
    expect([...skipped.counties]).toEqual(['99001', '99003']);
  });

  it('a row outside its county, a repeated block or a malformed row still fails', async () => {
    const base = await fixtureAssignmentText();
    const dir = await tempDir();
    for (const [name, text, message] of [
      ['county.zip', `${base}990010001003000|003|000001\n`, /is not in county/],
      ['twice.zip', `${base}990010001001000|001|000002\n`, /assigned twice/],
      ['missing.zip', base + '990010001003000|001\n', /malformed/],
      ['bad-county.zip', base + '990010001003000|003|#\n', /is not in county/],
      [
        'repeat.zip',
        base.replace('|000001', '|#') + '990010001001000|001|000001\n',
        /assigned twice/,
      ],
    ] as const) {
      const path = await writeFixture(dir, name, await bafZipBytes(text));
      await expect(readVtdBlockAssignment(path)).rejects.toThrow(message);
    }
  });

  it('a zip without the voting district member fails', async () => {
    const path = await writeFixture(
      await tempDir(),
      'nomember.zip',
      storedZip([{ name: 'BlockAssign_ST99_ZZ_CD.txt', data: Buffer.from('BLOCKID|DISTRICT\n') }]),
    );
    await expect(readVtdBlockAssignment(path)).rejects.toThrow(/0 voting district members/);
  });
});

describe('ensureVtdEdition', () => {
  const listing = (files: readonly string[]) =>
    `<html><body>${files.map((file) => `<a href="${file}">${file}</a>`).join('')}</body></html>`;

  it('downloads the listed state file and its block assignment file; an unlisted state has none', async () => {
    const vtd = await vtdZipBytes();
    const baf = await bafZipBytes();
    const files = ['tl_2020_46_vtd20.zip', 'tl_2020_46003_vtd20.zip', 'tl_2020_06_vtd20.zip'];
    const { ctx, fetcher, bucket } = scriptedRun((url) => {
      if (url === VTD_ROOT) {
        return { kind: 'body', contentType: 'text/html', body: listing(files) };
      }
      if (url === `${VTD_ROOT}tl_2020_46_vtd20.zip`) {
        return { kind: 'body', contentType: 'application/zip', body: vtd };
      }
      if (url === `${BAF_ROOT}BlockAssign_ST46_SD.zip`) {
        return { kind: 'body', contentType: 'application/zip', body: baf };
      }
      return undefined;
    });
    expect(await ensureVtdEdition(ctx, 'SD')).toEqual({
      vtdKey: 'datasets/tiger-vtd20/2020/tl_2020_46_vtd20.zip',
      assignmentKey: 'datasets/tiger-baf2020/2020/BlockAssign_ST46_SD.zip',
    });
    expect(await bucket.head('datasets/tiger-vtd20/2020/_edition.json')).not.toBeNull();
    expect(await bucket.head('datasets/tiger-baf2020/2020/_edition.json')).not.toBeNull();
    // Oregon has no VTD20 file: no download is tried, and the listing is read once per run.
    expect(await ensureVtdEdition(ctx, 'OR')).toBeNull();
    expect(fetcher.requests.map((request) => request.url)).toEqual([
      VTD_ROOT,
      `${VTD_ROOT}tl_2020_46_vtd20.zip`,
      `${BAF_ROOT}BlockAssign_ST46_SD.zip`,
    ]);
    expect(fetcher.requests.every((request) => request.req.class === 'dataset')).toBe(true);
  });

  it('an unreadable listing uses the recorded file, and with none the dataset is unavailable', async () => {
    const vtd = await vtdZipBytes();
    const baf = await bafZipBytes();
    const rejected = '<html><body>The requested URL was rejected.</body></html>';
    const { ctx, bucket } = scriptedRun((url) => {
      if (url === VTD_ROOT) return { kind: 'body', contentType: 'text/html', body: rejected };
      if (url === `${BAF_ROOT}BlockAssign_ST46_SD.zip`) {
        return { kind: 'body', contentType: 'application/zip', body: baf };
      }
      return undefined;
    });
    await expect(ensureVtdEdition(ctx, 'SD')).rejects.toBeInstanceOf(DatasetUnavailableError);
    await bucket.putBytes('datasets/tiger-vtd20/2020/tl_2020_46_vtd20.zip', vtd, 'application/zip');
    await bucket.putJson(
      'datasets/tiger-vtd20/2020/_edition.json',
      {
        dataset: 'tiger-vtd20',
        edition: '2020',
        downloaded_on: '2026-12-01',
        source_url: VTD_ROOT,
        seeded: false,
        files: [
          {
            name: 'tl_2020_46_vtd20.zip',
            url: `${VTD_ROOT}tl_2020_46_vtd20.zip`,
            sha256: 'a'.repeat(64),
            bytes: vtd.byteLength,
            etag: null,
            last_modified: null,
          },
        ],
      },
      EditionRecordSchema,
    );
    expect(await ensureVtdEdition(ctx, 'SD')).toEqual({
      vtdKey: 'datasets/tiger-vtd20/2020/tl_2020_46_vtd20.zip',
      assignmentKey: 'datasets/tiger-baf2020/2020/BlockAssign_ST46_SD.zip',
    });
  });

  it('file names carry the state FIPS code and refuse anything else', () => {
    expect(vtdFileName('46')).toBe('tl_2020_46_vtd20.zip');
    expect(bafFileName('46', 'SD')).toBe('BlockAssign_ST46_SD.zip');
    expect(() => vtdFileName('4')).toThrow(TypeError);
    expect(() => bafFileName('46', 'sd')).toThrow(TypeError);
  });
});

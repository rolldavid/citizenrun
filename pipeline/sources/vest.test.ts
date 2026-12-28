import { createHash } from 'node:crypto';
import { join } from 'node:path';
import mapshaper from 'mapshaper';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import { readDbfBytes } from './tiger.ts';
import {
  VEST_DOI,
  bodyMatches,
  dataverseMetadataUrl,
  geometryWkbHex,
  isZip,
  loadVestState,
  pickVoteFields,
  precinctId,
  vestFromFeatures,
} from './vest.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's11');

async function table(name: string): Promise<Record<string, string | number | null>[]> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return (await readDbfBytes(bytes)).map((row) => ({ ...row }));
}

function features(rows: readonly Record<string, unknown>[]) {
  return rows.map((properties) => ({ properties, geometry: null }));
}

function md5(bytes: Uint8Array | string): string {
  return createHash('md5').update(bytes).digest('hex');
}

/** Dataset metadata in the Dataverse's form, with one file. */
function metadata(file: { id: number; name: string; md5: string }) {
  return JSON.stringify({
    status: 'OK',
    data: {
      latestVersion: {
        releaseTime: '2026-10-03T05:08:35Z',
        versionNumber: 49,
        versionMinorNumber: 0,
        files: [{ dataFile: { id: file.id, filename: file.name, md5: file.md5 } }],
      },
    },
  });
}

describe('pickVoteFields', () => {
  it('the saved DC table has exactly one G20PRED and one G20PRER field', async () => {
    const rows = await table('vest-dc-2020.dbf');
    expect(pickVoteFields(Object.keys(rows[0] ?? {}))).toEqual({
      dem: 'G20PREDBID',
      rep: 'G20PRERTRU',
    });
  });

  it('a second G20PRED field fails as dem_count', async () => {
    const rows = await table('vest-renamed-fields.dbf');
    expect(pickVoteFields(Object.keys(rows[0] ?? {}))).toEqual({
      error: 'dem_count',
      found: ['G20PREDBID', 'G20PREDCPY'],
    });
    expect(vestFromFeatures(features(rows))).toEqual({
      status: 'columns',
      detail: 'dem_count:G20PREDBID,G20PREDCPY',
    });
  });

  it('a missing G20PRER field fails as rep_count', () => {
    expect(pickVoteFields(['G20PREDBID', 'G20PRELJOR'])).toEqual({
      error: 'rep_count',
      found: [],
    });
  });
});

describe('vestFromFeatures', () => {
  it('no field is read besides the two vote fields', async () => {
    const rows = await table('vest-dc-2020.dbf');
    const read = vestFromFeatures(features(rows));
    if (read.status !== 'ok') throw new Error(read.detail);
    expect(read.precincts).toHaveLength(rows.length);
    for (const precinct of read.precincts) {
      expect(Object.keys(precinct)).toEqual(['pid', 'dem', 'rep', 'wkbHex']);
    }
    const sum = (field: string) => rows.reduce((total, row) => total + Number(row[field]), 0);
    expect(read.totals).toEqual({ dem: sum('G20PREDBID'), rep: sum('G20PRERTRU') });
    expect(read.precincts[0]).toEqual({
      pid: 'p000000',
      dem: rows[0]?.['G20PREDBID'],
      rep: rows[0]?.['G20PRERTRU'],
      wkbHex: '',
    });
  });

  it('a negative or missing vote value fails the state as votes', async () => {
    const rows = await table('vest-dc-2020.dbf');
    const negative = rows.map((row, i) => (i === 3 ? { ...row, G20PREDBID: -1 } : row));
    expect(vestFromFeatures(features(negative))).toEqual({
      status: 'votes',
      detail: 'precincts=1',
    });
    const missing = negative.map((row, i) => (i === 5 ? { ...row, G20PRERTRU: null } : row));
    expect(vestFromFeatures(features(missing))).toEqual({
      status: 'votes',
      detail: 'precincts=2',
    });
    const text = rows.map((row, i) => (i === 7 ? { ...row, G20PRERTRU: 'twelve' } : row));
    expect(vestFromFeatures(features(text))).toEqual({ status: 'votes', detail: 'precincts=1' });
  });

  it('pid values are the zero-padded feature index', async () => {
    const rows = await table('vest-dc-2020.dbf');
    const read = vestFromFeatures(features(rows));
    if (read.status !== 'ok') throw new Error(read.detail);
    expect(read.precincts.map((precinct) => precinct.pid)).toEqual(
      rows.map((_, i) => `p${String(i).padStart(6, '0')}`),
    );
    expect(precinctId(143)).toBe('p000143');
  });

  it('a precinct with no shape keeps its votes; a polygon is written as a one-part MultiPolygon', () => {
    const square = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    };
    const read = vestFromFeatures([
      { properties: { G20PREDBID: 3, G20PRERTRU: 2 }, geometry: square },
      { properties: { G20PREDBID: 4, G20PRERTRU: 1 }, geometry: null },
    ]);
    if (read.status !== 'ok') throw new Error(read.detail);
    expect(read.precincts[1]?.wkbHex).toBe('');
    expect(read.totals).toEqual({ dem: 7, rep: 3 });
    const hex = read.precincts[0]?.wkbHex ?? '';
    // Little-endian MultiPolygon (type 6) holding one Polygon (type 3).
    expect(hex.slice(0, 18)).toBe('010600000001000000');
    expect(hex.slice(18, 28)).toBe('0103000000');
    expect(geometryWkbHex({ type: 'MultiPolygon', coordinates: [square.coordinates] })).toBe(hex);
  });
});

/** A zipped shapefile of two fixture precincts written by mapshaper, with its `.prj`. */
async function fixtureShapefile(withPrj = true): Promise<Buffer> {
  const square = (x0: number, x1: number) => ({
    type: 'Polygon',
    coordinates: [
      [
        [-100 + x0 * 0.01, 40],
        [-100 + x1 * 0.01, 40],
        [-100 + x1 * 0.01, 40.01],
        [-100 + x0 * 0.01, 40.01],
        [-100 + x0 * 0.01, 40],
      ],
    ],
  });
  const json = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { NAME: 'FIXTURE ONE', G20PREDFIX: 60, G20PRERFIX: 40, G20USSDFIX: 1 },
        geometry: square(0, 1),
      },
      {
        type: 'Feature',
        properties: { NAME: 'FIXTURE TWO', G20PREDFIX: 45, G20PRERFIX: 55, G20USSDFIX: 2 },
        geometry: square(1, 2),
      },
    ],
  };
  const out = await mapshaper.applyCommands('-i zz.json -proj init=wgs84 -o zz_2020.shp', {
    'zz.json': json,
  });
  return storedZip(
    Object.entries(out)
      .filter(([name]) => withPrj || !name.endsWith('.prj'))
      .map(([name, data]) => ({
        name,
        data: typeof data === 'string' ? new TextEncoder().encode(data) : data,
      })),
  );
}

describe('loadVestState', () => {
  it('reads the two vote fields and the shapes in WGS84 from the file and its .prj', async () => {
    const zip = await fixtureShapefile();
    const { ctx, bucket } = scriptedRun((url) =>
      url === dataverseMetadataUrl(VEST_DOI)
        ? {
            kind: 'body',
            contentType: 'application/json',
            body: metadata({ id: 4750435, name: 'dc_2020.zip', md5: md5(zip) }),
          }
        : url === 'https://dataverse.harvard.edu/api/access/datafile/4750435'
          ? { kind: 'body', contentType: 'application/zipped-shapefile', body: zip }
          : undefined,
    );
    const state = await loadVestState(ctx, 'DC');
    if (state.status !== 'ok') throw new Error(`${state.status}: ${state.detail}`);
    expect(state.edition).toBe('2026-10-03');
    expect(state.totals).toEqual({ dem: 105, rep: 95 });
    expect(state.precincts.map((p) => [p.pid, p.dem, p.rep])).toEqual([
      ['p000000', 60, 40],
      ['p000001', 45, 55],
    ]);
    expect(state.precincts.every((p) => p.wkbHex.startsWith('0106000000'))).toBe(true);
    expect(bucket.keys()).toContain('datasets/vest/2026-10-03/dc_2020.zip');
  });

  it('a file without a .prj fails, because its coordinates could be in any system', async () => {
    const zip = await fixtureShapefile(false);
    const { ctx } = scriptedRun((url) =>
      url === dataverseMetadataUrl(VEST_DOI)
        ? {
            kind: 'body',
            contentType: 'application/json',
            body: metadata({ id: 1, name: 'dc_2020.zip', md5: md5(zip) }),
          }
        : url === 'https://dataverse.harvard.edu/api/access/datafile/1'
          ? { kind: 'body', contentType: 'application/zip', body: zip }
          : undefined,
    );
    expect(await loadVestState(ctx, 'DC')).toEqual({ status: 'failed', detail: 'no_prj' });
  });
});

describe('the body check', () => {
  it('the body check refuses a guestbook page', () => {
    const page = '<!DOCTYPE html><html><body><form>Guestbook</form></body></html>';
    const bytes = new TextEncoder().encode(page);
    expect(isZip(bytes)).toBe(false);
    expect(bodyMatches(bytes, md5(bytes), md5(bytes), isZip)).toBe(false);
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    expect(bodyMatches(zip, md5(zip), md5('another file'), isZip)).toBe(false);
    expect(bodyMatches(zip, md5(zip), md5(zip).toUpperCase(), isZip)).toBe(true);
  });

  it('a downloaded page or a zip whose MD5 differs is needs_seed, and nothing is kept', async () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    for (const answer of [
      { contentType: 'text/html; charset=UTF-8', body: '<html><form>Guestbook</form></html>' },
      { contentType: 'application/zip', body: zip },
    ]) {
      const { ctx, bucket } = scriptedRun((url) =>
        url === dataverseMetadataUrl(VEST_DOI)
          ? {
              kind: 'body',
              contentType: 'application/json',
              body: metadata({ id: 4750435, name: 'dc_2020.zip', md5: md5('the real file') }),
            }
          : url === 'https://dataverse.harvard.edu/api/access/datafile/4750435'
            ? { kind: 'body', ...answer }
            : undefined,
      );
      const state = await loadVestState(ctx, 'DC');
      expect(state).toMatchObject({ status: 'needs_seed' });
      expect(state.status === 'needs_seed' ? state.detail : '').toMatch(
        /^not_the_file;file=dc_2020\.zip;doi=doi:10\.7910\/DVN\/K7760H;url=https:\/\/dataverse\.harvard\.edu\/api\/access\/datafile\/4750435$/,
      );
      expect(bucket.keys().filter((key) => key.endsWith('/dc_2020.zip'))).toEqual([]);
    }
  });

  it('a state with no file in the dataset is not_found', async () => {
    const { ctx } = scriptedRun((url) =>
      url === dataverseMetadataUrl(VEST_DOI)
        ? {
            kind: 'body',
            contentType: 'application/json',
            body: metadata({ id: 1, name: 'dc_2020.zip', md5: md5('x') }),
          }
        : undefined,
    );
    expect(await loadVestState(ctx, 'WA')).toEqual({
      status: 'not_found',
      detail: 'no_file:wa_2020.zip',
    });
  });

  it('metadata that cannot be read fails the state when no stored edition exists', async () => {
    const { ctx } = scriptedRun(() => ({ kind: 'challenge', status: 403 }));
    expect(await loadVestState(ctx, 'DC')).toEqual({
      status: 'failed',
      detail: 'metadata:challenge',
    });
  });

  it('falls back to a stored VEST edition when Harvard Dataverse refuses the request', async () => {
    const zip = await fixtureShapefile(true);
    const { ctx, bucket } = scriptedRun(() => ({ kind: 'challenge', status: 403 }));
    const captured = captureLogger();
    const ctxWithLog = { ...ctx, log: captured.log };
    await bucket.putBytes(
      bucketKeys.dataset('vest', '2026-10-03', 'dc_2020.zip'),
      zip,
      'application/zip',
    );
    const state = await loadVestState(ctxWithLog, 'DC');
    if (state.status !== 'ok') throw new Error(`${state.status}: ${state.detail}`);
    expect(state.edition).toBe('2026-10-03');
    expect(state.totals).toEqual({ dem: 105, rep: 95 });
    expect(
      captured.lines.some(
        (line) =>
          line.parsed['level'] === 'warn' &&
          line.parsed['event'] === 'vest.stored_edition_fallback' &&
          line.parsed['edition'] === '2026-10-03' &&
          line.parsed['state'] === 'DC',
      ),
    ).toBe(true);
  });
});

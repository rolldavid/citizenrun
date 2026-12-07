import { Readable } from 'node:stream';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { eavsRegistrations } from '../stages/s07-registration.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { EDITION_RECORD_FILE } from './dataset.ts';
import {
  EAVS_EDITIONS,
  EavsHeaderError,
  eavsAsOf,
  eavsCount,
  eavsDistrictKey,
  generalElectionDay,
  loadEavs,
  readEavsRows,
} from './eavs.ts';
import type { EavsEditionRows, EavsRow } from './eavs.ts';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const EXCERPT = join(import.meta.dirname, '__fixtures__', 'eavs', 'eavs-2024-excerpt.csv');

async function excerpt(): Promise<Uint8Array> {
  return (await readSavedSample(EXCERPT)).bytes;
}

async function rows(bytes: Uint8Array): Promise<EavsRow[]> {
  const out: EavsRow[] = [];
  for await (const row of readEavsRows(Readable.from([Buffer.from(bytes)]))) out.push(row);
  return out;
}

const [EAVS_2024, EAVS_2022] = EAVS_EDITIONS;

describe('the EAVS reader', () => {
  it('reads the excerpt of the 2024 file: codes as written, A1a and A1b as counts', async () => {
    const read = await rows(await excerpt());
    expect(read.map((row) => [row.code, row.state, row.registered, row.active])).toEqual([
      ['2600100000', 'MI', 10638, 9199],
      ['2600300000', 'MI', 7725, 6573],
      ['2500103600', 'MA', 37611, 37140],
      ['600100000', 'CA', 1096859, 960007],
      ['1714000000', 'IL', 1770744, 1498909],
      ['0200000000', 'AK', 611078, 565242],
      ['00100', 'WI', 886, 886],
      ['3800100000', 'ND', null, null],
      ['23', 'ME', null, null],
    ]);
    expect(read[0]?.name).toBe('ALCONA COUNTY');
  });

  it('a negative missing-value code, a blank or a decimal is never a count', () => {
    expect(eavsCount('-88')).toBeNull();
    expect(eavsCount('-99')).toBeNull();
    expect(eavsCount('')).toBeNull();
    expect(eavsCount('12.5')).toBeNull();
    expect(eavsCount(' 0 ')).toBe(0);
    expect(eavsCount('10638')).toBe(10638);
  });

  it('a header whose first columns differ is refused', async () => {
    const text =
      'FIPSCode,Jurisdiction_Name,State_Full,State_Abbr,A1b,A1a,A1c\r\n2600100000,X,Y,MI,1,2,3\r\n';
    await expect(rows(Buffer.from(text))).rejects.toThrow(EavsHeaderError);
  });
});

describe('eavsDistrictKey', () => {
  it('a county code maps to tiger:county and a town code to tiger:cousub', () => {
    expect(eavsDistrictKey('2600100000', '26')).toBe('tiger:county:26001');
    expect(eavsDistrictKey('2500103600', '25')).toBe('tiger:cousub:2500103600');
  });

  it('a nine-digit code is the ten-digit code without its leading zero', () => {
    expect(eavsDistrictKey('600100000', '06')).toBe('tiger:county:06001');
  });

  it('a code of another state, a statewide row, a municipal number or a short code maps to nothing', () => {
    expect(eavsDistrictKey('2600100000', '27')).toBeNull();
    expect(eavsDistrictKey('0200000000', '02')).toBeNull();
    expect(eavsDistrictKey('00100', '55')).toBeNull();
    expect(eavsDistrictKey('23', '23')).toBeNull();
    expect(eavsDistrictKey('26001A0000', '26')).toBeNull();
  });
});

describe('the date of the count', () => {
  it('is the general election day of the survey year, as question A1 asks', () => {
    expect(EAVS_2024 && eavsAsOf(EAVS_2024)).toBe('2024-11-05');
    expect(EAVS_2022 && eavsAsOf(EAVS_2022)).toBe('2022-11-08');
  });

  it('is the Tuesday after the first Monday in November', () => {
    expect(generalElectionDay(2020)).toBe('2020-11-03');
    expect(generalElectionDay(2026)).toBe('2026-11-03');
    expect(generalElectionDay(2028)).toBe('2028-11-07');
    expect(generalElectionDay(2030)).toBe('2030-11-05');
  });
});

function editionOf(read: readonly EavsRow[]): EavsEditionRows {
  const byState = new Map<string, EavsRow[]>();
  for (const row of read) byState.set(row.state, [...(byState.get(row.state) ?? []), row]);
  if (EAVS_2024 === undefined) throw new Error('no 2024 edition');
  return {
    edition: EAVS_2024,
    byState,
    dataset: { edition: '2024', downloaded_on: '2026-12-05', source_url: EAVS_2024.url },
  };
}

describe('EAVS registration rows', () => {
  it('Michigan county codes become rows dated the election day, with the row quoted', async () => {
    const counts: Record<string, number> = {};
    const out = eavsRegistrations({
      edition: editionOf(await rows(await excerpt())),
      state: 'MI',
      stateFips: '26',
      districts: new Set(['tiger:state:26', 'tiger:county:26001', 'tiger:county:26003']),
      counts,
    });
    expect(out).toEqual([
      {
        source_key: 'tiger:county:26001|2024-11-05|eavs',
        district_key: 'tiger:county:26001',
        as_of: '2024-11-05',
        registered: 10638,
        active: 9199,
        basis: 'eavs',
        source_url: EAVS_2024?.url,
        quote: 'ALCONA COUNTY: 10638 registered as of 2024-11-05',
        checked_at: '2026-12-05T00:00:00.000Z',
      },
      expect.objectContaining({ district_key: 'tiger:county:26003', registered: 7725 }),
    ]);
    expect(counts).toMatchObject({ eavs_rows: 2 });
  });

  it('a town code becomes a county subdivision row', async () => {
    const counts: Record<string, number> = {};
    const out = eavsRegistrations({
      edition: editionOf(await rows(await excerpt())),
      state: 'MA',
      stateFips: '25',
      districts: new Set(['tiger:cousub:2500103600']),
      counts,
    });
    expect(out.map((row) => [row.district_key, row.registered])).toEqual([
      ['tiger:cousub:2500103600', 37611],
    ]);
  });

  it('a missing-value count is skipped and counted, and a code stage 1 lacks is counted unmapped', async () => {
    const edition = editionOf(await rows(await excerpt()));
    const nd: Record<string, number> = {};
    expect(
      eavsRegistrations({
        edition,
        state: 'ND',
        stateFips: '38',
        districts: new Set(['tiger:county:38001']),
        counts: nd,
      }),
    ).toEqual([]);
    expect(nd).toMatchObject({ eavs_missing: 1 });
    const il: Record<string, number> = {};
    expect(
      eavsRegistrations({
        edition,
        state: 'IL',
        stateFips: '17',
        districts: new Set(['tiger:county:17031']),
        counts: il,
      }),
    ).toEqual([]);
    expect(il).toMatchObject({ eavs_unmapped: 1 });
    const wi: Record<string, number> = {};
    eavsRegistrations({ edition, state: 'WI', stateFips: '55', districts: new Set(), counts: wi });
    expect(wi).toMatchObject({ eavs_unmapped: 1 });
  });

  it('an active count above the total is left unknown', () => {
    const out = eavsRegistrations({
      edition: editionOf([
        {
          code: '2600100000',
          name: 'FIXTURE COUNTY',
          state: 'MI',
          registered: 10,
          registeredText: '10',
          active: 11,
        },
      ]),
      state: 'MI',
      stateFips: '26',
      districts: new Set(['tiger:county:26001']),
      counts: {},
    });
    expect(out[0]?.active).toBeNull();
  });
});

/** A fetcher whose download stores `body` at the part key and answers ok. */
function serving(body: Uint8Array): Fetcher {
  return {
    fetch: () => Promise.reject(new Error('no page')),
    stream: () => Promise.reject(new Error('no stream')),
    async download(req, key): Promise<FetchResult> {
      const bucket = current;
      if (bucket === null) throw new Error('no bucket');
      const written = await bucket.putBytes(key, body, 'application/zip');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/zip',
        etag: null,
        lastModified: 'Tue, 24 Feb 2026 18:11:05 GMT',
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: `cache/raw/${written.sha256}.zip`,
      };
    },
  };
}

let current: ReturnType<typeof createMemoryBucket> | null = null;

describe('loadEavs', () => {
  it('without --fetch and with no stored file every edition is unavailable', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    const read = await loadEavs(ctx, false);
    expect(read.map((edition) => ('reason' in edition ? edition.reason : 'read'))).toEqual([
      'not_fetched',
      'not_fetched',
    ]);
  });

  it('with --fetch each edition is downloaded, read from its zip and recorded', async () => {
    const bucket = createMemoryBucket();
    current = bucket;
    const csv = await excerpt();
    const zip = (member: string) => storedZip([{ name: member, data: csv }]);
    const answers = new Map(EAVS_EDITIONS.map((edition) => [edition.url, zip(edition.member)]));
    let downloads = 0;
    const fetcher: Fetcher = {
      ...serving(new Uint8Array()),
      download(req, key) {
        downloads += 1;
        const body = answers.get(req.url);
        if (body === undefined) throw new Error('an unknown URL');
        return serving(body).download(req, key);
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await loadEavs(ctx, true);
    const first = read[0];
    if (first === undefined || 'reason' in first) throw new Error('2024 was not read');
    expect(first.byState.get('MI')?.map((row) => row.code)).toEqual(['2600100000', '2600300000']);
    expect(first.dataset).toEqual({
      edition: '2024',
      downloaded_on: '2026-12-06',
      source_url: EAVS_2024?.url,
    });
    expect(
      await bucket.head(bucketKeys.dataset('eavs-2022', '2022', EAVS_2022?.file ?? '')),
    ).not.toBeNull();
    expect(
      await bucket.head(bucketKeys.dataset('eavs-2024', '2024', EDITION_RECORD_FILE)),
    ).not.toBeNull();
    // The same run reads each edition once.
    await loadEavs(ctx, true);
    expect(downloads).toBe(2);
    current = null;
  });
});

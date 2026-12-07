import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  CT_CROSSWALK,
  CtCrosswalkLayoutError,
  loadCtCrosswalk,
  readCtCrosswalk,
} from './ct-cousub-crosswalk.ts';
import { eavsDistrictKey } from './eavs.ts';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const EXCERPT = join(
  import.meta.dirname,
  '__fixtures__',
  'ct-cousub-crosswalk',
  'ct_cou_to_cousub_crosswalk-excerpt.txt',
);

async function excerpt(): Promise<Uint8Array> {
  return (await readSavedSample(EXCERPT)).bytes;
}

const body = (bytes: Uint8Array | string) => Readable.from([Buffer.from(bytes)]);

describe('readCtCrosswalk', () => {
  it('maps each town of the saved excerpt from its former-county code to its planning-region code', async () => {
    const codes = await readCtCrosswalk(body(await excerpt()));
    // Bridgeport and Easton (Fairfield County to Greater Bridgeport, 120) and Windham (Windham
    // County to Southeastern Connecticut, 180); the two rows of undefined county subdivisions and
    // the glossary give nothing.
    expect([...codes]).toEqual([
      ['0900108070', '0912008070'],
      ['0900123890', '0912023890'],
      ['0901586790', '0918086790'],
    ]);
  });

  it('a header that names other columns, or a row whose codes disagree, is refused', async () => {
    const text = Buffer.from(await excerpt()).toString('utf8');
    await expect(
      readCtCrosswalk(body(text.replace('OLD_COUSUB_GEOID', 'OLD_GEOID'))),
    ).rejects.toBeInstanceOf(CtCrosswalkLayoutError);
    await expect(
      readCtCrosswalk(body(text.replace('|0912008070|', '|0912008071|'))),
    ).rejects.toThrow(/line 6/);
    await expect(readCtCrosswalk(body(''))).rejects.toBeInstanceOf(CtCrosswalkLayoutError);
  });

  it('EAVS town codes map to the county subdivisions stage 1 writes', async () => {
    const codes = await readCtCrosswalk(body(await excerpt()));
    expect(eavsDistrictKey('0900108070', '09', codes)).toBe('tiger:cousub:0912008070');
    // The nine-digit form the file sometimes writes is padded first.
    expect(eavsDistrictKey('900108070', '09', codes)).toBe('tiger:cousub:0912008070');
    // Without the crosswalk the former-county code is read as it stands.
    expect(eavsDistrictKey('0900108070', '09')).toBe('tiger:cousub:0900108070');
    // A code the crosswalk lacks is read as it stands.
    expect(eavsDistrictKey('0900199999', '09', codes)).toBe('tiger:cousub:0900199999');
  });
});

describe('loadCtCrosswalk', () => {
  it('without --fetch and with no stored file there is none', async () => {
    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher: NO_FETCHER, now: NOW });
    expect(await loadCtCrosswalk(ctx, false)).toEqual({ reason: 'not_fetched' });
  });

  it('with --fetch the file is downloaded, read once per run and recorded', async () => {
    const bucket = createMemoryBucket();
    const bytes = await excerpt();
    let downloads = 0;
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('no page')),
      stream: () => Promise.reject(new Error('no stream')),
      async download(req, key): Promise<FetchResult> {
        downloads += 1;
        if (req.url !== CT_CROSSWALK.url) throw new Error('an unknown URL');
        const written = await bucket.putBytes(key, bytes, 'text/plain');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/plain',
          etag: null,
          lastModified: 'Mon, 11 Sep 2023 13:42:52 GMT',
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: `cache/raw/${written.sha256}.txt`,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await loadCtCrosswalk(ctx, true);
    if (!('codes' in read)) throw new Error(`not read: ${read.reason}`);
    expect(read.codes.get('0901586790')).toBe('0918086790');
    expect(read.dataset).toEqual({
      edition: '2022',
      downloaded_on: '2026-12-06',
      source_url: CT_CROSSWALK.url,
    });
    expect(await loadCtCrosswalk(ctx, true)).toBe(read);
    expect(downloads).toBe(1);
  });
});

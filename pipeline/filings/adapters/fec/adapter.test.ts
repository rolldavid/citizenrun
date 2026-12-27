import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunContext } from '../../../lib/runner.ts';
import { storedZip } from '../../../lib/zip.fixtures.ts';
import { scriptedFetcher, testContext } from '../../../sources/dataset.fixtures.ts';
import type { Answer } from '../../../sources/dataset.fixtures.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../../testing/memory-bucket.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { filingKey } from '../../filing-key.ts';
import type { PreviousSnapshot } from '../../types.ts';
import { fecParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { fecAdapter, fecCycle, fecRunChecks } from './adapter.ts';
import { cycleStartDate } from './cycle.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const NOW = '2026-06-01T09:29:00.000Z';
const CN26 = 'https://www.fec.gov/files/bulk-downloads/2026/cn26.zip';
const CCL26 = 'https://www.fec.gov/files/bulk-downloads/2026/ccl26.zip';
const CM26 = 'https://www.fec.gov/files/bulk-downloads/2026/cm26.zip';

async function fixture(name: string): Promise<Buffer> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes);
}

async function zipOf(name: string, member: string): Promise<Answer> {
  return {
    kind: 'body',
    contentType: 'application/zip',
    body: storedZip([{ name: member, data: await fixture(name) }]),
    etag: `"${member}"`,
  };
}

function runOn(
  bucket: MemoryBucket,
  script: (url: string) => Answer | undefined,
  key: string | null = null,
): { run: RunContext; urls: () => string[] } {
  const fetcher = scriptedFetcher(bucket, script);
  const ctx = testContext(bucket, fetcher, new Date(NOW));
  return {
    run: { ...ctx, env: { ...ctx.env, FEC_API_KEY: key } },
    urls: () => fetcher.requests.map((request) => request.url),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the FEC adapter', () => {
  it('declares the source: daily, with conditional requests', () => {
    expect(fecAdapter).toMatchObject({
      id: 'fec',
      state: 'US',
      class: 'single_file',
      conditional: true,
      coversLocalOffices: false,
    });
  });

  it('a fetch reads the candidate master, then the committees; without a key no OpenFEC request', async () => {
    const answers: Record<string, Answer> = {
      [CN26]: await zipOf('cn26-excerpt.txt', 'cn.txt'),
      [CCL26]: await zipOf('ccl26-excerpt.txt', 'ccl.txt'),
      [CM26]: await zipOf('cm26-excerpt.txt', 'cm.txt'),
    };
    const bucket = createMemoryBucket();
    const { run, urls } = runOn(bucket, (url) => answers[url]);
    const snapshot = await fecAdapter.fetch({ run, parse: fecParseContext, previous: null });
    expect(snapshot?.bodyKey).toBe('raw/filings/US/2026-06-01/fec/092900Z.zip');
    expect(urls()).toEqual([CN26, CCL26, CM26]);
    expect(fecRunChecks(run)).toEqual({
      committees: { status: 'written', committees: 14, added: 14 },
      openfec: { status: 'skipped', reason: 'no_key' },
    });
    const body = await bucket.getBytes(snapshot?.bodyKey ?? '');
    expect(fecAdapter.parse(body ?? new Uint8Array(), fecParseContext).rows).toHaveLength(14);
  });

  it('an unchanged candidate master is not modified and the committees still run', async () => {
    const previous: PreviousSnapshot = {
      url: CN26,
      rawKey: 'raw/filings/US/2026-05-31/fec/092900Z.zip',
      sha256: 'a'.repeat(64),
      etag: '"cn.txt"',
      lastModified: null,
      fetchedAt: '2026-05-31T09:29:00.000Z',
    };
    const answers: Record<string, Answer> = {
      [CN26]: { kind: 'not_modified', finalUrl: CN26 },
      [CCL26]: await zipOf('ccl26-excerpt.txt', 'ccl.txt'),
      [CM26]: await zipOf('cm26-excerpt.txt', 'cm.txt'),
    };
    const { run, urls } = runOn(createMemoryBucket(), (url) => answers[url]);
    expect(await fecAdapter.fetch({ run, parse: fecParseContext, previous })).toBeNull();
    expect(urls()).toEqual([CN26, CCL26, CM26]);
    expect(fecRunChecks(run)?.committees).toMatchObject({ status: 'written' });
  });

  it('a refused candidate master fails the fetch after the committees ran', async () => {
    const answers: Record<string, Answer> = {
      [CN26]: { kind: 'challenge', status: 403 },
      [CCL26]: await zipOf('ccl26-excerpt.txt', 'ccl.txt'),
      [CM26]: await zipOf('cm26-excerpt.txt', 'cm.txt'),
    };
    const { run } = runOn(createMemoryBucket(), (url) => answers[url]);
    await expect(
      fecAdapter.fetch({ run, parse: fecParseContext, previous: null }),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'challenge' });
    expect(fecRunChecks(run)).toEqual({
      committees: { status: 'written', committees: 14, added: 14 },
      openfec: { status: 'skipped', reason: 'failed' },
    });
  });

  it('with the key, OpenFEC is compared with the ids new since the previous copy', async () => {
    const bucket = createMemoryBucket();
    const excerpt = (await fixture('cn26-excerpt.txt')).toString('utf8');
    // The previous copy lacks FOUSHEE's line: one id is new today.
    const before = excerpt
      .split('\n')
      .filter((line) => !line.startsWith('H2NC06114|'))
      .join('\n');
    const previousKey = 'raw/filings/US/2026-05-31/fec/092900Z.zip';
    await bucket.putBytes(
      previousKey,
      storedZip([{ name: 'cn.txt', data: Buffer.from(before) }]),
      'application/zip',
    );
    const previous: PreviousSnapshot = {
      url: CN26,
      rawKey: previousKey,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-05-31T09:29:00.000Z',
    };
    const answers: Record<string, Answer> = {
      [CN26]: await zipOf('cn26-excerpt.txt', 'cn.txt'),
      [CCL26]: await zipOf('ccl26-excerpt.txt', 'ccl.txt'),
      [CM26]: await zipOf('cm26-excerpt.txt', 'cm.txt'),
    };
    const { run, urls } = runOn(
      bucket,
      (url) =>
        answers[url] ??
        (url.startsWith('https://api.open.fec.gov/v1/candidates/')
          ? {
              kind: 'body',
              contentType: 'application/json',
              body: JSON.stringify({ pagination: { pages: 1 }, results: [] }),
            }
          : undefined),
      'fixture-openfec-key',
    );
    await fecAdapter.fetch({ run, parse: fecParseContext, previous });
    expect(urls().filter((url) => url.startsWith('https://api.open.fec.gov/'))).toHaveLength(1);
    expect(fecRunChecks(run)?.openfec).toEqual({
      status: 'checked',
      since: '2026-05-31',
      apiCandidates: 0,
      inApiNotInFile: 0,
      inFileNotInApi: 1,
      disagreeing: 0,
    });
  });

  it('parse reads no key', async () => {
    const body = await fixture('cn26-excerpt.txt');
    vi.stubEnv('FEC_API_KEY', 'fixture-key');
    const withKey = fecAdapter.parse(body, fecParseContext);
    vi.unstubAllEnvs();
    vi.stubEnv('FEC_API_KEY', undefined);
    expect(fecAdapter.parse(body, fecParseContext)).toEqual(withKey);
  });

  it('cycle selection', () => {
    expect(fecCycle('2026-11-16')).toBe(2028);
    expect(fecCycle('2027-03-01')).toBe(2028);
    expect(fecCycle('2028-11-07')).toBe(2028);
    expect(fecCycle('2028-11-08')).toBe(2030);
    expect(fecCycle('2026-11-03')).toBe(2026);
    expect(cycleStartDate(2026)).toBe('2024-11-06');
    expect(cycleStartDate(2028)).toBe('2026-11-04');
    expect(cycleStartDate(2030)).toBe('2028-11-08');
  });

  it('filing key of one row', async () => {
    const line = (await fixture('cn26-excerpt.txt'))
      .toString('utf8')
      .split('\n')
      .find((text) => text.startsWith('H2NC06114|'));
    const [row] = fecAdapter.parse(Buffer.from(`${line ?? ''}\n`), fecParseContext).rows;
    expect(
      filingKey({
        state: 'NC',
        source: 'fec',
        electionDate: row?.row.election_date ?? '',
        officeText: row?.row.office_text ?? '',
        rawName: row?.row.name ?? '',
      }),
    ).toBe('NC|fec|2026-03-03|h|nc|04|FOUSHEE, VALERIE');
  });
});

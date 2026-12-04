import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { DAILY_CAP } from '../lib/fetch/rate.ts';
import { TestClock, makeFetcher, robotsAnswer, tempStateDir } from '../lib/fetch/test-fakes.ts';
import type { Scripted } from '../lib/fetch/test-fakes.ts';
import { createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { deletePostedFiling, fetchPostedFiling } from './posted.ts';

const NOW = '2026-12-04T12:00:00.000Z';
const COMMITTEE = 'C00000001';
const FILE = 1_000_001;
const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});
/** A made-up filing body; nobody is named in it. */
const BODY = new TextEncoder().encode('HDR\u001cFEC\u001c8.5\nF3XN\u001cC00000001\n');
const CHALLENGE = '<html><title>Just a moment...</title></html>';

beforeEach(async () => {
  await resetStorage();
});

/** A zip of `<name>` entries as the FEC's daily e-filing zips hold them. */
function efilingZip(entries: Readonly<Record<string, Uint8Array>>): Uint8Array {
  const parts: Buffer[] = [];
  const u16 = (n: number) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(n);
    return b;
  };
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n >>> 0);
    return b;
  };
  for (const [name, data] of Object.entries(entries)) {
    const body = deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    parts.push(
      u32(0x04034b50),
      u16(20),
      u16(0x0008),
      u16(8),
      u16(0),
      u16(0),
      u32(0),
      u32(0),
      u32(0),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      body,
      u32(0x08074b50),
      u32(crc32(data)),
      u32(body.length),
      u32(data.length),
    );
  }
  parts.push(u32(0x02014b50), Buffer.alloc(42));
  return new Uint8Array(Buffer.concat(parts));
}

async function context(
  bucket: DataBucket,
  page: (url: URL) => Scripted,
  stateDir?: string,
): Promise<{
  ctx: ReturnType<typeof createRunContext>;
  requests: () => string[];
  events: () => Record<string, unknown>[];
}> {
  const { log, lines } = captureLogger();
  const made = await makeFetcher({
    bucket,
    log,
    clock: new TestClock(NOW),
    handler: (_req, url) => (url.pathname === '/robots.txt' ? robotsAnswer(url) : page(url)),
    ...(stateDir === undefined ? {} : { stateDir }),
  });
  const ctx = createRunContext({
    env: ENV,
    now: new Date(NOW),
    bucket,
    fetcher: made.fetcher,
    log,
  });
  return {
    ctx,
    requests: () => made.transport.pages().map((req) => req.url),
    events: () => lines.map((line) => line.parsed),
  };
}

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('')) {
    keys.push(info.key);
  }
  return keys.sort();
}

const RAW_KEY = bucketKeys.rawFecFiling(COMMITTEE, FILE);
const POSTED = `https://docquery.fec.gov/dcdev/posted/${String(FILE)}.fec`;

describe('fetchPostedFiling', () => {
  it('a stored object is returned without a request', async () => {
    const { bucket } = await getTestBucket('data');
    await bucket.putBytes(RAW_KEY, BODY, 'application/octet-stream');
    const { ctx, requests } = await context(bucket, () => ({ status: 500 }));
    const result = await fetchPostedFiling(ctx, {
      committeeId: COMMITTEE,
      fileNumber: FILE,
      filedOn: null,
    });
    expect(result).toEqual({ kind: 'ok', bytes: BODY, via: 'stored' });
    expect(requests()).toEqual([]);
  });

  it('a 200 writes only raw/fec-filings/... and no cache/raw/ key', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx, requests } = await context(bucket, () => ({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: BODY,
    }));
    const result = await fetchPostedFiling(ctx, {
      committeeId: COMMITTEE,
      fileNumber: FILE,
      filedOn: null,
    });
    expect(result).toEqual({ kind: 'ok', bytes: BODY, via: 'posted' });
    expect(requests()).toEqual([POSTED]);
    const keys = await keysOf(bucket);
    expect(keys).toContain(RAW_KEY);
    expect(keys.some((key) => key.startsWith('cache/raw/'))).toBe(false);
    expect(keys.filter((key) => !key.startsWith('cache/robots/'))).toEqual([RAW_KEY]);
  });

  it('a 403 with a known date reads the entry from the e-filing zip of the next day', async () => {
    const { bucket } = await getTestBucket('data');
    const zip = efilingZip({
      '999.fec': new TextEncoder().encode('HDR\u001cother\n'),
      [`${String(FILE)}.fec`]: BODY,
      '1000002.fec': new TextEncoder().encode('HDR\u001cafter\n'),
    });
    const { ctx, requests } = await context(bucket, (url) => {
      if (url.hostname === 'docquery.fec.gov') {
        return { status: 403, body: CHALLENGE };
      }
      if (url.pathname.endsWith('/electronic/20261006.zip')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/zip' },
          body: zip,
          chunkSize: 97,
        };
      }
      return { status: 404, body: 'not found' };
    });
    const result = await fetchPostedFiling(ctx, {
      committeeId: COMMITTEE,
      fileNumber: FILE,
      filedOn: '2026-10-05',
    });
    expect(result).toEqual({ kind: 'ok', bytes: BODY, via: 'efiling_zip' });
    expect(requests()).toEqual([
      POSTED,
      'https://www.fec.gov/files/bulk-downloads/electronic/20261005.zip',
      'https://www.fec.gov/files/bulk-downloads/electronic/20261006.zip',
    ]);
    expect(await bucket.getBytes(RAW_KEY)).toEqual(BODY);
    expect((await keysOf(bucket)).some((key) => key.startsWith('cache/raw/'))).toBe(false);
  });

  it('a 403 with no date returns refused and the run report lists no_filing_date', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx, requests, events } = await context(bucket, () => ({
      status: 403,
      body: CHALLENGE,
    }));
    const result = await fetchPostedFiling(ctx, {
      committeeId: COMMITTEE,
      fileNumber: FILE,
      filedOn: null,
    });
    expect(result).toEqual({ kind: 'refused', host: 'docquery.fec.gov', status: 403 });
    expect(requests()).toEqual([POSTED]);
    expect(events()).toContainEqual(
      expect.objectContaining({
        event: 'money.posted_filing',
        committeeId: COMMITTEE,
        fileNumber: FILE,
        outcome: 'refused',
        fallback: 'no_filing_date',
      }),
    );
    expect(await bucket.getBytes(RAW_KEY)).toBeNull();
  });

  it('daily_cap returns deferred', async () => {
    const { bucket } = await getTestBucket('data');
    const stateDir = await tempStateDir();
    await mkdir(join(stateDir, 'counts', '2026-12-04'), { recursive: true });
    await writeFile(join(stateDir, 'counts', '2026-12-04', 'docquery.fec.gov'), String(DAILY_CAP));
    const { ctx, requests } = await context(bucket, () => ({ status: 200, body: BODY }), stateDir);
    const result = await fetchPostedFiling(ctx, {
      committeeId: COMMITTEE,
      fileNumber: FILE,
      filedOn: null,
    });
    expect(result).toEqual({ kind: 'deferred', reason: 'daily_cap' });
    expect(requests()).toEqual([]);
  });

  it('deletePostedFiling removes the object', async () => {
    const { bucket } = await getTestBucket('data');
    await bucket.putBytes(RAW_KEY, BODY, 'application/octet-stream');
    const { ctx } = await context(bucket, () => ({ status: 500 }));
    await deletePostedFiling(ctx, { committeeId: COMMITTEE, fileNumber: FILE, filedOn: null });
    expect(await bucket.getBytes(RAW_KEY)).toBeNull();
  });

  it('the report viewer URL is never requested', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx, requests } = await context(bucket, (url) =>
      url.hostname === 'docquery.fec.gov'
        ? { status: 403, body: CHALLENGE }
        : { status: 404, body: 'not found' },
    );
    await fetchPostedFiling(ctx, {
      committeeId: COMMITTEE,
      fileNumber: FILE,
      filedOn: '2026-10-05',
    });
    expect(requests().length).toBeGreaterThan(0);
    expect(requests().some((url) => url.includes('/cgi-bin/'))).toBe(false);
    await expect(
      ctx.fetcher.download(
        {
          url: `https://docquery.fec.gov/cgi-bin/forms/${COMMITTEE}/${String(FILE)}/`,
          class: 'adapter',
        },
        RAW_KEY,
      ),
    ).rejects.toThrow();
  });
});

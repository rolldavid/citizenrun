import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import {
  BILL_ETAG,
  BILL_LAST_MODIFIED,
  sourceText,
  todayFetcher,
} from '../records/__fixtures__/congress-today/zz-today.ts';
import type { Answer } from '../records/__fixtures__/congress-today/zz-today.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { SOURCE_ID, billStatusFileUrl, readBillStatus } from './govinfo-bill.ts';

const NOW = new Date('2026-12-08T12:00:00.000Z');
const URL_35 = billStatusFileUrl(119, 'hjres', 35);

function setup(answer: (url: string) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = todayFetcher(bucket, answer);
  return { bucket, fetcher, ctx: fixtureContext({ bucket, fetcher, now: NOW }) };
}

describe('readBillStatus', () => {
  it('builds the single-bill URL', () => {
    expect(URL_35).toBe(
      'https://www.govinfo.gov/bulkdata/BILLSTATUS/119/hjres/BILLSTATUS-119hjres35.xml',
    );
  });

  it('gives the saved file’s title, versions and recorded-vote actions', async () => {
    const text = await sourceText('govinfo', 'BILLSTATUS-119hjres35.xml');
    const { bucket, fetcher, ctx } = setup((url) =>
      url === URL_35 ? { body: text, contentType: 'text/xml' } : undefined,
    );
    const got = await readBillStatus(ctx, 119, 'hjres', 35);
    expect(got.kind).toBe('ok');
    if (got.kind !== 'ok') return;
    expect(got.fresh).toBe(true);
    expect(got.edition).toBe('2026-12-07');
    expect(got.status.measureKey).toBe('congress:119:hjres:35');
    expect(got.status.identifier).toBe('H.J.Res. 35');
    expect(got.status.title).toMatch(/^Providing for congressional disapproval under chapter 8/);
    expect(got.status.versions.map((version) => version.code).sort()).toEqual([
      'eh',
      'enr',
      'ih',
      'rds',
    ]);
    expect(
      got.status.recordedVotes.map((vote) => [vote.chamber, vote.congress, vote.rollNumber]),
    ).toEqual(
      expect.arrayContaining([
        ['House', 119, 52],
        ['Senate', 119, 97],
      ]),
    );
    expect(got.status.recordedVotes.every((vote) => /^\d{4}-\d{2}-\d{2}$/.test(vote.date))).toBe(
      true,
    );
    expect(fetcher.requests).toEqual([expect.objectContaining({ url: URL_35, class: 'dataset' })]);
    expect(
      await bucket.getBytes(
        bucketKeys.dataset(SOURCE_ID, '2026-12-07', 'BILLSTATUS-119hjres35.xml'),
      ),
    ).not.toBeNull();
  });

  it('asks conditionally from the stored copy and reads it on a 304', async () => {
    const text = await sourceText('govinfo', 'BILLSTATUS-119hjres35.xml');
    const { fetcher, ctx } = setup((url) =>
      url === URL_35 ? { body: text, contentType: 'text/xml' } : undefined,
    );
    await readBillStatus(ctx, 119, 'hjres', 35);
    const again = await readBillStatus(ctx, 119, 'hjres', 35);
    expect(fetcher.requests[1]?.conditional).toEqual({
      etag: BILL_ETAG,
      lastModified: BILL_LAST_MODIFIED,
    });
    expect(again.kind === 'ok' && !again.fresh && again.status.identifier).toBe('H.J.Res. 35');
  });

  it('is not_found on a 404 and unavailable on a refusal, without throwing', async () => {
    const { ctx } = setup((url) =>
      url === URL_35 ? { kind: 'challenge', status: 403 } : undefined,
    );
    expect((await readBillStatus(ctx, 119, 'hr', 9999)).kind).toBe('not_found');
    expect((await readBillStatus(ctx, 119, 'hjres', 35)).kind).toBe('unavailable');
  });

  it('is a shape error for a file of another measure', async () => {
    const other = await sourceText('govinfo', 'BILLSTATUS-119hconres64.xml');
    const { ctx } = setup((url) =>
      url === URL_35 ? { body: other, contentType: 'text/xml' } : undefined,
    );
    expect(await readBillStatus(ctx, 119, 'hjres', 35)).toEqual({
      kind: 'shape_error',
      path: 'billStatus/bill/number',
    });
  });
});

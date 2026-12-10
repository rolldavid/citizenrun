import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FetchRequest } from '../../../lib/fetch/types.ts';
import { NH_CFS_EXPORT_URL, NH_CFS_PAGE_URL } from '../../../sources/nh-cfs.ts';
import { collectContext, fakeBrowserPath, keysUnder } from './fakes.ts';
import type { FakeAnswer } from './fakes.ts';
import { collectNhCfsYear, nhCfsRecipe } from './nh-cfs.ts';
import { httpTransport } from './transport.ts';

const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'sources', '__fixtures__', 'nh-cfs');
const EXPORTS = {
  TCON: new Uint8Array(readFileSync(join(FIXTURES, 'nh-cfs-2024-TCON.csv'))),
  TEXP: new Uint8Array(readFileSync(join(FIXTURES, 'nh-cfs-2024-TEXP.csv'))),
};
const AT = '2026-12-09T20:00:00.000Z';

function bodyOf(req: FetchRequest): { filingYear: string; transactionTypeCode: 'TCON' | 'TEXP' } {
  return JSON.parse(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')) as {
    filingYear: string;
    transactionTypeCode: 'TCON' | 'TEXP';
  };
}

/** The export as the owner found it: 2022, 2025 and 2026 answer 500, the other years their CSV. */
function exportAnswer(req: FetchRequest): FakeAnswer {
  if (req.url !== NH_CFS_EXPORT_URL) {
    return { status: 200, body: '<html><body>downloads</body></html>', contentType: 'text/html' };
  }
  const body = bodyOf(req);
  if (['2022', '2025', '2026'].includes(body.filingYear)) {
    return { status: 500, body: 'error' };
  }
  return { status: 200, body: EXPORTS[body.transactionTypeCode], contentType: 'text/csv' };
}

describe('the New Hampshire export recipe', () => {
  it('stores each answered year and code as its edition, and a 500 year is a gap', async () => {
    const { ctx, bucket, fetcher, manifest, lines } = collectContext({
      now: AT,
      handler: exportAnswer,
    });
    const outcome = await nhCfsRecipe(() => Promise.resolve('http')).run(ctx);
    expect(outcome.result).toBe('saved');
    if (outcome.result !== 'saved') {
      return;
    }
    // 2016 to 2026, two codes each; 2022, 2025 and 2026 failed.
    expect(fetcher.requests).toHaveLength(22);
    for (const request of fetcher.requests) {
      expect(request.method).toBe('POST');
      expect(request.headers?.['content-type']).toBe('application/json');
    }
    expect(outcome.files).toHaveLength(16);
    expect(outcome.files.map((file) => file.key)).toContain('datasets/nh-cfs/2024-TEXP/export.csv');
    expect(await keysUnder(bucket, 'datasets/nh-cfs/2022-TCON/')).toEqual([]);
    expect((await keysUnder(bucket, 'datasets/')).filter((key) => key.includes('.part-'))).toEqual(
      [],
    );
    expect(manifest.rows).toHaveLength(16);
    expect(manifest.rows.every((row) => row.via === 'http' && row.source_id === 'nh-cfs')).toBe(
      true,
    );
    const gaps = lines.filter((line) => line.raw.includes('nh_cfs.gap'));
    expect(gaps).toHaveLength(6);
    expect(gaps.every((line) => line.raw.includes('server_error'))).toBe(true);
    // No log line carries a body or a contributor field.
    expect(lines.some((line) => line.raw.includes('Contributor'))).toBe(false);
  });

  it('a 500 year is an error and stores nothing', async () => {
    const { ctx, bucket } = collectContext({ now: AT, handler: exportAnswer });
    const outcome = await collectNhCfsYear(ctx, httpTransport(ctx.fetcher, bucket), 2025, 'TCON');
    expect(outcome).toEqual({ result: 'error', reason: 'server_error' });
    expect(await keysUnder(bucket, 'datasets/')).toEqual([]);
  });

  it('with the endpoint a browser source, calls it from the downloads page', async () => {
    const { ctx: base } = collectContext({ now: AT });
    const path = fakeBrowserPath(base.run.bucket, exportAnswer);
    const { ctx, fetcher, manifest } = collectContext({
      now: AT,
      bucket: base.run.bucket,
      browser: path,
    });
    const outcome = await nhCfsRecipe(() => Promise.resolve('browser')).run(ctx);
    expect(outcome.result).toBe('saved');
    expect(fetcher.requests).toEqual([]);
    expect(path.calls.filter((call) => call.op === 'render')).toEqual([
      { op: 'render', url: NH_CFS_PAGE_URL },
    ]);
    const downloads = path.calls.filter((call) => call.op === 'download');
    expect(downloads).toHaveLength(22);
    expect(downloads.every((call) => 'from' in call && call.from === 'page_request')).toBe(true);
    expect(downloads[0]).toMatchObject({
      method: 'POST',
      body: '{"type":"CSV","filingYear":"2016","transactionTypeCode":"TCON"}',
    });
    if (outcome.result === 'saved') {
      expect(outcome.files.every((file) => file.via === 'browser')).toBe(true);
    }
    // The browser path writes its own manifest rows.
    expect(manifest.rows).toEqual([]);
  });

  it('a challenge to the downloads page ends the run as a challenge, with no export call', async () => {
    const { ctx: base } = collectContext({ now: AT });
    const path = fakeBrowserPath(base.run.bucket, () => ({
      kind: 'challenge',
      status: 403,
      marker: 'akamai',
    }));
    const { ctx } = collectContext({ now: AT, bucket: base.run.bucket, browser: path });
    const outcome = await nhCfsRecipe(() => Promise.resolve('browser')).run(ctx);
    expect(outcome).toEqual({ result: 'challenge', host: 'cfs.sos.nh.gov', marker: 'akamai' });
    expect(path.calls).toEqual([{ op: 'render', url: NH_CFS_PAGE_URL }]);
  });

  it('a browser-local endpoint is not called outside collect-local', async () => {
    const { ctx, fetcher } = collectContext({ now: AT, handler: exportAnswer });
    const outcome = await nhCfsRecipe(() => Promise.resolve('browser-local')).run(ctx);
    expect(outcome).toEqual({ result: 'disallowed', reason: 'local_only' });
    expect(fetcher.requests).toEqual([]);
  });
});

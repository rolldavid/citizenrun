import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../../../sources/dataset.fixtures.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { F2_FEED_TYPE, F2_FEED_URL, f2Items, readF2Feed } from './rss.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');

async function feed(): Promise<{ xml: string; url: string }> {
  const { bytes, meta } = await readSavedSample(join(FIXTURES, 'rss-excerpt.xml'));
  return { xml: Buffer.from(bytes).toString('latin1'), url: meta.url };
}

describe('the Forms 2 of the feed', () => {
  it('the feed read is the one the saved sample came from', async () => {
    expect(F2_FEED_TYPE).toBe('ALL');
    expect(F2_FEED_URL).toBe((await feed()).url);
  });

  it('keeps the House and Senate Forms 2, new and amended', async () => {
    // Six items: a presidential F2N, a Form 3X and a Form 24 are left out.
    expect(f2Items((await feed()).xml)).toEqual([
      { candidateId: 'H8TX07181', fileNumber: 2050337, formType: 'F2N', filedOn: '2026-11-29' },
      { candidateId: 'S8PA00403', fileNumber: 2050454, formType: 'F2N', filedOn: '2026-11-30' },
      { candidateId: 'H8KY02031', fileNumber: 2050756, formType: 'F2A', filedOn: '2026-11-30' },
    ]);
  });

  it('reads the feed in the api class', async () => {
    const { xml } = await feed();
    const { ctx, fetcher } = scriptedRun(
      () => ({ kind: 'body', contentType: 'application/rss+xml', body: xml }),
      new Date('2026-12-01T09:29:00.000Z'),
    );
    expect(await readF2Feed(ctx)).toHaveLength(3);
    expect(
      fetcher.requests.map((request) => [request.mode, request.url, request.req.class]),
    ).toEqual([['fetch', F2_FEED_URL, 'api']]);
  });

  it('a refused feed or a page that is not the feed fails the fetch', async () => {
    for (const [answer, reason] of [
      [{ kind: 'challenge', status: 403 }, 'challenge'],
      [{ kind: 'error', status: 500, reason: 'http_status' }, 'fetch_failed'],
      [{ kind: 'body', contentType: 'text/html', body: '<html></html>' }, 'fetch_failed'],
    ] as const) {
      const { ctx } = scriptedRun(() => answer, new Date('2026-12-01T09:29:00.000Z'));
      await expect(readF2Feed(ctx)).rejects.toMatchObject({ name: 'FilingFetchError', reason });
    }
  });
});

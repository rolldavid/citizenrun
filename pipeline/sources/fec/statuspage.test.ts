import { describe, expect, it } from 'vitest';
import { fixtureText } from '../../money/bulk-test-support.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { FEC_STATUS_FEED_URL, judgeFecStatus, readFecStatus } from './statuspage.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');

describe('the FEC status (D-961: the incident feed)', () => {
  it('a feed whose incidents are all resolved or completed is operational', async () => {
    // The saved feed: 25 incidents, the latest update of each Resolved or Completed.
    expect(judgeFecStatus(await fixtureText('statuspage-history.rss'))).toEqual({
      kind: 'operational',
    });
  });

  it('an open incident naming the data refresh is an outage naming it', async () => {
    // Open: "Data refresh delayed" (Identified). Ignored: an open legal-search incident, a
    // maintenance still Scheduled, and a resolved API incident.
    expect(judgeFecStatus(await fixtureText('zz-statuspage-open.rss'))).toEqual({
      kind: 'outage',
      components: ['Data refresh delayed'],
    });
  });

  it('a body that is not the feed is unreadable', () => {
    expect(judgeFecStatus('<html><body>Just a moment...</body></html>')).toEqual({
      kind: 'unreadable',
      reason: 'invalid_feed',
    });
    expect(judgeFecStatus('{"components":[]}')).toEqual({
      kind: 'unreadable',
      reason: 'invalid_feed',
    });
  });

  it('readFecStatus reads the feed through the fetcher, and a refusal is unreadable', async () => {
    const bucket = createMemoryBucket();
    const open = fakeFetcher(bucket, {
      [FEC_STATUS_FEED_URL]: {
        body: await fixtureText('zz-statuspage-open.rss'),
        contentType: 'application/rss+xml',
      },
    });
    expect(await readFecStatus(fixtureContext({ bucket, fetcher: open, now: NOW }))).toMatchObject({
      kind: 'outage',
    });
    expect(open.requests).toEqual([
      expect.objectContaining({ url: FEC_STATUS_FEED_URL, class: 'api' }),
    ]);
    const refused = fakeFetcher(bucket, {
      [FEC_STATUS_FEED_URL]: { kind: 'disallowed', reason: 'blocked_host' },
    });
    expect(await readFecStatus(fixtureContext({ bucket, fetcher: refused, now: NOW }))).toEqual({
      kind: 'unreadable',
      reason: 'fetch_failed',
    });
    // The JSON API that robots.txt closes is never requested.
    expect([...open.requests, ...refused.requests].some((req) => req.url.includes('/api/'))).toBe(
      false,
    );
  });
});

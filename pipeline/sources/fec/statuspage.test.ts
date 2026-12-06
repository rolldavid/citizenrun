import { describe, expect, it } from 'vitest';
import { fixtureText } from '../../money/bulk-test-support.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FEC_STATUS_FEED_URL,
  FEC_STATUS_SUMMARY_URL,
  judgeFecStatus,
  judgeFecSummary,
  readFecStatus,
} from './statuspage.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');

describe('the FEC status incident feed (D-961)', () => {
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

  it('readFecStatus reads the summary first, and the feed when the summary cannot be read', async () => {
    const bucket = createMemoryBucket();
    const summary = fakeFetcher(bucket, {
      [FEC_STATUS_SUMMARY_URL]: {
        body: await fixtureText('zz-statuspage-summary-open.json'),
        contentType: 'application/json',
      },
    });
    expect(await readFecStatus(fixtureContext({ bucket, fetcher: summary, now: NOW }))).toEqual({
      kind: 'outage',
      components: ['Campaign finance data: Data refresh', 'Filing search slow'],
    });
    // The summary answered: the feed is not read.
    expect(summary.requests).toEqual([
      expect.objectContaining({ url: FEC_STATUS_SUMMARY_URL, class: 'api' }),
    ]);
    const feed = await fixtureText('zz-statuspage-open.rss');
    for (const answer of [
      { kind: 'disallowed', reason: 'blocked_host' } as const,
      { body: '<html>Just a moment...</html>', contentType: 'text/html' },
    ]) {
      const fallback = fakeFetcher(bucket, {
        [FEC_STATUS_SUMMARY_URL]: answer,
        [FEC_STATUS_FEED_URL]: { body: feed, contentType: 'application/rss+xml' },
      });
      expect(
        await readFecStatus(fixtureContext({ bucket, fetcher: fallback, now: NOW })),
      ).toMatchObject({ kind: 'outage', components: ['Data refresh delayed'] });
      expect(fallback.requests.map((req) => req.url)).toEqual([
        FEC_STATUS_SUMMARY_URL,
        FEC_STATUS_FEED_URL,
      ]);
    }
    const refused = fakeFetcher(bucket, {
      [FEC_STATUS_SUMMARY_URL]: { kind: 'disallowed', reason: 'blocked_host' },
      [FEC_STATUS_FEED_URL]: { kind: 'disallowed', reason: 'blocked_host' },
    });
    expect(await readFecStatus(fixtureContext({ bucket, fetcher: refused, now: NOW }))).toEqual({
      kind: 'unreadable',
      reason: 'fetch_failed',
    });
  });
});

describe('the FEC status summary (D-982)', () => {
  it('a summary with every component operational and no incident is operational', async () => {
    expect(judgeFecSummary(await fixtureText('zz-statuspage-summary.json'))).toEqual({
      kind: 'operational',
    });
  });

  it('names a service component that is not operational and an open incident on the API', async () => {
    // Counted: Data refresh (degraded) and an incident on the API's Filings component. Not counted:
    // Statutes (a major outage of the legal resources), an open legal-search incident, a
    // maintenance still scheduled, and one in progress that names no service.
    expect(judgeFecSummary(await fixtureText('zz-statuspage-summary-open.json'))).toEqual({
      kind: 'outage',
      components: ['Campaign finance data: Data refresh', 'Filing search slow'],
    });
  });

  it('a body that is not the summary is unreadable', () => {
    for (const body of ['<html>Just a moment...</html>', '{"components":"none"}', '[]']) {
      expect(judgeFecSummary(body)).toEqual({ kind: 'unreadable', reason: 'invalid_feed' });
    }
  });
});

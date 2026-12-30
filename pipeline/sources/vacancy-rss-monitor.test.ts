import { describe, expect, it } from 'vitest';
import {
  detectVacancySignals,
  loadVacancyMonitorInventory,
  parseVacancyFeedXml,
  probeNewspaperFeed,
  runVacancyRssMonitor,
  type FeedProbeResponse,
} from './vacancy-rss-monitor.ts';

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Sample Valley Herald</title>
    <item>
      <title>Sample City Council member Alex Rivera resigns seat</title>
      <link>https://sample-herald.example.test/news/council-resignation</link>
      <description>The Illinois city council will appoint a replacement next month.</description>
      <pubDate>Tue, 29 Dec 2026 12:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Out-of-state school board trustee appointed in Texas</title>
      <link>https://sample-herald.example.test/wire/tx-school-board</link>
      <description>A Texas school board filled a seat in Travis County, TX.</description>
      <pubDate>Tue, 29 Dec 2026 12:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Local high school basketball team wins tournament</title>
      <link>https://sample-herald.example.test/sports/hoops</link>
      <description>Community sports roundup in Illinois.</description>
      <pubDate>Tue, 29 Dec 2026 12:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

describe('free local newspaper RSS feed prober & vacancy monitor', () => {
  it('loads all 519 unique newspapers (251 working feeds + 268 candidate hosts = 427 new hosts)', () => {
    const inv = loadVacancyMonitorInventory();
    expect(inv.workingFeeds).toHaveLength(251);
    expect(inv.totalNewspapers).toBe(519);
    expect(inv.candidateHostsToProbe.length).toBeGreaterThan(200);
  });

  it('probes standard RSS paths and HTML alternate links without throwing on errors', async () => {
    const mockFetch = (url: string): Promise<FeedProbeResponse> => {
      if (url === 'https://working-paper.example.test/feed/') {
        return Promise.resolve({ status: 200, body: SAMPLE_RSS, finalUrl: url });
      }
      if (url === 'https://alt-paper.example.test/') {
        return Promise.resolve({
          status: 200,
          body: '<html><head><link rel="alternate" type="application/rss+xml" href="/custom/rss.xml"></head></html>',
        });
      }
      if (url === 'https://alt-paper.example.test/custom/rss.xml') {
        return Promise.resolve({ status: 200, body: SAMPLE_RSS, finalUrl: url });
      }
      if (url.includes('paywall-paper.example.test')) {
        return Promise.resolve({ status: 402, body: 'Payment Required' });
      }
      return Promise.resolve({ status: 404, body: 'Not Found' });
    };

    const working = await probeNewspaperFeed('working-paper.example.test', mockFetch);
    expect(working).toEqual({
      host: 'working-paper.example.test',
      status: 'working_feed',
      feedUrl: 'https://working-paper.example.test/feed/',
      itemCount: 3,
    });

    const alt = await probeNewspaperFeed('alt-paper.example.test', mockFetch);
    expect(alt.status).toBe('working_feed');

    const refused = await probeNewspaperFeed('paywall-paper.example.test', mockFetch);
    expect(refused).toEqual({
      host: 'paywall-paper.example.test',
      status: 'refused',
      httpStatus: 402,
    });

    const missing = await probeNewspaperFeed('no-feed-paper.example.test', mockFetch);
    expect(missing.status).toBe('no_feed');
  });

  it('enforces state matching, trigger-only semantics (never mutates holders directly), and deduplication', () => {
    const items = parseVacancyFeedXml(SAMPLE_RSS);
    expect(items).toHaveLength(3);

    const signals = detectVacancySignals(items, {
      host: 'sample-herald.example.test',
      states: ['IL'],
      feed_url: 'https://sample-herald.example.test/feed/',
    });
    // Keeps IL council resignation; rejects TX out-of-state wire story and sports story!
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      kind: 'trigger_official_body_check',
      changesHolderDirectly: false,
      state: 'IL',
      signalKind: 'resignation',
      feedHost: 'sample-herald.example.test',
    });
  });

  it('isolates failing, 404, malformed-XML, and throwing newspaper feeds so working feeds still emit triggers', async () => {
    const feeds = [
      {
        host: 'broken-net.example.test',
        states: ['IL'],
        feed_url: 'https://broken-net.example.test/feed/',
      },
      {
        host: 'dead-404.example.test',
        states: ['IL'],
        feed_url: 'https://dead-404.example.test/feed/',
      },
      {
        host: 'bad-html.example.test',
        states: ['IL'],
        feed_url: 'https://bad-html.example.test/feed/',
      },
      {
        host: 'good-paper.example.test',
        states: ['IL'],
        feed_url: 'https://good-paper.example.test/feed/',
      },
      {
        host: 'copy-paper.example.test',
        states: ['IL'],
        feed_url: 'https://copy-paper.example.test/feed/',
      },
    ];

    const report = await runVacancyRssMonitor(feeds, (url) => {
      if (url.includes('broken-net')) return Promise.reject(new Error('ECONNRESET'));
      if (url.includes('dead-404')) return Promise.resolve({ status: 404, body: 'Not Found' });
      if (url.includes('bad-html')) {
        return Promise.resolve({ status: 200, body: '<html>Not XML</html>' });
      }
      return Promise.resolve({ status: 200, body: SAMPLE_RSS });
    });

    expect(report.hostsAttempted).toBe(5);
    expect(report.hostsSucceeded).toBe(2);
    expect(report.hostsIsolatedErrors).toBe(3);
    // Syndicated duplicate headline across good-paper and copy-paper is deduplicated to 1 trigger!
    expect(report.triggers).toHaveLength(1);
    expect(report.triggers[0]?.changesHolderDirectly).toBe(false);
  });
});

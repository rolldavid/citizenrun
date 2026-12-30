import { Readable } from 'node:stream';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SD_CLARK_COUNTY_COURIER_MEDIA_URL,
  SD_CLARK_COUNTY_COURIER_MINUTES,
  SD_GRANT_COUNTY_REVIEW_MINUTES,
  SD_GRANT_COUNTY_REVIEW_URL,
  SOURCE_IDS,
  extractSdDirectRollCallNames,
  extractSdMinutesRollCallRows,
  parseGrantCountyReviewIndexHtml,
  readSdClarkCountyCourierMinutes,
  readSdGrantCountyReviewMinutes,
  selectNewestClarkCourierFiles,
} from './sd-weekly-minutes.ts';
import { rowCarriesContact } from './types.ts';

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const text of lines) {
    page.drawText(text, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return doc.save();
}

function makeStreamingFetcher(
  responses: ReadonlyMap<string, Buffer | Uint8Array | string>,
): Fetcher {
  return {
    fetch: () => Promise.reject(new Error('must stream transiently')),
    download: () => Promise.reject(new Error('must stream transiently')),
    async stream(req, consume) {
      const payload = responses.get(req.url);
      if (payload === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
      await consume(Readable.from([buf]), {
        status: 200,
        contentType:
          buf.subarray(0, 4).toString('ascii') === '%PDF' ? 'application/pdf' : 'text/html',
        contentLength: buf.byteLength,
        contentRange: null,
        etag: null,
        lastModified: null,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        bytes: buf.byteLength,
        aborted: false,
      };
    },
  };
}

describe('South Dakota weekly newspaper open town minutes readers', () => {
  it('enforces roll-call confirmation, strips guests/finance officers/PII, and skips paywalled or stale posts', () => {
    expect(SOURCE_IDS).toEqual([
      'sd-grant-county-review-minutes',
      'sd-clark-county-courier-minutes',
    ]);

    const openMinutes = extractSdMinutesRollCallRows({
      directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
      title: 'LaBolt Town Council Proceedings',
      body: [
        'The La Bolt Town Council regular meeting was called to order on December 7, 2026.',
        'Members present: Alice Prairie, Brian Meadow, and Carol Creek. Finance Officer Pat Staff. Guests: Dana Visitor.',
        'Contact town hall at 123 Main St or 605-555-0199 or clerk@example.invalid.',
      ].join(' '),
      county: 'Grant',
      publishedDate: '2026-12-10',
      sourceUrl: 'https://www.grantcountyreview.com/content/labolt-town-council-proceedings-15',
      readOn: '2026-12-29',
      lastElectionDate: '2026-06-02',
    });

    expect(openMinutes.skippedPaywall).toBe(false);
    expect(openMinutes.skippedStale).toBe(false);
    expect(openMinutes.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['La Bolt town', 'Alice Prairie', null],
      ['La Bolt town', 'Brian Meadow', null],
      ['La Bolt town', 'Carol Creek', null],
    ]);
    for (const row of openMinutes.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/Pat Staff|Dana Visitor|Main St|555-|example\.invalid/iu);
    }

    // Paywalled subscriber-only post is skipped cleanly
    const paywalled = extractSdMinutesRollCallRows({
      directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
      title: 'Town of Revillo Board Proceedings',
      body: 'Subscribers only: Please log in to view this article.',
      county: 'Grant',
      publishedDate: '2026-12-10',
      sourceUrl: 'https://www.grantcountyreview.com/content/town-revillo-board-proceedings-9',
      readOn: '2026-12-29',
    });
    expect(paywalled.skippedPaywall).toBe(true);
    expect(paywalled.rows).toEqual([]);

    // Pre-election Naples minutes (Feb 2026 before June 2026 vote) rejected by freshness guard
    const staleNaples = extractSdMinutesRollCallRows({
      directory: SD_CLARK_COUNTY_COURIER_MINUTES.key,
      title: 'Naples Town Board Minutes',
      body: 'Naples Town Board meeting called to order. Trustees present: David Birch, Elena Oak, Frank Pine.',
      county: 'Clark',
      publishedDate: '2026-02-18',
      sourceUrl:
        'https://www.clarkcountypublishing.com/wp-content/uploads/2.18.26-naples-town-board.png',
      readOn: '2026-12-29',
      lastElectionDate: '2026-06-02',
    });
    expect(staleNaples.skippedStale).toBe(true);
    expect(staleNaples.rows).toEqual([]);

    // Notice without roll call is rejected
    const noRollCall = extractSdMinutesRollCallRows({
      directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
      title: 'Town of Stockholm Board Proceedings',
      body: 'Town of Stockholm adopted the annual sewer rate resolution and adjourned.',
      county: 'Grant',
      publishedDate: '2026-12-10',
      sourceUrl: 'https://www.grantcountyreview.com/content/town-stockholm-board-proceedings-17',
      readOn: '2026-12-29',
    });
    expect(noRollCall.skippedNoRollCall).toBe(true);
    expect(noRollCall.rows).toEqual([]);
  });

  it('reads Grant County Review legals index and articles while skipping paywalled posts', async () => {
    const indexHtml = `
      <html><body>
        <article>
          <h2><a href="/content/labolt-town-council-proceedings-15">LaBolt Town Council Proceedings</a></h2>
          <time datetime="2026-12-10T10:00:00Z">Dec 10, 2026</time>
        </article>
        <article>
          <h2><a href="/content/town-revillo-board-proceedings-9">Town of Revillo Board Proceedings</a></h2>
          <time datetime="2026-12-10T10:00:00Z">Dec 10, 2026</time>
        </article>
        <article>
          <h2><a href="/content/town-twin-brooks-council-proceedings-17">Town of Twin Brooks Council Proceedings</a></h2>
          <time datetime="2026-12-10T10:00:00Z">Dec 10, 2026</time>
        </article>
        <article>
          <h2><a href="/content/grant-county-commissioners-minutes">Grant County Commissioners Minutes</a></h2>
          <time datetime="2026-12-10T10:00:00Z">Dec 10, 2026</time>
        </article>
      </body></html>
    `;
    const links = parseGrantCountyReviewIndexHtml(indexHtml);
    expect(links.map((l) => l.title)).toEqual([
      'LaBolt Town Council Proceedings',
      'Town of Revillo Board Proceedings',
      'Town of Twin Brooks Council Proceedings',
    ]);

    const responses = new Map<string, string>([
      [SD_GRANT_COUNTY_REVIEW_URL, indexHtml],
      [
        'https://www.grantcountyreview.com/content/labolt-town-council-proceedings-15',
        '<html><body><article><h1>LaBolt Town Council Proceedings</h1><time datetime="2026-12-10"></time><p>Meeting called to order. Members present: Alice Prairie, Brian Meadow, Carol Creek. Guests: Dana Visitor.</p></article></body></html>',
      ],
      [
        'https://www.grantcountyreview.com/content/town-revillo-board-proceedings-9',
        '<html><body><article><h1>Town of Revillo Board Proceedings</h1><time datetime="2026-12-10"></time><p>Meeting called to order. Trustees present: David Birch, Elena Oak, Frank Pine. Finance Officer Morgan Staff.</p></article></body></html>',
      ],
      [
        'https://www.grantcountyreview.com/content/town-twin-brooks-council-proceedings-17',
        '<html><body><article><h1>Town of Twin Brooks Council Proceedings</h1><time datetime="2026-12-10"></time><p>Meeting called to order. Council members present: Grace Maple, Henry Cedar, Iris Spruce.</p></article></body></html>',
      ],
    ]);

    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makeStreamingFetcher(responses),
      now: new Date('2026-12-29T12:00:00Z'),
    });

    const read = await readSdGrantCountyReviewMinutes(ctx, {
      paceMs: 0,
      lastElectionDate: '2026-06-02',
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(SD_GRANT_COUNTY_REVIEW_MINUTES.key);
      expect(read.rows).toHaveLength(9);
      const byTown = new Map<string, number>();
      for (const row of read.rows) {
        byTown.set(row.unit.name, (byTown.get(row.unit.name) ?? 0) + 1);
      }
      expect(byTown.get('La Bolt town')).toBe(3);
      expect(byTown.get('Revillo town')).toBe(3);
      expect(byTown.get('Twin Brooks town')).toBe(3);
    }
  });

  it('selects only the newest file per town from Clark County Courier WordPress media and parses PDFs', async () => {
    const mediaFeed = [
      {
        id: 1,
        date: '2026-07-20T12:00:00',
        mime_type: 'application/pdf',
        source_url:
          'https://www.clarkcountypublishing.com/wp-content/uploads/7-15-26-Garden-city-town-minutes-July.pdf',
        title: { rendered: '7-15-26 Garden City Town Minutes July' },
      },
      {
        id: 2,
        date: '2026-09-20T12:00:00',
        mime_type: 'application/pdf',
        source_url:
          'https://www.clarkcountypublishing.com/wp-content/uploads/9-16-26-Garden-city-town-minutes-September.pdf',
        title: { rendered: '9-16-26 Garden City Town Minutes September' },
      },
      {
        id: 3,
        date: '2026-02-20T12:00:00',
        mime_type: 'image/png',
        source_url:
          'https://www.clarkcountypublishing.com/wp-content/uploads/2.18.26-naples-town-board.png',
        title: { rendered: '2.18.26 Naples Town Board' },
      },
    ];

    const newest = selectNewestClarkCourierFiles(mediaFeed);
    expect(newest.map((f) => [f.townName, f.meetingDateIso])).toEqual([
      ['Garden City town', '2026-09-16'],
      ['Naples town', '2026-02-18'],
    ]);

    const gardenCityPdf = await buildSyntheticPdf([
      'Garden City Town Board Minutes - September 16, 2026',
      'Meeting called to order. Members present: Alice Prairie, Brian Meadow, Carol Creek.',
      'Finance Officer: Sam Staff. Guests: Nora Visitor.',
    ]);

    const responses = new Map<string, Buffer | Uint8Array | string>([
      [SD_CLARK_COUNTY_COURIER_MEDIA_URL, JSON.stringify(mediaFeed)],
      [
        'https://www.clarkcountypublishing.com/wp-content/uploads/9-16-26-Garden-city-town-minutes-September.pdf',
        gardenCityPdf,
      ],
      [
        'https://www.clarkcountypublishing.com/wp-content/uploads/2.18.26-naples-town-board.png',
        Buffer.from('PNG_IMAGE_PLACEHOLDER'),
      ],
    ]);

    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makeStreamingFetcher(responses),
      now: new Date('2026-12-29T12:00:00Z'),
    });

    const read = await readSdClarkCountyCourierMinutes(ctx, {
      lastElectionDate: '2026-06-02',
      ocrImage: () =>
        Promise.resolve(
          'Naples Town Board Minutes. Meeting called to order. Trustees present: Old One, Old Two, Old Three.',
        ),
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(SD_CLARK_COUNTY_COURIER_MINUTES.key);
      // Only Garden City (Sep 2026) passes the June 2026 post-election freshness guard; Naples Feb 2026 is held!
      expect(read.rows.map((r) => [r.unit.name, r.holder?.full, r.asOf])).toEqual([
        ['Garden City town', 'Alice Prairie', '2026-09-16'],
        ['Garden City town', 'Brian Meadow', '2026-09-16'],
        ['Garden City town', 'Carol Creek', '2026-09-16'],
      ]);
    }
  });

  it('stops Milbank roll calls at were present (excluding speakers and firms) and parses the following present clauses for town minutes', () => {
    const milbankBody =
      'Milbank City Council Minutes. Roll call: Council members Morgan Ellis, Jordan Rivera, Casey Brooks, Devon Park, Robin Chen, and Taylor Quinn were present. Also present: Finance Officer Pat Staff, guest speaker Avery Visitor, Prairie Valley Cheese Inc, and Northstar Builders LLC.';
    expect(extractSdDirectRollCallNames(milbankBody)).toEqual([
      'Morgan Ellis',
      'Jordan Rivera',
      'Casey Brooks',
      'Devon Park',
      'Robin Chen',
      'Taylor Quinn',
    ]);
    const milbank = extractSdMinutesRollCallRows({
      directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
      title: 'Milbank City Council Proceedings',
      body: milbankBody,
      county: 'Grant',
      publishedDate: '2026-12-16',
      sourceUrl: 'https://www.grantcountyreview.com/content/milbank-dec-2026',
      readOn: '2026-12-29',
    });
    expect(milbank.rows.map((r) => r.holder?.full)).toEqual([
      'Morgan Ellis',
      'Jordan Rivera',
      'Casey Brooks',
      'Devon Park',
      'Robin Chen',
      'Taylor Quinn',
    ]);

    const revilloBody =
      'Town of Revillo Board Proceedings. Meeting called to order with the following present: Jamie Davis, Quinn Reed, and Sam Foster. Absent: none. Finance Officer Chris Clerk also attended.';
    const revillo = extractSdMinutesRollCallRows({
      directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
      title: 'Town of Revillo Board Minutes',
      body: revilloBody,
      county: 'Grant',
      publishedDate: '2026-12-14',
      sourceUrl: 'https://www.grantcountyreview.com/content/revillo-dec-2026',
      readOn: '2026-12-29',
    });
    expect(revillo.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Revillo town', 'Jamie Davis'],
      ['Revillo town', 'Quinn Reed'],
      ['Revillo town', 'Sam Foster'],
    ]);
  });
});

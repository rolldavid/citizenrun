import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SOURCE_IDS,
  TX_TAX_RATE_HEARING_VOTES_KEY,
  TX_TAX_RATE_HEARING_VOTES_SOURCE,
  discoverTxTaxRateNoticeLinks,
  matchTaxRateVoterToBoard,
  parseTxTaxRateHearingNotice,
  readTxTaxRateHearingVotes,
} from './tx-tax-rate-hearing-votes.ts';

function makeStreamingFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  routes: Readonly<
    Record<
      string,
      { readonly status?: number; readonly contentType?: string; readonly body: string }
    >
  >,
): Fetcher {
  const base = fakeFetcher(bucket, {});
  return {
    ...base,
    async stream(req, consume) {
      const hit = routes[req.url];
      if (!hit) {
        return { kind: 'streamed', finalUrl: req.url, status: 404, bytes: 0, aborted: false };
      }
      const status = hit.status ?? 200;
      if (status === 403 || status === 429) return { kind: 'challenge', status };
      const bytes = Buffer.from(hit.body, 'utf8');
      const outcome = await consume(Readable.from([bytes]), {
        status,
        contentType: hit.contentType ?? 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
}

describe('Texas water district tax-rate hearing notice votes (DN-177)', () => {
  it('exports expected source identifiers and discovers HTML and PDF notices on shared WP directories and district sites', () => {
    expect(SOURCE_IDS).toEqual(['tx-tax-rate-hearing-votes']);
    expect(TX_TAX_RATE_HEARING_VOTES_SOURCE.key).toBe(TX_TAX_RATE_HEARING_VOTES_KEY);

    const wpHtml = `
      <div>
        <a href="/wp-content/uploads/2026/09/2026-Notice-of-Public-Hearing-on-Tax-Rate.pdf">
          2026 Notice of Public Hearing on Tax Rate
        </a>
        <a href="https://samplemud42.example.test/tax-rate-hearing-notice.html">
          Water District Notice of Public Hearing on Tax Rate
        </a>
        <a href="/contact/">Contact District</a>
      </div>
    `;

    const links = discoverTxTaxRateNoticeLinks(
      wpHtml,
      'https://districtdirectory.org/sample-mud-42/',
    );
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      format: 'pdf',
      isSharedDirectoryHost: true,
    });
    expect(links[1]).toMatchObject({
      format: 'html',
      isSharedDirectoryHost: false,
    });
  });

  it('parses statutory FOR/AGAINST/PRESENT/ABSENT votes, proposed tax rate, tax year, and enforces proposed_tax_rate + isFinalAdoption: false', () => {
    const noticeText = [
      'WATER DISTRICT NOTICE OF PUBLIC HEARING ON TAX RATE',
      'Sample Creek Municipal Utility District No. 14',
      'Published: September 12, 2026',
      'The Board of Directors proposes a 2026 tax rate of $0.4850 per $100 of taxable value.',
      'The following members of the Board voted on the proposal to consider the tax rate:',
      'FOR: Alex Mercer, Jordan Vance, Morgan Ellis',
      'AGAINST: Casey Lin',
      'PRESENT and not voting: None',
      'ABSENT: Taylor Brooks',
      'For questions contact info@example.test, call 000-555-0199, or visit 1200 Main Street, Suite 200.',
    ].join('\n');

    const knownBoard = [
      'Alex Mercer',
      'Jordan Vance',
      'Morgan Ellis',
      'Casey Lin',
      'Taylor Brooks',
    ] as const;

    const parsed = parseTxTaxRateHearingNotice(noticeText, {
      sourceUrl: 'https://districtdirectory.org/sample-creek-mud-14/tax-notice.pdf',
      knownBoardDirectors: knownBoard,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.voteKind).toBe('proposed_tax_rate');
    expect(parsed?.isFinalAdoption).toBe(false);
    expect(parsed?.taxYear).toBe(2026);
    expect(parsed?.noticeDate).toBe('2026-09-12');
    expect(parsed?.proposedTaxRate).toEqual({
      ratePer100: 0.485,
      rawText: '$0.4850 per $100',
    });
    expect(parsed?.attachedCount).toBe(5);
    expect(parsed?.unattachedCount).toBe(0);
    expect(parsed?.strippedContactCount).toBeGreaterThanOrEqual(3);
    expect(parsed?.votes.map((v) => v.canSeatNewHolder)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(parsed?.votes.find((v) => v.matchedDirector === 'Casey Lin')?.choice).toBe('against');
    expect(parsed?.votes.find((v) => v.matchedDirector === 'Taylor Brooks')?.choice).toBe('absent');
  });

  it('attaches last-name-only voters ONLY on unique surname match and NEVER seats an unknown person', () => {
    const knownBoard = [
      'Alex Mercer',
      'Jordan Vance',
      'Riley Vance', // Duplicate surname "Vance" -> must be ambiguous!
      'Casey Lin',
      'Taylor Brooks',
    ] as const;

    // Unique last name attaches cleanly.
    expect(matchTaxRateVoterToBoard('Director Mercer', 'for', knownBoard)).toEqual({
      rawName: 'Director Mercer',
      choice: 'for',
      status: 'attached',
      matchedDirector: 'Alex Mercer',
      matchMethod: 'unique_last_name',
      canSeatNewHolder: false,
    });

    // Ambiguous last name ("Vance" matches Jordan Vance and Riley Vance) stays unattached.
    expect(matchTaxRateVoterToBoard('Vance', 'for', knownBoard)).toEqual({
      rawName: 'Vance',
      choice: 'for',
      status: 'ambiguous_last_name',
      matchedDirector: null,
      matchMethod: null,
      canSeatNewHolder: false,
    });

    // Unknown last name stays unattached.
    expect(matchTaxRateVoterToBoard('Quintero', 'against', knownBoard)).toEqual({
      rawName: 'Quintero',
      choice: 'against',
      status: 'unknown_last_name',
      matchedDirector: null,
      matchMethod: null,
      canSeatNewHolder: false,
    });

    // Full name NOT on knownBoardDirectors is left unattached and NEVER seated.
    expect(matchTaxRateVoterToBoard('Morgan Ellis', 'for', knownBoard)).toEqual({
      rawName: 'Morgan Ellis',
      choice: 'for',
      status: 'not_on_board_roster',
      matchedDirector: null,
      matchMethod: null,
      canSeatNewHolder: false,
    });
  });

  it('handles small water districts identically and streams HTML/PDF notices transiently via readTxTaxRateHearingVotes', async () => {
    const bucket = createMemoryBucket();
    const wpPageUrl = 'https://sklawdistrictdata.org/pine-ridge-wcid-3/';
    const pdfNoticeUrl =
      'https://sklawdistrictdata.org/wp-content/uploads/2026/08/notice-of-public-hearing-on-tax-rate.pdf';
    const ownSiteUrl = 'https://smallwater.example.test/tax-notice/';

    const fetcher = makeStreamingFetcher(bucket, {
      [wpPageUrl]: {
        body: `<html><body><a href="${pdfNoticeUrl}">Notice of Public Hearing on Tax Rate</a></body></html>`,
      },
      [pdfNoticeUrl]: {
        contentType: 'application/pdf',
        body: '%PDF-1.7 mock',
      },
      [ownSiteUrl]: {
        body: `
          <html><body>
            <h1>Small Creek Fresh Water Supply District No. 1</h1>
            <p>Notice of Public Hearing on Tax Rate — August 28, 2026</p>
            <p>Proposed Tax Rate: $0.3200 per $100 for the 2026 tax year.</p>
            <p>FOR: Mercer, Brooks</p>
            <p>AGAINST: Lin</p>
            <p>PRESENT and not voting: None</p>
            <p>ABSENT: None</p>
          </body></html>
        `,
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });

    const res = await readTxTaxRateHearingVotes(
      ctx,
      [
        {
          districtName: 'Pine Ridge WCID No. 3',
          pageUrl: wpPageUrl,
          knownBoardDirectors: ['Alex Mercer', 'Jordan Vance', 'Morgan Ellis'],
        },
        {
          districtName: 'Small Creek FWSD No. 1',
          pageUrl: ownSiteUrl,
          isDirectNoticeUrl: true,
          knownBoardDirectors: ['Alex Mercer', 'Casey Lin', 'Taylor Brooks'],
        },
      ],
      {
        extractPdfText: () =>
          Promise.resolve(
            [
              'WATER DISTRICT NOTICE OF PUBLIC HEARING ON TAX RATE',
              'Pine Ridge Water Control and Improvement District No. 3',
              'Proposed Tax Rate: $0.6100 per $100 for the 2026 tax year',
              'FOR: Alex Mercer, Jordan Vance',
              'AGAINST: None',
              'PRESENT and not voting: Morgan Ellis',
              'ABSENT: None',
            ].join('\n'),
          ),
      },
    );

    expect(res.directory).toBe(TX_TAX_RATE_HEARING_VOTES_KEY);
    expect(res.discoveredLinks).toBe(1);
    expect(res.notices).toHaveLength(2);
    expect(res.notices.map((n) => [n.voteKind, n.isFinalAdoption])).toEqual([
      ['proposed_tax_rate', false],
      ['proposed_tax_rate', false],
    ]);
    expect(res.notices[0]?.votes.find((v) => v.matchedDirector === 'Morgan Ellis')?.choice).toBe(
      'present_not_voting',
    );
    // Small 3-member water district with last-name-only notice attaches all 3 uniquely.
    expect(res.notices[1]?.attachedCount).toBe(3);
    expect(res.notices[1]?.votes.every((v) => v.matchMethod === 'unique_last_name')).toBe(true);
  });
});

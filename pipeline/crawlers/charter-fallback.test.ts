import { describe, expect, it } from 'vitest';
import {
  isBlockedLegalPublisherHost,
  isOfficialBulkStatuteHost,
  parseWaybackCdxRows,
  rankCharterCandidates,
  waybackCdxUrl,
} from './charter-fallback.ts';

describe('charter and code retrieval fallback helpers', () => {
  it('identifies WAF- and terms-blocked commercial legal publishers', () => {
    expect(isBlockedLegalPublisherHost('https://library.municode.com/oh/akron')).toBe(true);
    expect(isBlockedLegalPublisherHost('https://codelibrary.amlegal.com/codes/toledo/latest')).toBe(
      true,
    );
    expect(isBlockedLegalPublisherHost('https://ecode360.com/12345')).toBe(true);
    expect(isBlockedLegalPublisherHost('https://advance.lexis.com/')).toBe(true);
    expect(isBlockedLegalPublisherHost('www.lexisnexis.com')).toBe(true);
    expect(isBlockedLegalPublisherHost('https://toledo.oh.gov/government/city-council')).toBe(
      false,
    );
    expect(isBlockedLegalPublisherHost('https://code.wvlegislature.gov/7-7-3/')).toBe(false);
  });

  it('recognises official state bulk statute hosts', () => {
    expect(isOfficialBulkStatuteHost('https://downloads.leginfo.legislature.ca.gov/')).toBe(true);
    expect(isOfficialBulkStatuteHost('https://code.wvlegislature.gov/7-7-3/')).toBe(true);
    expect(isOfficialBulkStatuteHost('https://example.test/statutes')).toBe(false);
  });

  it('ranks direct official .gov charter PDFs and state bulk archives above commercial publishers', () => {
    const ranked = rankCharterCandidates(
      [
        {
          url: 'https://codelibrary.amlegal.com/codes/example/latest/charter',
          label: 'City Charter (American Legal)',
        },
        {
          url: 'https://example.gov/government/city-charter',
          label: 'City Charter overview',
        },
        {
          url: 'https://cdn.example.gov/uploads/city-charter-2025.pdf',
          label: 'Download City Charter PDF',
        },
        {
          url: 'https://code.wvlegislature.gov/7-7-3/',
          label: 'State Code',
        },
        {
          url: 'https://example.gov/parks',
          label: 'City Parks',
        },
      ],
      'example.gov',
    );
    expect(ranked.map((item) => [item.kind, item.url])).toEqual([
      ['official_pdf', 'https://cdn.example.gov/uploads/city-charter-2025.pdf'],
      ['official_bulk_statute', 'https://code.wvlegislature.gov/7-7-3/'],
      ['official_html', 'https://example.gov/government/city-charter'],
      ['other', 'https://example.gov/parks'],
      ['blocked_publisher', 'https://codelibrary.amlegal.com/codes/example/latest/charter'],
    ]);
  });

  it('builds Wayback CDX URLs and parses valid JSON captures while rejecting error HTML', () => {
    const cdx = new URL(
      waybackCdxUrl('https://example.gov/charter.pdf', { limit: 5, fromYear: 2024 }),
    );
    expect(cdx.hostname).toBe('web.archive.org');
    expect(cdx.searchParams.get('filter')).toBe('statuscode:200');
    expect(cdx.searchParams.get('collapse')).toBe('digest');
    expect(cdx.searchParams.get('from')).toBe('20240101');
    expect(cdx.searchParams.get('limit')).toBe('5');

    const payload = JSON.stringify([
      ['timestamp', 'original', 'mimetype', 'statuscode', 'digest'],
      ['20250601120000', 'https://example.gov/charter.pdf', 'application/pdf', '200', 'AAA111'],
      ['20260815093000', 'https://example.gov/charter.pdf', 'application/pdf', '200', 'BBB222'],
      ['20260901000000', 'https://example.gov/charter.pdf', 'text/html', '403', 'CCC333'],
    ]);
    const captures = parseWaybackCdxRows(payload);
    expect(captures).toEqual([
      {
        timestamp: '20260815093000',
        originalUrl: 'https://example.gov/charter.pdf',
        archiveUrl: 'https://web.archive.org/web/20260815093000id_/https://example.gov/charter.pdf',
        mimeType: 'application/pdf',
        digest: 'BBB222',
      },
      {
        timestamp: '20250601120000',
        originalUrl: 'https://example.gov/charter.pdf',
        archiveUrl: 'https://web.archive.org/web/20250601120000id_/https://example.gov/charter.pdf',
        mimeType: 'application/pdf',
        digest: 'AAA111',
      },
    ]);

    expect(parseWaybackCdxRows('<html><title>Temporarily Offline</title></html>')).toBeNull();
    expect(parseWaybackCdxRows('[]')).toEqual([]);
  });
});

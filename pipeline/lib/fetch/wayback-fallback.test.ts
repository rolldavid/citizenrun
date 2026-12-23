import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from './types.ts';
import {
  buildWaybackCdxUrl,
  buildWaybackRawUrl,
  fetchArchivedFallback,
  parseCdxCaptures,
  parseCdxResponse,
  waybackTimestampToIso,
} from './wayback-fallback.ts';
import type { WaybackHttpResponse } from './wayback-fallback.ts';

function jsonBytes(value: unknown): Uint8Array {
  return new Uint8Array(Buffer.from(JSON.stringify(value), 'utf8'));
}

describe('buildWaybackCdxUrl & buildWaybackRawUrl', () => {
  it('builds exact-URL CDX query filtered to HTTP 200 captures with optional bounds', () => {
    const url = buildWaybackCdxUrl('https://www.ohiosos.gov/elections/candidates/', {
      from: '2026-01-01T00:00:00Z',
      to: '20261231235959',
      limit: -10,
      collapse: 'digest',
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://web.archive.org/cdx/search/cdx');
    expect(parsed.searchParams.get('url')).toBe('https://www.ohiosos.gov/elections/candidates/');
    expect(parsed.searchParams.get('matchType')).toBe('exact');
    expect(parsed.searchParams.get('output')).toBe('json');
    expect(parsed.searchParams.get('filter')).toBe('statuscode:200');
    expect(parsed.searchParams.get('from')).toBe('20260101000000');
    expect(parsed.searchParams.get('to')).toBe('20261231235959');
    expect(parsed.searchParams.get('limit')).toBe('-10');
    expect(parsed.searchParams.get('collapse')).toBe('digest');
  });

  it('builds raw id_ archive capture URLs and rejects invalid timestamps or URLs', () => {
    expect(
      buildWaybackRawUrl(
        '20261114075358',
        'https://mm.nh.gov/files/uploads/sos/docs/2026-ge-candidate-list.pdf',
      ),
    ).toBe(
      'https://web.archive.org/web/20261114075358id_/https://mm.nh.gov/files/uploads/sos/docs/2026-ge-candidate-list.pdf',
    );
    expect(waybackTimestampToIso('20261114075358')).toBe('2026-11-14T07:53:58.000Z');
    expect(waybackTimestampToIso('20261399000000')).toBeNull();
    expect(() => buildWaybackRawUrl('2026', 'https://example.gov/file.pdf')).toThrow(RangeError);
    expect(() => buildWaybackRawUrl('20261114075358', 'ftp://example.gov/file.pdf')).toThrow(
      RangeError,
    );
  });
});

describe('parseCdxResponse & parseCdxCaptures', () => {
  it('selects the newest HTTP 200 capture and skips 403, 404, 503, and redirect captures', () => {
    const cdxJson = [
      ['timestamp', 'original', 'statuscode', 'mimetype', 'digest'],
      [
        '20260424160219',
        'https://www.ohiosos.gov/elections/candidates/',
        '200',
        'text/html',
        'AAA',
      ],
      [
        '20261101120000',
        'https://www.ohiosos.gov/elections/candidates/',
        '403',
        'text/html',
        'BBB',
      ],
      [
        '20261015093000',
        'https://www.ohiosos.gov/elections/candidates/',
        '503',
        'text/html',
        'CCC',
      ],
      [
        '20260801081500',
        'https://www.ohiosos.gov/elections/candidates/',
        '200',
        'text/html',
        'DDD',
      ],
      [
        '20261201000000',
        'https://www.ohiosos.gov/elections/candidates/',
        '404',
        'text/html',
        'EEE',
      ],
      [
        '20260905140000',
        'https://www.ohiosos.gov/elections/candidates/',
        '302',
        'text/html',
        'FFF',
      ],
    ];

    const newest = parseCdxResponse(cdxJson);
    expect(newest).not.toBeNull();
    expect(newest?.timestamp).toBe('20260801081500');
    expect(newest?.capturedAt).toBe('2026-08-01T08:15:00.000Z');
    expect(newest?.archiveUrl).toBe(
      'https://web.archive.org/web/20260801081500id_/https://www.ohiosos.gov/elections/candidates/',
    );

    const all = parseCdxCaptures(cdxJson);
    expect(all.map((c) => c.timestamp)).toEqual(['20260801081500', '20260424160219']);
  });

  it('returns null when no HTTP 200 captures exist or payload is malformed', () => {
    expect(parseCdxResponse([])).toBeNull();
    expect(parseCdxResponse({ bad: true })).toBeNull();
    expect(
      parseCdxResponse([
        ['timestamp', 'original', 'statuscode'],
        ['20261101120000', 'https://example.gov/', '403'],
        ['20261201120000', 'https://example.gov/', '503'],
      ]),
    ).toBeNull();
  });
});

describe('fetchArchivedFallback', () => {
  it('fetches and validates a raw PDF capture with explicit archive provenance', async () => {
    const targetUrl = 'https://mm.nh.gov/files/uploads/sos/docs/2026-ge-candidate-list.pdf';
    const pdfBytes = new Uint8Array(
      Buffer.from('%PDF-1.5\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'latin1'),
    );
    const cdxUrl = buildWaybackCdxUrl(targetUrl);
    const rawUrl = buildWaybackRawUrl('20261114075358', targetUrl);

    const responses = new Map<string, WaybackHttpResponse>([
      [
        cdxUrl,
        {
          status: 200,
          bytes: jsonBytes([
            ['timestamp', 'original', 'statuscode', 'mimetype', 'digest'],
            ['20261114075358', targetUrl, '200', 'application/pdf', 'HASH1'],
          ]),
        },
      ],
      [rawUrl, { status: 200, bytes: pdfBytes, contentType: 'application/pdf' }],
    ]);

    const result = await fetchArchivedFallback(targetUrl, {
      expectedKind: 'pdf',
      fetchRaw: async (url) => {
        await Promise.resolve();
        return responses.get(url) ?? { status: 404, bytes: new Uint8Array(0) };
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.provenance).toBe('archive');
      expect(result.capturedAt).toBe('2026-11-14T07:53:58.000Z');
      expect(result.archiveUrl).toBe(rawUrl);
      expect(result.originalUrl).toBe(targetUrl);
      expect(result.sha256).toMatch(/^[0-9a-f]{64}$/u);
      expect(result.bytes).toEqual(pdfBytes);
      expect(result.wasGzipped).toBe(false);
    }
  });

  it('transparently gunzips gzip-compressed archived HTML and enforces page identity', async () => {
    const targetUrl = 'https://www.sos.nh.gov/elections/voters';
    const rawHtml =
      '<!doctype html><html><head><title>Voters | NH Secretary of State</title><link rel="canonical" href="https://www.sos.nh.gov/elections/voters"/></head><body><h1>Register to Vote</h1></body></html>';
    const gzipped = new Uint8Array(gzipSync(Buffer.from(rawHtml, 'utf8')));
    const cdxUrl = buildWaybackCdxUrl(targetUrl);
    const rawUrl = buildWaybackRawUrl('20261010120000', targetUrl);

    const result = await fetchArchivedFallback(targetUrl, {
      expectedKind: 'html',
      validation: {
        identity: {
          titleIncludes: ['Voters'],
          canonicalHost: 'sos.nh.gov',
          requiredTokens: ['Register to Vote'],
        },
      },
      fetchRaw: async (url) => {
        await Promise.resolve();
        if (url === cdxUrl) {
          return {
            status: 200,
            bytes: jsonBytes([
              ['timestamp', 'original', 'statuscode', 'mimetype', 'digest'],
              ['20261010120000', targetUrl, '200', 'text/html', 'GZIP1'],
            ]),
          };
        }
        if (url === rawUrl) {
          // Deliberately omit Content-Encoding header to test magic-byte gzip detection
          return { status: 200, bytes: gzipped, contentType: 'text/html' };
        }
        return { status: 404, bytes: new Uint8Array(0) };
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.wasGzipped).toBe(true);
      expect(Buffer.from(result.bytes).toString('utf8')).toBe(rawHtml);
      expect(result.provenance).toBe('archive');
    }
  });

  it('rejects an archived Cloudflare challenge page and falls back to the next valid 200 capture', async () => {
    const targetUrl = 'https://www.ohiosos.gov/elections/candidates/';
    const cdxUrl = buildWaybackCdxUrl(targetUrl);
    const newerBlockedUrl = buildWaybackRawUrl('20261115100000', targetUrl);
    const olderValidUrl = buildWaybackRawUrl('20260424160219', targetUrl);

    const archivedCloudflare = new Uint8Array(
      Buffer.from(
        '<!doctype html><html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/h/g"></script></body></html>',
        'utf8',
      ),
    );
    const validCandidatesHtml = new Uint8Array(
      Buffer.from(
        '<!doctype html><html><head><title>Candidates - Ohio SOS</title></head><body><a href="/guide.pdf">Candidate Requirement Guide</a></body></html>',
        'utf8',
      ),
    );

    const result = await fetchArchivedFallback(targetUrl, {
      expectedKind: 'html',
      fetchRaw: async (url) => {
        await Promise.resolve();
        if (url === cdxUrl) {
          return {
            status: 200,
            bytes: jsonBytes([
              ['timestamp', 'original', 'statuscode', 'mimetype', 'digest'],
              ['20261115100000', targetUrl, '200', 'text/html', 'CF1'],
              ['20260424160219', targetUrl, '200', 'text/html', 'OK1'],
            ]),
          };
        }
        if (url === newerBlockedUrl) {
          return { status: 200, bytes: archivedCloudflare, contentType: 'text/html' };
        }
        if (url === olderValidUrl) {
          return { status: 200, bytes: validCandidatesHtml, contentType: 'text/html' };
        }
        return { status: 404, bytes: new Uint8Array(0) };
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.timestamp).toBe('20260424160219');
      expect(result.archiveUrl).toBe(olderValidUrl);
      expect(result.rejectedAttempts).toHaveLength(1);
      expect(result.rejectedAttempts[0]?.blockKind).toBe('cloudflare');
    }
  });

  it('fails with all_captures_rejected when every archived 200 capture is an Akamai block page', async () => {
    const targetUrl =
      'https://www.sos.nh.gov/elections/voters/register-vote/names-on-checklist-history';
    const cdxUrl = buildWaybackCdxUrl(targetUrl);
    const rawUrl = buildWaybackRawUrl('20260901000000', targetUrl);
    const akamaiBody = new Uint8Array(
      Buffer.from(
        '<html><head><title>Access Denied</title></head><body>Access Denied Reference #18.deadbeef</body></html>',
        'utf8',
      ),
    );

    const result = await fetchArchivedFallback(targetUrl, {
      expectedKind: 'html',
      fetchRaw: async (url) => {
        await Promise.resolve();
        if (url === cdxUrl) {
          return {
            status: 200,
            bytes: jsonBytes([
              ['timestamp', 'original', 'statuscode'],
              ['20260901000000', targetUrl, '200'],
            ]),
          };
        }
        return { status: 200, bytes: akamaiBody, contentType: 'text/html' };
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('all_captures_rejected');
      expect(result.rejectedAttempts).toHaveLength(1);
      expect(result.rejectedAttempts[0]?.archiveUrl).toBe(rawUrl);
      expect(result.rejectedAttempts[0]?.blockKind).toBe('akamai');
    }
  });

  it('handles CDX unavailability, invalid CDX JSON, and Fetcher.stream integration', async () => {
    const targetUrl = 'https://sos.tn.gov/elections/calendar';
    const cdx503 = await fetchArchivedFallback(targetUrl, {
      expectedKind: 'html',
      fetchRaw: async () => {
        await Promise.resolve();
        return { status: 503, bytes: new Uint8Array(0) };
      },
    });
    expect(cdx503.ok).toBe(false);
    if (!cdx503.ok) {
      expect(cdx503.reason).toBe('cdx_unavailable');
    }

    const cdxUrl = buildWaybackCdxUrl(targetUrl);
    const rawUrl = buildWaybackRawUrl('20261122083315', targetUrl);
    const htmlBytes = Buffer.from(
      '<!doctype html><html><head><title>2026 Election Calendar</title></head><body><table><tr><td>Aug 6, 2026</td></tr></table></body></html>',
      'utf8',
    );
    const cdxPayload = Buffer.from(
      JSON.stringify([
        ['timestamp', 'original', 'statuscode', 'mimetype'],
        ['20261122083315', targetUrl, '200', 'text/html'],
      ]),
      'utf8',
    );

    const fakeFetcher: Pick<Fetcher, 'stream'> = {
      async stream(req, consume) {
        const bodyBuf = req.url === cdxUrl ? cdxPayload : req.url === rawUrl ? htmlBytes : null;
        if (bodyBuf === null) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const decision = await consume(Readable.from([bodyBuf]), {
          status: 200,
          contentType: req.url === cdxUrl ? 'application/json' : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bodyBuf.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bodyBuf.byteLength,
          aborted: decision === 'abort',
        };
      },
    };

    const viaFetcher = await fetchArchivedFallback(targetUrl, {
      expectedKind: 'html',
      fetcher: fakeFetcher,
    });
    expect(viaFetcher.ok).toBe(true);
    if (viaFetcher.ok) {
      expect(viaFetcher.timestamp).toBe('20261122083315');
      expect(viaFetcher.provenance).toBe('archive');
    }
  });
});

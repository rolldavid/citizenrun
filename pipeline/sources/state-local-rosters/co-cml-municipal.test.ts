import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CO_CML_MEMBERSHIP_URL,
  CO_CML_MUNICIPAL,
  findCmlDirectoryPdfUrl,
  parseCmlDirectoryPages,
  readCoCmlMunicipal,
} from './co-cml-municipal.ts';
import type { PdfItem } from './va.ts';

function lineItem(str: string, y: number, x = 40): PdfItem {
  return { str, x, y, width: str.length * 5 };
}

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<Record<string, { readonly body: Uint8Array | string } | 'challenge'>>,
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      const ans = responses[req.url];
      if (ans === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      if (ans === 'challenge') return { kind: 'challenge', status: 403 };
      const bytes = typeof ans.body === 'string' ? new TextEncoder().encode(ans.body) : ans.body;
      const result = await consumer(Readable.from([bytes]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.byteLength,
        aborted: result === 'abort',
      };
    },
  };
}

const SAMPLE_MEMBERSHIP_HTML = `<!doctype html>
<html>
<body>
  <a href="/docs/default-source/default-document-library/cml-2026-municipal-directory.pdf">Download 2026 Municipal Directory (PDF)</a>
</body>
</html>`;

const SAMPLE_PDF_PAGES: PdfItem[][] = [
  // Cover page
  [
    lineItem('Colorado Municipal League', 740),
    lineItem('2026 Municipal Directory', 720),
    lineItem('Published May 7, 2026', 700),
  ],
  // Election schedule page
  [
    lineItem('Municipal Election Schedule', 740),
    lineItem('Salida April 7, 2026', 710),
    lineItem('Nederland April 7, 2026', 690),
    lineItem('Boulder November 3, 2026', 670),
  ],
  // Directory listings
  [
    lineItem('City of Salida', 740),
    lineItem('County: Chaffee County', 725),
    lineItem('448 E First St, Salida, CO 81201 | 719-539-4555 | clerk@cityofsalida.com', 710),
    lineItem('Mayor: Dan Shore', 690),
    lineItem('Mayor Pro Tem: Harald Kasper', 675),
    lineItem('Councilmember: Dominique Naccarato', 660),
    lineItem('Councilmember: Justin Critelli', 645),
    lineItem('City Manager: Christy Doon', 630),
    lineItem('Planning Commission: Greg Follet', 615),
    lineItem('Town of Nederland', 580),
    lineItem('County: Boulder', 565),
    lineItem('Mayor: Billy Giblin', 550),
    lineItem('Mayor Pro Tem: Nichole Sterling', 535),
    lineItem('Town Trustee: Tania Corvalan', 520),
    lineItem('Town Trustee: Riley McAllister', 505),
    lineItem('Town Clerk: Macy Caligaris', 490),
    lineItem('City of Boulder', 450),
    lineItem('County: Boulder', 435),
    lineItem('Mayor: Aaron Brockett', 420),
    lineItem('Councilmember: Lauren Folkerts', 405),
  ],
];

describe('Colorado Municipal League directory reader', () => {
  it('discovers the current Municipal Directory PDF URL from the membership page', () => {
    expect(findCmlDirectoryPdfUrl(SAMPLE_MEMBERSHIP_HTML)).toBe(
      'https://www.cml.org/docs/default-source/default-document-library/cml-2026-municipal-directory.pdf',
    );
  });

  it('parses Mayors, Councilmembers, Trustees, and Mayor Pro Tem while holding post-edition election cities and dropping staff/PII', () => {
    const parsed = parseCmlDirectoryPages(SAMPLE_PDF_PAGES, {
      sourceUrl:
        'https://www.cml.org/docs/default-source/default-document-library/cml-2026-municipal-directory.pdf',
      readOn: '2026-12-24',
    });

    const summary = parsed.rows.map((r) => [
      r.unit.kind,
      r.unit.name,
      r.officeTitle,
      r.holder?.full,
      r.role,
      r.asOf,
      r.electionMonth,
    ]);

    expect(summary).toEqual([
      ['city', 'Salida', 'Mayor', 'Dan Shore', null, '2026-05-07', 4],
      ['city', 'Salida', 'Council Member', 'Dominique Naccarato', null, '2026-05-07', 4],
      ['city', 'Salida', 'Council Member', 'Harald Kasper', 'Mayor Pro Tem', '2026-05-07', 4],
      ['city', 'Salida', 'Council Member', 'Justin Critelli', null, '2026-05-07', 4],
      ['town', 'Nederland', 'Mayor', 'Billy Giblin', null, '2026-05-07', 4],
      ['town', 'Nederland', 'Town Trustee', 'Nichole Sterling', 'Mayor Pro Tem', '2026-05-07', 4],
      ['town', 'Nederland', 'Town Trustee', 'Riley McAllister', null, '2026-05-07', 4],
      ['town', 'Nederland', 'Town Trustee', 'Tania Corvalan', null, '2026-05-07', 4],
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Aaron Brockett');
    expect(serialized).not.toContain('Christy Doon');
    expect(serialized).not.toContain('Greg Follet');
    expect(serialized).not.toContain('Macy Caligaris');
    expect(serialized).not.toContain('539-4555');
    expect(serialized).not.toContain('cityofsalida.com');
    expect(parsed.unread.some((line) => line.includes('Boulder'))).toBe(true);
  });

  it('streams both membership page and PDF strictly in memory with zero bucket writes', async () => {
    const bucket = createMemoryBucket();
    const pdfUrl =
      'https://www.cml.org/docs/default-source/default-document-library/cml-2026-municipal-directory.pdf';
    const fetcher = streamFetcher(bucket, {
      [CO_CML_MEMBERSHIP_URL]: { body: SAMPLE_MEMBERSHIP_HTML },
      [pdfUrl]: { body: new Uint8Array([0x25, 0x50, 0x44, 0x46]) },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });

    const result = await readCoCmlMunicipal(ctx, {
      readPdf: () => Promise.resolve(SAMPLE_PDF_PAGES),
    });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(CO_CML_MUNICIPAL.key);
    expect(result.rows).toHaveLength(8);
    expect(result.counts.documents).toBe(2);
    expect(fetcher.streamRequests.every((r) => r.transientStream === true)).toBe(true);
    const keys: string[] = [];
    for await (const entry of bucket.list('')) keys.push(entry.key);
    expect(keys).toEqual([]);
  });
});

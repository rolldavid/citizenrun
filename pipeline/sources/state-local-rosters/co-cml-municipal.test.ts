import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  CO_CML_MEMBERSHIP_URL,
  CO_CML_MUNICIPAL,
  findCmlDirectoryPdfUrl,
  parseCmlDirectoryPages,
  parseCmlElectionSchedule,
  readCoCmlMunicipal,
} from './co-cml-municipal.ts';
import type { PdfItem } from './va.ts';

const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__');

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

  it('parses Name-before-Title live PDF columns, dot-leader schedules, and holds November-2026 towns while keeping Eaton and Frederick', () => {
    const livePages: PdfItem[][] = [
      [
        lineItem('Printed: May 7, 2026', 740),
        lineItem('Municipal Election Schedule', 720),
        lineItem('Buena Vista ...... November ...... even ...... 1st Tues. after 1st Mon.', 700),
        lineItem('Eaton ...... November ...... even ...... 1st Tues.', 680),
        lineItem('Lyons ...... April ...... even ...... 1st Tues.', 660),
      ],
      [
        lineItem('Town of Buena Vista', 740),
        lineItem('County: Chaffee', 725),
        { str: 'Libby Fay', x: 40, y: 705, width: 60 },
        { str: 'Mayor', x: 240, y: 705, width: 40 },
        lineItem('Town of Eaton', 660),
        lineItem('County: Weld', 645),
        { str: 'Scott Moser', x: 40, y: 625, width: 70 },
        { str: 'Mayor', x: 240, y: 625, width: 40 },
        { str: 'Glenn Ledall', x: 40, y: 610, width: 70 },
        { str: 'Mayor Pro Tem', x: 240, y: 610, width: 80 },
        lineItem('Town of Lyons', 570),
        lineItem('County: Boulder', 555),
        { str: 'Hollie Rogin', x: 40, y: 535, width: 75 },
        { str: 'Mayor', x: 240, y: 535, width: 40 },
        { str: 'Mark Browning', x: 40, y: 520, width: 85 },
        { str: 'Town Trustee', x: 240, y: 520, width: 70 },
      ],
    ];

    const parsed = parseCmlDirectoryPages(livePages, {
      sourceUrl:
        'https://www.cml.org/docs/default-source/municipal-directory/2026-municipal-directory.pdf',
      readOn: '2026-12-24',
    });

    // Buena Vista voted in November 2026 and must be held; Eaton (moved in April 2026) and Lyons (April 2026) stay.
    expect(parsed.unread.some((l) => l.includes('Buena Vista') && l.includes('2026-11-03'))).toBe(
      true,
    );
    expect(
      parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role, r.asOf]),
    ).toEqual([
      ['Eaton', 'Mayor', 'Scott Moser', null, '2026-05-07'],
      ['Eaton', 'Town Trustee', 'Glenn Ledall', 'Mayor Pro Tem', '2026-05-07'],
      ['Lyons', 'Mayor', 'Hollie Rogin', null, '2026-05-07'],
      ['Lyons', 'Town Trustee', 'Mark Browning', null, '2026-05-07'],
    ]);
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

  it('parses two-column election schedules including accented names and towns ending in co', () => {
    const schedule = parseCmlElectionSchedule([
      'Aguilar ...... April ...... even ...... 1st Tues.   Dinosaur ...... April ...... even ...... 1st Tues.',
      'Keystone ...... April ...... even ...... 1st Tues.   Rico ...... November ...... each ...... 1st Tues. in odd,',
      'Cañon City ...... November ...... odd ...... 1st Tues. after 1st. Mon.   Yuma ...... April ...... even ...... 1st Tues.',
    ]);
    expect(schedule.get('aguilar')).toEqual({ month: 4, date: null, years: 'even' });
    expect(schedule.get('dinosaur')).toEqual({ month: 4, date: null, years: 'even' });
    expect(schedule.get('rico')).toEqual({ month: 11, date: null, years: 'each' });
    expect(schedule.get('canon')).toEqual({ month: 11, date: null, years: 'odd' });
    expect(schedule.get('yuma')).toEqual({ month: 4, date: null, years: 'even' });
  });

  it('parses the saved PII-redacted live CML directory excerpt, extracts the heading edition date, and holds November 2026 towns', async () => {
    const sample = await readSavedSample(
      path.join(FIXTURES_DIR, 'co-cml-municipal', 'directory-sample.json'),
    );
    const pages = JSON.parse(new TextDecoder().decode(sample.bytes)) as PdfItem[][];
    const parsed = parseCmlDirectoryPages(pages, {
      sourceUrl: sample.meta.url,
      readOn: '2026-12-27',
    });

    const towns = new Set(parsed.rows.map((r) => r.unit.name));
    expect(towns).toEqual(new Set(['Aguilar', 'Arriba', 'Eaton', 'Yuma']));
    expect(new Set(parsed.rows.map((r) => r.asOf))).toEqual(new Set(['2026-05-07']));
    expect(parsed.rows.length).toBeGreaterThanOrEqual(25);
    expect(parsed.unread.some((u) => u.includes('Buena Vista') && u.includes('2026-11-03'))).toBe(
      true,
    );
    expect(parsed.unread.some((u) => u.includes('Rico') && u.includes('2026-11-03'))).toBe(true);
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/@|\(\d{3}\)|\d{3}-\d{3}-\d{4}/);
  });
});

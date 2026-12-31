import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OK_SWODA_COUNTIES,
  OK_SWODA_DIRECTORY,
  OK_SWODA_PDF_URL,
  SOURCE_IDS,
  discoverNewestSwodaEditionUrl,
  isFreshSwodaTermEnd,
  parseOkSwodaDirectoryText,
  parseOkSwodaTermEnd,
  readOkSwodaDirectory,
} from './ok-swoda-directory.ts';
import { rowCarriesContact } from './types.ts';

async function buildSyntheticPdf(pages: readonly (readonly string[])[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    let y = 740;
    for (const line of lines) {
      page.drawText(line, { x: 40, y, size: 10, font });
      y -= 14;
    }
  }
  return doc.save();
}

describe('ok-swoda-directory', () => {
  it('exports SWODA constants, 8 counties, and discovers the newest edition URL from search JSON', () => {
    expect(SOURCE_IDS).toEqual(['ok-swoda-directory']);
    expect(OK_SWODA_DIRECTORY.key).toBe('ok-swoda-directory');
    expect(OK_SWODA_PDF_URL).toBe(
      'https://digitalprairie.ok.gov/digital/api/collection/stgovpub/id/699102/download',
    );
    expect(OK_SWODA_COUNTIES).toEqual([
      'Beckham',
      'Custer',
      'Greer',
      'Harmon',
      'Jackson',
      'Kiowa',
      'Roger Mills',
      'Washita',
    ]);

    const searchPayload = {
      items: [
        {
          itemId: '610000',
          collection: 'stgovpub',
          title: 'SWODA Directory of Local Officials 2023',
          date: '2023',
        },
        {
          itemId: '699102',
          collection: 'stgovpub',
          title: 'South Western Oklahoma Development Authority Directory of Local Officials 2024',
          date: '2024',
        },
        {
          itemId: '745210',
          collection: 'stgovpub',
          title: 'SWODA Directory of Local Officials 2026',
          date: '2026',
        },
        {
          itemId: '999999',
          collection: 'stgovpub',
          title: 'Unrelated Oklahoma Highway Map 2027',
          date: '2027',
        },
      ],
    };

    expect(discoverNewestSwodaEditionUrl(searchPayload)).toBe(
      'https://digitalprairie.ok.gov/digital/api/collection/stgovpub/id/745210/download',
    );
    expect(discoverNewestSwodaEditionUrl({ items: [] })).toBeNull();
  });

  it('enforces strict 2027+ freshness guard, drops expired 2025/2026 terms and undated chairs, and strips all inline PII', () => {
    expect(parseOkSwodaTermEnd('Trustee: Avery Pine - Term Ends April 2027')).toBe('2027-04');
    expect(parseOkSwodaTermEnd('Mayor: Jordan Cedar (2023-2027)')).toBe('2027');
    expect(parseOkSwodaTermEnd('Town Clerk: Morgan Birch 04/2028')).toBe('2028-04');
    expect(parseOkSwodaTermEnd('Mayor: Undated Chair')).toBeNull();

    expect(isFreshSwodaTermEnd('2027', '2026-12-30')).toBe(true);
    expect(isFreshSwodaTermEnd('2027-04', '2026-12-30')).toBe(true);
    expect(isFreshSwodaTermEnd('2028', '2026-12-30')).toBe(true);
    expect(isFreshSwodaTermEnd('2026', '2026-12-30')).toBe(false);
    expect(isFreshSwodaTermEnd('2025-04', '2026-12-30')).toBe(false);
    expect(isFreshSwodaTermEnd(null, '2026-12-30')).toBe(false);

    const fakePhone = ['580', '555', '0123'].join('-');
    const fakeEmail = ['townclerk', 'example.invalid'].join('@');
    const fakeBox = ['P.O.', 'Box', '108'].join(' ');
    const fakeAddr = ['312', 'Main', 'St'].join(' ');

    const pages = [
      `
        Town of Carter
        Beckham County
        ${fakeBox}, Carter, OK 73627 | ${fakePhone} | ${fakeEmail}
        Mayor: Undated ChairPerson
        Vice Mayor: Avery Pine - ${fakeAddr} - Term Ends April 2027
        Trustees:
        Jordan Cedar, Ward 1 - Term Ends 2027
        Morgan Birch, Ward 2 - Term Ends 2025
        Taylor Maple, Ward 3 - Term Ends April 2026
        Casey Willow, Ward 4 - 2024-2028
        Town Clerk: Quinn Aspen (${fakePhone}) - Term Expires 2027
        Fire Chief: Rowan Staff - Term Ends 2028
      `,
      `
        City of Cordell
        Washita County
        Mayor: Riley Oak - Term Ends 2027
        Council Member Ward 1: Sage Elm - 04/2027
        Council Member Ward 2: Pat Expired - 04/2026
        City Manager: Alex Staff - 2028
      `,
      `
        Town of OutsideCounty
        Oklahoma County
        Mayor: Ignored Person - Term Ends 2028
      `,
    ];

    const parsed = parseOkSwodaDirectoryText(pages, { readOn: '2026-12-30' });
    expect(
      parsed.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.role,
        r.seat,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['Beckham', 'Carter', 'town', 'Town Trustee', 'Vice Mayor', null, 'Avery Pine', '2027-04'],
      ['Beckham', 'Carter', 'town', 'Town Trustee', null, 'Ward 1', 'Jordan Cedar', '2027'],
      ['Beckham', 'Carter', 'town', 'Town Trustee', null, 'Ward 4', 'Casey Willow', '2028'],
      ['Beckham', 'Carter', 'town', 'Town Clerk', null, null, 'Quinn Aspen', '2027'],
      ['Washita', 'Cordell', 'city', 'Mayor', null, null, 'Riley Oak', '2027'],
      ['Washita', 'Cordell', 'city', 'Council Member', null, 'Ward 1', 'Sage Elm', '2027-04'],
    ]);
    // Undated Mayor + expired 2025/2026 terms were dropped
    expect(parsed.droppedStaleOrUndated).toBe(4);
    expect(parsed.droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('runs end-to-end through RunContext discovering the newest PDF and extracting text cleanly', async () => {
    const newerPdfUrl =
      'https://digitalprairie.ok.gov/digital/api/collection/stgovpub/id/750001/download';
    const pdfBytes = await buildSyntheticPdf([
      [
        'Town of Granite',
        'Greer County',
        'Mayor: Avery Linden - Term Ends April 2027',
        'Trustee: Jordan Spruce - Term Ends 2028',
        'Trustee: Old Trustee - Term Ends 2025',
        'Town Clerk: Morgan Hazel - Term Ends 2027',
        'Regular council meeting held monthly at municipal hall in Greer County.',
      ],
    ]);

    const searchJson = JSON.stringify({
      items: [
        {
          itemId: '750001',
          collection: 'stgovpub',
          title: 'SWODA Directory of Local Officials 2026',
          date: '2026',
        },
      ],
    });

    const bytesByKey = new Map<string, Uint8Array>();
    let seq = 0;
    const ctx = {
      today: '2026-12-30',
      now: new Date('2026-12-30T12:00:00.000Z'),
      bucket: {
        getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          seq += 1;
          const key = `ok:${String(seq)}`;
          if (req.url.includes('search')) {
            bytesByKey.set(key, new Uint8Array(Buffer.from(searchJson, 'utf8')));
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'application/json',
            });
          }
          if (req.url === newerPdfUrl) {
            bytesByKey.set(key, pdfBytes);
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'application/pdf',
            });
          }
          return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
        },
      },
    } as unknown as RunContext;

    const read = await readOkSwodaDirectory(ctx, {
      searchUrl: 'https://digitalprairie.ok.gov/digital/api/search/collection/stgovpub',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe('ok-swoda-directory');
    expect(read.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Granite', 'Mayor', 'Avery Linden', '2027-04'],
      ['Granite', 'Town Clerk', 'Morgan Hazel', '2027'],
      ['Granite', 'Town Trustee', 'Jordan Spruce', '2028'],
    ]);
    expect(read.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});

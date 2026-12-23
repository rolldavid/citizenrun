import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfItem } from './va.ts';
import {
  MO_STC_DIRECTORIES_URL,
  MO_STC_OFFICERS,
  moStcOfficerTitle,
  parseMoStcCardPdf,
  parseMoStcClerksPdf,
  parseMoStcDirectoryLinks,
  readMoStcCountyOfficers,
} from './mo-stc-county-officers.ts';

function item(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: 10 };
}

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'application/pdf',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Missouri STC county officers adapter', () => {
  it('discovers Assessors, Clerks, and Collectors PDF links from the directories page', () => {
    const html = `
      <html><body>
        <a href="/wp-content/uploads/sites/5/2026/11/Assessors-2.pdf">Assessors PDF</a>
        <a href="/wp-content/uploads/sites/5/2026/12/Clerks.pdf">Clerks PDF</a>
        <a href="/wp-content/uploads/sites/5/2026/10/Collectors.pdf">Collectors PDF</a>
      </body></html>
    `;
    expect(parseMoStcDirectoryLinks(html, MO_STC_DIRECTORIES_URL)).toEqual({
      assessors: 'https://stc.mo.gov/wp-content/uploads/sites/5/2026/11/Assessors-2.pdf',
      clerks: 'https://stc.mo.gov/wp-content/uploads/sites/5/2026/12/Clerks.pdf',
      collectors: 'https://stc.mo.gov/wp-content/uploads/sites/5/2026/10/Collectors.pdf',
    });
  });

  it('parses two-column Assessor and Collector PDF cards while dropping contact fields', () => {
    const page: PdfItem[] = [
      item('Adair', 46, 694),
      item('File As:', 45, 678),
      item('Mercer, Jordan', 78, 678),
      item('Full Name:', 45, 668),
      item('Mr. Jordan Mercer', 91, 668),
      item('Job Title:', 45, 657),
      item('Collector', 84, 657),
      item('Adair County Collector', 45, 647),
      item('100 Main St', 45, 636),
      item('Email:', 45, 594),
      item('office@example.invalid', 74, 594),
      item('Barton', 314, 725),
      item('File As:', 312, 710),
      item('Vance, Casey', 345, 710),
      item('Full Name:', 312, 699),
      item('Ms. Casey Vance', 358, 699),
      item('Job Title:', 312, 689),
      item('Collector/Treasurer', 352, 689),
      item('Barton County Treasurer and Ex Officio Collector of Revenue', 312, 678),
    ];
    const parsed = parseMoStcCardPdf([page], 'collector', {
      sourceUrl: 'https://stc.mo.gov/collectors.pdf',
      readOn: '2026-12-22',
    });
    expect(parsed.unread).toEqual([]);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adair County', 'Collector of Revenue', 'Jordan Mercer'],
      ['Barton County', 'Collector-Treasurer', 'Casey Vance'],
    ]);
  });

  it('parses County Clerk PDF cards and flips Last, First names cleanly', () => {
    const page: PdfItem[] = [
      item('Quinn-Reyes, Morgan', 46, 694),
      item('Adair County Clerk', 45, 678),
      item('P.O. Box 200', 45, 668),
      item('Ellis, Taylor, Jr.', 314, 725),
      item('Bates County Clerk', 312, 710),
    ];
    const parsed = parseMoStcClerksPdf([page], {
      sourceUrl: 'https://stc.mo.gov/clerks.pdf',
      readOn: '2026-12-22',
    });
    expect(parsed.unread).toEqual([]);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adair County', 'Clerk of the County Commission', 'Morgan Quinn-Reyes'],
      ['Bates County', 'Clerk of the County Commission', 'Taylor Ellis, Jr.'],
    ]);
  });

  it('maps Missouri STC roles to canonical county template titles', () => {
    expect(moStcOfficerTitle('Adair County', 'Assessor')).toBe('Adair County Assessor');
    expect(moStcOfficerTitle('Adair County', 'Clerk of the County Commission')).toBe(
      'Adair County Clerk of the County Commission',
    );
    expect(moStcOfficerTitle('Barton County', 'Collector-Treasurer')).toBe(
      'Barton County Collector-Treasurer',
    );
    expect(moStcOfficerTitle('St. Louis', 'Assessor')).toBeNull();
  });

  it('reads discovered PDFs end to end with zero dropped contact rows', async () => {
    const html = `<a href="/assessors.pdf">Assessors</a><a href="/clerks.pdf">Clerks</a>`;
    const ctx = mockContext({
      [MO_STC_DIRECTORIES_URL]: { status: 200, body: html },
      'https://stc.mo.gov/assessors.pdf': { status: 200, body: 'A' },
      'https://stc.mo.gov/clerks.pdf': { status: 200, body: 'C' },
    });
    const result = await readMoStcCountyOfficers(ctx, {
      pdfItems: (bytes) => {
        const tag = new TextDecoder().decode(bytes);
        if (tag === 'A') {
          return Promise.resolve([
            [
              item('Boone', 46, 694),
              item('File As:', 45, 678),
              item('Parker, Avery', 78, 678),
              item('Full Name:', 45, 668),
              item('Ms. Avery Parker', 91, 668),
              item('Job Title:', 45, 657),
              item('Assessor', 84, 657),
            ],
          ]);
        }
        return Promise.resolve([
          [item('Rowan, Riley', 46, 694), item('Boone County Clerk', 45, 678)],
        ]);
      },
    });
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.directory).toBe(MO_STC_OFFICERS.key);
      expect(result.counts.rows).toBe(2);
      expect(result.counts.droppedContact).toBe(0);
    }
  });
});

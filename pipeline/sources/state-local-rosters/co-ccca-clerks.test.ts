import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CO_CCCA_CLERKS,
  CO_CCCA_DEFAULT_PDF_URL,
  CO_CCCA_INDEX_URL,
  coCccaClerkTitle,
  findCoCccaPdfUrl,
  normalizeCoCountyName,
  parseCoCccaClerksPages,
  readCoCccaClerks,
} from './co-ccca-clerks.ts';
import type { PdfItem } from './va.ts';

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
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'application/octet-stream',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Colorado CCCA clerks adapter', () => {
  it('normalizes county names, discovers PDF links, and maps canonical titles', () => {
    expect(normalizeCoCountyName('EL PASO')).toBe('El Paso County');
    expect(normalizeCoCountyName('ADAMS')).toBe('Adams County');
    expect(coCccaClerkTitle('Adams County', 'Clerk and Recorder')).toBe(
      'Adams County Clerk and Recorder',
    );
    expect(coCccaClerkTitle('Denver County', 'Clerk and Recorder')).toBe(
      'Denver Clerk and Recorder',
    );
    expect(
      findCoCccaPdfUrl(
        '<a href="/s/CountyClerkRosterWebsite-abc.pdf">Roster</a>',
        CO_CCCA_INDEX_URL,
      ),
    ).toBe('https://www.clerkandrecorder.org/s/CountyClerkRosterWebsite-abc.pdf');
  });

  it('parses left column COUNTY/CLERK pairs and ignores address/phone columns', () => {
    const item = (str: string, x: number, y: number): PdfItem => ({ str, x, y, width: 40 });
    const page: PdfItem[] = [
      item('COUNTY/CLERK', 56, 686),
      item('ADDRESS', 198, 686),
      item('ADAMS', 54, 633),
      item('Alex Mercer', 54, 623),
      item('4430 Main St.', 198, 633),
      item('(555) 555-0100', 363, 633),
      item('BROOMFIELD', 54, 586),
      item('Jordan Vance', 54, 575),
      item('WELD', 54, 540),
      item('Vacant', 54, 530),
    ];

    const parsed = parseCoCccaClerksPages(
      [page],
      { sourceUrl: CO_CCCA_DEFAULT_PDF_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Adams County', 'Clerk and Recorder', 'Alex Mercer', 'elected'],
      ['Broomfield County', 'Clerk and Recorder', 'Jordan Vance', 'appointed'],
    ]);
  });

  it('reads via fetcher with injected pdfItems and reports refused on 403', async () => {
    const refused = await readCoCccaClerks(
      mockContext({
        [CO_CCCA_INDEX_URL]: { status: 200, body: '' },
        [CO_CCCA_DEFAULT_PDF_URL]: { status: 403, body: '' },
      }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: CO_CCCA_CLERKS.key,
      url: CO_CCCA_DEFAULT_PDF_URL,
      status: 403,
    });

    const items: PdfItem[] = [];
    for (let i = 0; i < 60; i++) {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      const y = 700 - i * 10;
      items.push({ str: `COUNTY${a}${b}`, x: 54, y, width: 40 });
      items.push({ str: 'Morgan Reyes', x: 54, y: y - 4, width: 40 });
    }
    const ok = await readCoCccaClerks(
      mockContext({
        [CO_CCCA_INDEX_URL]: { status: 200, body: '' },
        [CO_CCCA_DEFAULT_PDF_URL]: { status: 200, body: '%PDF' },
      }),
      { pdfItems: () => Promise.resolve([items]) },
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(60);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});

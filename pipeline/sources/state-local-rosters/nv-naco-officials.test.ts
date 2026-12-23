import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NV_NACO_DEFAULT_PDF_URL,
  NV_NACO_INDEX_URL,
  NV_NACO_OFFICIALS,
  findNvNacoPdfUrl,
  mapNvOfficeLabel,
  nvNacoOfficialTitle,
  parseNvNacoPages,
  readNvNacoOfficials,
} from './nv-naco-officials.ts';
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

describe('Nevada NACO officials adapter', () => {
  it('discovers the newest directory PDF link and maps office titles', () => {
    const html = `
      <a href="/wp-content/uploads/2024NACOAnnualDirectory.pdf">2024</a>
      <a href="/wp-content/uploads/2026-NACO-Directory.pdf">2026</a>
    `;
    expect(findNvNacoPdfUrl(html, NV_NACO_INDEX_URL)).toBe(
      'https://www.nvnaco.org/wp-content/uploads/2026-NACO-Directory.pdf',
    );
    expect(mapNvOfficeLabel('Clerk/Treasurer')).toEqual({
      officeTitle: 'Clerk-Treasurer',
      bodyName: null,
      role: null,
    });
    expect(nvNacoOfficialTitle('Douglas County', 'Sheriff')).toBe('Douglas County Sheriff');
    expect(nvNacoOfficialTitle('Carson City', 'Mayor')).toBe('Carson City Mayor');
  });

  it('parses elected county officials and websites while ignoring appointed staff and contact columns', () => {
    const item = (str: string, x: number, y: number): PdfItem => ({ str, x, y, width: 40 });
    const page: PdfItem[] = [
      item('Churchill County', 180, 732),
      item('155 Main St.', 240, 708),
      item('www.churchill.example.gov', 235, 672),
      item('OFFICE', 55, 648),
      item('OFFICIAL', 237, 648),
      item('PHONE', 343, 648),
      item('EMAIL', 471, 648),
      item('Local Elected Officials', 259, 632),
      item('Commission Chair', 55, 616),
      item('Alex Mercer', 233, 616),
      item('555-0100', 340, 616),
      item('alex@example.gov', 420, 616),
      item('Assessor', 55, 588),
      item('Jordan Vance', 233, 588),
      item('Sheriff—Acting', 55, 560),
      item('Taylor Quinn', 233, 560),
      item('County Administration', 257, 400),
      item('County Manager', 55, 384),
      item('Casey Brooks', 232, 384),
    ];

    const parsed = parseNvNacoPages(
      [page],
      { sourceUrl: NV_NACO_DEFAULT_PDF_URL, readOn: '2026-12-22' },
      1,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role, r.unitSite]),
    ).toEqual([
      ['Churchill County', null, undefined, null, 'https://www.churchill.example.gov'],
      ['Churchill County', 'Assessor', 'Jordan Vance', null, null],
      ['Churchill County', 'Board of County Commissioners', 'Alex Mercer', 'Chair', null],
    ]);
    expect(parsed?.unread).toEqual([]);
  });

  it('reads via fetcher with injected pdfItems and handles 403', async () => {
    const refused = await readNvNacoOfficials(
      mockContext({
        [NV_NACO_INDEX_URL]: { status: 200, body: '' },
        [NV_NACO_DEFAULT_PDF_URL]: { status: 403, body: '' },
      }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: NV_NACO_OFFICIALS.key,
      url: NV_NACO_DEFAULT_PDF_URL,
      status: 403,
    });

    const item = (str: string, x: number, y: number): PdfItem => ({ str, x, y, width: 40 });
    const pages: PdfItem[][] = Array.from({ length: 16 }, (_, i) => {
      const label = i === 0 ? 'Carson City' : `County${String.fromCharCode(65 + i)} County`;
      return [
        item(label, 180, 732),
        item('OFFICE', 55, 648),
        item('OFFICIAL', 237, 648),
        item('PHONE', 343, 648),
        item('Local Elected Officials', 259, 632),
        item('Sheriff', 55, 616),
        item('Morgan Reyes', 233, 616),
      ];
    });
    const ok = await readNvNacoOfficials(
      mockContext({
        [NV_NACO_INDEX_URL]: { status: 200, body: '' },
        [NV_NACO_DEFAULT_PDF_URL]: { status: 200, body: '%PDF' },
      }),
      { pdfItems: () => Promise.resolve(pages) },
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(16);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});

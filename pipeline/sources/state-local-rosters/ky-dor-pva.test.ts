import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfItem } from './va.ts';
import {
  KY_DOR_PVA,
  KY_DOR_PVA_INDEX_URL,
  kyDorPvaTitle,
  parseKyDorPvaLink,
  parseKyDorPvaPages,
  readKyDorPva,
} from './ky-dor-pva.ts';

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

describe('Kentucky DOR PVA directory adapter', () => {
  it('discovers the PVA Directory PDF link on the Department of Revenue page', () => {
    const html = `<a href="/Property/Documents/PVA%20Directory%202022-2026.pdf">review our PVA directory</a>`;
    expect(parseKyDorPvaLink(html, KY_DOR_PVA_INDEX_URL)).toBe(
      'https://revenue.ky.gov/Property/Documents/PVA%20Directory%202022-2026.pdf',
    );
  });

  it('parses county PVA pages while skipping front matter and contact blocks', () => {
    const pages: PdfItem[][] = [
      [item('TABLE OF CONTENTS', 200, 650)],
      [
        item('Adair County', 249, 646),
        item('Jordan P. Mercer, PVA', 147, 546),
        item('100 Main Square', 147, 521),
        item('Office:', 147, 469),
        item('(555) 010-2000', 201, 469),
      ],
      [item('Woodford County', 230, 648), item('Casey Vance, Jr., PVA', 147, 546)],
      [item('Allen County', 250, 647), item('Morgan Ellis, Acting PVA', 147, 546)],
    ];
    const parsed = parseKyDorPvaPages(
      pages,
      { sourceUrl: 'https://revenue.ky.gov/pva.pdf', readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual(['Allen County | missing_pva_line']);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adair County', 'Property Valuation Administrator', 'Jordan P. Mercer'],
      ['Woodford County', 'Property Valuation Administrator', 'Casey Vance, Jr.'],
    ]);
  });

  it('maps PVA titles to canonical Kentucky county template titles', () => {
    expect(kyDorPvaTitle('Adair County', 'Property Valuation Administrator')).toBe(
      'Adair County Property Valuation Administrator',
    );
    expect(kyDorPvaTitle('Adair County', 'Sheriff')).toBeNull();
  });

  it('fails closed when fewer than 100 counties are parsed', async () => {
    const html = `<a href="/Property/Documents/PVA%20Directory.pdf">PVA directory</a>`;
    const ctx = mockContext({
      [KY_DOR_PVA_INDEX_URL]: { status: 200, body: html },
      'https://revenue.ky.gov/Property/Documents/PVA%20Directory.pdf': { status: 200, body: 'PDF' },
    });
    const result = await readKyDorPva(ctx, {
      pdfItems: () =>
        Promise.resolve([[item('Adair County', 249, 646), item('Jordan Mercer, PVA', 147, 546)]]),
    });
    expect(result).toEqual({
      kind: 'format',
      directory: KY_DOR_PVA.key,
      url: 'https://revenue.ky.gov/Property/Documents/PVA%20Directory.pdf',
    });
  });
});

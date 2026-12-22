import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_OCA_ATTORNEYS,
  TX_OCA_ATTORNEYS_PDF_URL,
  TX_OCA_DIRECTORY_INDEX_URL,
  findTxOcaAttorneysPdfUrl,
  flipOcaAttorneyName,
  parseTxOcaAttorneysItems,
  readTxOcaAttorneys,
  txOcaAttorneyTitle,
} from './tx-oca-attorneys.ts';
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
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Texas OCA County & Criminal District Attorneys adapter', () => {
  it('maps County Attorney and Criminal District Attorney titles to canonical Texas templates', () => {
    expect(txOcaAttorneyTitle('Parmer County', 'County Attorney')).toBe('Parmer County Attorney');
    expect(txOcaAttorneyTitle('Dallas County', 'Criminal District Attorney')).toBe(
      'Dallas County Criminal District Attorney',
    );
    expect(txOcaAttorneyTitle('Dallas County', 'Sheriff')).toBeNull();
  });

  it('discovers the live PDF link on the OCA Judicial Directory page', () => {
    const html = `
      <a href="/media/1462762/district-county-attorneys.pdf">District &amp; County Attorneys</a>
    `;
    expect(findTxOcaAttorneysPdfUrl(html, TX_OCA_DIRECTORY_INDEX_URL)).toBe(
      TX_OCA_ATTORNEYS_PDF_URL,
    );
  });

  it('converts Last, First names including generational suffixes and nicknames', () => {
    expect(flipOcaAttorneyName('Mercer, Jordan')).toBe('Jordan Mercer');
    expect(flipOcaAttorneyName('Vance, Jr., Casey')).toBe('Casey Vance, Jr.');
    expect(flipOcaAttorneyName('Quinn III, Morgan A.')).toBe('Morgan A. Quinn III');
    expect(flipOcaAttorneyName('Reyes, Taylor (Tay) L.')).toBe('Taylor (Tay) L. Reyes');
  });

  it('parses County Attorneys and statutory Criminal District Attorneys while excluding phone column and multi-county DAs', () => {
    const page1: PdfItem[] = [
      { str: 'District and County Attorneys', x: 240, y: 761, width: 178 },
      { str: '5/4/2026', x: 54, y: 24, width: 24 },
      // Left column: County Attorney (Parmer)
      { str: 'Mercer, Jordan', x: 54, y: 724, width: 50 },
      { str: 'Co Atty, Parmer', x: 150, y: 724, width: 50 },
      { str: '(806) 555-0100', x: 240, y: 724, width: 43 },
      // Left column: Crim Dist Atty (Upshur - statutory CDA)
      { str: 'Vance, Jr., Casey', x: 54, y: 713, width: 50 },
      { str: 'Crim Dist Atty, Upshur', x: 150, y: 713, width: 60 },
      { str: '(903) 555-0101', x: 240, y: 713, width: 43 },
      // Left column: Dist Atty in statutory CDA county (Dallas)
      { str: 'Quinn, Morgan', x: 54, y: 702, width: 50 },
      { str: 'Dist Atty, Dallas', x: 150, y: 702, width: 50 },
      { str: '(214) 555-0102', x: 240, y: 702, width: 43 },
      // Right column: multi-county Dist Atty (excluded)
      { str: 'Reyes, Taylor', x: 342, y: 724, width: 50 },
      { str: 'Dist Atty, Edwards', x: 438, y: 724, width: 55 },
      { str: '(325) 555-0103', x: 528, y: 724, width: 43 },
      { str: 'Reyes, Taylor', x: 342, y: 713, width: 50 },
      { str: 'Dist Atty, Kimble', x: 438, y: 713, width: 55 },
      { str: '(325) 555-0103', x: 528, y: 713, width: 43 },
      // Right column: Co Atty in statutory CDA county (Kendall - skipped in favor of CDA)
      { str: 'Ellis, Sam', x: 342, y: 702, width: 50 },
      { str: 'Co Atty, Kendall', x: 438, y: 702, width: 55 },
      { str: '(830) 555-0104', x: 528, y: 702, width: 43 },
      { str: 'Ellis, Sam', x: 342, y: 691, width: 50 },
      { str: 'Dist Atty, Kendall', x: 438, y: 691, width: 55 },
      { str: '(830) 555-0104', x: 528, y: 691, width: 43 },
    ];

    const parsed = parseTxOcaAttorneysItems([page1], {
      sourceUrl: TX_OCA_ATTORNEYS_PDF_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf, r.selection]),
    ).toEqual([
      ['Dallas County', 'Criminal District Attorney', 'Morgan Quinn', '2026-05-04', 'elected'],
      ['Kendall County', 'Criminal District Attorney', 'Sam Ellis', '2026-05-04', 'elected'],
      ['Parmer County', 'County Attorney', 'Jordan Mercer', '2026-05-04', 'elected'],
      ['Upshur County', 'Criminal District Attorney', 'Casey Vance, Jr.', '2026-05-04', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
    }
  });

  it('fails closed when the index page has no PDF link', async () => {
    const ctx = mockContext({
      [TX_OCA_DIRECTORY_INDEX_URL]: { status: 200, body: '<html><body>None</body></html>' },
    });
    expect(await readTxOcaAttorneys(ctx)).toEqual({
      kind: 'format',
      directory: TX_OCA_ATTORNEYS.key,
      url: TX_OCA_DIRECTORY_INDEX_URL,
    });
  });
});

import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_OPM_TAX_COLLECTORS,
  CT_OPM_TAX_COLLECTORS_URL,
  ctOpmTaxCollectorTitle,
  parseCtOpmTaxCollectors,
  readCtOpmTaxCollectors,
} from './ct-opm-tax-collectors.ts';
import type { PdfItem } from './va.ts';

function taxPage(
  rows: readonly (readonly [string, string, string, string, string, string])[],
): PdfItem[] {
  const item = (str: string, x: number, y: number): PdfItem => ({ str, x, y, width: 10 });
  const items: PdfItem[] = [
    item('Tax Collector List', 32, 360),
    item('MUNICIPALITY', 71, 47),
    item('NAME', 71, 192),
    item('TITLE', 71, 350),
    item('PHONE', 71, 474),
    item('E-MAIL', 71, 607),
    item('APPOINTED', 63, 711),
    item('OR ELECTED', 79, 711),
  ];
  let rowX = 93;
  for (const [muni, name, title, phone, email, sel] of rows) {
    items.push(
      item(muni, rowX, 20),
      item(name, rowX, 131),
      item(title, rowX, 279),
      item(phone, rowX, 443),
      item(email, rowX, 566),
      item(sel, rowX, 715),
    );
    rowX += 16;
  }
  return items;
}

describe('ct-opm-tax-collectors', () => {
  it('maps Collector of Taxes to exact Connecticut town template title', () => {
    expect(ctOpmTaxCollectorTitle('Barkhamsted', 'Collector of Taxes')).toBe(
      'Collector of taxes, Barkhamsted town',
    );
    expect(ctOpmTaxCollectorTitle('Barkhamsted', 'Mayor')).toBeNull();
  });

  it('keeps only Elected sitting tax collectors, strips CCMC credentials and drops contact PII', () => {
    const page = taxPage([
      [
        'Andover',
        'Morgan Hale',
        'Tax Collector',
        '(555) 300-1000',
        'mhale@example.gov',
        'Appointed',
      ],
      [
        'Barkhamsted',
        'Avery Mercer',
        'Tax Collector CCMC',
        '(555) 300-1001',
        'amercer@example.gov',
        'Elected',
      ],
      [
        'Southbury',
        'Jordan Vance, CCMC',
        'Tax Collector',
        '(555) 300-1002',
        'jvance@example.gov',
        'Elected',
      ],
      ['Thomaston', 'Vacant', 'Tax Collector', '(555) 300-1003', 'tax@example.gov', 'Elected'],
      [
        'Bethany',
        'Quinn Caldwell',
        'Acting Tax Collector',
        '(555) 300-1004',
        'qcaldwell@example.gov',
        'Elected',
      ],
    ]);

    const parsed = parseCtOpmTaxCollectors([page], {
      sourceUrl: CT_OPM_TAX_COLLECTORS_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.unread).toEqual([]);

    expect(parsed?.rows[0]).toMatchObject({
      directory: CT_OPM_TAX_COLLECTORS.key,
      unit: { state: 'CT', name: 'Barkhamsted', kind: 'town', county: null },
      officeTitle: 'Collector of Taxes',
      selection: 'elected',
      holder: { full: 'Avery Mercer', first: 'Avery', middle: null, last: 'Mercer' },
    });
    expect(parsed?.rows[1]?.holder).toMatchObject({
      full: 'Jordan Vance',
      first: 'Jordan',
      middle: null,
      last: 'Vance',
    });
    expect(parsed?.rows[0]?.quote).not.toMatch(/555|@/u);
  });

  it('reads through the fetcher with zero droppedContact', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [CT_OPM_TAX_COLLECTORS_URL]: {
        body: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        contentType: 'application/pdf',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-22T12:00:00.000Z') });

    const page = taxPage([
      [
        'Bozrah',
        'Taylor Brooks',
        'Tax Collector',
        '(555) 400-1000',
        'tbrooks@example.gov',
        'Elected',
      ],
    ]);
    const result = await readCtOpmTaxCollectors(ctx, { pdfItems: () => Promise.resolve([page]) });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts).toEqual({
      documents: 1,
      rows: 1,
      holders: 1,
      droppedContact: 0,
      unread: 0,
    });
  });
});

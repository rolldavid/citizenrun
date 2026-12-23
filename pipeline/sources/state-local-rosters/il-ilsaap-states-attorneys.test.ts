import { describe, expect, it } from 'vitest';
import {
  IL_ILSAAP_FALLBACK_PDF_URL,
  ilIlsaapStatesAttorneyTitle,
  parseIlIlsaapPdfPages,
  selectLatestIlsaapPdfUrl,
} from './il-ilsaap-states-attorneys.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, width: str.length * 5, str };
}

const SAMPLE_PAGES: readonly (readonly PdfItem[])[] = [
  [
    item(50, 760, "2026 Directory of State's Attorneys"),
    item(480, 760, '09/01/2026'),
    item(30, 735, 'County'),
    item(120, 735, "State's Attorney"),
    item(260, 735, 'Party'),
    item(320, 735, 'Phone'),
    item(410, 735, 'City/Zip'),
    item(30, 715, 'DeKalb'),
    item(120, 715, 'Jordan R. Vance'),
    item(260, 715, 'D'),
    item(320, 715, '815/555-0100'),
    item(410, 715, 'Sycamore, 60178'),
    item(30, 700, 'LaSalle'),
    item(120, 700, 'Morgan K. Hale Jr'),
    item(260, 700, 'R'),
    item(320, 700, '815/555-0199'),
    item(30, 685, 'Adams'),
    item(120, 685, 'Vacant'),
    item(260, 685, ''),
  ],
];

describe('il-ilsaap-states-attorneys', () => {
  it('parses Illinois State Attorneys PDF items with party and asOf, stripping contact columns', () => {
    const parsed = parseIlIlsaapPdfPages(SAMPLE_PAGES, {
      sourceUrl: IL_ILSAAP_FALLBACK_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.asOf).toBe('2026-09-01');
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);

    expect(parsed.rows[0]?.unit.name).toBe('DeKalb County');
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan R. Vance');
    expect(parsed.rows[0]?.party).toBe('D');
    expect(parsed.rows[0]?.asOf).toBe('2026-09-01');

    expect(parsed.rows[1]?.unit.name).toBe('LaSalle County');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan K. Hale, Jr.');
    expect(parsed.rows[1]?.party).toBe('R');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('selects the highest edition PDF from WP media JSON and maps canonical titles', () => {
    const json = JSON.stringify([
      {
        source_url:
          'https://www.ilsaap.org/wp-content/uploads/2026/08/newstatesattorneysdirectory104.pdf',
        date: '2026-08-01T00:00:00',
      },
      {
        source_url:
          'https://www.ilsaap.org/wp-content/uploads/2026/09/newstatesattorneysdirectory105.pdf',
        date: '2026-09-01T00:00:00',
      },
    ]);
    expect(selectLatestIlsaapPdfUrl(json)).toBe(
      'https://www.ilsaap.org/wp-content/uploads/2026/09/newstatesattorneysdirectory105.pdf',
    );
    expect(ilIlsaapStatesAttorneyTitle('DeKalb County', "State's Attorney")).toBe(
      "DeKalb County State's Attorney",
    );
    expect(ilIlsaapStatesAttorneyTitle('DeKalb County', 'Sheriff')).toBeNull();
  });
});

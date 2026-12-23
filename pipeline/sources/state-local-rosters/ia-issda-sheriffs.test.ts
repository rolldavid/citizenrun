import { describe, expect, it } from 'vitest';
import {
  IA_ISSDA_INDEX_URL,
  iaIssdaSheriffTitle,
  parseIaIssdaPdfPages,
  parseIaIssdaPdfUrl,
} from './ia-issda-sheriffs.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, width: str.length * 5, str };
}

const SAMPLE_PAGES: readonly (readonly PdfItem[])[] = [
  [
    item(30, 770, 'ISSDA 11-6-2026 Directory'),
    item(30, 720, 'ADAIR'),
    item(140, 720, '01'),
    item(30, 706, 'Sheriff Jordan Vance'),
    item(30, 694, 'Chief Dep. Alex North'),
    item(30, 682, 'Phone: (641) 555-0100'),
    item(220, 720, 'BLACK HAWK'),
    item(330, 720, '07'),
    item(220, 706, 'Sheriff Morgan Hale Jr'),
    item(220, 694, 'Email: mhale@example.gov'),
    item(30, 600, "O'BRIEN"),
    item(30, 586, 'Sheriff Vacant'),
  ],
];

describe('ia-issda-sheriffs', () => {
  it('discovers the PDF link and parses county sheriffs spatially with zero contact PII', () => {
    const html = `<a href="/assets/2024Temp-Folder/20261106%20ISSDA%20Directory.pdf">ISSDA Directory</a>`;
    expect(parseIaIssdaPdfUrl(html, IA_ISSDA_INDEX_URL)).toBe(
      'https://www.issda.org/assets/2024Temp-Folder/20261106%20ISSDA%20Directory.pdf',
    );

    const parsed = parseIaIssdaPdfPages(SAMPLE_PAGES, {
      sourceUrl: 'https://www.issda.org/assets/2024Temp-Folder/20261106%20ISSDA%20Directory.pdf',
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.asOf).toBe('2026-11-06');
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.unit.name).toBe('Adair County');
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan Vance');
    expect(parsed.rows[1]?.unit.name).toBe('Black Hawk County');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Hale, Jr.');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(iaIssdaSheriffTitle('Black Hawk County', 'Sheriff')).toBe('Black Hawk County Sheriff');
    expect(iaIssdaSheriffTitle('Black Hawk County', 'Auditor')).toBeNull();
  });
});

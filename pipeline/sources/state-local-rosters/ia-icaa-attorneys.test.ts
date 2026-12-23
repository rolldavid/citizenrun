import { describe, expect, it } from 'vitest';
import {
  IA_ICAA_ROSTER_URL,
  iaIcaaAttorneyTitle,
  parseIaIcaaAttorneysItems,
  titleCasePdfName,
} from './ia-icaa-attorneys.ts';
import type { PdfItem } from './va.ts';

describe('Iowa ICAA county attorneys adapter', () => {
  it('maps county attorney titles to canonical Iowa county template titles', () => {
    expect(iaIcaaAttorneyTitle('Adair County', 'County Attorney')).toBe('Adair County Attorney');
    expect(iaIcaaAttorneyTitle('Black Hawk County', 'County Attorney')).toBe(
      'Black Hawk County Attorney',
    );
    expect(iaIcaaAttorneyTitle('Adair County', 'Sheriff')).toBeNull();
    expect(iaIcaaAttorneyTitle('Des Moines', 'County Attorney')).toBeNull();
  });

  it('title-cases uppercase PDF names including particles, prefixes, and suffixes', () => {
    expect(titleCasePdfName("O'BRIEN")).toBe("O'Brien");
    expect(titleCasePdfName('JORDAN K. MCDONALD, JR.')).toBe('Jordan K. McDonald, Jr.');
    expect(titleCasePdfName('CASEY VAN DYKE III')).toBe('Casey van Dyke III');
  });

  it('parses county headings and County Attorney column while ignoring addresses, emails, and assistants', () => {
    const item = (x: number, y: number, str: string): PdfItem => ({ x, y, width: 50, str });
    const pages: PdfItem[][] = [
      [
        item(260, 600, 'September 30, 2026'),
        item(65, 464, 'ADDRESS/TELEPHONE NO.'),
        item(264, 464, 'COUNTY ATTORNEY'),
        item(449, 464, 'ASSISTANTS'),
        item(65, 439, 'ADAIR COUNTY'),
        item(65, 429, '100 Main Street'),
        item(65, 419, '515-555-0100'),
        item(65, 409, 'mercer@example.gov'),
        item(269, 439, 'JORDAN K. MERCER'),
        item(335, 439, '(J)'),
        item(380, 439, 'Morgan Quinn'),
        item(65, 370, 'BLACK HAWK COUNTY'),
        item(269, 370, 'CASEY R. VANCE (MC)'),
        item(380, 370, 'Taylor Brooks'),
        item(65, 300, 'BOONE COUNTY'),
        item(269, 300, 'VACANT'),
      ],
    ];
    const parsed = parseIaIcaaAttorneysItems(
      pages,
      { sourceUrl: IA_ICAA_ROSTER_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf, r.selection]),
    ).toEqual([
      ['Adair County', 'County Attorney', 'Jordan K. Mercer', '2026-09-30', 'elected'],
      ['Black Hawk County', 'County Attorney', 'Casey R. Vance', '2026-09-30', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Boone County | VACANT']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main Street');
      expect(row.quote).not.toContain('Morgan Quinn');
    }
  });
});

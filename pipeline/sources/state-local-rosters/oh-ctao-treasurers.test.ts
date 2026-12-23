import { describe, expect, it } from 'vitest';
import {
  OH_CTAO_FALLBACK_PDF_URL,
  OH_CTAO_INDEX_URL,
  ohCtaoTreasurerTitle,
  parseOhCtaoPdfPages,
  parseOhCtaoPdfUrl,
} from './oh-ctao-treasurers.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, width: str.length * 5, str };
}

const SAMPLE_PAGES: readonly (readonly PdfItem[])[] = [
  [item(40, 760, 'Membership Directory'), item(40, 740, 'Monday 01 June 2026 10.29 AM')],
  [
    item(40, 720, 'Adams County'),
    item(40, 705, 'Jordan Vance'),
    item(40, 690, '110 Main St Rm 100'),
    item(40, 675, 'Bus: (937) 555-0100'),
    item(40, 660, 'Email: jvance@example.gov'),
    item(40, 645, 'Website: www.adamsohtreasurer.example.gov'),
    item(40, 630, 'Chief Deputy: Alex North'),
    item(40, 590, 'Cuyahoga County'),
    item(40, 575, 'Morgan Hale'),
    item(40, 540, 'Allen County'),
    item(40, 525, 'Avery Brooks Jr'),
  ],
];

describe('oh-ctao-treasurers', () => {
  it('parses elected OH treasurers, excludes charter Cuyahoga/Summit, and strips contact info', () => {
    const html = `<a href="/aws/CTAO/asset_manager/get_file/952428?ver=1">CLICK HERE FOR THE PDF DIRECTORY</a>`;
    expect(parseOhCtaoPdfUrl(html, OH_CTAO_INDEX_URL)).toBe(OH_CTAO_FALLBACK_PDF_URL);

    const parsed = parseOhCtaoPdfPages(SAMPLE_PAGES, {
      sourceUrl: OH_CTAO_FALLBACK_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.asOf).toBe('2026-06-01');
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.unit.name).toBe('Adams County');
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan Vance');
    expect(parsed.rows[0]?.officePage).toBe('https://www.adamsohtreasurer.example.gov');
    expect(parsed.rows[1]?.unit.name).toBe('Allen County');
    expect(parsed.rows[1]?.holder?.full).toBe('Avery Brooks, Jr.');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(ohCtaoTreasurerTitle('Adams County', 'County Treasurer')).toBe('Adams County Treasurer');
    expect(ohCtaoTreasurerTitle('Cuyahoga County', 'County Treasurer')).toBeNull();
    expect(ohCtaoTreasurerTitle('Summit County', 'County Treasurer')).toBeNull();
  });
});

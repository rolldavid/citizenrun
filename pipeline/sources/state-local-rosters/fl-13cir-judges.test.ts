import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  FL_13CIR_JUDGES_INDEX_URL,
  findFl13AlphaPdfUrl,
  parseFl13AlphaPages,
} from './fl-13cir-judges.ts';

const SAMPLE_INDEX = `<html><body>
<a href="/Portals/0/uploads/2026/12/23/directory-alpha 12-23-26.pdf">Printable Alphabetical Directory</a>
</body></html>`;

const SAMPLE_PDF_PAGES = [
  `Updated 12/23/2026
CIRCUIT & COUNTY COURTS OF THE THIRTEENTH JUDICIAL CIRCUIT (Alpha)
Robert B. Sample, Chief Judge
JUDGE NAME OFFICE CRT RM PHONE JUDICIAL ASSISTANT DIVISION LTR
EXAMPLE, Alice A. 312 Edgecomb 301 555-0100 Pat Assistant COUNTY CIVIL O
SAMPLE, Robert B. 506 Annex 54S 555-0101 Chris Assistant CIRCUIT CRIMINAL F
TESTER-VALLEY,
Maria C. 231 Annex 11 555-0102 Jordan Assistant UFC: FAMILY D`,
];

describe('fl-13cir-judges', () => {
  it('discovers the printable alphabetical PDF URL and extracts Circuit and County judges', () => {
    expect(findFl13AlphaPdfUrl(SAMPLE_INDEX)).toBe(
      'https://www.fljud13.org/Portals/0/uploads/2026/12/23/directory-alpha%2012-23-26.pdf',
    );
    const parsed = parseFl13AlphaPages(SAMPLE_PDF_PAGES, {
      sourceUrl: FL_13CIR_JUDGES_INDEX_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.unit.kind, r.unit.name, r.holder?.full, r.role]),
    ).toEqual([
      [
        'Circuit Judge, Judicial Circuit 13',
        null,
        'Florida',
        'Maria C. Tester-Valley',
        'Circuit Judge',
      ],
      ['Circuit Judge, Judicial Circuit 13', null, 'Florida', 'Robert B. Sample', 'Chief Judge'],
      [
        'County Court Judge, Hillsborough County',
        'county',
        'Hillsborough County',
        'Alice A. Example',
        'County Court Judge',
      ],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});

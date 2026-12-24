import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { IN_COURTS_PDF_URL, parseInCourtsPages } from './in-courts-judges.ts';

const SAMPLE_PAGES = [
  `Directory of Courts & Clerks in Indiana
Adams County 2
Allen County 2`,
  `D I R E C T O R Y O F C O U R T S & C L E R K S I N I N D I A N A
courts.in.gov/local Table of Contents | 2
Adams County
Clerk’s Office
Chris Clerk, Clerk
100 Main St
Pho: 555-010-1000
Circuit Court
Hon. Alice A. Example, Judge
Pho: 555-010-1001
Superior Court
Hon. Robert B. Sample, Judge
Bartholomew County
Circuit Court
Hon. Maria C. Tester, Judge
Pat Helper, Magistrate
Superior Court #1
Hon. Thomas D. River, Judge
St. Joseph County
Probate Court
Hon. Joanne E. Valley, Judge`,
];

describe('parseInCourtsPages', () => {
  it('extracts sitting Circuit, Superior, and Probate judges and excludes clerks, magistrates, and phones', () => {
    const parsed = parseInCourtsPages(SAMPLE_PAGES, {
      sourceUrl: IN_COURTS_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge, Adams Circuit Court', 'Alice A. Example'],
      ['Judge, Adams Superior Court', 'Robert B. Sample'],
      ['Judge, Bartholomew Circuit Court', 'Maria C. Tester'],
      ['Judge, Bartholomew Superior Court No. 1', 'Thomas D. River'],
      ['Judge, St. Joseph Probate Court', 'Joanne E. Valley'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});

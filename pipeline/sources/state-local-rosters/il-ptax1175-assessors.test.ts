import { describe, expect, it } from 'vitest';
import type { PdfLine } from './batch23-shared.ts';
import type { IlAssessorParsedRecord } from './il-county-assessors.ts';
import { corroborateAssessorWithPtax1175, parsePtax1175Pages } from './il-ptax1175-assessors.ts';
import { holderName } from './types.ts';

function pdfLine(y: number, cols: readonly [number, string][]): PdfLine {
  return cols.map(([x, str]) => ({ str, x, y, width: str.length * 5 }));
}

describe('Illinois DOR PTAX-1175 second-proof assessor corroboration', () => {
  const pages: PdfLine[][] = [
    [
      pdfLine(750, [[40, 'Illinois Department of Revenue - PTAX-1175 Township Assessors']]),
      pdfLine(720, [
        [40, 'County'],
        [140, 'Assessment District'],
        [340, 'Candidate'],
        [500, 'Expires'],
      ]),
      pdfLine(695, [
        [40, 'Edgar'],
        [140, 'Paris Township'],
        [340, 'Sample, Avery'],
        [500, '12/31/2026'],
      ]),
      pdfLine(675, [
        [40, 'Edgar'],
        [140, 'Brouilletts Creek / Edgar / Prairie'],
        [340, 'Hired, Jordan'],
        [500, '12/31/2027'],
      ]),
    ],
  ];

  it('parses single and multi-township certified candidates and corroborates active names', () => {
    const entries = parsePtax1175Pages(pages);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      county: 'Edgar',
      memberTownships: ['Paris'],
      certificateExpires: '2026-12-31',
    });
    expect(entries[0]?.candidate.full).toBe('Avery Sample');
    expect(entries[1]?.memberTownships).toEqual(['Brouilletts Creek', 'Edgar', 'Prairie']);

    const electedRec: IlAssessorParsedRecord = {
      county: 'Edgar',
      townships: ['Paris'],
      sharedDistrictName: null,
      holder: holderName('Avery Sample'),
      status: 'elected',
      quote: 'Edgar County Assessment Office | Paris | Assessor (elected) | Avery Sample',
      sourceUrl: 'https://edgarcountyillinois.com/offices/assessor/',
    };

    // Active before Dec 31, 2026 expiration
    const activeCheck = corroborateAssessorWithPtax1175(electedRec, entries, '2026-12-29');
    expect(activeCheck.corroboratedName).toBe(true);
    expect(activeCheck.certificateExpiredOnReadDate).toBe(false);
    expect(activeCheck.cannotProveElectedAlone).toBe(true);

    // Expired after Dec 31, 2026 until Jan/Feb annual refresh
    const expiredCheck = corroborateAssessorWithPtax1175(electedRec, entries, '2027-01-15');
    expect(expiredCheck.corroboratedName).toBe(false);
    expect(expiredCheck.certificateExpiredOnReadDate).toBe(true);
  });

  it('never promotes a contracted assessor to elected even when corroborated in PTAX-1175', () => {
    const entries = parsePtax1175Pages(pages);
    const contractedRec: IlAssessorParsedRecord = {
      county: 'Edgar',
      townships: ['Brouilletts Creek', 'Edgar', 'Prairie'],
      sharedDistrictName: 'Multi-Township Assessment District (Brouilletts Creek, Edgar, Prairie)',
      holder: holderName('Jordan Hired'),
      status: 'contracted',
      quote:
        'Edgar County Assessment Office | Brouilletts Creek, Edgar, Prairie | Assessor (contracted) | Jordan Hired',
      sourceUrl: 'https://edgarcountyillinois.com/offices/assessor/',
    };

    const result = corroborateAssessorWithPtax1175(contractedRec, entries, '2026-12-29');
    expect(result.corroboratedName).toBe(true);
    expect(result.corroboratedSharedDistrict).toBe(true);
    expect(result.cannotProveElectedAlone).toBe(true);
    expect(result.effectiveStatus).toBe('contracted');
  });
});

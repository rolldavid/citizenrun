import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfLine } from './batch23-shared.ts';
import type { IlAssessorParsedRecord } from './il-county-assessors.ts';
import {
  IL_PTAX1175_ASSESSORS,
  IL_PTAX1175_URL,
  PTAX1175_MIN_FULL_PDF_ENTRIES,
  corroborateAssessorWithPtax1175,
  parsePtax1175Pages,
  ptax1175EntriesToDirectoryRows,
  readIlPtax1175Assessors,
} from './il-ptax1175-assessors.ts';
import { holderName } from './types.ts';

function mockStreamCtx(body: string, url = IL_PTAX1175_URL): RunContext {
  const bytes = Buffer.from(body, 'utf8');
  return {
    today: '2026-12-30',
    now: new Date('2026-12-30T12:00:00Z'),
    fetcher: {
      stream: async (
        _req: unknown,
        consume: (stream: AsyncIterable<Uint8Array>) => Promise<unknown>,
      ) => {
        await consume(Readable.from([bytes]));
        return { kind: 'streamed', status: 200, finalUrl: url, aborted: false };
      },
    },
  } as unknown as RunContext;
}

function pdfLine(y: number, cols: readonly [number, string][]): PdfLine {
  return cols.map(([x, str]) => ({ str, x, y, width: str.length * 5 }));
}

describe('Illinois DOR PTAX-1175 second-proof assessor corroboration', () => {
  // Synthetic multi-line fixture matching the true Illinois DOR PTAX-1175 coordinate layout:
  // county once per group (x=21), jurisdiction on its own line above (x=157) with 2- and 3-line
  // wraps, candidate name (x=340), position (x=520), and certified date span (x=645).
  const pages: PdfLine[][] = [
    [
      pdfLine(587, [
        [21, 'PTAX-1175'],
        [315, 'Illinois Department of Revenue'],
        [645, 'Date: 12/27/2026'],
      ]),
      pdfLine(569, [
        [
          188,
          'Assessor Candidates with Certificates of Educational Qualification on file with IDOR',
        ],
        [645, 'Time: 5:15:00 AM'],
      ]),
      pdfLine(553, [[645, 'Page 1 of 2']]),
      pdfLine(502, [
        [21, 'County'],
        [157, 'Jurisdiction'],
        [340, 'Name'],
        [520, 'Position'],
        [645, 'Certified Dates*'],
      ]),
      // Single-township district under first county header
      pdfLine(474, [
        [21, 'EDGAR COUNTY'],
        [157, 'PARIS'],
      ]),
      pdfLine(470, [
        [340, 'SAMPLE, AVERY'],
        [520, 'Township Assessor'],
        [645, '02/01/2024 - 12/31/2026'],
      ]),
      // Wrapped 2-line multi-township district where continuation falls below candidate line
      pdfLine(445, [[157, 'BROUILLETTS CREEK / EDGAR /']]),
      pdfLine(440, [
        [340, 'HIRED, JORDAN'],
        [520, 'Multi-Township Assessor'],
        [645, '02/01/2024 - 12/31/2027'],
      ]),
      pdfLine(435, [[157, 'PRAIRIE']]),
      // Second county with a 3-line wrapped district and two certified candidates (one spilling onto page 2)
      pdfLine(374, [
        [21, 'BROWN COUNTY'],
        [157, 'ALPHA / BETA / GAMMA /'],
      ]),
      pdfLine(370, [
        [340, 'EXAMPLE, DREW'],
        [520, 'Multi-Township Assessor'],
        [645, '02/01/2024 - 12/31/2026'],
      ]),
      pdfLine(364, [[157, 'DELTA / EPSILON /']]),
      pdfLine(354, [
        [157, 'ZETA / SAND RIDGE'],
        [340, 'FIXTURE, RILEY'],
        [520, 'Multi-Township Assessor'],
        [645, '01/15/2025 - 01/31/2028'],
      ]),
      pdfLine(39, [[16, 'Printed by authority of the State of Illinois, web only, 1']]),
      pdfLine(21, [[16, 'PTAX-1175 (N-02-20)']]),
    ],
    [
      pdfLine(587, [
        [21, 'PTAX-1175'],
        [315, 'Illinois Department of Revenue'],
        [645, 'Date: 12/27/2026'],
      ]),
      pdfLine(553, [[645, 'Page 2 of 2']]),
      pdfLine(502, [
        [21, 'County'],
        [157, 'Jurisdiction'],
        [340, 'Name'],
        [520, 'Position'],
        [645, 'Certified Dates*'],
      ]),
      // Candidate carrying over from previous page's county and wrapped district
      pdfLine(487, [
        [340, 'CARRYOVER, MORGAN'],
        [520, 'Multi-Township Assessor'],
        [645, '07/09/2024 - 01/31/2028'],
      ]),
      // County on its own line above a single township
      pdfLine(440, [[21, 'LASALLE COUNTY']]),
      pdfLine(420, [[157, 'NORTHVILLE']]),
      pdfLine(416, [
        [340, 'PLACEHOLDER, JAMIE'],
        [520, 'Township Assessor'],
        [645, '02/01/2024 - 12/31/2026'],
      ]),
      // Report footer prose at x=21 must never be misread as a county
      pdfLine(87, [[21, '* This report reflects candidates who requested certification.']]),
      pdfLine(21, [[16, 'PTAX-1175 (N-02-20)']]),
    ],
  ];

  it('parses multi-line county groups, wrapped districts, date spans, and page carryovers', () => {
    const entries = parsePtax1175Pages(pages);
    expect(entries).toHaveLength(6);
    expect(entries[0]).toMatchObject({
      county: 'Edgar',
      memberTownships: ['Paris'],
      certificateExpires: '2026-12-31',
    });
    expect(entries[0]?.candidate.full).toBe('Avery Sample');

    expect(entries[1]).toMatchObject({
      county: 'Edgar',
      memberTownships: ['Brouilletts Creek', 'Edgar', 'Prairie'],
      certificateExpires: '2027-12-31',
    });
    expect(entries[1]?.candidate.full).toBe('Jordan Hired');

    expect(entries[2]).toMatchObject({
      county: 'Brown',
      memberTownships: ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Sand Ridge'],
      certificateExpires: '2026-12-31',
    });
    expect(entries[2]?.candidate.full).toBe('Drew Example');

    expect(entries[3]).toMatchObject({
      county: 'Brown',
      memberTownships: ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Sand Ridge'],
      certificateExpires: '2028-01-31',
    });
    expect(entries[3]?.candidate.full).toBe('Riley Fixture');

    expect(entries[4]).toMatchObject({
      county: 'Brown',
      memberTownships: ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Sand Ridge'],
      certificateExpires: '2028-01-31',
    });
    expect(entries[4]?.candidate.full).toBe('Morgan Carryover');

    expect(entries[5]).toMatchObject({
      county: 'Lasalle',
      memberTownships: ['Northville'],
      certificateExpires: '2026-12-31',
    });
    expect(entries[5]?.candidate.full).toBe('Jamie Placeholder');
  });

  it('corroborates active names and respects expiration dates', () => {
    const entries = parsePtax1175Pages(pages);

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

  it('throws when parsed entries fall below the full-PDF sanity floor', () => {
    expect(PTAX1175_MIN_FULL_PDF_ENTRIES).toBe(500);
    expect(() => parsePtax1175Pages(pages, { minEntries: PTAX1175_MIN_FULL_PDF_ENTRIES })).toThrow(
      /below the minimum 500/u,
    );
    expect(() => parsePtax1175Pages([], { minEntries: PTAX1175_MIN_FULL_PDF_ENTRIES })).toThrow(
      /extracted 0 entries/u,
    );
  });

  it('emits directory rows with termEnd null (never unproven 2029) and selection null', () => {
    const entries = parsePtax1175Pages(pages);
    const rows = ptax1175EntriesToDirectoryRows(entries, IL_PTAX1175_URL, '2026-12-30');

    // 1 (Paris) + 3 (Brouilletts Creek/Edgar/Prairie) + 3 * 7 (Brown multi-township) + 1 (Northville) = 26 rows
    expect(rows).toHaveLength(26);
    expect(rows.every((row) => row.directory === IL_PTAX1175_ASSESSORS.key)).toBe(true);
    expect(rows.every((row) => row.officeTitle === 'Assessor')).toBe(true);
    // CRITICAL: PTAX-1175 never proves elected status or a 2029 office term end.
    expect(rows.every((row) => row.selection === null)).toBe(true);
    expect(rows.every((row) => row.termStart === null)).toBe(true);
    expect(rows.every((row) => row.termEnd === null)).toBe(true);
    expect(rows.some((row) => row.termEnd === '2029')).toBe(false);
    expect(rows.some((row) => row.quote.includes('2029'))).toBe(false);

    const parisRow = rows.find((row) => row.unit.name === 'Paris');
    expect(parisRow).toMatchObject({
      unit: { state: 'IL', name: 'Paris', kind: 'township', county: 'Edgar' },
      bodyName: null,
      selection: null,
      termEnd: null,
    });
    expect(parisRow?.holder?.full).toBe('Avery Sample');

    const sharedRow = rows.find((row) => row.unit.name === 'Brouilletts Creek');
    expect(sharedRow).toMatchObject({
      unit: { state: 'IL', name: 'Brouilletts Creek', kind: 'township', county: 'Edgar' },
      bodyName: 'Multi-Township Assessment District (Brouilletts Creek, Edgar, Prairie)',
      selection: null,
      termEnd: null,
    });
  });

  it('readIlPtax1175Assessors returns format when the upstream response is not a PDF', async () => {
    const ctx = mockStreamCtx('<html><body>Temporarily unavailable</body></html>');
    const result = await readIlPtax1175Assessors(ctx);
    expect(result).toEqual({
      kind: 'format',
      directory: IL_PTAX1175_ASSESSORS.key,
      url: IL_PTAX1175_URL,
    });
  });
});

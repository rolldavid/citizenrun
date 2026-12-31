import { describe, expect, it } from 'vitest';
import { VerifiedBoardSizeRowSchema } from '../../stages/expand/board-sizes.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rowCarriesContact } from './types.ts';
import {
  SC_SCSBA_BOARD_FACTS,
  SC_SCSBA_BOARD_FACTS_URL,
  SOURCE_IDS,
  parseScScsbaBoardFactsText,
  readScScsbaBoardFacts,
  toScScsbaVerifiedBoardSizeRows,
} from './sc-scsba-board-facts.ts';

const SAMPLE_SCSBA_PDF_TEXT = `South Carolina School Boards Association
School Board Member Selection Facts
Revised June 2026

Summary: Of South Carolina's 72 school districts, 58 districts elect members in even years, 12 in odd years, and 5 annually (summary counts do not add up to 72).

District                 Total   Single-Member   At-Large   Term   Year       Month      Selection
Abbeville                9       9               0          4      Even       Nov.       Elected
Aiken                    9       9               0          4      Even       November   Elected
Beaufort                 11      11              0          4      Even       Nov.       Elected
Cherokee                 9       9               0          4      Even       Aug.       Elected
Dillon 3                 5       -               -          4      N/A        N/A        Appointed
Florence 2               7       0               7          3      Both       Mar.       Elected
Greenwood 52             5       0               5          4      Odd        May        Elected
Richland 1               7       4               3          4      Even       Nov.       Elected
Spartanburg 1            9       0               9          4      Odd        Nov.       Elected
York 1 (York)            7       5               2          4      Even       Nov.       Elected

Total                    78      47              26         4      Even/Odd   Nov.       Elected
Note: Totals above reflect outdated narrative notes and must not be trusted.
Source: SCSBA School Board Facts (June 2026)
`;

describe('sc-scsba-board-facts', () => {
  it('exports the expected source descriptor and source ID', () => {
    expect(SOURCE_IDS).toEqual(['sc-scsba-board-facts']);
    expect(SC_SCSBA_BOARD_FACTS.key).toBe('sc-scsba-board-facts');
    expect(SC_SCSBA_BOARD_FACTS.state).toBe('SC');
    expect(SC_SCSBA_BOARD_FACTS.url).toBe(SC_SCSBA_BOARD_FACTS_URL);
    expect(SC_SCSBA_BOARD_FACTS.form).toBe('pdf');
  });

  it('parses only per-district table rows and ignores top/bottom prose summary totals', () => {
    const parsed = parseScScsbaBoardFactsText(SAMPLE_SCSBA_PDF_TEXT, {
      readOn: '2026-12-30',
    });
    expect(parsed.asOf).toBe('2026-06');
    expect(parsed.facts).toHaveLength(10);
    expect(parsed.rows).toHaveLength(10);
    expect(parsed.facts.some((f) => /total|summary|note/iu.test(f.districtName))).toBe(false);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    const richland = parsed.facts.find((f) => f.districtName === 'Richland 1');
    expect(richland).toMatchObject({
      districtName: 'Richland 1',
      county: 'Richland',
      totalMembers: 7,
      singleMemberSeats: 4,
      atLargeSeats: 3,
      termYears: 4,
      electionYearParity: 'even',
      electionMonth: 11,
      selection: 'elected',
      asOf: '2026-06',
    });

    const florence2 = parsed.facts.find((f) => f.districtName === 'Florence 2');
    expect(florence2).toMatchObject({
      totalMembers: 7,
      singleMemberSeats: 0,
      atLargeSeats: 7,
      termYears: 3,
      electionYearParity: 'both',
      electionMonth: 3,
      selection: 'elected',
    });

    const greenwood52 = parsed.facts.find((f) => f.districtName === 'Greenwood 52');
    expect(greenwood52).toMatchObject({
      totalMembers: 5,
      electionYearParity: 'odd',
      electionMonth: 5,
      selection: 'elected',
    });

    const dillon3 = parsed.facts.find((f) => f.districtName === 'Dillon 3');
    expect(dillon3).toMatchObject({
      totalMembers: 5,
      termYears: 4,
      electionYearParity: null,
      electionMonth: null,
      selection: 'appointed',
    });

    const richlandRow = parsed.rows.find((r) => r.unit.name === 'Richland 1');
    expect(richlandRow).toMatchObject({
      directory: 'sc-scsba-board-facts',
      unit: { state: 'SC', name: 'Richland 1', kind: 'school_district', county: 'Richland' },
      bodySize: 7,
      termYears: 4,
      electionMonth: 11,
      electedFrom: '4 Single-member, 3 At-large',
      selection: 'elected',
      asOf: '2026-06',
      sourceUrl: SC_SCSBA_BOARD_FACTS_URL,
    });
  });

  it('supports combined composition columns and single-space compact PDF rows', () => {
    const compactText = `Revised June 2026
Charleston  9  9 Single-Member  4  Even  Nov.  Elected
Lexington 1  7  7 At-Large  4  Even  Nov.  Elected
Barnwell 5 5 0 4 Even Nov. Elected
`;
    const parsed = parseScScsbaBoardFactsText(compactText, { readOn: '2026-12-30' });
    expect(parsed.facts).toHaveLength(3);
    expect(
      parsed.facts.map((f) => [
        f.districtName,
        f.totalMembers,
        f.singleMemberSeats,
        f.atLargeSeats,
      ]),
    ).toEqual([
      ['Charleston', 9, 9, 0],
      ['Lexington 1', 7, 0, 7],
      ['Barnwell', 5, 5, 0],
    ]);
  });

  it('emits Grade B VerifiedBoardSizeRowInput records for elected boards only and passes Zod validation', () => {
    const parsed = parseScScsbaBoardFactsText(SAMPLE_SCSBA_PDF_TEXT, { readOn: '2026-12-30' });
    const verifiedRows = toScScsbaVerifiedBoardSizeRows(parsed.facts, SC_SCSBA_BOARD_FACTS_URL, {
      unitKeyByDistrict: new Map([['Richland 1', 'census:450123']]),
    });

    // Dillon 3 is appointed and omitted from elected verified board-size rows.
    expect(verifiedRows).toHaveLength(9);
    expect(verifiedRows.some((r) => r.unit_key.includes('dillon'))).toBe(false);

    for (const row of verifiedRows) {
      const check = VerifiedBoardSizeRowSchema.safeParse(row);
      expect(check.success, JSON.stringify(check.error?.issues)).toBe(true);
      expect(row.grade).toBe('B');
      expect(row.basis).toBe('official_source');
      expect(row.office_type_id).toBe('school-board');
      expect(row.as_of).toBe(2026);
    }

    const richland = verifiedRows.find((r) => r.unit_key === 'census:450123');
    expect(richland).toMatchObject({
      state: 'SC',
      seats: 7,
      arrangement: 'mixed',
      term_years: 4,
      grade: 'B',
      basis: 'official_source',
    });
  });

  it('returns format error when an HTML error shell is served at the PDF URL', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [SC_SCSBA_BOARD_FACTS_URL]: {
        body: '<!doctype html><html><body>Temporary maintenance</body></html>',
        contentType: 'text/html',
      },
    });
    const res = await readScScsbaBoardFacts(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T00:00:00Z') }),
    );
    expect(res).toEqual({
      kind: 'format',
      directory: 'sc-scsba-board-facts',
      url: SC_SCSBA_BOARD_FACTS_URL,
    });
  });
});

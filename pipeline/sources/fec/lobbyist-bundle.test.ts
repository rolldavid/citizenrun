import { describe, expect, it } from 'vitest';
import { bodyOf, collect, fieldsOf, fixtureText } from '../../money/bulk-test-support.ts';
import { HeaderMismatchError } from '../../money/bulk-format.ts';
import {
  LOBBYIST_BUNDLE_COLUMNS,
  fileNumberFromLink,
  lobbyistBundleRecords,
  parseLobbyistBundle,
} from './lobbyist-bundle.ts';
import type { LobbyistBundleColumns } from './lobbyist-bundle.ts';

/** The columns the made-up files are read with. */
const TEST_COLUMNS: LobbyistBundleColumns = {
  committeeId: 'Committee_Id',
  reportType: 'Report_Type',
  coverageFrom: 'Coverage_Start_Date',
  coverageThrough: 'Coverage_End_Date',
  periodAmount: 'Quarterly_Contribution',
  semiAnnualAmount: 'Semi_Annual_Contribution',
  link: 'Link_Image',
  dateFormat: 'DD-MON-YY',
};

async function parse(
  text: string,
  columns: LobbyistBundleColumns,
  recordedFields: readonly string[] | null,
) {
  return collect(parseLobbyistBundle(lobbyistBundleRecords(bodyOf(text)), columns, recordedFields));
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

describe('the lobbyist_bundle.csv reader', () => {
  it('the excerpt parses with LOBBYIST_BUNDLE_COLUMNS and the entry fields', async () => {
    if (LOBBYIST_BUNDLE_COLUMNS === null) throw new Error('the columns are recorded');
    const rows = await parse(
      await fixtureText('lobbyist-bundle-excerpt.csv'),
      LOBBYIST_BUNDLE_COLUMNS,
      await fieldsOf('fec-lobbyist-bundle'),
    );
    expect(rows).toHaveLength(20);
    // Row 1: the DCCC's July monthly and semi-annual report of 2026, as filed.
    expect(rows[0]).toEqual({
      committeeId: 'C00000935',
      reportType: 'JULY MONTHLY / SEMI-ANNUAL',
      coverageFrom: '2026-06-01',
      coverageThrough: '2026-06-30',
      periodCents: 47_227_550,
      semiAnnualCents: 1_611_937_550,
      // An image-number link carries no file number.
      fileNumber: null,
    });
    // Row 14: the 2025 year-end report.
    expect(rows[13]).toEqual({
      committeeId: 'C00000935',
      reportType: 'MONTHLY YEAR END / SEMI-ANNUAL',
      coverageFrom: '2025-12-01',
      coverageThrough: '2025-12-31',
      periodCents: 5_000_000,
      semiAnnualCents: 145_408_600,
      fileNumber: null,
    });
    // Nothing of the committee's name is kept.
    expect(JSON.stringify(rows)).not.toContain('DCCC');
  });

  it("zz-lobbyist-bundle.csv parses with the tests' columns", async () => {
    const rows = await parse(await fixtureText('zz-lobbyist-bundle.csv'), TEST_COLUMNS, null);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      committeeId: 'C99999101',
      reportType: 'OCTOBER QUARTERLY',
      coverageFrom: '2026-07-01',
      coverageThrough: '2026-09-30',
      periodCents: 2_000_000,
      semiAnnualCents: 0,
      fileNumber: 1_000_009,
    });
    expect(rows[1]).toEqual({
      committeeId: 'C99999101',
      reportType: 'APRIL QUARTERLY',
      coverageFrom: '2026-01-01',
      coverageThrough: '2026-03-31',
      periodCents: 17_000_050,
      semiAnnualCents: 0,
      fileNumber: null,
    });
    expect(rows[2]?.fileNumber).toBe(1_000_013);
  });

  it('a renamed column fails with header_mismatch', async () => {
    const error = await failure(
      parse(await fixtureText('zz-lobbyist-bundle-renamed.csv'), TEST_COLUMNS, null),
    );
    expect(error).toBeInstanceOf(HeaderMismatchError);
    expect((error as HeaderMismatchError).reason).toBe('header_mismatch');
    expect((error as HeaderMismatchError).column).toBe('Coverage_Start_Date');
  });

  it('a header that differs from recordedFields fails with header_mismatch, and a null recordedFields checks the columns only', async () => {
    const text = await fixtureText('zz-lobbyist-bundle.csv');
    const recorded = await fieldsOf('fec-lobbyist-bundle');
    // The made-up file has the recorded header.
    await expect(parse(text, TEST_COLUMNS, recorded)).resolves.toHaveLength(3);
    // A recorded list with one more column, or in another order, fails at its first difference.
    const longer = await failure(parse(text, TEST_COLUMNS, [...recorded, 'Extra_Column']));
    expect((longer as HeaderMismatchError).column).toBe('Extra_Column');
    const swapped = [recorded[1] ?? '', recorded[0] ?? '', ...recorded.slice(2)];
    const reordered = await failure(parse(text, TEST_COLUMNS, swapped));
    expect(reordered).toBeInstanceOf(HeaderMismatchError);
    expect((reordered as HeaderMismatchError).column).toBe(recorded[1]);
    // A header with an unread column added still passes when only the columns are checked.
    const added = text.replace('Semi_Annual_Contribution', 'Semi_Annual_Contribution,Unread');
    const rowsAdded = added
      .split('\n')
      .map((line, index) => (index === 0 || line === '' ? line : `${line},"x"`))
      .join('\n');
    await expect(parse(rowsAdded, TEST_COLUMNS, null)).resolves.toHaveLength(3);
    const strict = await failure(parse(rowsAdded, TEST_COLUMNS, recorded));
    expect((strict as HeaderMismatchError).column).toBe('Unread');
  });

  it('fileNumberFromLink reads /cgi-bin/forms/<id>/<n>/ and /dcdev/posted/<n>.fec and returns null for an image link and for a link on another host', () => {
    expect(fileNumberFromLink('https://docquery.fec.gov/cgi-bin/forms/C00410761/2038671/')).toBe(
      2_038_671,
    );
    expect(fileNumberFromLink('https://docquery.fec.gov/cgi-bin/forms/C00410761/2038671')).toBe(
      2_038_671,
    );
    expect(fileNumberFromLink('https://docquery.fec.gov/dcdev/posted/2038671.fec')).toBe(2_038_671);
    expect(fileNumberFromLink('https://docquery.fec.gov/dcdev/posted/2038671.fec/')).toBe(
      2_038_671,
    );
    expect(
      fileNumberFromLink('http://docquery.fec.gov/cgi-bin/fecimg/?_202610239945196866+0'),
    ).toBeNull();
    expect(fileNumberFromLink('https://example.test/cgi-bin/forms/C00410761/2038671/')).toBeNull();
    expect(fileNumberFromLink('http://docquery.fec.gov/dcdev/posted/2038671.fec')).toBeNull();
    expect(
      fileNumberFromLink('https://docquery.fec.gov/cgi-bin/forms/C0041076/2038671/'),
    ).toBeNull();
    expect(fileNumberFromLink('')).toBeNull();
  });
});

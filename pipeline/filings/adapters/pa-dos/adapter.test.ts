import { AllowedFilingRowSchema, looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext, RawPart } from '../../types.ts';
import {
  PA_DOS_PAGE_URL,
  PA_DOS_PERSONAL_COLUMNS,
  PA_DOS_XLSX_COLUMNS,
  combinePaParts,
  paDos,
  paElectionOfLabel,
  parsePaLists,
} from './adapter.ts';

const EMPTY: ParseContext = {
  state: 'PA',
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

const GENERAL_LABEL = '2026 General Election (11/03/2026)';
const MUNICIPAL_LABEL = '2025 Municipal Election (11/04/2025)';
const SPECIAL_LABEL = '2024 Special Election 140th Legislative District (02/13/2024)';

function jsonPart(
  rows: readonly Record<string, unknown>[],
  label = GENERAL_LABEL,
  url = PA_DOS_PAGE_URL,
): RawPart {
  return {
    url,
    label,
    fetchedAt: '2026-12-22T21:54:00.000Z',
    body: new TextEncoder().encode(JSON.stringify(rows)),
  };
}

function syntheticCandidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    CandidateID: 1001,
    CandidateName: 'RIVERA, ALEX M',
    PartyName: 'Democratic',
    CandidateStatusValue: 'Approved',
    CandidateTypeValue: 'Petition',
    OfficeName: 'REPRESENTATIVE IN THE GENERAL ASSEMBLY ',
    DistrictName: '101st Legislative District',
    ElectionName: '2026 General Election',
    Municipality: 'TESTVILLE BORO',
    CountyName: 'FIXTURE COUNTY',
    Address: '123 Fixture St',
    Email: 'candidate@example.test',
    Phone: '555-0100',
    ...overrides,
  };
}

describe('the Pennsylvania ElectionInfo candidate database adapter', () => {
  it('combines JSON exports deterministically and strips residence and contact fields in memory', () => {
    const a = jsonPart([syntheticCandidate()], GENERAL_LABEL, `${PA_DOS_PAGE_URL}?election=116`);
    const b = jsonPart(
      [
        syntheticCandidate({
          CandidateID: 1002,
          CandidateName: 'CHEN, JORDAN',
          PartyName: null,
          CandidateTypeValue: 'Retention',
          OfficeName: 'JUDGE OF THE SUPERIOR COURT',
          DistrictName: 'Statewide',
          ElectionName: '2025 Municipal Election',
        }),
      ],
      MUNICIPAL_LABEL,
      `${PA_DOS_PAGE_URL}?election=111`,
    );
    const combined = combinePaParts([a, b]);
    expect(Buffer.from(combinePaParts([b, a])).equals(Buffer.from(combined))).toBe(true);
    const text = Buffer.from(combined).toString('utf8');
    for (const marker of [
      'TESTVILLE BORO',
      'FIXTURE COUNTY',
      '123 Fixture St',
      'candidate@example.test',
      '555-0100',
    ]) {
      expect(text).not.toContain(marker);
    }
    const header = text.split('\r\n')[0] ?? '';
    for (const personal of PA_DOS_PERSONAL_COLUMNS) {
      expect(header).not.toContain(`"${personal}"`);
    }
    const parsed = paDos.parse(combined, EMPTY);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.jurisdiction_text).toBeNull();
      expect(looksPersonal(JSON.stringify(filing.row))).toBe(false);
    }
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows[0]?.electionKind).toBe('retention');
    expect(parsed.rows[0]?.row.election_date).toBe('2025-11-04');
    expect(parsed.rows[0]?.row.district_text).toBeNull();
    expect(parsed.rows[1]?.electionKind).toBe('general');
    expect(parsed.rows[1]?.row.election_date).toBe('2026-11-03');
    expect(parsed.rows[1]?.row.district_text).toBe('101st Legislative District');
    expect(parsed.rows[1]?.row.office_text).toBe(
      'REPRESENTATIVE IN THE GENERAL ASSEMBLY, 101st Legislative District',
    );
    expect(parsed.rows[1]?.row.last_name).toBe('RIVERA');
    expect(parsed.rows[1]?.row.first_name).toBe('ALEX');
  });

  it('parses the two-header-row XLSX export format and drops residence columns', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Sheet1',
        rows: [
          ['Election Info'],
          [...PA_DOS_XLSX_COLUMNS],
          [
            'PATEL, MORGAN',
            'GOVERNOR',
            'Statewide',
            'Republican',
            'TESTVILLE TWP',
            'FIXTURE COUNTY',
            'Y',
            '',
            'View',
          ],
          [
            'OKAFOR, SAM',
            'SENATOR IN THE GENERAL ASSEMBLY',
            '12th Senatorial District',
            'Democratic',
            'ANOTHER BORO',
            'FIXTURE COUNTY',
            'Y',
            '',
            'View',
          ],
          [
            'OKAFOR, SAM',
            'SENATOR IN THE GENERAL ASSEMBLY',
            '12th Senatorial District',
            'Democratic / Republican',
            'ANOTHER BORO',
            'FIXTURE COUNTY',
            'Y',
            '',
            'View',
          ],
        ],
      },
    ]);
    const body = combinePaParts([
      {
        url: `${PA_DOS_PAGE_URL}?election=116`,
        label: GENERAL_LABEL,
        fetchedAt: '2026-12-22T21:54:00.000Z',
        body: workbook,
      },
    ]);
    const text = Buffer.from(body).toString('utf8');
    expect(text).not.toContain('TESTVILLE TWP');
    expect(text).not.toContain('FIXTURE COUNTY');
    const result = parsePaLists(body);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(2);
    expect(
      result.rows.map((filing) => [filing.row.name, filing.row.status, filing.row.party]),
    ).toEqual([
      ['PATEL, MORGAN', 'filed', 'republican'],
      ['OKAFOR, SAM', 'filed', 'democratic'],
    ]);
    expectNoPersonalData(result.rows);
  });

  it('resolves exact duplicate rows and prefers active filings over withdrawn or cross-filed duplicates', () => {
    const body = combinePaParts([
      jsonPart([
        syntheticCandidate({
          CandidateName: 'KIM, TAYLOR',
          OfficeName: 'GOVERNOR',
          DistrictName: 'Statewide',
        }),
        syntheticCandidate({
          CandidateName: 'KIM, TAYLOR',
          OfficeName: 'GOVERNOR',
          DistrictName: 'Statewide',
        }),
        syntheticCandidate({
          CandidateName: 'LOPEZ, CASEY',
          CandidateStatusValue: 'Withdrawn',
          CandidateTypeValue: 'Petition',
        }),
        syntheticCandidate({
          CandidateName: 'LOPEZ, CASEY',
          CandidateStatusValue: 'Approved',
          CandidateTypeValue: 'Write-in',
        }),
        syntheticCandidate({
          CandidateName: 'BROOKS, DANA',
          PartyName: 'Republican',
          CandidateStatusValue: 'Inactive-CrossFiled',
          CandidateTypeValue: 'Write-in',
          OfficeName: 'REPRESENTATIVE IN THE GENERAL ASSEMBLY',
          DistrictName: '45th Legislative District',
        }),
        syntheticCandidate({
          CandidateName: 'BROOKS, DANA',
          PartyName: 'Democratic / Republican',
          CandidateStatusValue: 'Approved',
          CandidateTypeValue: 'Petition',
          OfficeName: 'REPRESENTATIVE IN THE GENERAL ASSEMBLY',
          DistrictName: '45th Legislative District',
        }),
        syntheticCandidate({
          CandidateName: 'REED, JAMIE',
          CandidateStatusValue: 'Declined Nomination',
          OfficeName: 'LIEUTENANT GOVERNOR',
          DistrictName: 'Statewide',
        }),
      ]),
    ]);
    const result = parsePaLists(body);
    expect(result.errors).toBe(0);
    expect(result.rows.map((filing) => [filing.row.name, filing.row.status])).toEqual([
      ['KIM, TAYLOR', 'qualified'],
      ['LOPEZ, CASEY', 'qualified'],
      ['BROOKS, DANA', 'qualified'],
      ['REED, JAMIE', 'withdrawn'],
    ]);
  });

  it('parses general, municipal, presidential and special election labels', () => {
    expect(paElectionOfLabel(GENERAL_LABEL)).toEqual({ date: '2026-11-03', kind: 'general' });
    expect(paElectionOfLabel(MUNICIPAL_LABEL)).toEqual({ date: '2025-11-04', kind: 'general' });
    expect(paElectionOfLabel(SPECIAL_LABEL)).toEqual({ date: '2024-02-13', kind: 'special' });
    expect(paElectionOfLabel('2024 Presidential Election (11/05/2024)')).toEqual({
      date: '2024-11-05',
      kind: 'general',
    });
    expect(paElectionOfLabel('2026 General Election')).toEqual({
      date: '2026-11-03',
      kind: 'general',
    });
    expect(paElectionOfLabel('Unlabelled')).toBeNull();
  });

  it('counts unmapped statuses and personal-data strings in allow-listed cells as errors', () => {
    const body = combinePaParts([
      jsonPart([
        syntheticCandidate({ CandidateStatusValue: 'Unknown Status' }),
        syntheticCandidate({ CandidateName: '123 Fixture St' }),
      ]),
    ]);
    const result = parsePaLists(body);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toBe(2);
  });

  it('refuses HTML interstitials and malformed inputs', async () => {
    expect(() =>
      combinePaParts([
        {
          url: PA_DOS_PAGE_URL,
          label: GENERAL_LABEL,
          fetchedAt: '2026-12-22T21:54:00.000Z',
          body: new TextEncoder().encode('<html>Request unsuccessful</html>'),
        },
      ]),
    ).toThrow(FilingFormatError);
    expect(() => combinePaParts([jsonPart([{ wrong: true }])])).toThrow(FilingFormatError);
    const badXlsx = await writeXlsx([{ name: 'Sheet1', rows: [['Wrong', 'Header']] }]);
    expect(() =>
      combinePaParts([
        {
          url: PA_DOS_PAGE_URL,
          label: GENERAL_LABEL,
          fetchedAt: '2026-12-22T21:54:00.000Z',
          body: badXlsx,
        },
      ]),
    ).toThrow(FilingFormatError);
    expect(() => parsePaLists(new TextEncoder().encode('<html>blocked</html>'))).toThrow(
      FilingFormatError,
    );
  });

  it('never requests the host', async () => {
    await expect(paDos.fetch({} as never)).rejects.toMatchObject({
      name: FilingFetchError.name,
      reason: 'disallowed',
    });
  });
});

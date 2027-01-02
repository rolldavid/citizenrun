import { describe, expect, it } from 'vitest';
import {
  IL_DEFAULT_ELECTION_YEARS,
  IL_FORBIDDEN_CONTACT_COLUMNS,
  parseIlSbeBulkTables,
} from './il-sbe-cf.ts';

const TODAY = '2026-12-31';

function tsv(header: readonly string[], rows: readonly (readonly string[])[]): Uint8Array {
  const lines = [header.join('\t'), ...rows.map((r) => r.join('\t'))];
  return Buffer.from(`${lines.join('\r\n')}\r\n`, 'latin1');
}

describe('il-sbe-cf', () => {
  it('joins all five ISBE files, drops Archived=True and addresses, sums quarters, checks continuity, and holds multi-surname committees', () => {
    expect(IL_DEFAULT_ELECTION_YEARS).toEqual([2025, 2026, 2027]);
    expect(IL_FORBIDDEN_CONTACT_COLUMNS).toContain('Address1');

    const candidatesBytes = tsv(
      [
        'ID',
        'LastName',
        'FirstName',
        'Address1',
        'Address2',
        'City',
        'State',
        'Zip',
        'Office',
        'DistrictType',
        'District',
        'ResidenceCounty',
        'PartyAffiliation',
        'RedactionRequested',
      ],
      [
        // Clean candidate (2026 House)
        [
          '101',
          'Prairie',
          'Morgan',
          '742 Evergreen Terrace',
          'Apt 4B',
          'Springfield',
          'IL',
          '62701',
          'State Representative',
          'Representative',
          '42',
          'Sangamon',
          'Democratic',
          'False',
        ],
        // Clean candidate (2027 Consolidated Mayor)
        [
          '102',
          'Lakeview',
          'Casey',
          '99 Oak Lane',
          '',
          'Evanston',
          'IL',
          '60201',
          'Mayor',
          'Municipal',
          'Evanston',
          'Cook',
          'Non-Partisan',
          'False',
        ],
        // Two distinct surnames linked to a single shared committee -> committee MUST be held!
        [
          '201',
          'North',
          'Alex',
          '10 North St',
          '',
          'Chicago',
          'IL',
          '60601',
          'Alderman',
          'Ward',
          '1',
          'Cook',
          'Democratic',
          'False',
        ],
        [
          '202',
          'South',
          'Jordan',
          '20 South St',
          '',
          'Chicago',
          'IL',
          '60602',
          'Alderman',
          'Ward',
          '2',
          'Cook',
          'Democratic',
          'False',
        ],
        // Candidate whose committee has a continuity break (Q2 opening !== Q1 closing)
        [
          '301',
          'Gap',
          'Taylor',
          '30 Gap Rd',
          '',
          'Peoria',
          'IL',
          '61602',
          'State Senator',
          'Senate',
          '12',
          'Peoria',
          'Republican',
          'False',
        ],
      ],
    );

    const canElectionsBytes = tsv(
      ['CandidateID', 'ElectionType', 'ElectionYear'],
      [
        ['101', 'GE', '2026'],
        ['102', 'CE', '2027'],
        ['201', 'GE', '2026'],
        ['202', 'GE', '2026'],
        ['301', 'GE', '2026'],
      ],
    );

    const linksBytes = tsv(
      ['CommitteeID', 'CandidateID'],
      [
        ['C101', '101'],
        ['C102', '102'],
        // Joint slate committee linked to North + South -> held!
        ['C200', '201'],
        ['C200', '202'],
        ['C301', '301'],
      ],
    );

    const filedDocsBytes = tsv(
      ['ID', 'CommitteeID', 'DocName', 'RcvDatetime', 'RptPdBegDate', 'RptPdEndDate', 'Archived'],
      [
        ['D1', 'C101', 'Quarterly', '2026-04-15', '2026-01-01', '2026-03-31', 'True'], // Archived!
        ['D2', 'C101', 'Quarterly (Amended)', '2026-04-20', '2026-01-01', '2026-03-31', 'False'],
        ['D3', 'C101', 'Quarterly', '2026-07-15', '2026-04-01', '2026-06-30', 'False'],
        ['D4', 'C102', 'Quarterly', '2026-10-15', '2026-07-01', '2026-09-30', 'False'],
        ['D5', 'C200', 'Quarterly', '2026-07-15', '2026-04-01', '2026-06-30', 'False'],
        ['D6', 'C301', 'Quarterly', '2026-04-15', '2026-01-01', '2026-03-31', 'False'],
        ['D7', 'C301', 'Quarterly', '2026-07-15', '2026-04-01', '2026-06-30', 'False'],
      ],
    );

    const d2TotalsBytes = tsv(
      [
        'ID',
        'FiledDocID',
        'CommitteeID',
        'BegFundsAvail',
        'TotalReceipts',
        'TotalInKind',
        'TotalExpend',
        'EndFundsAvail',
        'RptPdBegDate',
        'RptPdEndDate',
        'Archived',
      ],
      [
        // Archived original Q1 for C101 -> MUST be dropped!
        [
          '1',
          'D1',
          'C101',
          '1000.00',
          '9999.00',
          '0.00',
          '100.00',
          '10899.00',
          '2026-01-01',
          '2026-03-31',
          'True',
        ],
        // Amended Q1 for C101: 1000 + 2500 - 500 = 3000
        [
          '2',
          'D2',
          'C101',
          '1000.00',
          '2500.00',
          '200.00',
          '500.00',
          '3000.00',
          '2026-01-01',
          '2026-03-31',
          'False',
        ],
        // Q2 for C101 (opening 3000 === prior closing 3000!): 3000 + 4000 - 1500 = 5500
        [
          '3',
          'D3',
          'C101',
          '3000.00',
          '4000.00',
          '100.00',
          '1500.00',
          '5500.00',
          '2026-04-01',
          '2026-06-30',
          'False',
        ],
        // Q3 for C102 (2027 cycle): 500 + 1200 - 300 = 1400
        [
          '4',
          'D4',
          'C102',
          '500.00',
          '1200.00',
          '0.00',
          '300.00',
          '1400.00',
          '2026-07-01',
          '2026-09-30',
          'False',
        ],
        // Multi-surname committee C200 -> held!
        [
          '5',
          'D5',
          'C200',
          '0.00',
          '8000.00',
          '0.00',
          '2000.00',
          '6000.00',
          '2026-04-01',
          '2026-06-30',
          'False',
        ],
        // Continuity break for C301: Q1 closes at 2000, Q2 opens at 2500!
        [
          '6',
          'D6',
          'C301',
          '1000.00',
          '1500.00',
          '0.00',
          '500.00',
          '2000.00',
          '2026-01-01',
          '2026-03-31',
          'False',
        ],
        [
          '7',
          'D7',
          'C301',
          '2500.00',
          '1000.00',
          '0.00',
          '500.00',
          '3000.00',
          '2026-04-01',
          '2026-06-30',
          'False',
        ],
      ],
    );

    const result = parseIlSbeBulkTables({
      candidatesBytes,
      canElectionsBytes,
      linksBytes,
      filedDocsBytes,
      d2TotalsBytes,
      today: TODAY,
    });

    expect(result.archivedDropped).toBe(1);
    expect(result.newestReceiptDate).toBe('2026-10-15');
    expect(result.heldMultiSurnameCommittees).toEqual([
      { committeeId: 'C200', candidateIds: ['201', '202'], distinctSurnames: 2 },
    ]);
    expect(result.heldContinuityBreaks).toEqual([
      {
        committeeId: 'C301',
        previousReportId: 'D6',
        nextReportId: 'D7',
        previousClosingCents: 200000,
        nextOpeningCents: 250000,
      },
    ]);

    // Only clean candidates 101 (2026) and 102 (2027) emit summaries.
    expect(result.candidates).toHaveLength(2);
    const c101 = result.candidates.find((c) => c.candidateId === '101');
    expect(c101).toMatchObject({
      candidateName: 'Prairie, Morgan',
      electionYear: 2026,
      inKindCents: 30000,
      figures: {
        openingCashCents: 100000,
        // Sum of Q1 (2500) + Q2 (4000) = 6500 (archived 9999 excluded!)
        raisedCents: 650000,
        // Sum of Q1 (500) + Q2 (1500) = 2000
        spentCents: 200000,
        // EndFundsAvail of newest quarter (5500), NEVER summed across quarters!
        closingCashCents: 550000,
      },
    });
    const c102 = result.candidates.find((c) => c.candidateId === '102');
    expect(c102).toMatchObject({
      candidateName: 'Lakeview, Casey',
      electionYear: 2027,
      figures: {
        openingCashCents: 50000,
        raisedCents: 120000,
        spentCents: 30000,
        closingCashCents: 140000,
      },
    });

    // Zero home addresses ever appear anywhere in the output.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('742 Evergreen Terrace');
    expect(serialized).not.toContain('99 Oak Lane');
    expect(serialized).not.toContain('62701');
  });
});

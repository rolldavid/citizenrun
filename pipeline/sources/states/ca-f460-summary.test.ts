import { describe, expect, it } from 'vitest';
import {
  OAKLAND_F460_SUMMARY_URL,
  SF_F460_SELECT,
  SF_F460_SUMMARY_URL,
  oaklandCommitteeKey,
  parseOaklandF460Rows,
  parseSfF460SummaryRows,
} from './ca-f460-summary.ts';
import type { OaklandCommitteeMatch } from './ca-f460-summary.ts';

const TODAY = '2026-12-31';

describe('ca-f460-summary (San Francisco & Oakland)', () => {
  it('never selects city or zip columns in San Francisco Form 460 queries', () => {
    expect(SF_F460_SUMMARY_URL).toBe('https://data.sf.gov/resource/9ggq-m8hp.json');
    expect(OAKLAND_F460_SUMMARY_URL).toBe('https://data.oaklandca.gov/resource/rsxe-vvuw.json');
    const selected = [...SF_F460_SELECT] as string[];
    expect(selected.some((col) => /city|zip|addr|phone|email/iu.test(col))).toBe(false);
  });

  it('parses San Francisco Form 460 rows, replaces FiledOriginal with FiledAmendment, checks 12+13+14-15=16, and names calendarYear', () => {
    const result = parseSfF460SummaryRows({
      today: TODAY,
      filerRows: [
        {
          filer_nid: '1001',
          filer_name: 'Morgan Bay for Supervisor District 4 2026',
          candidate_name: 'Bay, Morgan',
        },
        {
          filer_nid: '1002',
          filer_name: 'Casey Fog for Mayor 2026',
          candidate_name: 'Fog, Casey',
        },
      ],
      summaryRows: [
        // Original filing for 1001 (superseded by FiledAmendment on later filing_date)
        {
          filing_id_number: '5001',
          filing_date: '2026-07-31T00:00:00.000',
          filing_type: 'FiledOriginal',
          start_date: '2026-01-01T00:00:00.000',
          end_date: '2026-06-30T00:00:00.000',
          filer_nid: '1001',
          filer_name: 'Morgan Bay for Supervisor District 4 2026',
          filer_type: 'Candidate or Officeholder',
          form_type: 'FPPC460',
          line_5_col_b: '40000.00',
          line_11_col_b: '10000.00',
          line_12_col_a: '5000.00',
          line_13_col_a: '40000.00',
          line_14_col_a: '0.00',
          line_15_col_a: '10000.00',
          line_16_col_a: '35000.00',
          filer_city: 'San Francisco',
          filer_zip: '94102',
        },
        // Amendment for 1001 (12: 5000 + 13: 41000 + 14: 200 - 15: 11200 = 16: 35000; line_5_col_b includes $2,000 in-kind)
        {
          filing_id_number: '5002',
          filing_date: '2026-08-05T00:00:00.000',
          filing_type: 'FiledAmendment',
          start_date: '2026-01-01T00:00:00.000',
          end_date: '2026-06-30T00:00:00.000',
          filer_nid: '1001',
          filer_name: 'Morgan Bay for Supervisor District 4 2026',
          filer_type: 'Candidate or Officeholder',
          form_type: 'FPPC460',
          line_5_col_b: '43000.00',
          line_11_col_b: '11200.00',
          line_12_col_a: '5000.00',
          line_13_col_a: '41000.00',
          line_14_col_a: '200.00',
          line_15_col_a: '11200.00',
          line_16_col_a: '35000.00',
        },
        // Imbalanced cash summary for 1002 (12+13+14-15 = 10000 !== 99999) -> MUST be held!
        {
          filing_id_number: '6001',
          filing_date: '2026-07-31T00:00:00.000',
          filing_type: 'FiledOriginal',
          start_date: '2026-01-01T00:00:00.000',
          end_date: '2026-06-30T00:00:00.000',
          filer_nid: '1002',
          filer_name: 'Casey Fog for Mayor 2026',
          filer_type: 'Candidate or Officeholder',
          form_type: 'FPPC460',
          line_5_col_b: '20000.00',
          line_11_col_b: '10000.00',
          line_12_col_a: '0.00',
          line_13_col_a: '20000.00',
          line_14_col_a: '0.00',
          line_15_col_a: '10000.00',
          line_16_col_a: '99999.00',
        },
        // Non-candidate PAC -> excluded
        {
          filing_id_number: '7001',
          filing_date: '2026-07-31T00:00:00.000',
          filing_type: 'FiledOriginal',
          start_date: '2026-01-01T00:00:00.000',
          end_date: '2026-06-30T00:00:00.000',
          filer_nid: '9999',
          filer_name: 'Bay Area Civic PAC',
          filer_type: 'General Purpose',
          form_type: 'FPPC460',
          line_5_col_b: '10000.00',
          line_11_col_b: '5000.00',
          line_12_col_a: '0.00',
          line_13_col_a: '10000.00',
          line_14_col_a: '0.00',
          line_15_col_a: '5000.00',
          line_16_col_a: '5000.00',
        },
      ],
    });

    expect(result.superseded).toBe(1);
    expect(result.held).toHaveLength(1);
    expect(result.held[0]?.reason).toBe('imbalanced_four_figures');
    expect(result.dropped['filer_not_candidate']).toBe(1);
    expect(result.latestByFiler).toHaveLength(1);

    const sf = result.latestByFiler[0];
    expect(sf).toMatchObject({
      scope: 'CA-SF',
      filerId: '1001',
      candidateName: 'Bay, Morgan',
      officeTypeId: 'city-council',
      district: '4',
      calendarYear: 2026,
      periodFrom: '2026-01-01',
      periodTo: '2026-06-30',
      filingDate: '2026-08-05',
      raisedYtdCents: 4300000,
      spentYtdCents: 1120000,
      cashOnHandCents: 3500000,
      inKindIncludedInRaised: true,
      inKindIncludedInCash: false,
      awaitingManualOfficeMatch: false,
    });
    expect(JSON.stringify(result)).not.toContain('94102');
  });

  it('parses Oakland Form 460 line rows, keeps only CTL and highest report_num, reuses shared cash validation, and applies manual committee match map', () => {
    const lineRow = (
      filerId: string,
      filerNaml: string,
      committeeType: string,
      reportNum: string,
      lineItem: string,
      amountA: string | null,
      amountB: string | null,
    ) => ({
      filer_id: filerId,
      filer_naml: filerNaml,
      committee_type: committeeType,
      form_type: 'F460',
      report_num: reportNum,
      from_date: '2026-01-01T00:00:00.000',
      thru_date: '2026-06-30T00:00:00.000',
      rpt_date: '2026-07-31T00:00:00.000',
      line_item: lineItem,
      amount_a: amountA,
      amount_b: amountB,
    });

    const matches = new Map<string, OaklandCommitteeMatch>([
      [
        oaklandCommitteeKey('Redwood for Oakland Mayor 2026'),
        {
          candidateName: 'Redwood, Taylor',
          officeTypeId: 'mayor',
          jurisdictionName: 'Oakland city',
          district: null,
        },
      ],
    ]);

    const result = parseOaklandF460Rows({
      today: TODAY,
      committeeMatches: matches,
      rows: [
        // CTL committee report_num 0 (superseded by report_num 1)
        lineRow(
          '1450001',
          'Redwood for Oakland Mayor 2026',
          'CTL',
          '0',
          '5',
          '10000.00',
          '10000.00',
        ),
        lineRow(
          '1450001',
          'Redwood for Oakland Mayor 2026',
          'CTL',
          '0',
          '11',
          '2000.00',
          '2000.00',
        ),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '0', '12', '1000.00', null),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '0', '13', '10000.00', null),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '0', '14', '0.00', null),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '0', '15', '2000.00', null),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '0', '16', '9000.00', null),
        // CTL committee report_num 1 (amendment -> replaces 0! 1000 + 15000 + 500 - 4000 = 12500)
        lineRow(
          '1450001',
          'Redwood for Oakland Mayor 2026',
          'CTL',
          '1',
          '5',
          '15000.00',
          '15500.00',
        ),
        lineRow(
          '1450001',
          'Redwood for Oakland Mayor 2026',
          'CTL',
          '1',
          '11',
          '4000.00',
          '4000.00',
        ),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '1', '12', '1000.00', null),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '1', '13', '15000.00', null),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '1', '14', '500.00', null),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '1', '15', '4000.00', null),
        lineRow('1450001', 'Redwood for Oakland Mayor 2026', 'CTL', '1', '16', '12500.00', null),
        // RCP and BMC committees -> MUST be excluded!
        lineRow('1450002', 'East Bay General PAC', 'RCP', '0', '5', '50000.00', '50000.00'),
        lineRow('1450003', 'Measure Z Ballot Committee', 'BMC', '0', '5', '25000.00', '25000.00'),
        // Unmatched CTL committee (office fields empty in Oakland -> flagged awaitingManualOfficeMatch)
        lineRow('1450004', 'Friends of Merritt 2026', 'CTL', '0', '5', '3000.00', '3000.00'),
        lineRow('1450004', 'Friends of Merritt 2026', 'CTL', '0', '11', '1000.00', '1000.00'),
        lineRow('1450004', 'Friends of Merritt 2026', 'CTL', '0', '12', '500.00', null),
        lineRow('1450004', 'Friends of Merritt 2026', 'CTL', '0', '13', '3000.00', null),
        lineRow('1450004', 'Friends of Merritt 2026', 'CTL', '0', '14', '0.00', null),
        lineRow('1450004', 'Friends of Merritt 2026', 'CTL', '0', '15', '1000.00', null),
        lineRow('1450004', 'Friends of Merritt 2026', 'CTL', '0', '16', '2500.00', null),
      ],
    });

    expect(result.superseded).toBe(1);
    expect(result.dropped['committee_type_rcp']).toBe(1);
    expect(result.dropped['committee_type_bmc']).toBe(1);
    expect(result.latestByFiler).toHaveLength(2);

    const mayor = result.latestByFiler.find((f) => f.filerId === '1450001');
    expect(mayor).toMatchObject({
      scope: 'CA-OAK',
      candidateName: 'Redwood, Taylor',
      officeTypeId: 'mayor',
      calendarYear: 2026,
      raisedYtdCents: 1550000,
      spentYtdCents: 400000,
      cashOnHandCents: 1250000,
      awaitingManualOfficeMatch: false,
    });

    const unmatched = result.latestByFiler.find((f) => f.filerId === '1450004');
    expect(unmatched).toMatchObject({
      scope: 'CA-OAK',
      candidateName: null,
      officeTypeId: null,
      cashOnHandCents: 250000,
      awaitingManualOfficeMatch: true,
    });
  });
});

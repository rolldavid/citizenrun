import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import {
  AZ_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  azTableDataUrl,
  extractAzDatedBalances,
  parseAzTableData,
  resolveAzFinanceOffice,
} from './az-summary.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-24';

describe('az-summary', () => {
  it('declares registered source id and caps endYear at today year', () => {
    expect(SOURCE_IDS).toEqual([AZ_SUMMARY_SOURCE_ID]);
    const url = azTableDataUrl(2025, 2028, TODAY);
    expect(url).toContain('startYear=2025');
    expect(url).toContain('endYear=2026');
    expect(url).not.toContain('endYear=2028');
  });

  it('holds undated cash as null, emits dated balances only, and NEVER adds cash across repeated rows', () => {
    const counts = emptySummaryCounts();
    const payload = JSON.stringify({
      data: [
        // Undated row from GetNEWTableData: raised & spent kept, cash MUST be held null!
        {
          EntityID: '10001',
          CandidateName: 'Undated, Arizona',
          OfficeName: 'Senator Dist 19',
          Income: '25570.00',
          Expense: '9719.15',
          CashOnHand: '247495.82',
        },
        // Dated row for a filer appearing on two offices: cash must NEVER be summed across rows!
        {
          EntityID: '10002',
          CandidateName: 'Dated, MultiOffice',
          OfficeName: 'Rep Dist 5',
          Income: '18284.78',
          Expense: '4765.21',
          CashOnHand: '22884.09',
          ReportEndDate: '2026-10-15',
        },
        {
          EntityID: '10002',
          CandidateName: 'Dated, MultiOffice',
          OfficeName: 'Senator Dist 5',
          Income: '18284.78',
          Expense: '4765.21',
          CashOnHand: '22884.09',
          ReportEndDate: '2026-10-15',
        },
        // Negative balance row: withheld as null (never clamped to 0).
        {
          EntityID: '10003',
          CandidateName: 'Negative, Arizona',
          OfficeName: 'Rep Dist 23',
          Income: '1000.00',
          Expense: '5000.00',
          CashOnHand: '-4000.00',
          ReportEndDate: '2026-10-15',
        },
      ],
    });

    const rows = parseAzTableData({ text: payload, today: TODAY, electionYear: 2026, counts });
    expect(rows).toHaveLength(4);

    const undated = rows.find((r) => r.filerId === '10001');
    expect(undated).toMatchObject({
      raisedCents: 2557000,
      spentCents: 971915,
      cashOnHandCents: null,
      reportDate: null,
    });
    expect(counts.undatedCashHeld).toBe(1);

    const neg = rows.find((r) => r.filerId === '10003');
    expect(neg?.cashOnHandCents).toBeNull();
    expect(counts.negativeWithheld).toBe(1);

    // Extracting dated balances produces exactly ONE balance for 10002 (NOT summed to 45768.18!).
    const balances = extractAzDatedBalances(rows, TODAY);
    expect(balances).toHaveLength(1);
    expect(balances[0]?.endingBalanceCents).toBe(2288409);
    expect(balances[0]?.reportDate).toBe('2026-10-15');
  });

  it('refuses and strips personal contact data (email, phone, home address) and drops transfers', () => {
    const counts = emptySummaryCounts();
    const payload = JSON.stringify({
      data: [
        {
          EntityID: '20001',
          FirstName: 'Clean',
          LastName: 'Arizonan',
          OfficeName: 'Governor',
          Income: '500000.00',
          Expense: '200000.00',
          Email: 'az.private@example.test',
          Phone: '602-555-0155',
          HomeAddress: '1700 W Washington St, Phoenix AZ',
        },
        {
          EntityID: '20002',
          CandidateName: 'Transfer, Skip',
          OfficeName: 'Governor',
          TransactionType: 'Transfer in Surplus from Prev Committee',
          Income: '10000.00',
        },
        {
          EntityID: '20003',
          CandidateName: '602-555-0199',
          OfficeName: 'Governor',
          Income: '1000.00',
        },
      ],
    });
    const rows = parseAzTableData({ text: payload, today: TODAY, counts });
    expect(rows).toHaveLength(1);
    expect(counts.transfersDropped).toBe(1);
    expect(counts.personalDataRejected).toBe(1);

    const body = JSON.stringify(rows);
    expect(body).not.toContain('az.private@example.test');
    expect(body).not.toContain('602-555-0155');
    expect(body).not.toContain('1700 W Washington St');
    expect(body).not.toContain('602-555-0199');
  });

  it('resolves Arizona legislative and statewide offices', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'az-senate-19',
        title: 'State Senator, District 19',
        jurisdictionKey: 'state:AZ',
        districtKey: 'tiger:sldu:04019',
        officeTypeId: 'state-senate',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'az-governor',
        title: 'Governor of Arizona',
        jurisdictionKey: 'state:AZ',
        districtKey: 'state:AZ',
        officeTypeId: 'governor',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveAzFinanceOffice('Senator Dist 19|19|', offices)).toBe('az-senate-19');
    expect(resolveAzFinanceOffice('Governor||', offices)).toBe('az-governor');
  });
});

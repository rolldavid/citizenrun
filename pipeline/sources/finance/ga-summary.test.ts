import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import {
  GA_SUMMARY_PAGE_SIZE,
  GA_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  buildGaSummaryRows,
  resolveGaFinanceOffice,
  selectGaNewestCandidates,
} from './ga-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';
import { parseVendorReportDateMap } from './vendor-portal.ts';
import type { VendorFinancialSummary } from './vendor-portal.ts';

const TODAY = '2026-12-24';

describe('ga-summary', () => {
  it('declares registered source id and respects the 100-row PeachFile page limit', () => {
    expect(SOURCE_IDS).toEqual([GA_SUMMARY_SOURCE_ID]);
    expect(GA_SUMMARY_PAGE_SIZE).toBe(100);
  });

  it('uses the dated summary call for cash and NEVER takes undated cash from the candidate list', () => {
    const counts = emptySummaryCounts();
    const candidates = selectGaNewestCandidates(
      [
        {
          filerEntityId: 1001,
          filerRegistrationGuid: 'guid-sen-7-old',
          candidateFirstName: 'Fixture',
          candidateLastName: 'Senator',
          office: 'State Senator',
          districtName: 'District 7',
          electionCycle: '2024',
          totalContributions: '1000.00',
          totalExpenditures: '500.00',
          // Undated list cash must NEVER leak into output when summary has no date.
          cashOnHand: '999999.99',
        },
        {
          filerEntityId: 1001,
          filerRegistrationGuid: 'guid-sen-7-new',
          candidateFirstName: 'Fixture',
          candidateLastName: 'Senator',
          office: 'State Senator',
          districtName: 'District 7',
          electionCycle: '2026',
          totalContributions: '133360.98',
          totalExpenditures: '91715.46',
          cashOnHand: '888888.88',
        },
        {
          filerEntityId: 1002,
          filerRegistrationGuid: 'guid-rep-11',
          candidateFirstName: 'Undated',
          candidateLastName: 'House',
          office: 'State Representative',
          districtName: 'District 11',
          electionCycle: '2026',
          totalContributions: '45700.00',
          totalExpenditures: '45030.32',
          cashOnHand: '65227.63',
        },
      ],
      TODAY,
      counts,
    );
    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.filerRegistrationGuid).toBe('guid-sen-7-new');

    const summariesByGuid = new Map<string, VendorFinancialSummary>([
      [
        'guid-sen-7-new',
        {
          raisedCents: 13336098,
          spentCents: 9171546,
          cashOnHandCents: 4349152,
          reportDate: '2026-10-25',
        },
      ],
      [
        'guid-rep-11',
        {
          raisedCents: 4570000,
          spentCents: 4503032,
          cashOnHandCents: 6522763,
          // Missing report date: cash MUST be held null!
          reportDate: null,
        },
      ],
    ]);

    const rows = buildGaSummaryRows({ candidates, summariesByGuid, today: TODAY, counts });
    expect(rows).toHaveLength(2);

    const sen = rows.find((r) => r.filerId === '1001');
    expect(sen).toMatchObject({
      state: 'GA',
      scope: 'state',
      filerName: 'Senator, Fixture',
      officeText: 'State Senator|7|',
      electionYear: 2026,
      raisedCents: 13336098,
      spentCents: 9171546,
      cashOnHandCents: 4349152,
      reportDate: '2026-10-25',
    });
    expect(sen).toBeDefined();
    if (sen !== undefined) {
      expect(datedCashBalance(sen, TODAY)).not.toBeNull();
    }

    const rep = rows.find((r) => r.filerId === '1002');
    expect(rep?.cashOnHandCents).toBeNull();
    expect(rep?.reportDate).toBeNull();
    expect(rep?.raisedCents).toBe(4570000);
    expect(rep?.spentCents).toBe(4503032);
    expect(counts.undatedCashHeld).toBe(1);
    expect(rep).toBeDefined();
    if (rep !== undefined) {
      expect(datedCashBalance(rep, TODAY)).toBeNull();
    }
  });

  it('withholds negative balances as null (never clamps to 0) and drops transfers', () => {
    const counts = emptySummaryCounts();
    const candidates = selectGaNewestCandidates(
      [
        {
          filerEntityId: 2001,
          filerRegistrationGuid: 'guid-neg',
          candidateFirstName: 'Negative',
          candidateLastName: 'Cash',
          office: 'Governor',
          electionCycle: '2026',
          totalContributions: '-100.00',
          totalExpenditures: '200.00',
        },
        {
          filerEntityId: 2002,
          filerRegistrationGuid: 'guid-xfer',
          candidateFirstName: 'Skip',
          candidateLastName: 'Transfer',
          office: 'Governor',
          transactionType: 'Surplus Transfer',
          electionCycle: '2026',
        },
      ],
      TODAY,
      counts,
    );
    expect(candidates).toHaveLength(1);
    expect(counts.transfersDropped).toBe(1);

    const summariesByGuid = new Map<string, VendorFinancialSummary>([
      [
        'guid-neg',
        {
          raisedCents: -10000,
          spentCents: 20000,
          cashOnHandCents: -5000,
          reportDate: '2026-10-25',
        },
      ],
    ]);
    const rows = buildGaSummaryRows({ candidates, summariesByGuid, today: TODAY, counts });
    expect(rows[0]?.raisedCents).toBeNull();
    expect(rows[0]?.cashOnHandCents).toBeNull();
    expect(rows[0]?.spentCents).toBe(20000);
  });

  it('refuses and strips personal contact data (email, phone, home address)', () => {
    const counts = emptySummaryCounts();
    const candidates = selectGaNewestCandidates(
      [
        {
          filerEntityId: 3001,
          filerRegistrationGuid: 'guid-clean',
          candidateFirstName: 'Clean',
          candidateLastName: 'Candidate',
          office: 'State Senator',
          districtName: 'District 7',
          electionCycle: '2026',
          candidateEmail: 'private.candidate@example.test',
          treasurerEmail: 'treasurer.secret@example.test',
          phoneNumber: '404-555-0199',
          homeAddress: '742 Evergreen Terrace, Atlanta GA',
        },
        {
          filerEntityId: 3002,
          filerRegistrationGuid: 'guid-pii-name',
          filerName: 'private.donor@example.test',
          office: 'State Senator',
          districtName: 'District 8',
          electionCycle: '2026',
        },
      ],
      TODAY,
      counts,
    );
    expect(candidates).toHaveLength(1);
    expect(counts.personalDataRejected).toBe(1);

    const rows = buildGaSummaryRows({
      candidates,
      summariesByGuid: new Map([
        [
          'guid-clean',
          {
            raisedCents: 10000,
            spentCents: 2000,
            cashOnHandCents: 8000,
            reportDate: '2026-10-25',
          },
        ],
      ]),
      today: TODAY,
    });
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain('private.candidate@example.test');
    expect(serialized).not.toContain('treasurer.secret@example.test');
    expect(serialized).not.toContain('404-555-0199');
    expect(serialized).not.toContain('742 Evergreen Terrace');
    expect(serialized).not.toContain('private.donor@example.test');
  });

  it('resolves Georgia legislative and statewide offices cleanly', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'ga-state-senate-district-7',
        title: 'State Senator, District 7',
        jurisdictionKey: 'state:GA',
        districtKey: 'tiger:sldu:13007',
        officeTypeId: 'state-senate',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ga-governor',
        title: 'Governor of Georgia',
        jurisdictionKey: 'state:GA',
        districtKey: 'state:GA',
        officeTypeId: 'governor',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveGaFinanceOffice('State Senator|7|', offices)).toBe('ga-state-senate-district-7');
    expect(resolveGaFinanceOffice('Governor||', offices)).toBe('ga-governor');
    expect(resolveGaFinanceOffice('State Senator|99|', offices)).toBeNull();
  });

  it('accepts live PeachFile guid and filerEntityID JSON keys alongside legacy keys', () => {
    const counts = emptySummaryCounts();
    const candidates = selectGaNewestCandidates(
      [
        {
          filerEntityID: 4101,
          guid: 'live-guid-sen-12',
          candidateFirstName: 'Synthetic',
          candidateLastName: 'Peachsenator',
          office: 'State Senator',
          districtName: 'District 12',
          electionYear: '2026',
          totalRaised: '82500.50',
          totalSpent: '41200.25',
        },
        {
          filerEntityID: '4102',
          guid: 'live-guid-gov-1',
          candidateFirstName: 'Example',
          candidateLastName: 'Peachgov',
          office: 'Governor',
          electionCycle: '2026',
          totalContributions: '250000.00',
          totalExpenditures: '110000.00',
        },
      ],
      TODAY,
      counts,
    );

    expect(counts.rowsRead).toBe(2);
    expect(counts.incompleteSkipped).toBe(0);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      filerId: '4101',
      filerRegistrationGuid: 'live-guid-sen-12',
      filerName: 'Peachsenator, Synthetic',
      office: 'State Senator',
      district: '12',
      electionYear: 2026,
      listRaisedCents: 8_250_050,
      listSpentCents: 4_120_025,
    });
    expect(candidates[1]).toMatchObject({
      filerId: '4102',
      filerRegistrationGuid: 'live-guid-gov-1',
      filerName: 'Peachgov, Example',
      office: 'Governor',
      electionYear: 2026,
    });

    const reportDatesByGuid = parseVendorReportDateMap(
      [
        { guid: 'live-guid-sen-12', endDate: '2026-10-25' },
        { guid: 'live-guid-gov-1', reportEndDate: '2026-09-30' },
      ],
      TODAY,
    );
    const summariesByGuid = new Map<string, VendorFinancialSummary>([
      [
        'live-guid-sen-12',
        {
          raisedCents: 8_250_050,
          spentCents: 4_120_025,
          cashOnHandCents: 4_130_025,
          reportDate: null,
        },
      ],
      [
        'live-guid-gov-1',
        {
          raisedCents: 25_000_000,
          spentCents: 11_000_000,
          cashOnHandCents: 14_000_000,
          reportDate: null,
        },
      ],
    ]);

    const rows = buildGaSummaryRows({
      candidates,
      summariesByGuid,
      reportDatesByGuid,
      today: TODAY,
      counts,
    });
    expect(rows).toHaveLength(2);
    const sen = rows.find((r) => r.filerId === '4101');
    expect(sen).toMatchObject({
      cashOnHandCents: 4_130_025,
      reportDate: '2026-10-25',
    });
    expect(sen !== undefined ? datedCashBalance(sen, TODAY) : null).toMatchObject({
      endingBalanceCents: 4_130_025,
      reportDate: '2026-10-25',
    });
  });
});

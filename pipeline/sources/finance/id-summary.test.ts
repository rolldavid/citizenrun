import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import {
  ID_MAX_SKIPPED_RATIO,
  ID_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  buildIdSummaryRows,
  idSkippedRatio,
  resolveIdFinanceOffice,
  selectIdNewestCandidates,
} from './id-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';
import type { VendorFinancialSummary } from './vendor-portal.ts';

const TODAY = '2026-12-24';

describe('id-summary', () => {
  it('declares registered source id', () => {
    expect(SOURCE_IDS).toEqual([ID_SUMMARY_SOURCE_ID]);
  });

  it('covers state and local offices, keeps newest year only, and uses dated summary call for cash', () => {
    const counts = emptySummaryCounts();
    const candidates = selectIdNewestCandidates(
      [
        // Older second row with stale balance — MUST be ignored in favor of 2026 row.
        {
          filerEntityID: 501,
          filerRegistrationGuid: 'id-guid-old',
          filerName: 'Member, Idaho',
          office: 'State Representative',
          cityDistrict: 'Legislative District 26',
          jurisdiction: 'State of Idaho',
          electionYear: 2024,
          totalRaised: '20000.00',
          totalSpent: '15000.00',
          balanceOfFunds: '5000.00',
        },
        {
          filerEntityID: 501,
          filerRegistrationGuid: 'id-guid-2026',
          filerName: 'Member, Idaho',
          office: 'State Representative',
          cityDistrict: 'Legislative District 26',
          jurisdiction: 'State of Idaho',
          electionYear: 2026,
          totalRaised: '49005.40',
          totalSpent: '37896.73',
          // Undated list balance MUST NOT be used without summary reportEndDate.
          balanceOfFunds: '99999.00',
        },
        // Local county commissioner office.
        {
          filerEntityID: 901,
          filerRegistrationGuid: 'id-guid-local',
          candidateFirstName: 'Local',
          candidateLastName: 'Official',
          office: 'County Commissioner',
          cityDistrict: 'District 2',
          jurisdiction: 'Ada County',
          electionYear: 2026,
          totalRaised: '12500.00',
          totalSpent: '8000.00',
        },
      ],
      TODAY,
      counts,
    );
    expect(candidates).toHaveLength(2);
    expect(candidates.find((c) => c.filerId === '501')?.filerRegistrationGuid).toBe('id-guid-2026');
    expect(candidates.find((c) => c.filerId === '901')?.scope).toBe('local');

    const summariesByGuid = new Map<string, VendorFinancialSummary>([
      [
        'id-guid-2026',
        {
          raisedCents: 4900540,
          spentCents: 3789673,
          cashOnHandCents: 1110867,
          reportDate: '2026-11-30',
        },
      ],
      [
        'id-guid-local',
        {
          raisedCents: 1250000,
          spentCents: 800000,
          cashOnHandCents: 450000,
          reportDate: '2026-11-30',
        },
      ],
    ]);

    const rows = buildIdSummaryRows({ candidates, summariesByGuid, today: TODAY, counts });
    expect(rows).toHaveLength(2);

    const stateRow = rows.find((r) => r.filerId === '501');
    expect(stateRow).toMatchObject({
      state: 'ID',
      scope: 'state',
      electionYear: 2026,
      raisedCents: 4900540,
      spentCents: 3789673,
      cashOnHandCents: 1110867,
      reportDate: '2026-11-30',
    });

    const localRow = rows.find((r) => r.filerId === '901');
    expect(localRow).toMatchObject({
      state: 'ID',
      scope: 'local',
      jurisdictionText: 'Ada County',
      officeText: 'County Commissioner|2|Ada County',
      cashOnHandCents: 450000,
      reportDate: '2026-11-30',
    });
    expect(localRow).toBeDefined();
    if (localRow !== undefined) {
      expect(datedCashBalance(localRow, TODAY)).not.toBeNull();
    }
  });

  it('withholds negative balances (Idaho has negative cash rows) and undated cash without clamping', () => {
    const counts = emptySummaryCounts();
    const candidates = selectIdNewestCandidates(
      [
        {
          filerEntityID: 601,
          filerRegistrationGuid: 'id-neg',
          filerName: 'Negative, Balance',
          office: 'State Senator',
          cityDistrict: 'District 20',
          electionYear: 2026,
        },
        {
          filerEntityID: 602,
          filerRegistrationGuid: 'id-undated',
          filerName: 'NoDate, Candidate',
          office: 'State Senator',
          cityDistrict: 'District 21',
          electionYear: 2026,
        },
      ],
      TODAY,
      counts,
    );
    const summariesByGuid = new Map<string, VendorFinancialSummary>([
      [
        'id-neg',
        {
          raisedCents: 500000,
          spentCents: 600000,
          cashOnHandCents: -100000,
          reportDate: '2026-11-30',
        },
      ],
      [
        'id-undated',
        {
          raisedCents: 100000,
          spentCents: 20000,
          cashOnHandCents: 80000,
          reportDate: null,
        },
      ],
    ]);

    const rows = buildIdSummaryRows({ candidates, summariesByGuid, today: TODAY, counts });
    expect(rows.find((r) => r.filerId === '601')?.cashOnHandCents).toBeNull();
    expect(rows.find((r) => r.filerId === '602')?.cashOnHandCents).toBeNull();
    expect(counts.negativeWithheld).toBe(1);
    expect(counts.undatedCashHeld).toBe(1);
  });

  it('refuses and strips personal contact data (email, phone, home address)', () => {
    const counts = emptySummaryCounts();
    const candidates = selectIdNewestCandidates(
      [
        {
          filerEntityID: 701,
          filerRegistrationGuid: 'id-clean',
          candidateFirstName: 'Jane',
          candidateLastName: 'Idahoan',
          office: 'State Senator',
          cityDistrict: 'District 10',
          electionYear: 2026,
          email: 'jane.private@example.test',
          phone: '208-555-0144',
          homeAddress: '101 Boise Ave, Boise ID 83702',
        },
        {
          filerEntityID: 702,
          filerRegistrationGuid: 'id-pii',
          filerName: '208-555-0199',
          office: 'State Senator',
          cityDistrict: 'District 11',
          electionYear: 2026,
        },
      ],
      TODAY,
      counts,
    );
    expect(candidates).toHaveLength(1);
    expect(counts.personalDataRejected).toBe(1);
    const rows = buildIdSummaryRows({
      candidates,
      summariesByGuid: new Map([
        [
          'id-clean',
          {
            raisedCents: 100000,
            spentCents: 25000,
            cashOnHandCents: 75000,
            reportDate: '2026-11-30',
          },
        ],
      ]),
      today: TODAY,
    });
    const body = JSON.stringify(rows);
    expect(body).not.toContain('jane.private@example.test');
    expect(body).not.toContain('208-555-0144');
    expect(body).not.toContain('101 Boise Ave');
    expect(body).not.toContain('208-555-0199');
  });

  it('resolves both Idaho state and local offices', () => {
    const jurisdictions: ContestJurisdiction[] = [
      { key: 'state:ID', kind: 'state', name: 'Idaho', parentKey: null },
      { key: 'census:id-ada-county', kind: 'county', name: 'Ada County', parentKey: 'state:ID' },
    ];
    const offices: ContestOffice[] = [
      {
        slug: 'id-house-26',
        title: 'State Representative, District 26',
        jurisdictionKey: 'state:ID',
        districtKey: 'tiger:sldl:16026',
        officeTypeId: 'state-house',
        seats: 2,
        placeholder: false,
      },
      {
        slug: 'id-ada-county-commissioner-2',
        title: 'County Commissioner, District 2',
        jurisdictionKey: 'census:id-ada-county',
        districtKey: 'local:ada:2',
        officeTypeId: 'county-commissioner',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveIdFinanceOffice('State Representative|26|', offices, jurisdictions)).toBe(
      'id-house-26',
    );
    expect(resolveIdFinanceOffice('County Commissioner|2|Ada County', offices, jurisdictions)).toBe(
      'id-ada-county-commissioner-2',
    );
  });

  it('reads guid and seatZone, treats zero without reportEndDate as no-report, and measures skip rate', () => {
    const counts = emptySummaryCounts();
    const candidates = selectIdNewestCandidates(
      [
        {
          filerEntityID: 801,
          guid: 'id-live-guid-1',
          filerName: 'Synthetic, Pat',
          office: 'School Trustee',
          seatZone: 'Zone 4',
          jurisdiction: 'Boise School District',
          electionYear: 2026,
          totalRaised: '0.00',
          totalSpent: '0.00',
          balanceOfFunds: '0.00',
        },
        {
          filerEntityID: 802,
          guid: 'id-live-guid-2',
          filerName: 'Synthetic, Quinn',
          office: 'State Representative',
          cityDistrict: 'District 15',
          seatZone: 'Seat A',
          jurisdiction: 'State of Idaho',
          electionYear: 2026,
          totalRaised: '15000.00',
          totalSpent: '9000.00',
          balanceOfFunds: '6000.00',
        },
        // Incomplete row missing guid -> skipped.
        {
          filerEntityID: 803,
          filerName: 'Missing, Guid',
          office: 'State Senator',
        },
      ],
      TODAY,
      counts,
    );
    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.filerRegistrationGuid).toBe('id-live-guid-1');
    expect(candidates[0]?.seatZone).toBe('Zone 4');
    expect(idSkippedRatio(counts)).toBeGreaterThan(ID_MAX_SKIPPED_RATIO);

    const rows = buildIdSummaryRows({
      candidates,
      summariesByGuid: new Map<string, VendorFinancialSummary>([
        [
          'id-live-guid-2',
          {
            raisedCents: null,
            spentCents: null,
            cashOnHandCents: null,
            reportDate: '2026-11-30',
          },
        ],
      ]),
      today: TODAY,
      counts,
    });

    // Zero figures without reportEndDate are treated as no-report (null), not $0.
    const noReportRow = rows.find((r) => r.filerId === '801');
    expect(noReportRow).toMatchObject({
      raisedCents: null,
      spentCents: null,
      cashOnHandCents: null,
      reportDate: null,
    });

    // Dated row falls back to balanceOfFunds when summary provides reportEndDate.
    const datedRow = rows.find((r) => r.filerId === '802');
    expect(datedRow).toMatchObject({
      raisedCents: 1_500_000,
      spentCents: 900_000,
      cashOnHandCents: 600_000,
      reportDate: '2026-11-30',
    });
  });
});

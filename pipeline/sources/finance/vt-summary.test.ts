import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import {
  SOURCE_IDS,
  VT_SUMMARY_SOURCE_ID,
  buildVtSummaryRows,
  resolveVtFinanceOffice,
  selectVtNewestCandidates,
} from './vt-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';
import { parseVendorSummary } from './vendor-portal.ts';
import type { VendorFinancialSummary } from './vendor-portal.ts';

const TODAY = '2026-12-24';

describe('vt-summary', () => {
  it('declares registered source id', () => {
    expect(SOURCE_IDS).toEqual([VT_SUMMARY_SOURCE_ID]);
  });

  it('strictly uses electionCycle and NEVER electionYear (registration year)', () => {
    const candidates = selectVtNewestCandidates(
      [
        {
          filerEntityId: 801,
          filerRegistrationGuid: 'vt-guid-1',
          candidateFirstName: 'Fixture',
          candidateLastName: 'Vermonter',
          office: 'State Representative',
          districtName: 'District 4',
          // Registration year is 2016; electionCycle is 2026 — MUST pick 2026!
          electionYear: 2016,
          electionCycle: '2026 General Election',
        },
        {
          filerEntityId: 802,
          filerRegistrationGuid: 'vt-guid-2',
          candidateFirstName: 'NoCycle',
          candidateLastName: 'Filer',
          office: 'State Senator',
          districtName: 'District 2',
          // Has only registration electionYear and NO electionCycle -> electionYear MUST be null!
          electionYear: 2018,
        },
      ],
      TODAY,
    );
    expect(candidates).toHaveLength(2);
    expect(candidates.find((c) => c.filerId === '801')?.electionYear).toBe(2026);
    expect(candidates.find((c) => c.filerId === '802')?.electionYear).toBeNull();
  });

  it('reads raised, spent, and dated cash strictly from the summary + filing endpoints', () => {
    const counts = emptySummaryCounts();
    const candidates = selectVtNewestCandidates(
      [
        {
          filerEntityId: 810,
          filerRegistrationGuid: 'vt-guid-810',
          candidateFirstName: 'Dated',
          candidateLastName: 'Member',
          office: 'Governor',
          electionCycle: '2026',
          // Candidate list values are ignored in favor of summary endpoint.
          totalContributions: '999999.00',
          cashOnHand: '888888.00',
        },
        {
          filerEntityId: 811,
          filerRegistrationGuid: 'vt-guid-811',
          candidateFirstName: 'Undated',
          candidateLastName: 'Member',
          office: 'State Treasurer',
          electionCycle: '2026',
        },
      ],
      TODAY,
      counts,
    );

    const summariesByGuid = new Map<string, VendorFinancialSummary>([
      [
        'vt-guid-810',
        {
          raisedCents: 1500000,
          spentCents: 1100000,
          cashOnHandCents: 400000,
          reportDate: null,
        },
      ],
      [
        'vt-guid-811',
        {
          raisedCents: 500000,
          spentCents: 200000,
          cashOnHandCents: 300000,
          reportDate: null,
        },
      ],
    ]);
    // Filing endpoint supplies the report period end date for filer 810 only.
    const reportDatesByGuid = new Map<string, string>([['vt-guid-810', '2026-12-12']]);

    const rows = buildVtSummaryRows({
      candidates,
      summariesByGuid,
      reportDatesByGuid,
      today: TODAY,
      counts,
    });
    const dated = rows.find((r) => r.filerId === '810');
    expect(dated).toMatchObject({
      raisedCents: 1500000,
      spentCents: 1100000,
      cashOnHandCents: 400000,
      reportDate: '2026-12-12',
    });
    expect(dated).toBeDefined();
    if (dated !== undefined) {
      expect(datedCashBalance(dated, TODAY)).not.toBeNull();
    }

    const undated = rows.find((r) => r.filerId === '811');
    expect(undated?.cashOnHandCents).toBeNull();
    expect(undated?.reportDate).toBeNull();
    expect(counts.undatedCashHeld).toBe(1);
  });

  it('refuses and strips personal contact data (email, phone, home address)', () => {
    const counts = emptySummaryCounts();
    const candidates = selectVtNewestCandidates(
      [
        {
          filerEntityId: 820,
          filerRegistrationGuid: 'vt-guid-clean',
          candidateFirstName: 'Clean',
          candidateLastName: 'Candidate',
          office: 'Governor',
          electionCycle: '2026',
          email: 'vt.private@example.test',
          phone: '802-555-0123',
          homeAddress: '10 State Street, Montpelier VT',
        },
        {
          filerEntityId: 821,
          filerRegistrationGuid: 'vt-guid-bad',
          filerName: 'bad.contact@example.test',
          office: 'Governor',
          electionCycle: '2026',
        },
      ],
      TODAY,
      counts,
    );
    expect(candidates).toHaveLength(1);
    expect(counts.personalDataRejected).toBe(1);
    const rows = buildVtSummaryRows({
      candidates,
      summariesByGuid: new Map([
        [
          'vt-guid-clean',
          {
            raisedCents: 200000,
            spentCents: 50000,
            cashOnHandCents: 150000,
            reportDate: '2026-11-14',
          },
        ],
      ]),
      today: TODAY,
    });
    const body = JSON.stringify(rows);
    expect(body).not.toContain('vt.private@example.test');
    expect(body).not.toContain('802-555-0123');
    expect(body).not.toContain('10 State Street');
    expect(body).not.toContain('bad.contact@example.test');
  });

  it('resolves Vermont statewide offices cleanly', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'vt-governor',
        title: 'Governor of Vermont',
        jurisdictionKey: 'state:VT',
        districtKey: 'state:VT',
        officeTypeId: 'governor',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveVtFinanceOffice('Governor||', offices)).toBe('vt-governor');
  });

  it('reads current Vermont API keys (entityID, registrationGuid, town, endBalance, lastFilingDate) without computing cash from raised minus spent', () => {
    const counts = emptySummaryCounts();
    const candidates = selectVtNewestCandidates(
      [
        {
          entityID: 905,
          registrationGuid: 'vt-live-guid-905',
          candidateFirstName: 'Maple',
          candidateLastName: 'Valley',
          office: 'Mayor',
          town: 'Burlington',
          electionYear: 2020,
          electionCycle: '2025-2026 General Election',
          totalContributions: '12500.00',
          totalExpenditures: '9000.00',
        },
        {
          entityID: 906,
          registrationGuid: 'vt-live-guid-906',
          candidateFirstName: 'Cedar',
          candidateLastName: 'Ridge',
          office: 'State Representative',
          districtName: 'Chittenden-12',
          electionCycle: '2026',
          totalContributions: '4000.00',
          totalExpenditures: '4500.00',
        },
      ],
      TODAY,
      counts,
    );
    expect(counts.incompleteSkipped).toBe(0);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      filerId: '905',
      filerRegistrationGuid: 'vt-live-guid-905',
      scope: 'local',
      jurisdictionText: 'Burlington',
      electionYear: 2026,
      listRaisedCents: 1250000,
      listSpentCents: 900000,
    });

    // Detail call supplies endBalance (with carryover from prior cycle, NOT raised - spent) and lastFilingDate.
    const detail905 = parseVendorSummary(
      JSON.stringify({
        data: {
          endBalance: '6800.50',
          lastFilingDate: '2026-12-15T00:00:00Z',
        },
      }),
      TODAY,
    );
    const detail906 = parseVendorSummary(
      JSON.stringify({
        data: {
          endBalance: '1200.00',
          lastFilingDate: '2026-12-14',
        },
      }),
      TODAY,
    );
    expect(detail905).toEqual({
      raisedCents: null,
      spentCents: null,
      cashOnHandCents: 680050,
      reportDate: '2026-12-15',
    });
    expect(detail906?.cashOnHandCents).toBe(120000);

    const summariesByGuid = new Map<string, VendorFinancialSummary>();
    if (detail905 !== null) summariesByGuid.set('vt-live-guid-905', detail905);
    if (detail906 !== null) summariesByGuid.set('vt-live-guid-906', detail906);

    const rows = buildVtSummaryRows({
      candidates,
      summariesByGuid,
      today: TODAY,
      counts,
    });
    const mayor = rows.find((r) => r.filerId === '905');
    expect(mayor).toMatchObject({
      scope: 'local',
      jurisdictionText: 'Burlington',
      raisedCents: 1250000,
      spentCents: 900000,
      // 680050 from endBalance, NOT 1250000 - 900000 = 350000!
      cashOnHandCents: 680050,
      reportDate: '2026-12-15',
    });
    const rep = rows.find((r) => r.filerId === '906');
    expect(rep).toMatchObject({
      raisedCents: 400000,
      spentCents: 450000,
      // 120000 from carryover endBalance, NOT 400000 - 450000 = -50000!
      cashOnHandCents: 120000,
      reportDate: '2026-12-14',
    });
  });
});

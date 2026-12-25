import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import {
  MD_LOCAL_JURISDICTIONS,
  MD_STATE_JURISDICTION_ID,
  MD_SUMMARY_PAGE_SIZE,
  MD_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  parseMdCommitteeSummaries,
  resolveMdFinanceOffice,
} from './md-summary.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-24';

describe('md-summary', () => {
  it('declares registered source id and uses pageSize 100 and the five local jurisdiction ids', () => {
    expect(SOURCE_IDS).toEqual([MD_SUMMARY_SOURCE_ID]);
    expect(MD_SUMMARY_PAGE_SIZE).toBe(100);
    expect(
      Object.keys(MD_LOCAL_JURISDICTIONS)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual([5, 6, 7, 19, 20]);
  });

  it('reads raised and spent for state and local committees, drops party central committees, and holds undated cash null', () => {
    const counts = emptySummaryCounts();
    const stateRows = parseMdCommitteeSummaries({
      jurisdictionId: MD_STATE_JURISDICTION_ID,
      today: TODAY,
      counts,
      items: [
        {
          filingEntityId: 4001,
          candidateFirstName: 'Fixture',
          candidateLastName: 'Delegate',
          officeSought: 'House of Delegates',
          district: '18',
          electionCycle: '2026',
          totalContributions: '121356.00',
          totalExpenditures: '103575.13',
          // Undated cash on hand MUST be held null (MDCRIS lacks reportEndDate).
          cashOnHand: '17780.87',
        },
        {
          filingEntityId: 4002,
          candidateFirstName: 'Party',
          candidateLastName: 'Member',
          officeSought: 'Democratic Central Committee',
          electionCycle: '2026',
          totalContributions: '500.00',
          totalExpenditures: '100.00',
        },
      ],
    });
    expect(stateRows).toHaveLength(1);
    expect(stateRows[0]).toMatchObject({
      state: 'MD',
      scope: 'state',
      filerId: '4001',
      filerName: 'Delegate, Fixture',
      officeText: 'House of Delegates|18|',
      electionYear: 2026,
      raisedCents: 12135600,
      spentCents: 10357513,
      cashOnHandCents: null,
      reportDate: null,
    });
    expect(counts.undatedCashHeld).toBe(1);

    const localRows = parseMdCommitteeSummaries({
      jurisdictionId: 19,
      today: TODAY,
      items: [
        {
          filingEntityId: 9001,
          candidateFirstName: 'County',
          candidateLastName: 'Exec',
          officeSought: 'County Executive',
          electionCycle: '2026',
          totalContributions: '250000.00',
          totalExpenditures: '190000.00',
        },
      ],
    });
    expect(localRows).toHaveLength(1);
    expect(localRows[0]).toMatchObject({
      scope: 'local',
      jurisdictionText: 'Montgomery County',
      officeText: 'County Executive||Montgomery County',
      raisedCents: 25000000,
      spentCents: 19000000,
      cashOnHandCents: null,
    });
  });

  it('withholds negative totals without clamping to 0 and drops transfers', () => {
    const counts = emptySummaryCounts();
    const rows = parseMdCommitteeSummaries({
      jurisdictionId: MD_STATE_JURISDICTION_ID,
      today: TODAY,
      counts,
      items: [
        {
          filingEntityId: 4100,
          candidateFirstName: 'Neg',
          candidateLastName: 'Totals',
          officeSought: 'Attorney General',
          totalContributions: '-250.00',
          totalExpenditures: '1000.00',
        },
        {
          filingEntityId: 4101,
          candidateFirstName: 'Skip',
          candidateLastName: 'Transfer',
          officeSought: 'Attorney General',
          committeeType: 'Committee Transfer',
          totalContributions: '500.00',
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.raisedCents).toBeNull();
    expect(rows[0]?.spentCents).toBe(100000);
    expect(counts.transfersDropped).toBe(1);
    expect(counts.negativeWithheld).toBe(1);
  });

  it('refuses and strips personal contact data (email, phone, home address)', () => {
    const counts = emptySummaryCounts();
    const rows = parseMdCommitteeSummaries({
      jurisdictionId: 6,
      today: TODAY,
      counts,
      items: [
        {
          filingEntityId: 6001,
          candidateFirstName: 'Clean',
          candidateLastName: 'Mayor',
          officeSought: 'Mayor',
          totalContributions: '50000.00',
          totalExpenditures: '10000.00',
          chairEmail: 'chair@example.test',
          treasurerPhone: '410-555-0188',
          mailingAddress: '500 Charles Street, Baltimore MD',
        },
        {
          filingEntityId: 6002,
          candidateName: 'secret.person@example.test',
          officeSought: 'Mayor',
          totalContributions: '100.00',
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(counts.personalDataRejected).toBe(1);
    const body = JSON.stringify(rows);
    expect(body).not.toContain('chair@example.test');
    expect(body).not.toContain('410-555-0188');
    expect(body).not.toContain('500 Charles Street');
    expect(body).not.toContain('secret.person@example.test');
  });

  it('resolves Maryland state and local offices', () => {
    const jurisdictions: ContestJurisdiction[] = [
      { key: 'state:MD', kind: 'state', name: 'Maryland', parentKey: null },
      {
        key: 'census:md-montgomery-county',
        kind: 'county',
        name: 'Montgomery County',
        parentKey: 'state:MD',
      },
    ];
    const offices: ContestOffice[] = [
      {
        slug: 'md-house-18',
        title: 'House of Delegates, District 18',
        jurisdictionKey: 'state:MD',
        districtKey: 'tiger:sldl:24018',
        officeTypeId: 'state-house',
        seats: 3,
        placeholder: false,
      },
      {
        slug: 'md-montgomery-county-executive',
        title: 'County Executive',
        jurisdictionKey: 'census:md-montgomery-county',
        districtKey: 'census:md-montgomery-county',
        officeTypeId: 'county-executive',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveMdFinanceOffice('House of Delegates|18|', offices, jurisdictions)).toBe(
      'md-house-18',
    );
    expect(
      resolveMdFinanceOffice('County Executive||Montgomery County', offices, jurisdictions),
    ).toBe('md-montgomery-county-executive');
  });
});

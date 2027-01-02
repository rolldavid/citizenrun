import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import {
  SD_API_BASE,
  SD_SEARCH_URL,
  SD_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  buildSdSummaryRow,
  matchSdCommitteesToOfficeholders,
  parseSdCommitteesPage,
  parseSdFilingRecord,
  resolveSdFinanceOffice,
  sdCommitteeFilingsUrl,
  sdCommitteePageUrl,
  sdCommitteesPageUrl,
  sdFilingRecordUrl,
  selectSdNewestDisclosure,
} from './sd-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-31';

describe('sd-summary', () => {
  it('declares registered source id and targets the new official South Dakota API', () => {
    expect(SOURCE_IDS).toEqual([SD_SUMMARY_SOURCE_ID]);
    expect(SD_SEARCH_URL).toBe('https://api.sdcfr.sdsos.gov/v1/public/south_dakota/committees');
    expect(sdCommitteesPageUrl(3)).toBe(`${SD_API_BASE}/committees?page=3`);
    expect(sdCommitteeFilingsUrl('fixture-house-committee', 1)).toBe(
      `${SD_API_BASE}/filings?committee=fixture-house-committee&page=1`,
    );
    expect(sdFilingRecordUrl('filing-9001')).toBe(`${SD_API_BASE}/filings/filing-9001/record`);
    expect(sdCommitteePageUrl('fixture-house-committee')).toBe(
      'https://sdcfr.sdsos.gov/committees/fixture-house-committee',
    );
  });

  it('filters candidate committees, picks newest disclosure with periodEnd, and parses balanced records', () => {
    const counts = emptySummaryCounts();
    const page = parseSdCommitteesPage(
      {
        data: [
          {
            committeeType: 'Legislative Committee',
            name: 'Friends of Morgan Prairie',
            office: 'State Representative',
            slug: 'friends-of-morgan-prairie',
            email: 'private.sd@example.test',
            phone: '605-555-0199',
            address: '100 Capitol Ave, Pierre SD 57501',
          },
          {
            committeeType: 'Statewide Candidate Committee',
            name: 'Casey Badlands for Governor',
            office: 'Governor',
            slug: 'casey-badlands-for-governor',
          },
          {
            committeeType: 'Political Action Committee',
            name: 'Plains Civic PAC',
            office: 'Statewide',
            slug: 'plains-civic-pac',
          },
          {
            committeeType: 'Legislative Committee',
            name: 'bad.email@example.test',
            office: 'State Senator',
            slug: 'bad-email-committee',
          },
        ],
        meta: { currentPage: 1, lastPage: 23 },
      },
      1,
      counts,
    );
    expect(page).not.toBeNull();
    expect(page?.hasMore).toBe(true);
    expect(page?.committees).toHaveLength(2);
    expect(counts.personalDataRejected).toBe(1);
    expect(JSON.stringify(page)).not.toContain('private.sd@example.test');
    expect(JSON.stringify(page)).not.toContain('605-555-0199');
    expect(JSON.stringify(page)).not.toContain('100 Capitol Ave');

    // Filings: supplemental without periodEnd is excluded; newest periodEnd then newest filed wins.
    const newest = selectSdNewestDisclosure(
      {
        data: [
          {
            id: 'supp-99',
            type: 'supplemental',
            periodEnd: null,
            filed: '2026-11-01',
          },
          {
            id: 'disc-old',
            type: 'disclosure',
            periodStart: '2026-01-01',
            periodEnd: '2026-05-18',
            filed: '2026-05-20',
          },
          {
            id: 'disc-orig',
            type: 'disclosure',
            periodStart: '2026-05-19',
            periodEnd: '2026-10-19',
            filed: '2026-10-20',
          },
          {
            id: 'disc-amended',
            type: 'disclosure',
            periodStart: '2026-05-19',
            periodEnd: '2026-10-19',
            filed: '2026-10-25',
          },
        ],
      },
      TODAY,
    );
    expect(newest).toMatchObject({
      id: 'disc-amended',
      periodEnd: '2026-10-19',
      filedDate: '2026-10-25',
      electionYear: 2026,
    });

    const parsedRecord = parseSdFilingRecord({
      balanceOpening: '6546.63',
      receipts: '1100.00',
      disbursements: '500.00',
      balanceClosing: '7146.63',
    });
    expect(parsedRecord).toEqual({
      kind: 'record',
      record: {
        openingCents: 654663,
        receiptsCents: 110000,
        disbursementsCents: 50000,
        closingCents: 714663,
        balancesWithinTolerance: true,
      },
    });

    const committee = page?.committees.find((c) => c.slug === 'friends-of-morgan-prairie');
    expect(committee).toBeDefined();
    expect(newest).not.toBeNull();
    if (committee === undefined || newest === null || parsedRecord.kind !== 'record') {
      return;
    }
    const row = buildSdSummaryRow({
      committee,
      filing: newest,
      record: parsedRecord.record,
      counts,
    });
    expect(row).toMatchObject({
      state: 'SD',
      filerId: 'friends-of-morgan-prairie',
      raisedCents: 110000,
      spentCents: 50000,
      cashOnHandCents: 714663,
      reportDate: '2026-10-19',
    });
    if (row !== null) {
      expect(datedCashBalance(row, TODAY)).not.toBeNull();
    }
  });

  it('treats empty record figures as paper scans, skips unbalanced records, and withholds negative closing cash', () => {
    // Paper scan -> empty figures MUST NOT become 0.
    expect(
      parseSdFilingRecord({
        balanceOpening: null,
        receipts: '',
        disbursements: null,
        balanceClosing: '',
      }),
    ).toEqual({ kind: 'scan' });

    // Unbalanced record -> skipped and counted.
    const unbalanced = parseSdFilingRecord({
      balanceOpening: 1000,
      receipts: 500,
      disbursements: 200,
      balanceClosing: 9999,
    });
    expect(unbalanced.kind).toBe('record');
    if (unbalanced.kind === 'record') {
      expect(unbalanced.record.balancesWithinTolerance).toBe(false);
    }

    const counts = emptySummaryCounts();
    const committee = {
      slug: 'fixture-senator-committee',
      committeeType: 'Legislative Committee',
      name: 'Taylor Dakota for Senate',
      office: 'State Senator',
      district: null,
    };
    const filing = {
      id: 'disc-1',
      type: 'disclosure',
      periodStart: '2026-01-01',
      periodEnd: '2026-10-19',
      filedDate: '2026-10-20',
      electionYear: 2026,
    };
    if (unbalanced.kind === 'record') {
      expect(
        buildSdSummaryRow({ committee, filing, record: unbalanced.record, counts }),
      ).toBeNull();
      expect(counts.unbalancedSkipped).toBe(1);
    }

    // Negative closing cash balances arithmetically (0 + 100 - 250 = -150) -> withheld as null!
    const negative = parseSdFilingRecord({
      balanceOpening: 0,
      receipts: 100,
      disbursements: 250,
      balanceClosing: -150,
    });
    expect(negative.kind).toBe('record');
    if (negative.kind === 'record') {
      const negRow = buildSdSummaryRow({ committee, filing, record: negative.record, counts });
      expect(negRow?.cashOnHandCents).toBeNull();
      expect(negRow?.reportDate).toBeNull();
      expect(counts.negativeWithheld).toBe(1);
    }
  });

  it('joins by full name and chamber and holds family-name-only matches for manual review', () => {
    const committees = [
      {
        slug: 'friends-of-morgan-prairie',
        committeeType: 'Legislative Committee',
        name: 'Friends of Morgan Prairie for House',
        office: 'House',
        district: null,
      },
      {
        slug: 'dakota-for-senate',
        committeeType: 'Legislative Committee',
        name: 'Dakota for Senate',
        office: 'Senate',
        district: null,
      },
      {
        slug: 'wrong-chamber-prairie',
        committeeType: 'Legislative Committee',
        name: 'Morgan Prairie for Senate',
        office: 'Senate',
        district: null,
      },
    ];
    const officeholders = [
      {
        sourceKey: 'sd:leg:1',
        officeSlug: 'sd-house-27',
        officeTypeId: 'state-house',
        firstName: 'Morgan',
        lastName: 'Prairie',
        current: true,
      },
      {
        sourceKey: 'sd:leg:2',
        officeSlug: 'sd-senate-15',
        officeTypeId: 'state-senate',
        firstName: 'Jordan',
        lastName: 'Dakota',
        current: true,
      },
    ];
    const result = matchSdCommitteesToOfficeholders(committees, officeholders);
    expect(result.matched).toHaveLength(1);
    expect(result.matched[0]?.holder.sourceKey).toBe('sd:leg:1');
    // Family-name-only ("Dakota for Senate") MUST NOT auto-link; held for manual review.
    expect(result.forManualReview).toHaveLength(1);
    expect(result.forManualReview[0]).toMatchObject({
      reason: 'family_name_only',
      committee: { slug: 'dakota-for-senate' },
    });
    // Wrong chamber ("Morgan Prairie for Senate") does not cross-match a House member.
    expect(result.unmatched.map((c) => c.slug)).toEqual(['wrong-chamber-prairie']);
  });

  it('resolves South Dakota statewide offices cleanly', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'sd-attorney-general',
        title: 'Attorney General of South Dakota',
        jurisdictionKey: 'state:SD',
        districtKey: 'state:SD',
        officeTypeId: 'attorney-general',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveSdFinanceOffice('Attorney General||', offices)).toBe('sd-attorney-general');
  });
});

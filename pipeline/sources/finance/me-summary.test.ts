import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import {
  ME_MIN_ATTACHMENT_BYTES,
  ME_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  parseMeSummaryCsv,
  resolveMeFinanceOffice,
  selectMeAttachments,
} from './me-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-24';

describe('me-summary', () => {
  it('declares registered source id', () => {
    expect(SOURCE_IDS).toEqual([ME_SUMMARY_SOURCE_ID]);
  });

  it('rejects 1-byte Confluence attachments and picks the newest valid CSV attachment', () => {
    const json = JSON.stringify({
      results: [
        {
          id: 'att-tiny',
          title: 'Primary Cash-on-Hand 2026-12-22.csv',
          extensions: { fileSize: 1 },
          version: { when: '2026-12-22T12:00:00.000Z' },
          _links: { download: '/download/attachments/2763390977/tiny.csv' },
        },
        {
          id: 'att-good',
          title: 'Primary Cash-on-Hand 2026-12-21.csv',
          extensions: { fileSize: 48200 },
          version: { when: '2026-12-21T12:00:00.000Z' },
          _links: { download: '/download/attachments/2763390977/good.csv' },
        },
      ],
    });
    const selected = selectMeAttachments(json, TODAY);
    expect(selected).toHaveLength(1);
    expect(selected[0]?.id).toBe('att-good');
    expect(selected[0]?.versionDate).toBe('2026-12-21');
    expect(ME_MIN_ATTACHMENT_BYTES).toBeGreaterThan(1);
  });

  it('ALWAYS keeps cashOnHandCents null (publisher-computed cash is not a filed balance) and publishes raised/spent only', () => {
    const counts = emptySummaryCounts();
    const csv = [
      'filer_id,candidate_name,office,district,election_cycle,total_raised,in_kind,total_spent,cash_on_hand',
      'ME-101,"Member, Maine",State Representative,89,2026,18000.00,370.00,885.00,17485.00',
      'ME-102,"Negative, Maine",State Senator,15,2026,-50.00,0,3596.00,-3646.00',
    ].join('\n');

    const rows = parseMeSummaryCsv({
      csvText: csv,
      sourceUrl: 'https://maplight.atlassian.net/wiki/download/attachments/2763390977/good.csv',
      today: TODAY,
      counts,
    });
    expect(rows).toHaveLength(2);
    const r1 = rows.find((r) => r.filerId === 'ME-101');
    // In-kind is counted in receipts (18000 + 370 = 18370).
    expect(r1).toMatchObject({
      state: 'ME',
      raisedCents: 1837000,
      spentCents: 88500,
      cashOnHandCents: null,
      reportDate: null,
      electionYear: 2026,
    });
    expect(r1).toBeDefined();
    if (r1 !== undefined) {
      expect(datedCashBalance(r1, TODAY)).toBeNull();
    }

    // Negative raised withheld as null (never clamped to 0); cash still null.
    const r2 = rows.find((r) => r.filerId === 'ME-102');
    expect(r2?.raisedCents).toBeNull();
    expect(r2?.spentCents).toBe(359600);
    expect(r2?.cashOnHandCents).toBeNull();
    expect(counts.undatedCashHeld).toBe(2);
    expect(counts.negativeWithheld).toBe(1);
  });

  it('refuses and strips personal contact columns (phone, email, home address) and drops transfers', () => {
    const counts = emptySummaryCounts();
    const csv = [
      'filer_id,candidate_name,office,district,election_cycle,transaction_type,total_raised,total_spent,cash_on_hand,email,phone,home_address',
      'ME-201,"Clean, Candidate",Governor,,2026,Contribution,10000.00,4000.00,6000.00,private.me@example.test,207-555-0199,"45 Pine Street, Augusta ME"',
      'ME-202,"Transfer, Skip",Governor,,2026,Surplus Transfer,5000.00,0.00,5000.00,xfer@example.test,207-555-0100,"1 Transfer Way"',
      'ME-203,"private.donor@example.test",Governor,,2026,Contribution,1000.00,100.00,900.00,bad@example.test,207-555-0101,"2 Bad Rd"',
    ].join('\n');

    const rows = parseMeSummaryCsv({
      csvText: csv,
      sourceUrl: 'https://maplight.atlassian.net/wiki/download/attachments/2763390977/good.csv',
      today: TODAY,
      counts,
    });
    expect(rows).toHaveLength(1);
    expect(counts.transfersDropped).toBe(1);
    expect(counts.personalDataRejected).toBe(1);

    const body = JSON.stringify(rows);
    expect(body).not.toContain('private.me@example.test');
    expect(body).not.toContain('207-555-0199');
    expect(body).not.toContain('45 Pine Street');
    expect(body).not.toContain('private.donor@example.test');
  });

  it('resolves Maine legislative and statewide offices', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'me-house-89',
        title: 'State Representative, District 89',
        jurisdictionKey: 'state:ME',
        districtKey: 'tiger:sldl:23089',
        officeTypeId: 'state-house',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveMeFinanceOffice('State Representative|89|', offices)).toBe('me-house-89');
  });
});

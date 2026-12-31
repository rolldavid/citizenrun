import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import {
  ME_MIN_ATTACHMENT_BYTES,
  ME_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  classifyMeAttachmentFamily,
  parseMeEditionTimestamp,
  parseMeSummaryCsv,
  parseMeVersionWhen,
  resolveMeFinanceOffice,
  selectMeAttachments,
} from './me-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-24';

describe('me-summary (CR-60)', () => {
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
    expect(selected[0]?.family).toBe('primary_cash_on_hand');
    expect(selected[0]?.versionDate).toBe('2026-12-21');
    expect(selected[0]?.versionWhen).toBe('2026-12-21T12:00:00.000Z');
    expect(ME_MIN_ATTACHMENT_BYTES).toBeGreaterThan(1);
  });

  it('parses MMDDYYYY HHMMAM/PM edition timestamps, preserves full version.when, rejects stale re-uploads, and excludes Transactions dumps', () => {
    expect(parseMeEditionTimestamp('All Filers 12212026 1130AM.csv', TODAY)).toBe(
      '2026-12-21T11:30:00',
    );
    expect(parseMeEditionTimestamp('All Filers 12142026 915AM.csv', TODAY)).toBe(
      '2026-12-14T09:15:00',
    );
    expect(parseMeEditionTimestamp('All Filers 12212026 145PM.csv', TODAY)).toBe(
      '2026-12-21T13:45:00',
    );
    expect(parseMeVersionWhen('2026-12-21T16:45:12.000Z', TODAY)).toBe('2026-12-21T16:45:12.000Z');

    expect(classifyMeAttachmentFamily('All Filers Transactions 12212026 1130AM.csv')).toBeNull();
    expect(classifyMeAttachmentFamily('Primary Cash-on-Hand 12212026 1130AM.csv')).toBe(
      'primary_cash_on_hand',
    );
    expect(classifyMeAttachmentFamily('2026 All Filers 12212026 1130AM.csv')).toBe(
      'candidate_registrations',
    );

    const json = JSON.stringify({
      results: [
        // Transactions dump must be excluded even though it mentions All Filers.
        {
          id: 'att-tx',
          title: 'All Filers Transactions 12222026 100PM.csv',
          extensions: { fileSize: 90000 },
          version: { when: '2026-12-22T18:00:00.000Z' },
          _links: { download: '/download/attachments/2763390977/tx.csv' },
        },
        // Stale re-upload: newer version.when (Dec 22) but older embedded edition date (Dec 14).
        {
          id: 'att-stale-reupload',
          title: '2026 All Filers 12142026 915AM.csv',
          extensions: { fileSize: 55000 },
          version: { when: '2026-12-22T15:00:00.000Z' },
          _links: { download: '/download/attachments/2763390977/stale.csv' },
        },
        // Newer embedded edition (Dec 21 11:30AM) with earlier upload (Dec 21 16:00Z).
        {
          id: 'att-dec21-early',
          title: '2026 All Filers 12212026 1130AM.csv',
          extensions: { fileSize: 56000 },
          version: { when: '2026-12-21T16:00:00.000Z' },
          _links: { download: '/download/attachments/2763390977/dec21-early.csv' },
        },
        // Same Dec 21 11:30AM edition uploaded later the same day (17:45Z) — breaks tie using full version.when!
        {
          id: 'att-dec21-late',
          title: '2026 All Filers 12212026 1130AM.csv',
          extensions: { fileSize: 56100 },
          version: { when: '2026-12-21T17:45:00.000Z' },
          _links: { download: '/download/attachments/2763390977/dec21-late.csv' },
        },
        // Separate family: Primary Cash-on-Hand stays distinct from candidate registrations.
        {
          id: 'att-coh',
          title: 'Primary Cash-on-Hand 12212026 1130AM.csv',
          extensions: { fileSize: 48200 },
          version: { when: '2026-12-21T17:00:00.000Z' },
          _links: { download: '/download/attachments/2763390977/coh.csv' },
        },
      ],
    });

    const allSelected = selectMeAttachments(json, TODAY);
    expect(allSelected.map((a) => a.id)).toEqual(['att-dec21-late', 'att-coh', 'att-dec21-early']);
    expect(allSelected.some((a) => a.id === 'att-tx')).toBe(false);
    expect(allSelected.some((a) => a.id === 'att-stale-reupload')).toBe(false);

    const regsOnly = selectMeAttachments(json, TODAY, { family: 'candidate_registrations' });
    expect(regsOnly.map((a) => a.id)).toEqual(['att-dec21-late', 'att-dec21-early']);
    expect(regsOnly.every((a) => a.family === 'candidate_registrations')).toBe(true);

    const cohOnly = selectMeAttachments(json, TODAY, { family: 'primary_cash_on_hand' });
    expect(cohOnly.map((a) => a.id)).toEqual(['att-coh']);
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

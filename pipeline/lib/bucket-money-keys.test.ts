import { describe, expect, it } from 'vitest';
import { BucketKeyError, MONEY_PREFIXES, bucketKeys, isPrivateKey, loggedKey } from './bucket.ts';

const SHA = 'ab'.repeat(32);

describe('the funding keys', () => {
  it('each key builder gives its key for fixed inputs', () => {
    expect(bucketKeys.rawFecFiling('C00000001', 1234567)).toBe(
      'raw/fec-filings/C00000001/1234567.fec',
    );
    expect(bucketKeys.txnKey(2026, 'C00000001', 'C00000002')).toBe(
      'funding-private/txn/2026/C00000001/C00000002.ndjson.gz',
    );
    expect(bucketKeys.savedPageKey('fec:C00000001', SHA, 'html')).toBe(
      `funding-private/pages/fec:C00000001/${SHA}.html`,
    );
    expect(bucketKeys.savedPageKey('org:fixture-organisation', SHA, 'json')).toBe(
      `funding-private/pages/org:fixture-organisation/${SHA}.json`,
    );
    expect(bucketKeys.fundingStateKey('raw-progress.json')).toBe(
      'pipeline-state/funding/raw-progress.json',
    );
    expect(bucketKeys.fundingStateKey('dispute-filings.json')).toBe(
      'pipeline-state/funding/dispute-filings.json',
    );
    expect(bucketKeys.filingHeaderKey(1000001)).toBe(
      'pipeline-state/funding/filing-headers/1000001.json',
    );
    expect(bucketKeys.rawBackfillEntry('C00000001')).toBe(
      'pipeline-state/funding/raw-backfill/C00000001.json',
    );
    expect(bucketKeys.rawBackfillPrefix()).toBe('pipeline-state/funding/raw-backfill/');
    expect(bucketKeys.fundingReportKey('20261204T120000Z-money', 'queues/links.json')).toBe(
      'reports/funding/20261204T120000Z-money/queues/links.json',
    );
  });

  it('the prefixes are the bucket layout rows', () => {
    expect(MONEY_PREFIXES).toEqual({
      rawFilings: 'raw/fec-filings/',
      txn: 'funding-private/txn/',
      pages: 'funding-private/pages/',
      state: 'pipeline-state/funding/',
      reports: 'reports/funding/',
      recordReports: 'record-reports/',
      recordOverrides: 'record-overrides/',
    });
  });

  it('a malformed committee id throws', () => {
    expect(() => bucketKeys.rawFecFiling('C0000001', 1)).toThrow(BucketKeyError);
    expect(() => bucketKeys.rawBackfillEntry('../C00000001')).toThrow(BucketKeyError);
    expect(() => bucketKeys.txnKey(2026, 'C00000001', 'c00000002')).toThrow(RangeError);
    expect(() => bucketKeys.txnKey(2026, '../C0000001', 'C00000002')).toThrow(RangeError);
  });

  it('a bad cycle, file number, hash, entity, state file or version throws a RangeError', () => {
    expect(() => bucketKeys.txnKey(2025, 'C00000001', 'C00000002')).toThrow(RangeError);
    expect(() => bucketKeys.filingHeaderKey(0)).toThrow(RangeError);
    expect(() => bucketKeys.filingHeaderKey(1.5)).toThrow(RangeError);
    expect(() => bucketKeys.savedPageKey('fec:C00000001', 'AB'.repeat(32), 'html')).toThrow(
      RangeError,
    );
    expect(() => bucketKeys.savedPageKey('person:someone', SHA, 'html')).toThrow(RangeError);
    expect(() =>
      bucketKeys.fundingStateKey('other.json' as Parameters<typeof bucketKeys.fundingStateKey>[0]),
    ).toThrow(RangeError);
    expect(() => bucketKeys.fundingReportKey('latest', 'a.json')).toThrow(RangeError);
    expect(() => bucketKeys.fundingReportKey('20261204T120000Z-money', '../a.json')).toThrow(
      RangeError,
    );
  });

  it('isPrivateKey covers the private prefixes and only them', () => {
    expect(isPrivateKey('raw/fec-filings/x')).toBe(true);
    expect(isPrivateKey('funding-private/txn/x')).toBe(true);
    expect(isPrivateKey('funding-private/pages/x')).toBe(true);
    expect(isPrivateKey('notices-private/x')).toBe(true);
    expect(isPrivateKey('pipeline-state/funding/conduits.json')).toBe(false);
    expect(isPrivateKey('reports/funding/x')).toBe(false);
  });

  it('a private key is logged as its prefix only', () => {
    expect(loggedKey(bucketKeys.txnKey(2026, 'C00000001', 'C00000002'))).toBe(
      'funding-private/txn/',
    );
    expect(loggedKey('notices-private/committee_listed/20261204T120000Z.ndjson.gz')).toBe(
      'notices-private/committee_listed/',
    );
    expect(loggedKey('pipeline-state/funding/conduits.json')).toBe(
      'pipeline-state/funding/conduits.json',
    );
  });
});

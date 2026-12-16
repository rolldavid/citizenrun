import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  BucketKeyError,
  RECORDS_PREFIXES,
  bucketKeys,
  createDataBucket,
  equalTreatmentKey,
  form3lCacheKey,
  isPrivateKey,
  loggedKey,
  noticeListKey,
  recordsAuditKey,
  recordsReportKey,
  recordsStateKey,
  selectionKey,
  versionMapKey,
  versionMapPrefix,
} from './bucket.ts';

const SHA = 'cd'.repeat(32);
const AUDIT_RUN = '0f8c2d1e-3b4a-4c5d-8e6f-7a8b9c0d1e2f';

describe('the records keys', () => {
  it('each builder gives its key for a valid input', () => {
    expect(recordsStateKey('labels-published.ndjson.gz')).toBe(
      'pipeline-state/records/labels-published.ndjson.gz',
    );
    expect(recordsStateKey('dump-cursor.json')).toBe('pipeline-state/records/dump-cursor.json');
    expect(recordsStateKey('own-words-pages.ndjson.gz')).toBe(
      'pipeline-state/records/own-words-pages.ndjson.gz',
    );
    expect(versionMapPrefix()).toBe('pipeline-state/records/version-map/');
    expect(versionMapKey('us-house')).toBe('pipeline-state/records/version-map/us-house.ndjson.gz');
    expect(versionMapKey('tx-house')).toBe('pipeline-state/records/version-map/tx-house.ndjson.gz');
    expect(selectionKey('us-senate')).toBe('pipeline-state/records/selection/us-senate.ndjson.gz');
    expect(recordsReportKey('20261204T120000Z-records', 'recall/sample.json')).toBe(
      'reports/records/20261204T120000Z-records/recall/sample.json',
    );
    expect(recordsAuditKey('nc-house', AUDIT_RUN, 'labels.csv')).toBe(
      `reports/records/audit/nc-house/${AUDIT_RUN}/labels.csv`,
    );
    expect(recordsAuditKey('fairness', AUDIT_RUN, 'counts.json')).toBe(
      `reports/records/audit/fairness/${AUDIT_RUN}/counts.json`,
    );
    expect(recordsAuditKey('us-house', 'monthly-2026-12-01', 'batch.ndjson.gz')).toBe(
      'reports/records/audit/us-house/monthly-2026-12-01/batch.ndjson.gz',
    );
    expect(noticeListKey('body_go_live', '20261116T120000Z')).toBe(
      'notices-private/body_go_live/20261116T120000Z.ndjson.gz',
    );
    expect(noticeListKey('committee_listed', '20261204T083015Z')).toBe(
      'notices-private/committee_listed/20261204T083015Z.ndjson.gz',
    );
    expect(equalTreatmentKey('20261204T120000Z-money')).toBe(
      'funding-private/equal-treatment/20261204T120000Z-money.json',
    );
  });

  it('the prefixes are the ones the keys start with', () => {
    expect(versionMapKey('us-house').startsWith(RECORDS_PREFIXES.state)).toBe(true);
    expect(
      recordsAuditKey('fairness', AUDIT_RUN, 'x.json').startsWith(RECORDS_PREFIXES.audit),
    ).toBe(true);
    expect(
      recordsAuditKey('fairness', AUDIT_RUN, 'x.json').startsWith(RECORDS_PREFIXES.reports),
    ).toBe(true);
    expect(
      noticeListKey('body_go_live', '20261116T120000Z').startsWith(RECORDS_PREFIXES.noticesPrivate),
    ).toBe(true);
    expect(
      equalTreatmentKey('20261204T120000Z-money').startsWith(RECORDS_PREFIXES.equalTreatment),
    ).toBe(true);
    expect(bucketKeys.labelFindings(SHA, 'LA').startsWith(RECORDS_PREFIXES.findings)).toBe(true);
  });

  it('each builder throws on an invalid input', () => {
    const invalid: readonly (() => string)[] = [
      () => versionMapKey('TX-house'),
      () => versionMapKey('us-assembly'),
      () => versionMapKey('zq-house'),
      () => versionMapKey('../us-house'),
      () => selectionKey('tx-council'),
      () => selectionKey(''),
      () => recordsStateKey('legistar-clients.json' as 'dump-cursor.json'),
      () => recordsReportKey('20261204-records', 'a.json'),
      () => recordsReportKey('20261204T120000Z-records', '../a.json'),
      () => recordsReportKey('20261204T120000Z-records', ''),
      () => recordsAuditKey('TX-house', AUDIT_RUN, 'a.csv'),
      () => recordsAuditKey('everyone', AUDIT_RUN, 'a.csv'),
      () => recordsAuditKey('us-house', 'run-1', 'a.csv'),
      () => recordsAuditKey('us-house', 'monthly-2026-13-01', 'a.csv'),
      () => recordsAuditKey('us-house', AUDIT_RUN, 'a/../b.csv'),
      () => noticeListKey('body_go_live', '2026-11-16'),
      () => noticeListKey('body_go_live', '20261316T120000Z'),
      () => noticeListKey('member_listed' as 'body_go_live', '20261116T120000Z'),
      () => equalTreatmentKey('latest'),
      () => equalTreatmentKey('20261204T120000Z-money/x'),
    ];
    for (const build of invalid) {
      expect(build).toThrow(BucketKeyError);
    }
  });

  it('isPrivateKey holds for notices-private and funding-private, not for the records state', () => {
    expect(isPrivateKey('notices-private/body_go_live/20261116T120000Z.ndjson.gz')).toBe(true);
    expect(isPrivateKey('funding-private/equal-treatment/x.json')).toBe(true);
    expect(isPrivateKey(equalTreatmentKey('20261204T120000Z-money'))).toBe(true);
    expect(isPrivateKey('pipeline-state/records/dump-cursor.json')).toBe(false);
    expect(isPrivateKey(versionMapKey('us-house'))).toBe(false);
    expect(isPrivateKey('labels/findings/x/LA.json')).toBe(false);
    expect(isPrivateKey('reports/records/audit/fairness/x/y.json')).toBe(false);
  });

  it('a private records key is logged as its prefix only', () => {
    expect(loggedKey('notices-private/body_go_live/20261116T120000Z.ndjson.gz')).toBe(
      'notices-private/body_go_live/',
    );
    expect(loggedKey(equalTreatmentKey('20261204T120000Z-money'))).toBe(
      'funding-private/equal-treatment/',
    );
    expect(loggedKey(versionMapKey('us-house'))).toBe(versionMapKey('us-house'));
  });
});

describe('the Form 3L cache key', () => {
  it('form3lCacheKey builds funding-private/txn/2026/C99999101/form3l.ndjson.gz and throws on an odd cycle or a malformed id', () => {
    expect(form3lCacheKey(2026, 'C99999101')).toBe(
      'funding-private/txn/2026/C99999101/form3l.ndjson.gz',
    );
    expect(() => form3lCacheKey(2025, 'C99999101')).toThrow(BucketKeyError);
    expect(() => form3lCacheKey(2026, 'C9999910')).toThrow(BucketKeyError);
    expect(() => form3lCacheKey(2026, 'c99999101')).toThrow(BucketKeyError);
    expect(() => form3lCacheKey(2026, '../C99999101')).toThrow(BucketKeyError);
    // It sits beside the transaction ids of the same recipient.
    expect(form3lCacheKey(2026, 'C99999101').slice(0, -'form3l.ndjson.gz'.length)).toBe(
      bucketKeys.txnKey(2026, 'C99999101', 'C99999901').slice(0, -'C99999901.ndjson.gz'.length),
    );
  });

  it('isPrivateKey is true for it', () => {
    expect(isPrivateKey(form3lCacheKey(2026, 'C99999101'))).toBe(true);
    expect(loggedKey(form3lCacheKey(2026, 'C99999101'))).toBe('funding-private/txn/');
  });
});

describe('a dry run of the store bucket', () => {
  // Every answer below comes from memory: the endpoint is never reached.
  const dry = () =>
    createDataBucket(
      {
        bucket: 'fixture',
        endpoint: 'http://127.0.0.1:9',
        region: 'us-east-1',
        accessKeyId: 'fixture',
        secretAccessKey: 'fixture',
        forcePathStyle: true,
      },
      {
        dryRun: true,
        log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
      },
    );

  it('reads back a page it fetched under cache/ and counts the write', async () => {
    const bucket = dry();
    await bucket.putBytes('cache/raw/page', Buffer.from('<a href="x.zip">'), 'text/html');
    expect(Buffer.from((await bucket.getBytes('cache/raw/page')) ?? []).toString()).toBe(
      '<a href="x.zip">',
    );
    expect(await bucket.head('cache/raw/page')).toMatchObject({
      size: 16,
      contentType: 'text/html',
    });
    expect(bucket.dryRunCounts().get('cache')).toEqual({ objects: 1, bytes: 16 });
  });
});

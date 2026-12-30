import { describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { BucketKeyError, bucketKeys, describeKey, isPrivateKey, loggedKey } from './bucket.ts';
import { StageMetaSchema } from './runner.ts';

describe('the AI key builders', () => {
  it('give the exact keys', () => {
    expect(bucketKeys.aiQueueIncoming('NC', 'run-1')).toBe(
      'pipeline-state/ai/incoming/NC/run-1.ndjson.gz',
    );
    expect(bucketKeys.aiQueueIncomingPrefix()).toBe('pipeline-state/ai/incoming/');
    expect(bucketKeys.aiQueueIncomingPrefix('WA')).toBe('pipeline-state/ai/incoming/WA/');
    expect(bucketKeys.aiBatchPendingManifest('local-x', 3)).toBe(
      'ai-batches/pending-local-x-3/manifest.json',
    );
    expect(bucketKeys.aiBatchPendingPrefix()).toBe('ai-batches/pending-');
    expect(bucketKeys.aiBatchOpenPrefix()).toBe('ai-batches/open/');
    expect(bucketKeys.aiLedgerRunPrefix('2026-12')).toBe('ai-ledger/2026-12/pipeline/');
    expect(bucketKeys.calibrationPointer()).toBe('pipeline-state/ai/calibration.json');
    expect(bucketKeys.calibrationReport('msgbatch_01ab')).toBe(
      'reports/calibration/msgbatch_01ab.json',
    );
  });

  it('refuse a lower-case state, a run id with a slash and a batch id with a dot', () => {
    expect(() => bucketKeys.aiQueueIncoming('nc', 'run-1')).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiQueueIncomingPrefix('nc')).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiQueueIncoming('NC', 'run/1')).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiBatchPendingManifest('run/1', 1)).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiBatchPendingManifest('x'.repeat(61), 1)).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiBatchPendingManifest('run-1', 0)).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiBatchPendingManifest('run-1', 1.5)).toThrow(BucketKeyError);
    expect(() => bucketKeys.calibrationReport('msgbatch.01')).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiBatchManifest('msgbatch.01')).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiLedgerRunPrefix('2026-13')).toThrow(BucketKeyError);
  });

  it('accept a provider batch id and a pending name for the manifest, results and marker', () => {
    expect(bucketKeys.aiBatchManifest('msgbatch_01ab')).toBe(
      'ai-batches/msgbatch_01ab/manifest.json',
    );
    expect(bucketKeys.aiBatchManifest('pending-local-x-1')).toBe(
      'ai-batches/pending-local-x-1/manifest.json',
    );
    expect(bucketKeys.aiBatchResults('msgbatch_01ab')).toBe(
      'ai-batches/msgbatch_01ab/results.jsonl.gz',
    );
    expect(bucketKeys.aiBatchOpen('msgbatch_01ab')).toBe('ai-batches/open/msgbatch_01ab.json');
  });
});

const HASH = 'a'.repeat(64);

describe('the spike 22 key builders', () => {
  it('give the exact keys', () => {
    expect(bucketKeys.rawFecFiling('C00797670', 2032495)).toBe(
      'raw/fec-filings/C00797670/2032495.fec',
    );
    expect(bucketKeys.rawFecFilingsPrefix()).toBe('raw/fec-filings/');
    expect(bucketKeys.labelsQueue()).toBe('pipeline-state/ai/labels-queue.ndjson.gz');
    expect(bucketKeys.labelFindings(HASH, 'LA')).toBe(`labels/findings/${HASH}/LA.json`);
    expect(bucketKeys.labelFindings(HASH, 'LB')).toBe(`labels/findings/${HASH}/LB.json`);
    expect(bucketKeys.labelFindings(HASH, 'S')).toBe(`labels/findings/${HASH}/S.json`);
    expect(bucketKeys.spikeReport('local-run-1', 'labels.csv')).toBe(
      'reports/spike-22/local-run-1/labels.csv',
    );
    expect(bucketKeys.spikeReport('12345-1', 'screen/measure.json')).toBe(
      'reports/spike-22/12345-1/screen/measure.json',
    );
    expect(bucketKeys.spikeReportPrefix()).toBe('reports/spike-22/');
    expect(bucketKeys.aiLabelsTotal('2026-11')).toBe('ai-ledger/2026-11/labels-total.json');
    expect(bucketKeys.aiLabelsStopped('2026-11')).toBe('ai-ledger/2026-11/labels-stopped.json');
  });

  it('refuse inputs that are not of their form', () => {
    expect(() => bucketKeys.rawFecFiling('C0079767', 1)).toThrow(BucketKeyError);
    expect(() => bucketKeys.rawFecFiling('c00797670', 1)).toThrow(BucketKeyError);
    expect(() => bucketKeys.rawFecFiling('C00797670', 0)).toThrow(BucketKeyError);
    expect(() => bucketKeys.rawFecFiling('C00797670', 1.5)).toThrow(BucketKeyError);
    expect(() => bucketKeys.labelFindings('A'.repeat(64), 'LA')).toThrow(BucketKeyError);
    expect(() => bucketKeys.labelFindings(HASH, 'T' as 'LA')).toThrow(BucketKeyError);
    expect(() => bucketKeys.spikeReport('run/1', 'labels.csv')).toThrow(BucketKeyError);
    expect(() => bucketKeys.spikeReport('run-1', '../labels.csv')).toThrow(BucketKeyError);
    expect(() => bucketKeys.spikeReport('run-1', 'a/../b')).toThrow(BucketKeyError);
    expect(() => bucketKeys.spikeReport('run-1', 'a/b/c.csv')).toThrow(BucketKeyError);
    expect(() => bucketKeys.spikeReport('run-1', 'Labels.csv')).toThrow(BucketKeyError);
    expect(() => bucketKeys.spikeReport('run-1', '..')).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiLabelsTotal('2026-13')).toThrow(BucketKeyError);
    expect(() => bucketKeys.aiLabelsStopped('202611')).toThrow(BucketKeyError);
  });
});

describe('private keys', () => {
  it('everything under raw/ is private, and nothing else', () => {
    expect(isPrivateKey('raw/fec-filings/C00797670/2032495.fec')).toBe(true);
    expect(isPrivateKey('raw/filings/ZZ/2026-11-30/fixture-source/120000Z.html')).toBe(true);
    expect(isPrivateKey(`labels/findings/${HASH}/LA.json`)).toBe(false);
    expect(isPrivateKey('pipeline-state/ai/labels-queue.ndjson.gz')).toBe(false);
    expect(isPrivateKey('reports/spike-22/run-1/filings.csv')).toBe(false);
    expect(isPrivateKey('ai-ledger/2026-11/labels-total.json')).toBe(false);
  });

  it('a private key is shown as its first two path segments', () => {
    expect(loggedKey('raw/fec-filings/C00797670/2032495.fec')).toBe('raw/fec-filings/');
    expect(describeKey('raw/filings/ZZ/2026-11-30/fixture-source/120000Z.html')).toBe(
      'raw/filings/',
    );
    expect(loggedKey('reports/spike-22/run-1/filings.csv')).toBe(
      'reports/spike-22/run-1/filings.csv',
    );
  });

  it('a private key is logged as its prefix', async () => {
    const { log, lines } = captureLogger();
    const bucket = createMemoryBucket({ log });
    const raw = bucketKeys.rawFecFiling('C00797670', 2032495);
    const other = bucketKeys.rawFecFiling('C00441949', 1877522);
    const report = bucketKeys.spikeReport('run-1', 'filings.csv');
    for (const key of [raw, other, report]) {
      await bucket.putBytes(key, Buffer.from('x'), 'text/plain');
    }
    await bucket.delete([raw, other, report]);
    const deleted = lines.filter((line) => line.parsed.event === 'bucket.deleted');
    expect(deleted.map((line) => [line.parsed.objectKey, line.parsed.count])).toEqual([
      ['raw/fec-filings/', 2],
      [report, 1],
    ]);
    const all = lines.map((line) => line.raw).join('\n');
    expect(all).not.toContain('C00797670');
    expect(all).not.toContain('2032495');
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the registration stage keys', () => {
  it('give the exact keys of s07-registration', () => {
    expect(bucketKeys.stageOut('s07-registration', 'MI', 'district_registrations.ndjson.gz')).toBe(
      'stage-out/s07-registration/MI/district_registrations.ndjson.gz',
    );
    expect(bucketKeys.stageMeta('s07-registration', 'MI')).toBe(
      'stage-out/s07-registration/MI/_meta.json',
    );
    expect(bucketKeys.stageOutPrefix('s07-registration', 'MI')).toBe(
      'stage-out/s07-registration/MI/',
    );
    expect(bucketKeys.stageFailed('s07-registration', 'MI', 'run-1')).toBe(
      'stage-out/s07-registration/MI/_failed-run-1.json',
    );
    expect(bucketKeys.conflictsReport('s07-registration', 'MI')).toBe(
      'reports/conflicts/s07-registration/MI.ndjson.gz',
    );
    expect(isPrivateKey(bucketKeys.stageOut('s07-registration', 'MI', 'coverage.json'))).toBe(
      false,
    );
  });

  it('a stage meta of s07-registration parses', () => {
    const meta = {
      stage: 's07-registration',
      state: 'MI',
      run_id: 'run-1',
      started_at: '2027-01-15T05:00:00.000Z',
      finished_at: '2027-01-15T05:01:00.000Z',
      git_sha: null,
      files: [],
      checks: [],
      datasets: {},
    };
    expect(StageMetaSchema.safeParse(meta).success).toBe(true);
    expect(StageMetaSchema.safeParse({ ...meta, stage: 's07-registrations' }).success).toBe(false);
  });

  it('refuse a lower-case state under s07-registration', () => {
    expect(() => bucketKeys.stageMeta('s07-registration', 'mi')).toThrow(BucketKeyError);
    expect(() => bucketKeys.conflictsReport('s07-registration', 'MI/..')).toThrow(BucketKeyError);
  });
});

describe('the pay stage keys', () => {
  it('give the exact keys', () => {
    expect(bucketKeys.stageOut('s03-pay', 'WA', 'register_pay.ndjson.gz')).toBe(
      'stage-out/s03-pay/WA/register_pay.ndjson.gz',
    );
    expect(bucketKeys.stageOutPrefix('s03-pay', 'WA')).toBe('stage-out/s03-pay/WA/');
    expect(bucketKeys.stageMeta('s03-pay', 'WA')).toBe('stage-out/s03-pay/WA/_meta.json');
    expect(bucketKeys.conflictsReport('s04-expand', 'WA')).toBe(
      'reports/conflicts/s04-expand/WA.ndjson.gz',
    );
    expect(isPrivateKey(bucketKeys.stageOut('s03-pay', 'WA', 'statute_pay.ndjson.gz'))).toBe(false);
  });

  it('refuse a lower-case state and a file name that is not one', () => {
    expect(() => bucketKeys.stageOut('s03-pay', 'wa', 'register_pay.ndjson.gz')).toThrow(
      BucketKeyError,
    );
    expect(() => bucketKeys.stageOut('s03-pay', 'WA', '../register_pay.ndjson.gz')).toThrow(
      BucketKeyError,
    );
  });
});

describe('the freshness and conflicts key builders', () => {
  it('give the exact keys', () => {
    expect(bucketKeys.freshnessReport('2027-03-10')).toBe('reports/freshness/2027-03-10.json');
    expect(bucketKeys.conflictsReport('s02-known', 'NC')).toBe(
      'reports/conflicts/s02-known/NC.ndjson.gz',
    );
    expect(isPrivateKey(bucketKeys.conflictsReport('s09-people', 'ZZ'))).toBe(false);
  });

  it('refuse an impossible date, a lower-case state and a stage id that is not one', () => {
    expect(() => bucketKeys.freshnessReport('2027-02-30')).toThrow(BucketKeyError);
    expect(() => bucketKeys.freshnessReport('2027-3-10')).toThrow(BucketKeyError);
    expect(() => bucketKeys.conflictsReport('s02-known', 'nc')).toThrow(BucketKeyError);
    expect(() => bucketKeys.conflictsReport('s02-known', 'NC/..')).toThrow(BucketKeyError);
    expect(() =>
      bucketKeys.conflictsReport(
        '../s02' as Parameters<typeof bucketKeys.conflictsReport>[0],
        'NC',
      ),
    ).toThrow(BucketKeyError);
  });
});

describe('the data operations key builders', () => {
  const RECORD_ID = '0193d2c4-7a1e-7c3b-9f00-5e1d2c3b4a59';
  const FILE_ID = `f-${'0a'.repeat(12)}`;
  const UPLOAD_ID = `u-${RECORD_ID}`;

  it('new keys', () => {
    expect(bucketKeys.runRecord('2026-12-06', RECORD_ID)).toBe(
      `reports/runs/2026-12-06/${RECORD_ID}.json`,
    );
    expect(bucketKeys.runRecordsPrefix()).toBe('reports/runs/');
    expect(bucketKeys.runRecordsPrefix('2026-12-06')).toBe('reports/runs/2026-12-06/');
    expect(bucketKeys.opsSnapshot('20261206T104300Z')).toBe('reports/ops/20261206T104300Z.json');
    expect(bucketKeys.opsLatest()).toBe('reports/ops/latest.json');
    expect(bucketKeys.opsPrefix()).toBe('reports/ops/');
    expect(bucketKeys.ownerSave('tn-courts', FILE_ID, 'pdf')).toBe(
      `owner-saves/tn-courts/${FILE_ID}.pdf`,
    );
    expect(bucketKeys.ownerSave('tn', UPLOAD_ID, 'bin')).toBe(`owner-saves/tn/${UPLOAD_ID}.bin`);
    expect(bucketKeys.ownerSaveSidecar('tn-courts', FILE_ID)).toBe(
      `owner-saves/tn-courts/${FILE_ID}.meta.json`,
    );
    expect(bucketKeys.ownerSavesPrefix()).toBe('owner-saves/');
    expect(bucketKeys.ownerSavesIndex()).toBe('pipeline-state/owner-saves/index.json');
  });

  it('a folder TN or a save id x is refused', () => {
    expect(() => bucketKeys.ownerSave('TN', FILE_ID, 'pdf')).toThrow(BucketKeyError);
    expect(() => bucketKeys.ownerSaveSidecar('TN', FILE_ID)).toThrow(BucketKeyError);
    expect(() => bucketKeys.ownerSave('tn/courts', FILE_ID, 'pdf')).toThrow(BucketKeyError);
    expect(() => bucketKeys.ownerSave('tn', 'x', 'pdf')).toThrow(BucketKeyError);
    expect(() => bucketKeys.ownerSaveSidecar('tn', 'x')).toThrow(BucketKeyError);
    expect(() => bucketKeys.ownerSave('tn', `f-${'0'.repeat(23)}`, 'pdf')).toThrow(BucketKeyError);
  });

  it('an extension of more than eight characters, an upper-case one or meta.json is refused', () => {
    expect(() => bucketKeys.ownerSave('tn', FILE_ID, 'PDF')).toThrow(BucketKeyError);
    expect(() => bucketKeys.ownerSave('tn', FILE_ID, 'abcdefghi')).toThrow(BucketKeyError);
    expect(() => bucketKeys.ownerSave('tn', FILE_ID, 'meta.json')).toThrow(BucketKeyError);
  });

  it('a saved json file keeps its extension and never takes its sidecar key', () => {
    expect(bucketKeys.ownerSave('tn', FILE_ID, 'json')).toBe(`owner-saves/tn/${FILE_ID}.json`);
    expect(bucketKeys.ownerSave('tn', FILE_ID, 'json')).not.toBe(
      bucketKeys.ownerSaveSidecar('tn', FILE_ID),
    );
  });

  it('a record id that is not a lower-case uuid, a bad day or a bad stamp is refused', () => {
    expect(() => bucketKeys.runRecord('2026-12-06', 'run-1')).toThrow(BucketKeyError);
    expect(() => bucketKeys.runRecord('2026-12-06', RECORD_ID.toUpperCase())).toThrow(
      BucketKeyError,
    );
    expect(() => bucketKeys.runRecord('2026-02-30', RECORD_ID)).toThrow(BucketKeyError);
    expect(() => bucketKeys.runRecordsPrefix('2026-13-01')).toThrow(BucketKeyError);
    expect(() => bucketKeys.opsSnapshot('2026-12-06T10:43:00Z')).toThrow(BucketKeyError);
    expect(() => bucketKeys.opsSnapshot('20261306T104300Z')).toThrow(BucketKeyError);
    expect(() => bucketKeys.opsSnapshot('20261206T246000Z')).toThrow(BucketKeyError);
  });

  it('owner saves and run records are not private prefixes, so the home copy carries them', () => {
    expect(isPrivateKey(bucketKeys.ownerSave('tn', FILE_ID, 'pdf'))).toBe(false);
    expect(isPrivateKey(bucketKeys.runRecord('2026-12-06', RECORD_ID))).toBe(false);
  });
});

describe('the browser collection keys (D-1005)', () => {
  const SHA = 'b'.repeat(64);

  it('give the exact keys', () => {
    expect(bucketKeys.browserHostModes()).toBe('pipeline-state/browser/host-modes.json');
    expect(bucketKeys.browserProbe('2026-12-09')).toBe(
      'pipeline-state/browser/probe/2026-12-09.json',
    );
    expect(bucketKeys.browserManifest('12345-1')).toBe(
      'pipeline-state/browser/manifests/12345-1.ndjson.gz',
    );
    expect(bucketKeys.collected('nh-sos', '20261209T101500Z', 'html')).toBe(
      'collected/nh-sos/20261209T101500Z.html',
    );
    expect(bucketKeys.collectedMeta('nh-sos', '20261209T101500Z')).toBe(
      'collected/nh-sos/20261209T101500Z.meta.json',
    );
    expect(bucketKeys.fixtureCapture('local-abc', SHA, 'pdf')).toBe(
      `fixtures-capture/local-abc/${SHA}.pdf`,
    );
    expect(bucketKeys.corpusLawLedger('2026-12')).toBe('pipeline-state/corpus-law/2026-12.json');
    expect(bucketKeys.coverageDiff('20261201T000000Z-full', '20261209T000000Z-full')).toBe(
      'reports/coverage-diff/20261201T000000Z-full..20261209T000000Z-full.json',
    );
    expect(bucketKeys.collectedPrefix()).toBe('collected/');
    expect(bucketKeys.collectedPrefix('nh-sos')).toBe('collected/nh-sos/');
    expect(bucketKeys.fixtureCapturePrefix()).toBe('fixtures-capture/');
  });

  it('a collected json copy never takes its sidecar key', () => {
    expect(bucketKeys.collected('nh-sos', '20261209T101500Z', 'json')).not.toBe(
      bucketKeys.collectedMeta('nh-sos', '20261209T101500Z'),
    );
  });

  it('refuse a bad date, run id, source id, stamp, hash, extension, month or version', () => {
    expect(() => bucketKeys.browserProbe('2026-02-30')).toThrow(BucketKeyError);
    expect(() => bucketKeys.browserManifest('run/1')).toThrow(BucketKeyError);
    expect(() => bucketKeys.collected('NH-SOS', '20261209T101500Z', 'html')).toThrow(
      BucketKeyError,
    );
    expect(() => bucketKeys.collected('../x', '20261209T101500Z', 'html')).toThrow(BucketKeyError);
    expect(() => bucketKeys.collected('nh-sos', '2026-12-09T10:15:00Z', 'html')).toThrow(
      BucketKeyError,
    );
    expect(() => bucketKeys.collected('nh-sos', '20261309T101500Z', 'html')).toThrow(
      BucketKeyError,
    );
    expect(() => bucketKeys.collected('nh-sos', '20261209T101500Z', 'meta.json')).toThrow(
      BucketKeyError,
    );
    expect(() => bucketKeys.collectedMeta('nh-sos', 'now')).toThrow(BucketKeyError);
    expect(() => bucketKeys.fixtureCapture('local-abc', 'B'.repeat(64), 'pdf')).toThrow(
      BucketKeyError,
    );
    expect(() => bucketKeys.fixtureCapture('local/abc', SHA, 'pdf')).toThrow(BucketKeyError);
    expect(() => bucketKeys.fixtureCapture('local-abc', SHA, 'PDF')).toThrow(BucketKeyError);
    expect(() => bucketKeys.corpusLawLedger('2026-13')).toThrow(BucketKeyError);
    expect(() => bucketKeys.coverageDiff('latest', '20261209T000000Z-full')).toThrow(
      BucketKeyError,
    );
    expect(() => bucketKeys.coverageDiff('20261201T000000Z-full', '../x')).toThrow(BucketKeyError);
  });

  it('none of the new keys is private', () => {
    for (const key of [
      bucketKeys.browserHostModes(),
      bucketKeys.browserManifest('12345-1'),
      bucketKeys.collected('nh-sos', '20261209T101500Z', 'html'),
      bucketKeys.fixtureCapture('local-abc', SHA, 'pdf'),
      bucketKeys.corpusLawLedger('2026-12'),
    ]) {
      expect(isPrivateKey(key)).toBe(false);
    }
  });
});

describe('the Exa discovery key builders', () => {
  const SHA = 'c'.repeat(64);

  it('give the exact keys', () => {
    expect(bucketKeys.exaCache(SHA)).toBe(`cache/exa/v1/${SHA}.json`);
    expect(bucketKeys.exaLedger('2026-12')).toBe('pipeline-state/exa/ledger/2026-12.json');
    expect(bucketKeys.exaRun('2026-12', 'run-42')).toBe(
      'pipeline-state/exa/runs/2026-12/run-42.json',
    );
    expect(bucketKeys.exaStopped('2026-12')).toBe('pipeline-state/exa/stopped/2026-12.json');
    expect(bucketKeys.exaPilotReport('run-42')).toBe('reports/exa-pilot/run-42.json');
    expect(bucketKeys.exaLeads('run-42')).toBe('pipeline-state/exa/leads/run-42.json');
  });

  it('refuse invalid hashes, months, and run ids', () => {
    expect(() => bucketKeys.exaCache('C'.repeat(64))).toThrow(BucketKeyError);
    expect(() => bucketKeys.exaCache('short')).toThrow(BucketKeyError);
    expect(() => bucketKeys.exaLedger('2026-13')).toThrow(BucketKeyError);
    expect(() => bucketKeys.exaRun('2026-12', 'run/42')).toThrow(BucketKeyError);
    expect(() => bucketKeys.exaStopped('202612')).toThrow(BucketKeyError);
    expect(() => bucketKeys.exaPilotReport('../run')).toThrow(BucketKeyError);
    expect(() => bucketKeys.exaLeads('run with spaces')).toThrow(BucketKeyError);
  });

  it('none of the Exa keys is private', () => {
    for (const key of [
      bucketKeys.exaCache(SHA),
      bucketKeys.exaLedger('2026-12'),
      bucketKeys.exaRun('2026-12', 'run-42'),
      bucketKeys.exaStopped('2026-12'),
      bucketKeys.exaPilotReport('run-42'),
      bucketKeys.exaLeads('run-42'),
    ]) {
      expect(isPrivateKey(key)).toBe(false);
    }
  });
});

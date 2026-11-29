import { describe, expect, it } from 'vitest';
import { BucketKeyError, bucketKeys } from './bucket.ts';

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

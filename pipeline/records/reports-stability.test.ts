import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import type { PipelineEnv } from '../env.ts';
import {
  STABILITY_N,
  readStabilitySample,
  stabilityFingerprint,
  stabilityReport,
  stabilitySample,
  writeStabilitySample,
} from './reports-stability.ts';

function versions(n: number): string[] {
  return Array.from({ length: n }, (_, k) => `congress:119:hr:${String(10_000 + k)}@eh`);
}

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

describe('stabilitySample', () => {
  it('the sample is 300 or all, sorted, the same for the same seed', () => {
    const many = versions(1_000);
    const sample = stabilitySample(many, 'stability-v1');
    expect(sample).toHaveLength(STABILITY_N);
    expect(new Set(sample).size).toBe(STABILITY_N);
    expect([...sample].sort()).toEqual(sample);
    expect(stabilitySample([...many].reverse(), 'stability-v1')).toEqual(sample);
    expect(stabilitySample(many, 'stability-v2')).not.toEqual(sample);
    const few = versions(120);
    expect(stabilitySample([...few, ...few].reverse(), 'stability-v1')).toEqual([...few].sort());
    expect(stabilitySample([], 'stability-v1')).toEqual([]);
  });
});

describe('stabilityReport', () => {
  it('a changed fingerprint makes the report due with status not_run', () => {
    const first = stabilityFingerprint({
      rubricBlockSha256: 'b'.repeat(64),
      model: 'fixture-model-1',
    });
    const rubricChanged = stabilityFingerprint({
      rubricBlockSha256: 'c'.repeat(64),
      model: 'fixture-model-1',
    });
    const modelChanged = stabilityFingerprint({
      rubricBlockSha256: 'b'.repeat(64),
      model: 'fixture-model-2',
    });
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set([first, rubricChanged, modelChanged]).size).toBe(3);
    const sample = versions(3);
    expect(
      stabilityReport({ sample, fingerprint: rubricChanged, lastRunFingerprint: first }),
    ).toEqual({
      sample_size: 3,
      fingerprint: rubricChanged,
      last_run_fingerprint: first,
      due: true,
      status: 'not_run',
    });
    expect(
      stabilityReport({ sample, fingerprint: modelChanged, lastRunFingerprint: first }).due,
    ).toBe(true);
    expect(
      stabilityReport({ sample, fingerprint: first, lastRunFingerprint: first }),
    ).toMatchObject({
      due: false,
      status: 'not_run',
    });
    expect(stabilityReport({ sample, fingerprint: first, lastRunFingerprint: null }).due).toBe(
      false,
    );
  });

  it('keeps the sample in the records state folder', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-08T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    expect(await readStabilitySample(ctx)).toBeNull();
    const value = { sample: versions(2), fingerprint: 'd'.repeat(64) };
    await writeStabilitySample(ctx, value);
    expect(bucket.keys()).toEqual(['pipeline-state/records/stability-sample.json']);
    expect(await readStabilitySample(ctx)).toEqual(value);
  });
});

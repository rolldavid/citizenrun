import { parse } from 'csv-parse/sync';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { createDataBucket } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RecordsAuditsFile } from '../lib/data-files.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { fixtureLabel } from './__fixtures__/audit/zz-synthetic-body.ts';
import { labelFingerprint, promoteLabels } from './audit-promote.ts';
import {
  auditRunPrefix,
  batchFile,
  labelsCsv,
  linesCsv,
  readAuditBatches,
  recallCsv,
  writeAuditRun,
} from './audit-worksheets.ts';
import type { AuditRunMeta } from './audit-worksheets.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const RUN_ID = '00000000-0000-4000-8000-000000000002';
const FAMILY = 'transit.fixture-a';

/** The test bucket, with every write's key recorded in order. */
async function context(): Promise<{ ctx: RunContext; bucket: DataBucket; writes: string[] }> {
  const { config } = await getTestBucket('data');
  const { log } = captureLogger();
  const inner = createDataBucket(config, { dryRun: false, log });
  const writes: string[] = [];
  const bucket: DataBucket = {
    ...inner,
    name: inner.name,
    dryRun: inner.dryRun,
    getBytes: (key) => inner.getBytes(key),
    getStream: (key) => inner.getStream(key),
    getJson: (key, schema) => inner.getJson(key, schema),
    readIndexFile: (key, schema) => inner.readIndexFile(key, schema),
    putBytes: (key, body, contentType) => {
      writes.push(key);
      return inner.putBytes(key, body, contentType);
    },
    putJson: (key, value, schema) => {
      writes.push(key);
      return inner.putJson(key, value, schema);
    },
    putStream: (key, body, contentType) => {
      writes.push(key);
      return inner.putStream(key, body, contentType);
    },
    head: (key) => inner.head(key),
    list: (prefix) => inner.list(prefix),
    delete: (keys) => inner.delete(keys),
    copyFrom: (source, key) => inner.copyFrom(source, key),
    dryRunCounts: () => inner.dryRunCounts(),
  };
  const ctx = createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date('2027-01-10T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, bucket: inner, writes };
}

function meta(): AuditRunMeta {
  return {
    run_id: RUN_ID,
    body: 'us-house',
    draw: 'golive',
    drawn_on: '2027-01-10',
    rubric_version: '2027.1',
    recall_by: 'owner',
    seed: `us-house|golive|${RUN_ID}`,
    sizes: { labels: 1, lines: 1, recall: 1 },
    continuation_seed: null,
  };
}

const one = fixtureLabel({
  measure: 100,
  familyId: FAMILY,
  yesMeans: 'advances',
  quote: 'Limits fares, "for riders", in cities.',
});
const two = fixtureLabel({ measure: 101, familyId: FAMILY, yesMeans: 'reverses' });

function auditsFile(signed: string | null): RecordsAuditsFile {
  const labels = Array.from({ length: 65 }, (_, k) => ({
    label:
      k === 0
        ? one.source_key
        : k === 1
          ? two.source_key
          : `congress:119:hr:${String(200 + k)}@eh|transit|${FAMILY}`,
    verdict: 'correct' as const,
  }));
  return {
    body: 'us-house',
    runs: [
      {
        run_id: RUN_ID,
        drawn_on: '2027-01-10',
        rubric_version: '2027.1',
        recall_by: 'owner',
        labels,
        lines: Array.from({ length: 30 }, (_, k) => ({
          claim: `bioguide:Z9000${String(k + 10)}|us-house|${FAMILY}|votes`,
          verdict: true,
        })),
        recall: [],
        composition_signed_on: signed,
        result: signed === null ? 'in_progress' : 'passed',
        monthly: [
          { drawn_on: '2027-02-10', labels: [{ label: two.source_key, verdict: 'correct' }] },
        ],
      },
    ],
  };
}

async function listAll(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const object of bucket.list('')) keys.push(object.key);
  return keys.sort();
}

beforeEach(async () => {
  await resetStorage();
});

describe('audit worksheets', () => {
  it('run.json is the last object written', async () => {
    const { ctx, writes } = await context();
    const prefix = auditRunPrefix('us-house', RUN_ID);
    await writeAuditRun(
      ctx,
      prefix,
      {
        'recall.csv': recallCsv([]),
        'labels.csv': labelsCsv([]),
        'batch.ndjson.gz': batchFile(new Map([[one.source_key, labelFingerprint(one)]])),
      },
      meta(),
    );
    expect(writes).toEqual([
      `${prefix}batch.ndjson.gz`,
      `${prefix}labels.csv`,
      `${prefix}recall.csv`,
      `${prefix}run.json`,
    ]);
    await expect(
      writeAuditRun(ctx, prefix, { 'run.json': new Uint8Array() }, meta()),
    ).rejects.toThrow(RangeError);
  });

  it('a CSV field with a comma and a quote round-trips through csv-parse', async () => {
    const { ctx, bucket } = await context();
    const prefix = auditRunPrefix('us-house', RUN_ID);
    const line = 'Voted for all 4 contested measures, "fixture" phrase.\nSecond line.';
    await writeAuditRun(
      ctx,
      prefix,
      {
        'labels.csv': labelsCsv([
          {
            label_key: one.source_key,
            measure_key: one.measure_key,
            version_key: one.version_key,
            text_basis: 'whole',
            quote: one.quote,
            family_id: FAMILY,
            country: null,
            yes_means: 'advances',
            clean: 'clean',
            member_rows: 150,
          },
        ]),
        'lines.csv': linesCsv([
          {
            claim_key: `bioguide:Z900001|us-house|${FAMILY}|votes`,
            person_key: 'bioguide:Z900001',
            person_name: 'Fixture Member 1',
            family_id: FAMILY,
            line,
            evidence: 'house:119:1:100:yes:advances',
          },
        ]),
      },
      meta(),
    );
    const labels = await bucket.getBytes(`${prefix}labels.csv`);
    const lines = await bucket.getBytes(`${prefix}lines.csv`);
    if (labels === null || lines === null) throw new Error('missing worksheet');
    const labelRows: Record<string, string>[] = parse(Buffer.from(labels), { columns: true });
    const lineRows: Record<string, string>[] = parse(Buffer.from(lines), { columns: true });
    expect(labelRows).toEqual([
      {
        label_key: one.source_key,
        measure_key: one.measure_key,
        version_key: one.version_key,
        text_basis: 'whole',
        quote: 'Limits fares, "for riders", in cities.',
        family_id: FAMILY,
        country: '',
        yes_means: 'advances',
        clean: 'clean',
        member_rows: '150',
        verdict: '',
        rule: '',
      },
    ]);
    expect(lineRows[0]?.line).toBe(line);
    expect(lineRows[0]?.verdict).toBe('');
  });

  it('readAuditBatches reports a missing batch file and promotes nothing from it', async () => {
    const { ctx } = await context();
    const file = auditsFile('2027-01-20');
    // Neither the golive batch nor the monthly batch is written yet.
    const none = await readAuditBatches(ctx, 'us-house', file);
    expect(none.batches).toEqual([]);
    expect(none.missing).toEqual([
      `${auditRunPrefix('us-house', RUN_ID)}batch.ndjson.gz`,
      `${auditRunPrefix('us-house', 'monthly-2027-02-10')}batch.ndjson.gz`,
    ]);
    expect(promoteLabels([one, two], none.batches).map((label) => label.status)).toEqual([
      'tagged',
      'tagged',
    ]);
    // With the golive batch written, the run promotes on its signature date.
    await writeAuditRun(
      ctx,
      auditRunPrefix('us-house', RUN_ID),
      { 'batch.ndjson.gz': batchFile(new Map([[one.source_key, labelFingerprint(one)]])) },
      meta(),
    );
    const some = await readAuditBatches(ctx, 'us-house', file);
    expect(some.missing).toEqual([
      `${auditRunPrefix('us-house', 'monthly-2027-02-10')}batch.ndjson.gz`,
    ]);
    expect(some.batches).toHaveLength(1);
    expect(some.batches[0]).toMatchObject({
      runId: RUN_ID,
      kind: 'golive',
      promotedOn: '2027-01-20',
      passed: true,
    });
    const promoted = promoteLabels([one, two], some.batches);
    expect(promoted.map((label) => [label.status, label.audited_on])).toEqual([
      ['audited', '2027-01-20'],
      ['tagged', null],
    ]);
    // The monthly batch, once written, promotes its label on its drawn date.
    await writeAuditRun(
      ctx,
      auditRunPrefix('us-house', 'monthly-2027-02-10'),
      { 'batch.ndjson.gz': batchFile(new Map([[two.source_key, labelFingerprint(two)]])) },
      {
        ...meta(),
        run_id: 'monthly-2027-02-10',
        draw: 'monthly',
        drawn_on: '2027-02-10',
        recall_by: null,
      },
    );
    const all = await readAuditBatches(ctx, 'us-house', file);
    expect(all.missing).toEqual([]);
    expect(promoteLabels([one, two], all.batches).map((label) => label.audited_on)).toEqual([
      '2027-01-20',
      '2027-02-10',
    ]);
    // An unsigned run reads no golive batch.
    const unsigned = await readAuditBatches(ctx, 'us-house', auditsFile(null));
    expect(unsigned.batches.map((batch) => batch.kind)).toEqual(['monthly']);
  });

  it('the run folder holds no key outside its prefix', async () => {
    const { ctx, bucket } = await context();
    const prefix = auditRunPrefix('us-house', RUN_ID);
    expect(prefix).toBe(`reports/records/audit/us-house/${RUN_ID}/`);
    expect(auditRunPrefix('fairness', RUN_ID)).toBe(`reports/records/audit/fairness/${RUN_ID}/`);
    await writeAuditRun(
      ctx,
      prefix,
      { 'labels.csv': labelsCsv([]), 'lines.csv': linesCsv([]), 'recall.csv': recallCsv([]) },
      meta(),
    );
    await expect(
      writeAuditRun(ctx, prefix, { '../escape.csv': labelsCsv([]) }, meta()),
    ).rejects.toThrow(RangeError);
    await expect(
      writeAuditRun(ctx, 'reports/records/other/', { 'labels.csv': labelsCsv([]) }, meta()),
    ).rejects.toThrow(RangeError);
    const keys = await listAll(bucket);
    expect(keys.length).toBe(4);
    for (const key of keys) expect(key.startsWith(prefix)).toBe(true);
  });
});

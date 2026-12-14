import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import {
  NO_FETCHER,
  StageOutputMismatchError,
  createRunContext,
  readStageMeta,
  runStage,
} from '../lib/runner.ts';
import type { RunContext, StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import {
  GOVERNOR_NC_OFFICE,
  SHERIFF_COLLIER_OFFICE,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import { buildExecutiveOutput } from './executive-holders.ts';
import {
  EXECUTIVE_FILES,
  EXECUTIVE_STAGE,
  ExecutiveOutputError,
  latestExecutiveOutput,
  writeExecutiveOutput,
} from './executive-io.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';
import { TEST_ENV } from './own-words.fixtures.ts';

const CHECKED_AT = '2026-12-13T06:00:00.000Z';
const BILL = 'openstates:ocd-bill/00000000-0000-4000-8000-0000000002';

function draft(n: number, over: Partial<ExecutiveDraft> = {}): ExecutiveDraft {
  const measureKey = `${BILL}${String(n).padStart(2, '0')}`;
  return {
    scope: 'NC',
    kind: 'bill_signed',
    ref: measureKey,
    officeKey: GOVERNOR_NC_OFFICE,
    namedActor: null,
    measureKey,
    identifier: `SB ${String(n)}`,
    title: `A fixture bill ${String(n)}`,
    date: '2025-03-01',
    actionText: 'Signed by Governor',
    number: null,
    agreementModel: null,
    sourceUrl: `https://www.ncleg.example.test/BillLookUp/2025/S${String(n)}`,
    documentUrl: null,
    ...over,
  };
}

function fixtureOutput(order: 'forward' | 'reverse'): ExecutiveOutput {
  const drafts = [1, 2, 3, 4].map((n) => draft(n));
  const output = buildExecutiveOutput(fixtureHolderIndex(), {
    scope: 'NC',
    checkedAt: CHECKED_AT,
    drafts,
    dropped: { became_law_other: 1 },
    agenciesUnmatched: [
      { state: 'NC', agency: 'Fixture B County Sheriff', reason: 'no_office' },
      { state: 'NC', agency: 'Fixture A County Sheriff', reason: 'several_offices' },
    ],
  });
  if (order === 'forward') return output;
  return {
    rows: [...output.rows].reverse(),
    queues: {
      holderConflicts: [...output.queues.holderConflicts].reverse(),
      agenciesUnmatched: [...output.queues.agenciesUnmatched].reverse(),
    },
    report: output.report,
  };
}

function context(bucket: DataBucket): RunContext {
  return createRunContext({
    env: { ...TEST_ENV, PIPELINE_RUN_ID: 'executive-io-test' },
    now: new Date(CHECKED_AT),
    bucket,
    fetcher: NO_FETCHER,
    log: captureLogger().log,
  });
}

function stage(output: ExecutiveOutput, scope = 'NC'): StageModule {
  return {
    id: EXECUTIVE_STAGE,
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve([scope]),
    async run(_ctx, state, opts) {
      const files = await writeExecutiveOutput(
        opts.out,
        state,
        output.rows,
        output.queues,
        output.report,
      );
      return { files, checks: [], datasets: {} };
    },
  };
}

/** Runs the stage on a fresh bucket, recording every key written in order. */
async function run(output: ExecutiveOutput): Promise<{ bucket: MemoryBucket; order: string[] }> {
  const bucket = createMemoryBucket();
  const order: string[] = [];
  const recording: DataBucket = {
    ...bucket,
    putBytes(key, body, contentType) {
      order.push(key);
      return bucket.putBytes(key, body, contentType);
    },
    putStream(key, body, contentType) {
      order.push(key);
      return bucket.putStream(key, body, contentType);
    },
    putJson(key, value, schema) {
      order.push(key);
      return bucket.putJson(key, value, schema);
    },
  };
  const result = await runStage(stage(output), context(recording), ['NC'], { dryRun: false });
  expect(result.exitCode).toBe(0);
  return { bucket, order };
}

const FINAL_NAMES = [
  'actions.ndjson.gz',
  EXECUTIVE_FILES.holderConflicts,
  EXECUTIVE_FILES.agenciesUnmatched,
  EXECUTIVE_FILES.report,
];

describe('writeExecutiveOutput', () => {
  it('writes the four files and then _meta.json last', async () => {
    const { bucket, order } = await run(fixtureOutput('forward'));
    const finals = FINAL_NAMES.map((name) => bucketKeys.stageOut(EXECUTIVE_STAGE, 'NC', name));
    const meta = bucketKeys.stageMeta(EXECUTIVE_STAGE, 'NC');
    expect(order.at(-1)).toBe(meta);
    for (const key of finals) {
      expect(order.indexOf(key)).toBeGreaterThan(-1);
      expect(order.indexOf(key)).toBeLessThan(order.indexOf(meta));
    }
    const written = await readStageMeta(bucket, EXECUTIVE_STAGE, 'NC');
    expect(written?.files.map((file) => [file.name, file.rows])).toEqual([
      ['actions', 4],
      [EXECUTIVE_FILES.holderConflicts, 1],
      [EXECUTIVE_FILES.agenciesUnmatched, 1],
      [EXECUTIVE_FILES.report, 1],
    ]);
  });

  it('gives the same bytes whatever the order of its inputs', async () => {
    const first = await run(fixtureOutput('forward'));
    const second = await run(fixtureOutput('reverse'));
    for (const name of FINAL_NAMES) {
      const key = bucketKeys.stageOut(EXECUTIVE_STAGE, 'NC', name);
      const a = await first.bucket.getBytes(key);
      const b = await second.bucket.getBytes(key);
      expect(a).not.toBeNull();
      expect(Buffer.from(b ?? new Uint8Array()).equals(Buffer.from(a ?? new Uint8Array()))).toBe(
        true,
      );
    }
    const metaA = await readStageMeta(first.bucket, EXECUTIVE_STAGE, 'NC');
    const metaB = await readStageMeta(second.bucket, EXECUTIVE_STAGE, 'NC');
    expect(metaB?.files).toEqual(metaA?.files);
  });

  it('refuses rows or a report of another scope and two rows with one key', async () => {
    const output = fixtureOutput('forward');
    const bucket = createMemoryBucket();
    const ctx = context(bucket);
    const failing = async (o: ExecutiveOutput, scope = 'NC') =>
      (await runStage(stage(o, scope), ctx, [scope], { dryRun: false })).summaries[0];
    expect(await failing(output, 'VA')).toMatchObject({
      status: 'failed',
      errorClass: 'ExecutiveOutputError',
    });
    const first = output.rows[0];
    if (first === undefined) throw new Error('no fixture row');
    expect(await failing({ ...output, rows: [first, first] })).toMatchObject({
      status: 'failed',
      errorClass: 'ExecutiveOutputError',
    });
    expect(await readStageMeta(bucket, EXECUTIVE_STAGE, 'NC')).toBeNull();
    expect(new ExecutiveOutputError('x').name).toBe('ExecutiveOutputError');
  });
});

describe('latestExecutiveOutput', () => {
  it('reads back what was written', async () => {
    const output = fixtureOutput('forward');
    const { bucket } = await run(output);
    const latest = await latestExecutiveOutput(context(bucket), 'NC');
    expect(latest?.scope).toBe('NC');
    expect(latest?.rows).toEqual(output.rows);
    expect(latest?.queues).toEqual(output.queues);
    expect(latest?.report).toEqual(output.report);
    expect(latest?.meta.stage).toBe(EXECUTIVE_STAGE);
  });

  it('is null for a scope with no output', async () => {
    expect(await latestExecutiveOutput(context(createMemoryBucket()), 'NC')).toBeNull();
  });

  it('refuses a file that differs from its _meta.json entry', async () => {
    const { bucket } = await run(fixtureOutput('forward'));
    await bucket.putBytes(
      bucketKeys.stageOut(EXECUTIVE_STAGE, 'NC', EXECUTIVE_FILES.report),
      Buffer.from('{}'),
      'application/json',
    );
    await expect(latestExecutiveOutput(context(bucket), 'NC')).rejects.toBeInstanceOf(
      StageOutputMismatchError,
    );
  });

  it('keeps a row whose holder is unknown', async () => {
    const output = buildExecutiveOutput(fixtureHolderIndex(), {
      scope: 'FL',
      checkedAt: CHECKED_AT,
      drafts: [
        draft(1, {
          scope: 'FL',
          kind: 'agreement_287g',
          ref: `${SHERIFF_COLLIER_OFFICE}@2024-02-01`,
          officeKey: SHERIFF_COLLIER_OFFICE,
          measureKey: null,
          identifier: null,
          agreementModel: 'jail_enforcement',
          date: '2024-02-01',
        }),
      ],
    });
    const bucket = createMemoryBucket();
    const result = await runStage(stage(output, 'FL'), context(bucket), ['FL'], {
      dryRun: false,
    });
    expect(result.exitCode).toBe(0);
    const latest = await latestExecutiveOutput(context(bucket), 'FL');
    expect(latest?.rows[0]).toMatchObject({ person_key: null, holder_basis: null });
    expect(latest?.report.holder.since_unknown).toBe(1);
  });
});

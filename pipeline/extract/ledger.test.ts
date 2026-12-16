import type { LedgerObject } from '@citizenrun/ai';
import {
  AiDonorsTotalSchema,
  AiLabelsTotalSchema,
  AiMonthTotalSchema,
  AiSummariesTotalSchema,
} from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { parseArgs } from '../lib/args.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import {
  FixtureLabels,
  FixtureMinutes,
  labelContext,
  labelEntry,
  submitDeps,
} from '../records/label-queue.fixtures.ts';
import { readLabelQueue, runLabelSubmit, writeLabelQueue } from '../records/label-queue.ts';
import { aiCommands } from './commands.ts';
import {
  LedgerObjectExists,
  aiDonorsStoppedKey,
  aiSummariesStoppedKey,
  aiSummariesTotalKey,
  readSummariesStopped,
  summariesCapOf,
  writeSummariesStopped,
  aiDonorsTotalKey,
  donorsCapOf,
  labelsCapOf,
  readDonorsStopped,
  writeDonorsStopped,
  ledgerMonth,
  minutesCapOf,
  minutesTotalKey,
  readLabelsStopped,
  readLedgerObjects,
  readMinutesStopped,
  readStopped,
  writeLabelsStopped,
  writeMinutesStopped,
  settledReservations,
  writeLedgerObject,
  writeMonthTotal,
  writeStopped,
} from './ledger.ts';
import { runMinutesSubmit } from './minutes-submit.ts';
import { customIdFor } from './prompts.ts';
import { FIXTURE_NOW, storedEntry } from './queue.fixtures.ts';
import { writeQueue } from './queue.ts';
import { runSubmit } from './submit.ts';

const R1 = '01900000-0000-7000-8000-000000000001';
const R2 = '01900000-0000-7000-8000-000000000002';
const NOW = new Date('2026-11-20T15:00:00.000Z');

const SUBMIT: LedgerObject = {
  run_id: 'run-1',
  workflow: 'ai-submit',
  created_at: '2026-11-20T10:00:00.000Z',
  entries: [
    {
      kind: 'reserve',
      reservation_id: R1,
      custom_id: `${'a'.repeat(40)}A`,
      batch_id: 'msgbatch_1',
      micro_usd: 900,
      line: 'pages',
    },
    {
      kind: 'reserve',
      reservation_id: R2,
      custom_id: `${'b'.repeat(40)}A`,
      batch_id: 'msgbatch_1',
      micro_usd: 700,
      line: 'labels',
    },
  ],
};
const COLLECT: LedgerObject = {
  run_id: 'run-2',
  workflow: 'ai-collect',
  created_at: '2026-11-20T12:00:00.000Z',
  entries: [
    {
      kind: 'settle',
      reservation_id: R1,
      micro_usd: 300,
      input_tokens: 4000,
      output_tokens: 400,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      line: 'pages',
    },
  ],
};

describe('the ledger in the bucket', () => {
  it('objects are append-only', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/pipeline/run-1.json']);
    await expect(writeLedgerObject(bucket, '2026-11', { ...SUBMIT, entries: [] })).rejects.toThrow(
      LedgerObjectExists,
    );
    expect(await readLedgerObjects(bucket, '2026-11')).toEqual([SUBMIT]);
  });

  it('the month total is settled plus open reservations, validated by AiMonthTotalSchema', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    await writeLedgerObject(bucket, '2026-11', COLLECT);
    // An object of another month counts nowhere here.
    await writeLedgerObject(bucket, '2026-10', { ...SUBMIT, run_id: 'run-0' });
    const total = await writeMonthTotal(bucket, '2026-11', NOW, null);
    // Reserved 900 and 700; the first settled at 300: 300 settled, 700 still open.
    expect(total).toEqual({
      month: '2026-11',
      settled_micro_usd: 300,
      reserved_micro_usd: 700,
      updated_at: '2026-11-20T15:00:00.000Z',
    });
    expect(await bucket.getJson(bucketKeys.aiLedgerTotal('2026-11'), AiMonthTotalSchema)).toEqual(
      total,
    );
    expect(settledReservations([SUBMIT, COLLECT])).toEqual(new Set([R1]));
  });

  it('the month total of a month with no object is zero', async () => {
    const bucket = createMemoryBucket();
    expect(await writeMonthTotal(bucket, '2026-11', NOW, null)).toMatchObject({
      settled_micro_usd: 0,
      reserved_micro_usd: 0,
    });
  });

  it('the stopped file round-trips', async () => {
    const bucket = createMemoryBucket();
    expect(await readStopped(bucket, '2026-11')).toBeNull();
    await writeStopped(bucket, '2026-11', 'share_exhausted', NOW);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/pipeline-stopped.json']);
    expect(await readStopped(bucket, '2026-11')).toEqual({
      at: '2026-11-20T15:00:00.000Z',
      reason: 'share_exhausted',
    });
    await bucket.putBytes(
      bucketKeys.aiLedgerStopped('2026-12'),
      Buffer.from('{"at":"2026-12-01T00:00:00.000Z","reason":"workspace_limit","extra":1}'),
      'application/json',
    );
    await expect(readStopped(bucket, '2026-12')).rejects.toThrow();
  });

  it('labels-total.json is written beside the month total when the cap is known', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    await writeLedgerObject(bucket, '2026-11', COLLECT);
    const total = await writeMonthTotal(bucket, '2026-11', NOW, 5_000_000);
    // Both lines in the pipeline total; only the labels reservation of 700 in the labels total.
    expect(total).toMatchObject({ settled_micro_usd: 300, reserved_micro_usd: 700 });
    expect(await bucket.getJson(bucketKeys.aiLabelsTotal('2026-11'), AiLabelsTotalSchema)).toEqual({
      month: '2026-11',
      settled_micro_usd: 0,
      reserved_micro_usd: 700,
      cap_micro_usd: 5_000_000,
      updated_at: '2026-11-20T15:00:00.000Z',
    });
  });

  it('without the cap no labels total is written and the run says so', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    await writeMonthTotal(bucket, '2026-11', NOW, null, log);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/pipeline-total.json']);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ level: 'info', event: 'labels_total.cap_unknown' }),
    ]);
  });

  it('labelsCapOf reads AI_LABELS_BUDGET_USD and invents nothing', () => {
    const { log } = captureLogger();
    const base = {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
    };
    expect(labelsCapOf(loadEnv(base, log))).toBeNull();
    expect(labelsCapOf(loadEnv({ ...base, AI_LABELS_BUDGET_USD: '5' }, log))).toBe(5_000_000);
  });

  it('the labels stopped file round-trips', async () => {
    const bucket = createMemoryBucket();
    expect(await readLabelsStopped(bucket, '2026-11')).toBeNull();
    await writeLabelsStopped(bucket, '2026-11', NOW);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/labels-stopped.json']);
    expect(await readLabelsStopped(bucket, '2026-11')).toEqual({
      at: '2026-11-20T15:00:00.000Z',
      reason: 'labels_exhausted',
    });
    expect(await readStopped(bucket, '2026-11')).toBeNull();
  });

  it('ledgerMonth is the UTC month', () => {
    // 04:30 UTC on 1 December is still 30 November in Eastern time.
    expect(ledgerMonth(new Date('2026-12-01T04:30:00Z'))).toBe('2026-12');
    expect(ledgerMonth(new Date('2026-11-30T23:59:59.999Z'))).toBe('2026-11');
  });
});

describe('the minutes line', () => {
  const MINUTES_RESERVE: LedgerObject = {
    run_id: 'run-3-minutes',
    workflow: 'ai-submit',
    created_at: '2026-11-20T11:00:00.000Z',
    entries: [
      {
        kind: 'reserve',
        reservation_id: '01900000-0000-7000-8000-000000000003',
        custom_id: `M${'c'.repeat(40)}A`,
        batch_id: 'msgbatch_3',
        micro_usd: 400,
        line: 'minutes',
      },
    ],
  };

  it('minutes-total.json is written beside labels-total.json once the month holds a minutes entry', async () => {
    const bucket = createMemoryBucket();
    // No minutes entry yet: the pipeline and labels totals only.
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    await writeMonthTotal(bucket, '2026-11', NOW, 5_000_000, undefined, null, 10_000_000);
    expect(await bucket.head(minutesTotalKey('2026-11'))).toBeNull();
    await writeLedgerObject(bucket, '2026-11', MINUTES_RESERVE);
    await writeMonthTotal(bucket, '2026-11', NOW, 5_000_000, undefined, null, 10_000_000);
    expect(await bucket.getJson(minutesTotalKey('2026-11'), AiLabelsTotalSchema)).toEqual({
      month: '2026-11',
      settled_micro_usd: 0,
      reserved_micro_usd: 400,
      cap_micro_usd: 10_000_000,
      updated_at: '2026-11-20T15:00:00.000Z',
    });
    // pipeline-total.json counts every line.
    expect(
      await bucket.getJson(bucketKeys.aiLedgerTotal('2026-11'), AiMonthTotalSchema),
    ).toMatchObject({ reserved_micro_usd: 900 + 700 + 400 });
    expect(minutesTotalKey('2026-11')).toBe('ai-ledger/2026-11/minutes-total.json');
    expect(() => minutesTotalKey('2026-13')).toThrow(RangeError);
  });

  it('minutesCapOf reads AI_MINUTES_BUDGET_USD, 10 dollars when unset', () => {
    const { log } = captureLogger();
    const base = {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
    };
    expect(minutesCapOf(loadEnv(base, log))).toBe(10_000_000);
    expect(minutesCapOf(loadEnv({ ...base, AI_MINUTES_BUDGET_USD: '25' }, log))).toBe(25_000_000);
  });

  it('the minutes stopped file round-trips and stops nothing else', async () => {
    const bucket = createMemoryBucket();
    expect(await readMinutesStopped(bucket, '2026-11')).toBeNull();
    await writeMinutesStopped(bucket, '2026-11', NOW);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/minutes-stopped.json']);
    expect(await readMinutesStopped(bucket, '2026-11')).toEqual({
      at: '2026-11-20T15:00:00.000Z',
      reason: 'minutes_exhausted',
    });
    expect(await readStopped(bucket, '2026-11')).toBeNull();
    expect(await readLabelsStopped(bucket, '2026-11')).toBeNull();
  });

  it('a reservation crossing AI_MINUTES_BUDGET_USD writes minutes-stopped.json and leaves labels and pages running', async () => {
    const bucket = createMemoryBucket();
    // 0.9999 dollars of the 1-dollar minutes line are already settled this month.
    await writeLedgerObject(bucket, '2026-11', {
      run_id: 'earlier-minutes',
      workflow: 'ai-collect',
      created_at: '2026-11-10T10:00:00.000Z',
      entries: [
        {
          kind: 'settle',
          reservation_id: '01900000-0000-7000-8000-000000000009',
          micro_usd: 999_900,
          input_tokens: 1,
          output_tokens: 1,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          line: 'minutes',
        },
      ],
    });
    const minutes = new FixtureMinutes();
    const minutesSha = await minutes.add(bucket);
    const labels = new FixtureLabels();
    const tagSha = await labels.addMatter(bucket);
    const tag = labelEntry('tag_only', tagSha);
    await writeLabelQueue(bucket, [
      labelEntry('minutes_a', minutesSha),
      labelEntry('minutes_b', minutesSha),
      tag,
    ]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.scriptTagOnly(tagSha, { kind: 'tags', tags: [] });
    const ctx = labelContext(bucket, { runId: 'submit-1' });
    const minutesCtx = { ...ctx, env: { ...ctx.env, AI_MINUTES_BUDGET_USD: 1 } };
    const report = await runMinutesSubmit(minutesCtx, {
      ai,
      budgetUsd: 42,
      minutesBudgetUsd: 1,
      resolve: minutes.resolve,
    });
    expect(report).toMatchObject({ reserved: 0, batches: [], stopped: 'minutes_exhausted' });
    expect(ai.batches).toEqual([]);
    expect(await readMinutesStopped(bucket, '2026-11')).not.toBeNull();
    expect(await readStopped(bucket, '2026-11')).toBeNull();
    expect(await readLabelsStopped(bucket, '2026-11')).toBeNull();
    // The two passes wait in the queue.
    expect((await readLabelQueue(bucket)).map((e) => e.kind)).toEqual([
      'tag_only',
      'minutes_a',
      'minutes_b',
    ]);
    // A later minutes run stops at the file; labels and pages still create their batches.
    const again = await runMinutesSubmit(minutesCtx, {
      ai,
      budgetUsd: 42,
      minutesBudgetUsd: 10,
      resolve: minutes.resolve,
    });
    expect(again.stopped).toBe('minutes_exhausted');
    const labelReport = await runLabelSubmit(
      labelContext(bucket, { runId: 'labels-1' }),
      submitDeps(labels, ai),
    );
    expect(labelReport).toMatchObject({ reserved: 1, stopped: null });
    const page = await storedEntry(bucket, 'Council members are paid $52,941 per year.');
    await writeQueue(bucket, [page]);
    ai.script(customIdFor(page), { kind: 'findings', findings: [] });
    const pages = await runSubmit(labelContext(bucket, { runId: 'pages-1' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(pages.batches).toHaveLength(1);
    expect(pages.stopped).toBeNull();
    expect(ai.batches).toHaveLength(2);
  });

  it('without the key ai-submit --kind minutes logs no_key and exits 0', async () => {
    const bucket = createMemoryBucket();
    await writeLabelQueue(bucket, [labelEntry('minutes_a', 'c'.repeat(64))]);
    const before = bucket.keys();
    const { log, lines } = captureLogger();
    const ctx = labelContext(bucket, { log });
    const noKey = { ...ctx, env: { ...ctx.env, ANTHROPIC_API_KEY: null } };
    lines.length = 0;
    let asked = 0;
    const [submit] = aiCommands({
      aiFor: () => null,
      minutes: () => {
        asked += 1;
        return Promise.resolve(null);
      },
    });
    const exit = await submit?.run(noKey, parseArgs(['ai-submit', '--kind', 'minutes']), null);
    expect(exit).toBe(0);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        event: 'ai.skipped',
        command: 'ai-submit --kind minutes',
        reason: 'no_key',
      }),
    ]);
    expect(asked).toBe(0);
    expect(bucket.keys()).toEqual(before);
  });

  it('with the key and no minutes source ai-submit --kind minutes exits 0 and sends nothing', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    const [submit] = aiCommands({ aiFor: () => ai });
    const exit = await submit?.run(
      labelContext(bucket, { log }),
      parseArgs(['ai-submit', '--kind', 'minutes']),
      null,
    );
    expect(exit).toBe(0);
    expect(lines.some((line) => line.parsed.event === 'minutes_submit.no_source')).toBe(true);
    expect(ai.requests).toEqual([]);
  });
});

describe('the donors line files', () => {
  const R3 = '01900000-0000-7000-8000-000000000003';
  const DONORS: LedgerObject = {
    run_id: 'run-1-donors',
    workflow: 'ai-submit',
    created_at: '2026-11-20T10:00:00.000Z',
    entries: [
      {
        kind: 'reserve',
        reservation_id: R3,
        custom_id: `D${'b'.repeat(40)}`,
        batch_id: 'msgbatch_d',
        micro_usd: 1200,
        line: 'donors',
      },
    ],
  };

  it('donors-total.json is written beside the month total when the donors cap is known', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    await writeLedgerObject(bucket, '2026-11', DONORS);
    const total = await writeMonthTotal(bucket, '2026-11', NOW, null, undefined, 10_000_000);
    expect(total).toMatchObject({ reserved_micro_usd: 900 + 700 + 1200 });
    expect(await bucket.getJson(aiDonorsTotalKey('2026-11'), AiDonorsTotalSchema)).toEqual({
      month: '2026-11',
      settled_micro_usd: 0,
      reserved_micro_usd: 1200,
      cap_micro_usd: 10_000_000,
      updated_at: '2026-11-20T15:00:00.000Z',
    });
    // Without the labels cap the labels total is still left out.
    expect(await bucket.head(bucketKeys.aiLabelsTotal('2026-11'))).toBeNull();
  });

  it('without the donors cap no donors total is written', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', DONORS);
    await writeMonthTotal(bucket, '2026-11', NOW, 5_000_000);
    expect(await bucket.head(aiDonorsTotalKey('2026-11'))).toBeNull();
    expect(await bucket.head(bucketKeys.aiLabelsTotal('2026-11'))).not.toBeNull();
  });

  it('the donors stopped file round-trips and stops nothing else', async () => {
    const bucket = createMemoryBucket();
    expect(await readDonorsStopped(bucket, '2026-11')).toBeNull();
    await writeDonorsStopped(bucket, '2026-11', NOW);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/donors-stopped.json']);
    expect(await readDonorsStopped(bucket, '2026-11')).toEqual({
      at: '2026-11-20T15:00:00.000Z',
      reason: 'donors_exhausted',
    });
    expect(await readStopped(bucket, '2026-11')).toBeNull();
    expect(await readLabelsStopped(bucket, '2026-11')).toBeNull();
  });

  it('the donors keys take a ledger month only', () => {
    expect(aiDonorsTotalKey('2026-11')).toBe('ai-ledger/2026-11/donors-total.json');
    expect(aiDonorsStoppedKey('2026-11')).toBe('ai-ledger/2026-11/donors-stopped.json');
    expect(() => aiDonorsTotalKey('2026-13')).toThrow(RangeError);
    expect(() => aiDonorsStoppedKey('../x')).toThrow(RangeError);
  });

  it('donorsCapOf reads AI_DONORS_BUDGET_USD and invents nothing', () => {
    const { log } = captureLogger();
    const base = {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
    };
    expect(donorsCapOf(loadEnv(base, log))).toBeNull();
    expect(donorsCapOf(loadEnv({ ...base, AI_DONORS_BUDGET_USD: '10' }, log))).toBe(10_000_000);
  });
});

describe('the summaries line files', () => {
  const R4 = '01900000-0000-7000-8000-000000000004';
  const R5 = '01900000-0000-7000-8000-000000000005';
  const SUMMARIES: LedgerObject = {
    run_id: 'run-1-summaries',
    workflow: 'summary-measure',
    created_at: '2026-11-20T10:00:00.000Z',
    entries: [
      {
        kind: 'reserve',
        reservation_id: R4,
        custom_id: `P${'c'.repeat(40)}`,
        batch_id: 'msgbatch_p',
        micro_usd: 800,
        line: 'summaries',
      },
      {
        kind: 'reserve',
        reservation_id: R5,
        custom_id: `P${'d'.repeat(40)}`,
        batch_id: 'msgbatch_p',
        micro_usd: 600,
        line: 'summaries',
      },
      {
        kind: 'settle',
        reservation_id: R5,
        micro_usd: 250,
        input_tokens: 900,
        output_tokens: 120,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        line: 'summaries',
      },
    ],
  };

  it('summaries-total.json is written beside the month total when the summaries cap is known', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUBMIT);
    await writeLedgerObject(bucket, '2026-11', COLLECT);
    await writeLedgerObject(bucket, '2026-11', SUMMARIES);
    const total = await writeMonthTotal(
      bucket,
      '2026-11',
      NOW,
      5_000_000,
      undefined,
      null,
      null,
      3_000_000,
    );
    // pipeline-total.json counts every line: pages 300 settled, labels 700 open, summaries 250 and 800.
    expect(total).toMatchObject({ settled_micro_usd: 300 + 250, reserved_micro_usd: 700 + 800 });
    expect(await bucket.getJson(aiSummariesTotalKey('2026-11'), AiSummariesTotalSchema)).toEqual({
      month: '2026-11',
      settled_micro_usd: 250,
      reserved_micro_usd: 800,
      cap_micro_usd: 3_000_000,
      updated_at: '2026-11-20T15:00:00.000Z',
    });
    expect(
      await bucket.getJson(bucketKeys.aiLabelsTotal('2026-11'), AiLabelsTotalSchema),
    ).toMatchObject({ settled_micro_usd: 0, reserved_micro_usd: 700 });
  });

  it('without the summaries cap no summaries total is written', async () => {
    const bucket = createMemoryBucket();
    await writeLedgerObject(bucket, '2026-11', SUMMARIES);
    await writeMonthTotal(bucket, '2026-11', NOW, 5_000_000);
    expect(await bucket.head(aiSummariesTotalKey('2026-11'))).toBeNull();
  });

  it('the summaries stopped file round-trips and stops nothing else', async () => {
    const bucket = createMemoryBucket();
    expect(await readSummariesStopped(bucket, '2026-11')).toBeNull();
    await writeSummariesStopped(bucket, '2026-11', NOW);
    expect(bucket.keys()).toEqual(['ai-ledger/2026-11/summaries-stopped.json']);
    expect(await readSummariesStopped(bucket, '2026-11')).toEqual({
      at: '2026-11-20T15:00:00.000Z',
      reason: 'summaries_exhausted',
    });
    expect(await readStopped(bucket, '2026-11')).toBeNull();
    expect(await readLabelsStopped(bucket, '2026-11')).toBeNull();
    expect(await readMinutesStopped(bucket, '2026-11')).toBeNull();
    expect(await readDonorsStopped(bucket, '2026-11')).toBeNull();
  });

  it('the summaries keys take a ledger month only', () => {
    expect(aiSummariesTotalKey('2026-11')).toBe('ai-ledger/2026-11/summaries-total.json');
    expect(aiSummariesStoppedKey('2026-11')).toBe('ai-ledger/2026-11/summaries-stopped.json');
    expect(() => aiSummariesTotalKey('2026-13')).toThrow(RangeError);
    expect(() => aiSummariesStoppedKey('../x')).toThrow(RangeError);
  });

  it('summariesCapOf reads AI_SUMMARY_BUDGET_USD and invents nothing', () => {
    const { log } = captureLogger();
    const base = {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
    };
    expect(summariesCapOf(loadEnv(base, log))).toBeNull();
    expect(summariesCapOf(loadEnv({ ...base, AI_SUMMARY_BUDGET_USD: '3' }, log))).toBe(3_000_000);
  });
});

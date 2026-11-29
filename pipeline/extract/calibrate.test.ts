import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { writeBatchResults } from './batch-files.ts';
import type { BatchResultLine } from './batch-files.ts';
import {
  CALIBRATION_STATES,
  CalibrationPointerSchema,
  CalibrationReportSchema,
  PricingFileChanged,
  nearestRank,
  runCalibrate,
  selectCalibration,
  writePricingConstants,
} from './calibrate.ts';
import { customIdFor } from './prompts.ts';
import { compareQueue, writeQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import {
  FIXTURE_NOW,
  fixtureContext,
  fixtureEntry,
  fixtureSha,
  storedEntry,
} from './queue.fixtures.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pipeline-calibrate-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A copy of the repository's pricing file under a temporary root. */
async function pricingCopy(): Promise<{ root: string; path: string; original: string }> {
  const path = join(dir, 'packages', 'ai', 'pricing.ts');
  await mkdir(join(dir, 'packages', 'ai'), { recursive: true });
  await copyFile(join(repoRoot(), 'packages', 'ai', 'pricing.ts'), path);
  return { root: dir, path, original: await readFile(path, 'utf8') };
}

function stateEntries(state: string, count: number, from = 0): QueueEntry[] {
  return Array.from({ length: count }, (_, i) =>
    fixtureEntry({
      state,
      text_sha256: fixtureSha(`${state}-${String(i)}`),
      urgency_days: from + i,
    }),
  );
}

describe('selection', () => {
  it('selects 40 pages from each pilot state in queue order', () => {
    const queue = [
      ...CALIBRATION_STATES.flatMap((state) => stateEntries(state, 50)),
      ...stateEntries('ZZ', 10),
      ...stateEntries('NC', 5, 100).map((entry) => ({ ...entry, pass: 'B' as const })),
      ...stateEntries('WA', 5, 100).map((entry) => ({
        ...entry,
        content: 'pdf' as const,
        text_sha256: fixtureSha(`pdf-${entry.text_sha256}`),
      })),
    ];
    const selected = selectCalibration([...queue].reverse(), 200);
    expect(selected).toHaveLength(200);
    for (const [index, state] of CALIBRATION_STATES.entries()) {
      const part = selected.slice(index * 40, index * 40 + 40);
      const expected = stateEntries(state, 50).sort(compareQueue).slice(0, 40);
      expect(part).toEqual(expected);
    }
  });

  it('fills a short state from the others', () => {
    const queue = [
      ...stateEntries('NC', 10),
      ...stateEntries('WA', 50),
      ...stateEntries('TX', 50),
      ...stateEntries('LA', 50, 1000),
      ...stateEntries('VA', 50),
    ];
    const selected = selectCalibration(queue, 200);
    expect(selected).toHaveLength(200);
    const count = (state: string) => selected.filter((entry) => entry.state === state).length;
    // NC gives its 10, every other state 40, and the 30 left come from the rest in queue order:
    // urgencies 40 to 49 of WA, TX and VA come before every LA entry (1,000 and above).
    expect([count('NC'), count('WA'), count('TX'), count('LA'), count('VA')]).toEqual([
      10, 50, 50, 40, 50,
    ]);
    expect(selected.slice(0, 10).every((entry) => entry.state === 'NC')).toBe(true);
    expect(selected.slice(170).map((entry) => entry.urgency_days)).toEqual([
      40, 40, 40, 41, 41, 41, 42, 42, 42, 43, 43, 43, 44, 44, 44, 45, 45, 45, 46, 46, 46, 47, 47,
      47, 48, 48, 48, 49, 49, 49,
    ]);
  });

  it('takes at most the pages asked for', () => {
    const queue = CALIBRATION_STATES.flatMap((state) => stateEntries(state, 3));
    const selected = selectCalibration(queue, 7);
    expect(selected.map((entry) => entry.state)).toEqual([
      'NC',
      'NC',
      'WA',
      'WA',
      'TX',
      'TX',
      'LA',
    ]);
  });

  it('nearest rank', () => {
    const sorted = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(nearestRank(sorted, 0.95)).toBe(19);
    expect(nearestRank(sorted, 0.5)).toBe(10);
    expect(nearestRank([7], 0.95)).toBe(7);
    expect(() => nearestRank([], 0.5)).toThrow(RangeError);
  });
});

describe('the pricing constants', () => {
  it('writes the two constants and nothing else', async () => {
    const { root, path, original } = await pricingCopy();
    await writePricingConstants(root, { inputP95: 6123, outputP95: 412 });
    const before = original.split('\n');
    const after = (await readFile(path, 'utf8')).split('\n');
    expect(after).toHaveLength(before.length);
    const changed = after.flatMap((line, i) => (line === before[i] ? [] : [[before[i], line]]));
    expect(changed).toEqual([
      [
        'export const EXPECTED_INPUT_TOKENS_P95: number | null = null;',
        'export const EXPECTED_INPUT_TOKENS_P95: number | null = 6123;',
      ],
      [
        'export const EXPECTED_OUTPUT_TOKENS_P95: number | null = null;',
        'export const EXPECTED_OUTPUT_TOKENS_P95: number | null = 412;',
      ],
    ]);
    // A second measurement replaces the first.
    await writePricingConstants(root, { inputP95: 7000, outputP95: 500 });
    expect(await readFile(path, 'utf8')).toContain(
      'EXPECTED_OUTPUT_TOKENS_P95: number | null = 500;',
    );
  });

  it('a changed pricing file is refused', async () => {
    const { root, path, original } = await pricingCopy();
    const renamed = original.replace(
      'EXPECTED_OUTPUT_TOKENS_P95: number | null',
      'EXPECTED_OUTPUT_TOKENS_P95: number',
    );
    await writeFile(path, renamed);
    await expect(writePricingConstants(root, { inputP95: 1, outputP95: 1 })).rejects.toThrow(
      PricingFileChanged,
    );
    expect(await readFile(path, 'utf8')).toBe(renamed);
    const doubled = `${original}\nexport const EXPECTED_INPUT_TOKENS_P95: number | null = null;\n`;
    await writeFile(path, doubled);
    await expect(writePricingConstants(root, { inputP95: 1, outputP95: 1 })).rejects.toThrow(
      PricingFileChanged,
    );
    expect(await readFile(path, 'utf8')).toBe(doubled);
  });
});

describe('runs', () => {
  it('phases: submitted, waiting, reported', async () => {
    const { root, path } = await pricingCopy();
    const bucket = createMemoryBucket();
    const entries: QueueEntry[] = [];
    for (const [i, state] of ['NC', 'NC', 'WA'].entries()) {
      entries.push(
        await storedEntry(
          bucket,
          `Fixture calibration page ${String(i)}. The board meets monthly.`,
          {
            state,
            urgency_days: i,
          },
        ),
      );
    }
    const other = await storedEntry(bucket, 'Fixture page of another state.', { state: 'ZZ' });
    await writeQueue(bucket, [...entries, other]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    for (const entry of entries) ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
    const deps = { ai, budgetUsd: 42, pages: 3, repoRoot: root };

    const { log, lines } = captureLogger();
    expect(await runCalibrate(fixtureContext(bucket, { log }), deps)).toEqual({
      phase: 'submitted',
      exitCode: 0,
    });
    const pointer = await bucket.getJson(bucketKeys.calibrationPointer(), CalibrationPointerSchema);
    expect(pointer).toEqual({
      batch_ids: ['msgbatch_fake_1'],
      run_id: 'run-1',
      submitted_at: FIXTURE_NOW.toISOString(),
      pages: 3,
      reported_at: null,
    });
    // NC's first, WA's first, then NC's second: the selection order.
    expect(ai.batches[0]?.customIds).toEqual(
      [entries[0], entries[2], entries[1]].map((e) => customIdFor(e as QueueEntry)),
    );
    const [object] = bucket.keys().filter((key) => key.startsWith('ai-ledger/2026-11/pipeline/'));
    expect(object).toBe('ai-ledger/2026-11/pipeline/run-1.json');

    expect(await runCalibrate(fixtureContext(bucket, { log, runId: 'run-2' }), deps)).toEqual({
      phase: 'waiting',
      exitCode: 0,
    });
    expect(lines.filter((line) => line.parsed.event === 'ai_calibrate.waiting')).toHaveLength(1);

    // Collect has processed the batch: its marker is gone and its results are stored.
    await bucket.delete([bucketKeys.aiBatchOpen('msgbatch_fake_1')]);
    const usage = (input: number, output: number, cacheRead = 0) => ({
      inputTokens: input,
      outputTokens: output,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: cacheRead,
    });
    const results: BatchResultLine[] = [
      {
        customId: customIdFor(entries[0] as QueueEntry),
        type: 'succeeded',
        outcome: { kind: 'end_turn', blocks: [], usage: usage(1000, 300, 1200) },
      },
      {
        customId: customIdFor(entries[2] as QueueEntry),
        type: 'succeeded',
        outcome: { kind: 'max_tokens', usage: usage(4000, 2500) },
      },
      { customId: customIdFor(entries[1] as QueueEntry), type: 'errored', errorType: 'api_error' },
    ];
    await writeBatchResults(bucket, 'msgbatch_fake_1', results);
    const reported = captureLogger();
    expect(
      await runCalibrate(fixtureContext(bucket, { log: reported.log, runId: 'run-3' }), deps),
    ).toEqual({ phase: 'reported', exitCode: 0 });
    const report = await bucket.getJson(
      bucketKeys.calibrationReport('msgbatch_fake_1'),
      CalibrationReportSchema,
    );
    // Input tokens 2,200 and 4,000; output 300 and 2,500: nearest rank of two values.
    expect(report).toEqual({
      batch_ids: ['msgbatch_fake_1'],
      measured_at: FIXTURE_NOW.toISOString(),
      pages: 3,
      succeeded: 2,
      input_tokens: { median: 2200, p95: 4000 },
      output_tokens: { median: 300, p95: 2500 },
      truncated: 1,
      refused: 0,
      labelled_subset: [entries[0], entries[2], entries[1]].map((e) => ({
        text_sha256: (e as QueueEntry).text_sha256,
        url: (e as QueueEntry).url,
        findings_key: bucketKeys.findings((e as QueueEntry).text_sha256, 'A'),
      })),
    });
    const pricing = await readFile(path, 'utf8');
    expect(pricing).toContain('EXPECTED_INPUT_TOKENS_P95: number | null = 4000;');
    expect(pricing).toContain('EXPECTED_OUTPUT_TOKENS_P95: number | null = 2500;');
    expect(
      (await bucket.getJson(bucketKeys.calibrationPointer(), CalibrationPointerSchema))
        ?.reported_at,
    ).toBe(FIXTURE_NOW.toISOString());
    expect(
      reported.lines.find((line) => line.parsed.event === 'ai_calibrate.report')?.parsed,
    ).toMatchObject({
      inputMedian: 2200,
      inputP95: 4000,
      outputMedian: 300,
      outputP95: 2500,
    });
  });

  it('logs no_pages and exits 1 when no pilot-state page is queued', async () => {
    const bucket = createMemoryBucket();
    await writeQueue(bucket, [fixtureEntry({ state: 'ZZ' })]);
    const { log, lines } = captureLogger();
    const result = await runCalibrate(fixtureContext(bucket, { log }), {
      ai: new FakeAi(),
      budgetUsd: 42,
      pages: 200,
      repoRoot: dir,
    });
    expect(result).toEqual({ phase: 'no_pages', exitCode: 1 });
    expect(lines.filter((line) => line.parsed.event === 'ai_calibrate.no_pages')).toHaveLength(1);
    expect(await bucket.head(bucketKeys.calibrationPointer())).toBeNull();
  });

  it('a missing results object is a defect: exit 1', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.calibrationPointer(),
      {
        batch_ids: ['msgbatch_gone'],
        run_id: 'run-1',
        submitted_at: FIXTURE_NOW.toISOString(),
        pages: 1,
        reported_at: null,
      },
      CalibrationPointerSchema,
    );
    const { log, lines } = captureLogger();
    const result = await runCalibrate(fixtureContext(bucket, { log }), {
      ai: new FakeAi(),
      budgetUsd: 42,
      pages: 200,
      repoRoot: dir,
    });
    expect(result).toEqual({ phase: 'reported', exitCode: 1 });
    expect(
      lines.find((line) => line.parsed.event === 'ai_calibrate.results_missing')?.parsed,
    ).toMatchObject({ level: 'error', batchId: 'msgbatch_gone' });
  });
});

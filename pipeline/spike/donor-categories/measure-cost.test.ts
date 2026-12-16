import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { AiBatchItem, AiBatchResult, AiClient } from '@citizenrun/ai';
import { afterEach, describe, expect, it } from 'vitest';
import { readLedgerObjects } from '../../extract/ledger.ts';
import { repoRoot } from '../../lib/paths.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CostMeasurementSchema,
  decidedByFiledCode,
  drawTexts,
  lastCompleteMonths,
  p95,
  projection,
  reviewSampleKey,
  runCostPart,
} from './measure-cost.ts';
import type { Population } from './measure-cost.ts';
import { EVIDENCE_DIR, loadDraftRules } from './measure.ts';
import type { EligibleText, RulesMeasurement } from './measure.ts';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function texts(employers: number, occupations: number): EligibleText[] {
  const out: EligibleText[] = [];
  for (let i = 0; i < employers; i += 1) {
    out.push({
      field: 'employer',
      text: `FIXTURE EMPLOYER ${String(i)}${i % 7 === 0 ? ' LAW FIRM' : ''}`,
      cents: 100,
      first: 202610,
    });
  }
  for (let i = 0; i < occupations; i += 1) {
    out.push({
      field: 'occupation',
      text: `FIXTURE OCCUPATION ${String(i)}`,
      cents: 100,
      first: 202609,
    });
  }
  return out;
}

const COMMITTEES = { total: 100, by_filed_code: 90, needing_a_name: 10 } as const;

function rulesFigures(): RulesMeasurement {
  const zero = { cents: 0, rows: 0 };
  const textCounts = (n: number) => ({
    distinct: n * 3,
    eligible: n,
    eligible_unclassified: n,
    classified_by_rules: n,
  });
  return {
    version: 1,
    cycle: 2026,
    measured_at: NOW.toISOString(),
    draft_version: 'spike-1',
    edition: {
      url: 'https://www.fec.gov/files/bulk-downloads/2026/indiv26.zip',
      last_modified: null,
      bytes: 1,
    },
    transaction_types: { include: ['15'], exclude: ['24T'] },
    lines: { total: 0, bad: 0, memo: 0, other_entity: 0, bad_amount: 0, excluded_type: 0 },
    excluded_types: [],
    kept: zero,
    classified: { ...zero, cents_bp: 0, rows_bp: 0 },
    by_method: { status: zero, employer: zero, occupation: zero },
    by_category: [],
    by_rule: [],
    not_classified: { ...zero, both_uninformative_rows: 0 },
    sample: {
      rule: 'fnv1a32(CMTE_ID) % 20 = 0',
      scale: 20,
      committees: 1,
      kept: zero,
      employer: textCounts(1_200),
      occupation: textCounts(600),
      eligible_unclassified_first_month: [
        { month: '2026-08', employer: 999, occupation: 999 },
        { month: '2026-09', employer: 30, occupation: 15 },
        { month: '2026-10', employer: 60, occupation: 30 },
        { month: '2026-11', employer: 0, occupation: 0 },
      ],
    },
  };
}

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'donor-cost-'));
  roots.push(root);
  await mkdir(join(root, 'packages', 'ai'), { recursive: true });
  await writeFile(
    join(root, 'packages', 'ai', 'pricing.ts'),
    await readFile(join(repoRoot(), 'packages', 'ai', 'pricing.ts'), 'utf8'),
  );
  await mkdir(join(root, EVIDENCE_DIR), { recursive: true });
  await writeFile(join(root, EVIDENCE_DIR, 'rules.json'), JSON.stringify(rulesFigures()));
  return root;
}

function context(bucket: MemoryBucket, key: string | null): { ctx: RunContext; raw: () => string } {
  const capture = captureLogger();
  const base = fixtureContext({
    bucket,
    fetcher: NO_FETCHER,
    now: NOW,
    runId: 'zz-donor-cost',
    log: capture.log,
  });
  return {
    ctx: {
      ...base,
      env: { ...base.env, ANTHROPIC_API_KEY: key, AI_BUDGET_USD: 42, AI_LABELS_BUDGET_USD: 5 },
    },
    raw: () => capture.lines.map((line) => line.raw).join('\n'),
  };
}

/** A client that answers every item: law firms as legal services, everything else none. */
class ScriptedAi implements AiClient {
  readonly batches = new Map<string, readonly AiBatchItem[]>();
  createMessage(): never {
    throw new Error('not used');
  }
  countTokens(): never {
    throw new Error('not used');
  }
  listBatches(): Promise<never[]> {
    return Promise.resolve([]);
  }
  createBatch(items: readonly AiBatchItem[]) {
    const batchId = `msgbatch_fixture_${String(this.batches.size + 1)}`;
    this.batches.set(batchId, items);
    return Promise.resolve({ batchId });
  }
  retrieveBatch(batchId: string) {
    return Promise.resolve({
      batchId,
      status: 'ended' as const,
      createdAt: NOW.toISOString(),
      endedAt: NOW.toISOString(),
      requestCount: this.batches.get(batchId)?.length ?? 0,
    });
  }
  async *batchResults(batchId: string): AsyncIterable<AiBatchResult> {
    const items = await Promise.resolve(this.batches.get(batchId) ?? []);
    for (const item of items) {
      const text = item.request.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('');
      const answers = [...text.matchAll(/<item n="(\d+)" field="[a-z]+">([^<]*)<\/item>/g)].map(
        (m) =>
          (m[2] ?? '').includes('LAW FIRM')
            ? { n: Number(m[1]), code: 'naics-5411', quote: 'LAW FIRM' }
            : { n: Number(m[1]), code: 'none', quote: '' },
      );
      const cached = item.request.cacheSystem === true;
      yield {
        customId: item.customId,
        type: 'succeeded',
        outcome: {
          kind: 'end_turn',
          blocks: [{ text: JSON.stringify({ items: answers }), citedTexts: [] }],
          usage: {
            inputTokens: cached ? 1_500 : 2_700,
            outputTokens: 900,
            cacheWrite5mTokens: 0,
            cacheWrite1hTokens: 0,
            cacheReadTokens: cached ? 1_200 : 0,
          },
        },
      };
    }
  }
}

const population = (list: EligibleText[]) => (): Promise<Population> =>
  Promise.resolve({ texts: list, committees: COMMITTEES });

describe('the cost probe', () => {
  it('draws 1,000 employer and 500 occupation texts the same way every time', () => {
    const all = texts(1_500, 800);
    const first = drawTexts(all);
    expect(first.filter((t) => t.field === 'employer')).toHaveLength(1_000);
    expect(first.filter((t) => t.field === 'occupation')).toHaveLength(500);
    expect(drawTexts([...all].reverse())).toEqual(first);
  });

  it('projects the steady month from the last three complete months and the backfill from every eligible text', () => {
    expect(lastCompleteMonths(NOW)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(lastCompleteMonths(new Date('2027-01-03T00:00:00.000Z'))).toEqual([
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    const result = projection(
      rulesFigures(),
      { employer: 3_000, occupation: 2_000 },
      COMMITTEES,
      NOW,
    );
    // (30 + 60 + 0) / 3 x 20 employer texts and (15 + 30 + 0) / 3 x 20 occupation texts a month.
    expect(result.steady_texts_per_month).toEqual({ employer: 600, occupation: 300 });
    expect(result.steady_month_micro_usd).toBe(600 * 3 + 300 * 2);
    expect(result.backfill_texts).toEqual({ employer: 24_000, occupation: 12_000, committees: 10 });
    expect(result.backfill_micro_usd).toBe(Math.ceil((24_010 * 3_000 + 12_000 * 2_000) / 1_000));
    expect(p95([5, 1, 3, 2, 4])).toBe(5);
  });

  it('decides a committee by its filed codes as D-946 lists them', () => {
    const row = { type: 'Q', designation: 'U', orgType: '', connected: '' };
    expect(decidedByFiledCode(row)).toBe(true);
    expect(decidedByFiledCode({ ...row, connected: 'FIXTURE ORGANISATION 1' })).toBe(false);
    expect(decidedByFiledCode({ ...row, connected: 'FIXTURE ORGANISATION 1', orgType: 'L' })).toBe(
      true,
    );
    expect(decidedByFiledCode({ ...row, type: 'Y' })).toBe(true);
    expect(decidedByFiledCode({ ...row, type: 'C', designation: 'D' })).toBe(true);
    expect(decidedByFiledCode({ ...row, type: 'C' })).toBe(false);
  });

  it('without the key estimates, sends nothing and leaves the verdict null', async () => {
    const bucket = createMemoryBucket();
    const root = await tempRoot();
    const before = await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8');
    const { ctx, raw } = context(bucket, null);
    const code = await runCostPart(
      ctx,
      { cycle: 2026, handCheck: null },
      {
        ai: null,
        root,
        rules: await loadDraftRules(),
        population: population(texts(1_500, 800)),
      },
    );
    expect(code).toBe(0);
    const cost = CostMeasurementSchema.parse(
      JSON.parse(await readFile(join(root, EVIDENCE_DIR, 'cost.json'), 'utf8')),
    );
    expect(cost.mode).toBe('estimated');
    expect(cost.runs.uncached.requests).toHaveLength(15);
    expect(cost.runs.uncached.requests.every((row) => row.outcome === 'estimated')).toBe(true);
    expect(cost.per_1000_micro_usd.employer).toBeGreaterThan(0);
    expect(cost.cache_decision).toBeNull();
    expect(cost.p95).toBeNull();
    expect(cost.verdict).toBeNull();
    expect(bucket.keys()).toEqual([]);
    expect(raw()).toContain('"reason":"no_key"');
    expect(await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8')).toBe(before);
    expect(JSON.stringify(cost)).not.toMatch(/fixture (employer|occupation)/i);
  });

  it('with the key reserves on the pages line, settles from usage and keeps texts only in the private sample', async () => {
    const bucket = createMemoryBucket();
    const root = await tempRoot();
    const ai = new ScriptedAi();
    const { ctx, raw } = context(bucket, 'fixture-key');
    const code = await runCostPart(
      ctx,
      { cycle: 2026, handCheck: null },
      {
        ai,
        root,
        rules: await loadDraftRules(),
        population: population(texts(1_500, 800)),
        sleep: () => Promise.resolve(),
      },
    );
    expect(code).toBe(0);
    expect(ai.batches.size).toBe(2);
    const objects = await readLedgerObjects(bucket, '2026-12');
    expect(objects.map((object) => object.workflow)).toEqual(['spike-donors', 'spike-donors']);
    const entries = objects.flatMap((object) => object.entries);
    expect(entries.filter((entry) => entry.kind === 'reserve')).toHaveLength(30);
    expect(entries.filter((entry) => entry.kind === 'settle')).toHaveLength(30);
    expect(entries.every((entry) => entry.line === 'pages')).toBe(true);
    const reserved = entries
      .filter((entry) => entry.kind === 'reserve')
      .reduce((sum, entry) => sum + entry.micro_usd, 0);
    expect(reserved).toBeLessThanOrEqual(1_000_000);
    const cost = CostMeasurementSchema.parse(
      JSON.parse(await readFile(join(root, EVIDENCE_DIR, 'cost.json'), 'utf8')),
    );
    expect(cost.mode).toBe('measured');
    expect(cost.cache_decision).toBe(true);
    expect(cost.p95).toEqual({ input: 2_700, output: 900 });
    expect(cost.runs.uncached.requests[0]).toMatchObject({ outcome: 'end_turn', answered: 100 });
    const grounded = cost.runs.uncached.requests.reduce((sum, row) => sum + row.grounded, 0);
    const coded = cost.runs.uncached.requests.reduce((sum, row) => sum + row.coded, 0);
    expect(coded).toBeGreaterThan(0);
    expect(grounded).toBe(coded);
    expect(JSON.stringify(cost)).not.toMatch(/fixture (employer|occupation)/i);
    expect(raw()).not.toMatch(/fixture employer|fixture occupation/i);
    const stored = await bucket.getBytes(reviewSampleKey('zz-donor-cost'));
    const sample = gunzipSync(stored ?? new Uint8Array())
      .toString('utf8')
      .trim()
      .split('\n');
    expect(sample).toHaveLength(200);
    expect(sample.every((line) => /"text":"FIXTURE (EMPLOYER|OCCUPATION) /.test(line))).toBe(true);
    const pricing = await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8');
    expect(pricing).toContain('export const DONOR_CACHE: boolean | null = true;');
    expect(pricing).toContain(
      'export const EXPECTED_DONOR_INPUT_TOKENS_P95: number | null = 2700;',
    );
    expect(pricing).toContain('export const DONOR_AI_ON: boolean | null = null;');

    const verdict = await runCostPart(
      ctx,
      { cycle: 2026, handCheck: { errors: 4, checked: 200 } },
      { ai: null, root },
    );
    expect(verdict).toBe(0);
    const after = CostMeasurementSchema.parse(
      JSON.parse(await readFile(join(root, EVIDENCE_DIR, 'cost.json'), 'utf8')),
    );
    expect(after.hand_check).toEqual({ errors: 4, checked: 200 });
    expect(await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8')).toContain(
      `export const DONOR_AI_ON: boolean | null = ${String(after.verdict)};`,
    );
    expect(after.verdict).not.toBeNull();
  });

  it('refuses to run without the rules part of the same cycle', async () => {
    const bucket = createMemoryBucket();
    const root = await tempRoot();
    const { ctx } = context(bucket, null);
    const code = await runCostPart(
      ctx,
      { cycle: 2024, handCheck: null },
      {
        ai: null,
        root,
        population: population(texts(10, 10)),
      },
    );
    expect(code).toBe(1);
  });
});

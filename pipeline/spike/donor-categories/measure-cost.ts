// The donor category measurement, cost part (D-946; `spike-donors --part cost`). It streams the
// cycle's `indiv` file once more for the sample's eligible unclassified texts (texts are never
// stored between parts), draws 1,000 employer and 500 occupation texts, and builds requests of 100
// items with the spike prompt. With the key it submits one batch with the fixed block uncached and
// one with it cached, on the `pages` ledger line under the workflow `spike-donors`, reserved first
// and never more than $1 in all; without it every figure is an estimate from character counts and
// nothing is sent. `cost.json` holds tokens, costs and counts, never a text.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AI_MODEL,
  CACHE_WRITE_1H_DEN,
  CACHE_WRITE_1H_NUM,
  LedgerSession,
  PRICES,
  costMicroUsd,
  estimateTokens,
  monthState,
  shareMicroUsd,
} from '@citizenrun/ai';
import type { AiBatchResult, AiClient, AiUsage } from '@citizenrun/ai';
import { z } from 'zod';
import { requireAiBudget } from '../../extract/commands.ts';
import {
  labelsCapOf,
  ledgerMonth,
  readLedgerObjects,
  readStopped,
  writeLedgerObject,
  writeMonthTotal,
} from '../../extract/ledger.ts';
import { loadSources } from '../../lib/data-files.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { cycleSuffix, streamBulkZip } from '../../sources/fec/common.ts';
import { byKey, seededShuffle } from '../22/random.ts';
import {
  DRAFT_RULES_FILE,
  EVIDENCE_DIR,
  RulesMeasurementSchema,
  dropTexts,
  eligibleTexts,
  loadDraftRules,
  newMeasureState,
  streamDonorCycle,
  writeEvidence,
} from './measure.ts';
import type { DraftRules, EligibleText, RulesMeasurement } from './measure.ts';
import {
  SPIKE_MAX_TOKENS,
  SPIKE_PROMPT_VERSION,
  buildSpikeRequests,
  parseSpikeAnswer,
  quoteGrounds,
  schemeLines,
  spikeFixedBlock,
} from './prompt.ts';
import type { SpikeRequest, SpikeText } from './prompt.ts';
import {
  DEFAULT_DONORS_CAP_USD,
  donorVerdict,
  fittingCapUsd,
  writeDonorPricingConstants,
} from './pricing-writer.ts';

/** The draws' seed (as PIPE-spike-labels draws: populations sorted by key, then shuffled). */
export const DONOR_SPIKE_SEED = 20261215;
export const EMPLOYER_DRAW = 1_000;
export const OCCUPATION_DRAW = 500;
export const HAND_CHECK_DRAW = 200;
/** The probe never reserves more than $1 in all. */
export const SPIKE_MAX_MICRO_USD = 1_000_000;
export const POLL_MS = 60_000;
/** The Batch API ends every batch within 24 hours. */
export const MAX_WAIT_MS = 24 * 60 * 60 * 1000;
/** The private review sample of the hand check (PIPE-money-categories, `funding-private/categories/review/`). */
export function reviewSampleKey(runId: string): string {
  return `funding-private/categories/review/${runId}.ndjson.gz`;
}

/** 1,000 employer and 500 occupation texts by a seeded draw over the texts sorted by key. */
export function drawTexts(texts: readonly EligibleText[]): SpikeText[] {
  const of = (field: 'employer' | 'occupation'): string[] =>
    texts
      .filter((text) => text.field === field)
      .map((text) => text.text)
      .sort(byKey);
  const employer = seededShuffle(of('employer'), DONOR_SPIKE_SEED).slice(0, EMPLOYER_DRAW);
  const occupation = seededShuffle(of('occupation'), DONOR_SPIKE_SEED + 1).slice(
    0,
    OCCUPATION_DRAW,
  );
  return [
    ...employer.map((text): SpikeText => ({ field: 'employer', text })),
    ...occupation.map((text): SpikeText => ({ field: 'occupation', text })),
  ];
}

const RequestFiguresSchema = z.strictObject({
  field: z.enum(['employer', 'occupation', 'mixed']),
  items: z.int().min(0),
  input_tokens: z.int().min(0),
  output_tokens: z.int().min(0),
  cache_write_tokens: z.int().min(0),
  cache_read_tokens: z.int().min(0),
  micro_usd: z.int().min(0),
  outcome: z.enum(['estimated', 'end_turn', 'refusal', 'max_tokens', 'other', 'failed']),
  answered: z.int().min(0),
  coded: z.int().min(0),
  grounded: z.int().min(0),
});
export type RequestFigures = z.infer<typeof RequestFiguresSchema>;

const RunFiguresSchema = z.strictObject({
  cache: z.boolean(),
  requests: z.array(RequestFiguresSchema),
  total_micro_usd: z.int().min(0),
  per_1000_micro_usd: z.strictObject({
    employer: z.int().min(0).nullable(),
    occupation: z.int().min(0).nullable(),
  }),
});
export type RunFigures = z.infer<typeof RunFiguresSchema>;

const CommitteeCountsSchema = z.strictObject({
  total: z.int().min(0),
  by_filed_code: z.int().min(0),
  needing_a_name: z.int().min(0),
});
export type CommitteeCounts = z.infer<typeof CommitteeCountsSchema>;

const ProjectionSchema = z.strictObject({
  months: z.array(z.string()),
  steady_texts_per_month: z.strictObject({ employer: z.int(), occupation: z.int() }),
  backfill_texts: z.strictObject({ employer: z.int(), occupation: z.int(), committees: z.int() }),
  steady_month_micro_usd: z.int().min(0),
  backfill_micro_usd: z.int().min(0),
  backfill_months_at_cap: z.number().nullable(),
  cap_usd: z.number(),
  fitting_cap_usd: z.int().nullable(),
});
export type Projection = z.infer<typeof ProjectionSchema>;

export const CostMeasurementSchema = z.strictObject({
  version: z.literal(1),
  cycle: z.int(),
  measured_at: z.iso.datetime(),
  mode: z.enum(['estimated', 'measured']),
  model: z.string(),
  prompt_version: z.string(),
  population: z.strictObject({ employer: z.int().min(0), occupation: z.int().min(0) }),
  drawn: z.strictObject({ employer: z.int().min(0), occupation: z.int().min(0) }),
  fixed_block_chars: z.int().min(0),
  fixed_block_tokens_estimated: z.int().min(0),
  runs: z.strictObject({ uncached: RunFiguresSchema, cached: RunFiguresSchema }),
  cache_decision: z.boolean().nullable(),
  per_1000_micro_usd: z.strictObject({
    employer: z.int().min(0).nullable(),
    occupation: z.int().min(0).nullable(),
  }),
  p95: z.strictObject({ input: z.int().min(0), output: z.int().min(0) }).nullable(),
  committees: CommitteeCountsSchema,
  projection: ProjectionSchema,
  batch_ids: z.array(z.string()),
  hand_check: z.strictObject({ errors: z.int().min(0), checked: z.int().min(1) }).nullable(),
  verdict: z.boolean().nullable(),
});
export type CostMeasurement = z.infer<typeof CostMeasurementSchema>;

function fieldOf(request: SpikeRequest): RequestFigures['field'] {
  const fields = new Set(request.items.map((item) => item.field));
  if (fields.size !== 1) return 'mixed';
  return fields.has('employer') ? 'employer' : 'occupation';
}

/** An answer's likely length: `{"n":<n>,"code":"<code>","quote":"<text>"},` with the longest code. */
function estimatedOutputTokens(request: SpikeRequest, longestCode: number): number {
  const chars = request.items.reduce(
    (sum, item) =>
      sum + `{"n":${String(item.n)},"code":"","quote":""},`.length + longestCode + item.text.length,
    '{"items":[]}'.length,
  );
  return estimateTokens(chars);
}

function usageOf(
  figures: Pick<
    RequestFigures,
    'input_tokens' | 'output_tokens' | 'cache_write_tokens' | 'cache_read_tokens'
  >,
): AiUsage {
  return {
    inputTokens: figures.input_tokens,
    outputTokens: figures.output_tokens,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: figures.cache_write_tokens,
    cacheReadTokens: figures.cache_read_tokens,
  };
}

/**
 * A run's figures estimated from characters (D-282's CHARS_PER_TOKEN): with the cache on, the
 * first request writes the fixed block for an hour and the others read it (the best case).
 */
export function estimateRun(
  requests: readonly SpikeRequest[],
  cache: boolean,
  longestCode: number,
): RunFigures {
  const out: RequestFigures[] = requests.map((request, i) => {
    const fixed = estimateTokens(request.request.system.length);
    const variable = Math.max(0, request.request.estimatedPromptTokens - fixed);
    const tokens = {
      input_tokens: cache ? variable : fixed + variable,
      output_tokens: estimatedOutputTokens(request, longestCode),
      cache_write_tokens: cache && i === 0 ? fixed : 0,
      cache_read_tokens: cache && i > 0 ? fixed : 0,
    };
    return {
      field: fieldOf(request),
      items: request.items.length,
      ...tokens,
      micro_usd: costMicroUsd(AI_MODEL, 'batch', usageOf(tokens)),
      outcome: 'estimated',
      answered: 0,
      coded: 0,
      grounded: 0,
    };
  });
  return summarise(out, cache);
}

function summarise(requests: RequestFigures[], cache: boolean): RunFigures {
  const per = (field: 'employer' | 'occupation'): number | null => {
    const rows = requests.filter((row) => row.field === field);
    const items = rows.reduce((sum, row) => sum + row.items, 0);
    if (items === 0) return null;
    return Math.ceil((rows.reduce((sum, row) => sum + row.micro_usd, 0) * 1_000) / items);
  };
  return {
    cache,
    requests,
    total_micro_usd: requests.reduce((sum, row) => sum + row.micro_usd, 0),
    per_1000_micro_usd: { employer: per('employer'), occupation: per('occupation') },
  };
}

/** The 95th percentile by nearest rank, `sorted[ceil(0.95 n) - 1]`. */
export function p95(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(0.95 * sorted.length) - 1)] ?? 0;
}

/** The worst case of one request at batch prices: input (fixed block at the 1-hour write price when cached) plus max_tokens. */
export function reservationOf(request: SpikeRequest): number {
  const card = PRICES[AI_MODEL].batch.upTo100k;
  const fixed = estimateTokens(request.request.system.length);
  const extra =
    request.request.cacheSystem === true
      ? (fixed * card.input * (CACHE_WRITE_1H_NUM - CACHE_WRITE_1H_DEN)) / CACHE_WRITE_1H_DEN
      : 0;
  const total =
    request.request.estimatedPromptTokens * card.input + extra + SPIKE_MAX_TOKENS * card.output;
  return Math.ceil(total / 1_000_000);
}

/** The months of the steady state: the three complete months before `now`, oldest first. */
export function lastCompleteMonths(now: Date, count = 3): string[] {
  const months: string[] = [];
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth() + 1;
  for (let i = 0; i < count; i += 1) {
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
    months.unshift(`${String(year)}-${String(month).padStart(2, '0')}`);
  }
  return months;
}

/**
 * Steady state: the eligible texts first used in each of the last three complete months, averaged
 * and scaled from the 5% sample, times the cost per text; backfill: the eligible unclassified
 * texts of the streamed cycle, scaled, plus the committee names, times the cost per text.
 */
export function projection(
  rules: RulesMeasurement,
  perThousand: { readonly employer: number | null; readonly occupation: number | null },
  committees: CommitteeCounts,
  now: Date,
  capUsd: number = DEFAULT_DONORS_CAP_USD,
): Projection {
  const months = lastCompleteMonths(now);
  const sums = { employer: 0, occupation: 0 };
  for (const row of rules.sample.eligible_unclassified_first_month) {
    if (months.includes(row.month)) {
      sums.employer += row.employer;
      sums.occupation += row.occupation;
    }
  }
  const scale = rules.sample.scale;
  const steady = {
    employer: Math.round((sums.employer * scale) / months.length),
    occupation: Math.round((sums.occupation * scale) / months.length),
  };
  const backfill = {
    employer: rules.sample.employer.eligible_unclassified * scale,
    occupation: rules.sample.occupation.eligible_unclassified * scale,
    committees: committees.needing_a_name,
  };
  const employerPer = perThousand.employer ?? 0;
  const occupationPer = perThousand.occupation ?? 0;
  const steadyMicro = Math.ceil(
    (steady.employer * employerPer + steady.occupation * occupationPer) / 1_000,
  );
  // A committee's filed name is priced as an employer text, the closest measured kind.
  const backfillMicro = Math.ceil(
    ((backfill.employer + backfill.committees) * employerPer +
      backfill.occupation * occupationPer) /
      1_000,
  );
  const cap = capUsd * 1_000_000;
  return ProjectionSchema.parse({
    months,
    steady_texts_per_month: steady,
    backfill_texts: backfill,
    steady_month_micro_usd: steadyMicro,
    backfill_micro_usd: backfillMicro,
    backfill_months_at_cap:
      steadyMicro < cap ? Math.round((backfillMicro / (cap - steadyMicro)) * 100) / 100 : null,
    cap_usd: capUsd,
    fitting_cap_usd: fittingCapUsd(steadyMicro, backfillMicro),
  });
}

/** A committee whose category a filed FEC code decides (D-946); every other one needs its name read. */
export function decidedByFiledCode(row: {
  readonly type: string;
  readonly designation: string;
  readonly orgType: string;
  readonly connected: string;
}): boolean {
  if ('XYZ'.includes(row.type) && row.type !== '') return true;
  if (['H', 'S', 'P'].includes(row.type) || ['P', 'A', 'D'].includes(row.designation)) return true;
  if (row.orgType === 'L' || row.orgType === 'T') return true;
  return ['N', 'Q', 'O', 'U', 'V', 'W'].includes(row.type) && row.connected === '';
}

/** The cycle's committee master file through the dataset path, counted by the filed codes of D-946. */
export async function committeeCounts(ctx: RunContext, cycle: number): Promise<CommitteeCounts> {
  const entry = (await loadSources()).find((candidate) => candidate.id === 'fec-cm');
  const fields = entry?.fields ?? [];
  const at = (name: string): number => fields.indexOf(name);
  const columns = {
    type: at('CMTE_TP'),
    designation: at('CMTE_DSGN'),
    orgType: at('ORG_TP'),
    connected: at('CONNECTED_ORG_NM'),
  };
  if (Object.values(columns).some((index) => index < 0)) {
    throw new Error('data/sources.yaml has no verified field list for fec-cm');
  }
  const counts = { total: 0, by_filed_code: 0, needing_a_name: 0 };
  await streamBulkZip(ctx, {
    dataset: 'fec-cm',
    cycle,
    file: `cm${cycleSuffix(cycle)}.zip`,
    maxBytes: 50_000_000,
    expected: fields.length,
    toRow: (values) => ({
      type: (values[columns.type] ?? '').trim(),
      designation: (values[columns.designation] ?? '').trim(),
      orgType: (values[columns.orgType] ?? '').trim(),
      connected: (values[columns.connected] ?? '').trim(),
    }),
    onRow: (row) => {
      counts.total += 1;
      if (decidedByFiledCode(row)) counts.by_filed_code += 1;
      else counts.needing_a_name += 1;
    },
  });
  return counts;
}

export type Population = { readonly texts: EligibleText[]; readonly committees: CommitteeCounts };

export type CostDeps = {
  readonly ai: AiClient | null;
  readonly root?: string;
  readonly rules?: DraftRules;
  readonly sleep?: (ms: number) => Promise<void>;
  /** The sample's eligible texts and the committee counts; by default a stream and the cm file. */
  readonly population?: (ctx: RunContext, cycle: number, rules: DraftRules) => Promise<Population>;
};

async function streamedPopulation(
  ctx: RunContext,
  cycle: number,
  rules: DraftRules,
): Promise<Population> {
  const state = newMeasureState(rules);
  try {
    await streamDonorCycle(ctx, cycle, state);
    const texts = eligibleTexts(state);
    return { texts, committees: await committeeCounts(ctx, cycle) };
  } finally {
    dropTexts(state);
  }
}

const sleepFor = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

type Measured = {
  readonly runs: { readonly uncached: RunFigures; readonly cached: RunFigures };
  readonly batchIds: string[];
  readonly p95: { input: number; output: number };
  readonly sample: {
    field: string;
    text: string;
    code: string;
    quote: string;
    grounded: boolean;
  }[];
};

/** Submits the two runs, waits for them, settles every reservation and reads the answers. */
async function measureWithKey(
  ctx: RunContext,
  ai: AiClient,
  runs: { readonly uncached: SpikeRequest[]; readonly cached: SpikeRequest[] },
  rules: DraftRules,
  sleep: (ms: number) => Promise<void>,
): Promise<Measured | 'stopped' | 'refused'> {
  const month = ledgerMonth(ctx.now);
  if ((await readStopped(ctx.bucket, month)) !== null) return 'stopped';
  const objects = await readLedgerObjects(ctx.bucket, month);
  const session = new LedgerSession({
    runId: ctx.runId,
    workflow: 'spike-donors',
    now: ctx.now,
    capMicroUsd: shareMicroUsd(requireAiBudget(ctx.env)),
    state: monthState(objects),
    labelsCapMicroUsd: labelsCapOf(ctx.env),
    labelsState: monthState(objects, 'labels'),
    newId: randomUUID,
  });
  const all = [...runs.uncached, ...runs.cached];
  const total = all.reduce((sum, request) => sum + reservationOf(request), 0);
  if (total > SPIKE_MAX_MICRO_USD) return 'refused';
  const reservations = new Map<string, string>();
  for (const request of all) {
    const reserved = session.reserve(request.customId, reservationOf(request), 'pages');
    if (!reserved.ok) {
      session.drop([...reservations.values()]);
      return 'refused';
    }
    reservations.set(request.customId, reserved.reservationId);
  }
  const batchIds: string[] = [];
  const sent = new Set<string>();
  try {
    for (const batch of [runs.uncached, runs.cached]) {
      const { batchId } = await ai.createBatch(
        batch.map((request) => ({ customId: request.customId, request: request.request })),
      );
      session.assignBatch(
        batch.map((request) => reservations.get(request.customId) ?? ''),
        batchId,
      );
      batchIds.push(batchId);
      for (const request of batch) sent.add(request.customId);
    }
  } finally {
    // A batch that was never created spends nothing: its reservations are not written.
    const unsent = all
      .filter((request) => !sent.has(request.customId))
      .map((request) => reservations.get(request.customId) ?? '');
    if (unsent.length > 0) session.drop(unsent);
    const object = session.toObject();
    if (object !== null) {
      await writeLedgerObject(ctx.bucket, month, object);
      await writeMonthTotal(ctx.bucket, month, ctx.now, labelsCapOf(ctx.env), ctx.log);
    }
  }
  ctx.log.info('spike_donors.submitted', { batches: batchIds.length, requests: all.length });

  const started = Date.now();
  for (const batchId of batchIds) {
    for (;;) {
      const info = await ai.retrieveBatch(batchId);
      if (info.status === 'ended') break;
      if (Date.now() - started > MAX_WAIT_MS)
        throw new Error('the spike batches did not end in 24 hours');
      await sleep(POLL_MS);
    }
  }

  const settled = await readLedgerObjects(ctx.bucket, month);
  const settle = new LedgerSession({
    runId: `${ctx.runId}-s`,
    workflow: 'spike-donors',
    now: ctx.now,
    capMicroUsd: shareMicroUsd(requireAiBudget(ctx.env)),
    state: monthState(settled),
    labelsCapMicroUsd: labelsCapOf(ctx.env),
    labelsState: monthState(settled, 'labels'),
    newId: randomUUID,
  });
  const codes = new Set(schemeLines(rules).map((line) => line.code));
  const stopWords = new Set(rules.stop_words);
  const sample: Measured['sample'] = [];
  const figures = new Map<string, RequestFigures>();
  const byId = new Map(all.map((request) => [request.customId, request]));
  for (const batchId of batchIds) {
    for await (const result of ai.batchResults(batchId)) {
      const request = byId.get(result.customId);
      const reservationId = reservations.get(result.customId);
      if (request === undefined || reservationId === undefined) continue;
      const row = readResult(result, request, codes, stopWords, sample);
      settle.settle(reservationId, { microUsd: row.micro_usd, usage: usageOf(row) }, 'pages');
      figures.set(result.customId, row);
    }
  }
  const object = settle.toObject();
  if (object !== null) {
    await writeLedgerObject(ctx.bucket, month, object);
    await writeMonthTotal(ctx.bucket, month, ctx.now, labelsCapOf(ctx.env), ctx.log);
  }
  const runOf = (requests: readonly SpikeRequest[], cache: boolean): RunFigures =>
    summarise(
      requests.map((request) => figures.get(request.customId) ?? failedFigures(request)),
      cache,
    );
  const uncached = runOf(runs.uncached, false);
  const cached = runOf(runs.cached, true);
  const ok = [...uncached.requests, ...cached.requests].filter((row) => row.outcome !== 'failed');
  return {
    runs: { uncached, cached },
    batchIds,
    p95: {
      input: p95(
        ok.map((row) => row.input_tokens + row.cache_write_tokens + row.cache_read_tokens),
      ),
      output: p95(ok.map((row) => row.output_tokens)),
    },
    sample,
  };
}

function failedFigures(request: SpikeRequest): RequestFigures {
  return {
    field: fieldOf(request),
    items: request.items.length,
    input_tokens: 0,
    output_tokens: 0,
    cache_write_tokens: 0,
    cache_read_tokens: 0,
    micro_usd: 0,
    outcome: 'failed',
    answered: 0,
    coded: 0,
    grounded: 0,
  };
}

function readResult(
  result: AiBatchResult,
  request: SpikeRequest,
  codes: ReadonlySet<string>,
  stopWords: ReadonlySet<string>,
  sample: Measured['sample'],
): RequestFigures {
  if (result.type !== 'succeeded') return failedFigures(request);
  const outcome = result.outcome;
  const usage = outcome.usage;
  const base: RequestFigures = {
    field: fieldOf(request),
    items: request.items.length,
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    cache_write_tokens: usage.cacheWrite5mTokens + usage.cacheWrite1hTokens,
    cache_read_tokens: usage.cacheReadTokens,
    micro_usd: costMicroUsd(AI_MODEL, 'batch', usage),
    outcome: outcome.kind === 'other_stop' ? 'other' : outcome.kind,
    answered: 0,
    coded: 0,
    grounded: 0,
  };
  if (outcome.kind !== 'end_turn') return base;
  const answers = parseSpikeAnswer(
    outcome.blocks.map((block) => block.text).join(''),
    request.items,
    codes,
  );
  if (answers === null) return base;
  let coded = 0;
  let grounded = 0;
  const items = new Map(request.items.map((item) => [item.n, item]));
  for (const answer of answers) {
    const item = items.get(answer.n);
    if (item === undefined) continue;
    const grounds = answer.code !== 'none' && quoteGrounds(answer.quote, item.text, stopWords);
    if (answer.code !== 'none') coded += 1;
    if (grounds) grounded += 1;
    if (request.request.cacheSystem !== true) {
      sample.push({
        field: item.field,
        text: item.text,
        code: answer.code,
        quote: answer.quote,
        grounded: grounds,
      });
    }
  }
  return { ...base, answered: answers.length, coded, grounded };
}

async function readEvidence<T>(
  root: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  try {
    return schema.parse(JSON.parse(await readFile(join(root, EVIDENCE_DIR, name), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** `spike-donors --part cost --hand-check <errors>/<checked>`: the verdict from the saved figures. */
async function runVerdict(
  ctx: RunContext,
  root: string,
  handCheck: { readonly errors: number; readonly checked: number },
): Promise<number> {
  const cost = await readEvidence(root, 'cost.json', CostMeasurementSchema);
  if (cost === null) {
    ctx.log.error('spike_donors.no_cost', { file: 'cost.json' });
    return 1;
  }
  const verdict = donorVerdict({
    measured: cost.mode === 'measured',
    handCheck,
    steadyMonthMicroUsd: cost.projection.steady_month_micro_usd,
    backfillMicroUsd: cost.projection.backfill_micro_usd,
  });
  await writeEvidence(
    root,
    'cost.json',
    CostMeasurementSchema.parse({ ...cost, hand_check: handCheck, verdict }),
  );
  await writeDonorPricingConstants(root, {
    cache: cost.cache_decision,
    inputP95: cost.p95?.input ?? null,
    outputP95: cost.p95?.output ?? null,
    aiOn: verdict,
  });
  ctx.log.info('spike_donors.verdict', { verdict: verdict === null ? 'null' : String(verdict) });
  return 0;
}

/** `spike-donors --part cost --cycle <yyyy>`. */
export async function runCostPart(
  ctx: RunContext,
  opts: {
    readonly cycle: number;
    readonly handCheck: { readonly errors: number; readonly checked: number } | null;
  },
  deps: CostDeps,
): Promise<number> {
  const root = deps.root ?? repoRoot();
  if (opts.handCheck !== null) return runVerdict(ctx, root, opts.handCheck);
  const rulesFigures = await readEvidence(root, 'rules.json', RulesMeasurementSchema);
  if (rulesFigures === null || rulesFigures.cycle !== opts.cycle) {
    ctx.log.error('spike_donors.no_rules', { cycle: opts.cycle });
    return 1;
  }
  const rules = deps.rules ?? (await loadDraftRules(join(root, DRAFT_RULES_FILE)));
  const population = await (deps.population ?? streamedPopulation)(ctx, opts.cycle, rules);
  const drawn = drawTexts(population.texts);
  const lines = schemeLines(rules);
  const longestCode = Math.max(...lines.map((line) => line.code.length), 4);
  const runs = {
    uncached: buildSpikeRequests(drawn, lines, { cache: false }),
    cached: buildSpikeRequests(drawn, lines, { cache: true }),
  };
  const fixed = spikeFixedBlock(lines);
  let mode: CostMeasurement['mode'] = 'estimated';
  let figures = {
    uncached: estimateRun(runs.uncached, false, longestCode),
    cached: estimateRun(runs.cached, true, longestCode),
  };
  let batchIds: string[] = [];
  let measuredP95: CostMeasurement['p95'] = null;
  let cacheDecision: boolean | null = null;
  if (deps.ai === null) {
    ctx.log.warn('ai.skipped', { command: 'spike-donors', reason: 'no_key' });
  } else {
    const measured = await measureWithKey(ctx, deps.ai, runs, rules, deps.sleep ?? sleepFor);
    if (measured === 'stopped' || measured === 'refused') {
      ctx.log.warn('ai.skipped', { command: 'spike-donors', reason: measured });
      return 0;
    }
    mode = 'measured';
    figures = measured.runs;
    batchIds = measured.batchIds;
    measuredP95 = measured.p95;
    cacheDecision = measured.runs.cached.total_micro_usd < measured.runs.uncached.total_micro_usd;
    const draw = seededShuffle(
      [...measured.sample].sort((a, b) => byKey(`${a.field}|${a.text}`, `${b.field}|${b.text}`)),
      DONOR_SPIKE_SEED + 2,
    ).slice(0, HAND_CHECK_DRAW);
    await ctx.bucket.putBytes(reviewSampleKey(ctx.runId), encodeNdjsonGz(draw), 'application/gzip');
  }
  const chosen = cacheDecision === true ? figures.cached : figures.uncached;
  const count = (field: 'employer' | 'occupation'): number =>
    population.texts.filter((text) => text.field === field).length;
  const measurement = CostMeasurementSchema.parse({
    version: 1,
    cycle: opts.cycle,
    measured_at: ctx.now.toISOString(),
    mode,
    model: AI_MODEL,
    prompt_version: SPIKE_PROMPT_VERSION,
    population: { employer: count('employer'), occupation: count('occupation') },
    drawn: {
      employer: drawn.filter((text) => text.field === 'employer').length,
      occupation: drawn.filter((text) => text.field === 'occupation').length,
    },
    fixed_block_chars: fixed.length,
    fixed_block_tokens_estimated: estimateTokens(fixed.length),
    runs: figures,
    cache_decision: cacheDecision,
    per_1000_micro_usd: chosen.per_1000_micro_usd,
    p95: measuredP95,
    committees: population.committees,
    projection: projection(rulesFigures, chosen.per_1000_micro_usd, population.committees, ctx.now),
    batch_ids: batchIds,
    hand_check: null,
    verdict: null,
  });
  await writeEvidence(root, 'cost.json', measurement);
  await writeDonorPricingConstants(root, {
    cache: cacheDecision,
    inputP95: measuredP95?.input ?? null,
    outputP95: measuredP95?.output ?? null,
    aiOn: null,
  });
  ctx.log.info('spike_donors.cost_done', {
    mode,
    requests: runs.uncached.length,
    employerPer1000MicroUsd: chosen.per_1000_micro_usd.employer,
    occupationPer1000MicroUsd: chosen.per_1000_micro_usd.occupation,
  });
  return 0;
}

// The collect half of the position summaries (PIPE-ai-summary steps 6 and 7): `ai-collect` routes a
// batch whose manifest's items are of the kind `position_summary` here. Each answer is parsed and
// checked sentence by sentence against the items the request sent (verifySummary); the findings file
// `summaries/findings/<input_hash>.json` keeps the sentences that passed, their cites turned into
// record keys, and the count of each drop reason. A refusal, a max_tokens stop or an invalid answer
// writes a findings file with no sentence, so the pair is not asked again until its inputs change;
// a failed request writes nothing and its pair is queued again by the next due check. Nothing is
// ever repaired. Logs carry counts only.
import { AI_MODEL, costMicroUsd, parseSummaryOutcome } from '@citizenrun/ai';
import type { AiBatchResult, AiClient, AiOutcome, AiUsage } from '@citizenrun/ai';
import { IsoInstantSchema } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { UsageSchema } from '../extract/batch-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import type { SummaryManifest, SummaryManifestItem } from './summary-queue.ts';
import { DROP_REASONS, verifySummary } from './summary-verify.ts';

/** `summaries/findings/` (PIPE-bucket-layout; kept 24 months). */
export const SUMMARY_FINDINGS_PREFIX = 'summaries/findings/';

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);

/** `summaries/findings/<input_hash>.json`. */
export function summaryFindingsKey(inputHash: string): string {
  return `${SUMMARY_FINDINGS_PREFIX}${Hex64.parse(inputHash)}.json`;
}

/** The input hash a findings key names; null for any other key. */
export function summaryFindingsHashOf(key: string): string | null {
  if (!key.startsWith(SUMMARY_FINDINGS_PREFIX) || !key.endsWith('.json')) return null;
  const hash = key.slice(SUMMARY_FINDINGS_PREFIX.length, -'.json'.length);
  return Hex64.safeParse(hash).success ? hash : null;
}

/** Why an answer kept no sentence, beside the drop reasons of verifySummary. */
export const SUMMARY_OUTCOME_REASONS = ['all_dropped', 'refused', 'truncated', 'invalid'] as const;
const REASONS: readonly string[] = [...DROP_REASONS, ...SUMMARY_OUTCOME_REASONS];

/** The findings file of one pair and input hash (PIPE-ai-summary step 7). */
export const SummaryFindingsSchema = z.strictObject({
  input_hash: Hex64,
  person_key: z.string().min(1).max(200),
  issue_id: z.string().min(1).max(60),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  model: z.string().min(1).max(100),
  prompt_version: z.string().min(1).max(40),
  generated_at: IsoInstantSchema,
  sentences: z
    .array(
      z.strictObject({
        text: z.string().min(1).max(2000),
        cites: z.array(z.string().min(1)).min(1),
      }),
    )
    .max(4),
  dropped: z.record(
    z.string().refine((reason) => REASONS.includes(reason), 'a known drop reason'),
    z.int().min(1),
  ),
  cost_micro_usd: z.int().min(0),
});
export type SummaryFindings = z.infer<typeof SummaryFindingsSchema>;

export async function readSummaryFindings(
  bucket: DataBucket,
  inputHash: string,
): Promise<SummaryFindings | null> {
  return bucket.getJson(summaryFindingsKey(inputHash), SummaryFindingsSchema);
}

// --- the results as received ---

const OutcomeLineSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('end_turn'),
    blocks: z.array(
      z.strictObject({
        text: z.string().max(50_000),
        citedTexts: z.array(z.string().max(50_000)),
      }),
    ),
    usage: UsageSchema,
  }),
  z.strictObject({ kind: z.literal('refusal'), usage: UsageSchema }),
  z.strictObject({ kind: z.literal('max_tokens'), usage: UsageSchema }),
  z.strictObject({
    kind: z.literal('other_stop'),
    stopReason: z.string().max(100),
    usage: UsageSchema,
  }),
]);

const SummaryCustomId = z.string().regex(/^P[0-9a-f]{40}$/);

/** One line of a summary batch's `results.jsonl.gz`: the answer, as received. */
export const SummaryResultLineSchema = z.discriminatedUnion('type', [
  z.strictObject({
    customId: SummaryCustomId,
    type: z.literal('succeeded'),
    outcome: OutcomeLineSchema,
  }),
  z.strictObject({
    customId: SummaryCustomId,
    type: z.literal('errored'),
    errorType: z.string().max(100),
  }),
  z.strictObject({ customId: SummaryCustomId, type: z.literal('canceled') }),
  z.strictObject({ customId: SummaryCustomId, type: z.literal('expired') }),
]);
export type SummaryResultLine = z.infer<typeof SummaryResultLineSchema>;

/** The stop reason a succeeded result past the stored line's bounds is recorded with. */
const RESULT_INVALID = 'result_invalid';

function copyOutcome(outcome: AiOutcome): AiOutcome {
  const usage = { ...outcome.usage };
  switch (outcome.kind) {
    case 'end_turn':
      return {
        kind: 'end_turn',
        blocks: outcome.blocks.map((b) => ({ text: b.text, citedTexts: [...b.citedTexts] })),
        usage,
      };
    case 'other_stop':
      return { kind: 'other_stop', stopReason: outcome.stopReason, usage };
    case 'refusal':
    case 'max_tokens':
      return { kind: outcome.kind, usage };
  }
}

/**
 * The stored line of one result of a summary batch. A succeeded result past the line's bounds keeps
 * its usage and is recorded as another stop, so it settles at its cost; any other invalid one
 * becomes `errored`. A result whose custom id is not a summary's is left out.
 */
export function summaryResultLine(log: Logger, result: AiBatchResult): SummaryResultLine | null {
  if (!SummaryCustomId.safeParse(result.customId).success) return null;
  const line =
    result.type === 'succeeded'
      ? { customId: result.customId, type: result.type, outcome: copyOutcome(result.outcome) }
      : result.type === 'errored'
        ? { customId: result.customId, type: result.type, errorType: result.errorType }
        : { customId: result.customId, type: result.type };
  const parsed = SummaryResultLineSchema.safeParse(line);
  if (parsed.success) return parsed.data;
  const usage = result.type === 'succeeded' ? UsageSchema.safeParse(result.outcome.usage) : null;
  log.warn('ai_collect.result_invalid', { type: result.type, kind: 'position_summary' });
  return usage?.success === true
    ? {
        customId: result.customId,
        type: 'succeeded',
        outcome: { kind: 'other_stop', stopReason: RESULT_INVALID, usage: usage.data },
      }
    : { customId: result.customId, type: 'errored', errorType: RESULT_INVALID };
}

/** Every result of a summary batch as a stored line, in the order received. */
export function summaryResultLines(
  log: Logger,
  results: readonly AiBatchResult[],
): SummaryResultLine[] {
  return results.flatMap((result) => {
    const line = summaryResultLine(log, result);
    return line === null ? [] : [line];
  });
}

/** `ai-batches/<batch id>/results.jsonl.gz` of a summary batch, each line validated first. */
export async function writeSummaryResults(
  bucket: DataBucket,
  batchId: string,
  lines: readonly SummaryResultLine[],
): Promise<void> {
  const rows = lines.map((line) => SummaryResultLineSchema.parse(line));
  await bucket.putBytes(
    bucketKeys.aiBatchResults(batchId),
    encodeNdjsonGz(rows),
    'application/gzip',
  );
}

/** Every result of a batch, as received. */
export async function rawBatchResults(ai: AiClient, batchId: string): Promise<AiBatchResult[]> {
  const results: AiBatchResult[] = [];
  for await (const result of ai.batchResults(batchId)) results.push(result);
  return results;
}

// --- one item ---

const ZERO_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

export type SummaryCollected = {
  readonly settle: { readonly usage: AiUsage; readonly microUsd: number };
  /** The findings file written; null when the request failed or a file for the hash exists. */
  readonly findings: SummaryFindings | null;
};

/**
 * One summary item: a failed request (errored, canceled, expired, or no result) settles at zero and
 * writes nothing; a succeeded one settles at its cost and writes the findings file of its hash,
 * unless one exists (a repeated collect keeps the first). `bannedTerms` is SUMMARY_BANNED_TERMS.
 */
export async function collectSummaryItem(
  ctx: RunContext,
  manifest: Pick<SummaryManifest, 'model' | 'prompt_version'>,
  item: SummaryManifestItem,
  result: SummaryResultLine | undefined,
  bannedTerms: readonly string[],
): Promise<SummaryCollected> {
  if (result === undefined || result.type !== 'succeeded') {
    return { settle: { usage: ZERO_USAGE, microUsd: 0 }, findings: null };
  }
  const outcome = result.outcome;
  const microUsd = costMicroUsd(AI_MODEL, 'batch', outcome.usage);
  const settle = { usage: outcome.usage, microUsd };
  const key = summaryFindingsKey(item.input_hash);
  if ((await ctx.bucket.head(key)) !== null) {
    return { settle, findings: null };
  }
  const parsed = parseSummaryOutcome(outcome);
  let sentences: SummaryFindings['sentences'] = [];
  const dropped: Record<string, number> = {};
  if (parsed.kind !== 'ok') {
    dropped[parsed.kind] = 1;
  } else {
    const verified = verifySummary(
      item.items,
      parsed.sentences,
      { max_sentences: item.max_sentences },
      bannedTerms,
    );
    for (const [reason, count] of Object.entries(verified.dropped)) {
      if (count > 0) dropped[reason] = count;
    }
    // The cites become the items' record keys (L-record-keys); verifySummary kept only known ids.
    sentences = verified.kept.map((sentence) => ({
      text: sentence.text,
      cites: sentence.cites.map((id) => {
        const recordKey = item.record_keys[id];
        if (recordKey === undefined) throw new Error('a kept cite has no record key');
        return recordKey;
      }),
    }));
    if (sentences.length === 0) dropped.all_dropped = 1;
  }
  const findings: SummaryFindings = {
    input_hash: item.input_hash,
    person_key: item.person_key,
    issue_id: item.issue_id,
    tier: item.tier,
    model: manifest.model,
    prompt_version: manifest.prompt_version,
    generated_at: ctx.now.toISOString(),
    sentences,
    dropped,
    cost_micro_usd: microUsd,
  };
  await ctx.bucket.putJson(key, findings, SummaryFindingsSchema);
  return { settle, findings };
}

// --- the findings index the due check and the bundle read ---

export type SummaryFindingsIndex = {
  /** Every input hash with a findings file. */
  readonly hashes: ReadonlySet<string>;
  /** `<person_key>|<issue_id>` to the newest `generated_at` among the findings read. */
  readonly lastGenerated: ReadonlyMap<string, string>;
};

/**
 * Lists `summaries/findings/` once: every hash with a file, and, when `since` is given, each pair's
 * newest generation among the files written at or after it (a file's generation is never after its
 * write, so an older file cannot hold a generation inside the window).
 */
export async function summaryFindingsIndex(
  bucket: DataBucket,
  since: Date | null,
): Promise<SummaryFindingsIndex> {
  const hashes = new Set<string>();
  const recent: string[] = [];
  for await (const info of bucket.list(SUMMARY_FINDINGS_PREFIX)) {
    const hash = summaryFindingsHashOf(info.key);
    if (hash === null) continue;
    hashes.add(hash);
    if (since !== null && info.lastModified.getTime() >= since.getTime()) recent.push(hash);
  }
  const lastGenerated = new Map<string, string>();
  for (const hash of recent.sort()) {
    const findings = await readSummaryFindings(bucket, hash);
    if (findings === null) continue;
    const pair = `${findings.person_key}|${findings.issue_id}`;
    const known = lastGenerated.get(pair);
    if (known === undefined || findings.generated_at > known) {
      lastGenerated.set(pair, findings.generated_at);
    }
  }
  return { hashes, lastGenerated };
}

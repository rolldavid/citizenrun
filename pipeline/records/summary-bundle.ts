// The records bundle's `position_summaries` file (PIPE-ai-summary step 8, D-943): a row only for a
// pair whose current input hash has a findings file with at least one sentence. A pair whose hash
// changed since its findings ships no row, so the page shows the templates until the next run
// (D-945 item 1). A row also ships only when every cite still resolves, in the rows this bundle
// carries, to a record row of the summary's own person and issue (the rule records_gate_15 holds
// the load to), so a correction or a removed row between the build and the bundle drops the
// summary instead of the load. Logs carry counts only.
import { createHash } from 'node:crypto';
import type { BExecutiveAction, BExecutiveActionLabel } from '@citizenrun/shared';
import { RECORDS_ROW_SCHEMAS } from '@citizenrun/shared/kinds';
import type {
  BMeasureLabel,
  BMeasureSponsor,
  BMemberVote,
  BPersonQuote,
  BPositionSummary,
  BRollCall,
} from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { encodeFile } from '../bundle/files.ts';
import type { RunContext } from '../lib/runner.ts';
import { readSummaryFindings, summaryFindingsIndex } from './summary-collect.ts';
import type { MeasureSource } from './summary-measure.ts';
import { currentPairs } from './summary-queue.ts';

/** The bundle file of the position summaries; one unparted file, empty when no pair has one. */
export const POSITION_SUMMARIES_FILE = 'position_summaries';

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * The summary rows of the current pairs: each pair whose current hash has a findings file of the
 * same person and issue with at least one sentence, sorted by source key. With no findings file in
 * the bucket the source is never read.
 */
export async function positionSummaryCandidates(
  ctx: RunContext,
  loadSource: (ctx: RunContext) => Promise<MeasureSource>,
): Promise<{ readonly rows: BPositionSummary[]; readonly stale: number }> {
  const index = await summaryFindingsIndex(ctx.bucket, null);
  if (index.hashes.size === 0) return { rows: [], stale: 0 };
  const source = await loadSource(ctx);
  const rows: BPositionSummary[] = [];
  const current = new Set<string>();
  for (const pair of currentPairs(source)) {
    current.add(pair.hash);
    if (!index.hashes.has(pair.hash)) continue;
    const findings = await readSummaryFindings(ctx.bucket, pair.hash);
    if (
      findings === null ||
      findings.sentences.length === 0 ||
      findings.person_key !== pair.pair.personKey ||
      findings.issue_id !== pair.pair.issueId ||
      findings.tier !== pair.pair.tier
    ) {
      continue;
    }
    rows.push({
      source_key: `${findings.person_key}|${findings.issue_id}`,
      person_key: findings.person_key,
      issue_id: findings.issue_id,
      input_hash: findings.input_hash,
      tier: findings.tier,
      model: findings.model,
      prompt_version: findings.prompt_version,
      generated_at: findings.generated_at,
      sentences: findings.sentences.map((s) => ({ text: s.text, cites: [...s.cites] })),
    });
  }
  const stale = [...index.hashes].filter((hash) => !current.has(hash)).length;
  rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return { rows, stale };
}

/** The SHA-256 of the rows, for the bundle's nothing-new rule. */
export function positionSummariesFingerprint(rows: readonly BPositionSummary[]): string {
  return createHash('sha256').update(JSON.stringify(rows), 'utf8').digest('hex');
}

/** The rows of the bundle a summary's cites must resolve to. */
export type SummaryCiteRows = {
  readonly member_votes: readonly BMemberVote[];
  readonly roll_calls: readonly BRollCall[];
  readonly measure_labels: readonly BMeasureLabel[];
  readonly measure_sponsors: readonly BMeasureSponsor[];
  readonly person_quotes: readonly BPersonQuote[];
  readonly executive_actions: readonly BExecutiveAction[];
  readonly executive_action_labels: readonly BExecutiveActionLabel[];
};

/**
 * The rows whose every cite resolves to a row of the bundle of the summary's own person and issue:
 * a member vote on a roll call whose measure has a label of the issue that is not withdrawn; a
 * sponsorship of such a measure; the person's quote on the issue; an executive action of the
 * person tied to the issue by its own label or its measure's. Any other row is dropped and counted.
 */
export function resolvableSummaries(
  candidates: readonly BPositionSummary[],
  rows: SummaryCiteRows,
): { readonly rows: BPositionSummary[]; readonly unresolved: number } {
  const labelled = new Set<string>();
  for (const label of rows.measure_labels) {
    if (label.status !== 'withdrawn') labelled.add(`${label.measure_key}|${label.issue_id}`);
  }
  const rollMeasure = new Map(rows.roll_calls.map((r) => [r.source_key, r.measure_key]));
  const votes = new Map(rows.member_votes.map((v) => [v.source_key, v]));
  const sponsors = new Map(rows.measure_sponsors.map((s) => [s.source_key, s]));
  const quotes = new Map(rows.person_quotes.map((q) => [q.source_key, q]));
  const actions = new Map(rows.executive_actions.map((a) => [a.key, a]));
  const actionIssues = new Set(
    rows.executive_action_labels.map((l) => `${l.action_key}|${l.issue_id}`),
  );
  const resolves = (cite: string, person: string, issue: string): boolean => {
    const vote = votes.get(cite);
    if (vote !== undefined && vote.person_key === person) {
      const measure = rollMeasure.get(vote.roll_call_key);
      if (measure !== undefined && labelled.has(`${measure}|${issue}`)) return true;
    }
    const sponsor = sponsors.get(cite);
    if (
      sponsor !== undefined &&
      sponsor.person_key === person &&
      labelled.has(`${sponsor.measure_key}|${issue}`)
    ) {
      return true;
    }
    const quote = quotes.get(cite);
    if (quote !== undefined && quote.person_key === person && quote.issue_id === issue) return true;
    const action = actions.get(cite);
    return (
      action !== undefined &&
      action.person_key === person &&
      (actionIssues.has(`${action.key}|${issue}`) ||
        (action.measure_key !== null && labelled.has(`${action.measure_key}|${issue}`)))
    );
  };
  const kept: BPositionSummary[] = [];
  let unresolved = 0;
  for (const row of candidates) {
    const ok = row.sentences.every((sentence) =>
      sentence.cites.every((cite) => resolves(cite, row.person_key, row.issue_id)),
    );
    if (ok) kept.push(row);
    else unresolved += 1;
  }
  return { rows: kept, unresolved };
}

/** The `position_summaries` file: every row parsed with B-position_summaries, sorted by source key. */
export function encodePositionSummaries(rows: readonly BPositionSummary[]): {
  bytes: Uint8Array;
  sha256: string;
  rows: number;
} {
  return encodeFile(
    rows,
    RECORDS_ROW_SCHEMAS.position_summaries as z.ZodType<BPositionSummary>,
    POSITION_SUMMARIES_FILE,
  );
}

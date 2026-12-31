// Explicit term metadata parsed from ballot contest titles in Stage 7 (`s07-results`) and
// consumed by Stage 10a (`s10-derive`) so winners elected to printed short, unexpired, or
// explicit N-year terms receive the exact right term bounds without altering the results schema.
import { IsoDateSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import type { ContestTerm } from '../../sources/state-results/contest-term.ts';
import { loadStageRows } from './stage-io.ts';

/** Stage 7 sidecar file carrying explicit term metadata parsed from contest titles. */
export const CONTEST_TERMS = 'contest_terms';

export const ContestTermRowSchema = z.strictObject({
  /** Matches `BResult.source_key` in Stage 7's `results` output. */
  result_key: SourceKeySchema,
  /** Full/regular term or short/unexpired remainder term. */
  kind: z.enum(['full', 'short']),
  /** Explicit term length in years (1..15) printed in the title, or null when omitted. */
  years: z.int().min(1).max(15).nullable(),
  /** Explicit term start date (`YYYY-MM-DD`) printed in the title, or null when omitted. */
  start: IsoDateSchema.nullable(),
  /** Explicit term end date (`YYYY-MM-DD`) printed in the title, or null when omitted. */
  end: IsoDateSchema.nullable(),
  /** Explicit four-digit end year (e.g. `Term Ending 2028`) or the year of `end`, else null. */
  end_year: z.int().min(2000).max(2099).nullable().default(null),
  /** Optional seat label for a seat-specific contest on a multi-member board (e.g. `Seat C`). */
  seat_label: z.string().min(1).max(100).nullable().optional(),
});
export type ContestTermRow = z.infer<typeof ContestTermRowSchema>;

/** Converts a parsed `ContestTerm` into a validated Stage 7 `ContestTermRow`. */
export function toContestTermRow(resultKey: string, parsed: ContestTerm): ContestTermRow {
  return ContestTermRowSchema.parse({
    result_key: resultKey,
    kind: parsed.kind,
    years: parsed.years,
    start: parsed.start,
    end: parsed.end,
    end_year: parsed.endYear,
  });
}

/** Loads Stage 7's `contest_terms` sidecar rows for `state`, or an empty list when absent. */
export async function loadContestTerms(
  ctx: RunContext,
  state: string,
): Promise<readonly ContestTermRow[]> {
  return (
    (await loadStageRows(ctx, 's07-results', state, CONTEST_TERMS, ContestTermRowSchema)) ?? []
  );
}

// PIPE-records-executive step 3 (DL-S17): the copy step of `records-build`. The scope's newest
// complete `s13-records-executive` output is copied into `stage-out/s13-records/<scope>/` beside
// the other files of the scope, and every bill and matter `measure_key` its rows list joins the
// scope's measures to carry (12a T-measures) when the ingest has that measure.
import type { RunContext } from '../lib/runner.ts';
import { StageOutputMismatchError, StageOutputMissingError } from '../lib/runner.ts';
import type { ScopeExecutive } from './bundle-rows.ts';
import { latestExecutiveOutput } from './executive-io.ts';
import type { ExecutiveRow } from './executive-types.ts';

/** The executive actions of a scope as the build copies them, or null when it has no output. */
export async function readScopeExecutive(
  ctx: RunContext,
  scope: string,
): Promise<ScopeExecutive | null> {
  let latest;
  try {
    latest = await latestExecutiveOutput(ctx, scope);
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      ctx.log.warn('records.executive_output_unreadable', { scope });
      return null;
    }
    throw error;
  }
  if (latest === null) {
    return null;
  }
  return {
    rows: latest.rows,
    holderConflicts: { scope, entries: [...latest.queues.holderConflicts] },
    agenciesUnmatched: { scope, entries: [...latest.queues.agenciesUnmatched] },
    report: latest.report,
  };
}

/** The distinct measure keys of the bill and matter rows, in byte order. */
export function executiveMeasureKeys(rows: readonly Pick<ExecutiveRow, 'measure_key'>[]): string[] {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.measure_key !== null) keys.add(row.measure_key);
  }
  return [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The measures `executive` adds to the scope's list: each listed key `convert` turns into a bundle
 * measure, and the keys it could not (no ingested measure, or one the bundle does not carry).
 */
export function executiveMeasures<M>(
  executive: ScopeExecutive | null,
  convert: (key: string) => M | null,
): { measures: M[]; missing: string[] } {
  const measures: M[] = [];
  const missing: string[] = [];
  for (const key of executiveMeasureKeys(executive?.rows ?? [])) {
    const measure = convert(key);
    if (measure === null) {
      missing.push(key);
    } else {
      measures.push(measure);
    }
  }
  return { measures, missing };
}

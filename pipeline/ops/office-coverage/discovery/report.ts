// The reconciliation written out: one NDJSON file each for the dispositions, the exceptions, the
// collisions, the unmeasured cells and the compact traces, and a summary of their counts. The
// files hold unit keys, template paths and counts only. They are private working output.
import type { Reconciliation } from './reconcile.ts';
import type { UnitTrace } from './trace.ts';

export const REPORT_FILES = [
  'summary.json',
  'dispositions.ndjson',
  'exceptions.ndjson',
  'collisions.ndjson',
  'unmeasured.ndjson',
  'traces.ndjson',
] as const;
export type ReportFile = (typeof REPORT_FILES)[number];

function lines(rows: readonly unknown[]): string {
  return rows.map((row) => `${JSON.stringify(row)}\n`).join('');
}

function countBy<T>(rows: readonly T[], key: (row: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const id = key(row);
    out[id] = (out[id] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
  );
}

/** A trace without the classifiers that never applied to the unit's kind, for the trace file. */
export function compactTrace(trace: UnitTrace): Record<string, unknown> {
  return {
    state: trace.state,
    unit: trace.unitKey,
    kind: trace.kind,
    outcome: trace.outcome,
    owner: trace.owner?.key ?? null,
    provision: trace.owner?.provision ?? null,
    match_count: trace.match.matchCount,
    shadowed: trace.match.shadowed.map((item) => item.key),
    excluded: trace.match.considered
      .filter((item) => !item.matched && item.excludedBy !== 'kind')
      .map((item) => `${item.key}:${item.excludedBy ?? ''}`),
    selectors: trace.selectors.map((item) => ({
      key: item.key,
      applies: item.applies,
      excluded_by: item.excludedBy,
      served_by: item.servedBy,
      offices: item.offices,
      seats: item.seats,
    })),
    offices: trace.offices,
    error_path: trace.errorPath,
  };
}

export function reportSummary(rec: Reconciliation): Record<string, unknown> {
  return {
    as_of: rec.asOf,
    units_traced: rec.traces.length,
    outcomes: countBy(rec.traces, (trace) => trace.outcome),
    dispositions: countBy(rec.dispositions, (row) => row.disposition),
    single_source_units: rec.dispositions.filter((row) => row.singleSource).length,
    exceptions: countBy(rec.exceptions, (row) => row.code),
    exception_impact: rec.exceptions.reduce((sum, row) => sum + row.impact, 0),
    collisions: countBy(rec.collisions, (row) => row.code),
    unmeasured_cells: rec.unmeasured.length,
    unmeasured_units: rec.unmeasured.reduce((sum, row) => sum + row.units, 0),
  };
}

/** The text of each report file. */
export function reportFiles(rec: Reconciliation): Readonly<Record<ReportFile, string>> {
  return {
    'summary.json': `${JSON.stringify(reportSummary(rec), null, 2)}\n`,
    'dispositions.ndjson': lines(rec.dispositions),
    'exceptions.ndjson': lines(rec.exceptions),
    'collisions.ndjson': lines(rec.collisions),
    'unmeasured.ndjson': lines(rec.unmeasured),
    'traces.ndjson': lines(rec.traces.map(compactTrace)),
  };
}

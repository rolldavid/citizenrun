// PIPE-ops-snapshot: each state's coverage figures from the coverage report the full pointer names
// (D-986). A count the report does not hold is null, which the console reads as "not known yet".
import { CoverageRowSchema } from '@citizenrun/shared';
import type { CoverageRow, FreshnessFamily } from '@citizenrun/shared';

type FamilyCounts = { readonly fields: number; readonly past_target: number };

/** The part of a state's coverage stats the rows read; a family may be absent from an old report. */
export type CoverageStateInput = {
  readonly offices?: { readonly total: number } | undefined;
  readonly by_office_type?: Readonly<Record<string, { readonly deadline_known: number }>>;
  readonly freshness?: Readonly<Partial<Record<FreshnessFamily, FamilyCounts>>>;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** One state's row: offices, the holders, results and money families' fields, deadlines, past target. */
export function coverageRow(state: string, stats: CoverageStateInput): CoverageRow {
  const families = stats.freshness;
  const fields = (family: FreshnessFamily): number | null => families?.[family]?.fields ?? null;
  const byType = stats.by_office_type;
  const pastTargets = families === undefined ? [] : Object.values(families);
  return CoverageRowSchema.parse({
    state,
    offices: stats.offices?.total ?? null,
    holders: fields('holders'),
    deadlines_known:
      byType === undefined
        ? null
        : Object.values(byType).reduce((sum, row) => sum + row.deadline_known, 0),
    results: fields('results'),
    money: fields('money'),
    past_target:
      pastTargets.length === 0
        ? null
        : pastTargets.reduce((sum, counts) => sum + counts.past_target, 0),
  });
}

/** Every state's row, in state order. */
export function coverageRows(states: Readonly<Record<string, CoverageStateInput>>): CoverageRow[] {
  return Object.keys(states)
    .sort(byteOrder)
    .map((state) => coverageRow(state, states[state] ?? {}));
}

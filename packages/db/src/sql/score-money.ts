import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// The one money read of J-score.offices (D-949 item 4, CTL-109): for each office group,
// its state and national win benchmarks and whether money is shown for its scope. It reads
// `money_win_benchmarks`, `money_scopes` and `app_flags` only: never a person's receipts, a
// contributor or a vote. One statement for the batch, none for an empty input.

/** The statement's opening comment, which the no-ranking suites admit in J-score.offices. */
export const SCORE_MONEY_MARKER = '/* score-money */';

/** The group of a win benchmark (T-money_win_benchmarks): the money scope, the office type and the office's state. */
export type ScoreBenchmarkGroup = { scope: string; officeTypeId: string; state: string };

/** One money_win_benchmarks row as scoring reads it. */
export type ScoreBenchmarkRow = {
  /** A median over at least five winners' own totals; null under that sample. */
  medianReceiptsCents: number | null;
  /** An ISO instant. */
  checkedAt: string;
};

/** What one group's cash_advantage input is worked out from, besides the holders up next. */
export type ScoreBenchmark = {
  /** The group's state row. */
  state: ScoreBenchmarkRow | null;
  /** The group's national row (`state` null). */
  national: ScoreBenchmarkRow | null;
  /** `funding_on` and a loaded `money_scopes` row of the group's scope (`fundingShown`). */
  fundingShown: boolean;
};

type ScoreMoneyDbRow = {
  n: number | string;
  state_found: boolean;
  state_median: number | string | null;
  state_checked_at: string | null;
  national_found: boolean;
  national_median: number | string | null;
  national_checked_at: string | null;
  scope_loaded: boolean;
  funding_on: boolean | null;
};

/** The map key of a group. */
export function scoreBenchmarkKey(group: ScoreBenchmarkGroup): string {
  return `${group.scope}|${group.officeTypeId}|${group.state}`;
}

function rowOf(
  found: boolean,
  median: number | string | null,
  checkedAt: string | null,
): ScoreBenchmarkRow | null {
  if (!found || checkedAt === null) {
    return null;
  }
  return { medianReceiptsCents: median === null ? null : Number(median), checkedAt };
}

/**
 * The benchmarks of each group, keyed by scoreBenchmarkKey: the state row and the national row of
 * the group as stored, and whether money is shown for the group's scope. Every group given is in
 * the map. A missing `funding_on` row is an error, never a default.
 */
export async function scoreBenchmarkRows(
  db: Db | Tx,
  input: { groups: readonly ScoreBenchmarkGroup[] },
): Promise<Map<string, ScoreBenchmark>> {
  const out = new Map<string, ScoreBenchmark>();
  const unique = [...new Map(input.groups.map((g) => [scoreBenchmarkKey(g), g])).values()];
  if (unique.length === 0) {
    return out;
  }
  // index: money_win_benchmarks_group_key; money_scopes_scope_key; app_flags_pkey
  const rows = await db.execute<ScoreMoneyDbRow>(
    sql`/* score-money */
        with g as (
          select * from unnest(${sql.param(unique.map((g) => g.scope))}::text[],
                               ${sql.param(unique.map((g) => g.officeTypeId))}::text[],
                               ${sql.param(unique.map((g) => g.state))}::text[])
            with ordinality as g(scope, office_type_id, state, n)
        )
        select g.n,
               s.id is not null as state_found,
               s.median_receipts_cents::float8 as state_median,
               to_char(s.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                 as state_checked_at,
               nb.id is not null as national_found,
               nb.median_receipts_cents::float8 as national_median,
               to_char(nb.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                 as national_checked_at,
               coalesce(cardinality(ms.cycles), 0) > 0 as scope_loaded,
               (select f.enabled from app_flags f where f.key = 'funding_on') as funding_on
        from g
        left join money_win_benchmarks s on s.scope = g.scope
          and s.office_type_id = g.office_type_id and s.state = g.state
        left join money_win_benchmarks nb on nb.scope = g.scope
          and nb.office_type_id = g.office_type_id and nb.state is null
        left join money_scopes ms on ms.scope = g.scope
        order by g.n`,
    'objects',
  );
  for (const row of rows) {
    const group = unique[Number(row.n) - 1];
    if (group === undefined) {
      continue;
    }
    if (row.funding_on === null) {
      throw new Error('app flag row missing: funding_on');
    }
    out.set(scoreBenchmarkKey(group), {
      state: rowOf(row.state_found, row.state_median, row.state_checked_at),
      national: rowOf(row.national_found, row.national_median, row.national_checked_at),
      fundingShown: row.funding_on && row.scope_loaded,
    });
  }
  return out;
}

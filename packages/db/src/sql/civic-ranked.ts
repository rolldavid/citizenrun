import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { officeListFilterSql } from './civic.ts';
import type { OfficeListFilters } from './civic.ts';
import { opportunitySql, overallSql, personalImpactSql } from './impact.ts';

// The bound scan of L-office-list step 3: the rounds that read each state's next
// rows of `offices_state_rank`, `offices_state_overall` or `offices_state_spt` in index order and score them with
// L-impact-sql, and the read of the rows whose sort value is null. The caller decides when a page is
// certain (apps/api's bound-scan.ts). Placeholders and retired offices are never read.

export type RankedSort = 'opportunity' | 'overall' | 'impact';

/** One state to read: after the last row of the previous round (`afterBound` its numeric index value as text; null for the first round). */
export type RankedStateCursor = {
  state: string;
  afterBound: string | null;
  afterId: string | null;
  take: number;
};

// A floor on the index value is lowered by this share, so that no rounding of the key's float8 can
// leave out a row whose key would equal it.
const FLOOR_SLACK = '0.999999999';

export type RankedRound = {
  /** Rows read this round that pass every filter; key: exact Opportunity, overall or Impact (float8). */
  rows: { id: string; key: number }[];
  /** Per state that read a row: how many it read, the last row's index value (text) and id, and 100 × that value. */
  states: {
    state: string;
    read: number;
    lastBound: string | null;
    lastId: string | null;
    lastBoundValue: number | null;
  }[];
};

// The first round's keyset keeps every row.
const FIRST_BOUND = 'Infinity';
const FIRST_ID = '00000000-0000-0000-0000-000000000000';

/**
 * The index expression of the sort, over `o`: rank_base, overall_base (an upper bound of overall ÷
 * 100, L-overall), or S × P × T as the index writes it.
 */
function boundOf(sort: RankedSort): SQL {
  switch (sort) {
    case 'opportunity':
      return sql`o.rank_base`;
    case 'overall':
      return sql`o.overall_base`;
    case 'impact':
      return sql`(o.scale * o.pivot * o.term_factor)`;
  }
}

/** The exact sort key of the viewer, over `o`: Opportunity, overall or Impact by L-impact-sql. */
function keyOf(sort: RankedSort, viewerId: string): SQL {
  const impact = personalImpactSql(viewerId, 'o');
  switch (sort) {
    case 'opportunity':
      return opportunitySql(impact, 'o');
    case 'overall':
      return overallSql(opportunitySql(impact, 'o'), 'o');
    case 'impact':
      return impact;
  }
}

/** The filters over `o`, `t` and `j`; null when the list has none. */
function filtersOf(
  filters: OfficeListFilters,
  todayPagoPago: string,
  viewerId: string,
): SQL | null {
  const parts = officeListFilterSql(filters, todayPagoPago, personalImpactSql(viewerId, 'o'));
  return parts.length === 0 ? null : sql.join(parts, sql` and `);
}

type RoundDbRow = {
  kind: 'row' | 'state';
  id: string | null;
  key: number | null;
  state: string | null;
  read: number | null;
  last_bound: string | null;
  last_id: string | null;
  last_bound_value: number | null;
};

/**
 * One round of the bound scan in one statement: each state's next `take` rows in index order, scored
 * and filtered. With `minKey` the rows that cannot reach that key (100 × the index value is below it)
 * are not read, so a state that reads fewer than `take` has nothing left that could.
 */
export async function rankedScanRound(
  db: Db | Tx,
  input: {
    sort: RankedSort;
    viewerId: string;
    states: readonly RankedStateCursor[];
    filters: OfficeListFilters;
    todayPagoPago: string;
    /** The smallest key still of use to the caller; null or absent reads every row. */
    minKey?: number | null;
  },
): Promise<RankedRound> {
  if (input.states.length === 0) {
    return { rows: [], states: [] };
  }
  const bound = boundOf(input.sort);
  const states = input.states.map((s) => s.state);
  // The bound travels as numeric text, never through a float, so the keyset never skips or
  // repeats a row.
  const afterBounds = input.states.map((s) => s.afterBound ?? FIRST_BOUND);
  const afterIds = input.states.map((s) => s.afterId ?? FIRST_ID);
  const takes = input.states.map((s) => s.take);
  const minKey = input.minKey ?? null;
  const floor =
    minKey === null
      ? sql``
      : sql`and ${bound} >= ${String(minKey)}::numeric / 100 * ${sql.raw(FLOOR_SLACK)}`;
  const key = sql`(${keyOf(input.sort, input.viewerId)})::float8`;
  const filters = filtersOf(input.filters, input.todayPagoPago, input.viewerId);
  // With no filter every row read passes and is scored where it is read; the offices, their types and
  // their jurisdictions are joined only for a filter.
  const readKey = filters === null ? sql`, ${key} as key` : sql``;
  const pass =
    filters === null
      ? sql`select rd.id, rd.key from rd`
      : sql`select rd.id, ${key} as key
          from rd
          join offices o on o.id = rd.id
          join office_types t on t.id = o.office_type_id
          join jurisdictions j on j.id = o.jurisdiction_id
          where ${filters}`;
  // index: offices_state_rank (opportunity), offices_state_overall (overall), offices_state_spt
  // (impact); offices_pkey, office_types_pkey, jurisdictions_pkey, office_issues_pkey, user_issues_pkey
  const rows = await db.execute<RoundDbRow>(
    sql`with st(state, after_bound, after_id, take) as (
          select * from unnest(${sql.param(states)}::char(2)[], ${sql.param(afterBounds)}::numeric[],
                               ${sql.param(afterIds)}::uuid[], ${sql.param(takes)}::int[])
        ),
        rd as (
          select r.*
          from st
          cross join lateral (
            select o.id, o.state, ${bound} as bound${readKey}
            from offices o
            where o.state = st.state and o.retired_at is null and not o.placeholder
              and ${bound} is not null
              and ${bound} <= st.after_bound
              and (${bound} < st.after_bound or o.id > st.after_id)
              ${floor}
            order by ${bound} desc nulls last, o.id
            limit st.take
          ) r
        ),
        last_read as (
          select distinct on (state) state, bound::text as last_bound, id as last_id,
                 (100 * bound)::float8 as last_bound_value
          from rd order by state, bound asc, id desc
        ),
        counts as (select state, count(*)::int as read from rd group by state),
        pass as (
          ${pass}
        )
        select 'row' as kind, id, key, null::text as state, null::int as read,
               null::text as last_bound, null::uuid as last_id, null::float8 as last_bound_value
        from pass
        union all
        select 'state', null, null, c.state::text, c.read, l.last_bound, l.last_id, l.last_bound_value
        from counts c join last_read l using (state)`,
    'objects',
  );
  const round: RankedRound = { rows: [], states: [] };
  for (const row of rows) {
    if (row.kind === 'row') {
      if (row.id === null || row.key === null) {
        throw new Error('A scored row of the bound scan has no id or key.');
      }
      round.rows.push({ id: row.id, key: row.key });
    } else if (row.state !== null && row.read !== null) {
      round.states.push({
        state: row.state,
        read: row.read,
        lastBound: row.last_bound,
        lastId: row.last_id,
        lastBoundValue: row.last_bound_value,
      });
    }
  }
  return round;
}

/**
 * The rows whose sort value is null (their index value is null), after `afterId` in id order, that
 * pass every filter: per state on the sort's index, merged by id, at most `take` ids.
 */
export async function rankedNullRows(
  db: Db | Tx,
  input: {
    sort: RankedSort;
    viewerId: string;
    states: readonly string[];
    afterId: string | null;
    take: number;
    filters: OfficeListFilters;
    todayPagoPago: string;
  },
): Promise<{ id: string }[]> {
  if (input.states.length === 0 || input.take <= 0) {
    return [];
  }
  const bound = boundOf(input.sort);
  const after = input.afterId === null ? sql`true` : sql`o.id > ${input.afterId}::uuid`;
  // index: offices_state_rank (opportunity), offices_state_overall (overall), offices_state_spt (impact)
  return db.execute<{ id: string }>(
    sql`select x.id
        from unnest(${sql.param(input.states)}::char(2)[]) as st(state)
        cross join lateral (
          select o.id
          from offices o
          join office_types t on t.id = o.office_type_id
          join jurisdictions j on j.id = o.jurisdiction_id
          where o.state = st.state and o.retired_at is null and not o.placeholder
            and ${bound} is null
            and ${after}
            and ${filtersOf(input.filters, input.todayPagoPago, input.viewerId) ?? sql`true`}
          order by ${bound} desc nulls last, o.id
          limit ${input.take}
        ) x
        order by x.id
        limit ${input.take}`,
    'objects',
  );
}

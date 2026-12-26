import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import {
  asksOpen,
  filterJoins,
  LIST_WALK_BATCH,
  officeListFilterSql,
  listSource,
  onlyIssues,
  readsWords,
  textHits,
  walkedOffices,
} from './civic.ts';
import type { OfficeListFilters } from './civic.ts';
import { issueTermEstimateSql, opportunitySql, overallSql, personalImpactSql } from './impact.ts';
import { withBoundedReads } from './search.ts';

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

// An estimate and the exact value it stands for differ by far less than this share.
const SLACK = 1e-9;
const ESTIMATE_SLACK = sql.raw('1e-9');

/** The estimate of the sort's key over the matched office `m` and its estimated Impact `i.impact`. */
function estimateOf(sort: RankedSort): SQL {
  const opportunity = sql`i.impact * m.ease::float8 / 100`;
  switch (sort) {
    case 'opportunity':
      return opportunity;
    case 'overall':
      // overall_base is rank_base times the two stored factors.
      return sql`(case when m.rank_base = 0 then 0
                       else ${opportunity} * (m.overall_base / m.rank_base)::float8 end)`;
    case 'impact':
      return sql`i.impact`;
  }
}

type NarrowedInput = {
  sort: RankedSort;
  viewerId: string;
  states: readonly string[];
  filters: OfficeListFilters;
  cursor: { k: number | null; id: string } | null;
  take: number;
  todayPagoPago: string;
};

type NarrowedRow = { id: string; key: number | null };

/** The offices of the filter's issues that a page scores first: enough when the viewer's own issues are among them. */
const NARROWED_FIRST = 1_000;

/**
 * One page of a narrowed personal list, at most `take` rows after `cursor`: the exact key desc (null
 * last), then id. The matched of the `first` offices by stored bound settle the page when no other can
 * reach it; otherwise every matched office that can is scored as one set. So a page costs about the
 * same whether the viewer's issues meet the filter or not, where a scan by stored bound alone reads
 * every office of the states when they do not. Typed words that more offices hold than a list reads
 * (LIST_TEXT_HITS) leave out some of those that can reach the page.
 */
export async function rankedNarrowedPage(
  db: Db | Tx,
  input: NarrowedInput,
  first: number = onlyIssues(input.filters) ? NARROWED_FIRST : LIST_WALK_BATCH.rows,
): Promise<NarrowedRow[]> {
  if (input.states.length === 0 || input.take <= 0) {
    return [];
  }
  const { sort, states, filters, cursor, todayPagoPago } = input;
  let floor: number | null = null;
  // The offices with no value come after every bound, so a page among them starts with the set.
  if (!asksOpen(filters) && (cursor === null || cursor.k !== null)) {
    // No cursor: an office after it may have a bound well above it.
    const walked = await walkedOffices(
      db,
      { sort, states, filters, todayPagoPago, after: null },
      { offices: LIST_WALK_BATCH.offices, rows: first },
    );
    const rows =
      walked.length === 0
        ? []
        : await narrowedRows(db, input, { ids: walked.map((office) => office.id) });
    const last = rows[input.take - 1]?.key ?? null;
    if (last !== null) {
      // Fewer offices than asked for may have ended at the walk's cap, with no bound known for the rest.
      const rest = walked.length === first ? (walked.at(-1)?.bound ?? null) : null;
      if (rest !== null && last > rest * (1 + SLACK)) {
        return rows;
      }
      floor = last;
    }
  }
  return narrowedRows(db, input, { floor });
}

/** The columns a narrowed page scores by, over `o`; those the sort does not read are null, so that its own index can hold the rest. */
function scoreColumns(sort: RankedSort): SQL {
  const none = sql`null::numeric`;
  return sql`o.scale, o.pivot, o.term_factor, ${sort === 'impact' ? none : sql`o.ease`} as ease,
                 ${sort === 'impact' ? none : sql`o.rank_base`} as rank_base,
                 ${sort === 'overall' ? sql`o.overall_base` : none} as overall_base`;
}

/**
 * The page over the matched of the offices `ids`, or over every matched office whose bound can reach
 * `floor` (null: over all).
 */
async function narrowedRows(
  db: Db | Tx,
  input: NarrowedInput,
  part: { ids: readonly string[] } | { floor: number | null },
): Promise<NarrowedRow[]> {
  const { sort, viewerId, filters, cursor, take, todayPagoPago } = input;
  const bound = boundOf(sort);
  const ids = 'ids' in part ? part.ids : null;
  const floor = 'floor' in part ? part.floor : null;
  const reachesFloor = (value: SQL): SQL =>
    floor === null
      ? sql`true`
      : sql`${value} >= ${String(floor)}::numeric / 100 * ${sql.raw(FLOOR_SLACK)}`;
  // Offices named by id are tested where their rows are read; the words' own index finds the others.
  const words = ids === null && readsWords(filters) ? filters.q : null;
  const minImpact = filters.minImpact ?? null;
  const source = listSource(filters);
  const impact = personalImpactSql(viewerId, 'o');
  const where = sql.join(
    [
      sql`o.state = any(${sql.param(input.states)}::char(2)[])`,
      sql`o.retired_at is null`,
      sql`not o.placeholder`,
      ...officeListFilterSql(
        {
          ...(ids === null ? source.tests : filters),
          minImpact: null,
          issueIds: ids === null ? filters.issueIds : null,
          q: words === null ? filters.q : null,
        },
        todayPagoPago,
        impact,
      ),
      ...(words === null ? [] : [sql`o.id in (select hits.id from hits)`]),
      ...(floor === null ? [] : [reachesFloor(bound)]),
    ],
    sql` and `,
  );
  // Whether an estimate may lie after the cursor, and whether it surely does.
  const at = cursor === null ? null : { k: sql`${cursor.k}::float8`, id: sql`${cursor.id}::uuid` };
  let mayFollow = sql`true`;
  let follows = sql`true`;
  let isAfter = sql`true`;
  if (at !== null && cursor?.k === null) {
    mayFollow = sql`(s.est is null and s.id > ${at.id})`;
    follows = mayFollow;
    isAfter = sql`(x.key is null and x.id > ${at.id})`;
  } else if (at !== null) {
    // An estimate of 0 is exact: no issue of the viewer's, or a factor of 0.
    const zeroFollows = sql`(s.est = 0 and (${at.k} > 0 or (${at.k} = 0 and s.id > ${at.id})))`;
    mayFollow = sql`(s.est is null or ${zeroFollows}
                     or (s.est > 0 and s.est <= ${at.k} * (1 + ${ESTIMATE_SLACK})))`;
    follows = sql`(s.est is null or ${zeroFollows}
                   or (s.est > 0 and s.est < ${at.k} * (1 - ${ESTIMATE_SLACK})))`;
    isAfter = sql`(x.key is null or x.key < ${at.k} or (x.key = ${at.k} and x.id > ${at.id}))`;
  }
  const mayReach =
    minImpact === null
      ? sql`true`
      : sql`s.impact * (1 + ${ESTIMATE_SLACK}) >= ${minImpact}::float8`;
  const reaches =
    minImpact === null
      ? sql`true`
      : sql`s.impact >= ${minImpact}::float8 * (1 + ${ESTIMATE_SLACK})`;
  // The factors of overall are read from offices_state_overall; the other sorts' came with the match.
  const factors =
    sort === 'overall'
      ? sql`left join offices f on f.state = c.state and f.overall_base = c.overall_base and f.id = c.id
              and f.retired_at is null and not f.placeholder`
      : sql``;
  const factorColumns =
    sort === 'overall'
      ? sql`f.pay_factor, f.confidence_factor`
      : sql`null::numeric as pay_factor, null::numeric as confidence_factor`;
  // index: offices_list, offices_state_rank, offices_pkey, offices_search, offices_title_near,
  // office_issues_issue, office_issues_list, office_issues_pkey, user_issues_pkey, office_types_pkey,
  // jurisdictions_pkey, offices_state_overall
  const statement = sql`with ${words === null ? sql`` : sql`hits as materialized (${textHits(words, input.states, filters, todayPagoPago, reachesFloor(bound))}),`}
        m as materialized (
          select o.id, o.state, ${scoreColumns(sort)}, ${bound} as bound
          from ${
            ids === null
              ? sql`${source.from} o`
              : sql`(select o.* from offices o where o.id = any(${sql.param(ids)}::uuid[]) offset 0) o`
          }
          ${filterJoins(filters)}
          where ${where}
        ),
        -- Which of them carry the viewer's issues, from office_issues_issue alone: often few.
        shared as materialized (
          select l.office_id, l.issue_id, l.relevance
          from office_issues l
          join m on m.id = l.office_id
          where l.issue_id = any(array(select issue_id from user_issues where user_id = ${viewerId}::uuid))
        ),
        terms as (
          select oi.office_id, sum(${issueTermEstimateSql}) as term
          from shared oi
          join user_issues ui on ui.issue_id = oi.issue_id and ui.user_id = ${viewerId}::uuid
          group by oi.office_id
        ),
        s as materialized (
          select m.*, i.impact, case when m.bound is null then null else ${estimateOf(sort)} end as est
          from m
          left join terms on terms.office_id = m.id
          cross join lateral (
            select case when m.scale is null or m.pivot is null or m.term_factor is null then null
                        else least(100, 100 * (1 - exp(coalesce(terms.term, 0)))
                                        * (m.scale * m.pivot * m.term_factor)::float8) end as impact
          ) i
        ),
        p as materialized (
          select s.*, ${follows} and ${reaches} as sure
          from s
          where ${mayFollow} and ${mayReach}
        ),
        -- The page's last estimate; null when fewer offices than a page surely follow.
        edge as (
          select (select p.est from p where p.sure and p.est is not null
                  order by p.est desc offset ${take - 1} limit 1) as est
        ),
        c as (
          select p.* from p, edge
          where p.est > 0 and (edge.est is null or p.est >= edge.est * (1 - ${ESTIMATE_SLACK}))
          union all
          (select p.* from p, edge
           where p.est = 0 and p.sure and coalesce(edge.est, 0) = 0 order by p.id limit ${take})
          union all
          (select p.* from p, edge
           where p.est is null and p.sure and edge.est is null order by p.id limit ${take})
          union all
          select p.* from p where p.est is null and not p.sure
          union all
          select p.* from p where p.est = 0 and not p.sure
        ),
        x as (
          select o.id, (${keyOf(sort, viewerId)})::float8 as key
          from (select c.id, c.scale, c.pivot, c.term_factor, c.ease, ${factorColumns}
                from c ${factors}) o
          ${minImpact === null ? sql`` : sql`where (${impact}) >= ${minImpact}::numeric`}
        )
        select x.id, x.key from x
        where ${isAfter}
        order by x.key desc nulls last, x.id
        limit ${take}`;
  return withBoundedReads(db, (tx) => tx.execute<NarrowedRow>(statement, 'objects'));
}

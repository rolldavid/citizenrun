import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { SEARCH_MAX_OFFICES } from '@citizenrun/shared';
import type { Level, OfficeLevel, SearchRerankOffice } from '@citizenrun/shared';
import type { Db, Tx } from '../client.ts';
import { users } from '../schema/accounts.ts';
import { personalImpactSql } from './impact.ts';
import { visibleUser } from './visibility.ts';

// L-search-power-sql, L-search-office-sql and L-search-name-sql: the statements of the power and
// name branches of search, with the text-search configuration 'english' written in every call
// (D-292). Each function returns rows and nothing more: no clock, no log line, no write.

type NumberText = number | string;

function toNumber(value: NumberText): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new RangeError('A search score or relevance is not a finite number.');
  }
  return n;
}

export type PowerScoreRow = { powerId: string; score: number };

/** L-search-power-sql: every power with a search vector, best first, ties by id; groups are the synonym groups of the normalized query. */
export async function scorePowers(
  db: Db | Tx,
  groups: readonly string[],
  normalized: string,
): Promise<PowerScoreRow[]> {
  const rows = await db.execute<{ power_id: string; score: NumberText }>(
    sql`-- index: none, powers is read whole (41 rows)
with g as (
  select t.ord, tsvector_to_array(to_tsvector('english', t.grp)) as lex
  from unnest(${sql.param(groups)}::text[]) with ordinality as t(grp, ord)
), gq as (
  select ord, lex from g where cardinality(lex) > 0
), total as (
  select count(*)::float8 as n from gq
)
select p.id as power_id,
       0.6 * coalesce((select count(*) from gq where gq.lex && tsvector_to_array(p.search))::float8
                      / nullif(total.n, 0), 0)
     + 0.4 * coalesce((select max(similarity(${normalized}, ph)) from unnest(p.phrases) as ph), 0) as score
from powers p cross join total
where p.search is not null
order by score desc, p.id`,
    'objects',
  );
  return rows.map((row) => ({ powerId: row.power_id, score: toNumber(row.score) }));
}

/** "The user's state" of L-feed-sources: their state-level district's state, else their most frequent state, the smaller code on a tie; null with no districts. */
export async function viewerSearchState(db: Db | Tx, viewerId: string): Promise<string | null> {
  const [row] = await db.execute<{ state: string | null }>(
    sql`-- index: user_districts primary key, districts primary key, jurisdictions primary key
select coalesce(
  (select j.state from user_districts ud
     join districts d on d.id = ud.district_id
     join jurisdictions j on j.id = d.jurisdiction_id
    where ud.user_id = ${viewerId} and d.level = 'state' and d.retired_at is null
    order by j.state limit 1),
  (select j.state from user_districts ud
     join districts d on d.id = ud.district_id
     join jurisdictions j on j.id = d.jurisdiction_id
    where ud.user_id = ${viewerId} and d.retired_at is null
    group by j.state order by count(*) desc, j.state limit 1)
) as state`,
    'objects',
  );
  return row?.state ?? null;
}

export type PowerOfficeRow = { officeId: string; relevance: number; level: Level };

type PowerOfficeDbRow = { id: string; relevance: NumberText; level: Level };

function toPowerOfficeRows(rows: readonly PowerOfficeDbRow[]): PowerOfficeRow[] {
  return rows.map((row) => ({
    officeId: row.id,
    relevance: toNumber(row.relevance),
    level: row.level,
  }));
}

/** L-search-office-sql tier 1: offices of the viewer's districts holding a kept power, read whole, by relevance, level, Impact, id. */
export async function powerOfficesInViewerDistricts(
  db: Db | Tx,
  keptPowerIds: readonly string[],
  viewerId: string,
): Promise<PowerOfficeRow[]> {
  const rows = await db.execute<PowerOfficeDbRow>(
    sql`-- index: user_districts primary key, offices_district, office_powers primary key
select o.id, max(op.relevance) as relevance, t.level, ${personalImpactSql(viewerId, 'o')} as impact
from user_districts ud
join offices o on o.district_id = ud.district_id
join office_powers op on op.office_id = o.id and op.power_id = any(${sql.param(keptPowerIds)}::text[])
join office_types t on t.id = o.office_type_id
where ud.user_id = ${viewerId}::uuid and o.retired_at is null and not o.placeholder
group by o.id, t.level
order by relevance desc,
         case t.level when 'local' then 0 when 'county' then 1 when 'special' then 2 when 'state' then 3 else 4 end,
         impact desc nulls last, o.id`,
    'objects',
  );
  return toPowerOfficeRows(rows);
}

/** L-search-office-sql tier 2: at most `limit` offices of `state` holding a kept power, outside `excludeIds`, by relevance, level, rank_base, id. */
export async function powerOfficesInState(
  db: Db | Tx,
  keptPowerIds: readonly string[],
  state: string,
  excludeIds: readonly string[],
  limit: number,
): Promise<PowerOfficeRow[]> {
  const rows = await db.execute<PowerOfficeDbRow>(
    sql`-- index: offices_state_rank (state prefix), office_powers primary key
select o.id, max(op.relevance) as relevance, t.level, o.rank_base
from offices o
join office_powers op on op.office_id = o.id and op.power_id = any(${sql.param(keptPowerIds)}::text[])
join office_types t on t.id = o.office_type_id
where o.state = ${state} and o.retired_at is null and not o.placeholder and o.id <> all(${sql.param(excludeIds)}::uuid[])
group by o.id, t.level, o.rank_base
order by relevance desc,
         case t.level when 'local' then 0 when 'county' then 1 when 'special' then 2 when 'state' then 3 else 4 end,
         o.rank_base desc nulls last, o.id
limit ${limit}`,
    'objects',
  );
  return toPowerOfficeRows(rows);
}

/** L-search-office-sql tier 3: at most `limit` (office, kept power) rows of the nation, by relevance, level, rank_base, id; an office may repeat. */
export async function powerOfficesInNation(
  db: Db | Tx,
  keptPowerIds: readonly string[],
  limit: number,
): Promise<PowerOfficeRow[]> {
  const rows = await db.execute<PowerOfficeDbRow>(
    sql`-- index: office_powers_power
select o.id, op.relevance, t.level, o.rank_base
from office_powers op
join offices o on o.id = op.office_id
join office_types t on t.id = o.office_type_id
where op.power_id = any(${sql.param(keptPowerIds)}::text[]) and o.retired_at is null and not o.placeholder
order by op.relevance desc,
         case t.level when 'local' then 0 when 'county' then 1 when 'special' then 2 when 'state' then 3 else 4 end,
         o.rank_base desc nulls last, o.id
limit ${limit}`,
    'objects',
  );
  return toPowerOfficeRows(rows);
}

/** L-search-office-sql: at most SEARCH_MAX_OFFICES offices in tier order (tier 1 is read whole and may pass it); [] when no power is kept. A visitor (null) has the nation's tier alone. */
export async function powerOffices(
  db: Db | Tx,
  input: { keptPowerIds: readonly string[]; viewerId: string | null },
): Promise<string[]> {
  if (input.keptPowerIds.length === 0) {
    return [];
  }
  const { viewerId } = input;
  const tier1 =
    viewerId === null ? [] : await powerOfficesInViewerDistricts(db, input.keptPowerIds, viewerId);
  const state = viewerId === null ? null : await viewerSearchState(db, viewerId);
  if (state !== null) {
    const ids = tier1.map((row) => row.officeId);
    const room = SEARCH_MAX_OFFICES - tier1.length;
    if (room <= 0) {
      return ids;
    }
    const tier2 = await powerOfficesInState(db, input.keptPowerIds, state, ids, room);
    return [...ids, ...tier2.map((row) => row.officeId)];
  }
  // Tier 3 keeps the first row of an office that holds two kept powers.
  const tier3 = await powerOfficesInNation(db, input.keptPowerIds, SEARCH_MAX_OFFICES);
  return [...new Set(tier3.map((row) => row.officeId))];
}

export type NameOfficeRow = { officeId: string; score: number };

/** The most offices ranked that hold every typed word, that have the nearest titles, and of the nearest places. */
export const SEARCH_HITS = { words: 2_000, titles: 200, places: 1_000 } as const;

/** The pages a bounded read asks the disk for at once. */
const READS_AT_ONCE = 64;

/** What a page read out of order costs beside one read in order: the default, 4, is for a disk that turns. */
const SEARCH_RANDOM_PAGE_COST = 1.1;

/**
 * Runs `read` for a capped number of rows that lie anywhere in a wide table. Sequential scans are off:
 * such a read has no order, so the planner may prefer to walk the table, which is long where the rows
 * lie together. A bitmap scan asks for many pages at once, or a page not in memory costs a wait each.
 * `randomPageCost` is what the planner then takes a page read out of order to cost; default: no change.
 */
export async function withBoundedReads<T>(
  db: Db | Tx,
  read: (tx: Tx) => Promise<T>,
  options: { randomPageCost?: number } = {},
): Promise<T> {
  const pageCost = options.randomPageCost === undefined ? null : String(options.randomPageCost);
  return db.transaction(async (tx) => {
    const [before] = await tx.execute<{ seq: string; io: string; page: string }>(
      sql`select current_setting('enable_seqscan') as seq,
                 current_setting('effective_io_concurrency') as io,
                 current_setting('random_page_cost') as page`,
      'objects',
    );
    await tx.execute(
      sql`select set_config('enable_seqscan', 'off', true),
                 set_config('effective_io_concurrency', ${String(READS_AT_ONCE)}, true),
                 set_config('random_page_cost',
                            coalesce(${pageCost}::text, current_setting('random_page_cost')), true)`,
    );
    const result = await read(tx);
    if (before !== undefined) {
      // Within a caller's transaction the settings would outlive this read.
      await tx.execute(
        sql`select set_config('enable_seqscan', ${before.seq}, true),
                   set_config('effective_io_concurrency', ${before.io}, true),
                   set_config('random_page_cost', ${before.page}, true)`,
      );
    }
    return result;
  });
}

/** The least similarity `%` takes as near (pg_trgm.similarity_threshold). */
const NEAR_MIN = 0.3;

/**
 * The ranking of `nameOffices`. Each part scores its offices where it reads them. The place's
 * similarity comes from the near places, or with `everyPlace` from the row of each office's place.
 */
function nameOfficesSql(
  normalized: string,
  most: { words: number; titles: number; places: number },
  everyPlace: boolean,
): SQL {
  const columns = sql`o.id, o.title, o.search, o.jurisdiction_id`;
  const places = everyPlace ? sql`jurisdictions` : sql`near`;
  const score = sql`greatest(ts_rank_cd(h.search, q.tsq, 32), similarity(h.title, ${normalized}),
                  ${everyPlace ? sql`similarity(p.name, ${normalized})` : sql`p.near`})`;
  return sql`-- index: offices_search, offices_title_near, offices_pkey, jurisdictions_name_near, offices_jurisdiction
with q as (select websearch_to_tsquery('english', ${normalized}) as tsq),
near as materialized (
  select j.id, j.retired_at, similarity(j.name, ${normalized}) as near
  from jurisdictions j where j.name % ${normalized}                     -- jurisdictions_name_near
),
named as materialized (
  select h.id, similarity(h.title, ${normalized}) as title_score, ${score} as score
  from (
    (select ${columns} from offices o
      where o.search @@ websearch_to_tsquery('english', ${normalized}) and o.retired_at is null   -- offices_search
      limit ${most.words})
    union all
    (select ${columns}
     from (select o.id from offices o
            where o.title % ${normalized} and o.retired_at is null        -- offices_title_near
            order by similarity(o.title, ${normalized}) desc, o.id
            limit ${most.titles}) t
     join offices o on o.id = t.id)
  ) h
  cross join q
  left join ${places} p on p.id = h.jurisdiction_id
),
-- The 50th best so far: an office found by its place alone scores its place's similarity.
edge as (
  select (select max(n.score) from named n group by n.id
          order by max(n.score) desc offset 49 limit 1) as score
),
scored as (
  select n.id, n.title_score, n.score from named n
  union all
  select h.id, similarity(h.title, ${normalized}), ${score}
  from (select ${columns}
        from (select n.id, n.near from near n, edge
               where n.retired_at is null and n.near >= coalesce(edge.score, 0)
               order by n.near desc, n.id limit ${most.places}) j
        cross join lateral (select ${columns} from offices o
                             where o.jurisdiction_id = j.id and o.retired_at is null) o   -- offices_jurisdiction
        order by j.near desc, j.id, o.id
        limit ${most.places}) h
  cross join q
  left join ${places} p on p.id = h.jurisdiction_id
)
select s.id, max(s.score) as score
from scored s
group by s.id
order by score desc, max(s.title_score) desc, s.id
limit 50`;
}

/**
 * L-search-name-sql, offices: at most 50, best first; placeholders kept, retired offices and
 * jurisdictions left out; reads no power (D-292). A word may be in most offices, so the read is
 * bounded: when more than `most.words` hold it, those ranked are the titles and the places nearest
 * to the text and that many of the rest. With fewer, every match is ranked.
 */
export async function nameOffices(
  db: Db | Tx,
  normalized: string,
  most: { words: number; titles: number; places: number } = SEARCH_HITS,
): Promise<NameOfficeRow[]> {
  type Row = { id: string; score: NumberText };
  const rows = await withBoundedReads(
    db,
    async (tx) => {
      const near = await tx.execute<Row>(nameOfficesSql(normalized, most, false), 'objects');
      // A place that is not near scores below NEAR_MIN, so it can only change a page that does too.
      return near.every((row) => toNumber(row.score) >= NEAR_MIN)
        ? near
        : tx.execute<Row>(nameOfficesSql(normalized, most, true), 'objects');
    },
    { randomPageCost: SEARCH_RANDOM_PAGE_COST },
  );
  return rows.map((row) => ({ officeId: row.id, score: toNumber(row.score) }));
}

/**
 * L-search-name-sql, people: at most 20 by trigram similarity of the name, best first, then by id;
 * retired, merged and roster-only people left out. The statement selects `id` and `score`; the
 * similarity threshold stays at its default (0.3).
 */
export function searchPeopleSql(normalized: string): SQL {
  // index: people_name_trgm
  return sql`-- L-search-name-sql, people. $1 text = normalized query
select p.id, similarity(p.name, ${normalized}) as score
from people p
where p.name % ${normalized} and p.retired_at is null and p.merged_into is null and not p.roster_only   -- people_name_trgm
order by score desc, p.id
limit 20`;
}

// The user of the user branch, under the alias the visibility fragment renders.
const u = alias(users, 'u');
// The user branch's cap (L-search-name-sql).
const SEARCH_MAX_USERS = 20;

/** LIKE metacharacters escaped with a backslash. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * L-search-name-sql, users: handle or name prefix, visible to the viewer, at most 20.
 * `prefix` is the query lower-cased with one leading `@` removed; it is matched literally, and the
 * exact handle comes first. The statement selects `id`.
 */
export function searchUsersSql(viewerId: string, prefix: string): SQL {
  const pattern = escapeLike(prefix);
  // index: users_handle_trgm, users_name_trgm
  return sql`select ${u.id} as id
from ${users} ${u}
where (${u.handle}::text like ${pattern}::text || '%' escape '\\'
       or lower(${u.name}) like ${pattern}::text || '%' escape '\\')
  and ${visibleUser(viewerId, u)}
order by (${u.handle}::text = ${prefix}::text) desc, ${u.handle}, ${u.id}
limit ${SEARCH_MAX_USERS}`;
}

export type PowerHitRow = { officeId: string; powerId: string; relevance: number };

/** The kept powers each given office holds, for SearchItem.powerId; [] without a statement when no power is kept. */
export async function powerHitsForOffices(
  db: Db | Tx,
  officeIds: readonly string[],
  keptPowerIds: readonly string[],
): Promise<PowerHitRow[]> {
  if (keptPowerIds.length === 0) {
    return [];
  }
  const rows = await db.execute<{ office_id: string; power_id: string; relevance: NumberText }>(
    sql`-- index: office_powers primary key
select office_id, power_id, relevance from office_powers where office_id = any(${sql.param(officeIds)}::uuid[]) and power_id = any(${sql.param(keptPowerIds)}::text[])`,
    'objects',
  );
  return rows.map((row) => ({
    officeId: row.office_id,
    powerId: row.power_id,
    relevance: toNumber(row.relevance),
  }));
}

export type PowerName = { id: string; name: string };

/** The names of the given powers, by id; an unknown id is absent. */
export async function powerNames(db: Db | Tx, powerIds: readonly string[]): Promise<PowerName[]> {
  return db.execute<PowerName>(
    sql`-- index: powers primary key
select id, name from powers where id = any(${sql.param(powerIds)}::text[]) order by id`,
    'objects',
  );
}

export type SearchRerankFact = {
  officeId: string;
  level: OfficeLevel;
  districtPopulation: number | null;
  jurisdictionPopulation: number | null;
  /** `office_powers.relevance` of the requested powers only. */
  relevanceByPower: ReadonlyMap<string, number>;
};

/**
 * Current facts of the given offices for L-search-rerank, retired offices included; an id with no
 * offices row is absent from the map. No statement runs for an empty list.
 */
export async function searchRerankFacts(
  db: Db | Tx,
  officeIds: readonly string[],
  powerIds: readonly string[],
): Promise<Map<string, SearchRerankFact>> {
  if (officeIds.length === 0) {
    return new Map();
  }
  const rows = await db.execute<{
    office_id: string;
    level: OfficeLevel;
    district_population: number | null;
    jurisdiction_population: number | null;
  }>(
    sql`-- index: offices_pkey; office_types_pkey; districts_pkey; jurisdictions_pkey
select o.id as office_id, t.level, d.population as district_population, j.population as jurisdiction_population
from offices o
join office_types t on t.id = o.office_type_id
join districts d on d.id = o.district_id
join jurisdictions j on j.id = o.jurisdiction_id
where o.id = any(${sql.param(officeIds)}::uuid[])`,
    'objects',
  );
  const relevances = new Map<string, Map<string, number>>();
  for (const hit of await powerHitsForOffices(db, officeIds, powerIds)) {
    const held = relevances.get(hit.officeId) ?? new Map<string, number>();
    held.set(hit.powerId, hit.relevance);
    relevances.set(hit.officeId, held);
  }
  return new Map(
    rows.map((row) => [
      row.office_id,
      {
        officeId: row.office_id,
        level: row.level,
        districtPopulation: row.district_population,
        jurisdictionPopulation: row.jurisdiction_population,
        relevanceByPower: relevances.get(row.office_id) ?? new Map<string, number>(),
      },
    ]),
  );
}

/**
 * L-search-rerank's SearchRerankOffice for one search: `powerRelevance` is the largest over that
 * search's logged powers only, null when the office holds none of them.
 */
export function toSearchRerankOffice(
  fact: SearchRerankFact,
  loggedPowerIds: readonly string[],
): SearchRerankOffice {
  let powerRelevance: number | null = null;
  for (const powerId of loggedPowerIds) {
    const relevance = fact.relevanceByPower.get(powerId);
    if (relevance !== undefined && (powerRelevance === null || relevance > powerRelevance)) {
      powerRelevance = relevance;
    }
  }
  return {
    level: fact.level,
    powerRelevance,
    districtPopulation: fact.districtPopulation,
    jurisdictionPopulation: fact.jurisdictionPopulation,
  };
}

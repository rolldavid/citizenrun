import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { SEARCH_MAX_OFFICES } from '@citizenrun/shared';
import type { Level, OfficeLevel, SearchRerankOffice } from '@citizenrun/shared';
import type { Db, Tx } from '../client.ts';
import { users } from '../schema/accounts.ts';
import { LAST_TITLE_BAND, NATION_SCOPE, titleBandSql, titleWordsSql } from '../schema/civic.ts';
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

/** The first offices of a power kept for each scope: a page of them, and some more in case one was retired since. */
const TOPS_KEPT = SEARCH_MAX_OFFICES + 10;

/** The order of tiers 2 and 3 after the relevance: level, rank_base, id. */
function topOrder(level: SQL, rankBase: SQL, id: SQL): SQL {
  return sql`case ${level} when 'local' then 0 when 'county' then 1 when 'special' then 2 when 'state' then 3 else 4 end,
         ${rankBase} desc nulls last, ${id}`;
}

/**
 * Rewrites `office_power_tops` from the powers, the offices and their stored scores: for each power
 * the first TOPS_KEPT offices of the nation and of each state. It writes only what changed, so a
 * search never sees an empty table and a second run writes nothing. Returns the rows written.
 */
export async function refreshOfficePowerTops(db: Db | Tx): Promise<number> {
  const order = sql`op.relevance desc, ${topOrder(sql`t.level`, sql`o.rank_base`, sql`o.id`)}`;
  const [row] = await db.execute<{ n: number }>(
    sql`-- index: none, every live office's powers are read once per scoring run
with ranked as materialized (
  select o.state::text as state, op.power_id, o.id, op.relevance, t.level, o.rank_base,
         row_number() over (partition by op.power_id order by ${order}) as in_nation,
         row_number() over (partition by op.power_id, o.state order by ${order}) as in_state
  from office_powers op
  join offices o on o.id = op.office_id
  join office_types t on t.id = o.office_type_id
  where o.retired_at is null and not o.placeholder
), wanted as materialized (
  select ${NATION_SCOPE}::text as scope, power_id, id, relevance, level, rank_base
  from ranked where in_nation <= ${TOPS_KEPT}
  union all
  select state, power_id, id, relevance, level, rank_base from ranked where in_state <= ${TOPS_KEPT}
), gone as (
  delete from office_power_tops p
  where not exists (select from wanted w
                    where w.scope = p.scope and w.power_id = p.power_id and w.id = p.office_id)
  returning 1
), put as (
  insert into office_power_tops as p (scope, power_id, office_id, relevance, level, rank_base)
  select scope, power_id, id, relevance, level, rank_base from wanted
  order by scope, power_id, id
  on conflict (scope, power_id, office_id) do update
  set relevance = excluded.relevance, level = excluded.level, rank_base = excluded.rank_base
  where (p.relevance, p.level, p.rank_base)
        is distinct from (excluded.relevance, excluded.level, excluded.rank_base)
  returning 1
)
select ((select count(*) from gone) + (select count(*) from put))::int as n`,
    'objects',
  );
  return row?.n ?? 0;
}

/**
 * Tiers 2 and 3 from `office_power_tops`: the offices of the scope that hold a kept power, outside
 * `excludeIds`, in the order of `powerOfficesInState` or `powerOfficesInNation`. Null when the table
 * holds no row for them: nothing holds these powers there, or no scoring run has finished yet. An
 * office that was retired or lost the power since the last run is left out.
 */
async function topPowerOffices(
  db: Db | Tx,
  keptPowerIds: readonly string[],
  scope: string,
  excludeIds: readonly string[],
  limit: number,
): Promise<string[] | null> {
  const order = topOrder(sql`f.level`, sql`f.rank_base`, sql`f.office_id`);
  const rows = await db.execute<{ id: string; live: boolean }>(
    sql`-- index: office_power_tops_pkey, offices_pkey, office_powers primary key
with first as materialized (
  select p.office_id, max(p.relevance) as relevance, p.level, p.rank_base
  from office_power_tops p
  where p.scope = ${scope} and p.power_id = any(${sql.param(keptPowerIds)}::text[])
  group by p.office_id, p.level, p.rank_base
), f as materialized (
  select f.* from first f where f.office_id <> all(${sql.param(excludeIds)}::uuid[])
  order by f.relevance desc, ${order}
  limit ${TOPS_KEPT}
)
select f.office_id as id,
       o.retired_at is null and not o.placeholder
       and exists (select from office_powers op
                    where op.office_id = f.office_id and op.power_id = any(${sql.param(keptPowerIds)}::text[])) as live
from f join offices o on o.id = f.office_id
order by f.relevance desc, ${order}`,
    'objects',
  );
  if (rows.length === 0) {
    return null;
  }
  return rows
    .filter((row) => row.live)
    .slice(0, limit)
    .map((row) => row.id);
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
    const tops = await topPowerOffices(db, input.keptPowerIds, state, ids, room);
    if (tops !== null) {
      return [...ids, ...tops];
    }
    const tier2 = await powerOfficesInState(db, input.keptPowerIds, state, ids, room);
    return [...ids, ...tier2.map((row) => row.officeId)];
  }
  const tops = await topPowerOffices(db, input.keptPowerIds, NATION_SCOPE, [], SEARCH_MAX_OFFICES);
  if (tops !== null) {
    return tops;
  }
  // Tier 3 keeps the first row of an office that holds two kept powers.
  const tier3 = await powerOfficesInNation(db, input.keptPowerIds, SEARCH_MAX_OFFICES);
  return [...new Set(tier3.map((row) => row.officeId))];
}

export type NameOfficeRow = { officeId: string; score: number };

/** The most offices `nameOffices` reads: that hold every typed word, and near the text when those are few. */
export const SEARCH_HITS = { words: 1_000, near: 1_000 } as const;
/** The most near offices that one search finds by its title and by any part, so that the next has room. */
const NEAR_IN_TITLE = 300;
const NEAR_IN_ANY = 100;
/** A page of offices, the most `nameOffices` returns. */
const NAME_OFFICES_MAX = 50;

/** The pages a bounded read asks the disk for at once. */
const READS_AT_ONCE = 64;

/**
 * Runs `read` for a capped number of rows that lie anywhere in a wide table. Sequential scans are off:
 * such a read has no order, so the planner may prefer to walk the table, which is long where the rows
 * lie together. A bitmap scan asks for many pages at once, or a page not in memory costs a wait each.
 */
export async function withBoundedReads<T>(db: Db | Tx, read: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const [before] = await tx.execute<{ seq: string; io: string }>(
      sql`select current_setting('enable_seqscan') as seq,
                 current_setting('effective_io_concurrency') as io`,
      'objects',
    );
    await tx.execute(
      sql`select set_config('enable_seqscan', 'off', true),
                 set_config('effective_io_concurrency', ${String(READS_AT_ONCE)}, true)`,
    );
    const result = await read(tx);
    if (before !== undefined) {
      // Within a caller's transaction the settings would outlive this read.
      await tx.execute(
        sql`select set_config('enable_seqscan', ${before.seq}, true),
                   set_config('effective_io_concurrency', ${before.io}, true)`,
      );
    }
    return result;
  });
}

/** The least similarity `%` takes as near (pg_trgm.similarity_threshold). */
const NEAR_MIN = 0.3;
/** What a match of a corrected word counts beside the same match of the word as typed. */
const CORRECTED = 0.75;
/** The most words of `search_words` near one typed word. */
const NEAR_WORDS_MAX = 20;
/** The most typed words of which one may be left out: each is one more reading of the index. */
const LEAVE_OUT_MAX_WORDS = 6;

/** One typed word as the text search stores it, whether an office holds it, and the words near it, nearest first. */
export type TypedWord = {
  word: string;
  known: boolean;
  near: readonly { word: string; ofOffice: boolean }[];
};

/** The text searches tried when the typed words find few offices, each null when it adds nothing. */
export type NearSearches = {
  /** Every word, as typed or corrected. */
  corrected: string | null;
  /** Every word, as typed or as any word near it. */
  near: string | null;
  /** Every word but one, as typed or corrected, for each word left out. */
  without: string[];
};

/** The edits that a word of this length may be from the word meant. */
function editsAllowed(word: string): number {
  return word.length < 5 ? 0 : word.length < 7 ? 1 : 2;
}

/** The letters to add, drop, change or swap with their neighbour to turn one word into the other. */
export function editDistance(a: string, b: string): number {
  const from = Array.from(a);
  const to = Array.from(b);
  let before: number[] = [];
  let above = Array.from({ length: to.length + 1 }, (_, j) => j);
  for (let i = 1; i <= from.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= to.length; j += 1) {
      const same = from[i - 1] === to[j - 1];
      let least = Math.min(
        (above[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (above[j - 1] ?? 0) + (same ? 0 : 1),
      );
      if (i > 1 && j > 1 && from[i - 1] === to[j - 2] && from[i - 2] === to[j - 1]) {
        least = Math.min(least, (before[j - 2] ?? 0) + 1);
      }
      row.push(least);
    }
    before = above;
    above = row;
  }
  return above[to.length] ?? 0;
}

/**
 * The words meant by a typed word: those of an office's type within its edits ("mayer" is "mayor"),
 * and only where there are none and no office holds the word, the others within them.
 */
function correctionsOf(typed: TypedWord): string[] {
  const close = typed.near.filter(
    ({ word }) => word !== typed.word && editDistance(typed.word, word) <= editsAllowed(typed.word),
  );
  const ofOffice = close.filter((row) => row.ofOffice);
  const meant = ofOffice.length > 0 ? ofOffice : typed.known ? [] : close;
  return meant.map((row) => row.word);
}

/** A tsquery that finds any of the stored words. */
function anyOf(words: readonly string[]): string {
  return `(${words.map((word) => `'${word.replace(/['\\]/g, '$&$&')}'`).join('|')})`;
}

export function nearSearches(typed: readonly TypedWord[]): NearSearches {
  const fixes = typed.map(correctionsOf);
  const meant = typed.map((row, index) => anyOf([row.word, ...(fixes[index] ?? [])]));
  const near = typed.map((row) =>
    anyOf(row.known ? [row.word] : [row.word, ...row.near.map((other) => other.word)]),
  );
  return {
    corrected: fixes.some((words) => words.length > 0) ? meant.join('&') : null,
    near: typed.some((row) => !row.known && row.near.length > 0) ? near.join('&') : null,
    without:
      typed.length < 2 || typed.length > LEAVE_OUT_MAX_WORDS
        ? []
        : typed.map((_, left) => meant.filter((_word, index) => index !== left).join('&')),
  };
}

/** The typed words as the text search stores them, and the words of `search_words` near each. */
async function typedWords(db: Db | Tx, normalized: string): Promise<TypedWord[]> {
  const rows = await db.execute<{ typed: string; word: string | null; of_office: boolean | null }>(
    sql`-- index: search_words_near; office_types is read whole (48 rows)
with of_types as materialized (
  select distinct unnest(tsvector_to_array(to_tsvector('english', t.name))) as word from office_types t
)
select t.word as typed, n.word, n.word in (select word from of_types) as of_office
from unnest(tsvector_to_array(to_tsvector('english', ${normalized}))) with ordinality as t(word, ord)
left join lateral (
  select w.word, similarity(w.word, t.word) as near from search_words w
   where w.word % t.word                                                  -- search_words_near
   order by near desc, w.word
   limit ${NEAR_WORDS_MAX}
) n on true
order by t.ord, n.near desc, n.word`,
    'objects',
  );
  const words = new Map<string, { word: string; ofOffice: boolean }[]>();
  for (const row of rows) {
    const near = words.get(row.typed) ?? [];
    if (row.word !== null) {
      near.push({ word: row.word, ofOffice: row.of_office === true });
    }
    words.set(row.typed, near);
  }
  return [...words].map(([word, near]) => ({
    word,
    known: near.some((row) => row.word === word),
    near,
  }));
}

/**
 * One reading of `offices_search`: the offices whose title, or whose any part, a text search finds.
 * `ordered` reads those whose titles hold little else first, with one scan of the index for each band.
 */
type Reading = { search: SQL; in: 'title' | 'any'; ordered: boolean; most: number };

/**
 * The offices found by each reading in turn, at most `all` together; one may be there twice. An
 * ordered reading finds the offices nearest to the text first: a common word is in more offices than
 * can be read.
 */
function officesFound(readings: readonly Reading[], all: number): SQL {
  const columns = sql`o.id, o.title, o.search, o.jurisdiction_id`;
  const found = readings.map(({ search, in: part, ordered, most }) => {
    const words = part === 'title' ? titleWordsSql(sql`o.search`) : sql`o.search`;
    if (!ordered) {
      return sql`(select ${columns} from offices o
    where ${words} @@ ${search} and o.retired_at is null                  -- offices_search
    limit ${most})`;
    }
    return sql`(select o.*
    from generate_series(0, ${sql.raw(String(LAST_TITLE_BAND))}) as l(band)
    cross join lateral (
      select ${columns} from offices o
      where ${words} @@ ${search} and ${titleBandSql(sql`o.title`)} @> array[l.band]
        and o.retired_at is null                                          -- offices_search
      limit ${most}
    ) o
    limit ${most})`;
  });
  return sql`${sql.join(found, sql` union all `)}
  limit ${all}`;
}

/** The offices that hold every typed word, ranked. */
function wordOfficesSql(normalized: string, most: number): SQL {
  const typed = sql`websearch_to_tsquery('english', ${normalized})`;
  return sql`-- index: offices_search, jurisdictions_name_by_id
with hits as materialized (
  ${officesFound(
    [
      { search: typed, in: 'title', ordered: true, most },
      { search: typed, in: 'any', ordered: true, most },
    ],
    most,
  )}
)
select h.id,
       greatest(ts_rank_cd(h.search, ${typed}, 32), similarity(h.title, ${normalized}),
                similarity(j.name, ${normalized})) as score
from (select distinct on (id) * from hits) h
join jurisdictions j on j.id = h.jurisdiction_id
order by score desc, similarity(h.title, ${normalized}) desc, h.id
limit ${NAME_OFFICES_MAX}`;
}

/**
 * The offices near the text, ranked: those that hold every typed word, as typed or corrected, and
 * those whose title or live place is similar to the text, found by the words they share with it.
 */
function nearOfficesSql(normalized: string, searches: NearSearches, most: number): SQL {
  const typed = sql`websearch_to_tsquery('english', ${normalized})`;
  const { corrected } = searches;
  const loose = [searches.near, ...searches.without].filter((text) => text !== null);
  // The words as meant are read in order; the looser ones are many, and each band is one more scan.
  const readings = [
    { search: typed, ordered: true },
    ...(corrected === null ? [] : [{ search: sql`${corrected}::tsquery`, ordered: true }]),
    ...loose.map((text) => ({ search: sql`${text}::tsquery`, ordered: false })),
  ].flatMap(({ search, ordered }): Reading[] => [
    { search, in: 'title', ordered, most: Math.min(most, NEAR_IN_TITLE) },
    { search, in: 'any', ordered: false, most: Math.min(most, NEAR_IN_ANY) },
  ]);
  const fixed = corrected === null ? sql`typed` : sql`${corrected}::tsquery`;
  return sql`-- index: offices_search, jurisdictions_name_by_id
with hits as materialized (
  ${officesFound(readings, most)}
),
scored as (
  select h.id, h.search @@ typed as holds, h.search @@ ${fixed} as holds_fixed,
         ts_rank_cd(h.search, typed, 32) as words,
         (${CORRECTED}::real * ts_rank_cd(h.search, ${fixed}, 32))::real as words_fixed,
         similarity(h.title, ${normalized}) as title, similarity(j.name, ${normalized}) as place,
         j.retired_at is null as live
  from (select distinct on (id) * from hits) h
  join jurisdictions j on j.id = h.jurisdiction_id
  cross join (select ${typed} as typed) q
)
select s.id, greatest(s.words, s.words_fixed, s.title, s.place) as score
from scored s
where s.holds or s.title >= ${NEAR_MIN}::real
   or (s.live and (s.holds_fixed or s.place >= ${NEAR_MIN}::real))
order by score desc, s.title desc, s.id
limit ${NAME_OFFICES_MAX}`;
}

type NameOfficeDbRow = { id: string; score: NumberText };

/** The statements of `nameOffices`, one after another, under the settings of `withBoundedReads`. */
export async function searchNames(
  tx: Tx,
  normalized: string,
  most: { words: number; near: number },
): Promise<NameOfficeDbRow[]> {
  const found = await tx.execute<NameOfficeDbRow>(
    wordOfficesSql(normalized, most.words),
    'objects',
  );
  const last = found.at(-1);
  if (found.length >= NAME_OFFICES_MAX && last !== undefined && toNumber(last.score) >= NEAR_MIN) {
    return found;
  }
  const typed = await typedWords(tx, normalized);
  if (typed.length === 0) {
    return found;
  }
  return tx.execute<NameOfficeDbRow>(
    nearOfficesSql(normalized, nearSearches(typed), most.near),
    'objects',
  );
}

/**
 * L-search-name-sql, offices: at most 50, best first; placeholders kept, retired offices and
 * jurisdictions left out; reads no power (D-292). Every read is bounded, because a word may be in
 * most offices: at most `most.words` offices that hold every typed word are ranked, those that hold
 * them in the title before the others and the shortest titles first. When those fill no page, or its
 * last is no nearer than a similar name, at most `most.near` offices near the text are read, by its
 * words corrected from `search_words` and by all of them but one.
 */
export async function nameOffices(
  db: Db | Tx,
  normalized: string,
  most: { words: number; near: number } = SEARCH_HITS,
): Promise<NameOfficeRow[]> {
  const rows = await withBoundedReads(db, (tx) => searchNames(tx, normalized, most));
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

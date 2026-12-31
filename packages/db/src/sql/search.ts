import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { SEARCH_MAX_OFFICES, nameForms, normalizeQuery } from '@citizenrun/shared';
import type { Level, OfficeLevel, SearchRerankOffice } from '@citizenrun/shared';
import type { Db, Tx } from '../client.ts';
import { users } from '../schema/accounts.ts';
import { NATION_SCOPE, titleWordsSql } from '../schema/civic.ts';
import { holdsNowSql } from './holds-now.ts';
import { personalImpactSql } from './impact.ts';
import { NATION_STATE, SEARCH_HITS, searchNames, typedSql } from './office-names.ts';
import type { SearchHits } from './office-names.ts';
import { BODY_SEATS, bodySql, powerOfficesOfPlaces } from './search-places.ts';
import type { OfficeOfBody } from './search-places.ts';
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
    order by ud.share_rank nulls last, j.state limit 1),
  (select j.state from user_districts ud
     join districts d on d.id = ud.district_id
     join jurisdictions j on j.id = d.jurisdiction_id
    where ud.user_id = ${viewerId} and d.retired_at is null
    group by j.state order by min(ud.share_rank) nulls last, count(*) desc, j.state limit 1)
) as state`,
    'objects',
  );
  return row?.state ?? null;
}

export type PowerOfficeRow = OfficeOfBody & { relevance: number; level: Level };

type PowerOfficeDbRow = { id: string; body: string; relevance: NumberText; level: Level };

function toPowerOfficeRows(rows: readonly PowerOfficeDbRow[]): PowerOfficeRow[] {
  return rows.map((row) => ({
    officeId: row.id,
    body: row.body,
    relevance: toNumber(row.relevance),
    level: row.level,
  }));
}

/** L-search-office-sql tier 1: offices of the viewer's districts holding a kept power, of `states` when given, read whole, by relevance, level, Impact, id. */
export async function powerOfficesInViewerDistricts(
  db: Db | Tx,
  keptPowerIds: readonly string[],
  viewerId: string,
  states: readonly string[] | null = null,
): Promise<PowerOfficeRow[]> {
  const inStates = states === null ? sql`` : sql` and o.state = any(${sql.param(states)}::text[])`;
  const rows = await db.execute<PowerOfficeDbRow>(
    sql`-- index: user_districts primary key, offices_district, office_powers primary key
select o.id, ${bodySql(sql`o`)} as body, max(op.relevance) as relevance, t.level, ${personalImpactSql(viewerId, 'o')} as impact
from user_districts ud
join offices o on o.district_id = ud.district_id
join office_powers op on op.office_id = o.id and op.power_id = any(${sql.param(keptPowerIds)}::text[])
join office_types t on t.id = o.office_type_id
where ud.user_id = ${viewerId}::uuid and o.retired_at is null and not o.placeholder${inStates}
group by o.id, t.level
order by relevance desc,
         case t.level when 'local' then 0 when 'county' then 1 when 'special' then 2 when 'state' then 3 else 4 end,
         impact desc nulls last, o.id`,
    'objects',
  );
  return toPowerOfficeRows(rows);
}

/** The first offices of a power kept for each scope: a page of them, and some more in case one was retired since. */
const TOPS_KEPT = SEARCH_MAX_OFFICES + 10;

/** The offices of every kept power that are read, whatever the power before it holds. */
const OF_EACH_POWER = 5;

/** The order of a state after the relevance: level, rank_base, id. */
function topOrder(level: SQL, rankBase: SQL, id: SQL): SQL {
  return sql`case ${level} when 'local' then 0 when 'county' then 1 when 'special' then 2 when 'state' then 3 else 4 end,
         ${rankBase} desc nulls last, ${id}`;
}

/**
 * The rows of `office_power_tops` as the offices are now, for `powerIds` or for every power: the
 * first TOPS_KEPT of each state and of the nation.
 *
 * rank_base holds the order in the scope: -1 for the first. A state is in the order of relevance and
 * then `topOrder`; the third seat of a body and the later ones come after the other bodies. The nation is for someone
 * whose place nobody knows: the two strongest offices of each state, the most populous state first,
 * then the next two. In a state the office of the highest relevance and then of the most people goes
 * first, a second one of the same place after the other places. An office with an indirect say
 * (relevance 1) comes last.
 */
function wantedTops(powerIds: readonly string[] | null): SQL {
  const mine =
    powerIds === null ? sql`` : sql` and op.power_id = any(${sql.param(powerIds)}::text[])`;
  const strongest = sql`relevance desc, people desc nulls last, ${topOrder(sql`level`, sql`rank_base`, sql`id`)}`;
  return sql`(
  with held as materialized (
    select o.state::text as state, op.power_id, o.id, op.relevance, t.level, o.rank_base,
           o.jurisdiction_id, o.office_type_id, coalesce(d.population, j.population) as people
    from office_powers op
    join offices o on o.id = op.office_id
    join office_types t on t.id = o.office_type_id
    join jurisdictions j on j.id = o.jurisdiction_id
    left join districts d on d.id = o.district_id
    where o.retired_at is null and not o.placeholder${mine}
  ), seated as (
    select *,
           row_number() over (partition by power_id, state, jurisdiction_id, office_type_id
                              order by relevance desc, rank_base desc nulls last, id) as seat,
           row_number() over (partition by power_id, state, jurisdiction_id, office_type_id
                              order by ${strongest}) as strong_seat
    from held
  ), placed as (
    select *,
           row_number() over (partition by power_id, state
                              order by seat > ${BODY_SEATS}, relevance desc, ${topOrder(sql`level`, sql`rank_base`, sql`id`)}) as in_state,
           row_number() over (partition by power_id, state, jurisdiction_id
                              order by strong_seat, ${strongest}) as in_place
    from seated
  ), turned as (
    select *, row_number() over (partition by power_id, state
                                 order by relevance = 1, in_place, ${strongest}) as turn
    from placed
  ), peopled as (
    select state::text as state, max(population) as people
    from jurisdictions where kind in ('state', 'nation') and retired_at is null group by 1
  ), numbered as (
    select t.*, row_number() over (partition by power_id
                                   order by relevance = 1, (turn - 1) / 2, p.people desc nulls last, t.state, turn) as in_nation
    from turned t left join peopled p on p.state = t.state
    where turn <= ${TOPS_KEPT}
  )
  select ${NATION_SCOPE}::text as scope, power_id, id as office_id, relevance, level, -in_nation::numeric as rank_base
  from numbered where in_nation <= ${TOPS_KEPT}
  union all
  select state, power_id, id, relevance, level, -in_state::numeric from placed where in_state <= ${TOPS_KEPT}
)`;
}

/** Whether `office_power_tops` was never written: a database without a load since the table was made. */
async function hasNoPowerTops(db: Db | Tx): Promise<boolean> {
  const [row] = await db.execute<{ empty: boolean }>(
    sql`-- index: office_power_tops_pkey, one row
select not exists (select from office_power_tops) as empty`,
    'objects',
  );
  return row?.empty ?? true;
}

/**
 * Rewrites `office_power_tops` from the powers, the offices and their stored scores: for each power
 * the first TOPS_KEPT offices of the nation and of each state (`wantedTops`). It writes only what changed, so a
 * search never sees an empty table and a second run writes nothing. Returns the rows written. Two
 * of them never run at once: the jobs that call it hold the civic-write lock.
 */
export async function refreshOfficePowerTops(db: Db | Tx): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`-- index: none, every live office's powers are read once per scoring run
with wanted as materialized (
  select * from ${wantedTops(null)} w
), gone as (
  delete from office_power_tops p
  where not exists (select from wanted w
                    where w.scope = p.scope and w.power_id = p.power_id and w.office_id = p.office_id)
  returning 1
), put as (
  insert into office_power_tops as p (scope, power_id, office_id, relevance, level, rank_base)
  select scope, power_id, office_id, relevance, level, rank_base from wanted
  order by scope, power_id, office_id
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

/** The columns of an office that `refreshOfficePowerTops` reads and a load writes. */
const TOPS_OFFICE_COLUMNS = ['state', 'office_type_id', 'placeholder', 'retired_at'] as const;

/**
 * The same at the end of a load or a revert, inside its transaction, when it added, removed or
 * retired an office or a power of one, or changed what the rows here are made of. So no search sees
 * the new offices with the old tops: a load that gives the offices new ids would leave none of them
 * live. A new check date, quote or fee is no reason to read every power again. The scoring that
 * follows only changes their order.
 */
export async function refreshChangedPowerTops(tx: Tx, bundleIds: readonly string[]): Promise<void> {
  const [row] = await tx.execute<{ changed: boolean }>(
    sql`-- index: bundle_changes_bundle
select exists (select from bundle_changes c where c.bundle_id = any(${sql.param([...bundleIds])}::uuid[])
                 and (c.table_name = 'offices'
                        and (c.op <> 'update' or c.before ?| ${sql.param([...TOPS_OFFICE_COLUMNS])}::text[])
                      or c.table_name = 'office_powers'
                        and (c.op <> 'update' or c.before ? 'relevance'))) as changed`,
    'objects',
  );
  if (row?.changed === true) {
    await refreshOfficePowerTops(tx);
  }
}

/**
 * Tiers 2 and 3: the offices of the scopes that hold a kept power, outside `excludeIds`: those of the
 * power that the text matches best first, as `keptPowerIds` has them, each power's in the order of
 * the scope; an office with an indirect say in it comes last. The third seat of a body and the
 * later ones come after all the others. From `office_power_tops`, where an
 * office that was retired or lost the power since the last run is left out, and no row means that
 * nothing holds these powers there. Null when the table cannot tell: it is empty, or it has rows here
 * and none is live, which only a load by the code before this table leaves behind. Then `asNow` makes
 * the rows from the offices themselves.
 */
async function topPowerOffices(
  db: Db | Tx,
  keptPowerIds: readonly string[],
  scopes: readonly string[],
  excludeIds: readonly string[],
  limit: number,
  asNow = false,
): Promise<OfficeOfBody[] | null> {
  const powers = sql`${sql.param(keptPowerIds)}::text[]`;
  const rows = await db.execute<{ id: string; body: string; live: boolean }>(
    sql`-- index: ${sql.raw(asNow ? 'offices_state_rank or none, every office of the powers' : 'office_power_tops_pkey')}, offices_pkey, office_powers primary key
with first as materialized (
  select distinct on (p.office_id) p.office_id, p.relevance = 1 as indirect,
         array_position(${powers}, p.power_id) as nth, p.scope = ${NATION_STATE} as federal, p.rank_base
  from ${asNow ? wantedTops(keptPowerIds) : sql`office_power_tops`} p
  where p.scope = any(${sql.param(scopes)}::text[]) and p.power_id = any(${powers})
    and p.office_id <> all(${sql.param(excludeIds)}::uuid[])
  order by p.office_id, indirect, nth
), counted as (
  select *, row_number() over (partition by nth order by indirect, federal, rank_base desc nulls last, office_id) as n
  from first
), f as materialized (
  select * from counted order by n > ${OF_EACH_POWER}, indirect, nth, n limit ${TOPS_KEPT}
), seated as (
  select f.*, ${bodySql(sql`o`)} as body, o.retired_at is null and not o.placeholder as listed,
         row_number() over (partition by o.jurisdiction_id, o.office_type_id, o.state
                            order by f.indirect, f.nth, f.n) as seat
  from f join offices o on o.id = f.office_id
)
select s.office_id as id, s.body,
       s.listed and exists (select from office_powers op
                             where op.office_id = s.office_id and op.power_id = any(${powers})) as live
from seated s
order by s.seat > ${BODY_SEATS}, s.indirect, s.nth, s.n`,
    'objects',
  );
  const live = rows.filter((row) => row.live);
  if (!asNow && live.length === 0 && (rows.length > 0 || (await hasNoPowerTops(db)))) {
    return null;
  }
  return live.slice(0, limit).map((row) => ({ officeId: row.id, body: row.body }));
}

/**
 * L-search-office-sql: at most SEARCH_MAX_OFFICES offices in tier order (tier 1 is read whole and may
 * pass it); [] when no power is kept. A visitor (null) has the nation's tier alone. With `state`, the
 * one a text names, every tier is of that state and of the offices of the nation, which serve it too.
 * `keptPowerIds` has the power that the text matches best first. With `places`, those a text names, the
 * offices of the places come before their states'.
 */
export async function powerOfficesOfBodies(
  db: Db | Tx,
  input: {
    keptPowerIds: readonly string[];
    viewerId: string | null;
    state?: string | null;
    /** The jurisdictions, the largest first, and the states they are in. */
    places?: { ids: readonly string[]; states: readonly string[] } | null;
  },
): Promise<OfficeOfBody[]> {
  const { keptPowerIds, viewerId } = input;
  if (keptPowerIds.length === 0) {
    return [];
  }
  if (input.places !== undefined && input.places !== null) {
    return officesFromPlaces(db, keptPowerIds, viewerId, input.places);
  }
  const named = typeof input.state === 'string' ? [input.state, NATION_STATE] : null;
  const tier1 =
    viewerId === null
      ? []
      : (await powerOfficesInViewerDistricts(db, keptPowerIds, viewerId, named)).map(
          ({ officeId, body }) => ({ officeId, body }),
        );
  const own = named === null && viewerId !== null ? await viewerSearchState(db, viewerId) : null;
  const states = own === null ? named : [own];
  // A viewer with districts has a state, so without one there is no tier 1.
  const first = states === null ? [] : tier1;
  const room = SEARCH_MAX_OFFICES - first.length;
  if (room <= 0) {
    return first;
  }
  const scopes = states ?? [NATION_SCOPE];
  const ids = first.map((row) => row.officeId);
  const rest =
    (await topPowerOffices(db, keptPowerIds, scopes, ids, room)) ??
    (await topPowerOffices(db, keptPowerIds, scopes, ids, room, true)) ??
    [];
  return [...first, ...rest];
}

/**
 * The offices of the places and of all that covers them, the viewer's own seats first; the offices of
 * their states when none of those holds a kept power.
 */
async function officesFromPlaces(
  db: Db | Tx,
  keptPowerIds: readonly string[],
  viewerId: string | null,
  places: { ids: readonly string[]; states: readonly string[] },
): Promise<OfficeOfBody[]> {
  const found = await powerOfficesOfPlaces(db, keptPowerIds, places.ids);
  const own = new Set(
    viewerId === null
      ? []
      : (await powerOfficesInViewerDistricts(db, keptPowerIds, viewerId, places.states)).map(
          (row) => row.officeId,
        ),
  );
  const rows = [
    ...found.filter((row) => own.has(row.officeId)),
    ...found.filter((row) => !own.has(row.officeId)),
  ];
  if (rows.length > 0) {
    return rows.slice(0, SEARCH_MAX_OFFICES);
  }
  const scopes = [...places.states, NATION_STATE];
  const others =
    (await topPowerOffices(db, keptPowerIds, scopes, [], SEARCH_MAX_OFFICES)) ??
    (await topPowerOffices(db, keptPowerIds, scopes, [], SEARCH_MAX_OFFICES, true)) ??
    [];
  return others.map((row) => ({ ...row, elsewhere: true }));
}

/** The ids of `powerOfficesOfBodies`. */
export async function powerOffices(
  db: Db | Tx,
  input: Parameters<typeof powerOfficesOfBodies>[1],
): Promise<string[]> {
  return (await powerOfficesOfBodies(db, input)).map((row) => row.officeId);
}

/**
 * `exact`: the office's whole title is the text, letter case and punctuation aside. `guessed`: it was
 * found by a corrected word or by some of the words, so an office that holds a power goes before it.
 * `holds`: it holds every word of the text as typed, the state it names aside.
 * `inState`: it is what the text asks for in the state it names, or like it, or in a place called by
 * the state's name; `placed`: that name is the whole name of the place. `titled`: its title holds
 * every word of the text, the state aside. `name`: its title and its place, for `nameMatch`.
 */
export type NameOfficeRow = {
  officeId: string;
  name: string;
  state: string;
  score: number;
  exact: boolean;
  guessed: boolean;
  holds: boolean;
  inState: boolean;
  placed: boolean;
  titled: boolean;
};

/** What a bounded read is planned with: no sequential scan, and this many pages asked for at once. */
const BOUNDED_READS = { enable_seqscan: 'off', effective_io_concurrency: '64' } as const;

/**
 * The same for the offices of a typed text. Without plain index scans the planner cannot walk another
 * index of the offices and drop what does not hold the words. Nothing is compiled: with scans off a plan
 * looks costly enough for it, and compiling takes longer than the read.
 */
const TEXT_READS = { ...BOUNDED_READS, enable_indexscan: 'off', jit: 'off' } as const;

/**
 * Runs `read` for a capped number of rows that lie anywhere in a wide table. Sequential scans are off:
 * such a read has no order, so the planner may prefer to walk the table, which is long where the rows
 * lie together. A bitmap scan asks for many pages at once, or a page not in memory costs a wait each.
 */
export async function withBoundedReads<T>(
  db: Db | Tx,
  read: (tx: Tx) => Promise<T>,
  settings: Readonly<Record<string, string>> = BOUNDED_READS,
): Promise<T> {
  const set = (tx: Tx, names: readonly string[], values: readonly string[]): Promise<unknown> =>
    tx.execute(
      sql`select set_config(s.name, s.value, true)
          from unnest(${sql.param(names)}::text[], ${sql.param(values)}::text[]) as s(name, value)`,
    );
  return db.transaction(async (tx) => {
    const before = await tx.execute<{ name: string; value: string }>(
      sql`select s.name, current_setting(s.name) as value
          from unnest(${sql.param(Object.keys(settings))}::text[]) as s(name)`,
      'objects',
    );
    await set(tx, Object.keys(settings), Object.values(settings));
    const result = await read(tx);
    // Within a caller's transaction the settings would outlive this read.
    await set(
      tx,
      before.map((row) => row.name),
      before.map((row) => row.value),
    );
    return result;
  });
}

/**
 * L-search-name-sql, offices: at most 50, best first; placeholders kept, retired offices and
 * jurisdictions left out; reads no power (D-292). Every read is bounded, because a word may be in
 * most offices (`searchNames`).
 */
export async function nameOffices(
  db: Db | Tx,
  normalized: string,
  most: SearchHits = SEARCH_HITS,
): Promise<NameOfficeRow[]> {
  const rows = await withBoundedReads(db, (tx) => searchNames(tx, normalized, most), TEXT_READS);
  return rows.map((row) => ({
    officeId: row.id,
    name: `${row.title} ${row.place}`,
    state: row.state,
    score: toNumber(row.score),
    exact: normalizeQuery(row.title) === normalized,
    guessed: row.guessed,
    holds: row.holds,
    inState: row.in_state || row.near_state,
    placed: row.placed,
    titled: row.titled,
  }));
}

/** The offices among `officeIds` whose title holds every word of the text (`NameOfficeRow.titled`). */
export async function titledOffices(
  db: Db | Tx,
  officeIds: readonly string[],
  text: string,
): Promise<string[]> {
  if (officeIds.length === 0) {
    return [];
  }
  const rows = await db.execute<{ id: string }>(
    sql`-- index: offices_pkey
select o.id from offices o
where o.id = any(${sql.param(officeIds)}::uuid[]) and ${titleWordsSql(sql`o.search`)} @@ ${typedSql(text)}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/**
 * L-search-name-sql, people: at most 20, best first; retired, merged and roster-only people left out.
 * First those whose name is the text, or, when the text has more than two words, stands whole in it
 * beside a title or a place; then by trigram similarity of the name, initials joined or apart. Of the
 * people so named with the same likeness, those who hold an office at `now` come first; then by id.
 * The statement selects `id`, `name` and `score`; the similarity threshold stays at its default (0.3).
 */
export function searchPeopleSql(normalized: string, now: Date): SQL {
  const forms = nameForms(normalized);
  const bestOf = (score: (form: string) => SQL): SQL =>
    forms.length === 1 ? score(normalized) : sql`greatest(${sql.join(forms.map(score), sql`, `)})`;
  const like = sql.join(
    forms.map((form) => sql`p.name % ${form}`),
    sql` or `,
  );
  // A name of two words that stands in a text of two is the text.
  const within =
    normalized.split(' ').length > 2
      ? sql`position(' ' in p.name) > 0
         and ${bestOf((form) => sql`word_similarity(p.name, ${form})`)} >= 1`
      : sql`false`;
  // index: people_name_trgm; officeholders_person, offices_pkey, jurisdictions_pkey for the people named
  return sql`-- L-search-name-sql, people. $1 text = normalized query
select n.id, n.name, n.score from (
  select p.id, p.name, ${bestOf((form) => sql`similarity(p.name, ${form})`)} as score,
         ${within} as within
  from people p
  where (${like}) and p.retired_at is null and p.merged_into is null and not p.roster_only   -- people_name_trgm
  offset 0   -- each likeness is worked out once
) n
order by (n.score >= 1 or n.within) desc, n.score desc,
         case when n.score >= 1 or n.within then exists (
           select from officeholders oh
           join offices o on o.id = oh.office_id
           join jurisdictions j on j.id = o.jurisdiction_id
           where oh.person_id = n.id and ${holdsNowSql('oh', 'o', 'j', now)}
           offset 0   -- asked for each of those people; without it every holding may be read into a hash
         ) else false end desc, n.id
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

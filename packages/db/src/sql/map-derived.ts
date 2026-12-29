import {
  MATCH_BANDS,
  MATCH_DAYS_AHEAD,
  MATCH_LEVEL_CODES,
  MATCH_VOTE_DAYS_AHEAD,
  localDateTimeIn,
  type TileFilterKeys,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { hasNextVotes, storedVoteStandsSql } from './next-votes.ts';
import { openOfficeIdsSql } from './open-seat.ts';
import { UNDRAWN_DISTRICT_KEY_PREFIX, UNDRAWN_OFFICE_STATE } from './tiles-layers.ts';

// The map's derived tables (D-1087): one name per district, the special districts' shapes, and the
// office counts by filter profile that the tiles carry. Each refresh writes only what changed, so a
// reader never sees an empty table and a second run writes nothing.

/** Runs one statement and returns how many rows it wrote, counted by the statement itself. */
async function written(db: Db | Tx, statement: SQL): Promise<number> {
  const rows = await db.execute<{ n: number }>(statement, 'objects');
  return rows[0]?.n ?? 0;
}

/** A district that the map can draw: live, with a boundary of its own, and not the nation's. */
function drawable(d: SQL): SQL {
  return sql`${d}.retired_at is null and ${d}.geometry_quality = 'exact'
    and not starts_with(${d}.source_key, ${UNDRAWN_DISTRICT_KEY_PREFIX}::text)`;
}

/** Whether a district is a voting precinct, by its source key. */
export function isPrecinctSql(d: SQL): SQL {
  return sql`(starts_with(${d}.source_key, 'tiger:vtd:') or starts_with(${d}.source_key, 'precinct:'))`;
}

// The kinds an office type gives a special district of its own shape.
const SPECIAL_KINDS: readonly (readonly [string, string])[] = [
  ['water-district-board', 'water'],
  ['fire-district-board', 'fire'],
  ['hospital-district-board', 'hospital'],
  ['soil-water-conservation-board', 'soil'],
  ['transit-board', 'transit'],
  ['public-power-board', 'power'],
];

/**
 * The kind of a district: what its boundary is, by the source it came from, and for a special
 * district by the board it elects. `other` where neither says.
 */
export function districtKindSql(d: SQL): SQL {
  const special = SPECIAL_KINDS.map(([type, kind]) => sql`when ${type}::text then ${kind}::text`);
  return sql`(case
    when ${isPrecinctSql(d)} then 'precinct'
    when starts_with(${d}.source_key, 'tiger:state:') then 'state'
    when starts_with(${d}.source_key, 'tiger:cd:') then 'congress'
    when starts_with(${d}.source_key, 'tiger:sldu:') then 'upper'
    when starts_with(${d}.source_key, 'tiger:sldl:') then 'lower'
    when starts_with(${d}.source_key, 'tiger:county:') then 'county'
    when starts_with(${d}.source_key, 'tiger:place:') or starts_with(${d}.source_key, 'tiger:concity:') then 'city'
    when starts_with(${d}.source_key, 'tiger:cousub:') then 'township'
    when ${d}.source_key ~ '^tiger:(unsd|elsd|scsd):' then 'school'
    when starts_with(${d}.source_key, 'ward:') then 'ward'
    when ${d}.source_key ~ '^county_union:[^:]+:.*(court|judicial)' then 'court'
    when ${d}.level = 'special' then coalesce((
      -- index: offices_district
      select case min(so.office_type_id) ${sql.join(special, sql` `)} else 'other' end
      from offices so where so.district_id = ${d}.id and so.retired_at is null), 'other')
    else 'other' end)`;
}

/**
 * The name the map writes: the district's own, without the word the Census adds to say what a place
 * legally is, and without the map-year note of a precinct. Massachusetts cities that call themselves
 * a town are listed as "Winthrop Town city"; elsewhere, as in Charles Town, the word is the name's.
 */
function labelNameSql(sourceName: SQL, kind: SQL, state: SQL): SQL {
  const name = sql`(case when ${state} = 'MA' then regexp_replace(${sourceName}, ' Town city$', '') else ${sourceName} end)`;
  return sql`(case ${kind}
    when 'city' then regexp_replace(${name}, ' (city|CDP|town|village|borough|municipality|corporation|(metro|metropolitan|consolidated|unified) government|urban county)( \\(balance\\))?$', '')
    when 'township' then regexp_replace(
      regexp_replace(${name}, ' (city|town|village|borough|plantation)$', ''),
      ' (charter )?township$', case when ${name} like '% charter township' then ' Charter Township' else ' Township' end)
    when 'precinct' then regexp_replace(${name}, ' \\([^()]*map\\)$', '')
    else ${name} end)`;
}

// An area this many pixels wide holds its name beside its pin.
const NAMED_WIDTH_PX = 110;
// A map tile is this many pixels wide on the screen.
const TILE_WIDTH_PX = 512;

/** The whole zoom nearest the one at which an area is NAMED_WIDTH_PX wide. */
function widthZoomSql(geom: SQL): SQL {
  const degrees = sql`nullif(st_xmax(${geom}) - st_xmin(${geom}), 0)`;
  return sql`round(ln(${(NAMED_WIDTH_PX * 360) / TILE_WIDTH_PX}::float8 / ${degrees}) / ln(2::float8))`;
}

/**
 * The zoom an area's name is in the tiles from: the zoom of its kind, or an earlier one where the
 * area is wide enough by then, but never before its outline is drawn.
 */
function areaMinZoomSql(kind: SQL, population: SQL, geom: SQL): SQL {
  return sql`(case
    when ${kind} in ('county', 'upper', 'lower', 'court', 'school', 'ward', 'water', 'fire', 'hospital', 'soil', 'transit', 'power', 'other')
    then greatest(
      case when ${kind} = 'county' then 5 when ${kind} in ('upper', 'lower', 'court') then 7
        when ${kind} in ('school', 'ward') then 8 else 9 end,
      least(${minZoomSql(kind, population)}, ${widthZoomSql(geom)}))
    else ${minZoomSql(kind, population)} end)::smallint`;
}

function minZoomSql(kind: SQL, population: SQL): SQL {
  return sql`(case ${kind}
    when 'state' then 3
    when 'congress' then 5
    when 'county' then case when ${population} >= 250000 then 7 else 8 end
    when 'city' then case
      when ${population} >= 500000 then 5 when ${population} >= 250000 then 6
      when ${population} >= 100000 then 7 when ${population} >= 25000 then 8
      when ${population} >= 5000 then 9 when ${population} >= 1000 then 10 else 11 end
    when 'township' then case when ${population} >= 25000 then 9 when ${population} >= 5000 then 10 else 11 end
    when 'upper' then 8
    when 'lower' then 9
    when 'court' then 8
    when 'precinct' then 13
    else 11 end)::smallint`;
}

/**
 * Rewrites district_labels: one row per drawable district with a label point. The Census lists many
 * New England and Midwestern cities twice, as a place and as a county subdivision; the subdivision
 * gives up its label where the place of the same name holds nearly all its people, and keeps its
 * full source name where the two are different governments. A city that is its own county, as in
 * Virginia, is listed as both: the county gives up its label.
 */
export async function refreshDistrictLabels(db: Db | Tx): Promise<number> {
  return written(
    db,
    sql`with base as materialized (
  -- index: none: every live district is read once per run
  select d.id, d.source_key, d.level, d.name as source_name, d.population, j.state, d.label_point, d.geom,
         ${districtKindSql(sql`d`)} as kind
  from districts d join jurisdictions j on j.id = d.jurisdiction_id
  where ${drawable(sql`d`)} and d.label_point is not null
), named as materialized (
  select b.*, ${labelNameSql(sql`b.source_name`, sql`b.kind`, sql`b.state`)} as short_name from base b
), twins as materialized (
  -- The place each subdivision shares its name and ground with.
  select distinct on (n.id) n.id, p.population
  from named n join named p on p.state = n.state and p.short_name = n.short_name
  where n.kind = 'township' and p.kind = 'city' and st_intersects(n.geom, p.label_point)
  order by n.id, p.population desc nulls last
), county_names as materialized (
  select distinct state, source_name from named where kind = 'county'
), own_counties as materialized (
  select n.id from named n
  where n.kind = 'county' and exists (
    select 1 from named p
    where p.kind = 'city' and p.state = n.state and p.source_name = n.source_name
      and st_intersects(n.geom, p.label_point))
), want as materialized (
  select n.id, n.level, n.kind, n.state,
         case when twins.id is null then n.short_name else n.source_name end as name,
         ${areaMinZoomSql(sql`n.kind`, sql`n.population`, sql`n.geom`)} as min_zoom,
         -coalesce(n.population, 0) as rank,
         st_transform(n.label_point, 3857) as point
  from named n
  left join twins on twins.id = n.id
  left join county_names c on c.state = n.state and c.source_name = n.source_name
  where (twins.id is null or coalesce(twins.population, 0) < 0.9 * coalesce(n.population, 0))
    -- A court district made of one county bears the county's name, which the county already shows.
    and not (starts_with(n.source_key, 'county_union:') and c.state is not null)
    and n.id not in (select id from own_counties)
), gone as (
  delete from district_labels l where not exists (select 1 from want w where w.id = l.district_id)
  returning 1
), put as (
  insert into district_labels (district_id, level, kind, state, name, min_zoom, rank, point)
  select id, level, kind, state, name, min_zoom, rank, point from want
  on conflict (district_id) do update set level = excluded.level, kind = excluded.kind,
    state = excluded.state, name = excluded.name, min_zoom = excluded.min_zoom,
    rank = excluded.rank, point = excluded.point
  where (district_labels.level, district_labels.kind, district_labels.state, district_labels.name,
         district_labels.min_zoom, district_labels.rank)
        is distinct from (excluded.level, excluded.kind, excluded.state, excluded.name, excluded.min_zoom, excluded.rank)
     or not st_equals(district_labels.point, excluded.point)
  returning 1
)
select ((select count(*) from gone) + (select count(*) from put))::int as n`,
  );
}

/** A place the Census names that has no government of its own. */
export type CensusPlace = {
  geoid: string;
  state: string;
  name: string;
  lng: number;
  lat: number;
  /** Null where the Census gives none. */
  population: number | null;
};

/**
 * Rewrites place_labels from `places`, in the states that have district labels; run it after
 * refreshDistrictLabels. A place gives way to a district label of its own Census code, and to a
 * city's or a township's of the same name on the same ground.
 */
export async function refreshPlaceLabels(
  db: Db | Tx,
  places: readonly CensusPlace[],
): Promise<number> {
  return written(
    db,
    sql`with given as materialized (
  select p.geoid, p.state, p.name, p.population, st_setsrid(st_makepoint(p.lng, p.lat), 4326) as at
  from jsonb_to_recordset(${JSON.stringify(places)}::jsonb)
    as p(geoid text, state text, name text, lng float8, lat float8, population int)
), named as materialized (
  -- index: none: every label is read once per run
  select l.state, d.source_key, l.kind, l.district_id,
         regexp_replace(l.name, '( Charter)? Township$', '') as name
  from district_labels l join districts d on d.id = l.district_id
), taken as materialized (
  select g.geoid from given g join named n on n.source_key = 'tiger:place:' || g.geoid
  union
  -- index: districts_pkey
  select g.geoid from given g
  join named n on n.state = g.state and n.name = g.name and n.kind in ('city', 'township')
  join districts d on d.id = n.district_id and st_intersects(d.geom, g.at)
), want as materialized (
  select g.geoid, g.state, g.name, ${minZoomSql(sql`'city'`, sql`g.population`)} as min_zoom,
         -coalesce(g.population, 0) as rank, st_transform(g.at, 3857) as point
  from given g
  where g.state in (select state from named) and g.geoid not in (select geoid from taken)
), gone as (
  delete from place_labels l where not exists (select 1 from want w where w.geoid = l.geoid)
  returning 1
), put as (
  insert into place_labels (geoid, state, name, min_zoom, rank, point)
  select geoid, state, name, min_zoom, rank, point from want
  on conflict (geoid) do update set state = excluded.state, name = excluded.name,
    min_zoom = excluded.min_zoom, rank = excluded.rank, point = excluded.point
  where (place_labels.state, place_labels.name, place_labels.min_zoom, place_labels.rank)
        is distinct from (excluded.state, excluded.name, excluded.min_zoom, excluded.rank)
     or not st_equals(place_labels.point, excluded.point)
  returning 1
)
select ((select count(*) from gone) + (select count(*) from put))::int as n`,
  );
}

/** Takes away the shapes whose district is no longer drawable; returns how many. */
export async function dropGoneSpecialShapes(db: Db | Tx): Promise<number> {
  return written(
    db,
    sql`with gone as (
  -- index: districts_pkey
  delete from special_shapes s using districts d
  where d.id = s.district_id and not (${drawable(sql`d`)} and d.level = 'special' and d.geom is not null)
  returning 1
) select count(*)::int as n from gone`,
  );
}

/** Stores up to `limit` special districts' shapes that are missing or whose boundary changed; returns how many. */
export async function refreshSpecialShapes(db: Db | Tx, limit: number): Promise<number> {
  return written(
    db,
    sql`with stale as materialized (
  -- index: districts_level, special_shapes_pkey
  select d.id from districts d
  left join special_shapes s on s.district_id = d.id
  where d.level = 'special' and ${drawable(sql`d`)} and d.geom is not null
    and (s.district_id is null or s.geom_hash is distinct from d.geom_hash)
  order by d.id limit ${limit}::int
), put as (
  insert into special_shapes (district_id, precinct, geom_hash, geom)
  select d.id, ${isPrecinctSql(sql`d`)}, d.geom_hash, st_multi(st_transform(d.geom, 3857))
  from stale join districts d on d.id = stale.id
  on conflict (district_id) do update
    set precinct = excluded.precinct, geom_hash = excluded.geom_hash, geom = excluded.geom
  returning 1
) select count(*)::int as n from put`,
  );
}

function bandSql(value: SQL, thresholds: readonly number[], cast: SQL, atMost: boolean): SQL {
  // From the last threshold, so the first that passes gives the band; a null passes none.
  const cases = thresholds
    .map((threshold, index) =>
      atMost
        ? sql`when ${value} <= ${threshold}::${cast} then ${sql.raw(String(index + 1))}`
        : sql`when ${value} >= ${threshold}::${cast} then ${sql.raw(String(index + 1))}`,
    )
    .reverse();
  return sql`(case ${sql.join(cases, sql` `)} else 0 end)`;
}

/** The filter profile of an office `o` of type `t` whose issue bits are `bits` (the keys of match-keys). */
export function profileSql(bits: SQL): SQL {
  const levels = Object.entries(MATCH_LEVEL_CODES).map(
    ([level, code]) => sql`when ${level}::text then ${code}::text`,
  );
  return sql`(case t.level ${sql.join(levels, sql` `)} end)
    || ${bandSql(sql`o.pay_annual_cents`, MATCH_BANDS.payCents, sql`bigint`, false)}
    || (case when o.fits_day_job in ('yes', 'likely') then 1 else 0 end)
    || ${bandSql(sql`o.hours_per_week`, MATCH_BANDS.hours, sql`numeric`, true)}
    || ${bandSql(sql`o.ease`, MATCH_BANDS.ease, sql`numeric`, false)}
    || '.' || to_hex(${bits})`;
}

/** The bit of each issue, by its place in the version's list. */
export function issueBitsSql(issues: readonly string[]): SQL {
  return sql`select u.id, (1 << (u.at::int - 1)) as bit
  from unnest(${sql.param(issues)}::text[]) with ordinality as u(id, at)`;
}

/** The bits of the issues of the office `o`, from the rows of issueBitsSql as `bit`. */
const OFFICE_ISSUE_BITS = sql`coalesce((select sum(bit.bit)::int from office_issues oi join bit on bit.id = oi.issue_id where oi.office_id = o.id), 0)`;

/** The day number of the office's filing deadline while it is one the keys keep apart; else 0. */
export function deadlineDaySql(today: string): SQL {
  return sql`case when o.next_filing_deadline between ${today}::date - 1 and ${today}::date + ${MATCH_DAYS_AHEAD}::int
                then o.next_filing_deadline - date '1970-01-01' else 0 end`;
}

/** The earliest date anywhere in the country, so no open deadline is left out. */
export function matchToday(now: Date): string {
  return localDateTimeIn('Pacific/Pago_Pago', now).date;
}

/** What the keys are made with: the issues in bit order, the moment, and whether the nation's offices are kept, which no district draws. */
export type MatchParams = { issues: readonly string[]; now: Date; nation?: boolean };

/** Leaves out the nation's offices, unless they are asked for. */
function drawnOnly(p: MatchParams): SQL {
  return p.nation === true ? sql`` : sql`and o.state <> ${UNDRAWN_OFFICE_STATE}::char(2)`;
}

/**
 * The filter profile and the deadline day of every live office that `where` keeps, read from the offices
 * `o` themselves: rows (profile, deadline_day).
 */
export function officeMatchesSql(p: MatchParams, where: SQL): SQL {
  // index: offices_state_rank, office_types_pkey, office_issues_pkey
  return sql`select ${profileSql(sql`x.bits`)} as profile, ${deadlineDaySql(matchToday(p.now))} as deadline_day
  from offices o
  join office_types t on t.id = o.office_type_id
  cross join lateral (
    with bit as (${issueBitsSql(p.issues)}) select ${OFFICE_ISSUE_BITS} as bits
  ) x
  where o.retired_at is null and ${where}`;
}

/**
 * The live offices whose seat a source says is open at `now`, with the filter profile and the deadline day
 * their district_office_counts row has: rows (id, district_id, profile, deadline_day). `districts` yields
 * the ids they are kept to; null keeps every one. Read from the offices themselves: they are few, and
 * no job keeps them.
 */
export function openMatchesSql(p: MatchParams, districts: SQL | null): SQL {
  // index: offices_pkey, office_types_pkey, office_issues_pkey
  return sql`select o.id, o.district_id, ${profileSql(sql`x.bits`)} as profile, ${deadlineDaySql(matchToday(p.now))} as deadline_day
  from (${openOfficeIdsSql(p.now)}) open_office
  join offices o on o.id = open_office.id and o.retired_at is null ${drawnOnly(p)}
  join office_types t on t.id = o.office_type_id
  cross join lateral (
    with bit as (${issueBitsSql(p.issues)}) select ${OFFICE_ISSUE_BITS} as bits
  ) x
  ${districts === null ? sql`` : sql`where o.district_id in (${districts})`}`;
}

/**
 * The live offices whose next vote is on one of the days the keys keep apart, at `now`, with their
 * filter profile and deadline day: rows (id, district_id, vote_day, open, profile, deadline_day), `open` 1
 * where the seat is one of the rows of openMatchesSql that `open` names, else 0. `districts` yields the
 * ids they are kept to; null keeps every one.
 */
export function voteMatchesSql(p: MatchParams, open: SQL, districts: SQL | null): SQL {
  const today = sql`${matchToday(p.now)}::date`;
  // index: office_next_votes_day, office_next_votes_pkey, elections_contest_key, offices_pkey, offices_district, office_types_pkey, office_issues_pkey
  return sql`select o.id, o.district_id, v.vote_on - date '1970-01-01' as vote_day,
         (case when o.id in (select op.id from ${open} op) then 1 else 0 end) as open,
         ${profileSql(sql`x.bits`)} as profile, ${deadlineDaySql(matchToday(p.now))} as deadline_day
  from office_next_votes v
  join offices o on o.id = v.office_id and o.retired_at is null ${drawnOnly(p)}
  join office_types t on t.id = o.office_type_id
  cross join lateral (
    with bit as (${issueBitsSql(p.issues)}) select ${OFFICE_ISSUE_BITS} as bits
  ) x
  where v.vote_on between ${today} - 1 and ${today} + ${MATCH_VOTE_DAYS_AHEAD}::int
    and ${storedVoteStandsSql(sql`v`)}
    ${districts === null ? sql`` : sql`and o.district_id in (${districts})`}`;
}

/** The text of a row of voteMatchesSql, the alias `v`, as a member of the keys. */
export function voteKeySql(v: SQL): SQL {
  return sql`${v}.vote_day || '.' || ${v}.open || '.' || ${v}.deadline_day || '.' || ${v}.profile`;
}

/**
 * Rewrites one state's district_office_counts from its live offices. `issues` gives each issue its
 * bit, and `today` (YYYY-MM-DD) the deadline days that are kept apart.
 */
export async function refreshDistrictOfficeCounts(
  db: Db | Tx,
  p: { state: string; issues: readonly string[]; today: string },
): Promise<number> {
  return written(
    db,
    sql`with bit as materialized (
  ${issueBitsSql(p.issues)}
), want as materialized (
  select q.district_id, q.profile, q.deadline_day, count(*)::int as count
  from (
    -- index: offices_state_rank, office_issues_pkey
    select o.district_id,
           ${profileSql(OFFICE_ISSUE_BITS)} as profile,
           ${deadlineDaySql(p.today)} as deadline_day
    from offices o join office_types t on t.id = o.office_type_id
    where o.state = ${p.state}::char(2) and o.retired_at is null and o.state <> ${UNDRAWN_OFFICE_STATE}::char(2)
  ) q
  group by q.district_id, q.profile, q.deadline_day
), gone as (
  -- index: jurisdictions_state, districts_jurisdiction, district_office_counts_pkey
  delete from district_office_counts c
  using districts d join jurisdictions j on j.id = d.jurisdiction_id
  where j.state = ${p.state}::char(2) and c.district_id = d.id
    and not exists (select 1 from want w where w.district_id = c.district_id
                    and w.profile = c.profile and w.deadline_day = c.deadline_day)
  returning 1
), put as (
  insert into district_office_counts (district_id, profile, deadline_day, count)
  select district_id, profile, deadline_day, count from want
  on conflict (district_id, profile, deadline_day) do update set count = excluded.count
  where district_office_counts.count <> excluded.count
  returning 1
) select ((select count(*) from gone) + (select count(*) from put))::int as n`,
  );
}

/** Every filter key the counts hold now, for the tile version made from them, the nation's offices included. */
export async function selectTileFilterKeys(
  db: Db | Tx,
  p: { issues: readonly string[]; now: Date },
): Promise<TileFilterKeys> {
  const all = { ...p, nation: true };
  const nation = officeMatchesSql(p, sql`o.state = ${UNDRAWN_OFFICE_STATE}::char(2)`);
  const rows = await db.execute<{ profile: string; day: number }>(
    // index: none: the whole table is read once per tile version
    sql`select profile, deadline_day as day from district_office_counts
        union select profile, deadline_day from (${nation}) n order by 1, 2`,
    'objects',
  );
  const open = await db.execute<{ profile: string; day: number }>(
    sql`select profile, deadline_day as day from (${openMatchesSql(all, null)}) m group by 1, 2 order by 1, 2`,
    'objects',
  );
  const votes = await db.execute<{ key: string }>(
    sql`with op as materialized (${openMatchesSql(all, null)}), vo as materialized (${voteMatchesSql(all, sql`op`, null)})
        select distinct ${voteKeySql(sql`vo`)} as key from vo order by 1`,
    'objects',
  );
  return {
    issues: [...p.issues],
    profiles: [...new Set(rows.map((row) => row.profile))],
    days: rows.filter((row) => row.day > 0).map((row) => `${String(row.day)}.${row.profile}`),
    open: open.map((row) => `${String(row.day)}.${row.profile}`),
    // With no vote day stored at all the tiles tell nothing, which is not "no vote".
    ...((await hasNextVotes(db)) ? { votes: votes.map((row) => row.key) } : {}),
  };
}

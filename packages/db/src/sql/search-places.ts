import { placeNames } from '@citizenrun/shared';
import type { NamedPlace } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { PLACE_KEY_PATTERN } from './place-overlaps.ts';

// L-search-office-sql, "A place in the text": the governments a text names, and the offices that
// decide a topic there.

/** The most governments read for one name: hundreds of townships share a few. */
const OF_ONE_NAME = 400;
/** The largest cities and school districts of a county that are looked at. */
const LARGEST_IN_COUNTY = 3;
/** The most special and school districts named after a place that are looked at. */
const NAMED_AFTER = 40;

/** The live cities, townships and counties that have a name the text may hold (`placeNames`). */
export async function namedPlaces(db: Db | Tx, normalized: string): Promise<NamedPlace[]> {
  const { names, starts } = placeNames(normalized);
  const columns = sql`j.id, j.name, j.kind, j.state::text as state, j.population`;
  const wanted = sql`j.retired_at is null and j.kind in ('city', 'township', 'county')`;
  // Each name is looked up by itself: for a list of them the planner reads the whole table.
  return db.execute<NamedPlace>(
    sql`-- index: jurisdictions_lower_name
select x.* from unnest(${sql.param(names)}::text[]) as f(name)
cross join lateral (
  select ${columns} from jurisdictions j where lower(j.name) = f.name and ${wanted} limit ${OF_ONE_NAME}
) x
union
select x.* from unnest(${sql.param(starts)}::text[]) as f(name)
cross join lateral (
  select ${columns} from jurisdictions j
  where lower(j.name) ~>=~ f.name and lower(j.name) ~<~ (f.name || '~') and ${wanted}
  limit ${OF_ONE_NAME}
) x`,
    'objects',
  );
}

/**
 * An office and the body it is a seat of: the offices of one type of one place, in one state.
 * `elsewhere`: it is not of the place the text names, where no office holds a kept power.
 */
export type OfficeOfBody = { officeId: string; body: string; elsewhere?: true };

export function bodySql(o: SQL): SQL {
  return sql`concat_ws(':', ${o}.jurisdiction_id, ${o}.office_type_id, ${o}.state)`;
}

/** The seats of one body that go before the seats of the others of its state. */
export const BODY_SEATS = 2;

/** Names that the place's own name is the start of, less those that start with another place's. */
function namedAfterSql(place: SQL): SQL {
  const bare = sql`regexp_replace(lower(${place}.name), ' (borough|city|county|municipality|parish|town|township|village)$', '')`;
  const start = sql`${bare} || ' '`;
  const words = (n: number): SQL =>
    sql`array_to_string((string_to_array(lower(a.name), ' '))[1:cardinality(string_to_array(${bare}, ' ')) + ${n}::int], ' ')`;
  return sql`(
    select a.id from (
      select a.id, a.name from jurisdictions a
      where lower(a.name) ~>=~ (${start}) and lower(a.name) ~<~ (${bare} || '!')   -- jurisdictions_lower_name
        and a.retired_at is null and a.state = ${place}.state
        and a.kind in ('school_district', 'special_district', 'coop')
      limit ${NAMED_AFTER}
    ) a
    where not exists (
      select from unnest(array[' city', ' town', ' village', ' borough', ' county']) as k(kind)
      cross join lateral (select c.id, c.kind, c.state from jurisdictions c
                          where lower(c.name) in (${words(1)} || k.kind, ${words(2)} || k.kind)
                            and c.retired_at is null limit ${OF_ONE_NAME}) c
      where c.kind in ('city', 'county') and c.id <> ${place}.jurisdiction_id and c.state = ${place}.state
    )
  )`;
}

/**
 * The offices that hold a kept power at the places (ids of jurisdictions, the largest first): of the
 * place itself and of the governments that cover it, by the power that the text matches best, the
 * place's own first; then the seats of its state whose district it is in, those of the whole state and
 * those of the nation; an office with an indirect say after them, and the third seat of a body and the
 * later ones last. The state's offices go first when the text matches a power best that they hold and
 * no office of the place does. The governments that cover a place are those whose boundary holds
 * its label point, the special and school districts named after it, and of a county its largest
 * cities. Of several places two offices each take turns.
 */
export async function powerOfficesOfPlaces(
  db: Db | Tx,
  keptPowerIds: readonly string[],
  placeIds: readonly string[],
): Promise<OfficeOfBody[]> {
  if (keptPowerIds.length === 0 || placeIds.length === 0) {
    return [];
  }
  const powers = sql`${sql.param(keptPowerIds)}::text[]`;
  const rows = await db.execute<{ id: string; body: string }>(
    sql`-- index: districts_jurisdiction, district_parts_geom, district_overlaps_pkey, jurisdictions_lower_name, offices_jurisdiction, offices_district, office_powers primary key
with place as materialized (
  select p.ord, j.id as jurisdiction_id, j.name, j.kind, j.state, d.id as district_id, d.label_point
  from unnest(${sql.param(placeIds)}::uuid[]) with ordinality as p(id, ord)
  join jurisdictions j on j.id = p.id
  left join lateral (
    select d.id, d.label_point from districts d
    where d.jurisdiction_id = j.id and d.source_key ~ ${PLACE_KEY_PATTERN}::text and d.retired_at is null
    order by d.source_key limit 1
  ) d on true
), here as materialized (
  select distinct place.ord, dp.district_id
  from place join district_parts dp on st_covers(dp.geom, place.label_point)
), over as materialized (
  select h.ord, d.id as district_id, d.jurisdiction_id, j.kind,
         case when d.source_key ~ '^(tiger:state|nation):' then 3 else 2 end as tier
  from here h join districts d on d.id = h.district_id join jurisdictions j on j.id = d.jurisdiction_id
  where d.retired_at is null and d.source_key !~ '^(tiger:vtd|precinct):'
), body as materialized (
  select place.ord, place.jurisdiction_id, 0 as tier from place
  union all
  select o.ord, o.jurisdiction_id, 1 from over o
  where o.kind not in ('state', 'nation', 'party')
  union all
  select place.ord, large.jurisdiction_id, 1
  from place cross join lateral (
    select l.jurisdiction_id from (
      select d.jurisdiction_id,
             row_number() over (partition by d.source_key ~ ${PLACE_KEY_PATTERN}::text
                                order by d.population desc nulls last, d.id) as n
      from district_overlaps v join districts d on d.id = v.district_id
      where v.place_id = place.district_id and d.level = 'local' and d.retired_at is null
        and d.source_key ~ '^tiger:'
    ) l where l.n <= ${LARGEST_IN_COUNTY}
  ) large where place.kind = 'county'
  union all
  select place.ord, named.id, 1 from place cross join lateral ${namedAfterSql(sql`place`)} named
), of_body as (
  select ord, jurisdiction_id, min(tier) as tier from body group by 1, 2
), found as (
  select b.ord, b.tier, o.id
  from of_body b join offices o on o.jurisdiction_id = b.jurisdiction_id
  where o.retired_at is null and not o.placeholder
  union all
  select v.ord, v.tier, o.id
  from over v join offices o on o.district_id = v.district_id
  where v.kind in ('state', 'nation') and o.retired_at is null and not o.placeholder
), held as (
  -- One office at a time: joined, the planner reads every office that holds a power.
  select f.id, f.ord, f.tier, p.relevance, p.indirect, p.nth
  from (select distinct on (id) id, ord, tier from found order by id, ord, tier) f
  cross join lateral (
    select op.relevance, op.relevance = 1 as indirect, array_position(${powers}, op.power_id) as nth
    from office_powers op where op.office_id = f.id and op.power_id = any(${powers})
    order by indirect, nth limit 1
  ) p
), seated as (
  select h.*, o.rank_base, ${bodySql(sql`o`)} as body, t.level = 'state' as of_state, t.level = 'federal' as federal,
         exists (select from here where here.district_id = o.district_id) as covers
  from held h join offices o on o.id = h.id join office_types t on t.id = o.office_type_id
), counted as (
  select s.*, row_number() over (partition by s.ord, s.body
                                 order by s.indirect, s.nth, s.covers desc, s.relevance desc, s.rank_base desc nulls last, s.id) as seat,
         -- The state goes first only when the text matches a power of its own best: "marijuana laws chicago".
         s.tier < 2 or (s.of_state and s.nth < coalesce(min(s.nth) filter (where s.tier < 2 and not s.indirect) over (partition by s.ord), ${keptPowerIds.length + 1}::int)
                        and s.nth = min(s.nth) over (partition by s.ord)) as leads
  from seated s
), turned as (
  select c.*, row_number() over (partition by c.ord
                                 order by c.seat > ${BODY_SEATS}, c.indirect, not c.leads, c.federal, c.nth, c.tier,
                                          c.relevance desc, c.covers desc, c.rank_base desc nulls last, c.id) as turn
  from counted c
)
select t.id, t.body
from turned t
order by t.seat > ${BODY_SEATS}, t.indirect, (t.turn - 1) / 2, t.ord, t.turn`,
    'objects',
  );
  return rows.map((row) => ({ officeId: row.id, body: row.body }));
}

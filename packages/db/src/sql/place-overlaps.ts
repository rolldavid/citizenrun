import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { UNDRAWN_DISTRICT_KEY_PREFIX } from './tiles-layers.ts';

// Which districts a resident of a county, city or township can be in (D-1087): worked out once per
// boundary by a job, because the shapes make it far too slow for a request.
//
// Boundaries from different sources never meet exactly, so a shared border leaves slivers on both
// sides. A district counts when it reaches deeper than SLIVER_DEPTH_M into the place and either one
// holds the other's label point, or they share SLIVER_SHARE of the smaller, or the shared area is
// wide enough for a circle of SLIVER_RADIUS_M.

export const SLIVER_DEPTH_M = 40;
export const SLIVER_SHARE = 0.02;
export const SLIVER_RADIUS_M = 250;

/** The places whose residents' districts are kept: counties, cities, towns and townships. */
export const PLACE_KEY_PATTERN = '^tiger:(county|place|concity|cousub):';

function isPlaceSql(d: SQL): SQL {
  return sql`${d}.source_key ~ ${PLACE_KEY_PATTERN}::text`;
}

function comparable(d: SQL): SQL {
  return sql`${d}.retired_at is null and ${d}.geometry_quality = 'exact' and ${d}.geom is not null
    and not starts_with(${d}.source_key, ${UNDRAWN_DISTRICT_KEY_PREFIX}::text)
    and not starts_with(${d}.source_key, 'tiger:state:')`;
}

function hashOf(d: SQL): SQL {
  return sql`coalesce(${d}.geom_hash, '')`;
}

/** `p` as the overlap test reads it: its Web Mercator shape, that shape drawn in by the sliver depth, and the scale of a meter there. */
function placeShapeSql(where: SQL): SQL {
  return sql`select q.id, q.geom, q.g, q.k, q.point,
         case when st_isempty(q.drawn_in) then q.g else q.drawn_in end as inner_g
  from (
    select r.*, st_buffer(r.g, -${SLIVER_DEPTH_M}::float8 * r.k) as drawn_in
    from (
      select d.id, d.geom, st_transform(d.geom, 3857) as g, d.label_point as point,
             1 / cos(radians(st_y(coalesce(d.label_point, st_pointonsurface(d.geom))))) as k
      from districts d where ${where}
    ) r
  ) q`;
}

/** Whether `x` (with its Web Mercator shape `x.g`) shares more than a sliver with the place `p`. */
const SHARES = sql`st_intersects(p.inner_g, x.g) and (
      coalesce(st_intersects(p.geom, x.point), false)
      or coalesce(st_intersects(x.geom, p.point), false)
      or (
        select st_area(i.g) >= ${SLIVER_SHARE}::float8 * least(st_area(p.g), st_area(x.g))
               or not st_isempty(st_buffer(i.g, -${SLIVER_RADIUS_M}::float8 * p.k))
        from (select st_intersection(st_makevalid(p.g), st_makevalid(x.g)) as g) i
      ))`;

/**
 * Drops what is known of districts that are gone, and, when no place has been worked out yet, marks
 * every other district as known: the places are compared with all of them anyway. When more than
 * `resetAbove` other districts changed at once (a new set of boundaries), the places are worked out
 * again instead of each changed district one by one; their present rows stay until then.
 */
export async function prepareOverlapRuns(db: Db | Tx, resetAbove: number): Promise<void> {
  await db.execute(
    // index: districts_pkey
    sql`delete from district_overlap_runs r using districts d
        where d.id = r.district_id and not (${comparable(sql`d`)})`,
  );
  await db.execute(
    // index: district_overlaps_district
    sql`delete from district_overlaps v using districts d
        where d.id = v.district_id and d.retired_at is not null`,
  );
  const [found] = await db.execute<{ places: number; changed: number }>(
    // index: none: every live district is read once per run
    sql`select count(*) filter (where ${isPlaceSql(sql`d`)} and r.district_id is not null)::int as places,
               count(*) filter (where not ${isPlaceSql(sql`d`)} and r.geom_hash is distinct from ${hashOf(sql`d`)})::int as changed
        from districts d left join district_overlap_runs r on r.district_id = d.id
        where ${comparable(sql`d`)}`,
    'objects',
  );
  if (found === undefined || (found.places > 0 && found.changed <= resetAbove)) {
    return;
  }
  await db.execute(
    sql`insert into district_overlap_runs (district_id, geom_hash)
        select d.id, ${hashOf(sql`d`)} from districts d
        where ${comparable(sql`d`)} and not ${isPlaceSql(sql`d`)}
        on conflict (district_id) do update set geom_hash = excluded.geom_hash, computed_at = now()
        where district_overlap_runs.geom_hash <> excluded.geom_hash`,
  );
  if (found.places > 0) {
    await db.execute(
      // The hash of no boundary: every place is due again, and its rows still serve.
      sql`update district_overlap_runs r set geom_hash = 'due' from districts d
          where d.id = r.district_id and ${isPlaceSql(sql`d`)}`,
    );
  }
}

/** Up to `limit` districts whose overlaps are due: counties first, then the other places, then the rest. */
export async function selectDueOverlaps(
  db: Db | Tx,
  limit: number,
): Promise<{ id: string; place: boolean }[]> {
  return db.execute<{ id: string; place: boolean }>(
    // index: district_overlap_runs_pkey
    sql`select d.id::text as id, ${isPlaceSql(sql`d`)} as place
        from districts d left join district_overlap_runs r on r.district_id = d.id
        where ${comparable(sql`d`)} and r.geom_hash is distinct from ${hashOf(sql`d`)}
        order by (case when starts_with(d.source_key, 'tiger:county:') then 0
                       when ${isPlaceSql(sql`d`)} then 1 else 2 end), d.id
        limit ${limit}::int`,
    'objects',
  );
}

/** Works out one due district's overlaps again and records its boundary, in the caller's transaction. */
export async function recomputeOverlaps(
  tx: Tx,
  due: { id: string; place: boolean },
): Promise<void> {
  const id = sql`${due.id}::uuid`;
  await tx.execute(
    // index: district_overlaps_pkey, district_overlaps_district
    sql`delete from district_overlaps where district_id = ${id} or (${due.place}::boolean and place_id = ${id})`,
  );
  if (due.place) {
    await tx.execute(
      sql`with p as materialized (${placeShapeSql(sql`d.id = ${id}`)}
), x as materialized (
  -- index: districts_geom
  select d.id, d.geom, st_transform(d.geom, 3857) as g, d.label_point as point, ${isPlaceSql(sql`d`)} as place
  from p join districts d on d.geom && p.geom
  where d.id <> p.id and ${comparable(sql`d`)}
), hit as materialized (
  select p.id as place_id, x.id, x.place from p join x on ${SHARES}
)
insert into district_overlaps (place_id, district_id)
select place_id, id from hit
union select id, place_id from hit where place
union
-- A place is wholly in its state, whose shape is too large to compare with each.
select ${id}, s.id
from districts d
join jurisdictions j on j.id = d.jurisdiction_id
join jurisdictions sj on sj.state = j.state
join districts s on s.jurisdiction_id = sj.id and starts_with(s.source_key, 'tiger:state:')
  and s.retired_at is null and s.geometry_quality = 'exact'
where d.id = ${id}
on conflict do nothing`,
    );
  } else {
    await tx.execute(
      sql`with x as materialized (
  select d.id, d.geom, st_transform(d.geom, 3857) as g, d.label_point as point
  from districts d where d.id = ${id}
), p as materialized (${placeShapeSql(
        // index: districts_geom
        sql`d.geom && (select x.geom from x) and ${isPlaceSql(sql`d`)} and ${comparable(sql`d`)}`,
      )}
)
insert into district_overlaps (place_id, district_id)
select p.id, x.id from p join x on ${SHARES}
on conflict do nothing`,
    );
  }
  await tx.execute(
    sql`insert into district_overlap_runs (district_id, geom_hash)
        select d.id, ${hashOf(sql`d`)} from districts d where d.id = ${id}
        on conflict (district_id) do update set geom_hash = excluded.geom_hash, computed_at = now()`,
  );
}

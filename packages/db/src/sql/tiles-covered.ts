import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { DistrictLevel } from './tiles-layers.ts';

// The covered tiles J-tiles.prewarm walks (D-480) and the covered states of E-TILE-06. The mask's
// covered tiles come from the covered areas' camera boxes, not from SQL.

export type TileXYRow = { x: number; y: number };

/** Tiles at zoom z whose ST_TileEnvelope intersects a district_display geometry of the level at the band, ordered by x, y. */
export async function selectCoveredDistrictTiles(
  db: Db | Tx,
  p: { z: number; level: DistrictLevel; band: 0 | 1 | 2 | 3 },
): Promise<TileXYRow[]> {
  // Every display row of the level and band counts, a retired district's too: its tile is built empty.
  return db.execute<TileXYRow>(
    sql`with w as (
  select 20037508.342789244::float8 as h, (40075016.68557849 / (2 ^ ${p.z}::int))::float8 as size,
         (2 ^ ${p.z}::int)::int - 1 as last
), r as (
  -- index: district_display_band<n> (the partial index of the band)
  select dd.geom, st_xmin(dd.geom) as x0, st_xmax(dd.geom) as x1, st_ymin(dd.geom) as y0, st_ymax(dd.geom) as y1
  from district_display dd where dd.zoom_band = ${p.band}::smallint and dd.level = ${p.level}::text
)
select distinct tx as x, ty as y
from r cross join w
cross join lateral generate_series(greatest(0, floor((r.x0 + w.h) / w.size)::int), least(w.last, floor((r.x1 + w.h) / w.size)::int)) as tx
cross join lateral generate_series(greatest(0, floor((w.h - r.y1) / w.size)::int), least(w.last, floor((w.h - r.y0) / w.size)::int)) as ty
where st_intersects(st_tileenvelope(${p.z}::int, tx, ty), r.geom)
order by x, y`,
    'objects',
  );
}

/** Tiles at zoom z holding the label_point of a district with at least one non-retired office, ordered by x, y. */
export async function selectCoveredOfficeTiles(
  db: Db | Tx,
  p: { z: number },
): Promise<TileXYRow[]> {
  return db.execute<TileXYRow>(
    sql`select distinct least((2 ^ ${p.z}::int)::int - 1, greatest(0, floor((st_x(q.p) + w.h) / w.size)::int)) as x,
                least((2 ^ ${p.z}::int)::int - 1, greatest(0, floor((w.h - st_y(q.p)) / w.size)::int)) as y
from (select st_transform(d.label_point, 3857) as p from districts d
      where d.label_point is not null
        -- index: offices_district
        and exists (select 1 from offices o where o.district_id = d.id and o.retired_at is null)) q,
     (select 20037508.342789244::float8 as h, (40075016.68557849 / (2 ^ ${p.z}::int))::float8 as size) w
order by x, y`,
    'objects',
  );
}

/** Tiles at zoom z holding a label shown at that zoom, ordered by x, y (D-1087). */
export async function selectCoveredLabelTiles(db: Db | Tx, p: { z: number }): Promise<TileXYRow[]> {
  return db.execute<TileXYRow>(
    // index: none: every label is read once per zoom
    sql`select distinct floor((st_x(l.point) + w.h) / w.size)::int as x, floor((w.h - st_y(l.point)) / w.size)::int as y
from (select point, min_zoom from district_labels union all select point, min_zoom from place_labels) l,
     (select 20037508.342789244::float8 as h, (40075016.68557849 / (2 ^ ${p.z}::int))::float8 as size) w
where l.min_zoom <= ${p.z}::int
order by x, y`,
    'objects',
  );
}

/** Tiles at zoom z that touch the box of a special district's or a precinct's shape, ordered by x, y (D-1087). */
export async function selectCoveredSpecialTiles(
  db: Db | Tx,
  p: { z: number; precinct: boolean },
): Promise<TileXYRow[]> {
  return db.execute<TileXYRow>(
    // index: none: every shape is read once per zoom
    sql`select distinct tx as x, ty as y
from special_shapes s
cross join (select 20037508.342789244::float8 as h, (40075016.68557849 / (2 ^ ${p.z}::int))::float8 as size,
                   (2 ^ ${p.z}::int)::int - 1 as last) w
cross join lateral generate_series(greatest(0, floor((st_xmin(s.geom) + w.h) / w.size)::int), least(w.last, floor((st_xmax(s.geom) + w.h) / w.size)::int)) as tx
cross join lateral generate_series(greatest(0, floor((w.h - st_ymax(s.geom)) / w.size)::int), least(w.last, floor((w.h - st_ymin(s.geom)) / w.size)::int)) as ty
where s.precinct = ${p.precinct}::boolean
order by x, y`,
    'objects',
  );
}

/** Two-letter codes of the state_rules rows with at least one non-retired office, sorted (E-TILE-06). */
export async function selectCoveredStates(db: Db | Tx): Promise<string[]> {
  const rows = await db.execute<{ state: string }>(
    // index: offices_state_rank (its partial predicate is retired_at is null)
    sql`select s.state::text as state from state_rules s
where exists (select 1 from offices o where o.state = s.state and o.retired_at is null)
order by s.state`,
    'objects',
  );
  return rows.map((row) => row.state);
}

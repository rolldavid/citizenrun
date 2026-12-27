import type { Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import {
  DISPLAY_BAND_FULL,
  insertDisplayBandFullSql,
  insertDistrictPartsSql,
} from '../sql/district-geometry.ts';
import { releaseStaging } from './staging-room.ts';

// The geometry step of PIPE-loader-geometry (D-208, D-210, D-204), after the main
// transaction has committed: one transaction per staged state, touching only the districts whose
// staged geom_hash differs from the stored one. Geometry writes no bundle_changes; a revert does
// not undo it.

export const DISPLAY_BANDS = [
  { band: 0, tolerance: 600, levels: ['federal'] },
  { band: 1, tolerance: 75, levels: ['federal', 'state', 'county'] },
  { band: 2, tolerance: 10, levels: ['federal', 'state', 'county', 'local'] },
] as const; // T-district_display; band 3 holds the display geometry unsimplified

const UNION_KEY = /^(county|sldl)_union:/;

/** The coverage partition of a district: the part of its source_key before the last colon; a county_union: or sldl_union: key is a partition of its own. */
export function displayPartition(sourceKey: string): string {
  return UNION_KEY.test(sourceKey) ? sourceKey : sourceKey.replace(/:[^:]*$/, '');
}

/** displayPartition in SQL, over the districts row `alias` (the test of L-point-lookup). */
function partitionOf(alias: string): SQL {
  const key = sql`${sql.identifier(alias)}.source_key`;
  return sql`(case when ${key} ~ '^(county|sldl)_union:' then ${key}
                   else regexp_replace(${key}, ':[^:]*$', '') end)`;
}

/**
 * A district's display geometry in EPSG:3857, made valid: ST_CoverageSimplify needs valid polygons,
 * and a self-intersecting ring in its input gives an unclosed ring in its output.
 */
const COVERAGE_INPUT = sql`st_collectionextract(st_makevalid(st_transform(d.geom, 3857)), 3)`;

/** Every level a band stores. */
const BAND_LEVELS = [...new Set(DISPLAY_BANDS.flatMap((band) => band.levels))];

/**
 * Rebuilds bands 0 to 2 for every live exact district of the given partitions of one state, with
 * ST_CoverageSimplify over EPSG:3857 windowed by partition, so shared edges stay matched (D-204).
 * A partition whose coverage has invalid edges is logged and still simplified.
 */
export async function rebuildDisplayBands(
  tx: Tx,
  state: string,
  partitions: readonly string[],
  log?: Logger,
): Promise<{ rows: number; invalidEdges: number }> {
  if (partitions.length === 0) {
    return { rows: 0, invalidEdges: 0 };
  }
  const list = sql`${sql.param([...partitions])}::text[]`;
  const p = partitionOf('d');
  // index: jurisdictions_state; districts_jurisdiction
  const invalid = await tx.execute<{ partition: string; n: number }>(
    sql`select x.partition, count(*)::int as n from (
          select ${p} as partition,
                 st_coverageinvalidedges(${COVERAGE_INPUT}, 0) over (partition by ${p}) as e
          from districts d join jurisdictions j on j.id = d.jurisdiction_id
          where j.state = ${state} and d.retired_at is null and d.geometry_quality = 'exact'
            and d.geom is not null and d.level = any(${sql.param(BAND_LEVELS)}::text[])
            and ${p} = any(${list})
        ) x
        where x.e is not null
        group by x.partition
        order by x.partition`,
    'objects',
  );
  let invalidEdges = 0;
  for (const row of invalid) {
    invalidEdges += row.n;
    log?.warn('district_display.coverage_invalid', {
      state,
      partition: row.partition,
      count: row.n,
    });
  }
  let rows = 0;
  for (const { band, tolerance, levels } of DISPLAY_BANDS) {
    const zoom = sql`${band}::smallint`;
    // index: jurisdictions_state; districts_jurisdiction; district_display_pkey
    await tx.execute(
      sql`delete from district_display dd using districts d join jurisdictions j on j.id = d.jurisdiction_id
          where dd.district_id = d.id and dd.zoom_band = ${zoom} and j.state = ${state} and ${p} = any(${list})`,
    );
    const inserted = await tx.execute<{ district_id: string }>(
      sql`insert into district_display (district_id, zoom_band, level, geom)
          select id, ${zoom}, level, g from (
            select id, level, st_multi(st_collectionextract(st_makevalid(s), 3)) as g from (
              select d.id, d.level,
                     st_coveragesimplify(${COVERAGE_INPUT}, ${tolerance}::float8) over (partition by ${p}) as s
              from districts d join jurisdictions j on j.id = d.jurisdiction_id
              where j.state = ${state} and d.retired_at is null and d.geometry_quality = 'exact'
                and d.geom is not null and d.level = any(${sql.param([...levels])}::text[])
                and ${p} = any(${list})
            ) x where s is not null
          ) y where not st_isempty(g)
          returning district_id`,
      'objects',
    );
    rows += inserted.length;
  }
  return { rows, invalidEdges };
}

/** (state, partition) pairs with live exact districts of a level a band stores and no row at all in that band. */
export async function partitionsWithoutBands(
  db: Db,
): Promise<readonly { state: string; partition: string }[]> {
  const bands = sql.join(
    DISPLAY_BANDS.map(
      ({ band, levels }) => sql`(${band}::smallint, ${sql.param([...levels])}::text[])`,
    ),
    sql`, `,
  );
  // index: district_display_pkey; districts_pkey; jurisdictions_pkey
  return db.execute<{ state: string; partition: string }>(
    sql`with b(band, levels) as (values ${bands}),
      need as (
        select distinct j.state::text as state, ${partitionOf('d')} as partition, b.band
        from districts d
        join jurisdictions j on j.id = d.jurisdiction_id
        join b on d.level = any(b.levels)
        where d.retired_at is null and d.geometry_quality = 'exact' and d.geom is not null),
      have as (
        select distinct j.state::text as state, ${partitionOf('d')} as partition, dd.zoom_band as band
        from district_display dd
        join districts d on d.id = dd.district_id
        join jurisdictions j on j.id = d.jurisdiction_id
        where dd.zoom_band < ${DISPLAY_BAND_FULL}::smallint)
      select distinct n.state, n.partition from need n
      where not exists (select 1 from have h
                        where h.state = n.state and h.partition = n.partition and h.band = n.band)
      order by 1, 2`,
    'objects',
  );
}

/**
 * Writes each staged state's changed district geometry, its lookup parts, its band 3 display row
 * and bands 0 to 2 of its partitions; then builds bands 0 to 2 for every partition that has none;
 * then, when the ZIP centroids were staged, replaces them; then empties staging.district_geometry
 * of the bundle. Returns the number of districts rewritten.
 */
export async function applyGeometry(
  db: Db,
  bundleId: string,
  states: readonly string[],
  zipStaged: boolean,
  log?: Logger,
): Promise<{ districts: number }> {
  const b = sql`${bundleId}::uuid`;
  let districts = 0;
  for (const state of states) {
    districts += await db.transaction(async (tx) => {
      await tx.execute(
        sql`create temp table geom_changed (
              id uuid primary key, level text not null, geometry_quality text not null,
              lookup_geom geometry(MultiPolygon, 4326), display_geom geometry(MultiPolygon, 4326),
              label_point geometry(Point, 4326), outline_svg text, outline_bbox double precision[],
              geom_hash text not null) on commit drop`,
      );
      // index: district_geometry_pkey; districts_source_key_key; jurisdictions_pkey
      const changed = await tx.execute<{ id: string }>(
        sql`insert into geom_changed
            select d.id, d.level, d.geometry_quality, g.lookup_geom, g.display_geom, g.label_point,
                   g.outline_svg, g.outline_bbox, g.geom_hash
            from staging.district_geometry g
            join districts d on d.source_key = g.source_key
            join jurisdictions j on j.id = d.jurisdiction_id
            where g.bundle_id = ${b} and j.state = ${state} and d.geom_hash is distinct from g.geom_hash
            returning id`,
        'objects',
      );
      if (changed.length === 0) {
        return 0;
      }
      await tx.execute(
        sql`update districts d
            set geom = c.display_geom, outline_svg = c.outline_svg, outline_bbox = c.outline_bbox,
                label_point = c.label_point, geom_hash = c.geom_hash
            from geom_changed c where d.id = c.id`,
      );
      // index: district_parts_district
      await tx.execute(
        sql`delete from district_parts where district_id in (select id from geom_changed)`,
      );
      await tx.execute(
        insertDistrictPartsSql(
          sql`select id, level, lookup_geom from geom_changed where geometry_quality = 'exact'`,
        ),
      );
      // index: district_display_pkey
      await tx.execute(
        sql`delete from district_display
            where zoom_band = ${DISPLAY_BAND_FULL} and district_id in (select id from geom_changed)`,
      );
      await tx.execute(
        insertDisplayBandFullSql(
          sql`select id, level, display_geom from geom_changed where geometry_quality = 'exact'`,
        ),
      );
      // Bands 0 to 2: each partition holding a changed exact district is simplified again whole,
      // changed and unchanged districts together (D-204).
      const partitions = await tx.execute<{ partition: string }>(
        sql`select distinct ${partitionOf('d')} as partition
            from geom_changed c join districts d on d.id = c.id
            where c.geometry_quality = 'exact'
            order by 1`,
        'objects',
      );
      await rebuildDisplayBands(
        tx,
        state,
        partitions.map((row) => row.partition),
        log,
      );
      return changed.length;
    });
  }
  // On every full load: partitions with no band rows yet (geometry loaded before the bands were
  // built) get them, one transaction per state.
  const missing = new Map<string, string[]>();
  for (const { state, partition } of await partitionsWithoutBands(db)) {
    const list = missing.get(state) ?? [];
    list.push(partition);
    missing.set(state, list);
  }
  for (const [state, partitions] of missing) {
    await db.transaction(async (tx) => {
      await rebuildDisplayBands(tx, state, partitions, log);
    });
  }
  if (zipStaged) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`delete from zip_centroids`);
      // index: bundle_rows_key
      await tx.execute(
        sql`insert into zip_centroids (zip, state, point)
            select data ->> 'zip', data ->> 'state',
                   st_setsrid(st_makepoint((data ->> 'lng')::float8, (data ->> 'lat')::float8), 4326)
            from staging.bundle_rows
            where bundle_id = ${b} and file = 'zip_centroids'`,
      );
    });
  }
  // index: district_geometry_pkey
  await db.execute(sql`delete from staging.district_geometry where bundle_id = ${b}`);
  await releaseStaging(db, 'district_geometry', log);
  return { districts };
}

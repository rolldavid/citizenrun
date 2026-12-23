import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import {
  countKey,
  issueKey,
  WEB_MERCATOR_HALF_M,
  WEB_MERCATOR_WORLD_M,
  TILE_CLUSTER_CELLS,
} from '@citizenrun/shared';
import type { LegendThresholds, MapLegend, TileMetricKey } from '@citizenrun/shared';
import type { Db, Tx } from '../client.ts';
import {
  TILE_PLACE_MIN_ZOOM,
  UNDRAWN_DISTRICT_KEY_PREFIX,
  UNDRAWN_OFFICE_STATE,
} from './tiles-layers.ts';
import type { DistrictLevel } from './tiles-layers.ts';

// L-tile-districts, L-tile-offices and L-tile-mask: the statements that build one tile. Every value
// is a bound parameter with an explicit cast, so each statement can also be prepared; the only
// identifiers built in code are the per-issue column aliases, after assertIssueIds. Geometry never
// leaves PostgreSQL except as MVT bytes.

export type TileParamsBase = { z: number; x: number; y: number };
export type DistrictTileParams = TileParamsBase & {
  level: DistrictLevel;
  band: 0 | 1 | 2 | 3;
  issues: readonly string[];
  legend: MapLegend;
};
export type OfficeTileParams = TileParamsBase & { issues: readonly string[]; legend: MapLegend };
/** `version` is the tile version whose stored union is read; `states` serve a version that has none. */
export type MaskTileParams = TileParamsBase & {
  band: 1 | 2;
  version: string;
  states: readonly string[];
};
export type MaskUnionParams = { version: string; states: readonly string[] };

// The issue-id form of the issues reference rows.
const ISSUE_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const METRIC_O: TileMetricKey = 'o';
const METRIC_E: TileMetricKey = 'e';
const METRIC_P: TileMetricKey = 'p';
const METRIC_D: TileMetricKey = 'd';

/** Throws RangeError unless every id matches the issue-id form. */
export function assertIssueIds(ids: readonly string[]): void {
  for (const id of ids) {
    if (!ISSUE_ID_PATTERN.test(id)) {
      throw new RangeError('An issue id of a tile must match the issue-id form.');
    }
  }
}

/** The L-map-legend bucket of a value: 0 to 4 by the thresholds it is at or above; null for null. */
export function legendBucketSql(value: SQL, thresholds: LegendThresholds): SQL {
  const [t1, t2, t3, t4] = thresholds;
  return sql`(case when ${value} is null then null
    when ${value} >= ${t4}::float8 then 4
    when ${value} >= ${t3}::float8 then 3
    when ${value} >= ${t2}::float8 then 2
    when ${value} >= ${t1}::float8 then 1
    else 0 end)`;
}

/** The pay band of one office (L-map-legend): 0 for kind 'none' with no figure, null for any other missing figure. */
export function payBandSql(payAnnualCents: SQL, payKind: SQL, thresholds: LegendThresholds): SQL {
  const [t1, t2, t3, t4] = thresholds;
  return sql`(case when ${payAnnualCents} is null then (case when ${payKind} = 'none' then 0 end)
    when ${payAnnualCents} >= ${t4}::bigint then 4
    when ${payAnnualCents} >= ${t3}::bigint then 3
    when ${payAnnualCents} >= ${t2}::bigint then 2
    when ${payAnnualCents} >= ${t1}::bigint then 1
    else 0 end)`;
}

/** The issue ids in issues.sort order, the per-issue keys every tile carries. */
export async function selectTileIssueIds(db: Db | Tx): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    // index: none, the 19-row reference table is read whole
    sql`select id from issues order by sort, id`,
    'objects',
  );
  return rows.map((row) => row.id);
}

function alias(name: string): SQL {
  return sql`${sql.identifier(name)}`;
}

// L-map-legend's tile Opportunity of one office and issue row (a = 0.9).
function opportunitySql(relevance: SQL, spt: SQL, ease: SQL): SQL {
  return sql`least(100, 100 * (0.9 * ${relevance} / 3.0) * ${spt}) * ${ease} / 100`;
}

function joinList(parts: readonly SQL[]): SQL {
  return sql.join([...parts], sql`, `);
}

// The four per-issue output columns, read from the aggregates of `ai`.
function perIssueOutputs(issues: readonly string[], legend: MapLegend): SQL[] {
  return issues.flatMap((issue) => [
    sql`${legendBucketSql(sql`ai.${alias(`o_raw:${issue}`)}`, legend.opportunity)} as ${alias(issueKey(METRIC_O, issue))}`,
    sql`${legendBucketSql(sql`ai.${alias(`e_raw:${issue}`)}`, legend.ease)} as ${alias(issueKey(METRIC_E, issue))}`,
    sql`ai.${alias(issueKey(METRIC_P, issue))}`,
    sql`ai.${alias(issueKey(METRIC_D, issue))}`,
  ]);
}

// The nation's district and offices are never in a tile (L-tile-districts, L-tile-offices, D-943).
function drawnDistrict(d: SQL): SQL {
  return sql`not starts_with(${d}.source_key, ${UNDRAWN_DISTRICT_KEY_PREFIX}::text)`;
}
const DRAWN_OFFICE = sql`o.state <> ${UNDRAWN_OFFICE_STATE}::char(2)`;

// ---------------------------------------------------------------------------------------------------
// L-tile-districts

/** The feature rows of one district tile: tile_id, geom (MVT space) and the properties of L-tile-districts, largest first. */
export function districtTileFeatures(p: DistrictTileParams): SQL {
  assertIssueIds(p.issues);
  const { z, x, y } = p;
  const perIssueAggregates = p.issues.flatMap((issue) => {
    const k = sql`${issue}::text`;
    return [
      sql`max(m.opp) filter (where m.issue_id = ${k}) as ${alias(`o_raw:${issue}`)}`,
      sql`max(m.ease) filter (where m.issue_id = ${k}) as ${alias(`e_raw:${issue}`)}`,
      sql`max(m.pay_band) filter (where m.issue_id = ${k}) as ${alias(issueKey(METRIC_P, issue))}`,
      sql`min(m.next_filing_deadline) filter (where m.issue_id = ${k}) - date '1970-01-01' as ${alias(issueKey(METRIC_D, issue))}`,
    ];
  });
  const outputs = [
    sql`g.tile_id`,
    sql`g.geom`,
    sql`g.id::text as district_id`,
    sql`g.name`,
    sql`coalesce(a.n, 0)::int as n`,
    sql`${legendBucketSql(sql`ai.o_all`, p.legend.opportunity)} as o`,
    sql`${legendBucketSql(sql`a.e`, p.legend.ease)} as e`,
    sql`a.p`,
    sql`a.d`,
    ...perIssueOutputs(p.issues, p.legend),
  ];
  return sql`with b as (
  select st_tileenvelope(${z}::int, ${x}::int, ${y}::int) as env,
         st_tileenvelope(${z}::int, ${x}::int, ${y}::int, margin => 64.0 / 4096) as env_m
), g as (
  -- index: district_display_band<n> (the partial GiST index of the band) for the && on dd.geom
  select d.id, d.tile_id, d.name, st_area(dd.geom) as area, st_asmvtgeom(dd.geom, b.env, 4096, 64, true) as geom
  from b
  join district_display dd on dd.zoom_band = ${p.band}::smallint and dd.level = ${p.level}::text and dd.geom && b.env_m
  join districts d on d.id = dd.district_id and d.retired_at is null and ${drawnDistrict(sql`d`)}
), o as (
  -- index: offices_district
  select o.id, o.district_id, o.placeholder, o.ease, o.next_filing_deadline,
         o.scale * o.pivot * o.term_factor as spt,
         ${payBandSql(sql`o.pay_annual_cents`, sql`o.pay_kind`, p.legend.payBandsCents)} as pay_band
  from g join offices o on o.district_id = g.id and o.retired_at is null and ${DRAWN_OFFICE}
), m as (
  -- index: the primary key of office_issues
  select o.district_id, oi.issue_id, o.ease, o.pay_band, o.next_filing_deadline,
         ${opportunitySql(sql`oi.relevance`, sql`o.spt`, sql`o.ease`)} as opp
  from o join office_issues oi on oi.office_id = o.id
  where not o.placeholder
), a as (
  select o.district_id,
         count(*) as n,
         max(o.ease) filter (where not o.placeholder) as e,
         max(o.pay_band) filter (where not o.placeholder) as p,
         min(o.next_filing_deadline) filter (where not o.placeholder) - date '1970-01-01' as d
  from o group by o.district_id
), ai as (
  select ${joinList([sql`m.district_id`, sql`max(m.opp) as o_all`, ...perIssueAggregates])}
  from m group by m.district_id
)
select ${joinList(outputs)}
from g
left join a on a.district_id = g.id
left join ai on ai.district_id = g.id
where g.geom is not null
order by g.area desc, g.tile_id`;
}

/**
 * One district tile as MVT bytes in column `mvt`, layer `districts`, feature ids `tile_id`. With no
 * feature `mvt` is null or zero bytes, and the caller answers the empty tile.
 */
export function districtTileSql(p: DistrictTileParams): SQL {
  // st_asmvt aggregates in the order of its subquery, which keeps the largest-first order.
  return sql`select st_asmvt(f, 'districts', 4096, 'geom', 'tile_id') as mvt from (${districtTileFeatures(p)}) f`;
}

// ---------------------------------------------------------------------------------------------------
// L-tile-offices

// The tile's envelope, the places of `plCte` and the offices at each (`po`): the place's own and
// those of every district that falls back through it (PB-20), then one row per office and issue
// (`pi`). `poExtra` are the columns of `pl` that `po` carries, if any.
function placeAndOfficeCtes(p: OfficeTileParams, plCte: SQL, poExtra: SQL | null): SQL {
  const extra = poExtra === null ? sql`` : sql`${poExtra}, `;
  const pay = payBandSql(sql`o.pay_annual_cents`, sql`o.pay_kind`, p.legend.payBandsCents);
  // Only a place names its one office; without the two texts offices_district holds every column.
  const names = poExtra === null ? sql`o.slug, o.title, ` : sql``;
  const officeColumns = sql`o.id as office_id, ${names}o.office_type_id, o.rank_base,
         o.placeholder, o.ease, o.next_filing_deadline, o.scale * o.pivot * o.term_factor as spt,
         ${pay} as pay_band`;
  return sql`b as (
  select st_tileenvelope(${p.z}::int, ${p.x}::int, ${p.y}::int) as env
), pl0 as (
  -- index: districts_label_point
  select d.id, d.tile_id, d.level, st_transform(d.label_point, 3857) as pt
  from b join districts d on d.label_point && st_transform(b.env, 4326)
  where d.retired_at is null and d.geometry_quality = 'exact' and ${drawnDistrict(sql`d`)}
), ${plCte}, po as (
  -- index: offices_district
  select pl.id as place_id, ${extra}${officeColumns}
  from pl join offices o on o.district_id = pl.id and o.retired_at is null and ${DRAWN_OFFICE}
  union all
  -- index: district_fallbacks_via, then offices_district
  select pl.id as place_id, ${extra}${officeColumns}
  from pl
  join district_fallbacks f on f.via_district_id = pl.id
  join offices o on o.district_id = f.district_id and o.retired_at is null and ${DRAWN_OFFICE}
), pi as (
  -- index: the primary key of office_issues
  select po.*, oi.issue_id, oi.relevance,
         ${opportunitySql(sql`oi.relevance`, sql`po.spt`, sql`po.ease`)} as opp
  from po join office_issues oi on oi.office_id = po.office_id
)`;
}

// The per-issue aggregates of `ai` over `pi`, the per-issue office count included.
function officePerIssueAggregates(issues: readonly string[]): SQL[] {
  return issues.flatMap((issue) => {
    const k = sql`${issue}::text`;
    const scored = sql`not placeholder and issue_id = ${k}`;
    return [
      sql`max(opp) filter (where ${scored}) as ${alias(`o_raw:${issue}`)}`,
      sql`max(ease) filter (where ${scored}) as ${alias(`e_raw:${issue}`)}`,
      sql`max(pay_band) filter (where ${scored}) as ${alias(issueKey(METRIC_P, issue))}`,
      sql`min(next_filing_deadline) filter (where ${scored}) - date '1970-01-01' as ${alias(issueKey(METRIC_D, issue))}`,
      sql`nullif(count(*) filter (where issue_id = ${k}), 0)::int as ${alias(countKey(issue))}`,
    ];
  });
}

// The metric outputs both office statements share: o, e, p, d, then per issue n, o, e, p, d.
function officeMetricOutputs(p: OfficeTileParams): SQL[] {
  return [
    sql`${legendBucketSql(sql`ai.o_all`, p.legend.opportunity)} as o`,
    sql`${legendBucketSql(sql`a.e_raw`, p.legend.ease)} as e`,
    sql`a.p`,
    sql`a.d`,
    ...p.issues.flatMap((issue) => [
      sql`ai.${alias(countKey(issue))}`,
      ...perIssueOutputs([issue], p.legend),
    ]),
  ];
}

// Placeholders count in `count` and `n:<issue>` and never in a metric.
const OFFICE_METRIC_AGGREGATES = sql`max(ease) filter (where not placeholder) as e_raw,
         max(pay_band) filter (where not placeholder) as p,
         min(next_filing_deadline) filter (where not placeholder) - date '1970-01-01' as d`;

// Zooms 13 and 14: one feature per place, its id the place's tile_id (D-051, D-205).
function officePlaceFeatures(p: OfficeTileParams): SQL {
  const ctes = placeAndOfficeCtes(p, sql`pl as (select * from pl0)`, null);
  const outputs = [
    sql`pl.tile_id as fid`,
    sql`st_asmvtgeom(pl.pt, b.env, 4096, 64, true) as geom`,
    sql`false as cluster`,
    sql`pl.id::text as district_id`,
    sql`pl.level`,
    sql`a.cnt as count`,
    sql`a.top_type`,
    sql`case when a.cnt = 1 then a.one_id end as office_id`,
    sql`case when a.cnt = 1 then a.one_slug end as slug`,
    sql`case when a.cnt = 1 then a.one_title end as title`,
    ...officeMetricOutputs(p),
  ];
  return sql`with ${ctes}, a as (
  select place_id,
         count(*)::int as cnt,
         ${OFFICE_METRIC_AGGREGATES},
         (array_agg(office_type_id order by rank_base desc nulls last, office_id))[1] as top_type,
         min(office_id::text) as one_id, min(slug) as one_slug, min(title) as one_title
  from po group by place_id
), ai as (
  select ${joinList([sql`place_id`, sql`max(opp) filter (where not placeholder) as o_all`, ...officePerIssueAggregates(p.issues)])}
  from pi group by place_id
)
select ${joinList(outputs)}
from pl cross join b
join a on a.place_id = pl.id
left join ai on ai.place_id = pl.id
order by pl.tile_id`;
}

// Zooms 3 to 12: one feature per cell of the global grid of 8 by 8 cells per tile (D-205, PB-21).
function officeClusterFeatures(p: OfficeTileParams): SQL {
  const cell = WEB_MERCATOR_WORLD_M / 2 ** (p.z + 3);
  const cx0 = TILE_CLUSTER_CELLS * p.x;
  const cy0 = TILE_CLUSTER_CELLS * p.y;
  const last = TILE_CLUSTER_CELLS - 1;
  // Only the cells of this tile are kept, so a place on a tile edge counts in exactly one tile.
  const plCte = sql`pl as (
  select q.* from (
    select pl0.id, st_x(pl0.pt) as px, st_y(pl0.pt) as py,
           floor((st_x(pl0.pt) + ${WEB_MERCATOR_HALF_M}::float8) / ${cell}::float8)::int as cx,
           floor((${WEB_MERCATOR_HALF_M}::float8 - st_y(pl0.pt)) / ${cell}::float8)::int as cy
    from pl0
  ) q
  where q.cx between ${cx0}::int and ${cx0 + last}::int
    and q.cy between ${cy0}::int and ${cy0 + last}::int
)`;
  const ctes = placeAndOfficeCtes(p, plCte, sql`pl.cx, pl.cy, pl.px, pl.py`);
  const outputs = [
    sql`(1125899906842624 + ${p.z}::bigint * 1099511627776 + c.cy::bigint * 1048576 + c.cx)::bigint as fid`,
    sql`st_asmvtgeom(st_setsrid(st_makepoint(c.gx, c.gy), 3857), b.env, 4096, 64, true) as geom`,
    sql`true as cluster`,
    sql`c.count`,
    sql`c.places`,
    sql`case when c.places = 1 then 13 else least(13, ${p.z}::int + 2) end as expand_zoom`,
    ...officeMetricOutputs(p),
  ];
  return sql`with ${ctes}, pc as (
  select place_id, cx, cy, px, py, count(*) as cnt from po group by place_id, cx, cy, px, py
), c as (
  select cx, cy, sum(cnt)::int as count, count(*)::int as places,
         sum(px * cnt) / sum(cnt) as gx, sum(py * cnt) / sum(cnt) as gy
  from pc group by cx, cy
), a as (
  select cx, cy, ${OFFICE_METRIC_AGGREGATES}
  from po group by cx, cy
), ai as (
  select ${joinList([sql`cx`, sql`cy`, sql`max(opp) filter (where not placeholder) as o_all`, ...officePerIssueAggregates(p.issues)])}
  from pi group by cx, cy
)
select ${joinList(outputs)}
from c cross join b
left join a using (cx, cy)
left join ai using (cx, cy)
order by fid`;
}

/** The feature rows of one office tile: fid, geom (MVT space) and the properties of L-tile-offices; places from zoom 13, cells below. */
export function officeTileFeatures(p: OfficeTileParams): SQL {
  assertIssueIds(p.issues);
  return p.z >= TILE_PLACE_MIN_ZOOM ? officePlaceFeatures(p) : officeClusterFeatures(p);
}

/**
 * One office tile as MVT bytes in column `mvt`, layer `offices`, feature ids `fid`. With no feature
 * `mvt` is null or zero bytes, and the caller answers the empty tile.
 */
export function officeTileSql(p: OfficeTileParams): SQL {
  return sql`select st_asmvt(f, 'offices', 4096, 'geom', 'fid') as mvt from (${officeTileFeatures(p)}) f`;
}

// ---------------------------------------------------------------------------------------------------
// L-tile-mask

/**
 * The one feature row of a mask tile: id 1 and the tile minus the covered states' land (MVT space),
 * or a null geom inside land. The land is the union stored for the version (D-929); a version with
 * no stored union, made before the table existed, takes the union of the tile's land as before.
 */
export function maskTileFeatures(p: MaskTileParams): SQL {
  const { z, x, y } = p;
  return sql`with b as (
  select st_tileenvelope(${z}::int, ${x}::int, ${y}::int) as env,
         st_tileenvelope(${z}::int, ${x}::int, ${y}::int, margin => 64.0 / 4096) as env_m
), stored as (
  -- index: tile_mask_unions_pkey
  select u.geom as g from tile_mask_unions u
  where u.version = ${p.version}::text and u.band = ${p.band}::smallint
), land as (
  select g from stored
  union all
  -- index: district_display_band1 / district_display_band2 for the && on dd.geom
  select st_union(dd.geom) as g
  from b
  join district_display dd on dd.zoom_band = ${p.band}::smallint and dd.level = 'state' and dd.geom && b.env_m
  join districts d on d.id = dd.district_id and d.source_key like 'tiger:state:%'
  join jurisdictions j on j.id = d.jurisdiction_id and j.state = any(${sql.param(p.states)}::text[])
  where not exists (select 1 from stored)
  having not exists (select 1 from stored)
)
select 1 as id,
       st_asmvtgeom(case when land.g is null then b.env_m else st_difference(b.env_m, land.g) end, b.env, 4096, 64, true) as geom
from b, land`;
}

/**
 * Stores, for one tile version, the union of the covered states' display geometry at each mask
 * band (D-929): null at a band with no covered state. Run again for the same version, it replaces
 * the rows.
 */
export function maskUnionFillSql(p: MaskUnionParams): SQL {
  return sql`insert into tile_mask_unions (version, band, geom)
select ${p.version}::text, mb.band,
       (
         -- index: none: every state row of the band is read once per version
         select st_multi(st_collectionextract(st_union(dd.geom), 3))
         from district_display dd
         join districts d on d.id = dd.district_id and d.source_key like 'tiger:state:%'
         join jurisdictions j on j.id = d.jurisdiction_id and j.state = any(${sql.param(p.states)}::text[])
         where dd.zoom_band = mb.band and dd.level = 'state'
       )
from unnest(array[1, 2]::smallint[]) as mb(band)
on conflict (version, band) do update set geom = excluded.geom`;
}

/**
 * One mask tile as MVT bytes in column `mvt`, layer `mask`, feature id 1 with no property. A tile
 * wholly inside covered land has no feature: `mvt` is null or zero bytes, the empty tile.
 */
export function maskTileSql(p: MaskTileParams): SQL {
  return sql`select st_asmvt(f, 'mask', 4096, 'geom', 'id') as mvt from (${maskTileFeatures(p)}) f where f.geom is not null`;
}

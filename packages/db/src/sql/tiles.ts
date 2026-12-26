import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import {
  countKey,
  issueKey,
  MATCH_COUNT_PREFIX,
  MATCH_DAY_PREFIX,
  MATCH_LEVEL_PREFIX,
  MATCH_OPEN_PREFIX,
  MATCH_VOTE_PREFIX,
  WEB_MERCATOR_HALF_M,
  WEB_MERCATOR_WORLD_M,
  TILE_CLUSTER_CELLS,
} from '@citizenrun/shared';
import type { LegendThresholds, MapLegend, TileMetricKey } from '@citizenrun/shared';
import type { Db, Tx } from '../client.ts';
import { districtKindSql, openMatchesSql, voteKeySql, voteMatchesSql } from './map-derived.ts';
import {
  districtLayer,
  STATE_CHAMBERS_MIN_ZOOM,
  TILE_LAYER_ZOOMS,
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
/** What the filter counts of a tile are made with: the issues in bit order, and the moment an open seat is judged at. */
export type TileCountParams = { issues: readonly string[]; now: Date };
export type DistrictTileParams = TileParamsBase &
  TileCountParams & {
    level: DistrictLevel;
    band: 0 | 1 | 2 | 3;
    legend: MapLegend;
  };
export type OfficeTileParams = TileParamsBase & TileCountParams & { legend: MapLegend };
/** `precinct` chooses the voting precincts, else the other special districts. */
export type SpecialTileParams = TileParamsBase & TileCountParams & { precinct: boolean };
export type StateOutlineTileParams = TileParamsBase & TileCountParams;
/** `version` is the tile version whose stored union is read; `states` serve a version that has none. */
export type MaskTileParams = TileParamsBase & {
  band: 0 | 1 | 2;
  version: string;
  states: readonly string[];
};
export type MaskUnionParams = { version: string; states: readonly string[] };

/** The ground length of one of a tile's 4096 units at zoom z. */
function tileUnitMetres(z: number): number {
  return WEB_MERCATOR_WORLD_M / 2 ** z / 4096;
}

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

/**
 * One row per group and issue of `rows` (issue_id, placeholder, opp, ease, pay_band,
 * next_filing_deadline): the issue's count and its metrics. Placeholders count and never score.
 */
function issueMetrics(rows: SQL, keys: SQL): SQL {
  return sql`select ${keys}, issue_id, count(*)::int as n,
         max(opp) filter (where not placeholder) as o,
         max(ease) filter (where not placeholder) as e,
         max(pay_band) filter (where not placeholder) as p,
         min(next_filing_deadline) filter (where not placeholder) - date '1970-01-01' as d
  from ${rows} group by ${keys}, issue_id`;
}

/**
 * One row per group of `metrics`, the rows of issueMetrics, with five columns an issue. The offices
 * are grouped by issue first because a filtered aggregate is tried on every row it reads, and a tile
 * of the whole country has some hundred of them.
 */
function issuePivot(metrics: SQL, keys: SQL, issues: readonly string[]): SQL {
  const columns = issues.flatMap((issue) => {
    const only = sql`filter (where issue_id = ${issue}::text)`;
    return [
      sql`max(o) ${only} as ${alias(`o_raw:${issue}`)}`,
      sql`max(e) ${only} as ${alias(`e_raw:${issue}`)}`,
      sql`max(p) ${only} as ${alias(issueKey(METRIC_P, issue))}`,
      sql`min(d) ${only} as ${alias(issueKey(METRIC_D, issue))}`,
      sql`max(n) ${only} as ${alias(countKey(issue))}`,
    ];
  });
  return sql`select ${joinList([keys, sql`max(o) as o_all`, ...columns])}
  from ${metrics} group by ${keys}`;
}

// The nation's district and offices are never in a tile (L-tile-districts, L-tile-offices, D-943).
function drawnDistrict(d: SQL): SQL {
  return sql`not starts_with(${d}.source_key, ${UNDRAWN_DISTRICT_KEY_PREFIX}::text)`;
}
const DRAWN_OFFICE = sql`o.state <> ${UNDRAWN_OFFICE_STATE}::char(2)`;

/**
 * The filter counts of each group as `mk (gid, st, match)`: `match` holds one key per filter profile,
 * one per level, one per deadline day and profile, one per deadline day and profile of the offices
 * whose seat is known to be open, and one per key of the offices with a next vote (match-keys), which
 * ST_AsMVT writes as plain properties. `members`
 * yields (gid, district_id); a district in it twice would count twice.
 */
function filterCountCtes(members: SQL, p: TileCountParams): SQL {
  return sql`mb as materialized (
  ${members}
), op as materialized (
  ${openMatchesSql(p, sql`select mb.district_id from mb`)}
), vo as materialized (
  ${voteMatchesSql(p, sql`op`, sql`select mb.district_id from mb`)}
), dc as materialized (
  -- index: district_office_counts_pkey
  -- offset 0: one index lookup a district. The planner expects far more districts than a tile has and
  -- would read the whole table.
  select q.gid, c.profile, c.deadline_day, sum(c.count)::int as n
  from mb q
  cross join lateral (select * from district_office_counts x where x.district_id = q.district_id offset 0) c
  group by q.gid, c.profile, c.deadline_day
), mk as (
  select k.gid, jsonb_object_agg(k.key, k.n) as match
  from (
    select gid, ${MATCH_COUNT_PREFIX}::text || profile as key, sum(n)::int as n from dc group by gid, profile
    union all
    select gid, ${MATCH_LEVEL_PREFIX}::text || left(profile, 1), sum(n)::int from dc group by gid, left(profile, 1)
    union all
    select gid, ${MATCH_DAY_PREFIX}::text || deadline_day || '.' || profile, n from dc where deadline_day > 0
    union all
    select mb.gid, ${MATCH_OPEN_PREFIX}::text || op.deadline_day || '.' || op.profile, count(*)::int
    from op join mb on mb.district_id = op.district_id group by mb.gid, op.deadline_day, op.profile
    union all
    select mb.gid, ${MATCH_VOTE_PREFIX}::text || ${voteKeySql(sql`vo`)}, count(*)::int
    from vo join mb on mb.district_id = vo.district_id
    group by mb.gid, vo.vote_day, vo.open, vo.deadline_day, vo.profile
  ) k
  group by k.gid
)`;
}

// ---------------------------------------------------------------------------------------------------
// L-tile-districts

/** The feature rows of one district tile: tile_id, geom (MVT space) and the properties of L-tile-districts, largest first. */
export function districtTileFeatures(p: DistrictTileParams): SQL {
  assertIssueIds(p.issues);
  const { z, x, y } = p;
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
    sql`g.kind`,
    sql`g.st`,
    ...p.issues.map((issue) => sql`ai.${alias(countKey(issue))}`),
    sql`mk.match`,
  ];
  // A band serves several zooms, so below its last one it holds more vertices than a tile can show:
  // thinned to one unit of the tile, which is where st_asmvtgeom rounds to. Both the area and the
  // cut read the thinned shape. The layer's last zoom is drawn at every closer zoom as well, and
  // keeps every vertex.
  const displayGeom =
    z < TILE_LAYER_ZOOMS[districtLayer(p.level)].maxzoom
      ? sql`st_simplify(dd.geom, ${tileUnitMetres(z)}::float8, true)`
      : sql`dd.geom`;
  return sql`with b as (
  select st_tileenvelope(${z}::int, ${x}::int, ${y}::int) as env,
         st_tileenvelope(${z}::int, ${x}::int, ${y}::int, margin => 64.0 / 4096) as env_m
), g as (
  -- index: district_display_band<n> (the partial GiST index of the band) for the && on dd.geom
  select d.id, d.tile_id, d.name, j.state::text as st, ${districtKindSql(sql`d`)} as kind,
         st_area(shown.geom) as area, st_asmvtgeom(shown.geom, b.env, 4096, 64, true) as geom
  from b
  join district_display dd on dd.zoom_band = ${p.band}::smallint and dd.level = ${p.level}::text and dd.geom && b.env_m
  join districts d on d.id = dd.district_id and d.retired_at is null and ${drawnDistrict(sql`d`)}
  join jurisdictions j on j.id = d.jurisdiction_id
  cross join lateral (select ${displayGeom} as geom offset 0) shown
), o as (
  -- index: offices_district
  select o.id, o.district_id, o.placeholder, o.ease, o.next_filing_deadline,
         o.scale * o.pivot * o.term_factor as spt,
         ${payBandSql(sql`o.pay_annual_cents`, sql`o.pay_kind`, p.legend.payBandsCents)} as pay_band
  from g join offices o on o.district_id = g.id and o.retired_at is null and ${DRAWN_OFFICE}
), m as (
  -- index: the primary key of office_issues
  select o.district_id, oi.issue_id, o.placeholder, o.ease, o.pay_band, o.next_filing_deadline,
         ${opportunitySql(sql`oi.relevance`, sql`o.spt`, sql`o.ease`)} as opp
  from o join office_issues oi on oi.office_id = o.id
), im as (
  ${issueMetrics(sql`m`, sql`district_id`)}
), a as (
  select o.district_id,
         count(*) as n,
         max(o.ease) filter (where not o.placeholder) as e,
         max(o.pay_band) filter (where not o.placeholder) as p,
         min(o.next_filing_deadline) filter (where not o.placeholder) - date '1970-01-01' as d
  from o group by o.district_id
), ai as (
  ${issuePivot(sql`im`, sql`district_id`, p.issues)}
), ${filterCountCtes(sql`select g.id as gid, g.id as district_id from g`, p)}
select ${joinList(outputs)}
from g
left join a on a.district_id = g.id
left join ai on ai.district_id = g.id
left join mk on mk.gid = g.id
where g.geom is not null
order by g.area desc, g.tile_id`;
}

/**
 * One district tile as MVT bytes in column `mvt`, layer `districts`, feature ids `tile_id`; below
 * STATE_CHAMBERS_MIN_ZOOM the state level is the state outlines, whatever its band. With no
 * feature `mvt` is null or zero bytes, and the caller answers the empty tile.
 */
export function districtTileSql(p: DistrictTileParams): SQL {
  // st_asmvt aggregates in the order of its subquery, which keeps the largest-first order.
  const outline = p.level === 'state' && p.z < STATE_CHAMBERS_MIN_ZOOM;
  const features = outline ? stateOutlineTileFeatures(p) : districtTileFeatures(p);
  return sql`select st_asmvt(f, 'districts', 4096, 'geom', 'tile_id') as mvt from (${features}) f`;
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

// Every district drawn at a place of `pl`: the place itself and those that fall back through it.
function placeMembersSql(gid: SQL): SQL {
  return sql`select ${gid} as gid, pl.id as district_id from pl
    union all
    -- index: district_fallbacks_via
    select ${gid}, f.district_id from pl
    cross join lateral (select x.district_id from district_fallbacks x where x.via_district_id = pl.id offset 0) f`;
}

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
    sql`(select j.state::text from districts d join jurisdictions j on j.id = d.jurisdiction_id where d.id = pl.id) as st`,
    sql`mk.match`,
  ];
  const members = placeMembersSql(sql`pl.id`);
  return sql`with ${ctes}, ${filterCountCtes(members, p)}, a as (
  select place_id,
         count(*)::int as cnt,
         ${OFFICE_METRIC_AGGREGATES},
         (array_agg(office_type_id order by rank_base desc nulls last, office_id))[1] as top_type,
         min(office_id::text) as one_id, min(slug) as one_slug, min(title) as one_title
  from po group by place_id
), im as (
  ${issueMetrics(sql`pi`, sql`place_id`)}
), ai as (
  ${issuePivot(sql`im`, sql`place_id`, p.issues)}
)
select ${joinList(outputs)}
from pl cross join b
join a on a.place_id = pl.id
left join ai on ai.place_id = pl.id
left join mk on mk.gid = pl.id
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
    sql`cs.st`,
    sql`mk.match`,
  ];
  const cellId = sql`(pl.cy::bigint * 1048576 + pl.cx)`;
  return sql`with ${ctes}, ${filterCountCtes(placeMembersSql(cellId), p)}, pc as materialized (
  select place_id, cx, cy, px, py, count(*) as cnt from po group by place_id, cx, cy, px, py
), cs as (
  -- index: districts_pkey, jurisdictions_pkey
  select pc.cx, pc.cy, case when min(j.state) = max(j.state) then min(j.state)::text end as st
  from pc join districts d on d.id = pc.place_id join jurisdictions j on j.id = d.jurisdiction_id
  group by pc.cx, pc.cy
), c as (
  select cx, cy, sum(cnt)::int as count, count(*)::int as places,
         sum(px * cnt) / sum(cnt) as gx, sum(py * cnt) / sum(cnt) as gy
  from pc group by cx, cy
), a as (
  select cx, cy, ${OFFICE_METRIC_AGGREGATES}
  from po group by cx, cy
), im as (
  ${issueMetrics(sql`pi`, sql`cx, cy`)}
), ai as (
  ${issuePivot(sql`im`, sql`cx, cy`, p.issues)}
)
select ${joinList(outputs)}
from c cross join b
left join a using (cx, cy)
left join ai using (cx, cy)
left join cs using (cx, cy)
left join mk on mk.gid = c.cy::bigint * 1048576 + c.cx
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
// The special districts and precincts with a shape of their own, and the names of every level (D-1087)

// The side in screen pixels of the smallest special district drawn before the last zoom.
const SPECIAL_MIN_PIXELS = 3;
const TILE_PIXELS = 512;
// How far a state's outline may move from its boundary, in screen pixels.
const OUTLINE_TOLERANCE_PIXELS = 0.5;

/**
 * The feature rows of a tile of shapes that were never colored by score: as a district tile's,
 * without the score keys. `shapes` yields (id, tile_id, name, st, kind, area, geom) from `b`.
 */
function unscoredFeatures(p: TileParamsBase & TileCountParams, shapes: SQL): SQL {
  assertIssueIds(p.issues);
  const perIssue = p.issues.map((issue) => {
    const k = sql`${issue}::text`;
    return sql`nullif(count(*) filter (where oi.issue_id = ${k}), 0)::int as ${alias(countKey(issue))}`;
  });
  const env = sql`st_tileenvelope(${p.z}::int, ${p.x}::int, ${p.y}::int`;
  return sql`with b as (
  select ${env}) as env, ${env}, margin => 64.0 / 4096) as env_m
), g as (
  ${shapes}
), a as (
  -- index: offices_district
  select g.id, count(*)::int as n from g
  join offices o on o.district_id = g.id and o.retired_at is null group by g.id
), ai as (
  -- index: offices_district, the primary key of office_issues
  select ${joinList([sql`g.id`, ...perIssue])}
  from g join offices o on o.district_id = g.id and o.retired_at is null
  join office_issues oi on oi.office_id = o.id group by g.id
), ${filterCountCtes(sql`select g.id as gid, g.id as district_id from g`, p)}
select ${joinList([
    sql`g.tile_id`,
    sql`g.geom`,
    sql`g.id::text as district_id`,
    sql`g.name`,
    sql`coalesce(a.n, 0) as n`,
    sql`g.kind`,
    sql`g.st`,
    ...p.issues.map((issue) => sql`ai.${alias(countKey(issue))}`),
    sql`mk.match`,
  ])}
from g
left join a on a.id = g.id
left join ai on ai.id = g.id
left join mk on mk.gid = g.id
where g.geom is not null
order by g.area desc, g.tile_id`;
}

/** The feature rows of one special-district or precinct tile. */
export function specialTileFeatures(p: SpecialTileParams): SQL {
  // A shape too small to see waits for the zoom that shows it; the last zoom draws every one.
  const side = (SPECIAL_MIN_PIXELS * WEB_MERCATOR_WORLD_M) / 2 ** p.z / TILE_PIXELS;
  const smallest = p.z >= TILE_LAYER_ZOOMS['districts-special'].maxzoom ? 0 : side * side;
  return unscoredFeatures(
    p,
    sql`-- index: special_shapes_special / special_shapes_precinct for the && on s.geom
  select d.id, d.tile_id, d.name, j.state::text as st, ${districtKindSql(sql`d`)} as kind,
         st_area(s.geom) as area, st_asmvtgeom(s.geom, b.env, 4096, 64, true) as geom
  from b
  join special_shapes s on ${p.precinct ? sql`s.precinct` : sql`not s.precinct`} and s.geom && b.env_m
    and st_area(s.geom) >= ${smallest}::float8
  join districts d on d.id = s.district_id and d.retired_at is null and ${drawnDistrict(sql`d`)}
  join jurisdictions j on j.id = d.jurisdiction_id`,
  );
}

/** One special-district tile (layer `districts`) or precinct tile (layer `precincts`) as MVT bytes in column `mvt`. */
export function specialTileSql(p: SpecialTileParams): SQL {
  const layer = p.precinct ? 'precincts' : 'districts';
  return sql`select st_asmvt(f, ${layer}::text, 4096, 'geom', 'tile_id') as mvt from (${specialTileFeatures(p)}) f`;
}

/**
 * The feature rows of one tile of state outlines, for the zooms before the legislative districts
 * (D-1095): the states alone, from the coarsest display band a state has, with detail finer than a
 * drawn line taken away.
 */
export function stateOutlineTileFeatures(p: StateOutlineTileParams): SQL {
  const tolerance = (OUTLINE_TOLERANCE_PIXELS * WEB_MERCATOR_WORLD_M) / 2 ** p.z / TILE_PIXELS;
  return unscoredFeatures(
    p,
    sql`-- index: district_display_band1 for the && on dd.geom
  select d.id, d.tile_id, d.name, j.state::text as st, 'state'::text as kind,
         st_area(dd.geom) as area,
         st_asmvtgeom(st_simplify(dd.geom, ${tolerance}::float8), b.env, 4096, 64, true) as geom
  from b
  join district_display dd on dd.zoom_band = 1 and dd.level = 'state' and dd.geom && b.env_m
  join districts d on d.id = dd.district_id and d.retired_at is null
    and starts_with(d.source_key, 'tiger:state:')
  join jurisdictions j on j.id = d.jurisdiction_id`,
  );
}

/**
 * The feature rows of one label tile: each name whose point is in the tile, once, the largest place
 * first. A place with no government of its own is a name alone: no id, no district and no level (D-1095).
 */
export function labelTileFeatures(p: TileParamsBase): SQL {
  const { z, x, y } = p;
  const size = WEB_MERCATOR_WORLD_M / 2 ** z;
  // A point on a tile's edge is in one tile only.
  const inTile = sql`floor((st_x(l.point) + ${WEB_MERCATOR_HALF_M}::float8) / ${size}::float8)::int = ${x}::int
    and floor((${WEB_MERCATOR_HALF_M}::float8 - st_y(l.point)) / ${size}::float8)::int = ${y}::int`;
  return sql`with b as (select st_tileenvelope(${z}::int, ${x}::int, ${y}::int) as env), n as (
  -- index: district_labels_point
  select d.tile_id, l.name, l.level, l.kind, l.state::text as st, l.rank,
         l.district_id::text as district_id, l.point
  from b
  join district_labels l on l.point && b.env and l.min_zoom <= ${z}::int
  join districts d on d.id = l.district_id and d.retired_at is null
  where ${inTile}
  union all
  -- index: place_labels_point
  select null, l.name, null, 'place', null, l.rank, null, l.point
  from b
  join place_labels l on l.point && b.env and l.min_zoom <= ${z}::int
  where ${inTile}
)
select n.tile_id,
       -- A map draws no label at 4096, the far edge, and the next tile does not hold this one.
       st_makepoint(least(st_x(g.at), 4095), least(st_y(g.at), 4095)) as geom,
       n.name, n.level, n.kind, n.st, n.rank, n.district_id
from b cross join n
cross join lateral (select st_asmvtgeom(n.point, b.env, 4096, 0, true) as at) g
order by n.rank, n.tile_id, n.name`;
}

/** One label tile as MVT bytes in column `mvt`, layer `labels`, feature ids `tile_id`. */
export function labelTileSql(p: TileParamsBase): SQL {
  return sql`select st_asmvt(f, 'labels', 4096, 'geom', 'tile_id') as mvt from (${labelTileFeatures(p)}) f where f.geom is not null`;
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
  join district_display dd on dd.zoom_band = ${Math.max(1, p.band)}::smallint and dd.level = 'state' and dd.geom && b.env_m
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
 * band (D-929): null at a band with no covered state. Band 0 is band 1's union thinned to one unit
 * of a zoom 4 tile, made valid again for the subtraction. Run again for the same version, it
 * replaces the rows.
 */
export function maskUnionFillSql(p: MaskUnionParams): SQL {
  return sql`insert into tile_mask_unions (version, band, geom)
with u as materialized (
  select mb.band,
         (
           -- index: none: every state row of the band is read once per version
           select st_multi(st_collectionextract(st_union(dd.geom), 3))
           from district_display dd
           join districts d on d.id = dd.district_id and d.source_key like 'tiger:state:%'
           join jurisdictions j on j.id = d.jurisdiction_id and j.state = any(${sql.param(p.states)}::text[])
           where dd.zoom_band = mb.band and dd.level = 'state'
         ) as geom
  from unnest(array[1, 2]::smallint[]) as mb(band)
)
select ${p.version}::text, u.band, u.geom from u
union all
select ${p.version}::text, 0::smallint,
       st_multi(st_collectionextract(st_makevalid(st_simplify(u.geom, ${tileUnitMetres(4)}::float8)), 3))
from u where u.band = 1
on conflict (version, band) do update set geom = excluded.geom`;
}

/**
 * One mask tile as MVT bytes in column `mvt`, layer `mask`, feature id 1 with no property. A tile
 * wholly inside covered land has no feature: `mvt` is null or zero bytes, the empty tile.
 */
export function maskTileSql(p: MaskTileParams): SQL {
  return sql`select st_asmvt(f, 'mask', 4096, 'geom', 'id') as mvt from (${maskTileFeatures(p)}) f where f.geom is not null`;
}

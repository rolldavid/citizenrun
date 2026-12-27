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
import {
  deadlineDaySql,
  districtKindSql,
  issueBitsSql,
  matchToday,
  officeMatchesSql,
  openMatchesSql,
  profileSql,
  voteKeySql,
  voteMatchesSql,
} from './map-derived.ts';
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
), ${matchCte(sql`mb.district_id`, sql`district_id`)}`;
}

/**
 * `mk (gid, match)` from the offices counted by group, profile and deadline day (`dc`), and the open
 * seats `op` and the next votes `vo` of the members `mb`, whose column `member` names the column
 * `matched` of both.
 */
function matchCte(member: SQL, matched: SQL): SQL {
  return sql`mk as (
  select k.gid, jsonb_object_agg(k.key, k.n) as match
  from (
    select gid, ${MATCH_COUNT_PREFIX}::text || profile as key, sum(n)::int as n from dc group by gid, profile
    union all
    select gid, ${MATCH_LEVEL_PREFIX}::text || left(profile, 1), sum(n)::int from dc group by gid, left(profile, 1)
    union all
    select gid, ${MATCH_DAY_PREFIX}::text || deadline_day || '.' || profile, n from dc where deadline_day > 0
    union all
    select mb.gid, ${MATCH_OPEN_PREFIX}::text || op.deadline_day || '.' || op.profile, count(*)::int
    from op join mb on ${member} = op.${matched} group by mb.gid, op.deadline_day, op.profile
    union all
    select mb.gid, ${MATCH_VOTE_PREFIX}::text || ${voteKeySql(sql`vo`)}, count(*)::int
    from vo join mb on ${member} = vo.${matched}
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

// What the metrics of an office `o` are made of; offices_district holds every column.
function scoredOfficeColumns(p: OfficeTileParams): SQL {
  return sql`o.placeholder, o.ease, o.next_filing_deadline, o.scale * o.pivot * o.term_factor as spt,
         ${payBandSql(sql`o.pay_annual_cents`, sql`o.pay_kind`, p.legend.payBandsCents)} as pay_band`;
}

// One row per office of `offices` and issue, for issueMetrics.
function officeIssuesSql(offices: SQL): SQL {
  // index: the primary key of office_issues
  return sql`select po.*, oi.issue_id, oi.relevance,
         ${opportunitySql(sql`oi.relevance`, sql`po.spt`, sql`po.ease`)} as opp
  from ${offices} po join office_issues oi on oi.office_id = po.office_id`;
}

// The tile's envelope, its places (`pl`) and the offices at each (`po`): the place's own and those of
// every district that falls back through it (PB-20), then one row per office and issue (`pi`).
function placeAndOfficeCtes(p: OfficeTileParams): SQL {
  const officeColumns = sql`o.id as office_id, o.slug, o.title, o.office_type_id, o.rank_base,
         ${scoredOfficeColumns(p)}`;
  return sql`b as (
  select st_tileenvelope(${p.z}::int, ${p.x}::int, ${p.y}::int) as env
), pl as (
  -- index: districts_label_point
  select d.id, d.tile_id, d.level, st_transform(d.label_point, 3857) as pt
  from b join districts d on d.label_point && st_transform(b.env, 4326)
  where d.retired_at is null and d.geometry_quality = 'exact' and ${drawnDistrict(sql`d`)}
), po as (
  -- index: offices_district
  select pl.id as place_id, ${officeColumns}
  from pl join offices o on o.district_id = pl.id and o.retired_at is null and ${DRAWN_OFFICE}
  union all
  -- index: district_fallbacks_via, then offices_district
  select pl.id as place_id, ${officeColumns}
  from pl
  join district_fallbacks f on f.via_district_id = pl.id
  join offices o on o.district_id = f.district_id and o.retired_at is null and ${DRAWN_OFFICE}
), pi as (
  ${officeIssuesSql(sql`po`)}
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
  const ctes = placeAndOfficeCtes(p);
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

// Zooms 3 to 12: the numbers (D-1158). Each stands for one place and is the total that the place's own
// list shows (placeOfficeCounts): a state while the country is in view, a county while a state is,
// closer the cities, townships and other districts. Each kind starts where its ground is first drawn
// (TILE_LAYER_ZOOMS), and one that nothing closer stands in for stays.

/** The counties take over from the states at this zoom, and the smaller places from the counties at the next one. */
export const COUNTY_NUMBERS_MIN_ZOOM = 5;
export const PLACE_NUMBERS_MIN_ZOOM = 8;

/**
 * How many cells a side a tile is cut into, each with room for one number: a cell is 64 pixels wide, and
 * 32 at the first zoom of the counties, whose numbers are small. Null at the other zooms of the counties
 * and states, which all have theirs.
 */
export function numberCellsAt(z: number): number | null {
  if (z >= PLACE_NUMBERS_MIN_ZOOM) {
    return TILE_CLUSTER_CELLS;
  }
  return z === COUNTY_NUMBERS_MIN_ZOOM ? 2 * TILE_CLUSTER_CELLS : null;
}

// The id of a number: above every tile_id, so never a pin's, and its own at each zoom.
const NUMBER_ID_BASE = 1125899906842624; // 2^50
const NUMBER_ID_PER_ZOOM = 1099511627776; // 2^40

const STATE_KEY_PREFIX = 'tiger:state:';
const COUNTY_KEY_PREFIX = 'tiger:county:';
const CITY_KEY_PATTERN = '^tiger:(place|concity|cousub):';

function isStateSql(d: SQL): SQL {
  return sql`starts_with(${d}.source_key, ${STATE_KEY_PREFIX}::text)`;
}
function isCountySql(d: SQL): SQL {
  return sql`starts_with(${d}.source_key, ${COUNTY_KEY_PREFIX}::text)`;
}
function isCitySql(d: SQL): SQL {
  return sql`${d}.source_key ~ ${CITY_KEY_PATTERN}::text`;
}

// offset 0 in the tests below: one index lookup a district. Without it the planner answers them from a
// hash of the whole table, once a tile.

/** Whether offices are held at the district: its own, or those of a district drawn through it. */
function holdsOfficesSql(d: SQL): SQL {
  // index: offices_district, district_fallbacks_via
  return sql`(exists (select 1 from offices o where o.district_id = ${d}.id and o.retired_at is null and ${DRAWN_OFFICE} offset 0)
      or exists (select 1 from district_fallbacks f join offices o on o.district_id = f.district_id
                 where f.via_district_id = ${d}.id and o.retired_at is null and ${DRAWN_OFFICE} offset 0))`;
}

/** Which districts `d` have a number at zoom z. */
function numberedSql(z: number): SQL {
  if (z < COUNTY_NUMBERS_MIN_ZOOM) {
    return isStateSql(sql`d`);
  }
  if (z < PLACE_NUMBERS_MIN_ZOOM) {
    // A city in no county has its own number, so nothing of a state with no county is lost either. What
    // overlaps a city whose overlaps are not worked out yet is not known, so it is not taken for one.
    return sql`(case when ${isCountySql(sql`d`)} then true
    -- index: district_overlaps_district, districts_pkey, district_overlap_runs_pkey
    when ${isCitySql(sql`d`)} then not exists (
      select 1 from district_overlaps v join districts c on c.id = v.place_id
      where v.district_id = d.id and c.retired_at is null and ${isCountySql(sql`c`)} offset 0)
      and exists (select 1 from district_overlap_runs r where r.district_id = d.id offset 0)
    else false end)`;
  }
  // A county with no city or township that holds offices keeps its number.
  return sql`(case when ${isStateSql(sql`d`)} then false
    -- index: district_overlaps_pkey, districts_pkey
    when ${isCountySql(sql`d`)} then not exists (
      select 1 from district_overlaps v join districts c on c.id = v.district_id
      where v.place_id = d.id and c.retired_at is null and ${isCitySql(sql`c`)} and ${holdsOfficesSql(sql`c`)} offset 0)
    else ${holdsOfficesSql(sql`d`)} end)`;
}

/** `pl`: the places with a number whose label point is in the tile, a point on its edge in one tile only. */
function numberedPlacesCte(p: OfficeTileParams): SQL {
  const size = WEB_MERCATOR_WORLD_M / 2 ** p.z;
  const cell = size / (numberCellsAt(p.z) ?? 1);
  return sql`pl as materialized (
  select q.*, floor((st_x(q.pt) + ${WEB_MERCATOR_HALF_M}::float8) / ${cell}::float8)::int as cx,
         floor((${WEB_MERCATOR_HALF_M}::float8 - st_y(q.pt)) / ${cell}::float8)::int as cy
  from (
    -- index: districts_label_point, jurisdictions_pkey
    -- The tests are written as cases: the planner takes half the rows for one, and one row in a tile
    -- for the plain comparisons, which makes it join everything that follows row by row.
    select d.id, d.tile_id, j.state, (${isCitySql(sql`d`)} or ${isCountySql(sql`d`)}) as town, st_transform(d.label_point, 3857) as pt
    from districts d join jurisdictions j on j.id = d.jurisdiction_id
    where d.label_point && st_transform(st_tileenvelope(${p.z}::int, ${p.x}::int, ${p.y}::int, margin => 1.0 / 4096), 4326)
      and d.retired_at is null and d.geometry_quality = 'exact' and ${drawnDistrict(sql`d`)}
      and ${numberedSql(p.z)}
  ) q
  where case when floor((st_x(q.pt) + ${WEB_MERCATOR_HALF_M}::float8) / ${size}::float8)::int = ${p.x}::int
    and floor((${WEB_MERCATOR_HALF_M}::float8 - st_y(q.pt)) / ${size}::float8)::int = ${p.y}::int then true else false end
)`;
}

/**
 * The totals of states: the offices of the state and the nation's, without placeholders. Yields
 * `a (gid, count, places, metrics)`, `im (gid, issue_id, metrics)` and `mk (gid, match)`.
 */
function stateTotalCtes(p: OfficeTileParams): SQL {
  const match = { ...p, nation: true };
  return sql`mb as materialized (
  -- index: offices_state_rank
  select pl.id as gid, o.id as office_id, o.district_id, o.office_type_id, o.pay_annual_cents,
         o.fits_day_job, o.hours_per_week, ${scoredOfficeColumns(p)}
  from pl cross join lateral (values (pl.state), (${UNDRAWN_OFFICE_STATE}::char(2))) s(state)
  join offices o on o.state = s.state and o.retired_at is null and not o.placeholder
), a as (
  select mb.gid, count(*)::int as count,
         (count(distinct mb.district_id) filter (where d.geometry_quality = 'exact' and ${drawnDistrict(sql`d`)}))::int as places,
         ${OFFICE_METRIC_AGGREGATES}
  from mb join districts d on d.id = mb.district_id group by mb.gid
), pi as materialized (
  ${officeIssuesSql(sql`mb`)}
), im as (
  ${issueMetrics(sql`pi`, sql`gid`)}
), bits as materialized (
  -- The nation's offices are in every state's rows, with the same issues in each.
  select pi.gid, pi.office_id, sum(bit.bit)::int as bits
  from pi join (${issueBitsSql(p.issues)}) bit on bit.id = pi.issue_id group by pi.gid, pi.office_id
), op as materialized (
  ${openMatchesSql(match, null)}
), vo as materialized (
  ${voteMatchesSql(match, sql`op`, null)}
), dc as materialized (
  -- index: office_types_pkey
  select o.gid, ${profileSql(sql`coalesce(b.bits, 0)`)} as profile,
         ${deadlineDaySql(matchToday(p.now))} as deadline_day, count(*)::int as n
  from mb o join office_types t on t.id = o.office_type_id
  left join bits b on b.gid = o.gid and b.office_id = o.office_id
  group by 1, 2, 3
), ${matchCte(sql`mb.office_id`, sql`id`)}`;
}

/**
 * The totals of every other place, as stateTotalCtes yields them: the offices of the districts that
 * cover some or all of it (placeDistrictsSql). Of the places in one cell of numberCellsAt, only one
 * has its number and the others wait for a closer zoom: a city, township or county (`town`) before any
 * other district, then the one with the largest total.
 */
function placeTotalCtes(p: OfficeTileParams): SQL {
  const shared = numberCellsAt(p.z) !== null;
  const match = { ...p, nation: true };
  // offset 0: one index lookup a place or district, as in filterCountCtes.
  return sql`inside as materialized (
  select pl.id as gid, pl.id as district_id from pl
  union all
  -- index: district_overlaps_pkey
  select pl.id, v.district_id from pl
  cross join lateral (select x.district_id from district_overlaps x where x.place_id = pl.id offset 0) v
), ca as materialized (
  -- One row a place and district, so an office is counted once. own: the district is drawn itself.
  select q.gid, q.district_id, bool_or(q.own) as own
  from (
    select i.gid, i.district_id, true as own from inside i
    union all
    -- index: district_fallbacks_via
    select i.gid, f.district_id, false from inside i
    cross join lateral (select x.district_id from district_fallbacks x where x.via_district_id = i.district_id offset 0) f
    union all
    -- index: offices_state_rank
    select pl.id, n.district_id, false from pl
    cross join offices n where n.state = ${UNDRAWN_OFFICE_STATE}::char(2) and n.retired_at is null
  ) q group by q.gid, q.district_id
), dn as materialized (
  -- index: offices_district
  select q.district_id, c.n from (select distinct ca.district_id from ca) q
  cross join lateral (
    select count(*)::int as n from offices o where o.district_id = q.district_id and o.retired_at is null
  ) c where c.n > 0
), tot as materialized (
  select ca.gid, sum(dn.n)::int as count, (count(*) filter (where ca.own))::int as places
  from ca join dn on dn.district_id = ca.district_id group by ca.gid
), win as materialized (
  select ${shared ? sql`distinct on (pl.cx, pl.cy)` : sql``} pl.id, tot.count, tot.places
  from pl join tot on tot.gid = pl.id
  ${shared ? sql`order by pl.cx, pl.cy, pl.town desc, tot.count desc, pl.tile_id` : sql``}
), mb as materialized (
  select ca.gid, ca.district_id from ca
  join win on win.id = ca.gid join dn on dn.district_id = ca.district_id
), po as materialized (
  -- index: offices_district
  select q.district_id, o.* from (select distinct mb.district_id from mb) q
  cross join lateral (
    select o.id as office_id, ${scoredOfficeColumns(p)}
    from offices o where o.district_id = q.district_id and o.retired_at is null offset 0
  ) o
), da as materialized (
  select district_id, ${OFFICE_METRIC_AGGREGATES} from po group by district_id
), a as (
  select win.id as gid, win.count, win.places, m.e_raw, m.p, m.d
  from win join (
    select mb.gid, max(da.e_raw) as e_raw, max(da.p) as p, min(da.d) as d
    from mb join da on da.district_id = mb.district_id group by mb.gid
  ) m on m.gid = win.id
), pi as (
  ${officeIssuesSql(sql`po`)}
), di as materialized (
  ${issueMetrics(sql`pi`, sql`district_id`)}
), im as (
  select mb.gid, di.issue_id, sum(di.n)::int as n, max(di.o) as o, max(di.e) as e, max(di.p) as p, min(di.d) as d
  from mb join di on di.district_id = mb.district_id group by mb.gid, di.issue_id
), op as materialized (
  ${openMatchesSql(match, null)}
), vo as materialized (
  ${voteMatchesSql(match, sql`op`, sql`select mb.district_id from mb`)}
), dc as materialized (
  select q.gid, q.profile, q.deadline_day, sum(q.n)::int as n
  from (
    -- index: district_office_counts_pkey
    select mb.gid, c.profile, c.deadline_day, c.count as n
    from mb cross join lateral (select * from district_office_counts x where x.district_id = mb.district_id offset 0) c
    union all
    select win.id, u.profile, u.deadline_day, 1
    from win cross join (${officeMatchesSql(match, sql`o.state = ${UNDRAWN_OFFICE_STATE}::char(2)`)}) u
  ) q group by q.gid, q.profile, q.deadline_day
), ${matchCte(sql`mb.district_id`, sql`district_id`)}`;
}

/** The zoom that shows what is inside a number's place: the next kind of number, or the pins. */
function expandZoomSql(z: number, d: SQL): SQL {
  if (z < COUNTY_NUMBERS_MIN_ZOOM) {
    return sql`${COUNTY_NUMBERS_MIN_ZOOM}::int`;
  }
  return z < PLACE_NUMBERS_MIN_ZOOM
    ? sql`(case when ${isCitySql(d)} then ${TILE_PLACE_MIN_ZOOM}::int else ${PLACE_NUMBERS_MIN_ZOOM}::int end)`
    : sql`${TILE_PLACE_MIN_ZOOM}::int`;
}

function officeNumberFeatures(p: OfficeTileParams): SQL {
  const totals = p.z < COUNTY_NUMBERS_MIN_ZOOM ? stateTotalCtes(p) : placeTotalCtes(p);
  const outputs = [
    sql`(${NUMBER_ID_BASE}::bigint + ${p.z}::bigint * ${NUMBER_ID_PER_ZOOM}::bigint + pl.tile_id)::bigint as fid`,
    // A map draws no number at 4096, the far edge, and the next tile does not hold this one.
    sql`st_makepoint(least(st_x(g.at), 4095), least(st_y(g.at), 4095)) as geom`,
    sql`true as cluster`,
    sql`pl.id::text as district_id`,
    sql`d.name`,
    sql`d.level`,
    sql`${districtKindSql(sql`d`)} as kind`,
    sql`a.count`,
    sql`a.places`,
    sql`${expandZoomSql(p.z, sql`d`)} as expand_zoom`,
    ...officeMetricOutputs(p),
    sql`pl.state::text as st`,
    sql`mk.match`,
  ];
  return sql`with ${numberedPlacesCte(p)}, ${totals}, ai as (
  ${issuePivot(sql`im`, sql`gid`, p.issues)}
)
select ${joinList(outputs)}
from pl
join a on a.gid = pl.id
join districts d on d.id = pl.id
cross join lateral (
  select st_asmvtgeom(pl.pt, st_tileenvelope(${p.z}::int, ${p.x}::int, ${p.y}::int), 4096, 64, true) as at
) g
left join ai on ai.gid = pl.id
left join mk on mk.gid = pl.id
order by fid`;
}

/** The feature rows of one office tile: fid, geom (MVT space) and the properties of L-tile-offices; the pins of places from zoom 13, their numbers below. */
export function officeTileFeatures(p: OfficeTileParams): SQL {
  assertIssueIds(p.issues);
  return p.z >= TILE_PLACE_MIN_ZOOM ? officePlaceFeatures(p) : officeNumberFeatures(p);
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

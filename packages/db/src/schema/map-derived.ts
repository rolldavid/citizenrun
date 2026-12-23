import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { geometry } from '../types.ts';
import { districts } from './geo.ts';

// What the map and the offices of a place are read from, made from the districts and offices by a
// job after a load. Every row can be made again, so nothing here is a record of its own.

const point3857 = geometry('Point', 3857);
const multiPolygon3857 = geometry('MultiPolygon', 3857);

/** The one name the map draws for a district with a boundary, at its label point. */
export const districtLabels = pgTable(
  'district_labels',
  {
    districtId: uuid('district_id').primaryKey(),
    level: text('level').notNull(),
    kind: text('kind').notNull(),
    state: char('state', { length: 2 }).notNull(),
    name: text('name').notNull(),
    minZoom: smallint('min_zoom').notNull(),
    /** Smaller wins where two names collide. */
    rank: integer('rank').notNull(),
    point: point3857('point').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'district_labels_district_id_fkey',
      columns: [table.districtId],
      foreignColumns: [districts.id],
    }).onDelete('cascade'),
    check(
      'district_labels_level_check',
      sql`${table.level} in ('local', 'county', 'state', 'federal', 'special')`,
    ),
    check('district_labels_min_zoom_check', sql`${table.minZoom} between 0 and 22`),
    index('district_labels_point').using('gist', table.point),
  ],
);

export type DistrictLabelRow = typeof districtLabels.$inferSelect;

/** The name of a place the Census lists that has no government: a name alone, tied to no district (D-1095). */
export const placeLabels = pgTable(
  'place_labels',
  {
    geoid: text('geoid').primaryKey(),
    state: char('state', { length: 2 }).notNull(),
    name: text('name').notNull(),
    minZoom: smallint('min_zoom').notNull(),
    /** Smaller wins where two names collide. */
    rank: integer('rank').notNull(),
    point: point3857('point').notNull(),
  },
  (table) => [
    check('place_labels_min_zoom_check', sql`${table.minZoom} between 0 and 22`),
    index('place_labels_point').using('gist', table.point),
  ],
);

export type PlaceLabelRow = typeof placeLabels.$inferSelect;

/** The Web Mercator shape of a special district or a voting precinct that has one of its own. */
export const specialShapes = pgTable(
  'special_shapes',
  {
    districtId: uuid('district_id').primaryKey(),
    precinct: boolean('precinct').notNull(),
    /** `districts.geom_hash` when the shape was made. */
    geomHash: text('geom_hash'),
    geom: multiPolygon3857('geom').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'special_shapes_district_id_fkey',
      columns: [table.districtId],
      foreignColumns: [districts.id],
    }).onDelete('cascade'),
    index('special_shapes_special')
      .using('gist', table.geom)
      .where(sql`not ${table.precinct}`),
    index('special_shapes_precinct')
      .using('gist', table.geom)
      .where(sql`${table.precinct}`),
  ],
);

export type SpecialShapeRow = typeof specialShapes.$inferSelect;

/** How many live offices of a district share one filter profile (`profile`) and one deadline day. */
export const districtOfficeCounts = pgTable(
  'district_office_counts',
  {
    districtId: uuid('district_id').notNull(),
    profile: text('profile').notNull(),
    /** Days since 1970-01-01 of a deadline near the build; 0 for any other or none. */
    deadlineDay: integer('deadline_day').notNull(),
    count: integer('count').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'district_office_counts_pkey',
      columns: [table.districtId, table.profile, table.deadlineDay],
    }),
    foreignKey({
      name: 'district_office_counts_district_id_fkey',
      columns: [table.districtId],
      foreignColumns: [districts.id],
    }).onDelete('cascade'),
    check('district_office_counts_count_check', sql`${table.count} > 0`),
  ],
);

export type DistrictOfficeCountRow = typeof districtOfficeCounts.$inferSelect;

/** Every district with a boundary that shares more than a border sliver with a county, city or township. */
export const districtOverlaps = pgTable(
  'district_overlaps',
  {
    placeId: uuid('place_id').notNull(),
    districtId: uuid('district_id').notNull(),
  },
  (table) => [
    primaryKey({ name: 'district_overlaps_pkey', columns: [table.placeId, table.districtId] }),
    foreignKey({
      name: 'district_overlaps_place_id_fkey',
      columns: [table.placeId],
      foreignColumns: [districts.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'district_overlaps_district_id_fkey',
      columns: [table.districtId],
      foreignColumns: [districts.id],
    }).onDelete('cascade'),
    index('district_overlaps_district').on(table.districtId),
  ],
);

export type DistrictOverlapRow = typeof districtOverlaps.$inferSelect;

/** The boundary each district's overlaps were last worked out for. */
export const districtOverlapRuns = pgTable(
  'district_overlap_runs',
  {
    districtId: uuid('district_id').primaryKey(),
    geomHash: text('geom_hash').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'district_overlap_runs_district_id_fkey',
      columns: [table.districtId],
      foreignColumns: [districts.id],
    }).onDelete('cascade'),
  ],
);

export type DistrictOverlapRunRow = typeof districtOverlapRuns.$inferSelect;

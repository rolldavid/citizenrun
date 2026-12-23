import { districtKindSql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { DistrictRef, MapPlace } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// A district chosen on the map as a place (D-1087).

export type Place = {
  id: string;
  district: DistrictRef;
  kind: MapPlace['kind'];
  state: string;
  /** Whether the districts that overlap it are worked out; a state needs none. */
  complete: boolean;
};

type PlaceRow = Omit<DistrictRef, 'id'> & {
  id: string;
  kind: string;
  state: string;
  worked: boolean;
};

const PLACE_KINDS = ['state', 'county', 'city', 'township'] as const;

function kindOf(kind: string): MapPlace['kind'] {
  return PLACE_KINDS.find((each) => each === kind) ?? 'other';
}

/** The live district with this id, as a place; null for an unknown or retired one. */
export async function readPlace(db: Db, id: string): Promise<Place | null> {
  const [row] = await db.execute<PlaceRow>(
    // index: districts_pkey, jurisdictions_pkey, district_overlap_runs_pkey
    sql`select d.id::text as id, d.tile_id::float8 as "tileId", d.name, d.level,
               d.geometry_quality as "geometryQuality", ${districtKindSql(sql`d`)} as kind,
               j.state::text as state,
               exists (select 1 from district_overlap_runs r where r.district_id = d.id) as worked
        from districts d join jurisdictions j on j.id = d.jurisdiction_id
        where d.id = ${id}::uuid and d.retired_at is null`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  const kind = kindOf(row.kind);
  return {
    id: row.id,
    district: {
      id: row.id,
      tileId: row.tileId,
      name: row.name,
      level: row.level,
      geometryQuality: row.geometryQuality,
    },
    kind,
    state: row.state,
    complete: kind === 'state' || (kind !== 'other' && row.worked),
  };
}

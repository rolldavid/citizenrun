import { asc, sql } from 'drizzle-orm';
import type { LngLat, LngLatBounds } from '@citizenrun/shared';
import type { Db } from '../client.ts';
import type { NewOfficeRow } from '../schema/civic.ts';
import { officeTypes } from '../schema/reference.ts';
import { insertOffice, setOfficeIssues } from './factories/civic.ts';
import type { OfficeIssuePick } from './factories/civic.ts';
import { insertDistrict, insertDistrictFallback, insertJurisdiction } from './factories/geo.ts';

// The hand-built world every tile test reads: six exact districts on the plains of a fixture
// state, one special district that falls back to the county, and seven offices whose tile values
// are worked by hand. Every name starts with "Fixture" and every state is ZZ.

/** The date the world's day numbers are counted from: day number 20882. */
export const TILE_WORLD_TODAY = '2027-03-05';

export type TileWorldDistrictKey =
  'federal' | 'state' | 'county' | 'township' | 'city' | 'village' | 'special';
export type TileWorldOfficeKey =
  'federal' | 'county' | 'special' | 'city' | 'township' | 'village' | 'retired';
type TileWorldPlaceKey = 'federal' | 'county' | 'township' | 'city' | 'village';
type ExactKey = Exclude<TileWorldDistrictKey, 'special'>;

export type TileWorld = {
  districts: Record<TileWorldDistrictKey, { id: string; tileId: number }>;
  offices: Record<TileWorldOfficeKey, { id: string; slug: string; officeTypeId: string }>;
  labelPoints: Record<TileWorldPlaceKey, LngLat>;
};

/** The display box `[w, s, e, n]` of each exact district of the world. */
export const TILE_WORLD_BOXES: Readonly<Record<ExactKey, LngLatBounds>> = {
  federal: [-101.0, 38.5, -97.5, 41.5],
  state: [-100.5, 39.5, -98.5, 40.9],
  county: [-100.0, 40.0, -99.0, 41.0],
  township: [-99.95, 40.05, -99.45, 40.45],
  city: [-99.8, 40.2, -99.7, 40.3],
  village: [-99.3, 40.6, -99.2, 40.7],
};

const LABEL_POINTS: Readonly<Record<ExactKey, LngLat>> = {
  federal: [-98.0, 39.0],
  state: [-98.75, 39.75],
  county: [-99.5, 40.5],
  township: [-99.55, 40.4],
  city: [-99.75, 40.25],
  village: [-99.25, 40.65],
};

// The district_display bands each level is stored in (T-district_display).
const BANDS: Readonly<Record<ExactKey, readonly number[]>> = {
  federal: [0, 1, 2, 3],
  state: [1, 2, 3],
  county: [1, 2, 3],
  township: [2, 3],
  city: [2, 3],
  village: [2, 3],
};

const LEVELS: Readonly<Record<ExactKey, 'federal' | 'state' | 'county' | 'local'>> = {
  federal: 'federal',
  state: 'state',
  county: 'county',
  township: 'local',
  city: 'local',
  village: 'local',
};

const OFFICE_ORDER: readonly TileWorldOfficeKey[] = [
  'federal',
  'county',
  'special',
  'city',
  'township',
  'village',
  'retired',
];

type OfficeSpec = {
  district: TileWorldDistrictKey;
  columns: Partial<NewOfficeRow>;
  issues: readonly OfficeIssuePick[];
};

const OFFICES: Readonly<Record<TileWorldOfficeKey, OfficeSpec>> = {
  federal: {
    district: 'federal',
    columns: {
      ease: '40',
      scale: '1',
      pivot: '0.5',
      termFactor: '1',
      payAnnualCents: 17_400_000,
      payKind: 'salary',
      nextFilingDeadline: '2027-06-01',
      rankBase: '0.4',
    },
    issues: [{ issueId: 'climate', relevance: 2 }],
  },
  county: {
    district: 'county',
    columns: {
      ease: '20',
      scale: '1',
      pivot: '0.5',
      termFactor: '1',
      payAnnualCents: null,
      payKind: 'none',
      nextFilingDeadline: '2027-04-01',
      rankBase: '0.3',
    },
    issues: [{ issueId: 'rent-housing', relevance: 2 }],
  },
  special: {
    district: 'special',
    columns: {
      ease: '85',
      scale: '1',
      pivot: '0.2',
      termFactor: '1',
      payAnnualCents: 999_999,
      payKind: 'salary',
      nextFilingDeadline: null,
      rankBase: '0.9',
    },
    issues: [{ issueId: 'climate', relevance: 3 }],
  },
  city: {
    district: 'city',
    columns: {
      ease: '60',
      scale: '1',
      pivot: '0.9',
      termFactor: '1',
      payAnnualCents: 4_000_000,
      payKind: 'salary',
      nextFilingDeadline: '2027-03-05',
      rankBase: '0.8',
    },
    issues: [
      { issueId: 'wages-workers', relevance: 3 },
      { issueId: 'rent-housing', relevance: 1 },
    ],
  },
  township: {
    district: 'township',
    columns: { payKind: 'per_meeting', nextFilingDeadline: '2027-02-01' },
    issues: [],
  },
  village: { district: 'village', columns: { placeholder: true }, issues: [] },
  retired: {
    district: 'city',
    columns: {
      retiredAt: new Date('2027-03-01T00:00:00.000Z'),
      ease: '99',
      scale: '1',
      pivot: '1',
      termFactor: '1',
      payAnnualCents: 9_000_000,
      nextFilingDeadline: '2027-03-06',
    },
    issues: [{ issueId: 'schools', relevance: 3 }],
  },
};

function polygonWkt([w, s, e, n]: LngLatBounds): string {
  const ring = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ].map(([x = 0, y = 0]) => `${String(x)} ${String(y)}`);
  return `POLYGON((${ring.join(',')}))`;
}

async function setLabelPoint(db: Db, districtId: string, [lng, lat]: LngLat): Promise<void> {
  await db.execute(
    sql`update districts set label_point = st_setsrid(st_makepoint(${lng}::float8, ${lat}::float8), 4326)
        where id = ${districtId}::uuid`,
  );
}

// The factory writes band 3; the other bands of the level are the same geometry, unsimplified.
async function insertOtherBands(
  db: Db,
  districtId: string,
  bands: readonly number[],
): Promise<void> {
  const others = bands.filter((band) => band !== 3);
  if (others.length === 0) {
    return;
  }
  await db.execute(
    sql`insert into district_display (district_id, zoom_band, level, geom)
        select d.id, b.band, d.level, st_multi(st_transform(d.geom, 3857))
        from districts d cross join unnest(${sql.param(others)}::smallint[]) as b(band)
        where d.id = ${districtId}::uuid`,
  );
}

/** Writes the tile world (districts, display bands, fallback, offices and their issues) and returns its ids. */
export async function insertTileWorld(db: Db): Promise<TileWorld> {
  const types = await db
    .select({ id: officeTypes.id })
    .from(officeTypes)
    .orderBy(asc(officeTypes.id))
    .limit(OFFICE_ORDER.length);
  if (types.length < OFFICE_ORDER.length) {
    throw new Error('The tile world needs seven office types.');
  }
  const state = await insertJurisdiction(db, { kind: 'state', name: 'Fixture State' });
  const county = await insertJurisdiction(db, { kind: 'county', name: 'Fixture County' });
  const township = await insertJurisdiction(db, { kind: 'township', name: 'Fixture Township' });
  const city = await insertJurisdiction(db, { kind: 'city', name: 'Fixture City' });
  const village = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Village' });
  const owners: Readonly<Record<TileWorldDistrictKey, string>> = {
    federal: state.id,
    state: state.id,
    county: county.id,
    special: county.id,
    township: township.id,
    city: city.id,
    village: village.id,
  };

  const exactKeys = Object.keys(TILE_WORLD_BOXES) as ExactKey[]; // the record's own keys
  const districts: Partial<Record<TileWorldDistrictKey, { id: string; tileId: number }>> = {};
  for (const key of exactKeys) {
    const row = await insertDistrict(db, {
      level: LEVELS[key],
      geometryQuality: 'exact',
      jurisdictionId: owners[key],
      name: `Fixture ${key[0]?.toUpperCase() ?? ''}${key.slice(1)} District`,
      wkt: polygonWkt(TILE_WORLD_BOXES[key]),
    });
    await setLabelPoint(db, row.id, LABEL_POINTS[key]);
    await insertOtherBands(db, row.id, BANDS[key]);
    districts[key] = { id: row.id, tileId: row.tileId };
  }
  const special = await insertDistrict(db, {
    level: 'special',
    geometryQuality: 'county_approx',
    jurisdictionId: owners.special,
    name: 'Fixture Special District',
  });
  await setLabelPoint(db, special.id, LABEL_POINTS.county);
  districts.special = { id: special.id, tileId: special.tileId };
  const countyDistrict = districts.county;
  if (countyDistrict === undefined) {
    throw new Error('The tile world has no county district.');
  }
  await insertDistrictFallback(db, { districtId: special.id, viaDistrictId: countyDistrict.id });

  const offices: Partial<TileWorld['offices']> = {};
  for (const [index, key] of OFFICE_ORDER.entries()) {
    const spec = OFFICES[key];
    const district = districts[spec.district];
    const officeTypeId = types[index]?.id;
    if (district === undefined || officeTypeId === undefined) {
      throw new Error('The tile world is missing a district or an office type.');
    }
    const office = await insertOffice(db, {
      ...spec.columns,
      districtId: district.id,
      jurisdictionId: owners[spec.district],
      state: 'ZZ',
      officeTypeId,
      title: `Fixture ${key} office`,
      slug: `fixture-tile-${key}`,
    });
    if (spec.issues.length > 0) {
      await setOfficeIssues(db, office.id, spec.issues);
    }
    offices[key] = { id: office.id, slug: office.slug, officeTypeId };
  }

  return {
    districts: districts as TileWorld['districts'], // every key was written above
    offices: offices as TileWorld['offices'], // every key was written above
    labelPoints: {
      federal: LABEL_POINTS.federal,
      county: LABEL_POINTS.county,
      township: LABEL_POINTS.township,
      city: LABEL_POINTS.city,
      village: LABEL_POINTS.village,
    },
  };
}

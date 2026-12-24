import type { LngLatBounds } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getTestDb,
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertOffice,
} from '../testing/index.ts';
import { placeOfficeCounts } from './civic.ts';
import type { OfficeListFilters } from './civic.ts';
import { prepareOverlapRuns, recomputeOverlaps, selectDueOverlaps } from './place-overlaps.ts';

// Two counties that share the meridian 99 W, and districts that lie in one, in both, or in one with
// a sliver over the border. At 40.5 N a thousandth of a degree of longitude is about 85 meters.
const BOXES = {
  west: ['tiger:county:99001', 'county', [-100, 40, -99, 41]],
  east: ['tiger:county:99003', 'county', [-99, 40, -98, 41]],
  westCity: ['tiger:place:9900001', 'local', [-99.8, 40.2, -99.7, 40.3]],
  borderCity: ['tiger:place:9900002', 'local', [-99.02, 40.5, -98.98, 40.54]],
  congress: ['tiger:cd:9901', 'federal', [-101, 39, -97, 42]],
  // 25 meters over the border.
  shallow: ['tiger:unsd:9900001', 'local', [-99.0003, 40, -98.5, 40.5]],
  // 100 meters over the border, a thin strip and 1 percent of it.
  strip: ['tiger:unsd:9900002', 'local', [-99.0012, 40, -98.9, 40.5]],
  // 850 meters over the border: 2 percent of nothing, but wide enough to live in.
  corner: ['tiger:sldl:99001', 'state', [-99.01, 40, -98.0, 40.9]],
} as const satisfies Record<string, readonly [string, string, LngLatBounds]>;
type Key = keyof typeof BOXES;

const NO_FILTERS: OfficeListFilters = {
  issueIds: null,
  levels: null,
  officeTypeIds: null,
  jurisdictionKinds: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithinDays: null,
  q: null,
};
const NOW = new Date('2027-03-05T18:00:00.000Z');

let ids: Record<Key | 'state' | 'approximate', string>;

function db() {
  return getTestDb();
}

function wktOf([w, s, e, n]: LngLatBounds): string {
  const at = (lng: number, lat: number): string => `${String(lng)} ${String(lat)}`;
  return `POLYGON((${[at(w, s), at(e, s), at(e, n), at(w, n), at(w, s)].join(', ')}))`;
}

async function workAll(): Promise<number> {
  let done = 0;
  for (;;) {
    const due = await selectDueOverlaps(db(), 50);
    if (due.length === 0) return done;
    for (const district of due) {
      await db().transaction((tx) => recomputeOverlaps(tx, district));
      done += 1;
    }
  }
}

async function overlapsOf(place: Key): Promise<string[]> {
  const rows = await db().execute<{ id: string }>(
    sql`select district_id::text as id from district_overlaps where place_id = ${ids[place]}::uuid`,
    'objects',
  );
  const names = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
  return rows.map((row) => names.get(row.id) ?? row.id).sort();
}

beforeEach(async () => {
  const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
  const made: Partial<typeof ids> = {};
  for (const [key, [sourceKey, level, box]] of Object.entries(BOXES)) {
    const row = await insertDistrict(db(), {
      sourceKey,
      level,
      jurisdictionId: jurisdiction.id,
      wkt: wktOf(box),
    });
    made[key as Key] = row.id;
  }
  const state = await insertDistrict(db(), {
    sourceKey: 'tiger:state:99',
    level: 'state',
    jurisdictionId: jurisdiction.id,
    wkt: wktOf([-101, 39, -97, 42]),
  });
  const approximate = await insertDistrict(db(), {
    level: 'special',
    geometryQuality: 'county_approx',
    jurisdictionId: jurisdiction.id,
  });
  ids = { ...(made as Record<Key, string>), state: state.id, approximate: approximate.id };
  await insertDistrictFallback(db(), { districtId: approximate.id, viaDistrictId: ids.west });
});

describe('the districts that overlap a place', () => {
  it('keeps what shares more than a border sliver', async () => {
    await prepareOverlapRuns(db(), 3000);
    await workAll();
    expect(await overlapsOf('west')).toEqual([
      'borderCity',
      'congress',
      'corner',
      'state',
      'westCity',
    ]);
    expect(await overlapsOf('east')).toEqual([
      'borderCity',
      'congress',
      'corner',
      'shallow',
      'state',
      'strip',
    ]);
    expect(await overlapsOf('westCity')).toEqual(['congress', 'state', 'west']);
    expect(await overlapsOf('borderCity')).toEqual(['congress', 'corner', 'east', 'state', 'west']);
  });

  it('works out the places only, once, and then nothing is due', async () => {
    await prepareOverlapRuns(db(), 3000);
    expect(await workAll()).toBe(4);
    await prepareOverlapRuns(db(), 3000);
    expect(await selectDueOverlaps(db(), 50)).toEqual([]);
  });

  it('follows one changed boundary without the places again', async () => {
    await prepareOverlapRuns(db(), 3000);
    await workAll();
    await db().execute(
      sql`update districts set geom = st_multi(st_geomfromtext(${wktOf([-99.5, 40, -98.5, 40.5])}, 4326)), geom_hash = 'moved'
          where id = ${ids.strip}::uuid`,
    );
    await prepareOverlapRuns(db(), 3000);
    expect(await selectDueOverlaps(db(), 50)).toEqual([{ id: ids.strip, place: false }]);
    await workAll();
    expect(await overlapsOf('west')).toContain('strip');
    expect(await overlapsOf('east')).toContain('strip');
  });

  it('works out every place again when many boundaries changed, and keeps the rows until then', async () => {
    await prepareOverlapRuns(db(), 3000);
    await workAll();
    await db().execute(
      sql`update districts set geom_hash = 'new' where source_key in ('tiger:unsd:9900001', 'tiger:unsd:9900002')`,
    );
    await prepareOverlapRuns(db(), 1);
    expect(await overlapsOf('west')).toContain('congress');
    expect((await selectDueOverlaps(db(), 50)).every((district) => district.place)).toBe(true);
    expect(await workAll()).toBe(4);
  });

  it('drops a retired district', async () => {
    await prepareOverlapRuns(db(), 3000);
    await workAll();
    await db().execute(
      sql`update districts set retired_at = now() where id = ${ids.congress}::uuid`,
    );
    await prepareOverlapRuns(db(), 3000);
    expect(await overlapsOf('west')).not.toContain('congress');
  });
});

describe('the offices of a place', () => {
  async function counts(
    place: { id: string } | { state: string },
    filters: Partial<OfficeListFilters> = {},
  ) {
    const rows = await placeOfficeCounts(db(), {
      place,
      filters: { ...NO_FILTERS, ...filters },
      viewer: { personal: false },
      todayPagoPago: '2027-03-05',
      now: NOW,
    });
    return Object.fromEntries(
      rows.map((row) => [`${row.level}/${row.officeTypeId}`, [row.count, row.approximate]]),
    );
  }

  beforeEach(async () => {
    const office = (
      district: keyof typeof ids,
      officeTypeId: string,
      more: Parameters<typeof insertOffice>[1] = {},
    ) => insertOffice(db(), { districtId: ids[district], officeTypeId, state: 'ZZ', ...more });
    await office('west', 'sheriff', { nextFilingDeadline: '2027-03-20' });
    await office('east', 'sheriff');
    await office('westCity', 'mayor', { fitsDayJob: 'yes' });
    await office('borderCity', 'mayor', { placeholder: true });
    await office('congress', 'us-house');
    await office('state', 'governor');
    await office('strip', 'school-board');
    await office('approximate', 'water-district-board');
    await prepareOverlapRuns(db(), 3000);
    await workAll();
  });

  it('counts inside, itself and above, and says which are placed approximately', async () => {
    expect(await counts({ id: ids.west })).toEqual({
      'federal/us-house': [1, 0],
      'state/governor': [1, 0],
      'county/sheriff': [1, 0],
      'local/mayor': [2, 0],
      'special/water-district-board': [1, 1],
    });
    // The city's residents are the county's too, and may be in the approximate district.
    expect(await counts({ id: ids.westCity })).toEqual({
      'federal/us-house': [1, 0],
      'state/governor': [1, 0],
      'county/sheriff': [1, 0],
      'local/mayor': [1, 0],
      'special/water-district-board': [1, 1],
    });
  });

  it('counts a state by its offices, without the seats still to be named', async () => {
    const state = await counts({ state: 'ZZ' });
    expect(state['county/sheriff']).toEqual([2, 0]);
    expect(state['local/mayor']).toEqual([1, 0]);
  });

  it('applies the filters', async () => {
    expect(await counts({ id: ids.west }, { fitsDayJob: true })).toEqual({
      'local/mayor': [1, 0],
    });
    expect(await counts({ id: ids.west }, { levels: ['county', 'special'] })).toEqual({
      'county/sheriff': [1, 0],
      'special/water-district-board': [1, 1],
    });
    expect(await counts({ id: ids.west }, { deadlineWithinDays: 15 })).toEqual({
      'county/sheriff': [1, 0],
    });
    expect(await counts({ id: ids.west }, { deadlineWithinDays: 14 })).toEqual({});
  });
});

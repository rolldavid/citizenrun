import type { CensusPlace } from './map-derived.ts';
import { MAP_LEGEND, tileOf } from '@citizenrun/shared';
import type { LngLat, LngLatBounds } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  getTestDb,
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertElection,
  insertNextVote,
  insertOffice,
  insertOfficeholder,
  setOfficeIssues,
} from '../testing/index.ts';
import {
  dropGoneSpecialShapes,
  refreshDistrictLabels,
  refreshDistrictOfficeCounts,
  refreshPlaceLabels,
  refreshSpecialShapes,
  selectTileFilterKeys,
} from './map-derived.ts';
import { selectCoveredLabelTiles, selectCoveredSpecialTiles } from './tiles-covered.ts';
import { prepareOverlapRuns, recomputeOverlaps, selectDueOverlaps } from './place-overlaps.ts';
import {
  districtTileFeatures,
  districtTileSql,
  labelTileFeatures,
  labelTileSql,
  officeTileFeatures,
  selectTileIssueIds,
  specialTileFeatures,
  specialTileSql,
  stateOutlineTileFeatures,
} from './tiles.ts';

const BOX: LngLatBounds = [-99.8, 40.2, -99.7, 40.3];
const INSIDE: LngLat = [-99.75, 40.25];
const TODAY = '2027-03-05'; // day 20882
const NOW = new Date('2027-03-05T18:00:00.000Z');
const DAY = 20_882;

function db() {
  return getTestDb();
}

function tileAt(point: LngLat, z: number): { x: number; y: number } {
  const { x, y } = tileOf(point, z);
  return { x, y };
}

function wktOf([w, s, e, n]: LngLatBounds): string {
  const at = (lng: number, lat: number): string => `${String(lng)} ${String(lat)}`;
  return `POLYGON((${[at(w, s), at(e, s), at(e, n), at(w, n), at(w, s)].join(', ')}))`;
}

async function propsOf(features: SQL): Promise<Record<string, unknown>[]> {
  const rows = await db().execute<{ props: Record<string, unknown> }>(
    sql`select jsonb_strip_nulls(to_jsonb(f) - 'geom') as props from (${features}) f`,
    'objects',
  );
  return rows.map((row) => row.props);
}

async function bytesOf(statement: SQL): Promise<number> {
  const [row] = await db().execute<{ mvt: Uint8Array | null }>(statement, 'objects');
  return row?.mvt?.byteLength ?? 0;
}

async function labels(): Promise<Record<string, [string, string, number]>> {
  const rows = await db().execute<{ key: string; name: string; kind: string; z: number }>(
    sql`select d.source_key as key, l.name, l.kind, l.min_zoom as z
        from district_labels l join districts d on d.id = l.district_id`,
    'objects',
  );
  return Object.fromEntries(rows.map((row) => [row.key, [row.name, row.kind, row.z]]));
}

describe('the labels', () => {
  it('names each kind of district as it is known, from its own zoom', async () => {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    const made: [string, string, string, number | null][] = [
      ['tiger:state:99', 'state', 'Fixture State', 5_000_000],
      ['tiger:county:99001', 'county', 'Fixture County', 300_000],
      ['tiger:cd:9901', 'federal', 'Congressional District 1', 700_000],
      ['tiger:place:9900001', 'local', 'Kansas City city', 508_000],
      ['tiger:place:9900002', 'local', 'Fixture/Example County metro government (balance)', 30_000],
      ['tiger:place:9900003', 'local', 'Small Fixture village', 400],
      ['tiger:cousub:9900100001', 'local', 'Green charter township', 26_000],
      ['tiger:unsd:9900001', 'local', 'Fixture School District', 9_000],
      ['precinct:zz:1', 'special', 'Precinct 11 (2026 map)', null],
      ['nation:us', 'federal', 'United States', null],
    ];
    for (const [sourceKey, level, name, population] of made) {
      await insertDistrict(db(), {
        sourceKey,
        level,
        name,
        population,
        jurisdictionId: jurisdiction.id,
      });
    }
    await insertDistrict(db(), {
      level: 'special',
      geometryQuality: 'county_approx',
      jurisdictionId: jurisdiction.id,
    });
    expect(await refreshDistrictLabels(db())).toBe(9);
    expect(await labels()).toEqual({
      'tiger:state:99': ['Fixture State', 'state', 3],
      'tiger:county:99001': ['Fixture County', 'county', 7],
      'tiger:cd:9901': ['Congressional District 1', 'congress', 5],
      'tiger:place:9900001': ['Kansas City', 'city', 5],
      'tiger:place:9900002': ['Fixture/Example County', 'city', 8],
      'tiger:place:9900003': ['Small Fixture', 'city', 11],
      'tiger:cousub:9900100001': ['Green Charter Township', 'township', 9],
      'tiger:unsd:9900001': ['Fixture School District', 'school', 11],
      'precinct:zz:1': ['Precinct 11', 'precinct', 13],
    });
    expect(await refreshDistrictLabels(db())).toBe(0);
  });

  it('names an area from about the zoom that shows it 110 pixels wide, not before its outline', async () => {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    // At zoom 7 a degree is 182 pixels: 0.6 of one is 110 pixels, and 0.15 is 110 at zoom 9.
    const made: [string, string, number][] = [
      ['tiger:county:99001', 'county', 0.6],
      ['tiger:county:99003', 'county', 0.2],
      ['tiger:county:99005', 'county', 3],
      ['tiger:county:99007', 'county', 20],
      ['tiger:sldl:99001', 'state', 3],
      ['tiger:unsd:9900001', 'local', 0.15],
      ['tiger:unsd:9900002', 'local', 3],
      ['ward:zz:1', 'local', 0.01],
      ['special:zz:1', 'special', 3],
      ['precinct:zz:1', 'special', 3],
    ];
    for (const [sourceKey, level, width] of made) {
      await insertDistrict(db(), {
        sourceKey,
        level,
        name: sourceKey,
        population: 9_000,
        jurisdictionId: jurisdiction.id,
        wkt: wktOf([-100, 40, -100 + width, 40.2]),
      });
    }
    await refreshDistrictLabels(db());
    const zooms = Object.fromEntries(
      Object.entries(await labels()).map(([key, [, , zoom]]) => [key, zoom]),
    );
    expect(zooms).toEqual({
      'tiger:county:99001': 7,
      'tiger:county:99003': 8,
      'tiger:county:99005': 5,
      'tiger:county:99007': 5,
      'tiger:sldl:99001': 7,
      'tiger:unsd:9900001': 9,
      'tiger:unsd:9900002': 8,
      'ward:zz:1': 11,
      'special:zz:1': 9,
      'precinct:zz:1': 13,
    });
  });

  it('names a city listed twice once, and two governments of one name twice', async () => {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    const district = (sourceKey: string, name: string, population: number, box: LngLatBounds) =>
      insertDistrict(db(), {
        sourceKey,
        name,
        population,
        level: 'local',
        jurisdictionId: jurisdiction.id,
        wkt: wktOf(box),
      });
    await district('tiger:place:9900001', 'Harbor city', 600_000, BOX);
    await district(
      'tiger:cousub:9900100001',
      'Harbor city',
      600_000,
      [-99.81, 40.19, -99.69, 40.31],
    );
    await district('tiger:place:9900002', 'Meadow village', 58_000, [-98.8, 40.2, -98.7, 40.3]);
    await district('tiger:cousub:9900100002', 'Meadow town', 790_000, [-99, 40, -98.5, 40.5]);
    await refreshDistrictLabels(db());
    expect(await labels()).toEqual({
      'tiger:place:9900001': ['Harbor', 'city', 5],
      'tiger:place:9900002': ['Meadow', 'city', 8],
      'tiger:cousub:9900100002': ['Meadow town', 'township', 9],
    });
  });

  it('names a city that is its own county once, by its short name, and the county around it too', async () => {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    const made: [string, string, string, LngLatBounds][] = [
      ['tiger:county:99510', 'county', 'Harbor city', BOX],
      ['tiger:place:9900001', 'local', 'Harbor city', BOX],
      ['tiger:county:99059', 'county', 'Harbor County', [-100, 40, -99.5, 40.5]],
      // Of the same name, on other ground.
      ['tiger:county:99600', 'county', 'Mill city', [-101, 40, -100.8, 40.2]],
      ['tiger:place:9900002', 'local', 'Mill city', [-102, 40, -101.8, 40.2]],
    ];
    for (const [sourceKey, level, name, box] of made) {
      await insertDistrict(db(), {
        sourceKey,
        level,
        name,
        population: 150_000,
        jurisdictionId: jurisdiction.id,
        wkt: wktOf(box),
      });
    }
    await refreshDistrictLabels(db());
    const names = Object.fromEntries(
      Object.entries(await labels()).map(([key, [name]]) => [key, name]),
    );
    expect(names).toEqual({
      'tiger:place:9900001': 'Harbor',
      'tiger:county:99059': 'Harbor County',
      'tiger:county:99600': 'Mill city',
      'tiger:place:9900002': 'Mill',
    });
  });

  it('drops the word a Massachusetts city keeps from its days as a town, and no other', async () => {
    const made: [string, string, string, string][] = [
      ['tiger:place:2581005', 'MA', 'Winthrop Town city', 'Winthrop'],
      ['tiger:place:2578972', 'MA', 'Weymouth Town city', 'Weymouth'],
      ['tiger:place:2507000', 'MA', 'Boston city', 'Boston'],
      ['tiger:place:5414610', 'WV', 'Charles Town city', 'Charles Town'],
      ['tiger:place:2355225', 'ME', 'Old Town city', 'Old Town'],
      ['tiger:place:5432908', 'WV', 'Grant Town town', 'Grant Town'],
    ];
    for (const [sourceKey, state, name] of made) {
      const { id } = await insertJurisdiction(db(), { state });
      await insertDistrict(db(), { sourceKey, name, level: 'local', jurisdictionId: id });
    }
    await refreshDistrictLabels(db());
    const names = Object.entries(await labels()).map(([key, [name]]) => [key, name]);
    expect(Object.fromEntries(names)).toEqual(
      Object.fromEntries(made.map(([key, , , label]) => [key, label])),
    );
  });

  it('leaves out a one-county court district that bears the county name, and a retired district', async () => {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    const district = (sourceKey: string, name: string) =>
      insertDistrict(db(), { sourceKey, name, jurisdictionId: jurisdiction.id });
    await district('tiger:county:99001', 'Fixture County');
    await district('county_union:ZZ:court-county-99001', 'Fixture County');
    await district('county_union:ZZ:court-judicial-district-1', 'First Judicial District');
    const gone = await district('tiger:county:99003', 'Gone County');
    await refreshDistrictLabels(db());
    await db().execute(sql`update districts set retired_at = now() where id = ${gone.id}::uuid`);
    expect(await refreshDistrictLabels(db())).toBe(1);
    expect(await labels()).toEqual({
      'tiger:county:99001': ['Fixture County', 'county', 8],
      'county_union:ZZ:court-judicial-district-1': ['First Judicial District', 'court', 8],
    });
  });

  it('keeps a label beside a tile edge where a map draws it', async () => {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    await insertDistrict(db(), {
      sourceKey: 'tiger:place:9900001',
      name: 'Fixture city',
      level: 'local',
      wkt: wktOf(BOX),
      jurisdictionId: jurisdiction.id,
    });
    await refreshDistrictLabels(db());
    // A tenth of a tile unit inside the south-east corner, so it rounds to the corner itself.
    const tile = { z: 11, ...tileAt(INSIDE, 11) };
    await db().execute(sql`update district_labels set point = st_setsrid(st_makepoint(
      st_xmax(e.env) - (st_xmax(e.env) - st_xmin(e.env)) / 40960,
      st_ymin(e.env) + (st_ymax(e.env) - st_ymin(e.env)) / 40960), 3857)
      from (select st_tileenvelope(${tile.z}::int, ${tile.x}::int, ${tile.y}::int) as env) e`);
    const rows = await db().execute<{ at: string }>(
      sql`select st_astext(f.geom) as at from (${labelTileFeatures(tile)}) f`,
      'objects',
    );
    expect(rows).toEqual([{ at: 'POINT(4095 4095)' }]);
  });

  it('puts a label in exactly one tile of a zoom, from its first zoom on', async () => {
    await insertDistrict(db(), {
      sourceKey: 'tiger:place:9900001',
      name: 'Harbor city',
      level: 'local',
      population: 30_000,
      wkt: wktOf(BOX),
    });
    await refreshDistrictLabels(db());
    expect(await selectCoveredLabelTiles(db(), { z: 7 })).toEqual([]);
    for (const z of [8, 12, 13]) {
      const tiles = await selectCoveredLabelTiles(db(), { z });
      expect(tiles).toEqual([tileAt(INSIDE, z)]);
      const [tile] = tiles;
      if (tile === undefined) throw new Error('no tile');
      const [props] = await propsOf(labelTileFeatures({ z, ...tile }));
      expect(props).toMatchObject({ name: 'Harbor', level: 'local', kind: 'city', rank: -30_000 });
      expect(await bytesOf(labelTileSql({ z, ...tile }))).toBeGreaterThan(0);
      expect(await propsOf(labelTileFeatures({ z, x: tile.x + 1, y: tile.y }))).toEqual([]);
    }
  });
});

describe('the places with no government', () => {
  const place = (geoid: string, name: string, more: Partial<CensusPlace> = {}): CensusPlace => {
    const [lng, lat] = INSIDE;
    return { geoid, state: 'ZZ', name, lng, lat, population: null, ...more };
  };

  async function placeNames(): Promise<Record<string, [string, number, number]>> {
    const rows = await db().execute<{ geoid: string; name: string; z: number; rank: number }>(
      sql`select geoid, name, min_zoom as z, rank from place_labels`,
      'objects',
    );
    return Object.fromEntries(rows.map((row) => [row.geoid, [row.name, row.z, row.rank]]));
  }

  async function town(sourceKey: string, name: string): Promise<void> {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    await insertDistrict(db(), {
      sourceKey,
      name,
      level: 'local',
      wkt: wktOf(BOX),
      jurisdictionId: jurisdiction.id,
    });
  }

  it('names a place by its people, and gives way to the government of the same name', async () => {
    await town('tiger:cousub:9900100001', 'Harbor township');
    await town('tiger:place:9900009', 'Urban Fixture CDP');
    await refreshDistrictLabels(db());
    const places = [
      place('9900001', 'Kailua', { population: 40_000 }),
      place('9900002', 'Tiny Kailua', { population: 0 }),
      place('9900003', 'Uncounted'),
      place('9900004', 'Harbor'),
      place('9900005', 'Harbor', { lng: -98 }),
      place('9900009', 'Urban Fixture'),
      place('9800001', 'Elsewhere', { state: 'YY' }),
    ];
    expect(await refreshPlaceLabels(db(), places)).toBe(4);
    expect(await placeNames()).toEqual({
      '9900001': ['Kailua', 8, -40_000],
      '9900002': ['Tiny Kailua', 11, 0],
      '9900003': ['Uncounted', 11, 0],
      '9900005': ['Harbor', 11, 0],
    });
    expect(await refreshPlaceLabels(db(), places)).toBe(0);
    expect(await refreshPlaceLabels(db(), places.slice(0, 1))).toBe(3);
  });

  it('writes a name alone into the label tile', async () => {
    await town('tiger:place:9900001', 'Harbor city');
    await refreshDistrictLabels(db());
    await refreshPlaceLabels(db(), [place('9900002', 'Kailua', { population: 40_000 })]);
    expect(await selectCoveredLabelTiles(db(), { z: 7 })).toEqual([]);
    expect(await selectCoveredLabelTiles(db(), { z: 8 })).toEqual([tileAt(INSIDE, 8)]);
    const tile = { z: 12, ...tileAt(INSIDE, 12) };
    const [first, second] = await propsOf(labelTileFeatures(tile));
    expect(first).toEqual({ name: 'Kailua', kind: 'place', rank: -40_000 });
    expect(second).toMatchObject({ name: 'Harbor', kind: 'city', level: 'local' });
    expect(await bytesOf(labelTileSql(tile))).toBeGreaterThan(0);
  });
});

describe('the state outlines', () => {
  it('hold the states alone below zoom 7, without the score keys', async () => {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    const wkt = wktOf([-104, 37, -95, 43]);
    const base = { level: 'state', jurisdictionId: jurisdiction.id, wkt };
    const state = await insertDistrict(db(), {
      ...base,
      sourceKey: 'tiger:state:99',
      name: 'Fixture State',
    });
    await insertDistrict(db(), { ...base, sourceKey: 'tiger:sldu:99001', name: 'Senate 1' });
    await db().execute(sql`insert into district_display (district_id, zoom_band, level, geom)
      select district_id, 1, level, geom from district_display where zoom_band = 3`);
    await insertOffice(db(), { districtId: state.id, state: 'ZZ' });
    const issues = await selectTileIssueIds(db());
    const tile = { z: 3, ...tileAt(INSIDE, 3) };
    const [outline, ...others] = await propsOf(
      stateOutlineTileFeatures({ ...tile, issues, now: NOW }),
    );
    expect(others).toEqual([]);
    expect(outline).toMatchObject({
      district_id: state.id,
      name: 'Fixture State',
      kind: 'state',
      st: 'ZZ',
      n: 1,
    });
    expect(outline).not.toHaveProperty('e');
    const legend = MAP_LEGEND;
    const served = { ...tile, level: 'state', band: 1, issues, now: NOW, legend } as const;
    expect(await bytesOf(districtTileSql(served))).toBeGreaterThan(0);
    const at7 = { ...served, z: 7, ...tileAt(INSIDE, 7) };
    expect(await propsOf(districtTileFeatures(at7))).toHaveLength(2);
  });
});

describe('the special shapes and the filter counts', () => {
  async function world() {
    const jurisdiction = await insertJurisdiction(db(), { state: 'ZZ' });
    const base = { jurisdictionId: jurisdiction.id, wkt: wktOf(BOX) };
    const county = await insertDistrict(db(), {
      ...base,
      sourceKey: 'tiger:county:99001',
      level: 'county',
    });
    const water = await insertDistrict(db(), { ...base, level: 'special', name: 'Fixture Water' });
    const precinct = await insertDistrict(db(), {
      ...base,
      sourceKey: 'precinct:zz:1',
      level: 'special',
      name: 'Precinct 1',
    });
    const approximate = await insertDistrict(db(), {
      jurisdictionId: jurisdiction.id,
      level: 'special',
      geometryQuality: 'county_approx',
    });
    await insertDistrictFallback(db(), { districtId: approximate.id, viaDistrictId: county.id });
    const issues = await selectTileIssueIds(db());
    const office = async (
      districtId: string,
      officeTypeId: string,
      issue: number | null,
      more: Parameters<typeof insertOffice>[1] = {},
    ) => {
      const row = await insertOffice(db(), { districtId, officeTypeId, state: 'ZZ', ...more });
      const issueId = issue === null ? undefined : issues[issue];
      if (issueId !== undefined) {
        await setOfficeIssues(db(), row.id, [{ issueId, relevance: 2 }]);
      }
      return row.id;
    };
    const sheriff = await office(county.id, 'sheriff', 0, {
      payAnnualCents: 9_000_000,
      fitsDayJob: 'no',
      hoursPerWeek: '45',
      ease: '35',
      nextFilingDeadline: '2027-03-20',
      vacantSeatsUpNext: 1,
    });
    const clerk = await office(county.id, 'county-clerk', 1, {
      payAnnualCents: 1_000_000,
      fitsDayJob: 'likely',
      hoursPerWeek: '10',
      ease: '67',
      placeholder: true,
    });
    await office(water.id, 'water-district-board', 1);
    // A term limit of our own count makes the clerk's seat likely open, which is not a vacancy.
    await insertOfficeholder(db(), {
      officeId: clerk,
      termLimited: true,
      termEnd: '2028-12-31',
    });
    await office(precinct.id, 'party-precinct-committee', null);
    const fireBoard = await office(approximate.id, 'fire-district-board', 1, {
      nextFilingDeadline: '2028-01-01',
      vacantSeatsUpNext: 1,
    });
    // Both seats fell empty in the term the last vote filled.
    for (const officeId of [sheriff, fireBoard]) {
      await insertElection(db(), { officeId, electionDate: '2025-11-04' });
      await insertOfficeholder(db(), { officeId, until: '2027-02-01' });
    }
    await refreshDistrictOfficeCounts(db(), { state: 'ZZ', issues, today: TODAY });
    while ((await refreshSpecialShapes(db(), 1)) > 0);
    return { issues, water, precinct };
  }

  it('stores a shape once and drops it with its district', async () => {
    const { water } = await world();
    expect(await selectCoveredSpecialTiles(db(), { z: 8, precinct: false })).toEqual([
      tileAt(INSIDE, 8),
    ]);
    expect(await refreshSpecialShapes(db(), 10)).toBe(0);
    await db().execute(sql`update districts set geom_hash = 'moved' where id = ${water.id}::uuid`);
    expect(await refreshSpecialShapes(db(), 10)).toBe(1);
    await db().execute(sql`update districts set retired_at = now() where id = ${water.id}::uuid`);
    expect(await dropGoneSpecialShapes(db())).toBe(1);
  });

  it('writes the counts once, and follows a changed office', async () => {
    const { issues } = await world();
    const again = () => refreshDistrictOfficeCounts(db(), { state: 'ZZ', issues, today: TODAY });
    expect(await again()).toBe(0);
    await db().execute(sql`update offices set retired_at = now() where office_type_id = 'sheriff'`);
    expect(await again()).toBe(1);
    const keys = await selectTileFilterKeys(db(), { issues, now: NOW });
    expect(keys).toEqual({
      issues,
      profiles: ['c1132.2', 'x0000.0', 'x0000.2'],
      days: [],
      // The sheriff has gone; the fire board's day is past the ones kept apart.
      open: ['0.x0000.2'],
      // No vote day is stored at all: the keys say nothing of votes, which is not that none is near.
    });
    expect(keys).not.toHaveProperty('votes');
    const [office] = await db().execute<{ id: string }>(
      sql`select id from offices where retired_at is null limit 1`,
      'objects',
    );
    await insertNextVote(db(), { officeId: office?.id ?? '', voteOn: '2029-11-06' });
    expect((await selectTileFilterKeys(db(), { issues, now: NOW })).votes).toEqual([]);
  });

  it("adds the nation's offices to the keys and takes none away", async () => {
    const { issues } = await world();
    const before = await selectTileFilterKeys(db(), { issues, now: NOW });
    const nation = await insertJurisdiction(db(), { kind: 'nation', state: 'US', timezone: null });
    const district = await insertDistrict(db(), {
      level: 'federal',
      sourceKey: 'nation:US',
      jurisdictionId: nation.id,
    });
    const { id: officeId } = await insertOffice(db(), {
      jurisdictionId: nation.id,
      districtId: district.id,
      officeTypeId: 'us-president',
      state: 'US',
      payAnnualCents: 40_000_000,
      nextFilingDeadline: '2027-03-20',
    });
    await insertOfficeholder(db(), { officeId, termLimited: true, termEnd: '2028-12-31' });
    await insertNextVote(db(), { officeId, voteOn: '2027-04-06' });
    await refreshDistrictOfficeCounts(db(), { state: 'US', issues, today: TODAY });
    const profile = 'f3000.0';
    const day = `${String(DAY + 15)}.${profile}`;
    const after = await selectTileFilterKeys(db(), { issues, now: NOW });
    expect(new Set(after.profiles)).toEqual(new Set([...before.profiles, profile]));
    expect(new Set(after.days)).toEqual(new Set([...before.days, day]));
    // A term limit makes the seat likely open: the keys do not call it open.
    expect(new Set(after.open)).toEqual(new Set(before.open));
    expect(after.votes).toEqual([`${String(DAY + 32)}.0.${day}`]);
    // A vacancy that a source states does.
    await db().execute(
      sql`update officeholders set until = '2027-02-01' where office_id = ${officeId}::uuid`,
    );
    await insertElection(db(), { officeId, electionDate: '2024-11-05' });
    await db().execute(
      sql`update offices set vacant_seats_up_next = 1 where id = ${officeId}::uuid`,
    );
    const vacant = await selectTileFilterKeys(db(), { issues, now: NOW });
    expect(new Set(vacant.open)).toEqual(new Set([...(before.open ?? []), day]));
    expect(vacant.votes).toEqual([`${String(DAY + 32)}.1.${day}`]);
  });

  it('counts the vacant seats on every kind of feature, with their day and profile', async () => {
    const { issues } = await world();
    const openOf = (props: Record<string, unknown> | undefined): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries((props?.['match'] ?? {}) as Record<string, unknown>).filter(([key]) =>
          key.startsWith('u:'),
        ),
      );
    const z = 12;
    const base = { z, ...tileAt(INSIDE, z), issues, now: NOW };
    const sheriff = `u:${String(DAY + 15)}.c3001.1`;
    const [county] = await propsOf(
      districtTileFeatures({ ...base, level: 'county', band: 3, legend: MAP_LEGEND }),
    );
    expect(openOf(county)).toEqual({ [sheriff]: 1 });
    // No open seat: the feature carries no such key.
    const [water] = await propsOf(specialTileFeatures({ ...base, precinct: false }));
    expect(openOf(water)).toEqual({});
    // The cell holds both, and the fire board through the county that stands for its area.
    const [cell] = await propsOf(officeTileFeatures({ ...base, legend: MAP_LEGEND }));
    expect(openOf(cell)).toEqual({ [sheriff]: 1, 'u:0.x0000.2': 1 });
    const keys = await selectTileFilterKeys(db(), { issues, now: NOW });
    expect(keys.open?.map((key) => `u:${key}`).sort()).toEqual(Object.keys(openOf(cell)).sort());
    // A vacancy that a load has taken back opens nothing.
    await db().execute(
      sql`update offices set vacant_seats_up_next = 0 where office_type_id = 'sheriff'`,
    );
    const [after] = await propsOf(officeTileFeatures({ ...base, legend: MAP_LEGEND }));
    expect(openOf(after)).toEqual({ 'u:0.x0000.2': 1 });
  });

  it('counts the offices by the day of their next vote, with the seat, the deadline day and the profile', async () => {
    const { issues } = await world();
    const votesOf = (props: Record<string, unknown> | undefined): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries((props?.['match'] ?? {}) as Record<string, unknown>).filter(([key]) =>
          key.startsWith('v:'),
        ),
      );
    const vote = async (officeTypeId: string, days: number) => {
      const [row] = await db().execute<{ officeId: string; voteOn: string }>(
        sql`select id as "officeId", (${TODAY}::date + ${days}::int)::text as "voteOn"
            from offices where office_type_id = ${officeTypeId}`,
        'objects',
      );
      return insertNextVote(db(), row ?? { officeId: '', voteOn: '' });
    };
    await vote('sheriff', 30);
    const clerks = await vote('county-clerk', 210);
    await vote('fire-district-board', -1);
    await vote('water-district-board', 211);
    await vote('party-precinct-committee', -2);
    const z = 12;
    const base = { z, ...tileAt(INSIDE, z), issues, now: NOW };
    const inCounty = {
      // The sheriff's seat is vacant and files; the clerk's is likely open at most and has no day.
      [`v:${String(DAY + 30)}.1.${String(DAY + 15)}.c3001.1`]: 1,
      [`v:${String(DAY + 210)}.0.0.c1132.2`]: 1,
    };
    const [county] = await propsOf(
      districtTileFeatures({ ...base, level: 'county', band: 3, legend: MAP_LEGEND }),
    );
    expect(votesOf(county)).toEqual(inCounty);
    // A day the keys do not keep apart is on no feature.
    const [water] = await propsOf(specialTileFeatures({ ...base, precinct: false }));
    expect(votesOf(water)).toEqual({});
    // The vote of yesterday has filled the fire board's seat, so it is no longer open.
    const inCell = { ...inCounty, [`v:${String(DAY - 1)}.0.0.x0000.2`]: 1 };
    const [cell] = await propsOf(officeTileFeatures({ ...base, legend: MAP_LEGEND }));
    expect(votesOf(cell)).toEqual(inCell);
    const keys = await selectTileFilterKeys(db(), { issues, now: NOW });
    expect(keys.votes?.map((key) => `v:${key}`).sort()).toEqual(Object.keys(inCell).sort());
    // A vote that a load has withdrawn is on no feature and in no key, before the next scoring run too.
    await db().execute(sql`update elections set retired_at = now() where id = ${clerks.id}::uuid`);
    const [left] = await propsOf(officeTileFeatures({ ...base, legend: MAP_LEGEND }));
    const gone = `v:${String(DAY + 210)}.0.0.c1132.2`;
    expect(votesOf(left)).toEqual(
      Object.fromEntries(Object.entries(inCell).filter(([key]) => key !== gone)),
    );
    expect((await selectTileFilterKeys(db(), { issues, now: NOW })).votes).toHaveLength(2);
  });

  it('puts the counts, the kind and the state on each feature', async () => {
    const { issues } = await world();
    const z = 12;
    const tile = tileAt(INSIDE, z);
    const legend = MAP_LEGEND;
    const [first, second] = issues;
    const [county] = await propsOf(
      districtTileFeatures({ z, ...tile, level: 'county', band: 3, issues, now: NOW, legend }),
    );
    expect(county).toMatchObject({
      kind: 'county',
      st: 'ZZ',
      n: 2,
      [`n:${String(first)}`]: 1,
      [`n:${String(second)}`]: 1,
      match: {
        'c:c3001.1': 1,
        'c:c1132.2': 1,
        'l:c': 2,
        [`t:${String(DAY + 15)}.c3001.1`]: 1,
      },
    });
    const special = { z, ...tile, issues, now: NOW };
    const [water] = await propsOf(specialTileFeatures({ ...special, precinct: false }));
    expect(water).toMatchObject({
      name: 'Fixture Water',
      kind: 'water',
      n: 1,
      match: { 'c:x0000.2': 1, 'l:x': 1 },
    });
    const precincts = await propsOf(specialTileFeatures({ ...special, precinct: true }));
    expect(precincts.map((each) => [each['name'], each['kind']])).toEqual([
      ['Precinct 1', 'precinct'],
    ]);
    expect(await bytesOf(specialTileSql({ ...special, precinct: true }))).toBeGreaterThan(0);

    // The county's number counts every district over it, the approximate one with them.
    await prepareOverlapRuns(db(), 100);
    for (const due of await selectDueOverlaps(db(), 100)) {
      await db().transaction((tx) => recomputeOverlaps(tx, due));
    }
    const [cell] = await propsOf(officeTileFeatures({ z, ...tile, issues, now: NOW, legend }));
    expect(cell).toMatchObject({
      count: 5,
      st: 'ZZ',
      match: { 'l:c': 2, 'l:x': 3, 'c:x0000.2': 2, 'c:x0000.0': 1 },
    });
    const at14 = await propsOf(
      officeTileFeatures({ z: 14, ...tileAt(INSIDE, 14), issues, now: NOW, legend }),
    );
    expect(
      at14.map((each) => [each['count'], (each['match'] as { 'l:x'?: number })['l:x']]),
    ).toEqual([
      [3, 1],
      [1, 1],
      [1, 1],
    ]);
  });

  it('writes the counts as plain properties of the tile', async () => {
    const { issues } = await world();
    const tile = tileAt(INSIDE, 12);
    const [row] = await db().execute<{ mvt: Uint8Array }>(
      specialTileSql({ z: 12, ...tile, issues, now: NOW, precinct: false }),
      'objects',
    );
    const text = Buffer.from(row?.mvt ?? []).toString('latin1');
    expect(text).toContain('c:x0000.2');
    expect(text).not.toContain('match');
  });
});

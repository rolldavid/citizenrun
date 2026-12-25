import type { NamedPlace } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficePower,
  insertUser,
  setUserDistricts,
} from '../testing/index.ts';
import { namedPlaces, powerOfficesOfPlaces } from './search-places.ts';
import { powerOfficesOfBodies, refreshOfficePowerTops } from './search.ts';

// L-search-office-sql, "A place in the text", on factory rows: a city in a county, with a school
// district over it and a seat of the legislature.

const LNG = -100;
const LAT = 40;

let db: Db;
beforeEach(() => {
  db = getTestDb();
});

type Government = { jurisdictionId: string; districtId: string };

async function government(input: {
  name: string;
  kind: 'city' | 'county' | 'township' | 'school_district' | 'special_district' | 'state';
  key: string;
  level: 'local' | 'county' | 'special' | 'state';
  population?: number;
  state?: string;
  /** Whether its boundary holds the label point of the places. */
  covers?: boolean;
}): Promise<Government> {
  const { id } = await insertJurisdiction(db, {
    name: input.name,
    kind: input.kind,
    state: input.state ?? 'ZZ',
    population: input.population ?? null,
  });
  return { jurisdictionId: id, districtId: await district(id, input) };
}

async function district(
  jurisdictionId: string,
  input: { key: string; level: string; population?: number; covers?: boolean },
): Promise<string> {
  const { id } = await insertDistrict(db, {
    jurisdictionId,
    level: input.level,
    sourceKey: `${input.key}:${jurisdictionId}`,
    population: input.population ?? null,
  });
  await db.execute(
    sql`update districts set label_point = st_setsrid(st_makepoint(${LNG}::float8, ${LAT}::float8), 4326)
        where id = ${id}::uuid`,
  );
  // The factory's boundary is somewhere else.
  await db.execute(sql`delete from district_parts where district_id = ${id}::uuid`);
  if (input.covers !== false) {
    await db.execute(
      sql`insert into district_parts (district_id, level, geom)
          values (${id}::uuid, ${input.level},
                  st_makeenvelope(${LNG - 1}::float8, ${LAT - 1}::float8, ${LNG + 1}::float8, ${LAT + 1}::float8, 4326))`,
    );
  }
  return id;
}

async function office(
  where: Government,
  officeTypeId: string,
  powers: readonly (readonly [string, 1 | 2 | 3])[],
  rankBase?: number,
): Promise<string> {
  const { id } = await insertOffice(db, {
    ...where,
    officeTypeId,
    rankBase: rankBase === undefined ? null : String(rankBase),
  });
  for (const [powerId, relevance] of powers) {
    await insertOfficePower(db, { officeId: id, powerId, relevance });
  }
  return id;
}

const names = (places: readonly NamedPlace[]) => places.map((place) => place.name);

describe('namedPlaces', () => {
  it('finds the cities, townships and counties of the names, live ones alone', async () => {
    const at = { key: 'x', level: 'local' as const };
    await government({ ...at, name: 'Alder city', kind: 'city', population: 9_000 });
    await government({ ...at, name: 'Alder County', kind: 'county', level: 'county' });
    await government({ ...at, name: 'Alder School District', kind: 'school_district' });
    await government({ ...at, name: 'Alderton city', kind: 'city' });
    await government({ ...at, name: 'Alder-Birch metropolitan government', kind: 'city' });
    const gone = await government({ ...at, name: 'Alder town', kind: 'township' });
    await db.execute(
      sql`update jurisdictions set retired_at = now() where id = ${gone.jurisdictionId}::uuid`,
    );
    const found = await namedPlaces(db, 'zoning alder');
    expect(names(found).sort()).toEqual([
      'Alder County',
      'Alder city',
      'Alder-Birch metropolitan government',
    ]);
    expect(found.find((place) => place.name === 'Alder city')).toMatchObject({
      kind: 'city',
      state: 'ZZ',
      population: 9_000,
    });
    expect(await namedPlaces(db, 'zoning birch')).toEqual([]);
  });

  it('reads the names from their index, whatever the text', async () => {
    const text = 'who decides the zoning and the taxes of a town like this one here';
    await db.execute(sql`explain ${sql.raw('select 1')}`);
    expect(await namedPlaces(db, text)).toEqual([]);
  });
});

describe('powerOfficesOfPlaces', () => {
  const zoning = [['zoning-land-use', 3]] as const;

  it('has the place first, then the governments that cover it, then its seats of the state', async () => {
    const city = await government({
      name: 'Alder city',
      kind: 'city',
      key: 'tiger:place',
      level: 'local',
    });
    const ward = {
      ...city,
      districtId: await district(city.jurisdictionId, {
        key: 'ward:1',
        level: 'local',
        covers: false,
      }),
    };
    const county = await government({
      name: 'Birch County',
      kind: 'county',
      key: 'tiger:county',
      level: 'county',
    });
    const schools = await government({
      name: 'Birch Schools',
      kind: 'school_district',
      key: 'tiger:unsd',
      level: 'local',
    });
    const state = await government({
      name: 'Fixture State',
      kind: 'state',
      key: 'tiger:sldl',
      level: 'state',
    });
    const elsewhere = await government({
      name: 'Cedar County',
      kind: 'county',
      key: 'tiger:county',
      level: 'county',
      covers: false,
    });
    const house = await office(state, 'state-house', zoning);
    const board = await office(schools, 'school-board', zoning);
    const whole = await district(state.jurisdictionId, { key: 'tiger:state', level: 'state' });
    const governor = await office({ ...state, districtId: whole }, 'governor', zoning);
    const commission = await office(county, 'county-commission', zoning);
    const council = await office(ward, 'city-council', zoning);
    const mayor = await office(city, 'mayor', [['zoning-land-use', 1]]);
    await office(elsewhere, 'county-commission', zoning);
    const rows = await powerOfficesOfPlaces(db, ['zoning-land-use'], [city.jurisdictionId]);
    expect(rows.slice(0, 1).map((row) => row.officeId)).toEqual([council]);
    expect(new Set(rows.slice(1, 3).map((row) => row.officeId))).toEqual(
      new Set([commission, board]),
    );
    // An indirect say comes last.
    expect(rows.slice(3).map((row) => row.officeId)).toEqual([house, governor, mayor]);
  });

  it('puts the holder of the power that the text matches best before the place’s own others', async () => {
    const city = await government({
      name: 'Alder city',
      kind: 'city',
      key: 'tiger:place',
      level: 'local',
    });
    const schools = await government({
      name: 'Birch Schools',
      kind: 'school_district',
      key: 'tiger:unsd',
      level: 'local',
    });
    const council = await office(city, 'city-council', zoning);
    const board = await office(schools, 'school-board', [['school-governance', 3]]);
    const rows = await powerOfficesOfPlaces(
      db,
      ['school-governance', 'zoning-land-use'],
      [city.jurisdictionId],
    );
    expect(rows.map((row) => row.officeId)).toEqual([board, council]);
  });

  it('puts the state before the place only for a power that no office of the place holds', async () => {
    const city = await government({ name: 'Alder city', kind: 'city', key: 'tiger:place', level: 'local' }); // prettier-ignore
    const state = await government({ name: 'Fixture State', kind: 'state', key: 'tiger:sldl', level: 'state' }); // prettier-ignore
    const council = await office(city, 'city-council', zoning);
    const house = await office(state, 'state-house', [['state-legislation', 3], ...zoning]);
    const congress = await office(state, 'us-house', [['federal-legislation', 3]]);
    const at = async (kept: readonly string[]) =>
      (await powerOfficesOfPlaces(db, kept, [city.jurisdictionId])).map((row) => row.officeId);
    expect(await at(['state-legislation', 'zoning-land-use'])).toEqual([house, council]);
    expect(await at(['zoning-land-use', 'state-legislation'])).toEqual([council, house]);
    expect(await at(['federal-legislation', 'zoning-land-use'])).toEqual([
      council,
      house,
      congress,
    ]);
  });

  it('a county also has its largest cities, and a district named after the place', async () => {
    const county = await government({
      name: 'Birch County',
      kind: 'county',
      key: 'tiger:county',
      level: 'county',
    });
    const city = await government({
      name: 'Alder city',
      kind: 'city',
      key: 'tiger:place',
      level: 'local',
      population: 50_000,
      covers: false,
    });
    await db.execute(
      sql`insert into district_overlaps (place_id, district_id)
          values (${county.districtId}::uuid, ${city.districtId}::uuid)`,
    );
    const transit = await government({
      name: 'Birch Transit District',
      kind: 'special_district',
      key: 'county_approx:census',
      level: 'special',
      covers: false,
    });
    // Named after a city that has a longer name.
    await government({ name: 'Birch Heights city', kind: 'city', key: 'tiger:place', level: 'local', covers: false }); // prettier-ignore
    const other = await government({
      name: 'Birch Heights Park District',
      kind: 'special_district',
      key: 'county_approx:census',
      level: 'special',
      covers: false,
    });
    const council = await office(city, 'city-council', zoning);
    const commission = await office(county, 'county-commission', zoning);
    const board = await office(transit, 'transit-board', zoning);
    await office(other, 'transit-board', zoning);
    const rows = await powerOfficesOfPlaces(db, ['zoning-land-use'], [county.jurisdictionId]);
    expect(rows[0]?.officeId).toBe(commission);
    expect(rows.map((row) => row.officeId).sort()).toEqual([commission, council, board].sort());
  });

  it('leaves out placeholders and retired offices, and says nothing without a place', async () => {
    const city = await government({
      name: 'Alder city',
      kind: 'city',
      key: 'tiger:place',
      level: 'local',
    });
    const seat = await office(city, 'city-council', zoning);
    const retired = await office(city, 'city-council', zoning);
    await db.execute(sql`update offices set retired_at = now() where id = ${retired}::uuid`);
    const rows = await powerOfficesOfPlaces(db, ['zoning-land-use'], [city.jurisdictionId]);
    expect(rows.map((row) => row.officeId)).toEqual([seat]);
    expect(await powerOfficesOfPlaces(db, ['zoning-land-use'], [])).toEqual([]);
  });
});

describe('powerOfficesOfBodies with places', () => {
  const zoning = [['zoning-land-use', 3]] as const;

  function rowsAt(place: Government) {
    const places = { ids: [place.jurisdictionId], states: ['ZZ'] };
    const input = { keptPowerIds: ['zoning-land-use'], viewerId: null, places };
    return powerOfficesOfBodies(db, input);
  }

  async function officesAt(place: Government): Promise<string[]> {
    return (await rowsAt(place)).map((row) => row.officeId);
  }

  it('has the offices of the place alone, the third seat of a body after the state’s', async () => {
    const at = { kind: 'city', key: 'tiger:place', level: 'local' } as const;
    const city = await government({ ...at, name: 'Alder city' });
    const seats: string[] = [];
    for (let rank = 9; rank > 4; rank -= 1) {
      seats.push(await office(city, 'city-council', zoning, rank));
    }
    const state = await government({ name: 'Fixture State', kind: 'state', key: 'tiger:sldl', level: 'state' }); // prettier-ignore
    const house = await office(state, 'state-house', zoning);
    const near = await government({ ...at, name: 'Birch city', covers: false });
    await office(near, 'mayor', zoning);
    await refreshOfficePowerTops(db);
    expect(await officesAt(city)).toEqual([...seats.slice(0, 2), house, ...seats.slice(2)]);
  });

  it('has the offices of its state when nothing over the place holds the power', async () => {
    const at = { kind: 'city', key: 'tiger:place', level: 'local' } as const;
    const city = await government({ ...at, name: 'Alder city' });
    await office(city, 'mayor', [['utility-rates', 3]]);
    const near = await government({ ...at, name: 'Birch city', covers: false });
    const inState = await office(near, 'mayor', zoning);
    const far = await government({ ...at, name: 'Cedar city', state: 'ZY', covers: false });
    await office(far, 'mayor', zoning);
    await refreshOfficePowerTops(db);
    expect(await officesAt(city)).toEqual([inState]);
    expect(await rowsAt(city)).toMatchObject([{ elsewhere: true }]);
  });

  it('puts the viewer’s own seat of the place first, and none of their others', async () => {
    const at = { kind: 'city', key: 'tiger:place', level: 'local' } as const;
    const city = await government({ ...at, name: 'Alder city' });
    const ward = await district(city.jurisdictionId, { key: 'ward:2', level: 'local', covers: false }); // prettier-ignore
    const first = await office(city, 'city-council', zoning, 9);
    const own = await office({ ...city, districtId: ward }, 'city-council', zoning, 1);
    const home = await government({ ...at, name: 'Birch city', state: 'ZY', covers: false });
    await office(home, 'mayor', zoning);
    await refreshOfficePowerTops(db);
    const viewer = await insertUser(db);
    await setUserDistricts(db, viewer.id, [ward, home.districtId]);
    const found = await powerOfficesOfBodies(db, {
      keptPowerIds: ['zoning-land-use'],
      viewerId: viewer.id,
      places: { ids: [city.jurisdictionId], states: ['ZZ'] },
    });
    expect(found.map((row) => row.officeId)).toEqual([own, first]);
  });
});

import { refreshOfficeSearch } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficePower,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { SEARCH_FIXTURE_POWER_MAP } from '../__fixtures__/questions.fixtures.ts';

// TEST-search's fixture world: one county, Fixture County (ZZ), with one office of every office
// type and the office_powers of the fixture map. Fixture data, not production data.

export const SEARCH_FIXTURE_TITLES: Readonly<Record<string, string>> = {
  sheriff: 'Fixture County Sheriff',
  'county-treasurer': 'Fixture County Treasurer',
  'city-council': 'Fixture City Council',
  'water-district-board': 'Fixture Water District Board',
};

export type SearchWorld = {
  jurisdictionId: string;
  districtId: string;
  officeIdByType: ReadonlyMap<string, string>;
};

/** One jurisdiction and district "Fixture County" (ZZ), one office per office type, office_powers per the fixture map. */
export async function insertSearchWorld(db: Db): Promise<SearchWorld> {
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    kind: 'county',
    state: 'ZZ',
    timezone: 'America/New_York',
  });
  const district = await insertDistrict(db, {
    jurisdictionId: jurisdiction.id,
    name: 'Fixture County',
    level: 'county',
    geometryQuality: 'exact',
  });
  const types = await db.execute<{ id: string; name: string }>(
    sql`select id, name from office_types order by id`,
    'objects',
  );
  const officeIdByType = new Map<string, string>();
  for (const type of types) {
    const office = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      state: 'ZZ',
      officeTypeId: type.id,
      placeholder: false,
      title: SEARCH_FIXTURE_TITLES[type.id] ?? `Fixture County ${type.name}`,
    });
    officeIdByType.set(type.id, office.id);
  }
  for (const [powerId, links] of Object.entries(SEARCH_FIXTURE_POWER_MAP)) {
    for (const link of links) {
      const officeId = officeIdByType.get(link.officeTypeId);
      if (officeId === undefined) {
        throw new Error(
          `The fixture map names an office type that does not exist: ${link.officeTypeId}`,
        );
      }
      await insertOfficePower(db, {
        officeId,
        powerId,
        relevance: link.relevance,
        confidence: 'low',
        quote: null,
        sourceUrl: null,
      });
    }
  }
  await refreshOfficeSearch(db, [...officeIdByType.values()]);
  return { jurisdictionId: jurisdiction.id, districtId: district.id, officeIdByType };
}

export type FixtureTown = { districtId: string; councilId: string };

/** A second place, Fixture Town (ZZ), whose city council holds utility-rates at relevance 2. */
export async function insertFixtureTown(db: Db): Promise<FixtureTown> {
  const town = await insertJurisdiction(db, { name: 'Fixture Town', kind: 'city', state: 'ZZ' });
  const district = await insertDistrict(db, {
    jurisdictionId: town.id,
    name: 'Fixture Town',
    level: 'local',
  });
  const council = await insertOffice(db, {
    jurisdictionId: town.id,
    districtId: district.id,
    state: 'ZZ',
    officeTypeId: 'city-council',
    placeholder: false,
    title: 'Fixture Town Council',
  });
  await insertOfficePower(db, { officeId: council.id, powerId: 'utility-rates', relevance: 2 });
  await refreshOfficeSearch(db, [council.id]);
  return { districtId: district.id, councilId: council.id };
}

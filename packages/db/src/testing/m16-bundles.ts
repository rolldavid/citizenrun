import { ISSUE_IDS, SOURCE_CREDITS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { buildM16Bundles } from '../bundle/__fixtures__/m16/build.ts';
import type { M16World } from '../bundle/__fixtures__/m16/build.ts';
import { writeMoneyFixture } from '../bundle/__fixtures__/money/build.ts';
import type { MoneyFixture } from '../bundle/__fixtures__/money/build.ts';
import { insertLoadingMoneyBundle, insertMoneyWorld } from '../bundle/__fixtures__/money/world.ts';
import { writeRecordsFixture } from '../bundle/__fixtures__/records/build.ts';
import type { RecordsFixture } from '../bundle/__fixtures__/records/build.ts';
import { insertLoadingRecordsBundle } from '../bundle/__fixtures__/records/world.ts';
import { loadMoneyBundle } from '../bundle/load-money.ts';
import type { MoneyLoadResult } from '../bundle/load-money.ts';
import { loadRecordsBundle } from '../bundle/load-records.ts';
import type { RecordsLoadResult } from '../bundle/load-records.ts';
import { diskReader } from '../bundle/reader.ts';
import { insertOffice } from './factories/civic.ts';
import { insertJurisdiction } from './factories/geo.ts';
import { insertOfficeholder, insertPerson } from './factories/people.ts';

export * from '../bundle/__fixtures__/m16/build.ts';

// The live world the fixture bundles of the state scopes, Form 3L, earlier offices and local lists
// name, and their load through the real loaders. Every person, office and jurisdiction is a
// "Fixture" row; the two agencies' hosts are read from the source credits.

/** The publishers whose dataset hosts the WA and LA scopes carry. */
export const WA_AGENCY = 'Washington State Public Disclosure Commission';
export const LA_AGENCY = 'Louisiana Board of Ethics';
/** The time the fixture bundles load at: the day of their versions. */
export const M16_LOAD_NOW = new Date('2026-11-16T12:30:00.000Z');

export type InsertedM16World = M16World & {
  personAId: string;
  personBId: string;
  officeId: string;
  electionId: string;
  waLegislatorId: string;
  laLegislatorId: string;
  councilMemberId: string;
  sheriffId: string;
  councilOfficeId: string;
  waOfficeId: string;
  laOfficeId: string;
  sheriffOfficeId: string;
  /** Each person's slug, by the world's own name for the person. */
  slugs: Record<'personA' | 'waLegislator' | 'laLegislator' | 'councilMember' | 'sheriff', string>;
  /** Each office's slug. */
  officeSlugs: Record<'usHouse' | 'wa' | 'la' | 'council' | 'sheriff', string>;
};

/** The host of a publisher's dataset in the source credits; throws when the publisher is missing. */
export function publisherHost(name: string): string {
  const credit = SOURCE_CREDITS.find((entry) => entry.name === name && entry.url !== null);
  if (credit?.url == null) {
    throw new Error(`The source credits name no dataset of ${name}.`);
  }
  return new URL(credit.url).hostname.toLowerCase();
}

type Seated = {
  personId: string;
  personKey: string;
  personSlug: string;
  officeId: string;
  officeKey: string;
  officeSlug: string;
};

/** A person seated in a new office of the type in the jurisdiction. */
async function seatedIn(
  db: Db,
  person: { name: string; lastName: string; slug: string },
  office: { jurisdictionId: string; officeTypeId: string; key: string },
): Promise<Seated> {
  const row = await insertPerson(db, {
    name: person.name,
    firstName: 'Fixture',
    lastName: person.lastName,
    slug: person.slug,
  });
  const seat = await insertOffice(db, {
    jurisdictionId: office.jurisdictionId,
    officeTypeId: office.officeTypeId,
    sourceKey: office.key,
    slug: office.key,
  });
  await insertOfficeholder(db, { personId: row.id, officeId: seat.id });
  return {
    personId: row.id,
    personKey: row.sourceKey,
    personSlug: row.slug,
    officeId: seat.id,
    officeKey: seat.sourceKey,
    officeSlug: seat.slug,
  };
}

/**
 * Persons A and B with the `us-house` office of ZZ (A seated) and its election; a WA and an LA
 * legislator, each seated in a `state-house` office of the state; a council member seated in a
 * `city-council` office of a ZZ city; a sheriff seated in a `sheriff` office of ZZ; and the ZZ
 * record scope rule with lists and directions on.
 */
export async function insertM16World(db: Db): Promise<InsertedM16World> {
  const waHost = publisherHost(WA_AGENCY);
  const laHost = publisherHost(LA_AGENCY);
  const base = await insertMoneyWorld(db);
  await insertOfficeholder(db, { personId: base.personAId, officeId: base.officeId });
  const [personA] = await db.execute<{ slug: string }>(
    sql`select slug from people where id = ${base.personAId}::uuid`,
    'objects',
  );

  const wa = await insertJurisdiction(db, {
    state: 'WA',
    kind: 'state',
    name: 'Fixture Sixteen WA',
  });
  const waSeat = await seatedIn(
    db,
    {
      name: 'Fixture Sixteen WA Legislator',
      lastName: 'Sixteen WA Legislator',
      slug: 'fixture-sixteen-wa-legislator',
    },
    { jurisdictionId: wa.id, officeTypeId: 'state-house', key: 'fixture-sixteen-wa-house' },
  );
  const la = await insertJurisdiction(db, {
    state: 'LA',
    kind: 'state',
    name: 'Fixture Sixteen LA',
  });
  const laSeat = await seatedIn(
    db,
    {
      name: 'Fixture Sixteen LA Legislator',
      lastName: 'Sixteen LA Legislator',
      slug: 'fixture-sixteen-la-legislator',
    },
    { jurisdictionId: la.id, officeTypeId: 'state-house', key: 'fixture-sixteen-la-house' },
  );
  const city = await insertJurisdiction(db, {
    state: 'ZZ',
    kind: 'city',
    name: 'Fixture Sixteen City',
  });
  const council = await seatedIn(
    db,
    {
      name: 'Fixture Sixteen Council Member',
      lastName: 'Sixteen Council Member',
      slug: 'fixture-sixteen-council-member',
    },
    { jurisdictionId: city.id, officeTypeId: 'city-council', key: 'fixture-sixteen-city-council' },
  );
  const county = await insertJurisdiction(db, {
    state: 'ZZ',
    kind: 'county',
    name: 'Fixture Sixteen County',
  });
  const sheriff = await seatedIn(
    db,
    {
      name: 'Fixture Sixteen Sheriff',
      lastName: 'Sixteen Sheriff',
      slug: 'fixture-sixteen-sheriff',
    },
    { jurisdictionId: county.id, officeTypeId: 'sheriff', key: 'fixture-sixteen-sheriff' },
  );

  await db.execute(
    sql`insert into record_scope_rules (scope, lists, directions) values ('ZZ', 'on', 'on')
        on conflict (scope) do update set lists = 'on', directions = 'on'`,
  );

  const [usHouse] = await db.execute<{ slug: string }>(
    sql`select slug from offices where id = ${base.officeId}::uuid`,
    'objects',
  );
  return {
    personA: base.personA,
    personB: base.personB,
    officeKey: base.officeKey,
    electionKey: base.electionKey,
    issueId: ISSUE_IDS[0],
    waLegislator: waSeat.personKey,
    laLegislator: laSeat.personKey,
    waOfficeKey: waSeat.officeKey,
    laOfficeKey: laSeat.officeKey,
    councilMember: council.personKey,
    cityJurisdictionKey: city.sourceKey,
    councilOfficeKey: council.officeKey,
    waHost,
    laHost,
    personAId: base.personAId,
    personBId: base.personBId,
    officeId: base.officeId,
    electionId: base.electionId,
    waLegislatorId: waSeat.personId,
    laLegislatorId: laSeat.personId,
    councilMemberId: council.personId,
    sheriffId: sheriff.personId,
    councilOfficeId: council.officeId,
    waOfficeId: waSeat.officeId,
    laOfficeId: laSeat.officeId,
    sheriffOfficeId: sheriff.officeId,
    slugs: {
      personA: personA?.slug ?? '',
      waLegislator: waSeat.personSlug,
      laLegislator: laSeat.personSlug,
      councilMember: council.personSlug,
      sheriff: sheriff.personSlug,
    },
    officeSlugs: {
      usHouse: usHouse?.slug ?? '',
      wa: waSeat.officeSlug,
      la: laSeat.officeSlug,
      council: council.officeSlug,
      sheriff: sheriff.officeSlug,
    },
  };
}

/** An enqueue that records each job it is given and sends none. */
export function recordingEnqueue(): {
  enqueue: Enqueue;
  calls: Array<{ name: string; payload: unknown }>;
} {
  const calls: Array<{ name: string; payload: unknown }> = [];
  const enqueue: Enqueue = (name, payload) => {
    calls.push({ name, payload });
    return Promise.resolve(null);
  };
  return { enqueue, calls };
}

/** Writes the money fixture under `dir`, inserts its `loading` row and loads it unapproved. */
export async function loadM16Money(
  db: Db,
  fx: MoneyFixture,
  dir: string,
  now: Date,
  enqueue: Enqueue,
): Promise<{ bundleId: string; result: MoneyLoadResult }> {
  const path = await writeMoneyFixture(fx, dir);
  const bundleId = await insertLoadingMoneyBundle(db, fx.version);
  const result = await loadMoneyBundle(db, diskReader(path), path, {
    bundleId,
    approved: false,
    now,
    enqueue,
  });
  return { bundleId, result };
}

/** Writes the records fixture under `dir`, inserts its `loading` row and loads it unapproved. */
export async function loadM16Records(
  db: Db,
  fx: RecordsFixture,
  dir: string,
  now: Date,
  enqueue: Enqueue,
): Promise<{ bundleId: string; result: RecordsLoadResult }> {
  const path = await writeRecordsFixture(fx, dir);
  const bundleId = await insertLoadingRecordsBundle(db, fx.version);
  const result = await loadRecordsBundle(db, diskReader(path), path, {
    bundleId,
    approved: false,
    now,
    enqueue,
  });
  return { bundleId, result };
}

/** Builds both fixture bundles of the world, writes them under `dir` and loads the money one, then the records one. */
export async function loadM16Bundles(
  db: Db,
  w: M16World,
  dir: string,
  now: Date,
): Promise<{ money: MoneyLoadResult; records: RecordsLoadResult }> {
  const { enqueue } = recordingEnqueue();
  const fx = buildM16Bundles(w);
  const money = await loadM16Money(db, fx.money, dir, now, enqueue);
  const records = await loadM16Records(db, fx.records, dir, now, enqueue);
  return { money: money.result, records: records.result };
}

import {
  prepareOverlapRuns,
  recomputeOverlaps,
  refreshDistrictOfficeCounts,
  selectDueOverlaps,
  selectTileFilterKeys,
  selectTileIssueIds,
} from '@citizenrun/db';
import {
  insertDistrict,
  insertDistrictFallback,
  insertElection,
  insertJurisdiction,
  insertNextVote,
  insertOffice,
  insertOfficeholder,
  insertTileVersion,
  resetStorage,
  setOfficeIssues,
} from '@citizenrun/db/testing';
import {
  MATCH_BANDS,
  MATCH_COUNT_PREFIX,
  MATCH_DAY_PREFIX,
  MATCH_OPEN_PREFIX,
  MATCH_VOTE_PREFIX,
  MapPlaceSchema,
  countKey,
  parseMatchDay,
  parseMatchProfile,
  parseMatchVote,
  tileOf,
} from '@citizenrun/shared';
import type { Level, LngLat, MatchProfile, TileFilterKeys } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  decodeTile,
  gunzipIfNeeded,
  requestTile,
} from '../../services/tiles/testing/decode-tile.ts';
import type { DecodedFeature } from '../../services/tiles/testing/decode-tile.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// E-TILE-01 against E-TILE-10: the number of a state, a county and a city below zoom 13 is the total
// that opens with it, for every filter the tiles can answer (D-1158, D-1087).

const VERSION = 't0abcdef0001';
const NOW = new Date('2027-03-05T18:00:00.000Z');
const TODAY = '2027-03-05';
const TODAY_NUMBER = 20882;
const NEAR: LngLat = [-99.75, 40.25];

const WIDE = 'POLYGON((-101 39, -98 39, -98 42, -101 42, -101 39))';
const COUNTY = 'POLYGON((-100 40, -99 40, -99 41, -100 41, -100 40))';
const CITY = 'POLYGON((-99.8 40.2, -99.7 40.2, -99.7 40.3, -99.8 40.3, -99.8 40.2))';
const TOWN = 'POLYGON((-99.3 40.6, -99.2 40.6, -99.2 40.7, -99.3 40.7, -99.3 40.6))';

/** The filters of a request, and what the app reads of a profile for them. */
type Filter = {
  query: Record<string, string>;
  passes?: (profile: MatchProfile) => boolean;
  issue?: string;
  deadlineWithin?: number;
  openSeat?: boolean;
  voteWithin?: number;
};

const level = (of: Level) => (profile: MatchProfile) => profile.level === of;
const pay = (cents: number) => (profile: MatchProfile) =>
  profile.pay > MATCH_BANDS.payCents.findIndex((band) => band === cents);
const PAID = 4_000_000;

const FILTERS: Readonly<Record<string, Filter>> = {
  none: { query: {} },
  'one issue': { query: { issue: 'climate' }, issue: 'climate' },
  'the federal level, the President and the Vice President in it': {
    query: { level: 'federal' },
    passes: level('federal'),
  },
  'the county level': { query: { level: 'county' }, passes: level('county') },
  'the special level, its seat still to be named': {
    query: { level: 'special' },
    passes: level('special'),
  },
  'pay, the nation in it': { query: { minPay: String(PAID) }, passes: pay(PAID) },
  'pay and one issue': {
    query: { minPay: String(PAID), issue: 'climate' },
    passes: pay(PAID),
    issue: 'climate',
  },
  ease: { query: { minEase: '34' }, passes: (profile) => profile.ease >= 1 },
  hours: { query: { maxHours: '20' }, passes: (profile) => profile.hours >= 2 },
  'a day job': { query: { fitsDayJob: 'true' }, passes: (profile) => profile.dayJob },
  'a filing deadline': { query: { deadlineWithin: '30' }, deadlineWithin: 30 },
  'an open seat, the Vice President in it': { query: { openSeat: 'true' }, openSeat: true },
  'an open seat of a level': {
    query: { openSeat: 'true', level: 'local' },
    openSeat: true,
    passes: level('local'),
  },
  'the next vote, the President in it': { query: { voteWithin: '30' }, voteWithin: 30 },
  'the next vote and pay': {
    query: { voteWithin: '30', minPay: String(PAID) },
    voteWithin: 30,
    passes: pay(PAID),
  },
};

type Place = 'state' | 'county' | 'city';

let app: TestApp;
let ids: Record<Place, string>;
let keys: TileFilterKeys;

async function insertWorld(): Promise<void> {
  const { db } = app.deps;
  const jurisdictionId = (await insertJurisdiction(db, { state: 'ZZ' })).id;
  const district = async (sourceKey: string, of: Level, wkt: string): Promise<string> =>
    (await insertDistrict(db, { sourceKey, level: of, wkt, jurisdictionId })).id;
  const county = await district('tiger:county:99001', 'county', COUNTY);
  const water = await insertDistrict(db, {
    level: 'special',
    geometryQuality: 'county_approx',
    jurisdictionId,
  });
  await insertDistrictFallback(db, { districtId: water.id, viaDistrictId: county });
  ids = {
    state: await district('tiger:state:99', 'state', WIDE),
    county,
    city: await district('tiger:place:9900001', 'local', CITY),
  };
  const town = await district('tiger:place:9900002', 'local', TOWN);
  const congress = await district('tiger:cd:9901', 'federal', WIDE);
  const nation = await insertJurisdiction(db, {
    kind: 'nation',
    name: 'Fixture Nation',
    state: 'US',
    timezone: null,
  });
  const nationDistrict = await insertDistrict(db, {
    level: 'federal',
    sourceKey: 'nation:US',
    jurisdictionId: nation.id,
    wkt: WIDE,
  });
  const office = async (districtId: string, officeTypeId: string, more = {}): Promise<string> =>
    (await insertOffice(db, { districtId, officeTypeId, state: 'ZZ', ...more })).id;
  const ofNation = { jurisdictionId: nation.id, state: 'US', payKind: 'salary' } as const;
  const president = await office(nationDistrict.id, 'us-president', {
    ...ofNation,
    payAnnualCents: 40_000_000,
  });
  const vice = await office(nationDistrict.id, 'us-vice-president', {
    ...ofNation,
    payAnnualCents: 28_460_000,
  });
  const sheriff = await office(county, 'sheriff', {
    ease: '70',
    payAnnualCents: 9_000_000,
    payKind: 'salary',
    nextFilingDeadline: '2027-03-20',
  });
  const mayor = await office(ids.city, 'mayor', {
    ease: '50',
    payAnnualCents: 4_500_000,
    payKind: 'salary',
    hoursPerWeek: '20',
    fitsDayJob: 'yes',
  });
  await office(ids.city, 'city-council', { hoursPerWeek: '10', fitsDayJob: 'likely' });
  await office(town, 'city-council', { nextFilingDeadline: '2027-03-05' });
  await office(congress, 'us-house', { payAnnualCents: 17_400_000, payKind: 'salary' });
  const governor = await office(ids.state, 'governor', { ease: '10' });
  await office(water.id, 'water-district-board', { placeholder: true });
  await office(ids.city, 'mayor', { retiredAt: new Date('2027-03-01T00:00:00.000Z') });
  for (const id of [president, sheriff, mayor]) {
    await setOfficeIssues(db, id, [{ issueId: 'climate', relevance: 2 }]);
  }
  // Three seats fell empty in the term the last vote filled; the governor's is only likely open.
  for (const officeId of [vice, mayor, sheriff]) {
    await db.execute(sql`update offices set vacant_seats_up_next = 1 where id = ${officeId}::uuid`);
    await insertElection(db, { officeId, electionDate: '2025-11-04' });
    await insertOfficeholder(db, { officeId, until: '2027-02-01' });
  }
  await insertOfficeholder(db, { officeId: governor, termLimited: true, termEnd: '2028-12-31' });
  for (const officeId of [president, mayor]) {
    await insertNextVote(db, { officeId, voteOn: '2027-03-20' });
  }
  await insertNextVote(db, { officeId: sheriff, voteOn: '2027-06-20' });
}

beforeEach(async () => {
  await resetStorage();
  app = await createTestApp();
  app.deps.clock.set(NOW);
  const { db } = app.deps;
  await insertWorld();
  await prepareOverlapRuns(db, 100);
  for (const due of await selectDueOverlaps(db, 100)) {
    await db.transaction((tx) => recomputeOverlaps(tx, due));
  }
  const issues = await selectTileIssueIds(db);
  await refreshDistrictOfficeCounts(db, { state: 'ZZ', issues, today: TODAY });
  keys = await selectTileFilterKeys(db, { issues, now: NOW });
  await insertTileVersion(db, {
    version: VERSION,
    status: 'current',
    createdAt: NOW,
    activatedAt: NOW,
  });
});

/** The number of a place in the tile of its label point. */
async function numberOf(place: Place, z: number): Promise<DecodedFeature> {
  const [at] = await app.deps.db.execute<{ lng: number; lat: number }>(
    sql`select st_x(label_point) as lng, st_y(label_point) as lat from districts where id = ${ids[place]}::uuid`,
    'objects',
  );
  const { x, y } = tileOf([at?.lng ?? 0, at?.lat ?? 0], z);
  const path = `/tiles/${VERSION}/offices/${String(z)}/${String(x)}/${String(y)}.mvt`;
  const response = await requestTile(app, path, { headers: { 'accept-encoding': 'gzip' } });
  expect(response.status).toBe(200);
  const found = decodeTile(await gunzipIfNeeded(response), 'offices').filter(
    (feature) => feature.properties['district_id'] === ids[place],
  );
  expect(found, `${place} at zoom ${String(z)}`).toHaveLength(1);
  return found[0] as DecodedFeature; // one, as just checked
}

/** The number under a filter, summed from the keys of the version as the app sums it. */
function matching(feature: DecodedFeature, filter: Filter): number {
  const { passes = () => true, issue, deadlineWithin, openSeat, voteWithin } = filter;
  const bit = issue === undefined ? null : keys.issues.indexOf(issue);
  const kept = (profile: MatchProfile | undefined): boolean =>
    profile !== undefined && passes(profile) && (bit === null || profile.issues.includes(bit));
  const read = (prefix: string, texts: readonly string[], keep: (text: string) => boolean) =>
    texts.filter(keep).reduce((sum, text) => {
      const value = feature.properties[`${prefix}${text}`];
      return typeof value === 'number' ? sum + value : sum;
    }, 0);
  if (voteWithin !== undefined) {
    return read(MATCH_VOTE_PREFIX, keys.votes ?? [], (text) => {
      const entry = parseMatchVote(text);
      const day = entry?.voteDay ?? 0;
      return day >= TODAY_NUMBER && day <= TODAY_NUMBER + voteWithin && kept(entry?.profile);
    });
  }
  if (openSeat === true) {
    return read(MATCH_OPEN_PREFIX, keys.open ?? [], (text) => kept(parseMatchDay(text)?.profile));
  }
  if (deadlineWithin !== undefined) {
    return read(MATCH_DAY_PREFIX, keys.days, (text) => {
      const entry = parseMatchDay(text);
      const day = entry?.day ?? 0;
      return day >= TODAY_NUMBER && day <= TODAY_NUMBER + deadlineWithin && kept(entry?.profile);
    });
  }
  return read(MATCH_COUNT_PREFIX, keys.profiles, (text) =>
    kept(parseMatchProfile(text) ?? undefined),
  );
}

async function totalOf(place: Place, query: Record<string, string>): Promise<number> {
  const response = await app.request.get(`/v1/map/places/${ids[place]}`, { auth: null, query });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const answer = MapPlaceSchema.parse(JSON.parse(text));
  expect(answer.complete).toBe(true);
  return answer.total;
}

describe('the numbers of the map', () => {
  // By hand, in the order of FILTERS. The state leaves out the seat still to be named; the city holds
  // what covers it: its own two, the congress seat, the governor, the sheriff, the water board and
  // the nation's two.
  const EXPECTED: Readonly<Record<Place, readonly number[]>> = {
    state: [8, 3, 3, 1, 0, 5, 3, 2, 2, 2, 2, 3, 1, 2, 2],
    county: [9, 3, 3, 1, 1, 5, 3, 2, 2, 2, 2, 3, 1, 2, 2],
    city: [8, 3, 3, 1, 1, 5, 3, 2, 2, 2, 1, 3, 1, 2, 2],
  };

  it.each([
    ['state', [3, 4]],
    ['county', [5, 6, 7]],
    ['city', [8, 9, 10, 11, 12]],
  ] as const)('the number of a %s is the total that opens with it', async (place, zooms) => {
    const totals: number[] = [];
    for (const filter of Object.values(FILTERS)) {
      totals.push(await totalOf(place, filter.query));
    }
    expect(totals).toEqual(EXPECTED[place]);
    for (const z of zooms) {
      const number = await numberOf(place, z);
      expect(number.properties).toMatchObject({ cluster: true, kind: place, count: totals[0] });
      expect(
        Object.values(FILTERS).map((filter) => matching(number, filter)),
        `zoom ${String(z)}`,
      ).toEqual(totals);
      expect(number.properties[countKey('climate')]).toBe(totals[1]);
    }
  });

  it('the pins of zoom 13 hold no office of the nation', async () => {
    const { x, y } = tileOf(NEAR, 13);
    const path = `/tiles/${VERSION}/offices/13/${String(x)}/${String(y)}.mvt`;
    const response = await requestTile(app, path, { headers: { 'accept-encoding': 'gzip' } });
    const [pin] = decodeTile(await gunzipIfNeeded(response), 'offices');
    expect(pin?.properties).toMatchObject({ cluster: false, district_id: ids.city, count: 2 });
  });
});

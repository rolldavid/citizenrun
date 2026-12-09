import {
  RECORD_MARKER,
  captureStatements,
  clearMoneyTables,
  clearRecordTables,
  insertConsents,
  insertMoneySurfaceFixture,
  insertRecordSurfaceFixture,
  insertUser,
  isRecordsLiveStatement,
  setUserDistricts,
  setUserIssues,
  statementsNamingFeatureTables,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture, RecordSurfaceFixture } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../services/records/context.ts';
import {
  RECORD_KEYS,
  bodyKeys,
  diffPaths,
  districtOf,
  documentSchemas,
  isFeaturedPath,
  maskFeatured,
  propertyNames,
} from './record-boundary.fixtures.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestAuth } from '../testing/request.ts';

// TEST-money-no-ranking and TEST-records-no-ranking, the API paths (CTL-109, INV-73, INV-85, as
// D-948 reads them). No reader of a money or record table exists yet on these paths, so each reads
// no table of the feature but the card path's one statement (`recordsLiveOfficeIds`), and answers
// the same with those tables emptied, the featured officeholder aside (12c 13.1). A change that adds
// a reader here replaces that path's case with one proving its reader applies the switch, the
// scope rules, the holds and the race rule. The feed, suggestions and the og input are built later;
// their cases join this file with them.

const IOS = 'ios/1.4.0';
const FLAG_CACHE_MS = 30_000;

/** The ranking and listing reads of the API, each as a signed-in user with issues reaches it. */
const PATHS: readonly { name: string; path: string; query: Record<string, string> }[] = [
  { name: 'explore', path: '/v1/explore', query: {} },
  { name: 'offices by opportunity', path: '/v1/offices', query: { sort: 'opportunity' } },
  {
    name: 'the nation by opportunity',
    path: '/v1/offices',
    query: { sort: 'opportunity', scope: 'nation' },
  },
  { name: 'search for the marker', path: '/v1/search', query: { q: 'Zqxmoney' } },
  { name: 'search for the holder', path: '/v1/search', query: { q: 'Fixture Moneyholder' } },
];

// Values a response may carry that change on each request whatever the tables hold.
const VOLATILE_KEYS: ReadonlySet<string> = new Set(['searchId']);

let app: TestApp;
let fixture: MoneySurfaceFixture;
let auth: TestAuth;
let userId: string;

beforeEach(async () => {
  app = await createTestApp();
  fixture = await insertMoneySurfaceFixture(app.deps.db);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
  // A user whose districts hold the fixture office, with issues.
  const [office] = await app.deps.db.execute<{ district_id: string }>(
    sql`select district_id from offices where id = ${fixture.officeId}::uuid`,
    'objects',
  );
  const user = await insertUser(app.deps.db);
  userId = user.id;
  await insertConsents(app.deps.db, user.id);
  await setUserIssues(app.deps.db, user.id);
  await setUserDistricts(app.deps.db, user.id, [office?.district_id ?? '']);
  auth = await signIn(app.deps.db, user, 'bearer');
});

function withoutVolatile(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutVolatile);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !VOLATILE_KEYS.has(key))
        .map(([key, child]) => [key, withoutVolatile(child)]),
    );
  }
  return value;
}

async function readAll(): Promise<{ bodies: Map<string, unknown>; statements: string[] }> {
  const bodies = new Map<string, unknown>();
  const { statements } = await captureStatements(async () => {
    for (const { name, path, query } of PATHS) {
      const response = await app.request.get(path, { auth, client: IOS, query });
      const text = await response.text();
      expect(response.status, `${name}: ${text.slice(0, 200)}`).toBe(200);
      bodies.set(name, withoutVolatile(JSON.parse(text)));
    }
  });
  return { bodies, statements };
}

describe('the API ranking paths read no money', () => {
  it('reads no table of the feature', async () => {
    const { bodies, statements } = await readAll();
    expect(statements.length).toBeGreaterThan(0);
    expect(statementsNamingFeatureTables(statements)).toEqual([]);
    // The nation's list reaches the fixture office: the capture covered a path that lists it.
    expect(JSON.stringify(bodies.get('the nation by opportunity'))).toContain(fixture.officeId);
  });

  it("the same output with the feature's tables emptied", async () => {
    const filled = await readAll();
    await clearMoneyTables(app.deps.db);
    resetRecordContextCache();
    const emptied = await readAll();
    for (const { name } of PATHS) {
      expect(emptied.bodies.get(name), name).toEqual(filled.bodies.get(name));
    }
  });

  it('no person is ranked by money on these paths', async () => {
    const { bodies } = await readAll();
    for (const [name, body] of bodies) {
      const text = JSON.stringify(body);
      expect(text, name).not.toContain('Zqxmoney');
      expect(text, name).not.toContain('987654321');
    }
  });
});

// TEST-records-no-ranking (12c 13.2 items 1 to 4, CTL-109, INV-73, INV-85 as D-948 reads them).

/** The ranking and listing reads of the API on the record fixture. */
const RECORD_PATHS: readonly { name: string; path: string; query: Record<string, string> }[] = [
  ...PATHS.filter((each) => each.path !== '/v1/search'),
  { name: 'search for the record marker', path: '/v1/search', query: { q: RECORD_MARKER } },
  {
    name: 'search for the record holder',
    path: '/v1/search',
    query: { q: 'Fixture Recordholder' },
  },
];

/** The surface shapes of the document that carry no record key (12c 13.2 item 4). */
const RECORD_SURFACE_SCHEMAS = [
  'OfficeSummary',
  'OfficeExploreItem',
  'ExploreItem',
  'OfficeSearchItem',
  'SearchItem',
  'SearchResult',
  'NotificationView',
];

describe('the API ranking paths read no record', () => {
  let record: RecordSurfaceFixture;

  beforeEach(async () => {
    record = await insertRecordSurfaceFixture(app.deps.db);
    resetRecordContextCache();
    app.deps.clock.advance(FLAG_CACHE_MS);
    // The user's districts hold both fixture offices.
    await setUserDistricts(app.deps.db, userId, [
      await districtOf(app.deps.db, fixture.officeId),
      await districtOf(app.deps.db, record.officeId),
    ]);
  });

  type Read = { body: unknown; statements: string[] };

  /** Each path read once, with the statements its request sent. The clock does not move. */
  async function readEach(): Promise<Map<string, Read>> {
    const reads = new Map<string, Read>();
    for (const { name, path, query } of RECORD_PATHS) {
      const { result, statements } = await captureStatements(async () => {
        const response = await app.request.get(path, { auth, client: IOS, query });
        const text = await response.text();
        expect(response.status, `${name}: ${text.slice(0, 200)}`).toBe(200);
        return withoutVolatile(JSON.parse(text));
      });
      reads.set(name, { body: result, statements });
    }
    return reads;
  }

  it("reads no record table but the card path's one statement", async () => {
    const reads = await readEach();
    const marked: string[] = [];
    for (const [name, { body, statements }] of reads) {
      expect(statements.length, name).toBeGreaterThan(0);
      expect(
        statementsNamingFeatureTables(statements, { allowRecordsLiveOfficeIds: true }),
        name,
      ).toEqual([]);
      if (statements.some(isRecordsLiveStatement)) {
        marked.push(name);
        // Only a path that builds an OfficeSummary sends it.
        expect(JSON.stringify(body), name).toContain('featuredOfficeholder');
      }
    }
    // The nation's list reaches the record office, whose body is live: the card read ran there.
    expect(JSON.stringify(reads.get('the nation by opportunity')?.body)).toContain(record.officeId);
    expect(marked).toContain('the nation by opportunity');
  });

  it('the same output with the record tables emptied', async () => {
    const filled = await readEach();
    await clearRecordTables(app.deps.db);
    resetRecordContextCache();
    const emptied = await readEach();
    for (const { name } of RECORD_PATHS) {
      expect(maskFeatured(emptied.get(name)?.body), name).toEqual(
        maskFeatured(filled.get(name)?.body),
      );
    }
  });

  it('the masked difference is exactly the featured officeholder', async () => {
    const filled = await readEach();
    await clearRecordTables(app.deps.db);
    resetRecordContextCache();
    const emptied = await readEach();
    const differing: string[] = [];
    for (const { name } of RECORD_PATHS) {
      differing.push(
        ...diffPaths(filled.get(name)?.body, emptied.get(name)?.body).map(
          (path) => `${name}${path}`,
        ),
      );
    }
    // With the body live the record office shows no featured officeholder; emptied, it shows one.
    expect(differing.some((path) => path.endsWith('.featuredOfficeholder'))).toBe(true);
    expect(differing.filter((path) => !isFeaturedPath(path))).toEqual([]);
    const nation = filled.get('the nation by opportunity')?.body;
    const live = JSON.stringify(nation);
    expect(live).toContain(record.officeId);
    expect(live).not.toContain(record.holderId);
    expect(JSON.stringify(emptied.get('the nation by opportunity')?.body)).toContain(
      record.holderId,
    );
  });

  it('no surface schema or body carries a record key or a record value', async () => {
    const schemas = documentSchemas();
    for (const name of RECORD_SURFACE_SCHEMAS) {
      expect(schemas[name], name).toBeDefined();
      const names = propertyNames(schemas, schemas[name]);
      expect(names.size, name).toBeGreaterThan(0);
      expect(
        RECORD_KEYS.filter((key) => names.has(key)),
        name,
      ).toEqual([]);
    }
    for (const [name, { body }] of await readEach()) {
      const keys = bodyKeys(body);
      expect(
        RECORD_KEYS.filter((key) => keys.has(key)),
        name,
      ).toEqual([]);
      expect(JSON.stringify(body).toLowerCase(), name).not.toContain(RECORD_MARKER.toLowerCase());
    }
  });
});

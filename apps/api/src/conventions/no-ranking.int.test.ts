import {
  captureStatements,
  clearMoneyTables,
  insertConsents,
  insertMoneySurfaceFixture,
  insertUser,
  setUserDistricts,
  setUserIssues,
  statementsNamingFeatureTables,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../services/records/context.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestAuth } from '../testing/request.ts';

// TEST-money-no-ranking, the API paths (CTL-109, INV-73, INV-85, as D-948
// reads them). No reader of a money table exists yet on these paths, so each reads no table of the
// feature and answers the same with those tables emptied. A change that adds a reader here
// replaces that path's case with one proving its reader applies the switch, the holds and the race
// rule. The feed, suggestions and the og input are built later; their cases join this file with
// them.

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

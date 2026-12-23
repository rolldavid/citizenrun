import {
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertUser,
  insertZipCentroid,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, ExploreItemPageSchema } from '@citizenrun/shared';
import type { ErrorCode, ExploreItemPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { findTextInTables } from '../../testing/find-in-tables.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-EXP-06 POST /v1/explore/query, on factory rows of two fixture states. The ZIP code's centre is
// inside one district of ZZ; another district of ZZ and one of ZY are outside it.

const PATH = '/v1/explore/query';
const ZIP = '00034';
const SQUARE =
  'POLYGON((-40.000 30.000,-39.990 30.000,-39.990 30.010,-40.000 30.010,-40.000 30.000))';

let testApp: TestApp;
let world: { home: string; homeDistrict: string; state: string; nation: string };

beforeEach(async () => {
  testApp = await createTestApp();
  const { db } = testApp.deps;
  await db.execute(sql`insert into state_rules (state) values ('ZY') on conflict do nothing`);
  const homeDistrict = await insertDistrict(db, { wkt: SQUARE });
  const other = await insertJurisdiction(db, { state: 'ZY' });
  world = {
    home: (await insertOffice(db, { districtId: homeDistrict.id })).id,
    homeDistrict: homeDistrict.id,
    state: (await insertOffice(db)).id,
    nation: (await insertOffice(db, { jurisdictionId: other.id, state: 'ZY' })).id,
  };
  await insertZipCentroid(db, { zip: ZIP });
});

function query(auth: TestAuth | null, body: unknown): Promise<TestResponse> {
  return testApp.request.post(PATH, { auth, body });
}

async function pageOf(auth: TestAuth | null, body: unknown): Promise<ExploreItemPage> {
  const response = await query(auth, body);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return ExploreItemPageSchema.parse(JSON.parse(text));
}

function idsOf(page: ExploreItemPage): string[] {
  return page.items.flatMap((item) => (item.kind === 'office' ? [item.office.id] : []));
}

async function expectEnvelope(
  response: TestResponse,
  code: ErrorCode,
  fields?: Record<string, string>,
): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, ...(fields === undefined ? {} : { fields }) } });
}

describe('POST /v1/explore/query', () => {
  it("the ZIP code's districts come first, then its state, then the nation", async () => {
    expect(idsOf(await pageOf(null, { zip: ZIP }))).toEqual([
      world.home,
      world.state,
      world.nation,
    ]);
  });

  it('pages through every office once', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: ExploreItemPage = await pageOf(null, {
        zip: ZIP,
        limit: 1,
        ...(cursor === null ? {} : { cursor }),
      });
      seen.push(...idsOf(page));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual([world.home, world.state, world.nation]);
  });

  it("a signed-in person's own districts are not read", async () => {
    const { db } = testApp.deps;
    const user = await insertUser(db);
    const elsewhere = await insertDistrict(db);
    const own = await insertOffice(db, { districtId: elsewhere.id });
    await setUserDistricts(db, user.id, [elsewhere.id]);
    const auth = await signIn(db, user, 'bearer');
    const ids = idsOf(await pageOf(auth, { zip: ZIP }));
    expect(ids[0]).toBe(world.home);
    expect(ids).toContain(own.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rejects invalid input', async () => {
    await expectEnvelope(await query(null, {}), 'invalid_request', { zip: 'required' });
    for (const zip of ['0003', '000341', 'abcde', '0003 ']) {
      await expectEnvelope(await query(null, { zip }), 'invalid_request', {
        zip: 'invalid_format',
      });
    }
    await expectEnvelope(await query(null, { zip: '00099' }), 'invalid_request', {
      zip: 'invalid_value',
    });
    await expectEnvelope(await query(null, { zip: ZIP, cursor: 'x' }), 'invalid_cursor');
  });

  it('a session that is not valid is 401', async () => {
    await expectEnvelope(
      await query({ kind: 'bearer', token: 'A'.repeat(43) }, { zip: ZIP }),
      'unauthenticated',
    );
  });

  it('the ZIP code reaches no log line and no table', async () => {
    const { db } = testApp.deps;
    const before = await findTextInTables(db, ZIP);
    await pageOf(null, { zip: ZIP });
    await query(null, { zip: ZIP, cursor: 'x' });
    expect(before).toContain('zip_centroids.zip');
    expect(await findTextInTables(db, ZIP)).toEqual(before);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(JSON.stringify(line.parsed)).not.toContain(ZIP);
    }
  });
});

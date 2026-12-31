import { insertUser, setUserDistricts } from '@citizenrun/db/testing';
import { ExploreItemPageSchema } from '@citizenrun/shared';
import { expect, it, vi } from 'vitest';
import type { Reader } from '../../middleware/daily-reads.ts';
import type { Viewer } from '../../middleware/session.ts';
import { resolveSession } from '../../middleware/session.ts';
import { keepStandIn } from '../../services/explore/stand-in.ts';
import { insertRankedFixture } from '../../services/explore/testing/ranked-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';
import { exploreOwn, EXPLORE_OWN_WAIT_MS } from './explore-own.ts';

const NOW = new Date('2027-03-05T12:00:00.000Z');
/** Longer than any read here takes. */
const PATIENT_MS = 30_000;

type Person = { viewer: Viewer; reader: Reader; auth: TestAuth };

async function personIn(testApp: TestApp, districtIds: readonly string[]): Promise<Person> {
  const { db } = testApp.deps;
  const user = await insertUser(db);
  await setUserDistricts(db, user.id, districtIds);
  const auth = await signIn(db, user, 'cookie', { expiresAt: new Date('2027-06-01T00:00:00Z') });
  const viewer = await resolveSession(db, auth.token, NOW);
  if (viewer === null) throw new Error('The session is not there.');
  return { viewer, auth, reader: { userId: user.id, addrHash: null, networkHash: null } };
}

async function start(): Promise<{ testApp: TestApp; districts: string[] }> {
  const testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
  const { offices } = await insertRankedFixture(testApp.deps.db);
  const districts = offices.flatMap(({ districtId }) => (districtId === null ? [] : [districtId]));
  return { testApp, districts };
}

it("is the answer the person gets to the app's first question, item for item", async () => {
  const { testApp, districts } = await start();
  for (const own of [districts.slice(0, 2), districts.slice(-2), []]) {
    const { viewer, reader, auth } = await personIn(testApp, own);
    const asked = await testApp.request.get('/v1/explore', { auth, query: { allIssues: 'true' } });
    const answer = ExploreItemPageSchema.parse(await asked.json());
    const written = await exploreOwn(testApp.deps, viewer, reader, NOW, PATIENT_MS);
    expect(written?.page.items.length).toBeGreaterThan(8);
    expect(ExploreItemPageSchema.parse(written?.page)).toEqual(answer);
  }
});

it('is not waited for longer than the page waits', async () => {
  expect(EXPLORE_OWN_WAIT_MS).toBeLessThanOrEqual(400);
  const { testApp, districts } = await start();
  const { viewer, reader } = await personIn(testApp, districts.slice(0, 1));
  expect(await exploreOwn(testApp.deps, viewer, reader, NOW, 0)).toBeNull();
  expect(await exploreOwn(testApp.deps, viewer, reader, NOW, PATIENT_MS)).not.toBeNull();
});

it("holds nobody the offices of everybody, given while the database is too busy for the person's own", async () => {
  const { testApp, districts } = await start();
  const { viewer, reader } = await personIn(testApp, districts.slice(0, 1));
  const everybodys = await exploreOwn(testApp.deps, viewer, reader, NOW, PATIENT_MS);
  if (everybodys === null) throw new Error('There is no list.');
  keepStandIn(testApp.deps, everybodys.page, NOW);
  const busy = Object.assign(new Error('busy'), { code: '57014' });
  const warn = vi.spyOn(testApp.deps.logger, 'warn');
  const failing = vi.spyOn(testApp.deps.db, 'execute').mockRejectedValue(busy);
  expect(await exploreOwn(testApp.deps, viewer, reader, NOW, PATIENT_MS)).toBeNull();
  failing.mockRestore();
  expect(warn).toHaveBeenCalled();
});

import {
  insertBlock,
  insertPost,
  insertPostTag,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { ExploreItemPageSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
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
  await insertRankedFixture(testApp.deps.db);
  const rows = await testApp.deps.db.execute<{ id: string }>(
    sql`select distinct district_id as id, state from offices
        where district_id is not null and not placeholder and retired_at is null order by state, id`,
    'objects',
  );
  return { testApp, districts: rows.map(({ id }) => id) };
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

it('holds no post, whoever wrote it, and no office that was taken down', async () => {
  const { testApp, districts } = await start();
  const { db } = testApp.deps;
  const own = districts.slice(0, 2);
  const first = await personIn(testApp, own);
  const before = await exploreOwn(testApp.deps, first.viewer, first.reader, NOW, PATIENT_MS);
  const [gone, kept] = (before?.page.items ?? []).flatMap((item) =>
    item.kind === 'office' ? [item.office] : [],
  );
  if (gone === undefined || kept === undefined) throw new Error('There are no offices.');
  const [blocked, author] = [await insertUser(db), await insertUser(db)];
  for (const { id } of [blocked, author]) {
    const post = await insertPost(db, {
      authorId: id,
      createdAt: new Date('2027-03-04T12:00:00Z'),
    });
    await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: kept.id });
  }
  await db.execute(sql`update offices set retired_at = ${NOW} where id = ${gone.id}::uuid`);
  const next = await personIn(testApp, own);
  await insertBlock(db, { blockerId: next.reader.userId ?? '', blockedId: blocked.id });
  const after = await exploreOwn(testApp.deps, next.viewer, next.reader, NOW, PATIENT_MS);
  expect(after?.page.items.length).toBeGreaterThan(8);
  const written = JSON.stringify(after);
  for (const hidden of [gone.id, blocked.id, author.id, '"kind":"post"']) {
    expect(written).not.toContain(hidden);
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

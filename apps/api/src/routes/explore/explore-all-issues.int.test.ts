import { refreshOfficeOpeningOrder } from '@citizenrun/db';
import {
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertUser,
  insertZipCentroid,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, ExploreItemPageSchema } from '@citizenrun/shared';
import type { ExploreItemPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DAILY_FLUSH_UNITS as READS_BEFORE_A_COUNT,
  dailyReadsSettled,
} from '../../middleware/daily-reads.ts';
import { readWindow, userKey } from '../../middleware/rate-limit-store.ts';
import { startStandInKeeper } from '../../services/explore/keep-stand-in.ts';
import { OPENING_PATIENCE_MS } from '../../services/explore/stand-in.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// Explore with no issue filter (`allIssues`): likes choose and order the first offices and never leave one
// out. Offices of 40 states and 12 kinds, each with an issue or none and a record or none.

const NOW = new Date('2027-03-05T12:00:00.000Z');
const TODAY = '2027-03-05';
const ISSUES = ['schools', 'transit', 'climate'] as const;
const OFFICES = 120;

let testApp: TestApp;
/** The offices, the strongest first, with what each has. */
let world: { id: string; issue: string | null; complete: boolean }[];

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
  const { db } = testApp.deps;
  const states = await db.execute<{ state: string }>(
    sql`select state::text as state from state_rules order by state limit 40`,
    'objects',
  );
  const types = await db.execute<{ id: string }>(
    sql`select id from office_types where id not in
        ('trial-judge', 'state-appellate-judge', 'district-attorney', 'attorney-general')
        order by id limit 12`,
    'objects',
  );
  world = [];
  for (let n = 0; n < OFFICES; n += 1) {
    // The first fifth has neither, so a blend differs from the plain order.
    const issue = n < 24 ? null : (ISSUES[n % 5] ?? null);
    const complete = n >= 24 && n % 4 === 0;
    const { id } = await insertOffice(db, {
      state: states[n % states.length]?.state ?? '',
      officeTypeId: types[n % types.length]?.id ?? '',
      title: 'Fixture Seat',
      scale: '0.5',
      pivot: '1',
      termFactor: '1',
      ease: '50',
      rankBase: (0.9 - n * 0.005).toFixed(3),
      completeness: complete ? 'complete' : null,
    });
    if (issue !== null) {
      await setOfficeIssues(db, id, [{ issueId: issue, relevance: 3 }]);
    }
    world.push({ id, issue, complete });
  }
  await refreshOfficeOpeningOrder(db, TODAY);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function person(likes: readonly string[], districtIds: readonly string[] = []) {
  const user = await insertUser(testApp.deps.db);
  await setUserIssues(
    testApp.deps.db,
    user.id,
    likes.map((issueId) => ({ issueId, starred: false })),
  );
  if (districtIds.length > 0) {
    await setUserDistricts(testApp.deps.db, user.id, districtIds);
  }
  return {
    userId: user.id,
    auth: await signIn(testApp.deps.db, user, 'bearer', {
      expiresAt: new Date('2027-06-01T00:00:00.000Z'),
    }),
  };
}

type Query = Record<string, string>;
const explore = (auth: TestAuth | null, query: Query = {}): Promise<TestResponse> =>
  testApp.request.get('/v1/explore', { auth, query: { allIssues: 'true', ...query } });

async function read(response: TestResponse): Promise<ExploreItemPage> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return ExploreItemPageSchema.parse(JSON.parse(text));
}

const idsOf = (page: ExploreItemPage): string[] =>
  page.items.flatMap((item) => (item.kind === 'office' ? [item.office.id] : []));

async function everyPage(auth: TestAuth | null, query: Query = {}): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = query.cursor ?? null;
  do {
    const page: ExploreItemPage = await read(
      await explore(auth, { ...query, ...(cursor === null ? {} : { cursor }) }),
    );
    ids.push(...idsOf(page));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return ids;
}

const office = (id: string | undefined) => world.find((one) => one.id === id);
const sorted = (ids: readonly string[]): string[] => [...ids].sort();

async function expectError(
  response: TestResponse,
  code: 'invalid_cursor' | 'invalid_request',
): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(ErrorEnvelopeSchema.parse(await response.json()).error.code).toBe(code);
}

describe('GET /v1/explore?allIssues=true', () => {
  it('puts a liked issue in every other place and complete records between, the issues in turn', async () => {
    const { auth } = await person(['schools', 'transit']);
    const first = idsOf(await read(await explore(auth, { limit: '16' })));
    const kinds = first.map((id, at) => (at % 2 === 0 ? office(id)?.issue : office(id)?.complete));
    expect(kinds).toEqual(
      Array.from({ length: 16 }, (_unused, at) =>
        at % 2 === 1 ? true : at % 4 === 0 ? kinds[0] : kinds[2],
      ),
    );
    expect(new Set([kinds[0], kinds[2]])).toEqual(new Set(['schools', 'transit']));
  });

  it('holds every office once, whatever is liked, in pages of any size', async () => {
    const everyone = sorted(world.map((one) => one.id));
    for (const [likes, limit] of [
      [[], '24'],
      [['schools'], '7'],
      [[...ISSUES], '48'],
    ] as const) {
      const { auth } = await person(likes);
      const ids = await everyPage(auth, { limit });
      expect(new Set(ids).size).toBe(ids.length);
      expect(sorted(ids)).toEqual(everyone);
    }
    expect(sorted(await everyPage(null))).toEqual(everyone);
  }, 60_000);

  it('gives a person who likes nothing, and a visitor, the complete records first', async () => {
    const { auth } = await person([]);
    const complete = world.filter((one) => one.complete).length;
    for (const viewer of [auth, null]) {
      const ids = await everyPage(viewer);
      expect(ids.slice(0, complete).every((id) => office(id)?.complete)).toBe(true);
    }
  });

  it('goes on after the first offices in the order everyone has', async () => {
    const { auth } = await person(['schools']);
    const ids = await everyPage(auth);
    const plain = (
      await testApp.deps.db.execute<{ id: string }>(
        sql`select o.id from offices o left join office_opening_order w on w.office_id = o.id
            order by w.place nulls last, o.rank_base desc, o.id`,
        'objects',
      )
    ).map((row) => row.id);
    const window = new Set(ids.slice(0, 48));
    expect(ids.slice(48)).toEqual(plain.filter((id) => !window.has(id)));
  });

  it('leaves an app that does not ask for it with the grid it had', async () => {
    const { auth } = await person(['schools']);
    const page = await read(await testApp.request.get('/v1/explore', { auth }));
    expect(idsOf(page).every((id) => office(id)?.issue === 'schools')).toBe(true);
  });

  it('is what the first pages of one issue are not: a chosen issue still filters', async () => {
    const { auth } = await person(['schools']);
    await expectError(await explore(auth, { issue: 'transit' }), 'invalid_request');
    const page = await read(
      await testApp.request.get('/v1/explore', { auth, query: { issue: 'transit' } }),
    );
    expect(idsOf(page).every((id) => office(id)?.issue === 'transit')).toBe(true);
  });

  it('refuses the cursor of a set of likes that has changed since, on any page', async () => {
    const { userId, auth } = await person(['schools']);
    const first = await read(await explore(auth, { limit: '10' }));
    const cursor = first.nextCursor ?? '';
    await read(await explore(auth, { limit: '48', cursor }));
    const later = (await read(await explore(auth, { limit: '48', cursor }))).nextCursor ?? '';
    expect(later).not.toBe('');
    await setUserIssues(testApp.deps.db, userId, [{ issueId: 'transit', starred: false }]);
    await expectError(await explore(auth, { cursor }), 'invalid_cursor');
    await expectError(await explore(auth, { cursor: later }), 'invalid_cursor');
    // A cursor of this list is none of the filtered one.
    const filtered = await testApp.request.get('/v1/explore', { auth, query: { cursor: later } });
    await expectError(filtered, 'invalid_cursor');
  });

  it('refuses a changed set of likes in every phase, so no office is lost on the way', async () => {
    const { db } = testApp.deps;
    await db.execute(sql`insert into state_rules (state) values ('ZX') on conflict do nothing`);
    const jurisdiction = await insertJurisdiction(db, { state: 'ZX' });
    const seat = async (districtId: string, n: number) => {
      const { id } = await insertOffice(db, {
        districtId,
        state: 'ZX',
        rankBase: (0.8 - n * 0.01).toFixed(3),
        scale: '0.5',
        pivot: '1',
        termFactor: '1',
        ease: '50',
      });
      await setOfficeIssues(db, id, [{ issueId: ISSUES[n % 2] ?? 'schools', relevance: 3 }]);
      return id;
    };
    const home = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const mine = await Promise.all([0, 1, 2].map((n) => seat(home.id, n)));
    const elsewhere = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const near: string[] = [];
    for (let n = 0; n < 60; n += 1) near.push(await seat(elsewhere.id, n));
    const { userId, auth } = await person(['schools'], [home.id]);
    // One cursor that ends in each phase.
    const cursorAfter = async (limits: readonly string[]): Promise<string> => {
      let cursor: string | null = null;
      for (const limit of limits) {
        const page: ExploreItemPage = await read(
          await explore(auth, { limit, ...(cursor === null ? {} : { cursor }) }),
        );
        cursor = page.nextCursor;
      }
      return cursor ?? '';
    };
    const cursors = {
      mine: await cursorAfter(['2']),
      state: await cursorAfter(['20', '20']),
      nation: await cursorAfter(['48', '48']),
    };
    for (const [phase, cursor] of Object.entries(cursors)) {
      const text = Buffer.from(cursor, 'base64url').toString('utf8');
      expect(JSON.parse(text), phase).toMatchObject({ ph: phase });
      await read(await explore(auth, { cursor }));
    }
    await setUserIssues(db, userId, [{ issueId: 'transit', starred: false }]);
    for (const cursor of Object.values(cursors)) {
      await expectError(await explore(auth, { cursor }), 'invalid_cursor');
    }
    // Begun again, the list holds every one of them.
    const ids = new Set(await everyPage(auth, { limit: '20' }));
    expect([...mine, ...near].filter((id) => !ids.has(id))).toEqual([]);
  });

  it("a visitor's list goes on after a scoring run, and loses no office", async () => {
    for (const limits of [['10'], ['24', '24', '24']]) {
      let cursor: string | null = null;
      const seen = new Set<string>();
      for (const limit of limits) {
        const page: ExploreItemPage = await read(
          await explore(null, { limit, ...(cursor === null ? {} : { cursor }) }),
        );
        for (const id of idsOf(page)) seen.add(id);
        cursor = page.nextCursor;
      }
      await testApp.deps.db.execute(
        sql`update offices set rank_base = ${limits.length === 1 ? 0.99 : 0.98}, completeness = 'complete'
            where id = ${world.at(-limits.length)?.id}::uuid`,
      );
      await refreshOfficeOpeningOrder(testApp.deps.db, TODAY);
      const next = await read(await explore(null, { cursor: cursor ?? '', limit: '24' }));
      expect(next.items).toHaveLength(24);
      const rest = await everyPage(null, { cursor: next.nextCursor ?? '' });
      for (const id of [...idsOf(next), ...rest]) seen.add(id);
      // Inside the first offices the list begins again and brings every one; after them it goes on.
      if (limits.length === 1) expect(seen.size).toBe(OFFICES);
      else expect(seen.size).toBeGreaterThanOrEqual(OFFICES - 1);
    }
  });

  it('refuses the cursor of an order that a scoring run has changed since', async () => {
    const { auth } = await person(['schools']);
    const cursor = (await read(await explore(auth, { limit: '10' }))).nextCursor ?? '';
    await testApp.deps.db.execute(
      sql`update offices set rank_base = 0.99, completeness = 'complete' where id = ${world.at(-1)?.id}::uuid`,
    );
    await refreshOfficeOpeningOrder(testApp.deps.db, TODAY);
    await expectError(await explore(auth, { cursor }), 'invalid_cursor');
  });

  it('writes no like into the cursor or the log', async () => {
    const { auth } = await person([...ISSUES]);
    const page = await read(await explore(auth, { limit: '10' }));
    const cursor = Buffer.from(page.nextCursor ?? '', 'base64url').toString('utf8');
    expect(cursor).toContain('"b"');
    for (const issue of ISSUES) {
      expect(cursor).not.toContain(issue);
      expect(testApp.logs.some((line) => line.raw.includes(issue))).toBe(false);
    }
  });

  it('begins with the opening order while no scoring run has made the buckets', async () => {
    const { db } = testApp.deps;
    await db.execute(sql`delete from office_bucket_order`);
    const opening = await db.execute<{ id: string }>(
      sql`select office_id as id from office_opening_order order by place limit 24`,
      'objects',
    );
    const { auth } = await person(['schools']);
    expect(idsOf(await read(await explore(auth)))).toEqual(opening.map((row) => row.id));
    await db.execute(sql`delete from office_opening_order`);
    expect(await everyPage(auth)).toHaveLength(OFFICES);
  });

  it("blends a person's own districts first, then their state, then the nation, each office once", async () => {
    const { db } = testApp.deps;
    await db.execute(sql`insert into state_rules (state) values ('ZX') on conflict do nothing`);
    const jurisdiction = await insertJurisdiction(db, { state: 'ZX' });
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const mine: string[] = [];
    for (let n = 0; n < 8; n += 1) {
      const { id } = await insertOffice(db, {
        districtId: district.id,
        state: 'ZX',
        scale: '0.5',
        pivot: '1',
        termFactor: '1',
        ease: '50',
        rankBase: (0.9 - n * 0.01).toFixed(3),
        completeness: n === 6 ? 'complete' : n === 7 ? 'partial' : 'minimal',
      });
      mine.push(id);
    }
    await setOfficeIssues(db, mine[5] ?? '', [{ issueId: 'schools', relevance: 2 }]);
    const { auth } = await person(['schools'], [district.id]);
    const ids = await everyPage(auth);
    // The liked one, the complete one, then the partial one, then the others by strength.
    expect(ids.slice(0, 3)).toEqual([mine[5], mine[6], mine[7]]);
    expect(sorted(ids.slice(0, 8))).toEqual(sorted(mine));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(OFFICES + mine.length);
  });

  it('blends one state and keeps to it', async () => {
    const { auth } = await person(['schools']);
    const [state] = await testApp.deps.db.execute<{ state: string }>(
      sql`select state::text as state from offices where id = ${world[25]?.id}::uuid`,
      'objects',
    );
    const ids = await everyPage(auth, { scope: 'state', state: state?.state ?? '' });
    const there = await testApp.deps.db.execute<{ id: string }>(
      sql`select id from offices where state in (${state?.state}, 'US')`,
      'objects',
    );
    expect(sorted(ids)).toEqual(sorted(there.map((row) => row.id)));
  });
});

describe('POST /v1/explore/query with allIssues', () => {
  it('blends the districts of the ZIP code and reads every office once', async () => {
    const { db } = testApp.deps;
    // Away from the squares the factory gives its districts.
    const wkt =
      'POLYGON((-20.000 10.000,-19.990 10.000,-19.990 10.010,-20.000 10.010,-20.000 10.000))';
    const district = await insertDistrict(db, { wkt });
    const plain = await insertOffice(db, { districtId: district.id, rankBase: '0.900' });
    const complete = await insertOffice(db, {
      districtId: district.id,
      rankBase: '0.100',
      completeness: 'complete',
    });
    await insertZipCentroid(db, { zip: '00034', lng: -19.995, lat: 10.005 });
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page: ExploreItemPage = await read(
        await testApp.request.post('/v1/explore/query', {
          auth: null,
          body: { zip: '00034', allIssues: true, ...(cursor === null ? {} : { cursor }) },
        }),
      );
      ids.push(...idsOf(page));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(ids.slice(0, 2)).toEqual([complete.id, plain.id]);
    expect(new Set(ids).size).toBe(OFFICES + 2);
    expect(ids).toHaveLength(OFFICES + 2);
  });
});

describe('the first page while the database is busy', () => {
  /** Every statement that reads `table` is cut off at its time limit from here on. */
  function busyFor(table: string): void {
    const { db } = testApp.deps;
    const execute = db.execute.bind(db) as (...args: unknown[]) => unknown;
    const dialect = new PgDialect();
    const cutOff = Object.assign(new Error('canceled'), { code: '57014' });
    vi.spyOn(db, 'execute').mockImplementation(((query: SQL, ...rest: unknown[]) =>
      dialect.sqlToQuery(query).sql.includes(table)
        ? Promise.reject(cutOff)
        : execute(query, ...rest)) as typeof db.execute);
  }

  async function keepStandInNow(): Promise<void> {
    const keeper = startStandInKeeper(testApp.deps);
    await keeper.refresh();
    await keeper.stop();
  }

  it("gives everyone's offices, marked, and then the person's own list from its start", async () => {
    const district = await insertDistrict(testApp.deps.db);
    const mine = await insertOffice(testApp.deps.db, {
      districtId: district.id,
      rankBase: '0.001',
    });
    const { auth } = await person(['schools'], [district.id]);
    await keepStandInNow();
    busyFor('user_districts');
    const page = await read(await explore(auth));
    expect(page.standIn).toBe(true);
    expect(idsOf(page)).toHaveLength(24);
    expect(idsOf(page)).not.toContain(mine.id);
    vi.restoreAllMocks();
    const next = await read(await explore(auth, { cursor: page.nextCursor ?? '' }));
    expect(next.standIn).toBeUndefined();
    expect(idsOf(next)[0]).toBe(mine.id);
    expect(next.items).toEqual((await read(await explore(auth))).items);
  });

  it('gives a late own page without its holder, and none that shows a follow as it was', async () => {
    const { db } = testApp.deps;
    const district = await insertDistrict(db);
    const mine = await insertOffice(db, { districtId: district.id });
    const { id: personId } = await insertPerson(db, { name: 'Pat Fixture' });
    await insertOfficeholder(db, { officeId: mine.id, personId });
    const { userId, auth } = await person(['schools'], [district.id]);
    const first = async () => {
      const page = await read(await explore(auth));
      const item = page.items[0];
      const own = item?.kind === 'office' && item.office.id === mine.id ? item.office : null;
      return { page, own };
    };
    expect((await first()).own?.featuredOfficeholder?.name).toBe('Pat Fixture');
    await keepStandInNow();
    /** The own page is read, and comes too late for the one who asked. */
    const comesLate = async (): Promise<void> => {
      const execute = db.execute.bind(db) as (...args: unknown[]) => unknown;
      const dialect = new PgDialect();
      const last: { read: Promise<unknown> } = { read: Promise.resolve() };
      vi.spyOn(db, 'execute').mockImplementation(((query: SQL, ...rest: unknown[]) => {
        if (!dialect.sqlToQuery(query).sql.includes('"featuredPersonId"')) {
          return execute(query, ...rest);
        }
        last.read = sleep(OPENING_PATIENCE_MS + 300).then(() => execute(query, ...rest));
        return last.read;
      }) as typeof db.execute);
      expect((await first()).page.standIn).toBe(true);
      await last.read;
      vi.restoreAllMocks();
    };
    await comesLate();
    // Given once from memory: the office is there, and who holds it is not said again.
    const kept = await first();
    expect(kept.page.standIn).toBeUndefined();
    expect(kept.own).toMatchObject({ featuredOfficeholder: null, viewer: { following: false } });
    expect(new Set(kept.page.items.map((item) => item.kind))).toEqual(new Set(['office']));
    await comesLate();
    await db.execute(sql`insert into follows (follower_id, target_type, target_id)
                         values (${userId}::uuid, 'office', ${mine.id}::uuid)`);
    expect((await first()).own?.viewer.following).toBe(true);
    await comesLate();
    await db.execute(sql`insert into bookmarks (user_id, office_id)
                         values (${userId}::uuid, ${mine.id}::uuid)`);
    expect((await first()).own?.viewer.bookmarked).toBe(true);
  });

  it('is read once for visitors who ask for the same page together, and for no one else', async () => {
    const { db } = testApp.deps;
    const execute = db.execute.bind(db) as (...args: unknown[]) => unknown;
    const dialect = new PgDialect();
    let reads = 0;
    vi.spyOn(db, 'execute').mockImplementation(((query: SQL, ...rest: unknown[]) => {
      if (dialect.sqlToQuery(query).sql.includes('"featuredPersonId"')) reads += 1;
      return execute(query, ...rest);
    }) as typeof db.execute);
    const readsOf = async (asks: readonly (() => Promise<TestResponse>)[]) => {
      reads = 0;
      const pages = await Promise.all(asks.map(async (ask) => idsOf(await read(await ask()))));
      return { reads, pages };
    };
    const visitor = (): Promise<TestResponse> => explore(null, { limit: '12' });
    const alone = await readsOf([visitor]);
    const together = await readsOf([visitor, visitor, visitor]);
    expect(together.reads).toBe(alone.reads);
    expect(together.pages).toEqual([alone.pages[0], alone.pages[0], alone.pages[0]]);
    // Nothing is kept once it is read, and another page is another read.
    expect((await readsOf([visitor])).reads).toBe(alone.reads);
    const other = (): Promise<TestResponse> => explore(null, { limit: '10' });
    expect((await readsOf([visitor, other])).reads).toBe(2 * alone.reads);
    const { auth } = await person(['schools']);
    const own = (): Promise<TestResponse> => explore(auth, { limit: '12' });
    const one = await readsOf([own]);
    expect((await readsOf([own, own])).reads).toBe(2 * one.reads);
  });

  it('counts as one read each time it is given, not as the offices in it', async () => {
    const { userId, auth } = await person(['schools']);
    await keepStandInNow();
    busyFor('user_districts');
    for (let time = 0; time < 6; time += 1) {
      expect((await read(await explore(auth))).standIn).toBe(true);
    }
    await dailyReadsSettled(testApp.deps);
    // A process writes its count down at a hundred units, which six pages of offices would pass.
    const key = userKey(userId, 'list_day', '1d');
    expect(await readWindow(testApp.deps.db, key, '1d', NOW)).toBe(0);
    expect(READS_BEFORE_A_COUNT).toBeLessThan(6 * 24);
  });

  it("goes on after a visitor's page, whose offices come once", async () => {
    await keepStandInNow();
    busyFor('office_bucket_order');
    const page = await read(await explore(null));
    expect(page.standIn).toBe(true);
    vi.restoreAllMocks();
    const next = await read(await explore(null, { cursor: page.nextCursor ?? '' }));
    expect(idsOf(next).filter((id) => idsOf(page).includes(id))).toEqual([]);
  });

  it('stands in for no filtered page and for no page after the first', async () => {
    const { auth } = await person([]);
    const { nextCursor } = await read(await explore(auth));
    await keepStandInNow();
    busyFor('office_types');
    const chosen = await testApp.request.get('/v1/explore', { auth, query: { issue: 'schools' } });
    expect(chosen.status).toBe(ERROR_CODES.unavailable.status);
    expect((await explore(auth, { cursor: nextCursor ?? '' })).status).toBe(
      ERROR_CODES.unavailable.status,
    );
    expect((await read(await explore(auth))).standIn).toBe(true);
  });
});

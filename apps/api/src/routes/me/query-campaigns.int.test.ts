import { follows } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertGivenNameAlias,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonAlias,
} from '@citizenrun/db/testing';
import { CampaignsPageSchema, ERROR_CODES } from '@citizenrun/shared';
import type { CampaignItem, CampaignsPage } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { memberOf } from '../../services/people/testing/candidates.ts';
import { turn } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

const QUERY = '/v1/me/campaigns/query';
const CLEAR = '/v1/me/campaigns/clear-unavailable';
const DAY_MS = 24 * 60 * 60 * 1000;

let testApp: TestApp;
let me: Awaited<ReturnType<typeof memberOf>>;
let followed = 0;

beforeEach(async () => {
  testApp = await createTestApp();
  me = await memberOf(testApp);
  followed = 0;
});

function dayFromNow(days: number): string {
  return new Date(testApp.deps.clock.now().getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** Follows a target; each one a second after the one before. */
async function follow(
  targetType: 'office' | 'person' | 'user',
  targetId: string,
  followerId = me.user.id,
): Promise<void> {
  followed += 1;
  await testApp.deps.db.insert(follows).values({
    followerId,
    targetType,
    targetId,
    createdAt: new Date(testApp.deps.clock.now().getTime() - DAY_MS + followed * 1000),
  });
}

async function officeIn(place: string, title: string, overrides: { seats?: number } = {}) {
  const jurisdiction = await insertJurisdiction(testApp.deps.db, { name: place, state: 'ZZ' });
  return insertOffice(testApp.deps.db, { jurisdictionId: jurisdiction.id, title, ...overrides });
}

function personNamed(firstName: string, lastName: string) {
  return insertPerson(testApp.deps.db, { firstName, lastName, name: `${firstName} ${lastName}` });
}

function ask(json: unknown = {}, auth: TestAuth = me.auth): Promise<TestResponse> {
  return testApp.request.post(QUERY, { auth, body: json });
}

async function pageOf(json: unknown = {}, auth: TestAuth = me.auth): Promise<CampaignsPage> {
  const response = await ask(json, auth);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return CampaignsPageSchema.parse(await response.json());
}

function nameOf(item: CampaignItem): string {
  return item.kind === 'office' ? item.office.title : item.person.name;
}

async function namesOf(json: unknown = {}): Promise<string[]> {
  return (await pageOf(json)).items.map(nameOf);
}

describe('POST /v1/me/campaigns/query', () => {
  it('says that nothing is followed yet', async () => {
    expect(await pageOf()).toEqual({
      items: [],
      nextCursor: null,
      hasFollows: false,
      unavailable: 0,
    });
  });

  it('lists offices and people, the newest follow first, and no account', async () => {
    const office = await officeIn('Cedar Bend', 'Mayor');
    const person = await personNamed('Lee', 'Park');
    const other = await memberOf(testApp);
    await follow('office', office.id);
    await follow('person', person.id);
    await follow('user', other.user.id);
    const page = await pageOf();
    expect(page.items.map(nameOf)).toEqual(['Lee Park', 'Mayor']);
    expect(page.items[1]).toMatchObject({
      kind: 'office',
      office: { slug: office.slug, placeName: 'Cedar Bend', holder: null, vacant: false },
    });
    expect(page).toMatchObject({ hasFollows: true, unavailable: 0, nextCursor: null });
  });

  it("says of every row what the viewer's own discussion is, and of nobody else's", async () => {
    await turn(testApp, 'room_joins_open', true);
    const [joined, left, untouched] = await Promise.all([
      officeIn('Cedar Bend', 'Mayor'),
      officeIn('Cedar Bend', 'Clerk'),
      officeIn('Cedar Bend', 'Assessor'),
    ]);
    const person = await personNamed('Lee', 'Park');
    for (const { id } of [joined, left, untouched]) await follow('office', id);
    await follow('person', person.id);
    const press = async (path: string, body?: unknown, auth = me.auth) => {
      const response = await testApp.request.post(path, {
        auth,
        ...(body === undefined ? {} : { body }),
      });
      expect(response.status).toBe(200);
      return response.json<{ roomId: string; epoch: number }>();
    };
    const mine = await press(`/v1/discussions/office/${joined.id}/join`);
    const once = await press(`/v1/discussions/office/${left.id}/join`);
    await press(`/v1/rooms/${once.roomId}/leave`, { epoch: once.epoch });
    await press(
      `/v1/discussions/office/${untouched.id}/join`,
      undefined,
      (await memberOf(testApp)).auth,
    );
    const { items } = await pageOf({ order: 'name' });
    expect(items.map((item) => [nameOf(item), item.chat])).toEqual([
      ['Assessor', { state: 'none', roomId: null }],
      ['Clerk', { state: 'left', roomId: once.roomId }],
      ['Lee Park', { state: 'none', roomId: null }],
      ['Mayor', { state: 'joined', roomId: mine.roomId }],
    ]);
  });

  it('lists the follows without a word on the chats when those cannot be read', async () => {
    await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id);
    const { db } = testApp.deps;
    await db.execute(sql`alter table room_join_intents rename to room_join_intents_gone`);
    try {
      const { items } = await pageOf();
      expect(items.map(nameOf)).toEqual(['Mayor']);
      expect(items[0]).not.toHaveProperty('chat');
    } finally {
      // The files after this one use the same database.
      await db.execute(sql`alter table room_join_intents_gone rename to room_join_intents`);
    }
  });

  it("never lists another person's follows", async () => {
    const other = await memberOf(testApp);
    await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id, other.user.id);
    expect(await pageOf()).toMatchObject({ items: [], hasFollows: false });
    expect((await pageOf({}, other.auth)).items).toHaveLength(1);
  });

  it('a follow of an account alone is no campaign', async () => {
    await follow('user', (await memberOf(testApp)).user.id);
    expect(await pageOf()).toMatchObject({ items: [], hasFollows: false, unavailable: 0 });
  });

  it('filters by kind', async () => {
    await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id);
    await follow('person', (await personNamed('Lee', 'Park')).id);
    expect(await namesOf({ filter: 'offices' })).toEqual(['Mayor']);
    expect(await namesOf({ filter: 'people' })).toEqual(['Lee Park']);
  });

  it('puts the list in the four orders', async () => {
    await follow('person', (await personNamed('Zoe', 'Hall')).id);
    await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id);
    await follow('person', (await personNamed('Élodie', 'Ray')).id);
    await follow('office', (await officeIn('Cedar Bend', 'Auditor')).id);
    expect(await namesOf()).toEqual(['Auditor', 'Élodie Ray', 'Mayor', 'Zoe Hall']);
    expect(await namesOf({ order: 'name' })).toEqual([
      'Auditor',
      'Élodie Ray',
      'Mayor',
      'Zoe Hall',
    ]);
    expect(await namesOf({ order: 'offices_first' })).toEqual([
      'Auditor',
      'Mayor',
      'Élodie Ray',
      'Zoe Hall',
    ]);
    expect(await namesOf({ order: 'people_first' })).toEqual([
      'Élodie Ray',
      'Zoe Hall',
      'Auditor',
      'Mayor',
    ]);
  });

  it.each(['recent', 'name', 'offices_first', 'people_first'] as const)(
    'pages through %s without a gap or a double, also with equal names and times',
    async (order) => {
      const createdAt = new Date(testApp.deps.clock.now().getTime() - DAY_MS);
      const ids: string[] = [];
      for (let n = 0; n < 4; n += 1) {
        const office = await officeIn('Cedar Bend', 'Mayor');
        const person = await personNamed('Lee', 'Park');
        ids.push(office.id, person.id);
        await testApp.deps.db.insert(follows).values([
          { followerId: me.user.id, targetType: 'office', targetId: office.id, createdAt },
          { followerId: me.user.id, targetType: 'person', targetId: person.id, createdAt },
        ]);
      }
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page: CampaignsPage = await pageOf({
          order,
          limit: 3,
          ...(cursor === null ? {} : { cursor }),
        });
        expect(page.unavailable).toBe(cursor === null ? 0 : null);
        seen.push(...page.items.map((i) => (i.kind === 'office' ? i.office.id : i.person.id)));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor !== null && pages < 10);
      expect(pages).toBe(3);
      expect(seen).toHaveLength(ids.length);
      expect(new Set(seen)).toEqual(new Set(ids));
    },
  );

  it('refuses a cursor of another order, filter, search or person', async () => {
    for (let n = 0; n < 3; n += 1) {
      await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id);
    }
    const { nextCursor: cursor } = await pageOf({ limit: 1 });
    expect(cursor).not.toBeNull();
    const other = await memberOf(testApp);
    const refused = [
      await ask({ cursor, order: 'name' }),
      await ask({ cursor, filter: 'offices' }),
      await ask({ cursor, q: 'mayor' }),
      await ask({ cursor }, other.auth),
      await ask({ cursor: 'nonsense' }),
    ];
    for (const response of refused) {
      expect(response.status).toBe(ERROR_CODES.invalid_cursor.status);
      expect(await response.json()).toMatchObject({ error: { code: 'invalid_cursor' } });
    }
  });

  describe('search', () => {
    it('finds an office by title, place and state, by the start of each word', async () => {
      await follow('office', (await officeIn('Cañon City', 'School Board, District 3')).id);
      await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id);
      const board = ['School Board, District 3'];
      expect(await namesOf({ q: 'school' })).toEqual(board);
      expect(await namesOf({ q: 'canon' })).toEqual(board);
      expect(await namesOf({ q: 'CAÑ dist 3' })).toEqual(board);
      expect(await namesOf({ q: 'school cedar' })).toEqual([]);
      // The middle of a word is no match.
      expect(await namesOf({ q: 'ayor' })).toEqual([]);
    });

    it('finds a person by name, other names and short names, with and without accents', async () => {
      const { db } = testApp.deps;
      const robert = await personNamed('Robert', 'O’Néill');
      await insertPersonAlias(db, { personId: robert.id, alias: 'Skip Oneill' });
      await insertGivenNameAlias(db, { canonical: 'robert', alias: 'bob' });
      await insertGivenNameAlias(db, { canonical: 'robert', alias: 'rob' });
      await follow('person', robert.id);
      await follow('person', (await personNamed('Lee', 'Park')).id);
      for (const q of ['robert', 'bob', 'bob oneill', "O'Neill", 'skip', 'neill rob']) {
        expect(await namesOf({ q }), q).toEqual(['Robert O’Néill']);
      }
      expect(await namesOf({ q: 'bob park' })).toEqual([]);
    });

    it('finds a person by the office they run for', async () => {
      const { db } = testApp.deps;
      const office = await officeIn('Cedar Bend', 'Mayor');
      const election = await insertElection(db, { officeId: office.id });
      const person = await personNamed('Lee', 'Park');
      await insertCandidacy(db, { personId: person.id, electionId: election.id });
      await follow('person', person.id);
      expect(await namesOf({ q: 'cedar mayor' })).toEqual(['Lee Park']);
    });

    it('takes signs of a pattern as nothing, and answers no match with the follows known', async () => {
      await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id);
      expect(await namesOf({ q: '%' })).toEqual([]);
      expect(await namesOf({ q: 'm_yor' })).toEqual([]);
      expect(await pageOf({ q: 'nowhere' })).toMatchObject({ items: [], hasFollows: true });
    });

    it('searches beyond the first page', async () => {
      await follow('office', (await officeIn('Quarry Hill', 'Auditor')).id);
      for (let n = 0; n < 4; n += 1) {
        await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id);
      }
      expect(await namesOf({ q: 'quarry', limit: 2 })).toEqual(['Auditor']);
    });
  });

  describe('an office', () => {
    it('names the holder of its one seat, and nobody of several', async () => {
      const { db } = testApp.deps;
      const mayor = await officeIn('Cedar Bend', 'Mayor', { seats: 1 });
      const council = await officeIn('Cedar Bend', 'Council', { seats: 3 });
      const lee = await personNamed('Lee', 'Park');
      await insertOfficeholder(db, { officeId: mayor.id, personId: lee.id, since: '2021-01-04' });
      await insertOfficeholder(db, { officeId: council.id, since: '2021-01-04' });
      await insertOfficeholder(db, { officeId: council.id, since: '2021-01-04' });
      await follow('office', mayor.id);
      await follow('office', council.id);
      const [first, second] = (await pageOf()).items;
      expect(first).toMatchObject({ office: { title: 'Council', holder: null, holders: 2 } });
      expect(second).toMatchObject({
        office: { title: 'Mayor', holder: { name: 'Lee Park' }, holders: null },
      });
    });

    it('names nobody where two people are on file for one seat', async () => {
      const { db } = testApp.deps;
      const mayor = await officeIn('Cedar Bend', 'Mayor', { seats: 1 });
      await insertOfficeholder(db, { officeId: mayor.id, since: '2021-01-04' });
      await insertOfficeholder(db, { officeId: mayor.id, since: '2021-01-04' });
      await follow('office', mayor.id);
      expect((await pageOf()).items[0]).toMatchObject({ office: { holder: null, vacant: false } });
    });
  });

  describe('a person', () => {
    /** The row of a person followed alone. */
    async function rowOf(personId: string) {
      await follow('person', personId);
      const [item] = (await pageOf()).items;
      if (item?.kind !== 'person') {
        throw new Error('The list holds no person.');
      }
      return item.person;
    }

    it('holds an office and runs for another: one row', async () => {
      const { db } = testApp.deps;
      const council = await officeIn('Cedar Bend', 'Council');
      const mayor = await officeIn('Cedar Bend', 'Mayor');
      const lee = await personNamed('Lee', 'Park');
      await insertOfficeholder(db, { officeId: council.id, personId: lee.id, since: '2021-01-04' });
      const race = await insertElection(db, { officeId: mayor.id, electionDate: dayFromNow(60) });
      await insertCandidacy(db, { personId: lee.id, electionId: race.id, status: 'filed' });
      expect(await rowOf(lee.id)).toMatchObject({
        status: 'holds',
        office: { title: 'Council' },
        also: { status: 'runs', office: { title: 'Mayor' } },
      });
    });

    it('runs for the seat they hold: no second office', async () => {
      const { db } = testApp.deps;
      const mayor = await officeIn('Cedar Bend', 'Mayor');
      const lee = await personNamed('Lee', 'Park');
      await insertOfficeholder(db, { officeId: mayor.id, personId: lee.id, since: '2021-01-04' });
      const race = await insertElection(db, { officeId: mayor.id, electionDate: dayFromNow(60) });
      await insertCandidacy(db, { personId: lee.id, electionId: race.id, status: 'filed' });
      expect(await rowOf(lee.id)).toMatchObject({ status: 'holds', also: null });
    });

    it('stands in several races: one row with the next one', async () => {
      const { db } = testApp.deps;
      const lee = await personNamed('Lee', 'Park');
      for (const [title, days] of [
        ['Senator', 90],
        ['Mayor', 30],
      ] as const) {
        const office = await officeIn('Cedar Bend', title);
        const race = await insertElection(db, {
          officeId: office.id,
          electionDate: dayFromNow(days),
        });
        await insertCandidacy(db, { personId: lee.id, electionId: race.id, status: 'filed' });
      }
      expect(await rowOf(lee.id)).toMatchObject({ status: 'runs', office: { title: 'Mayor' } });
      expect((await pageOf()).items).toHaveLength(1);
    });

    it.each([
      ['won a general', 'general', 'won', -20, 'elected'],
      ['won a primary', 'primary', 'won', -20, 'ran'],
      ['won long ago and is on no roster', 'general', 'won', -200, 'ran'],
      ['lost', 'general', 'lost', -20, 'ran'],
      ['withdrew', 'general', 'withdrawn', 60, 'ran'],
      // A committee is no candidacy: the row names the office and says nothing of a race.
      ['registered a committee', 'general', 'committee_registered', 60, null],
    ] as const)('%s', async (_name, kind, status, days, expected) => {
      const { db } = testApp.deps;
      const mayor = await officeIn('Cedar Bend', 'Mayor');
      const lee = await personNamed('Lee', 'Park');
      const race = await insertElection(db, {
        officeId: mayor.id,
        kind,
        electionDate: dayFromNow(days),
      });
      await insertCandidacy(db, { personId: lee.id, electionId: race.id, status });
      expect(await rowOf(lee.id)).toMatchObject({ status: expected, office: { title: 'Mayor' } });
    });

    it('ran once and registered a committee since: the race they ran', async () => {
      const { db } = testApp.deps;
      const lee = await personNamed('Lee', 'Park');
      for (const [title, days, status] of [
        ['Mayor', -400, 'lost'],
        ['Senator', 300, 'committee_registered'],
      ] as const) {
        const office = await officeIn('Cedar Bend', title);
        const race = await insertElection(db, {
          officeId: office.id,
          electionDate: dayFromNow(days),
        });
        await insertCandidacy(db, { personId: lee.id, electionId: race.id, status });
      }
      expect(await rowOf(lee.id)).toMatchObject({ status: 'ran', office: { title: 'Mayor' } });
    });

    it('left the office: held, never holds', async () => {
      const mayor = await officeIn('Cedar Bend', 'Mayor');
      const lee = await personNamed('Lee', 'Park');
      await insertOfficeholder(testApp.deps.db, {
        officeId: mayor.id,
        personId: lee.id,
        since: '2016-01-04',
        until: '2020-01-04',
      });
      expect(await rowOf(lee.id)).toMatchObject({ status: 'held', office: { title: 'Mayor' } });
    });

    it('with nothing on file has a name and no office', async () => {
      const lee = await personNamed('Lee', 'Park');
      expect(await rowOf(lee.id)).toMatchObject({
        name: 'Lee Park',
        status: null,
        office: null,
        also: null,
      });
    });
  });

  describe('follows that can no longer be shown', () => {
    async function withHidden() {
      const { db } = testApp.deps;
      const gone = await officeIn('Cedar Bend', 'Clerk');
      const person = await personNamed('Lee', 'Park');
      await follow('office', gone.id);
      await follow('person', person.id);
      await follow('office', (await officeIn('Cedar Bend', 'Mayor')).id);
      await follow('user', (await memberOf(testApp)).user.id);
      await db.execute(sql`update offices set retired_at = now() where id = ${gone.id}::uuid`);
      await db.execute(sql`update people set retired_at = now() where id = ${person.id}::uuid`);
    }

    it('are counted and not named', async () => {
      await withHidden();
      const response = await ask();
      const text = await response.text();
      expect(JSON.parse(text)).toMatchObject({ unavailable: 2, hasFollows: true });
      expect(text).not.toContain('Clerk');
      expect(text).not.toContain('Lee Park');
    });

    it('are removed on request, and nothing else is', async () => {
      await withHidden();
      const other = await memberOf(testApp);
      const lee = await personNamed('Ann', 'Hall');
      await follow('person', lee.id, other.user.id);
      await testApp.deps.db.execute(
        sql`update people set retired_at = now() where id = ${lee.id}::uuid`,
      );
      const response = await testApp.request.post(CLEAR, { auth: me.auth });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ cleared: 2 });
      expect(await pageOf()).toMatchObject({ unavailable: 0, items: [{ kind: 'office' }] });
      const left = await testApp.deps.db
        .select()
        .from(follows)
        .where(eq(follows.followerId, me.user.id));
      expect(left.map((row) => row.targetType).toSorted()).toEqual(['office', 'user']);
      expect((await pageOf({}, other.auth)).unavailable).toBe(1);
      const again = await testApp.request.post(CLEAR, { auth: me.auth });
      expect(await again.json()).toEqual({ cleared: 0 });
    });
  });

  it('needs a session', async () => {
    const response = await testApp.request.post(QUERY, { body: {} });
    expect(response.status).toBe(401);
  });

  it('refuses unknown fields, an empty search and a page that is too long', async () => {
    for (const json of [{ query: 'mayor' }, { q: '  ' }, { limit: 51 }, { q: 'a'.repeat(101) }]) {
      expect((await ask(json)).status).toBe(400);
    }
  });
});

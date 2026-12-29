import { refreshOfficeOpeningOrder, reports } from '@citizenrun/db';
import {
  insertBlock,
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostTag,
  insertRateCounter,
  insertReport,
  insertRepost,
  insertUser,
  setUserDistricts,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ExploreItemPageSchema,
  OfficeListPageSchema,
  OfficeSummarySchema,
} from '@citizenrun/shared';
import type { ErrorCode, ExploreItemPage, OfficeListPage } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { insertRankedFixture, RANKED_SEED } from '../../services/explore/testing/ranked-fixture.ts';
import type { RankedFixture } from '../../services/explore/testing/ranked-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-EXP-03 GET /v1/explore: TEST-api-EXP's cases, on the ranked fixture of the three fixture
// states ZX, ZY and ZZ (120 offices each, with a placeholder and a retired office per state).

const NOW = new Date('2027-03-05T12:00:00.000Z');
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXPLORE_PER_MINUTE = 120;
const MINUTE_MS = 60_000;

let testApp: TestApp;
let fixture: RankedFixture;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
  fixture = await insertRankedFixture(testApp.deps.db);
});

async function viewer(
  districtIds?: readonly string[],
): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db);
  if (districtIds !== undefined) {
    await setUserDistricts(testApp.deps.db, user.id, districtIds);
  }
  return {
    userId: user.id,
    auth: await signIn(testApp.deps.db, user, 'bearer', { expiresAt: SESSION_EXPIRES_AT }),
  };
}

async function fixtureViewer(districtIds?: readonly string[]): Promise<TestAuth> {
  if (districtIds !== undefined) {
    await setUserDistricts(testApp.deps.db, fixture.viewer.id, districtIds);
  }
  return signIn(testApp.deps.db, fixture.viewer, 'bearer', { expiresAt: SESSION_EXPIRES_AT });
}

function explore(auth: TestAuth | null, query: Record<string, string> = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/explore', { auth, query });
}

async function pageOf(
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<ExploreItemPage> {
  const response = await explore(auth, query);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return ExploreItemPageSchema.parse(JSON.parse(text));
}

/** The office ids of a page, in order. */
function idsOf(page: ExploreItemPage): string[] {
  return page.items.flatMap((item) => (item.kind === 'office' ? [item.office.id] : []));
}

/** Every page of the grid, following nextCursor. */
async function allPages(auth: TestAuth, query: Record<string, string>): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor: string | null = null;
  do {
    const page: ExploreItemPage = await pageOf(auth, {
      ...query,
      ...(cursor === null ? {} : { cursor }),
    });
    pages.push(idsOf(page));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return pages;
}

/** Every office of E-EXP-01's list for the query, in its order. */
async function officeOrder(auth: TestAuth, query: Record<string, string>): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const response = await testApp.request.get('/v1/offices', {
      auth,
      query: { ...query, sort: 'opportunity', limit: '50', ...(cursor === null ? {} : { cursor }) },
    });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const page: OfficeListPage = OfficeListPageSchema.parse(JSON.parse(text));
    ids.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return ids;
}

async function expectEnvelope(
  response: TestResponse,
  code: ErrorCode,
  fields?: Record<string, string>,
): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  if (fields !== undefined) {
    expect(body).toMatchObject({ error: { fields } });
  }
}

/** The district ids of the fixture's offices in the given states. */
async function fixtureDistricts(states: readonly string[]): Promise<string[]> {
  const found = await testApp.deps.db.execute<{ id: string }>(
    sql`select distinct district_id as id from offices
        where state = any(${sql.param([...states])}::char(2)[]) order by district_id`,
    'objects',
  );
  return found.map((row) => row.id);
}

function visibleIn(states: readonly string[]): string[] {
  return fixture.offices
    .filter((office) => !office.hidden && states.includes(office.state))
    .map((office) => office.id);
}

/** A new district of the first fixture state holding two offices: the viewer's own. */
async function homeDistrict(): Promise<{ districtId: string; officeIds: string[] }> {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { state: 'ZX', name: 'Fixture ZX Town' });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  const officeIds = [
    (await insertOffice(db, { districtId: district.id, state: 'ZX' })).id,
    (await insertOffice(db, { districtId: district.id, state: 'ZX' })).id,
  ];
  return { districtId: district.id, officeIds };
}

function without(ids: readonly string[], left: readonly string[]): string[] {
  const out = new Set(left);
  return ids.filter((id) => !out.has(id));
}

/** The grid L-explore-mix gives a viewer of `home`: mine, the rest of ZX, then the nation without ZX. */
async function expectedGrid(
  auth: TestAuth,
  home: readonly string[],
  issue?: string,
): Promise<string[]> {
  const filter = issue === undefined ? {} : { issue };
  const mine = await officeOrder(auth, { scope: 'mine', ...filter });
  expect([...mine].sort()).toEqual([...home].sort());
  const wholeState = await officeOrder(auth, { scope: 'state', state: 'ZX', ...filter });
  const state = without(wholeState, mine);
  const nation = without(await officeOrder(auth, { scope: 'nation', ...filter }), wholeState);
  return [...mine, ...state, ...nation];
}

describe(`GET /v1/explore (seed ${String(RANKED_SEED)})`, () => {
  it('ok', async () => {
    const { auth } = await viewer();
    const page = await pageOf(auth, { limit: '5' });
    expect(page.items).toHaveLength(5);
    expect(page.nextCursor).not.toBeNull();
    for (const item of page.items) {
      if (item.kind !== 'office') {
        throw new Error('The fixture has no post, so every item is an office.');
      }
      expect(item.office.viewer).toMatchObject({ following: false, bookmarked: false });
    }
  });

  it('rejects invalid input', async () => {
    const { auth } = await viewer();
    const cases: [Record<string, string>, Record<string, string>][] = [
      [{ limit: '0' }, { limit: 'out_of_range' }],
      [{ limit: '49' }, { limit: 'out_of_range' }],
      [{ scope: 'world' }, { scope: 'invalid_value' }],
      [{ scope: 'state', state: 'zz' }, { state: 'invalid_format' }],
      [{ issue: 'Not An Id' }, { issue: 'invalid_format' }],
      [{ cursor: 'x'.repeat(1025) }, { cursor: 'too_long' }],
    ];
    for (const [query, fields] of cases) {
      await expectEnvelope(await explore(auth, query), 'invalid_request', fields);
    }
    // The same state field as E-EXP-01: a code outside state_rules.
    await expectEnvelope(await explore(auth, { scope: 'state', state: 'QQ' }), 'invalid_request', {
      state: 'invalid_value',
    });
    // Unknown parameters are dropped.
    expect((await explore(auth, { colour: 'blue', limit: '1' })).status).toBe(200);
  });

  it('envelope on every error', async () => {
    const { auth } = await viewer();
    await expectEnvelope(await explore(auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await explore(auth, { cursor: 'x' }), 'invalid_cursor');
    await expectEnvelope(await explore(auth, { cursor: 'x'.repeat(600) }), 'invalid_cursor');
    await expectEnvelope(await explore(null, { scope: 'mine' }), 'unauthenticated');
    await expectEnvelope(await explore(auth, { state: 'ZX' }), 'invalid_request', {
      state: 'not_allowed',
    });
  });

  it('a session that is not valid, and a visitor without districts, are 401', async () => {
    await expectEnvelope(await explore(null, { scope: 'mine' }), 'unauthenticated');
    await expectEnvelope(
      await explore({ kind: 'bearer', token: 'A'.repeat(43) }),
      'unauthenticated',
    );
  });

  it('a visitor reads the nation and one state (D-1088)', async () => {
    const nation = await explore(null, { scope: 'nation' });
    expect(nation.status).toBe(200);
    expect(nation.headers.get('cache-control')).toBe('no-store');
    expect((await explore(null, { scope: 'state', state: 'ZX' })).status).toBe(200);
    await expectEnvelope(await explore(null, { scope: 'state' }), 'invalid_request', {
      state: 'required',
    });
  });

  it('rate-limited', async () => {
    const { userId, auth } = await viewer();
    const windowStart = new Date(Math.floor(NOW.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:explore:1m`,
      windowStart,
      count: EXPLORE_PER_MINUTE,
    });
    const response = await explore(auth);
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe('60');
  });

  it('pages with cursors', async () => {
    const { auth } = await viewer();
    const pages = await allPages(auth, { limit: '10' });
    const ids = pages.flat();
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(visibleIn(['ZX', 'ZY', 'ZZ']).sort());
    expect(pages.at(-1)?.length).toBeLessThanOrEqual(10);
    const first = await pageOf(auth, { limit: '10' });
    await expectEnvelope(
      await explore(auth, { limit: '10', cursor: `${first.nextCursor ?? ''}x` }),
      'invalid_cursor',
    );
  });

  it('no query per item', async () => {
    const { auth } = await viewer();
    // The session's first request also marks it seen; measure the requests after it.
    await pageOf(auth, { scope: 'nation', limit: '1' });
    testApp.resetStatementCount();
    await pageOf(auth, { scope: 'nation', limit: '1' });
    const forOne = testApp.statementCount();
    testApp.resetStatementCount();
    expect((await pageOf(auth, { scope: 'nation', limit: '20' })).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it("offices only, in E-EXP-01's order", async () => {
    const { auth } = await viewer(await fixtureDistricts(['ZX', 'ZY', 'ZZ']));
    let cursor: string | null = null;
    let officeCursor: string | null = null;
    let pages = 0;
    do {
      const grid: ExploreItemPage = await pageOf(auth, {
        scope: 'mine',
        limit: '20',
        ...(cursor === null ? {} : { cursor }),
      });
      const response = await testApp.request.get('/v1/offices', {
        auth,
        query: {
          scope: 'mine',
          sort: 'opportunity',
          limit: '20',
          ...(officeCursor === null ? {} : { cursor: officeCursor }),
        },
      });
      const list: OfficeListPage = OfficeListPageSchema.parse(await response.json());
      expect(grid.items.map((item) => item.kind)).toEqual(grid.items.map(() => 'office'));
      expect(idsOf(grid)).toEqual(list.items.map((item) => item.id));
      expect(grid.nextCursor === null).toBe(list.nextCursor === null);
      cursor = grid.nextCursor;
      officeCursor = list.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(18);
  });

  it('no districts is the nation', async () => {
    const { auth } = await viewer();
    const grid = await pageOf(auth, { limit: '48' });
    const nation = await officeOrder(auth, { scope: 'nation' });
    expect(idsOf(grid)).toEqual(nation.slice(0, 48));
  });

  it('with nothing chosen it begins with the opening order; every other grid is as before', async () => {
    const { db } = testApp.deps;
    // Fifteen more states of one office each, so that a page can be mixed.
    const rows = await db.execute<{ state: string }>(
      sql`select state::text as state from state_rules where state not in ('ZX', 'ZY', 'ZZ') order by state limit 15`,
      'objects',
    );
    const types = await db.execute<{ id: string }>(
      sql`select id from office_types where id not in ('trial-judge', 'state-appellate-judge', 'district-attorney', 'attorney-general') order by id limit 15`,
      'objects',
    );
    for (const [n, { state }] of rows.entries()) {
      for (const at of [n, n + 1]) {
        await insertOffice(db, {
          state,
          title: 'Fixture Seat',
          officeTypeId: types[at % types.length]?.id ?? '',
          scale: '0.001',
          pivot: '1',
          termFactor: '1',
          ease: '1',
          rankBase: '0.00001',
        });
      }
    }
    const { auth: plain } = await viewer();
    const { auth: placed } = await viewer(await fixtureDistricts(['ZX']));
    const visitor = async (query: Record<string, string>): Promise<string[]> => {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const response = await explore(null, { ...query, ...(cursor === null ? {} : { cursor }) });
        expect(response.status).toBe(200);
        const page: ExploreItemPage = ExploreItemPageSchema.parse(await response.json());
        ids.push(...idsOf(page));
        cursor = page.nextCursor;
      } while (cursor !== null);
      return ids;
    };
    const others = async () => [
      (await allPages(await fixtureViewer(), {})).flat(),
      (await allPages(plain, { scope: 'nation' })).flat(),
      (await allPages(placed, {})).flat(),
      await visitor({ scope: 'state', state: 'ZX' }),
      await visitor({ issue: fixture.issueIds[0] ?? '' }),
    ];
    const before = await others();
    const byOpportunity = await visitor({});
    expect(await refreshOfficeOpeningOrder(db, '2027-03-05')).toBeGreaterThanOrEqual(24);
    expect(await others()).toEqual(before);
    const opening = (
      await db.execute<{ id: string }>(
        sql`select office_id as id from office_opening_order order by place`,
        'objects',
      )
    ).map((row) => row.id);
    for (const ids of [await visitor({}), (await allPages(plain, { limit: '17' })).flat()]) {
      expect(ids.slice(0, opening.length)).toEqual(opening);
      expect(ids).toHaveLength(byOpportunity.length);
      expect([...ids].sort()).toEqual([...byOpportunity].sort());
    }
    // It reads every page of every grid, three times as slow beside the other packages' tests.
  }, 60_000);

  it('phases', async () => {
    const home = await homeDistrict();
    // A viewer with no issues (PB-12's order), paged so pages cross both phase boundaries.
    const { auth } = await viewer([home.districtId]);
    const expected = await expectedGrid(auth, home.officeIds);
    expect(expected).toHaveLength(2 + 360);
    const pages = await allPages(auth, { limit: '5' });
    expect(pages.flat()).toEqual(expected);
    // Page 1 holds both of mine and three of the state; the state's last page holds the nation's first.
    expect(pages[0]?.slice(0, 2).sort()).toEqual([...home.officeIds].sort());
    const crossing = pages.findIndex(
      (page) =>
        page.some((id) => visibleIn(['ZX']).includes(id)) &&
        page.some((id) => visibleIn(['ZY', 'ZZ']).includes(id)),
    );
    expect(crossing).toBeGreaterThan(0);
    // Each item says which part it is of, and the page whose state the middle part is.
    const first = await pageOf(auth, { limit: '5' });
    expect(first.items.map((item) => item.phase)).toEqual([
      'mine',
      'mine',
      'state',
      'state',
      'state',
    ]);
    expect(first.state).toBe('ZX');
    const { auth: nowhere } = await viewer();
    const everyone = await pageOf(nowhere, { limit: '5' });
    expect(new Set(everyone.items.map((item) => item.phase))).toEqual(new Set(['nation']));
    expect(everyone.state).toBeNull();
    // The viewer with issues: the grid filters to their issues and orders by personal Opportunity.
    const personal = await fixtureViewer([home.districtId]);
    const issues = fixture.viewerIssues.map((pick) => pick.issueId).join(',');
    const personalExpected = await expectedGrid(personal, [], issues);
    expect((await allPages(personal, { limit: '24' })).flat()).toEqual(personalExpected);
  });

  it('the phase boundary at a page end', async () => {
    const home = await homeDistrict();
    const { auth } = await viewer([home.districtId]);
    const expected = await expectedGrid(auth, home.officeIds);
    const first = await pageOf(auth, { limit: '2' });
    expect(idsOf(first)).toEqual(expected.slice(0, 2));
    expect(first.nextCursor).not.toBeNull();
    const second = await pageOf(auth, { limit: '2', cursor: first.nextCursor ?? '' });
    expect(idsOf(second)).toEqual(expected.slice(2, 4));
  });

  it('the issue parameter', async () => {
    const issue = fixture.issueIds[3] ?? '';
    const { auth } = await viewer();
    const withIssue = (await allPages(auth, { issue, limit: '48' })).flat();
    const expected = fixture.offices
      .filter((office) => !office.hidden && office.relevance.has(issue))
      .map((office) => office.id);
    expect(expected.length).toBeGreaterThan(0);
    expect([...withIssue].sort()).toEqual([...expected].sort());
    await expectEnvelope(await explore(auth, { issue: 'not-an-issue' }), 'invalid_request', {
      issue: 'invalid_value',
    });
    // No issues and no parameter: every office, with and without office_issues rows.
    const every = new Set((await allPages(auth, { limit: '48' })).flat());
    const visible = fixture.offices.filter((office) => !office.hidden);
    expect(visible.some((office) => office.relevance.size === 0 && every.has(office.id))).toBe(
      true,
    );
    expect(visible.some((office) => office.relevance.size > 0 && every.has(office.id))).toBe(true);
    expect(every.size).toBe(visible.length);
  });

  it('scope and state', async () => {
    const { auth } = await viewer(await fixtureDistricts(['ZX']));
    const zy = (await allPages(auth, { scope: 'state', state: 'ZY', limit: '48' })).flat();
    expect([...zy].sort()).toEqual(visibleIn(['ZY']).sort());
    const own = (await allPages(auth, { scope: 'state', limit: '48' })).flat();
    expect([...own].sort()).toEqual(visibleIn(['ZX']).sort());
    const { auth: nowhere } = await viewer();
    await expectEnvelope(await explore(nowhere, { scope: 'state' }), 'invalid_request', {
      state: 'required',
    });
    await expectEnvelope(await explore(auth, { scope: 'mine', state: 'ZX' }), 'invalid_request', {
      state: 'not_allowed',
    });
    await expectEnvelope(await explore(auth, { state: 'ZX' }), 'invalid_request', {
      state: 'not_allowed',
    });
  });

  it('placeholders and retired offices never appear', async () => {
    const { db } = testApp.deps;
    const home = await homeDistrict();
    const placeholder = await insertOffice(db, { districtId: home.districtId, placeholder: true });
    const retired = await insertOffice(db, { districtId: home.districtId, retiredAt: NOW });
    const { auth } = await viewer([home.districtId]);
    const hidden = [
      placeholder.id,
      retired.id,
      ...fixture.offices.filter((office) => office.hidden).map((office) => office.id),
    ];
    const ids = (await allPages(auth, { limit: '48' })).flat();
    expect(ids.filter((id) => hidden.includes(id))).toEqual([]);
    expect(ids).toHaveLength(2 + 360);
  });

  it('no duplicate across 10 pages', async () => {
    const { auth } = await viewer();
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let n = 0; n < 10; n += 1) {
      const page: ExploreItemPage = await pageOf(auth, {
        limit: '24',
        ...(cursor === null ? {} : { cursor }),
      });
      ids.push(...idsOf(page));
      cursor = page.nextCursor;
      expect(cursor).not.toBeNull();
    }
    expect(ids).toHaveLength(240);
    expect(new Set(ids).size).toBe(240);
  });

  it('a cursor of another list is refused', async () => {
    const { auth } = await viewer();
    const response = await testApp.request.get('/v1/offices', {
      auth,
      query: { scope: 'nation', limit: '5' },
    });
    const list = OfficeListPageSchema.parse(await response.json());
    expect(list.nextCursor).not.toBeNull();
    await expectEnvelope(await explore(auth, { cursor: list.nextCursor ?? '' }), 'invalid_cursor');
    // A cursor of another phase set: a nation cursor given with scope=mine.
    const grid = await pageOf(auth, { limit: '5' });
    await expectEnvelope(
      await explore(auth, { scope: 'mine', cursor: grid.nextCursor ?? '' }),
      'invalid_cursor',
    );
  });

  it('no-store and nothing written', async () => {
    const { auth } = await viewer();
    const before = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from search_log`,
      'objects',
    );
    const response = await explore(auth, { limit: '3' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const after = await testApp.deps.db.execute<{ n: number }>(
      sql`select count(*)::int as n from search_log`,
      'objects',
    );
    expect(after).toEqual(before);
    const lines = testApp.logs.filter((line) => line.parsed['event'] !== 'request.done');
    expect(lines.filter((line) => line.raw.includes('explore'))).toEqual([]);
  });
});

// Posts are made an hour before NOW, inside the stream's 14 days; their authors are factory users
// made 30 days before the real time, so establishedAuthor (the database's clock) admits them.
const HOUR_MS = 60 * MINUTE_MS;
const POST_AT = new Date(NOW.getTime() - HOUR_MS);

/** A post tagging the office, made at POST_AT; returns its id. */
async function exploredPost(
  officeId: string,
  overrides: Parameters<typeof insertPost>[1] = {},
): Promise<string> {
  const { db } = testApp.deps;
  const post = await insertPost(db, { createdAt: POST_AT, ...overrides });
  await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: officeId });
  return post.id;
}

/** Ranked counters, each with its plain counter at the same value. */
function counted(likes: number, comments = 0) {
  return {
    likeCount: likes,
    commentCount: comments,
    rankedLikeCount: likes,
    rankedCommentCount: comments,
  };
}

function visibleOffices(): string[] {
  return fixture.offices.filter((office) => !office.hidden).map((office) => office.id);
}

/** Each item as `<kind>:<id>`, in order. */
function keysOf(page: ExploreItemPage): string[] {
  return page.items.map((item) => {
    switch (item.kind) {
      case 'office':
        return `office:${item.office.id}`;
      case 'candidate':
        return `candidate:${item.candidacy.id}`;
      case 'post':
        return `post:${item.post.id}`;
    }
  });
}

function postIdsOf(page: ExploreItemPage): string[] {
  return page.items.flatMap((item) => (item.kind === 'post' ? [item.post.id] : []));
}

describe(`GET /v1/explore posts (seed ${String(RANKED_SEED)})`, () => {
  withFeedOpen();

  it('the pattern places a post at positions 6, 12 and 18', async () => {
    const offices = visibleOffices();
    const posts = [
      await exploredPost(offices[0] ?? '', counted(50)),
      await exploredPost(offices[1] ?? '', counted(20)),
      await exploredPost(offices[2] ?? '', counted(5)),
    ];
    const { auth } = await viewer();
    const page = await pageOf(auth, { limit: '24' });
    const kinds = page.items.map((item) => item.kind);
    expect(kinds).toHaveLength(24);
    const postPositions = kinds.flatMap((kind, index) => (kind === 'post' ? [index + 1] : []));
    expect(postPositions).toEqual([6, 12, 18]);
    expect(postIdsOf(page)).toEqual(posts);
    // The post slot after the stream ends goes to an office.
    expect(kinds[23]).toBe('office');
    const post = page.items[5];
    if (post?.kind !== 'post') {
      throw new Error('Position 6 holds a post.');
    }
    expect(post.post).toMatchObject({ id: posts[0], kind: 'post', status: 'live' });
  });

  it("a post from an account under 7 days old, a held post, a blocked user's post (either direction) and a repost never appear", async () => {
    const { db } = testApp.deps;
    const offices = visibleOffices();
    const { userId, auth } = await viewer();
    const shown = await exploredPost(offices[0] ?? '');
    const newcomer = await insertUser(db, { newAccount: true });
    await exploredPost(offices[1] ?? '', { authorId: newcomer.id });
    await exploredPost(offices[2] ?? '', { status: 'held' });
    const blocker = await insertUser(db);
    await insertBlock(db, { blockerId: blocker.id, blockedId: userId });
    await exploredPost(offices[3] ?? '', { authorId: blocker.id });
    const blocked = await insertUser(db);
    await insertBlock(db, { blockerId: userId, blockedId: blocked.id });
    await exploredPost(offices[4] ?? '', { authorId: blocked.id });
    const repost = await insertRepost(db, { original: shown, createdAt: POST_AT });
    await insertPostTag(db, {
      postId: repost.id,
      targetType: 'office',
      targetId: offices[5] ?? '',
    });
    // Eight post slots in 48 cells: room for every post that may appear.
    const page = await pageOf(auth, { limit: '48' });
    expect(postIdsOf(page)).toEqual([shown]);
    // A third user sees the blocked pair's posts.
    const { auth: third } = await viewer();
    expect(postIdsOf(await pageOf(third, { limit: '48' }))).toHaveLength(3);
  });

  it('posts order by the ranked E term', async () => {
    const offices = visibleOffices();
    const low = await exploredPost(offices[0] ?? '', counted(1));
    const high = await exploredPost(offices[1] ?? '', counted(100, 20));
    const middle = await exploredPost(offices[2] ?? '', counted(10, 2));
    // Plain counters alone do not rank: a post liked only by new accounts.
    const plainOnly = await exploredPost(offices[3] ?? '', { likeCount: 5000 });
    const { auth } = await viewer();
    expect(postIdsOf(await pageOf(auth, { limit: '48' }))).toEqual([high, middle, low, plainOnly]);
  });

  it('when offices run out posts fill the slots, and when every stream of every phase is exhausted nextCursor is null', async () => {
    const home = await homeDistrict();
    const posts: string[] = [];
    for (let n = 0; n < 5; n += 1) {
      posts.push(await exploredPost(home.officeIds[n % 2] ?? '', counted(5 - n)));
    }
    const { auth } = await viewer([home.districtId]);
    const whole = await pageOf(auth, { scope: 'mine', limit: '24' });
    expect(whole.items.map((item) => item.kind)).toEqual([
      'office',
      'office',
      'post',
      'post',
      'post',
      'post',
      'post',
    ]);
    expect(postIdsOf(whole)).toEqual(posts);
    expect(whole.nextCursor).toBeNull();
    // The same grid three cells a page: the cursor carries the post stream's place.
    const keys: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const page: ExploreItemPage = await pageOf(auth, {
        scope: 'mine',
        limit: '3',
        ...(cursor === null ? {} : { cursor }),
      });
      keys.push(...keysOf(page));
      sizes.push(page.items.length);
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(sizes).toEqual([3, 3, 1]);
    expect(keys).toEqual(keysOf(whole));
  });

  it('paging with the returned cursor yields no duplicate item across 10 pages', async () => {
    const offices = visibleOffices();
    const posts: string[] = [];
    // More posts than one read of the stream (24), with ties on E.
    for (let n = 0; n < 30; n += 1) {
      posts.push(await exploredPost(offices[n] ?? '', counted(n % 7)));
    }
    const { auth } = await viewer();
    const keys: string[] = [];
    const seenPosts: string[] = [];
    let cursor: string | null = null;
    for (let n = 0; n < 10; n += 1) {
      const page: ExploreItemPage = await pageOf(auth, {
        limit: '24',
        ...(cursor === null ? {} : { cursor }),
      });
      keys.push(...keysOf(page));
      seenPosts.push(...postIdsOf(page));
      cursor = page.nextCursor;
      expect(cursor).not.toBeNull();
    }
    expect(keys).toHaveLength(240);
    expect(new Set(keys).size).toBe(240);
    // Every post appears once, best E first, ties by id descending.
    const order = posts
      .map((id, n) => ({ id, likes: n % 7 }))
      .sort((a, b) => b.likes - a.likes || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .map((row) => row.id);
    expect(seenPosts).toEqual(order);
  });
});

// Candidacies are made a day before NOW unless a case sets created_at; their elections fall after
// NOW, each on its own date so no two share a contest.
const DAY_MS = 24 * HOUR_MS;
const CANDIDACY_AT = new Date(NOW.getTime() - DAY_MS);
const FIRST_ELECTION = Date.UTC(2027, 10, 2);
let electionSeq = 0;

type CandidacyOptions = {
  createdAt?: Date;
  status?: string;
  personId?: string;
  electionDate?: string;
};

/** A candidacy for a new election of the office; returns the candidacy id. */
async function candidacyOn(officeId: string, options: CandidacyOptions = {}): Promise<string> {
  const { db } = testApp.deps;
  electionSeq += 1;
  const election = await insertElection(db, {
    officeId,
    electionDate:
      options.electionDate ??
      new Date(FIRST_ELECTION + electionSeq * DAY_MS).toISOString().slice(0, 10),
  });
  const row = await insertCandidacy(db, {
    electionId: election.id,
    createdAt: options.createdAt ?? CANDIDACY_AT,
    status: options.status ?? 'filed',
    ...(options.personId === undefined ? {} : { personId: options.personId }),
  });
  return row.id;
}

function candidacyIdsOf(page: ExploreItemPage): string[] {
  return page.items.flatMap((item) => (item.kind === 'candidate' ? [item.candidacy.id] : []));
}

/** The 1-based positions of the page's candidate cells. */
function candidatePositions(page: ExploreItemPage): number[] {
  return page.items.flatMap((item, index) => (item.kind === 'candidate' ? [index + 1] : []));
}

/** Every candidacy id of the grid for the query, following nextCursor to the end. */
async function allCandidacies(auth: TestAuth, query: Record<string, string>): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const page: ExploreItemPage = await pageOf(auth, {
      ...query,
      ...(cursor === null ? {} : { cursor }),
    });
    ids.push(...candidacyIdsOf(page));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return ids;
}

/** Ids ascending in UTF-16 code-unit order, as the database's uuid order sorts these. */
function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

describe(`GET /v1/explore candidates (seed ${String(RANKED_SEED)})`, () => {
  it('candidates fill positions 5, 11 and 17', async () => {
    const offices = visibleOffices();
    const newest = await candidacyOn(offices[0] ?? '', {
      createdAt: new Date(CANDIDACY_AT.getTime() + 2 * MINUTE_MS),
    });
    const middle = await candidacyOn(offices[1] ?? '', {
      createdAt: new Date(CANDIDACY_AT.getTime() + MINUTE_MS),
    });
    const oldest = await candidacyOn(offices[2] ?? '');
    const { auth } = await viewer();
    const page = await pageOf(auth, { limit: '24' });
    expect(page.items).toHaveLength(24);
    expect(candidatePositions(page)).toEqual([5, 11, 17]);
    expect(candidacyIdsOf(page)).toEqual([newest, middle, oldest]);
    // The candidate slot after the stream ends goes to an office.
    expect(page.items[22]?.kind).toBe('office');
  });

  it('a candidacy with an open candidacy report, a withdrawn candidacy and a roster-only person never appear', async () => {
    const { db } = testApp.deps;
    const offices = visibleOffices();
    const shown = await candidacyOn(offices[0] ?? '');
    const reported = await candidacyOn(offices[1] ?? '');
    await insertReport(db, { targetType: 'candidacy', targetId: reported, status: 'open' });
    await candidacyOn(offices[2] ?? '', { status: 'withdrawn' });
    for (const status of ['disqualified', 'won', 'lost']) {
      await candidacyOn(offices[3] ?? '', { status });
    }
    const roster = await insertPerson(db, { rosterOnly: true });
    await candidacyOn(offices[4] ?? '', { personId: roster.id });
    const retired = await insertPerson(db, { retiredAt: NOW });
    await candidacyOn(offices[5] ?? '', { personId: retired.id });
    const { auth } = await viewer();
    expect(candidacyIdsOf(await pageOf(auth, { limit: '48' }))).toEqual([shown]);
  });

  it('a dismissed report lets the candidacy appear again', async () => {
    const { db } = testApp.deps;
    const offices = visibleOffices();
    const reportedId = await candidacyOn(offices[0] ?? '');
    const report = await insertReport(db, {
      targetType: 'candidacy',
      targetId: reportedId,
      status: 'open',
    });
    const { auth } = await viewer();
    expect(candidacyIdsOf(await pageOf(auth, { limit: '24' }))).toEqual([]);
    await db
      .update(reports)
      .set({ status: 'dismissed', decidedAt: NOW })
      .where(eq(reports.id, report.id));
    expect(candidacyIdsOf(await pageOf(auth, { limit: '24' }))).toEqual([reportedId]);
  });

  it('one item per person, the newest candidacy', async () => {
    const { db } = testApp.deps;
    const offices = visibleOffices();
    const person = await insertPerson(db);
    await candidacyOn(offices[0] ?? '', { personId: person.id });
    const newer = await candidacyOn(offices[1] ?? '', {
      personId: person.id,
      createdAt: new Date(CANDIDACY_AT.getTime() + HOUR_MS),
    });
    const other = await candidacyOn(offices[2] ?? '');
    const { auth } = await viewer();
    expect(await allCandidacies(auth, { limit: '48' })).toEqual([newer, other]);
  });

  it('every candidate item carries its office as a full OfficeSummary', async () => {
    const offices = visibleOffices();
    const officeId = offices[7] ?? '';
    const candidacyId = await candidacyOn(officeId);
    const { auth } = await viewer();
    const page = await pageOf(auth, { limit: '6' });
    const cell = page.items[4];
    if (cell?.kind !== 'candidate') {
      throw new Error('Position 5 holds a candidate.');
    }
    expect(cell.candidacy.id).toBe(candidacyId);
    expect(cell.office.id).toBe(officeId);
    expect(OfficeSummarySchema.strict().safeParse(cell.office).success).toBe(true);
    expect(cell.office.viewer).toMatchObject({ following: false, bookmarked: false });
  });

  it('a candidacy whose election is past is absent', async () => {
    const offices = visibleOffices();
    // At 05:00 UTC on 5 March it is still 4 March in Pago Pago: an election that day is upcoming.
    testApp.deps.clock.set(new Date('2027-03-05T05:00:00.000Z'));
    const today = await candidacyOn(offices[0] ?? '', { electionDate: '2027-03-04' });
    await candidacyOn(offices[1] ?? '', { electionDate: '2027-03-03' });
    const { auth } = await viewer();
    expect(candidacyIdsOf(await pageOf(auth, { limit: '48' }))).toEqual([today]);
    // Past midnight in Pago Pago, the 4 March election has passed.
    testApp.deps.clock.set(NOW);
    expect(candidacyIdsOf(await pageOf(auth, { limit: '48' }))).toEqual([]);
  });

  it("the issue filter applies to the candidate's office", async () => {
    const issue = fixture.issueIds[3] ?? '';
    const visible = fixture.offices.filter((office) => !office.hidden);
    const withIssue = visible.find((office) => office.relevance.has(issue));
    const withoutIssue = visible.find((office) => !office.relevance.has(issue));
    if (withIssue === undefined || withoutIssue === undefined) {
      throw new Error('The fixture has offices with and without the issue.');
    }
    const matched = await candidacyOn(withIssue.id);
    const unmatched = await candidacyOn(withoutIssue.id);
    const { auth } = await viewer();
    expect(await allCandidacies(auth, { issue, limit: '48' })).toEqual([matched]);
    expect((await allCandidacies(auth, { limit: '48' })).sort(byId)).toEqual(
      [matched, unmatched].sort(byId),
    );
  });

  it("a merged person's candidacy is absent", async () => {
    const { db } = testApp.deps;
    const offices = visibleOffices();
    const survivor = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    await candidacyOn(offices[0] ?? '', { personId: merged.id });
    const own = await candidacyOn(offices[1] ?? '', { personId: survivor.id });
    const { auth } = await viewer();
    expect(candidacyIdsOf(await pageOf(auth, { limit: '48' }))).toEqual([own]);
  });

  it('when candidates run out, offices fill their slots', async () => {
    const offices = visibleOffices();
    const only = await candidacyOn(offices[0] ?? '');
    const { auth } = await viewer();
    const page = await pageOf(auth, { limit: '24' });
    expect(candidacyIdsOf(page)).toEqual([only]);
    expect(page.items.map((item) => item.kind)).toEqual(
      page.items.map((_, index) => (index === 4 ? 'candidate' : 'office')),
    );
    expect(page.items).toHaveLength(24);
  });

  it('the phase scope applies to candidates', async () => {
    const home = await homeDistrict();
    const elsewhere = visibleIn(['ZY']);
    const inHome = await candidacyOn(home.officeIds[0] ?? '', {
      createdAt: new Date(CANDIDACY_AT.getTime() - HOUR_MS),
    });
    const inZy = await candidacyOn(elsewhere[0] ?? '');
    const { auth } = await viewer([home.districtId]);
    expect(await allCandidacies(auth, { scope: 'mine', limit: '48' })).toEqual([inHome]);
    expect(await allCandidacies(auth, { scope: 'state', state: 'ZY', limit: '48' })).toEqual([
      inZy,
    ]);
    // The whole grid: mine first, though its candidacy is older, then the nation; each once.
    expect(await allCandidacies(auth, { limit: '48' })).toEqual([inHome, inZy]);
  });

  it('paging with the returned cursor yields no duplicate across 10 pages', async () => {
    const { db } = testApp.deps;
    const offices = visibleOffices();
    const made: { id: string; at: number; micro: number }[] = [];
    // Ties on created_at in threes, broken by id; the second of each three is 250 microseconds
    // later, below the millisecond a Date holds, so the keyset must keep the full precision.
    for (let n = 0; n < 30; n += 1) {
      const at = CANDIDACY_AT.getTime() - Math.floor(n / 3) * MINUTE_MS;
      const id = await candidacyOn(offices[n] ?? '', { createdAt: new Date(at) });
      made.push({ id, at, micro: n % 3 === 1 ? 250 : 0 });
    }
    await db.execute(
      sql`update candidacies set created_at = created_at + make_interval(secs => 0.000250)
          where id = any(${sql.param(made.filter((row) => row.micro > 0).map((row) => row.id))}::uuid[])`,
    );
    const order = [...made]
      .sort((a, b) => b.at - a.at || b.micro - a.micro || byId(a.id, b.id))
      .map((row) => row.id);
    const { auth } = await viewer();
    const keys: string[] = [];
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let n = 0; n < 10; n += 1) {
      const page: ExploreItemPage = await pageOf(auth, {
        limit: '24',
        ...(cursor === null ? {} : { cursor }),
      });
      keys.push(...keysOf(page));
      seen.push(...candidacyIdsOf(page));
      cursor = page.nextCursor;
      expect(cursor).not.toBeNull();
    }
    expect(keys).toHaveLength(240);
    expect(new Set(keys).size).toBe(240);
    expect(seen).toEqual(order);
    // Pages of five: every other one ends on a candidate cell and resumes from its cursor.
    const small: string[] = [];
    let next: string | null = null;
    do {
      const page: ExploreItemPage = await pageOf(auth, {
        limit: '5',
        ...(next === null ? {} : { cursor: next }),
      });
      small.push(...candidacyIdsOf(page));
      next = small.length < order.length ? page.nextCursor : null;
    } while (next !== null);
    expect(small).toEqual(order);
  });

  it('a visitor sees the candidate, followed by no one', async () => {
    const candidacyId = await candidacyOn(visibleOffices()[0] ?? '');
    const response = await explore(null);
    expect(response.status).toBe(200);
    const page = ExploreItemPageSchema.parse(await response.json());
    expect(candidacyIdsOf(page)).toEqual([candidacyId]);
    expect(JSON.stringify(page)).not.toContain('"following":true');
  });
});

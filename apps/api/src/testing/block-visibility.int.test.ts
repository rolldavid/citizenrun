import { existsSync, readFileSync } from 'node:fs';
import { helpOffers, users } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertPerson,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { ListHelpOffersResponseSchema, PersonDetailSchema } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import { and, eq, or } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../openapi.ts';
import { createTestApp } from './app.ts';
import type { TestApp } from './app.ts';
import { blockBetween, buildBlockWorld, unblockBetween } from './block-world.ts';
import type { BlockWorld, WorldUser } from './block-world.ts';
import type { TestAuth } from './request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// TEST-block-visibility's matrix: every list and read of user content and the case that proves a
// blocked pair sees nothing of each other there. The meta-test reads the document's schemas, so a
// later list of user content fails here until its row is added (D-236).

type MatrixRow = { route: string; file: string; caseName: string; milestone: 5 | 6 | 7 | 8 };

const PAIRS = 'apps/api/src/routes/users/block-pairs.int.test.ts';
const THIS_FILE = 'apps/api/src/testing/block-visibility.int.test.ts';

const BLOCK_MATRIX: ReadonlyArray<MatrixRow> = [
  {
    route: 'GET /v1/users/{handle}',
    file: PAIRS,
    caseName: 'getUser hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/users/{handle}/posts',
    file: PAIRS,
    caseName: 'listUserPosts hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/users/{handle}/followers',
    file: PAIRS,
    caseName: 'listUserFollowers hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/users/{handle}/following',
    file: PAIRS,
    caseName: 'listUserFollowing hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/me/blocks',
    file: PAIRS,
    caseName: 'listMyBlocks never lists who blocked the viewer',
    milestone: 5,
  },
  {
    route: 'GET /v1/posts/{id}',
    file: PAIRS,
    caseName: 'getPost hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/posts/{id}/comments',
    file: PAIRS,
    caseName: 'listComments hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/comments/{id}/replies',
    file: PAIRS,
    caseName: 'listReplies hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/offices/{id}/posts',
    file: PAIRS,
    caseName: 'listOfficePosts hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/people/{id}/posts',
    file: PAIRS,
    caseName: 'listPersonPosts hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/offices/{id}/declarations',
    file: PAIRS,
    caseName: 'office declarations hide each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/offices/{idOrSlug}',
    file: PAIRS,
    caseName: 'office page declared runners hide each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/explore',
    file: PAIRS,
    caseName: 'explore posts hide each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/search',
    file: PAIRS,
    caseName: 'user search hides each from the other',
    milestone: 5,
  },
  {
    route: 'GET /v1/notifications',
    file: PAIRS,
    caseName: 'notifications hide each from the other',
    milestone: 5,
  },
  {
    route: 'POST /v1/posts',
    file: PAIRS,
    caseName: 'tagging is refused between the pair',
    milestone: 5,
  },
  {
    route: 'GET /v1/feed',
    file: PAIRS,
    caseName: 'feed: a blocked pair sees nothing of each other',
    milestone: 6,
  },
  {
    route: 'GET /v1/suggestions',
    file: PAIRS,
    caseName: 'suggestions: a blocked pair sees nothing',
    milestone: 6,
  },
  {
    route: 'GET /v1/conversations',
    file: PAIRS,
    caseName: 'conversation lists hide each from the other',
    milestone: 7,
  },
  {
    route: 'GET /v1/conversations/{id}',
    file: PAIRS,
    caseName: 'conversation reads hide each from the other',
    milestone: 7,
  },
  {
    route: 'GET /v1/conversations/{id}/messages',
    file: PAIRS,
    caseName: 'conversation reads hide each from the other',
    milestone: 7,
  },
  {
    route: 'GET /v1/conversations/with/{userId}',
    file: PAIRS,
    caseName: 'the conversation lookup hides each from the other',
    milestone: 7,
  },
  {
    route: 'GET /v1/messages/unread-count',
    file: PAIRS,
    caseName: 'the unread message count leaves a blocked pair out',
    milestone: 7,
  },
  {
    route: 'POST /v1/conversations',
    file: PAIRS,
    caseName: 'starting a conversation with the other is refused both ways',
    milestone: 7,
  },
  {
    route: 'POST /v1/posts/{id}/repost',
    file: PAIRS,
    caseName: 'reposts between the pair',
    milestone: 7,
  },
  {
    route: 'reposted by lines in GET /v1/feed',
    file: PAIRS,
    caseName: 'reposted by lines never name the other',
    milestone: 7,
  },
  {
    route: 'socket events',
    file: PAIRS,
    caseName: 'events about the other never reach a blocked user',
    milestone: 7,
  },
  {
    route: 'pending message requests',
    file: PAIRS,
    caseName: 'blocking deletes the pending request',
    milestone: 7,
  },
  {
    route: 'a kept conversation and a snapshot after the unblock',
    file: PAIRS,
    caseName: 'after the unblock both see each other again',
    milestone: 7,
  },
  {
    route: 'GET /v1/me/help-offers',
    file: THIS_FILE,
    caseName: 'help offer lists hide each from the other',
    milestone: 8,
  },
  {
    route: 'POST /v1/users/{id}/help',
    file: THIS_FILE,
    caseName: 'help offers between the pair are refused both ways',
    milestone: 8,
  },
  {
    route: 'GET /v1/people/{idOrSlug}',
    file: THIS_FILE,
    caseName: 'a person whose owner is blocked shows the public record only',
    milestone: 8,
  },
  {
    route: 'GET /v1/people/{id}/posts?kind=own',
    file: THIS_FILE,
    caseName: 'own posts of a claimed person hide each from the other',
    milestone: 8,
  },
  {
    route: 'help offers made before a block',
    file: THIS_FILE,
    caseName: 'a block deletes help offers both ways and the unblock allows them again',
    milestone: 8,
  },
  {
    route: 'help offers and owners of a suspended or deleting user',
    file: THIS_FILE,
    caseName: 'a suspended or deleting owner and offerer are hidden from everyone',
    milestone: 8,
  },
  {
    route: 'notification fan-out',
    file: 'apps/worker/src/jobs/notify/event.int.test.ts',
    caseName: 'no notification reaches a user about a blocked actor',
    milestone: 5,
  },
  {
    route: 'push',
    file: 'apps/worker/src/jobs/notify/push.int.test.ts',
    caseName: 'rows of a blocked actor are never pushed',
    milestone: 5,
  },
];

// The shapes of user content: a page whose items reach one of them is a list the matrix must hold.
const USER_CONTENT = new Set([
  'PostView',
  'CommentView',
  'UserSummary',
  'ConversationView',
  'MessageView',
  'NotificationView',
  'SuggestionView',
  'HelpOfferView',
  'FeedItem',
]);
const REF_DEPTH = 4;
const SCHEMA_REF_PREFIX = '#/components/schemas/';
const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);

type Schemas = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refName(schema: Record<string, unknown>): string | null {
  const ref = schema['$ref'];
  return typeof ref === 'string' && ref.startsWith(SCHEMA_REF_PREFIX)
    ? ref.slice(SCHEMA_REF_PREFIX.length)
    : null;
}

/** The schemas nested directly in one schema: properties, items, combinators, additional properties. */
function children(schema: Record<string, unknown>): unknown[] {
  const nested: unknown[] = [schema['items'], schema['additionalProperties']];
  for (const key of ['oneOf', 'anyOf', 'allOf']) {
    const list = schema[key];
    if (Array.isArray(list)) {
      nested.push(...list);
    }
  }
  if (isRecord(schema['properties'])) {
    nested.push(...Object.values(schema['properties']));
  }
  return nested;
}

/** Whether the schema reaches a user-content shape, following at most `depth` more `$ref`s. */
function reachesUserContent(schemas: Schemas, schema: unknown, depth: number): boolean {
  if (!isRecord(schema)) {
    return false;
  }
  const name = refName(schema);
  if (name !== null) {
    if (USER_CONTENT.has(name)) {
      return true;
    }
    return depth > 0 && reachesUserContent(schemas, schemas[name], depth - 1);
  }
  return children(schema).some((child) => reachesUserContent(schemas, child, depth));
}

/** The item schemas of every `items` array the response schema holds, with the `$ref`s left. */
function pageItems(
  schemas: Schemas,
  schema: unknown,
  depth: number,
): Array<{ item: unknown; depth: number }> {
  if (!isRecord(schema)) {
    return [];
  }
  const name = refName(schema);
  if (name !== null) {
    return depth > 0 ? pageItems(schemas, schemas[name], depth - 1) : [];
  }
  const found: Array<{ item: unknown; depth: number }> = [];
  const properties = isRecord(schema['properties']) ? schema['properties'] : {};
  const items = properties['items'];
  if (isRecord(items) && items['type'] === 'array') {
    found.push({ item: items['items'], depth });
  }
  for (const key of ['oneOf', 'anyOf', 'allOf']) {
    const list = schema[key];
    if (Array.isArray(list)) {
      for (const member of list) {
        found.push(...pageItems(schemas, member, depth));
      }
    }
  }
  return found;
}

/** `GET <path>` of every operation whose 200 answer is a page of user content. */
function userContentLists(): string[] {
  const document = buildOpenApiDocument();
  const components = isRecord(document['components']) ? document['components'] : {};
  const schemas = isRecord(components['schemas']) ? components['schemas'] : {};
  const paths = isRecord(document['paths']) ? document['paths'] : {};
  const lists: string[] = [];
  for (const [path, item] of Object.entries(paths)) {
    const operation = isRecord(item) ? item['get'] : undefined;
    const responses = isRecord(operation) ? operation['responses'] : undefined;
    const ok = isRecord(responses) ? responses['200'] : undefined;
    const content = isRecord(ok) ? ok['content'] : undefined;
    const json = isRecord(content) ? content['application/json'] : undefined;
    const schema = isRecord(json) ? json['schema'] : undefined;
    const pages = pageItems(schemas, schema, REF_DEPTH);
    if (pages.some(({ item: page, depth }) => reachesUserContent(schemas, page, depth))) {
      lists.push(`GET ${path}`);
    }
  }
  return lists.sort();
}

describe('TEST-block-visibility matrix', () => {
  it('every list of user content has a row', () => {
    const lists = userContentLists();
    // The detection works: the lists of this milestone are found through their schemas.
    expect(lists).toContain('GET /v1/users/{handle}/posts');
    expect(lists).toContain('GET /v1/notifications');
    expect(lists).toContain('GET /v1/explore');
    const routes = new Set(BLOCK_MATRIX.map((row) => row.route));
    const missing = lists.filter((route) => !routes.has(route));
    // The failure prints the paths that have no row.
    expect(missing, 'Lists of user content with no block-matrix row').toEqual([]);
  });

  it('every row names a case that exists', () => {
    const texts = new Map<string, string>();
    for (const row of BLOCK_MATRIX) {
      const url = new URL(row.file, REPOSITORY_ROOT);
      expect(existsSync(url), row.file).toBe(true);
      let text = texts.get(row.file);
      if (text === undefined) {
        text = readFileSync(url, 'utf8');
        texts.set(row.file, text);
      }
      const named = [`it('${row.caseName}'`, `describe('${row.caseName}'`].some((form) =>
        text.includes(form),
      );
      expect(named, `${row.route}: ${row.caseName}`).toBe(true);
    }
    expect(new Set(BLOCK_MATRIX.map((row) => row.route)).size).toBe(BLOCK_MATRIX.length);
  });
});

// The candidate rows (rules 1 to 5): B owns a claimed person with a candidacy and declares in
// public, as A does; A blocks B; C sees both.

type CandidateWorld = BlockWorld & { claimedId: string };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function candidateWorld(): Promise<CandidateWorld> {
  const { db, clock } = testApp.deps;
  const w = await buildBlockWorld(testApp, db, { now: clock.now() });
  const election = await insertElection(db, { officeId: w.officeId });
  const claimed = await insertPerson(db, { claimedBy: w.b.id });
  await insertCandidacy(db, { personId: claimed.id, electionId: election.id });
  return { ...w, claimedId: claimed.id };
}

function offer(from: WorldUser, to: WorldUser) {
  return testApp.request.post(`/v1/users/${to.id}/help`, { auth: from.auth });
}

async function offerRows(a: string, b: string) {
  return testApp.deps.db
    .select()
    .from(helpOffers)
    .where(
      or(
        and(eq(helpOffers.userId, a), eq(helpOffers.candidateUserId, b)),
        and(eq(helpOffers.userId, b), eq(helpOffers.candidateUserId, a)),
      ),
    );
}

/** The user ids of one page of the viewer's help offers, received or made. */
async function listedOffers(auth: TestAuth, direction: 'received' | 'made'): Promise<string[]> {
  const response = await testApp.request.get(`/v1/me/help-offers?direction=${direction}`, { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return ListHelpOffersResponseSchema.parse(JSON.parse(text)).items.map((item) => item.user.id);
}

async function personAs(id: string, auth: TestAuth | null): Promise<PersonDetail> {
  const response = await testApp.request.get(`/v1/people/${id}`, { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return PersonDetailSchema.parse(JSON.parse(text));
}

async function ownPostsAs(id: string, auth: TestAuth | null): Promise<string[]> {
  const response = await testApp.request.get(`/v1/people/${id}/posts?kind=own`, { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const body = JSON.parse(text) as { items: { id: string }[] }; // a page of PostView
  return body.items.map((item) => item.id);
}

describe('TEST-block-visibility candidate rows', () => {
  it('help offers between the pair are refused both ways', async () => {
    const w = await candidateWorld();
    await blockBetween(testApp, w.a, w.b);
    // Both declare in public, so either could receive an offer but for the block.
    for (const [from, to] of [
      [w.a, w.b],
      [w.b, w.a],
    ] as const) {
      const response = await offer(from, to);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
    }
    expect(await offerRows(w.a.id, w.b.id)).toEqual([]);
    // C may offer to either.
    expect((await offer(w.c, w.b)).status).toBe(200);
    expect((await offer(w.c, w.a)).status).toBe(200);
  });

  it('help offer lists hide each from the other', async () => {
    const w = await candidateWorld();
    expect((await offer(w.c, w.b)).status).toBe(200);
    await blockBetween(testApp, w.a, w.b);
    // A row the block's clean-up would have removed: the lists still leave it out (in SQL).
    const at = testApp.deps.clock.now();
    await testApp.deps.db.insert(helpOffers).values([
      { userId: w.a.id, candidateUserId: w.b.id, createdAt: at },
      { userId: w.b.id, candidateUserId: w.a.id, createdAt: at },
    ]);
    expect(await listedOffers(w.b.auth, 'received')).toEqual([w.c.id]);
    expect(await listedOffers(w.b.auth, 'made')).toEqual([]);
    expect(await listedOffers(w.a.auth, 'received')).toEqual([]);
    expect(await listedOffers(w.a.auth, 'made')).toEqual([]);
    // C, the third user, sees its own offer.
    expect(await listedOffers(w.c.auth, 'made')).toEqual([w.b.id]);
  });

  it('a person whose owner is blocked shows the public record only', async () => {
    const w = await candidateWorld();
    await blockBetween(testApp, w.a, w.b);
    const asA = await personAs(w.claimedId, w.a.auth);
    expect(asA.id).toBe(w.claimedId);
    expect(asA.claimedBy).toBeNull();
    expect(asA.help).toBeNull();
    const asC = await personAs(w.claimedId, w.c.auth);
    expect(asC.claimedBy?.id).toBe(w.b.id);
    expect(asC.help).toEqual({ available: true, offered: false });
    const loggedOut = await personAs(w.claimedId, null);
    expect(loggedOut.claimedBy?.id).toBe(w.b.id);
    // B, blocked by A, sees the person it owns as its owner.
    expect((await personAs(w.claimedId, w.b.auth)).viewer.isOwner).toBe(true);
    await unblockBetween(testApp, w.a, w.b);
    expect((await personAs(w.claimedId, w.a.auth)).claimedBy?.id).toBe(w.b.id);
  });

  it('own posts of a claimed person hide each from the other', async () => {
    const w = await candidateWorld();
    await blockBetween(testApp, w.a, w.b);
    expect(await ownPostsAs(w.claimedId, w.a.auth)).toEqual([]);
    expect(await ownPostsAs(w.claimedId, w.c.auth)).toEqual([w.posts.b]);
    expect(await ownPostsAs(w.claimedId, null)).toEqual([w.posts.b]);
    await unblockBetween(testApp, w.a, w.b);
    expect(await ownPostsAs(w.claimedId, w.a.auth)).toEqual([w.posts.b]);
  });

  it('a block deletes help offers both ways and the unblock allows them again', async () => {
    const w = await candidateWorld();
    expect((await offer(w.a, w.b)).status).toBe(200);
    expect((await offer(w.b, w.a)).status).toBe(200);
    expect((await offer(w.c, w.b)).status).toBe(200);
    expect(await offerRows(w.a.id, w.b.id)).toHaveLength(2);
    await blockBetween(testApp, w.b, w.a);
    expect(await offerRows(w.a.id, w.b.id)).toEqual([]);
    // The third user's offer stays.
    expect(await offerRows(w.c.id, w.b.id)).toHaveLength(1);
    await unblockBetween(testApp, w.b, w.a);
    expect((await offer(w.a, w.b)).status).toBe(200);
    expect(await listedOffers(w.b.auth, 'received')).toEqual(expect.arrayContaining([w.a.id]));
  });
});

describe('a suspended or deleting owner and offerer are hidden from everyone', () => {
  for (const status of ['suspended', 'deleting'] as const) {
    it(status, async () => {
      const w = await candidateWorld();
      expect((await offer(w.c, w.b)).status).toBe(200);
      expect((await offer(w.b, w.a)).status).toBe(200);
      await testApp.deps.db
        .update(users)
        .set(
          status === 'suspended'
            ? { status, suspendedAt: testApp.deps.clock.now(), suspendedReason: 'other' }
            : { status },
        )
        .where(eq(users.id, w.b.id));
      for (const [who, auth] of [
        ['A', w.a.auth],
        ['C', w.c.auth],
        ['logged out', null],
      ] as const) {
        const label = `${status}: ${who}`;
        expect((await personAs(w.claimedId, auth)).claimedBy, label).toBeNull();
        expect(await ownPostsAs(w.claimedId, auth), label).toEqual([]);
      }
      expect(await listedOffers(w.c.auth, 'made'), status).toEqual([]);
      expect(await listedOffers(w.a.auth, 'received'), status).toEqual([]);
    });
  }
});

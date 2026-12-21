import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../openapi.ts';

// TEST-block-visibility's matrix: every list and read of user content and the case that proves a
// blocked pair sees nothing of each other there. The meta-test reads the document's schemas, so a
// later list of user content fails here until its row is added (D-236).

type MatrixRow = { route: string; file: string; caseName: string; milestone: 5 | 6 | 7 };

const PAIRS = 'apps/api/src/routes/users/block-pairs.int.test.ts';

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

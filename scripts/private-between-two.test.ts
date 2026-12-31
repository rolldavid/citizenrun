import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// Between two people the app writes in private chats alone, whatever a switch or the server says.
// This walks over everything that could write to one other person or lead to a chat with one, and
// fails as soon as one more appears.

const APP = fileURLToPath(new URL('../apps/mobile/', import.meta.url));
const API = fileURLToPath(new URL('../apps/api/openapi.json', import.meta.url));

/** What can be done in a chat of two and to an account. */
const OF_TWO = [
  'acceptConversation',
  'blockUser',
  'declineConversation',
  'deleteConversation',
  'followUser',
  'markConversationRead',
  'offerHelp',
  'removeMessage',
  'sendMessage',
  'startConversation',
  'unblockUser',
  'unfollowUser',
  'updateConversation',
  'withdrawHelp',
];
/** The files that make the address of a chat of two. */
const WAYS = [
  'src/features/messages/components/thread-code.ts',
  // The one page itself: it tells from its own address whom a new chat is with.
  'src/features/messages/screens/thread-screen.tsx',
  'src/features/messages/view-models/chat-paths.ts',
  'src/features/messages/view-models/inbox.types.ts',
  'src/features/messages/view-models/new-chat.build.ts',
  'src/features/messages/view-models/sealed-inbox.build.ts',
  'src/features/messages/view-models/use-sealed-thread-view-model.ts',
  'src/features/messages/view-models/use-thread-view-model.ts',
  'src/features/profile/data/help-offer.ts',
  'src/features/profile/data/use-message-href.ts',
  'src/features/profile/view-models/own-profile.build.ts',
  'src/features/profile/view-models/person.build.ts',
  'src/features/system/data/pending-action-perform.ts',
  'src/lib/chat-paths.ts',
];

/** The app's own code: neither tests nor examples, which reach nobody. */
function sources(folder: string): string[] {
  return readdirSync(join(APP, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return path === 'src/test' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.(?:test|fixtures)\.|__fixtures__/.test(path)
      ? [path]
      : [];
  });
}
const files = [...sources('src'), ...sources('app')].map((path) => ({
  path,
  text: readFileSync(join(APP, path), 'utf8'),
}));
const filesWith = (pattern: RegExp): string[] =>
  files
    .filter(({ text }) => pattern.test(text))
    .map(({ path }) => path)
    .toSorted();

type Operation = { operationId?: string; requestBody?: unknown };
type Api = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown> };
};
const api = JSON.parse(readFileSync(API, 'utf8')) as Api;

/** Whether what is sent has a field `body`, the words of a message, at any depth. */
function takesWords(schema: unknown, seen: ReadonlySet<string> = new Set()): boolean {
  if (typeof schema !== 'object' || schema === null) return false;
  const { $ref: ref, properties } = schema as { $ref?: string; properties?: object };
  if (properties !== undefined && 'body' in properties) return true;
  if (ref !== undefined && !seen.has(ref)) {
    const named = api.components.schemas[ref.split('/').at(-1) ?? ''];
    if (takesWords(named, new Set([...seen, ref]))) return true;
  }
  return Object.values(schema).some((part) => takesWords(part, seen));
}
const writes = Object.entries(api.paths).flatMap(([path, methods]) =>
  Object.entries(methods)
    .filter(([method]) => method !== 'get')
    .map(([method, { operationId = '', requestBody }]) => ({
      said: `${method} ${path}`,
      name: operationId,
      hasWords: takesWords(requestBody),
    })),
);
const callersOf = (name: string): string[] =>
  filesWith(new RegExp(`\\b(?:use|get)?${name}(?:Mutation\\w*|Url)?\\b`, 'i'));

describe('writing to one other person', () => {
  it('knows every endpoint that takes words', () => {
    // A new one that reaches one person belongs into the test under this one.
    expect(writes.filter(({ hasWords }) => hasWords).map(({ said }) => said)).toEqual([
      'post /v1/conversations',
      'post /v1/conversations/{id}/messages',
      'post /v1/posts/{id}/comments',
      'post /v1/rooms/{id}/messages',
    ]);
  });

  it('knows every endpoint of a chat of two and of an account', () => {
    const others = /^\w+ \/v1\/(?:conversations|messages|users\/\{id\})/;
    expect(
      writes
        .filter(({ said }) => others.test(said))
        .map(({ name }) => name)
        .toSorted(),
    ).toEqual(OF_TWO);
  });

  it('calls none that takes ordinary words', () => {
    for (const name of ['startConversation', 'sendMessage']) expect(callersOf(name)).toEqual([]);
    // Nor by an address written out by hand: this one only looks at what is being read.
    expect(filesWith(/\/v1\/conversations/)).toEqual(['src/lib/realtime/live-reads.ts']);
  });

  it('offers help without a word, and in two places', () => {
    expect(writes.find(({ name }) => name === 'offerHelp')?.hasWords).toBe(false);
    expect(callersOf('offerHelp')).toEqual([
      'src/features/profile/data/use-help-offer.ts',
      'src/features/system/data/pending-action-perform.ts',
    ]);
  });

  it('has a field for one other person only where the chat is private', () => {
    expect(filesWith(/<MessageBar\b/)).toEqual([
      'src/features/messages/components/room-composer.tsx',
      'src/features/messages/components/thread-composer.tsx',
    ]);
    const composer = files.find(({ path }) => path.endsWith('/thread-composer.tsx'))?.text ?? '';
    const closed = composer.indexOf("if (seal === null || composer.mode !== 'open')");
    expect(closed).toBeGreaterThan(0);
    expect(composer.indexOf('<OpenBar')).toBeGreaterThan(closed);
    // The bar that asks about somebody new stands over a private chat alone, and has no field.
    expect(filesWith(/<SealedRequest\b/)).toEqual([
      'src/features/messages/components/thread-ready.tsx',
    ]);
    const page = files.find(({ path }) => path.endsWith('/thread-ready.tsx'))?.text ?? '';
    expect(page).toContain('const asks = seal?.asks === true;');
    expect(page.match(/\{asks \? \(\s*<View[^>]*>\s*<SealedRequest\b/g)).toHaveLength(1);
  });
});

describe('the ways into a chat of two', () => {
  it('are these, and all lead to the one page', () => {
    // Whoever adds one: the page decides what can be written there, never the way into it.
    expect(filesWith(/\b(?:dmPath|newDmPath|dmSegmentOf)\b|\/chats\/dm\//)).toEqual(WAYS);
  });
});

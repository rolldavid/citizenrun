import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHUNK_DIR,
  chunksLoadedFor,
  entryChunkNames,
  layoutFileCandidates,
  readChunks,
} from './check-bundle.ts';
import type { Chunk } from './check-bundle.ts';
import { completionOf, JOINED_DIR, JOINED_LIST } from './lib/joined-files.ts';
import type { JoinedPage } from './lib/joined-files.ts';
import { repoRoot } from './lib/repo-root.ts';

// The export cuts the app into hundreds of small chunks, and a page asks for dozens of them once the
// app has started. For the pages people open first this writes one more file: the same chunks behind
// one another, which the server names in the page, so they come beside the app instead of after it.
// The chunks stay as they are. A page reached inside the app, and one whose joined file does not
// come, loads them one by one.

/** A page people open first: its address, its route, and what its screen asks for as it mounts. */
export type FirstPage = {
  name: string;
  /** Addresses as the route classes write them (L-route-classes). */
  paths: readonly string[];
  /** The route file under `apps/mobile/app/`, without its extension. */
  route: string;
  /** Modules the screen imports on demand whatever the page holds. */
  ahead: readonly string[];
  /** Only for an address with one of these names in its query; such a page stands before the plain one. */
  query?: readonly string[];
  /**
   * The ends of the paths of modules the page needs soon and not at once, such as a big library: it
   * asks for their chunks once its own are here, and nothing waits for them.
   */
  soon?: readonly string[];
};

const FEATURES = 'apps/mobile/src/features/';
const WORDS = 'packages/shared/src/i18n/';
const MESSAGE_WORDS = `${WORDS}message-catalogs.ts`;
const INBOX = [`${FEATURES}messages/screens/inbox-parts.ts`, MESSAGE_WORDS];
const CHAT = [`${FEATURES}messages/screens/chat-parts.ts`, MESSAGE_WORDS];

export const FIRST_PAGES: readonly FirstPage[] = [
  {
    // Its pictures and its scene come once the words stand.
    name: 'landing',
    paths: ['/'],
    route: 'index',
    ahead: [`${FEATURES}landing/screens/landing-route.tsx`],
  },
  {
    // Explore opened on its map.
    name: 'explore-map',
    paths: ['/explore'],
    query: ['view', 'office'],
    route: '(tabs)/explore',
    ahead: [`${FEATURES}explore/components/explore-ready.tsx`],
    // The page stands and answers before its map is drawn.
    soon: [
      `${FEATURES}explore/components/explore-map-parts.ts`,
      'apps/mobile/src/ui/components/gesture-parts.tsx',
      '/node_modules/maplibre-gl/dist/maplibre-gl.mjs',
    ],
  },
  {
    name: 'explore',
    paths: ['/explore'],
    route: '(tabs)/explore',
    ahead: [`${FEATURES}explore/components/explore-ready.tsx`],
  },
  {
    name: 'office',
    paths: ['/office/:slug'],
    route: 'office/[slug]/index',
    ahead: [`${FEATURES}office/components/office-page.tsx`, `${WORDS}office-page-catalog.ts`],
  },
  {
    name: 'person',
    paths: ['/c/:slug'],
    route: 'c/[slug]/index',
    ahead: [
      `${FEATURES}profile/components/person-live.tsx`,
      `${FEATURES}profile/components/person-page.tsx`,
    ],
  },
  { name: 'user', paths: ['/u/:handle'], route: 'u/[handle]', ahead: [] },
  {
    name: 'campaigns',
    paths: ['/campaigns'],
    route: '(tabs)/campaigns',
    ahead: [`${FEATURES}campaigns/components/campaigns-list.tsx`],
  },
  {
    name: 'activity',
    paths: ['/activity'],
    route: '(tabs)/activity',
    ahead: [`${FEATURES}activity/components/activity-list.tsx`],
  },
  {
    name: 'profile',
    paths: ['/profile'],
    route: '(tabs)/profile',
    ahead: [`${FEATURES}profile/components/own-profile-ready.tsx`],
  },
  { name: 'chats', paths: ['/chats'], route: 'chats/index', ahead: INBOX },
  {
    name: 'discussion',
    paths: ['/chats/discussion/:id'],
    route: 'chats/discussion/[id]',
    ahead: CHAT,
  },
  { name: 'dm', paths: ['/chats/dm/:id'], route: 'chats/dm/[id]', ahead: CHAT },
  { name: 'group', paths: ['/chats/group/:id'], route: 'chats/group/[id]', ahead: CHAT },
  { name: 'sign-in', paths: ['/sign-in'], route: '(auth)/sign-in', ahead: [] },
  { name: 'welcome', paths: ['/welcome'], route: '(auth)/welcome', ahead: [] },
];

/** The export is not cut as this script expects, so a joined file could leave the app without code. */
export class JoinError extends Error {}

/** How a chunk says that all its modules are there: by the address of the script it runs as. */
const COMPLETION = /^\(function\(\)\{var s=[^\n]*__expo_chunk_completion__[^\n]*\}\)\(\);$/m;
const COMMENT = /^\/\/[#@] (?:sourceMappingURL|debugId)=.*$/gm;

/** One chunk as a part of a joined file, which reports the chunk by the chunk's own address. */
export function joinedPart(name: string, text: string): string {
  if (!COMPLETION.test(text)) {
    throw new JoinError(`${name} does not say when it is complete`);
  }
  if (/^__r\(/m.test(text)) {
    throw new JoinError(`${name} runs a module as it loads`);
  }
  return `${text
    .replace(COMMENT, '')
    .replace(COMPLETION, () => completionOf(`/${CHUNK_DIR}${name}`))
    .trimEnd()}\n`;
}

/** The chunks the page loads by itself: those of its route, of its layouts and of what it asks for. */
export function chunksOfPage(
  page: FirstPage,
  chunks: readonly Chunk[],
  entryNames: readonly string[],
): string[] {
  const all = new Set(chunks.flatMap(({ modules }) => modules));
  const routes = ['.tsx', '.ts'].map((extension) => `apps/mobile/app/${page.route}${extension}`);
  const route = routes.find((module) => all.has(module));
  const lost = [...(route === undefined ? [page.route] : []), ...page.ahead].filter(
    (module) => module === page.route || !all.has(module),
  );
  if (route === undefined || lost.length > 0) {
    throw new JoinError(`${page.name}: the export does not hold ${lost.join(', ')}`);
  }
  const names = new Set<string>();
  for (const module of [
    ...layoutFileCandidates(page.route).filter((layout) => all.has(layout)),
    route,
    ...page.ahead,
  ]) {
    const loads = chunksLoadedFor(module, chunks, entryNames);
    if (!loads.isResolved) {
      throw new JoinError(`${page.name}: no import names the chunks of ${module}`);
    }
    for (const name of loads.names.filter((each) => !entryNames.includes(each))) {
      names.add(name);
    }
  }
  return [...names].sort();
}

/** The chunks of what the page needs soon, in that order, without those of the entry and its joined file. */
function chunksSoon(
  page: FirstPage,
  soon: readonly string[],
  chunks: readonly Chunk[],
  known: readonly string[],
): string[] {
  const names = new Set<string>();
  for (const part of soon) {
    const module = chunks.flatMap(({ modules }) => modules).find((each) => each.endsWith(part));
    const loads = module === undefined ? null : chunksLoadedFor(module, chunks, known);
    if (loads?.isResolved !== true) {
      throw new JoinError(`${page.name}: the export does not load ${part}`);
    }
    for (const name of loads.names.filter((each) => !known.includes(each)).sort()) names.add(name);
  }
  return [...names];
}

/** How many ways to sign in the web build offers beside email, by the ids it is built with. */
export function otherWaysInOf(env: Readonly<Record<string, string | undefined>>): number {
  return ['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'EXPO_PUBLIC_APPLE_SERVICES_ID'].filter(
    (name) => (env[name] ?? '').trim() !== '',
  ).length;
}

/** Writes the joined files of the export at `distDir`, and the list that names them. */
export function joinWebChunks(
  distDir: string,
  root: string,
  pages: readonly FirstPage[] = FIRST_PAGES,
  otherWaysIn = 0,
): JoinedPage[] {
  const chunks = readChunks(distDir, root);
  const entryNames = entryChunkNames(readFileSync(join(distDir, 'index.html'), 'utf8'));
  rmSync(join(distDir, JOINED_DIR), { recursive: true, force: true });
  mkdirSync(join(distDir, JOINED_DIR), { recursive: true });
  const joined = pages.map((page) => {
    const names = chunksOfPage(page, chunks, entryNames);
    const text = names
      .map((name) => joinedPart(name, readFileSync(join(distDir, CHUNK_DIR, name), 'utf8')))
      .join('');
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 32);
    const file = `${JOINED_DIR}${page.name}-${hash}.js`;
    writeFileSync(join(distDir, file), text);
    const { paths, route, query, soon } = page;
    return {
      paths,
      route,
      ...(query === undefined ? {} : { query }),
      script: `/${file}`,
      ...(soon === undefined
        ? {}
        : {
            preload: chunksSoon(page, soon, chunks, [...entryNames, ...names]).map(
              (name) => `/${CHUNK_DIR}${name}`,
            ),
          }),
    };
  });
  writeFileSync(
    join(distDir, JOINED_LIST),
    `${JSON.stringify({ version: 1, otherWaysIn, pages: joined }, null, 2)}\n`,
  );
  return joined;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  const root = repoRoot();
  const joined = joinWebChunks(
    join(root, 'apps/mobile/dist'),
    root,
    FIRST_PAGES,
    otherWaysInOf(process.env),
  );
  console.log(`joined the first load of ${String(joined.length)} pages`);
}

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
import { repoRoot } from './lib/repo-root.ts';

// The export cuts the app into hundreds of small chunks, and a page asks for dozens of them once the
// app has started. For the pages people open first this writes one more file: the same chunks behind
// one another, which the server names in the page, so they come beside the app instead of after it.
// The chunks stay as they are. A page reached inside the app, and one whose joined file does not
// come, loads them one by one.

/** Where the joined files are, beside the chunks: their names are hashed like the chunks' (E-WEB-04). */
export const JOINED_DIR = '_expo/static/js/first/';
/** Says which page gets which file; the API reads it with the export. */
export const JOINED_LIST = `${JOINED_DIR}pages.json`;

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
  /** The end of the path of a library too big to wait for: the page asks for its chunks beside its own. */
  library?: string;
};

const FEATURES = 'apps/mobile/src/features/';
const WORDS = 'packages/shared/src/i18n/';
const MESSAGE_WORDS = `${WORDS}message-catalogs.ts`;
const INBOX = [`${FEATURES}messages/screens/inbox-parts.ts`, MESSAGE_WORDS];
const CHAT = [`${FEATURES}messages/screens/chat-parts.ts`, MESSAGE_WORDS];

export const FIRST_PAGES: readonly FirstPage[] = [
  {
    // Explore opened on its map.
    name: 'explore-map',
    paths: ['/explore'],
    query: ['view', 'office'],
    route: '(tabs)/explore',
    ahead: [
      `${FEATURES}explore/components/explore-ready.tsx`,
      `${FEATURES}explore/components/explore-map-parts.ts`,
      'apps/mobile/src/ui/components/gesture-parts.tsx',
    ],
    library: '/node_modules/maplibre-gl/dist/maplibre-gl.mjs',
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

/** One row of the list: the addresses, the joined file of their page and the chunks to ask for early. */
export type JoinedPage = {
  paths: readonly string[];
  query?: readonly string[];
  script: string;
  preload?: readonly string[];
};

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
  const address = JSON.stringify(`/${CHUNK_DIR}${name}`);
  const complete =
    '(globalThis.__expo_chunk_completion__||(globalThis.__expo_chunk_completion__=new Set()))' +
    `.add(new URL(${address},document.baseURI).href);`;
  return `${text
    .replace(COMMENT, '')
    .replace(COMPLETION, () => complete)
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

/** The chunks of the page's library that are neither in the entry nor in its joined file. */
function libraryChunks(
  page: FirstPage,
  library: string,
  chunks: readonly Chunk[],
  known: readonly string[],
): string[] {
  const module = chunks.flatMap(({ modules }) => modules).find((each) => each.endsWith(library));
  const loads = module === undefined ? null : chunksLoadedFor(module, chunks, known);
  if (loads?.isResolved !== true) {
    throw new JoinError(`${page.name}: the export does not load ${library}`);
  }
  return loads.names.filter((name) => !known.includes(name)).sort();
}

/** Writes the joined files of the export at `distDir`, and the list that names them. */
export function joinWebChunks(
  distDir: string,
  root: string,
  pages: readonly FirstPage[] = FIRST_PAGES,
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
    const { paths, query, library } = page;
    return {
      paths,
      ...(query === undefined ? {} : { query }),
      script: `/${file}`,
      ...(library === undefined
        ? {}
        : {
            preload: libraryChunks(page, library, chunks, [...entryNames, ...names]).map(
              (name) => `/${CHUNK_DIR}${name}`,
            ),
          }),
    };
  });
  writeFileSync(
    join(distDir, JOINED_LIST),
    `${JSON.stringify({ version: 1, pages: joined }, null, 2)}\n`,
  );
  return joined;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  const root = repoRoot();
  const joined = joinWebChunks(join(root, 'apps/mobile/dist'), root);
  console.log(`joined the first load of ${String(joined.length)} pages`);
}

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIRST_PAGES, JoinError, joinWebChunks, otherWaysInOf } from './join-web-chunks.ts';
import type { FirstPage } from './join-web-chunks.ts';
import { chunksHeldBy, JOINED_LIST } from './lib/joined-files.ts';
import { repoRoot } from './lib/repo-root.ts';

const CHUNK_DIR = '_expo/static/js/web';
const SITE = 'https://app.example.test';
// What the export writes behind the last module of a chunk.
const COMPLETION =
  '(function(){var s=typeof document!=="undefined"&&document.currentScript;if(s&&s.src){var k="__expo_chunk_completion__";(globalThis[k]||(globalThis[k]=new Set())).add(s.src);}})();';
const EXPLORE: FirstPage = {
  name: 'explore',
  paths: ['/explore'],
  route: '(tabs)/explore',
  ahead: ['apps/mobile/src/features/explore/ready.tsx'],
};

let root: string;
let distDir: string;

type FixtureModule = { source: string; id: number; loads?: Record<number, readonly string[]> };

function writeChunk(name: string, modules: readonly FixtureModule[], tail = COMPLETION): void {
  const lines = modules.map(({ id, loads = {} }) => {
    const paths = Object.fromEntries(
      Object.entries(loads).map(([to, names]) => [to, names.map((at) => `/${CHUNK_DIR}/${at}`)]),
    );
    return `__d(function(g,r,i,a,m,e,d){m.exports=${String(id)}},${String(id)},${JSON.stringify({ paths })});`;
  });
  const map = {
    version: 3,
    sections: modules.map(({ source }, line) => ({
      offset: { line, column: 0 },
      map: { version: 3, sources: [source], names: [], mappings: '' },
    })),
  };
  const end = [tail, `//# sourceMappingURL=/${CHUNK_DIR}/${name}.map`, '//# debugId=0-0'];
  writeFileSync(join(distDir, CHUNK_DIR, name), [...lines, ...end].join('\n'));
  writeFileSync(join(distDir, CHUNK_DIR, `${name}.map`), JSON.stringify(map));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'join-web-chunks-'));
  distDir = join(root, 'dist');
  mkdirSync(join(distDir, CHUNK_DIR), { recursive: true });
  writeFileSync(
    join(distDir, 'index.html'),
    `<script src="/${CHUNK_DIR}/index-aaa.js" defer></script>`,
  );
  writeChunk(
    'index-aaa.js',
    [
      { source: '/apps/mobile/app/_layout.tsx', id: 1 },
      { source: '/_ctx.web.js', id: 2, loads: { 10: ['explore-bbb.js', '__shared-both.js'] } },
    ],
    '__r(1);',
  );
  writeChunk('explore-bbb.js', [
    {
      source: '/apps/mobile/app/(tabs)/explore.tsx',
      id: 10,
      loads: { 20: ['ready-ccc.js', '__shared-both.js'], 30: ['later-ddd.js'] },
    },
  ]);
  writeChunk('__shared-both.js', [{ source: '/packages/shared/src/both.ts', id: 40 }]);
  writeChunk('ready-ccc.js', [{ source: '/apps/mobile/src/features/explore/ready.tsx', id: 20 }]);
  writeChunk('later-ddd.js', [{ source: '/apps/mobile/src/features/explore/later.tsx', id: 30 }]);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** What the page's joined file defines, and which chunks it says are there. */
function run(script: string): { modules: number[]; complete: string[] } {
  const modules: number[] = [];
  const page: Record<string, unknown> = {
    URL,
    document: { baseURI: `${SITE}/explore` },
    __d: (_factory: unknown, id: number) => {
      modules.push(id);
    },
  };
  runInNewContext(readFileSync(join(distDir, script), 'utf8'), page);
  const complete = page['__expo_chunk_completion__'] as Set<string> | undefined;
  return { modules: modules.sort((a, b) => a - b), complete: [...(complete ?? [])].sort() };
}

describe('joinWebChunks', () => {
  it('holds each chunk of the page once and reports it by its own address, so none is asked for again', () => {
    const [page] = joinWebChunks(distDir, root, [EXPLORE]);
    expect(page?.paths).toEqual(['/explore']);
    expect(page?.script).toMatch(/^\/_expo\/static\/js\/first\/explore-[0-9a-f]{32}\.js$/);
    expect(run(page?.script ?? '')).toEqual({
      modules: [10, 20, 40],
      complete: ['__shared-both.js', 'explore-bbb.js', 'ready-ccc.js'].map(
        (name) => `${SITE}/${CHUNK_DIR}/${name}`,
      ),
    });
    // The bundle check reads from the file itself what it holds.
    expect(chunksHeldBy(readFileSync(join(distDir, page?.script ?? ''), 'utf8')).sort()).toEqual(
      ['__shared-both.js', 'explore-bbb.js', 'ready-ccc.js'].map((name) => `/${CHUNK_DIR}/${name}`),
    );
    expect(page?.route).toBe('(tabs)/explore');
    expect(JSON.parse(readFileSync(join(distDir, JOINED_LIST), 'utf8'))).toEqual({
      version: 1,
      otherWaysIn: 0,
      pages: [page],
    });
  });

  it('names what the page needs soon in its order beside the joined file, and does not hold it', () => {
    const library = '/node_modules/big-map/dist/big-map.mjs';
    writeChunk('later-ddd.js', [
      {
        source: '/apps/mobile/src/features/explore/later.tsx',
        id: 30,
        loads: { 50: ['big-eee.js', '__shared-both.js'] },
      },
    ]);
    writeChunk('big-eee.js', [{ source: `/node_modules/.pnpm/big-map@1${library}`, id: 50 }]);
    const later = 'apps/mobile/src/features/explore/later.tsx';
    const opened: FirstPage = {
      ...EXPLORE,
      name: 'explore-map',
      query: ['view'],
      soon: [later, library],
    };
    const [page] = joinWebChunks(distDir, root, [opened, EXPLORE]);
    expect(page).toMatchObject({
      query: ['view'],
      preload: ['later-ddd.js', 'big-eee.js'].map((name) => `/${CHUNK_DIR}/${name}`),
    });
    expect(run(page?.script ?? '').modules).toEqual([10, 20, 40]);
    expect(() =>
      joinWebChunks(distDir, root, [{ ...opened, soon: [later, '/node_modules/gone.mjs'] }]),
    ).toThrow(JoinError);
  });

  it('leaves the chunks as they are and the files of an earlier build out', () => {
    const before = readdirSync(join(distDir, CHUNK_DIR));
    joinWebChunks(distDir, root, [EXPLORE]);
    joinWebChunks(distDir, root, [{ ...EXPLORE, ahead: [] }]);
    expect(readdirSync(join(distDir, CHUNK_DIR))).toEqual(before);
    expect(readdirSync(join(distDir, '_expo/static/js/first'))).toHaveLength(2);
  });

  it.each([
    ['a page whose route or part is gone', { ...EXPLORE, ahead: ['apps/mobile/src/gone.tsx'] }],
    ['a route that is gone', { ...EXPLORE, route: '(tabs)/gone' }],
  ])('refuses %s', (_name, page) => {
    expect(() => joinWebChunks(distDir, root, [page])).toThrow(JoinError);
  });

  it('refuses a chunk that runs a module, or does not say when it is complete', () => {
    writeChunk(
      'ready-ccc.js',
      [{ source: '/apps/mobile/src/features/explore/ready.tsx', id: 20 }],
      `__r(20);\n${COMPLETION}`,
    );
    expect(() => joinWebChunks(distDir, root, [EXPLORE])).toThrow(/runs a module/);
    writeChunk(
      'ready-ccc.js',
      [{ source: '/apps/mobile/src/features/explore/ready.tsx', id: 20 }],
      '',
    );
    expect(() => joinWebChunks(distDir, root, [EXPLORE])).toThrow(/does not say/);
  });
});

it('puts a page that asks for a query before the plain page of its address', () => {
  FIRST_PAGES.forEach(({ paths, query }, at) => {
    if (query === undefined) return;
    const plain = FIRST_PAGES.findIndex(
      (page) => page.query === undefined && page.paths[0] === paths[0],
    );
    expect(plain).toBeGreaterThan(at);
  });
});

it('names pages and parts the app has', () => {
  for (const { route, ahead, soon = [] } of FIRST_PAGES) {
    const ours = soon.filter((part) => part.startsWith('apps/'));
    for (const file of [`apps/mobile/app/${route}.tsx`, ...ahead, ...ours]) {
      expect(() => readFileSync(join(repoRoot(), file)), file).not.toThrow();
    }
  }
});

it('counts Google where the build has its id, and never Apple, which the web does not offer', () => {
  expect(otherWaysInOf({})).toBe(0);
  expect(otherWaysInOf({ EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: ' ' })).toBe(0);
  expect(
    otherWaysInOf({ EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: 'a', EXPO_PUBLIC_APPLE_SERVICES_ID: 'b' }),
  ).toBe(1);
});

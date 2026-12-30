import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type BundleConfig,
  type Chunk,
  type RouteMeasure,
  BundleConfigSchema,
  bundleProblems,
  bundleReport,
  bundleTable,
  coldLoadProblems,
  coldLoadTable,
  entryChunkNames,
  groupChunks,
  lazyPatternsFor,
  loweredCeilings,
  measureBundle,
  measureColdLoads,
  normaliseSource,
  parseChunk,
  parseModuleDefinition,
  readChunks,
  reportPath,
  settledNotes,
  sizeGroups,
  sourcesOf,
  standInProblems,
  writeBaseline,
  writeReport,
} from './check-bundle.ts';
import { completionOf, JOINED_DIR, JOINED_LIST } from './lib/joined-files.ts';
import type { JoinedPage } from './lib/joined-files.ts';
import { repoRoot } from './lib/repo-root.ts';

const CHUNK_DIR = '_expo/static/js/web';
const LAZY = [
  'node_modules/maplibre-gl/',
  'node_modules/@cantoo/pdf-lib/',
  'apps/mobile/app/admin/',
];
const MAPLIBRE_MODULE = 'node_modules/.pnpm/maplibre-gl@6.18.0/node_modules/maplibre-gl/dist/x.js';

const CONFIG: BundleConfig = {
  limitBytes: 500000,
  routes: ['index'],
  lazy: LAZY,
  baseline: { index: { entry: 0, common: 0, route: 0, total: 0 } },
};

// What an async chunk ends with after its last module (Metro's chunk completion script).
const COMPLETION = [
  '(function(){var s=typeof document!=="undefined"&&document.currentScript;if(s){',
  '(globalThis.__expo_chunk_completion__||(globalThis.__expo_chunk_completion__=new Set())).add(s.src);}})();',
];

let root: string;
let distDir: string;

/** One module of a fixture chunk: its source path as Metro writes it, its id and its `import()` loads. */
type FixtureModule = {
  source: string;
  id: number;
  loads?: Record<number, readonly string[] | string | null>;
  body?: string;
};

/** A Metro module definition on one line; `loads` becomes the dependency map's `paths`. */
function definition(module: FixtureModule): string {
  const body = module.body ?? 'var o={a:[1,2]};m.exports=o';
  if (module.loads === undefined) {
    return `__d(function(g,r,i,a,m,e,d){${body}},${String(module.id)},[1,2]);`;
  }
  const paths = Object.fromEntries(
    Object.entries(module.loads).map(([id, names]) => [
      id,
      names === null
        ? null
        : typeof names === 'string'
          ? `/${CHUNK_DIR}/${names}`
          : names.map((name) => `/${CHUNK_DIR}/${name}`),
    ]),
  );
  const dependencyMap = { '0': 1, '1': Number(Object.keys(module.loads)[0] ?? 0), paths };
  return `__d(function(g,r,i,a,m,e,d){${body};r(d[0])(d[1],d.paths)},${String(module.id)},${JSON.stringify(dependencyMap)});`;
}

/**
 * Writes a chunk as Metro's granular export writes it: optional prelude lines, one module definition
 * per line, the chunk's own trailing code, and an indexed source map with one section per line.
 */
function writeChunk(
  name: string,
  modules: readonly FixtureModule[],
  options: { prelude?: readonly string[]; tail?: readonly string[] } = {},
): void {
  const prelude = options.prelude ?? [];
  const lines = [
    ...prelude,
    ...modules.map(definition),
    ...(options.tail ?? COMPLETION),
    `//# sourceMappingURL=/${CHUNK_DIR}/${name}.map`,
  ];
  writeFileSync(join(distDir, CHUNK_DIR, name), lines.join('\n'));
  const sources = [...prelude.map(() => '__prelude__'), ...modules.map((module) => module.source)];
  const map = {
    version: 3,
    sections: sources.map((source, line) => ({
      offset: { line, column: 0 },
      map: { version: 3, sources: [source], names: [], mappings: '' },
    })),
  };
  writeFileSync(join(distDir, CHUNK_DIR, `${name}.map`), JSON.stringify(map));
}

/**
 * A granular export: index.html loads a runtime and an entry chunk; the entry's route context
 * imports the root layout, the `index` route and the `explore` route, each with the chunks it needs;
 * the `index` route's own code imports a gallery and a map chunk that are not loaded on first load.
 */
function writeFixtureExport(options: { smallShared?: readonly string[] } = {}): void {
  writeFileSync(
    join(distDir, 'index.html'),
    `<!doctype html><html><head></head><body><div id="root"></div><script src="/${CHUNK_DIR}/runtime-aaa.js" defer></script><script src="/${CHUNK_DIR}/entry-bbb.js" defer></script></body></html>`,
  );
  writeChunk('runtime-aaa.js', [], { prelude: ['var __BUNDLE_START_TIME__=1;'], tail: [] });
  writeChunk(
    'entry-bbb.js',
    [
      { source: '/apps/mobile/index.ts', id: 1, body: 'var entry="entry code";'.repeat(20) },
      {
        source: '/node_modules/expo-router/_ctx.web.js',
        id: 2,
        loads: {
          10: ['_layout-ccc.js', '__shared-root.js'],
          11: ['index-ddd.js', '__shared-big.js', '__shared-small.js'],
          12: ['explore-eee.js', '__shared-big.js', '__shared-explore.js'],
        },
      },
    ],
    { tail: ['__r(1);'] },
  );
  writeChunk('_layout-ccc.js', [{ source: '/apps/mobile/app/_layout.tsx', id: 10 }]);
  writeChunk('__shared-root.js', [
    { source: '/apps/mobile/src/ui/root.tsx', id: 30, body: 'var root="root";'.repeat(3) },
  ]);
  writeChunk('index-ddd.js', [
    {
      source: '/apps/mobile/app/index.tsx',
      id: 11,
      loads: { 20: ['gallery-fff.js', '__shared-gallery.js'], 21: ['map-ggg.js'] },
    },
  ]);
  writeChunk('__shared-big.js', [
    { source: '/packages/shared/src/index.ts', id: 31, body: 'var shared="big";'.repeat(30) },
    { source: '/packages/shared/src/common.ts', id: 32 },
  ]);
  writeChunk(
    '__shared-small.js',
    (options.smallShared ?? ['/packages/shared/src/small.ts']).map((source, index) => ({
      source,
      id: 33 + index * 100,
    })),
  );
  writeChunk('explore-eee.js', [{ source: '/apps/mobile/app/explore.tsx', id: 12 }]);
  writeChunk('__shared-explore.js', [{ source: '/packages/shared/src/explore.ts', id: 34 }]);
  writeChunk('gallery-fff.js', [
    { source: '/apps/mobile/src/features/dev/gallery.tsx', id: 20, body: 'var g=1;'.repeat(40) },
  ]);
  writeChunk('__shared-gallery.js', [{ source: '/packages/shared/src/gallery.ts', id: 35 }]);
  writeChunk('map-ggg.js', [{ source: `/${MAPLIBRE_MODULE}`, id: 21 }]);
}

function gzipped(name: string): number {
  return gzipSync(readFileSync(join(distDir, CHUNK_DIR, name)), { level: 9 }).length;
}

/** A joined file that holds the chunks named, with more code of its own behind them. */
function writeJoined(name: string, held: readonly string[], more = ''): string {
  const parts = held.map((chunkName) => {
    const text = readFileSync(join(distDir, CHUNK_DIR, chunkName), 'utf8');
    return `${text.split('\n')[0] ?? ''}\n${completionOf(`/${CHUNK_DIR}/${chunkName}`)}`;
  });
  mkdirSync(join(distDir, JOINED_DIR), { recursive: true });
  writeFileSync(join(distDir, JOINED_DIR, name), [...parts, more].join('\n'));
  return `/${JOINED_DIR}${name}`;
}

function writeJoinedList(pages: readonly JoinedPage[]): void {
  writeFileSync(join(distDir, JOINED_LIST), JSON.stringify({ version: 1, pages }));
}

function sum(names: readonly string[]): number {
  return names.reduce((total, name) => total + gzipped(name), 0);
}

function fixtureGroups(route: string) {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  return groupChunks(route, readChunks(distDir, root), entryChunkNames(html), LAZY);
}

/** A chunk as `readChunks` returns it, for tests that need no files. */
function chunk(
  name: string,
  modules: Readonly<Record<string, number>>,
  asyncLoads: Readonly<Record<string, readonly string[]>> = {},
): Chunk {
  return { name, modules: Object.keys(modules), moduleIds: modules, asyncLoads };
}

function measure(total: number, lazyModules: string[] = []): RouteMeasure {
  return {
    route: 'index',
    routeFile: 'apps/mobile/app/index.tsx',
    sizes: { entry: total, common: 0, route: 0, total },
    lazyModules,
    missing: [],
    unresolved: [],
  };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'check-bundle-'));
  distDir = join(root, 'apps/mobile/dist');
  mkdirSync(join(distDir, CHUNK_DIR), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('check-bundle', () => {
  it('counts every chunk the router loads for the route and its layouts, each once', () => {
    writeFixtureExport();
    expect(fixtureGroups('index')).toEqual({
      route: 'index',
      routeFile: 'apps/mobile/app/index.tsx',
      entry: ['entry-bbb.js', 'runtime-aaa.js'],
      routeChunk: 'index-ddd.js',
      common: ['__shared-big.js', '__shared-root.js', '__shared-small.js', '_layout-ccc.js'],
      lazyModules: [],
      missing: [],
      unresolved: [],
    });
    const [measured] = measureBundle(distDir, root, CONFIG);
    const entry = sum(['entry-bbb.js', 'runtime-aaa.js']);
    const common = sum([
      '__shared-big.js',
      '__shared-root.js',
      '__shared-small.js',
      '_layout-ccc.js',
    ]);
    const route = gzipped('index-ddd.js');
    expect(measured).toEqual({
      route: 'index',
      routeFile: 'apps/mobile/app/index.tsx',
      sizes: { entry, common, route, total: entry + common + route },
      lazyModules: [],
      missing: [],
      unresolved: [],
    });
    expect(bundleProblems(measureBundle(distDir, root, CONFIG), CONFIG.limitBytes)).toEqual([]);
  });

  it('a shared chunk two routes load counts in each route, and its size is in common', () => {
    writeFixtureExport();
    const config = { ...CONFIG, routes: ['index', 'explore'] };
    const [index, explore] = measureBundle(distDir, root, config);
    expect(fixtureGroups('explore').common).toEqual([
      '__shared-big.js',
      '__shared-explore.js',
      '__shared-root.js',
      '_layout-ccc.js',
    ]);
    expect(index?.sizes.common).toBe(
      sum(['__shared-big.js', '__shared-root.js', '__shared-small.js', '_layout-ccc.js']),
    );
    expect(explore?.sizes.common).toBe(
      sum(['__shared-big.js', '__shared-explore.js', '__shared-root.js', '_layout-ccc.js']),
    );
    expect(index?.sizes.common).toBeGreaterThan(gzipped('__shared-big.js'));
  });

  it("a chunk only an import() in the route's code loads is not counted", () => {
    writeFixtureExport();
    const groups = fixtureGroups('index');
    const counted = [...groups.entry, groups.routeChunk, ...groups.common];
    for (const name of ['gallery-fff.js', '__shared-gallery.js', 'map-ggg.js', 'explore-eee.js']) {
      expect(counted).not.toContain(name);
    }
    // The map chunk holds a lazy module; reaching it only through import() is not a failure.
    expect(groups.lazyModules).toEqual([]);
  });

  it('a chunk two lists name is counted once', () => {
    const chunks = [
      chunk(
        'entry.js',
        { 'apps/mobile/index.ts': 1, 'node_modules/expo-router/_ctx.js': 2 },
        {
          10: ['_layout.js', 'shared.js'],
          11: ['index.js', 'shared.js'],
        },
      ),
      chunk('_layout.js', { 'apps/mobile/app/_layout.tsx': 10 }, { 11: ['index.js', 'shared.js'] }),
      chunk('shared.js', { 'packages/shared/src/index.ts': 30 }),
      chunk('index.js', { 'apps/mobile/app/index.tsx': 11 }),
    ];
    const groups = groupChunks('index', chunks, ['entry.js'], LAZY);
    expect(groups.common).toEqual(['_layout.js', 'shared.js']);
    const bytes: Record<string, number> = {
      'entry.js': 1000,
      '_layout.js': 30,
      'shared.js': 400,
      'index.js': 7,
    };
    expect(sizeGroups(groups, (name) => bytes[name] ?? 0)).toEqual({
      entry: 1000,
      common: 430,
      route: 7,
      total: 1437,
    });
  });

  it('measures a legacy export: the common chunk in index.html, one chunk per route', () => {
    const chunks = [
      chunk('runtime.js', {}),
      chunk('__common.js', { 'packages/shared/src/index.ts': 30, 'apps/mobile/src/ui/x.tsx': 31 }),
      chunk(
        'entry.js',
        { 'apps/mobile/index.ts': 1, 'node_modules/expo-router/_ctx.js': 2 },
        {
          10: ['_layout.js'],
          11: ['index.js'],
          12: ['explore.js'],
        },
      ),
      chunk('_layout.js', { 'apps/mobile/app/_layout.tsx': 10 }, { 20: ['gallery.js'] }),
      chunk('index.js', { 'apps/mobile/app/index.tsx': 11 }),
      chunk('explore.js', { 'apps/mobile/app/explore.tsx': 12 }),
      chunk('gallery.js', { 'apps/mobile/src/features/dev/gallery.tsx': 20 }),
    ];
    expect(groupChunks('index', chunks, ['runtime.js', '__common.js', 'entry.js'], LAZY)).toEqual({
      route: 'index',
      routeFile: 'apps/mobile/app/index.tsx',
      entry: ['runtime.js', '__common.js', 'entry.js'],
      routeChunk: 'index.js',
      common: ['_layout.js'],
      lazyModules: [],
      missing: [],
      unresolved: [],
    });
  });

  it('the limit is 500,000 bytes, inclusive', () => {
    expect(bundleProblems([measure(500000)], 500000)).toEqual([
      'route index: 500000 gzipped bytes, the limit is under 500000 (D-448, D-822)',
    ]);
    expect(bundleProblems([measure(499999)], 500000)).toEqual([]);
  });

  it('a settled route passes at or under its settled figure and fails past it', () => {
    const settled = { index: { bytes: 520000, date: '2026-12-09', question: 'O-30' } };
    expect(bundleProblems([measure(520000)], 500000, settled)).toEqual([]);
    expect(bundleProblems([measure(510000)], 500000, settled)).toEqual([]);
    expect(bundleProblems([measure(520001)], 500000, settled)).toEqual([
      'route index: 520001 gzipped bytes, over its settled miss of 520000 (D-711; O-30)',
    ]);
  });

  it('a route with no settled entry keeps the limit, and removing the entry restores it', () => {
    const settled = { other: { bytes: 520000, date: '2026-12-09', question: 'O-30' } };
    const other = { ...measure(510000), route: 'other' };
    expect(bundleProblems([measure(510000), other], 500000, settled)).toEqual([
      'route index: 510000 gzipped bytes, the limit is under 500000 (D-448, D-822)',
    ]);
    expect(bundleProblems([other], 500000)).toEqual([
      'route other: 510000 gzipped bytes, the limit is under 500000 (D-448, D-822)',
    ]);
  });

  it('a settled route still fails on a lazy module', () => {
    const settled = { index: { bytes: 520000, date: '2026-12-09', question: 'O-30' } };
    expect(bundleProblems([measure(400000, [MAPLIBRE_MODULE])], 500000, settled)).toEqual([
      `route index: the lazy module ${MAPLIBRE_MODULE} is in the route's entry, common or route chunk (D-164)`,
    ]);
  });

  it('a settled entry for a route the check does not measure fails', () => {
    const settled = { gone: { bytes: 520000, date: '2026-12-09', question: 'O-30' } };
    expect(bundleProblems([measure(400000)], 500000, settled)).toEqual([
      'settled miss for gone: the route is not measured, remove the entry',
    ]);
  });

  it('reads settled entries from the configuration and notes each one it applies', () => {
    const config = BundleConfigSchema.parse({
      ...CONFIG,
      settled: { index: { bytes: 520000, date: '2026-12-09', question: 'O-30' } },
    });
    expect(settledNotes([measure(510000)], config)).toEqual([
      'route index: settled miss since 2026-12-09, allowed up to 520000 instead of under 500000; waits on O-30',
    ]);
    expect(settledNotes([measure(510000)], CONFIG)).toEqual([]);
    expect(
      BundleConfigSchema.safeParse({
        ...CONFIG,
        settled: { index: { bytes: 520000, date: 'soon', question: 'O-30' } },
      }).success,
    ).toBe(false);
  });

  it('a settled entry may carry a note on its growth, never an empty one', () => {
    const entry = { bytes: 520000, date: '2026-12-09', question: 'O-30' };
    const parsed = BundleConfigSchema.parse({
      ...CONFIG,
      settled: { index: { ...entry, note: 'grew with the overlay fix' } },
    });
    expect(parsed.settled?.['index']?.note).toBe('grew with the overlay fix');
    expect(
      BundleConfigSchema.safeParse({ ...CONFIG, settled: { index: { ...entry, note: '' } } })
        .success,
    ).toBe(false);
  });

  it('a lazy module in a shared chunk the route loads fails', () => {
    writeFixtureExport({ smallShared: ['/packages/shared/src/small.ts', `/${MAPLIBRE_MODULE}`] });
    const measures = measureBundle(distDir, root, CONFIG);
    expect(measures[0]?.lazyModules).toEqual([MAPLIBRE_MODULE]);
    expect(bundleProblems(measures, CONFIG.limitBytes)).toEqual([
      `route index: the lazy module ${MAPLIBRE_MODULE} is in the route's entry, common or route chunk (D-164)`,
    ]);
  });

  it('an exception lifts a lazy module for its own routes and for no other', () => {
    const lazy = ['a/', { module: 'b/', except: ['map', 'explore'] }];
    expect(lazyPatternsFor('map', lazy)).toEqual(['a/']);
    expect(lazyPatternsFor('index', lazy)).toEqual(['a/', 'b/']);

    writeFixtureExport({ smallShared: ['/packages/shared/src/small.ts', `/${MAPLIBRE_MODULE}`] });
    const config = (except: string[]): BundleConfig =>
      BundleConfigSchema.parse({
        ...CONFIG,
        lazy: [{ module: 'node_modules/maplibre-gl/', except }],
      });
    expect(measureBundle(distDir, root, config(['index']))[0]?.lazyModules).toEqual([]);
    expect(measureBundle(distDir, root, config(['other']))[0]?.lazyModules).toEqual([
      MAPLIBRE_MODULE,
    ]);
    expect(
      BundleConfigSchema.safeParse({ ...CONFIG, lazy: [{ module: 'b/', except: [] }] }).success,
    ).toBe(false);
  });

  it('an exception for a route the check does not measure fails', () => {
    expect(
      bundleProblems([measure(400000)], 500000, {}, [{ module: 'b/', except: ['index', 'gone'] }]),
    ).toEqual(['lazy module b/: its exception gone is not measured, remove it']);
  });

  it('the configuration lists every route of the app but the development ones', () => {
    const app = join(repoRoot(), 'apps/mobile/app');
    const routes = readdirSync(app, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx'))
      .map((file) => file.slice(0, -'.tsx'.length))
      .filter((file) => !/(?:^|\/)(?:_layout|\+native-intent)$/.test(file))
      .filter((file) => !file.startsWith('dev/'));
    const config = BundleConfigSchema.parse(
      JSON.parse(readFileSync(join(repoRoot(), 'docs/perf/web-bundle.json'), 'utf8')),
    );
    expect([...config.routes].sort()).toEqual(routes.sort());
    expect(Object.keys(config.baseline).sort()).toEqual([...config.routes].sort());
  });

  it('finds a nested bracketed route and counts only the layouts on its path', () => {
    const chunks = [
      chunk(
        'entry.js',
        { 'apps/mobile/index.ts': 1, 'node_modules/expo-router/_ctx.js': 2 },
        {
          10: ['_layout-root.js'],
          11: ['_layout-slug.js', 'office-shared.js'],
          12: ['_layout-id.js', 'other-shared.js'],
          13: ['index.js', 'office-shared.js', 'page-shared.js'],
          14: ['explore.js'],
        },
      ),
      chunk('_layout-root.js', { 'apps/mobile/app/_layout.tsx': 10 }),
      chunk('_layout-slug.js', { 'apps/mobile/app/office/[slug]/_layout.ts': 11 }),
      chunk('_layout-id.js', { 'apps/mobile/app/office/[id]/_layout.tsx': 12 }),
      chunk('office-shared.js', { 'packages/shared/src/office.ts': 30 }),
      chunk('other-shared.js', { 'packages/shared/src/other.ts': 31 }),
      chunk('page-shared.js', { 'packages/shared/src/page.ts': 32 }),
      chunk('index.js', { 'apps/mobile/app/office/[slug]/index.tsx': 13 }),
      chunk('explore.js', { 'apps/mobile/app/explore.tsx': 14 }),
    ];
    const groups = groupChunks('office/[slug]/index', chunks, ['entry.js'], LAZY);
    expect(groups).toEqual({
      route: 'office/[slug]/index',
      routeFile: 'apps/mobile/app/office/[slug]/index.tsx',
      entry: ['entry.js'],
      routeChunk: 'index.js',
      common: ['_layout-root.js', '_layout-slug.js', 'office-shared.js', 'page-shared.js'],
      lazyModules: [],
      missing: [],
      unresolved: [],
    });
    // The brackets are literal characters: they match no other segment, as a glob's would.
    expect(groupChunks('office/[sl]/index', chunks, ['entry.js'], LAZY).routeFile).toBe(null);
    expect(groupChunks('index', chunks, ['entry.js'], LAZY).routeFile).toBe(null);
  });

  it('a stand-in of the tests fails in any chunk, also in one that loads late', () => {
    const real = 'node_modules/@citizenrun/messaging/dist/protected/client/index.js';
    const standIn = 'node_modules/@citizenrun/messaging/dist/protected/testing/index.js';
    const fake = 'apps/mobile/src/test/platform/private-core.ts';
    expect(standInProblems([{ name: 'late.js', modules: [real, 'apps/mobile/src/a.ts'] }])).toEqual(
      [],
    );
    expect(standInProblems([{ name: 'late.js', modules: [real, standIn, fake] }])).toEqual([
      `chunk late.js: holds ${standIn}, which is for tests alone`,
      `chunk late.js: holds ${fake}, which is for tests alone`,
    ]);
  });

  it('a lazy module in the entry chunk fails', () => {
    const chunks = [
      chunk('entry.js', { 'apps/mobile/index.ts': 1, [MAPLIBRE_MODULE]: 2 }, { 11: ['index.js'] }),
      chunk('index.js', { 'apps/mobile/app/index.tsx': 11 }),
    ];
    expect(groupChunks('index', chunks, ['entry.js'], LAZY).lazyModules).toEqual([MAPLIBRE_MODULE]);
  });

  it('a layout inside an entry chunk is not counted twice', () => {
    const chunks = [
      chunk(
        'entry.js',
        { 'apps/mobile/index.ts': 1, 'apps/mobile/app/_layout.tsx': 10 },
        {
          11: ['index.js'],
        },
      ),
      chunk('index.js', { 'apps/mobile/app/index.tsx': 11 }),
    ];
    const groups = groupChunks('index', chunks, ['entry.js'], LAZY);
    expect(groups.entry).toEqual(['entry.js']);
    expect(groups.common).toEqual([]);
    expect(groups.routeChunk).toBe('index.js');
    expect(groups.unresolved).toEqual([]);
  });

  it('a lazy module in a layout chunk fails', () => {
    const chunks = [
      chunk('entry.js', { 'apps/mobile/index.ts': 1 }, { 10: ['_layout.js'], 11: ['index.js'] }),
      chunk('_layout.js', { 'apps/mobile/app/_layout.tsx': 10, [MAPLIBRE_MODULE]: 40 }),
      chunk('index.js', { 'apps/mobile/app/index.tsx': 11 }),
    ];
    const groups = groupChunks('index', chunks, ['entry.js'], LAZY);
    expect(groups.common).toEqual(['_layout.js']);
    expect(groups.lazyModules).toEqual([MAPLIBRE_MODULE]);
    const measured: RouteMeasure = {
      route: 'index',
      routeFile: groups.routeFile,
      sizes: sizeGroups(groups, () => 1),
      lazyModules: groups.lazyModules,
      missing: groups.missing,
      unresolved: groups.unresolved,
    };
    expect(bundleProblems([measured], CONFIG.limitBytes)).toEqual([
      `route index: the lazy module ${MAPLIBRE_MODULE} is in the route's entry, common or route chunk (D-164)`,
    ]);
  });

  it('a route module whose chunk list is not found is reported, not undercounted', () => {
    const chunks = [
      chunk('entry.js', { 'apps/mobile/index.ts': 1 }, { 10: ['_layout.js'] }),
      chunk('_layout.js', { 'apps/mobile/app/_layout.tsx': 10 }),
      { name: 'index.js', modules: ['apps/mobile/app/index.tsx'], moduleIds: {}, asyncLoads: {} },
    ];
    const groups = groupChunks('index', chunks, ['entry.js'], LAZY);
    expect(groups.unresolved).toEqual(['apps/mobile/app/index.tsx']);
    const measured: RouteMeasure = {
      route: 'index',
      routeFile: groups.routeFile,
      sizes: sizeGroups(groups, () => 1),
      lazyModules: groups.lazyModules,
      missing: groups.missing,
      unresolved: groups.unresolved,
    };
    expect(bundleProblems([measured], CONFIG.limitBytes)).toEqual([
      "route index: no chunk's import of apps/mobile/app/index.tsx names the chunks it loads, so the route's total is not known",
    ]);
  });

  it('a chunk the route loads that the export lacks is reported', () => {
    writeFixtureExport();
    rmSync(join(distDir, CHUNK_DIR, '__shared-small.js'));
    rmSync(join(distDir, CHUNK_DIR, '__shared-small.js.map'));
    const measures = measureBundle(distDir, root, CONFIG);
    expect(measures[0]?.missing).toEqual(['__shared-small.js']);
    expect(bundleProblems(measures, CONFIG.limitBytes)).toEqual([
      `route index: loads ${CHUNK_DIR}/__shared-small.js, which the export does not have`,
    ]);
  });

  it('a route no chunk holds is reported', () => {
    writeFixtureExport();
    const config = { ...CONFIG, routes: ['elsewhere'] };
    const measures = measureBundle(distDir, root, config);
    expect(measures[0]?.routeFile).toBeNull();
    expect(bundleProblems(measures, config.limitBytes)).toEqual([
      'route elsewhere: no chunk holds apps/mobile/app/elsewhere.tsx, apps/mobile/app/elsewhere.ts, apps/mobile/app/elsewhere.jsx, apps/mobile/app/elsewhere.js',
    ]);
  });

  describe('the cold load of a first page', () => {
    const HELD = ['_layout-ccc.js', '__shared-root.js', 'index-ddd.js', '__shared-big.js'];
    const INDEX = { paths: ['/'], route: 'index' };
    const weigh = (script: string): number =>
      gzipSync(readFileSync(join(distDir, script)), { level: 9 }).length;
    const entry = (): number => sum(['entry-bbb.js', 'runtime-aaa.js']);

    it('counts the joined file and what it does not hold, and no chunk it replaces', () => {
      writeFixtureExport();
      const script = writeJoined('index-1.js', HELD);
      writeJoinedList([{ ...INDEX, script }]);
      const outside = gzipped('__shared-small.js');
      const joined = weigh(script);
      expect(measureColdLoads(distDir, root)).toEqual([
        { name: 'index', entry: entry(), joined, outside, total: entry() + joined + outside },
      ]);
    });

    it('fails once the joined file grows past its ceiling, though no chunk has grown', () => {
      writeFixtureExport();
      writeJoinedList([{ ...INDEX, script: writeJoined('index-1.js', HELD) }]);
      const before = measureBundle(distDir, root, CONFIG);
      const ceilings = { index: measureColdLoads(distDir, root)[0]?.total ?? 0 };
      expect(coldLoadProblems(measureColdLoads(distDir, root), ceilings)).toEqual([]);

      writeJoined('index-1.js', HELD, 'var more="something else that came along";');
      const grown = measureColdLoads(distDir, root);
      expect(coldLoadProblems(grown, ceilings)).toEqual([
        `cold load of index: ${String(grown[0]?.total)} gzipped bytes, its ceiling is ${String(ceilings.index)}`,
      ]);
      // The first watch does not see the file at all: it has limits of its own.
      expect(measureBundle(distDir, root, CONFIG)).toEqual(before);
    });

    it('the first watch still fails where late code becomes early, joined file or not', () => {
      writeFixtureExport({ smallShared: [`/${MAPLIBRE_MODULE}`] });
      const all = [...HELD, '__shared-small.js'];
      writeJoinedList([{ ...INDEX, script: writeJoined('index-1.js', all) }]);
      expect(bundleProblems(measureBundle(distDir, root, CONFIG), CONFIG.limitBytes)).toEqual([
        `route index: the lazy module ${MAPLIBRE_MODULE} is in the route's entry, common or route chunk (D-164)`,
      ]);
    });

    it('weighs a page opened by a query by itself, with the library it asks for early', () => {
      writeFixtureExport();
      const script = writeJoined('index-1.js', HELD);
      const opened = writeJoined('index-map-1.js', [
        ...HELD,
        '__shared-small.js',
        'gallery-fff.js',
      ]);
      const preload = [`/${CHUNK_DIR}/map-ggg.js`];
      writeJoinedList([
        { ...INDEX, query: ['view', 'office'], script: opened, preload },
        { ...INDEX, script },
      ]);
      const [map, plain] = measureColdLoads(distDir, root);
      expect(map).toMatchObject({
        name: 'index?view|office',
        joined: weigh(opened),
        outside: gzipped('map-ggg.js'),
      });
      expect(plain).toMatchObject({ name: 'index', joined: weigh(script) });
    });

    it('wants a ceiling for each page and a page for each ceiling', () => {
      const load = { name: 'index', entry: 1, joined: 2, outside: 3, total: 6 };
      expect(coldLoadProblems([load], {})).toEqual([
        'cold load of index: 6 gzipped bytes and no ceiling for it',
      ]);
      expect(coldLoadProblems([load], { index: 6, gone: 9 })).toEqual([
        'cold load of gone: the page is not measured, remove its ceiling',
      ]);
      expect(coldLoadTable([load], { index: 7 }).split('\n')[2]?.split(/\s+/)).toEqual([
        'index',
        '1',
        '2',
        '3',
        '6',
        '7',
      ]);
    });

    it('an update sets a ceiling one percent over its page and never raises one', () => {
      const load = (name: string, total: number) => ({
        name,
        entry: total,
        joined: 0,
        outside: 0,
        total,
      });
      const loads = [load('new', 1000), load('lighter', 1000), load('heavier', 1000)];
      expect(loweredCeilings(loads, { lighter: 2000, heavier: 900, gone: 5 })).toEqual({
        new: 1010,
        lighter: 1010,
        heavier: 900,
      });
    });

    it('refuses a joined file that names no chunk', () => {
      writeFixtureExport();
      writeJoinedList([{ ...INDEX, script: writeJoined('index-1.js', []) }]);
      expect(() => measureColdLoads(distDir, root)).toThrow(/does not say which chunks/);
    });
  });

  it('prints one row per route with entry, common, route chunk and total', () => {
    writeFixtureExport();
    const measures = measureBundle(distDir, root, CONFIG);
    const sizes = measures[0]?.sizes;
    const lines = bundleTable(measures, CONFIG).split('\n');
    expect(lines[0]?.split(/\s+/)).toEqual([
      'route',
      'entry',
      'common',
      'route',
      'chunk',
      'total',
      'baseline',
      'change',
    ]);
    expect(lines[2]?.split(/\s+/)).toEqual([
      'index',
      String(sizes?.entry),
      String(sizes?.common),
      String(sizes?.route),
      String(sizes?.total),
      '0',
      `+${String(sizes?.total)}`,
    ]);
  });

  it('update writes the measured baseline', async () => {
    writeFixtureExport();
    const configPath = join(root, 'web-bundle.json');
    writeFileSync(configPath, JSON.stringify(CONFIG));
    const measures = measureBundle(distDir, root, CONFIG);
    await writeBaseline(configPath, CONFIG, measures);
    const written = BundleConfigSchema.parse(JSON.parse(readFileSync(configPath, 'utf8')));
    expect(written).toEqual({ ...CONFIG, baseline: { index: measures[0]?.sizes } });
    expect(written.baseline.index?.total).toBeGreaterThan(0);
  });

  it('report totals', () => {
    const report = bundleReport({
      routes: { index: { entry: 200000, common: 150000, route: 100000 } },
      limitBytes: 500000,
      lazyViolations: [],
    });
    expect(report).toEqual({
      routes: { index: { entry: 200000, common: 150000, route: 100000, total: 450000 } },
      pass: true,
    });
  });

  it('the limit is exclusive', () => {
    const report = bundleReport({
      routes: {
        index: { entry: 1, common: 1, route: 1 },
        other: { entry: 250000, common: 150000, route: 100000 },
      },
      limitBytes: 500000,
      lazyViolations: [],
    });
    expect(report.pass).toBe(false);
  });

  it('a lazy module fails', () => {
    const report = bundleReport({
      routes: { 'office/[slug]/index': { entry: 1, common: 1, route: 1 } },
      limitBytes: 500000,
      lazyViolations: [
        {
          route: 'office/[slug]/index',
          module: 'node_modules/maplibre-gl/dist/maplibre-gl.js',
        },
      ],
    });
    expect(report.pass).toBe(false);
  });

  const META = {
    date: '2027-01-15T15:00:00.000Z',
    gitSha: null,
    environment: 'local',
    device: 'fixture',
  } as const;

  it('no absolute path in the report', () => {
    writeFixtureExport({
      smallShared: [join(root, 'packages/shared/src/small.ts'), join(root, MAPLIBRE_MODULE)],
    });
    const path = join(root, 'reports/web-js.json');
    writeReport(path, measureBundle(distDir, root, CONFIG), CONFIG.limitBytes, root, META);
    const text = readFileSync(path, 'utf8');
    expect(text).not.toContain(root);
    const report = JSON.parse(text) as { lazyViolations: { module: string }[]; pass: boolean };
    expect(report).toMatchObject({ ...META, limitBytes: 500000, pass: false });
    expect(report.lazyViolations).toEqual([{ route: 'index', module: MAPLIBRE_MODULE }]);
  });

  it('a route whose chunks could not all be told does not pass', () => {
    const path = join(root, 'web-js.json');
    const passOf = (measured: RouteMeasure): unknown => {
      writeReport(path, [measured], 500000, root, META);
      return (JSON.parse(readFileSync(path, 'utf8')) as { pass: unknown }).pass;
    };
    expect(passOf(measure(400000))).toBe(true);
    expect(passOf({ ...measure(400000), missing: ['gone.js'] })).toBe(false);
    expect(passOf({ ...measure(400000), unresolved: ['apps/mobile/app/_layout.tsx'] })).toBe(false);
  });

  it('--report takes a file', () => {
    expect(reportPath(['--update'])).toBeNull();
    expect(reportPath(['--report', '/tmp/web-js.json'])).toBe('/tmp/web-js.json');
    expect(reportPath(['--report'])).toBeUndefined();
    expect(reportPath(['--report', '--update'])).toBeUndefined();
  });

  it('reads the script tags of index.html under the chunk folder only', () => {
    const html =
      '<script src="/_expo/static/js/web/a.js" defer></script><script src="https://example.test/x.js"></script><script src="_expo/static/js/web/b.js"></script>';
    expect(entryChunkNames(html)).toEqual(['a.js', 'b.js']);
  });

  it('reads the id and the import() loads of a module definition', () => {
    expect(
      parseModuleDefinition('__d(function(g,r,i,a,m,e,d){m.exports={a:1}},12,[3,4]);'),
    ).toEqual({
      id: 12,
      asyncLoads: {},
    });
    expect(
      parseModuleDefinition(
        `__d(function(g,r,i,a,m,e,d){var o={b:[1]},p=[2];r(d[0])(d[1],d.paths)},7,{"0":1,"1":9,"2":8,"3":6,"paths":{"9":["/${CHUNK_DIR}/a.js","/${CHUNK_DIR}/__shared-x-y.js"],"8":null,"6":"/${CHUNK_DIR}/worker.js"}});`,
      ),
    ).toEqual({
      id: 7,
      asyncLoads: { '9': ['a.js', '__shared-x-y.js'], '8': [], '6': ['worker.js'] },
    });
    expect(parseModuleDefinition('var __BUNDLE_START_TIME__=1;')).toBeNull();
    expect(parseModuleDefinition('__r(1);')).toBeNull();
  });

  it("reads a chunk's module ids past its trailing code and across a multi-line definition", () => {
    const text = [
      '__d(function(g,r,i,a,m,e,d){m.exports=`line one',
      'line two`},5,[1]);',
      `__d(function(g,r,i,a,m,e,d){r(d[0])(d[1],d.paths)},6,{"0":1,"1":7,"paths":{"7":["/${CHUNK_DIR}/b.js"]}});`,
      ...COMPLETION,
      `//# sourceMappingURL=/${CHUNK_DIR}/a.js.map`,
    ].join('\n');
    const map = {
      version: 3,
      sections: [
        { offset: { line: 0, column: 0 }, map: { sources: ['/apps/mobile/src/a.ts'] } },
        { offset: { line: 2, column: 0 }, map: { sources: ['/apps/mobile/src/b.ts'] } },
      ],
    };
    expect(parseChunk('a.js', text, map, root)).toEqual({
      name: 'a.js',
      modules: ['apps/mobile/src/a.ts', 'apps/mobile/src/b.ts'],
      moduleIds: { 'apps/mobile/src/a.ts': 5, 'apps/mobile/src/b.ts': 6 },
      asyncLoads: { '7': ['b.js'] },
    });
  });

  it('normalises source paths to the repository root', () => {
    expect(normaliseSource('/apps/mobile/app/index.tsx', root)).toBe('apps/mobile/app/index.tsx');
    expect(normaliseSource(join(root, 'packages/shared/src/x.ts'), root)).toBe(
      'packages/shared/src/x.ts',
    );
    expect(normaliseSource(pathToFileURL(join(root, 'a/b.ts')).href, root)).toBe('a/b.ts');
    expect(normaliseSource('__prelude__', root)).toBe('__prelude__');
  });

  it('lists the sources of plain and indexed source maps', () => {
    expect(sourcesOf({ version: 3, sources: ['/a.ts', '/b.ts'] })).toEqual(['/a.ts', '/b.ts']);
    expect(
      sourcesOf({
        version: 3,
        sections: [
          { map: { sources: ['/a.ts'] } },
          { map: { sections: [{ map: { sources: ['/c.ts'] } }] } },
        ],
      }),
    ).toEqual(['/a.ts', '/c.ts']);
  });
});

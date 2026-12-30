import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { z } from 'zod';
import { writeFormatted } from './lib/format.ts';
import { chunksHeldBy, JOINED_LIST, readJoinedList } from './lib/joined-files.ts';
import type { JoinedPage } from './lib/joined-files.ts';
import { repoRoot } from './lib/repo-root.ts';
import { formatTable } from './lib/table.ts';

const SizesSchema = z.strictObject({
  entry: z.number().int().nonnegative(),
  common: z.number().int().nonnegative(),
  route: z.number().int().nonnegative(),
  /** The joined file of a page people open first, in place of the chunks it holds. */
  joined: z.number().int().nonnegative().optional(),
  total: z.number().int().nonnegative(),
});
export type RouteSizes = z.infer<typeof SizesSchema>;

/**
 * A route whose budget miss settled (D-711): it passes at or under `bytes`, its measured gzipped
 * size and 15,000 more, rounded up to the next 1,000, and fails when it grows past it. `question` is the owner
 * question the miss waits on (for example O-30); `note`, when present, says what a re-measure's
 * growth came from. Removing the entry restores `limitBytes`.
 */
const SettledSchema = z.strictObject({
  bytes: z.number().int().positive(),
  date: z.iso.date(),
  question: z.string().min(1),
  note: z.string().min(1).optional(),
});
export type SettledMiss = z.infer<typeof SettledSchema>;

/**
 * Code no listed route may hold on its first load. A plain pattern holds for every listed route.
 * One with `except` leaves out the routes named there, whose own page that code is.
 */
const LazySchema = z.union([
  z.string().min(1),
  z.strictObject({ module: z.string().min(1), except: z.array(z.string().min(1)).min(1) }),
]);
export type LazyEntry = z.infer<typeof LazySchema>;

/** The shape of `docs/perf/web-bundle.json` (D-164, D-448, D-822, D-711). */
export const BundleConfigSchema = z.strictObject({
  limitBytes: z.number().int().positive(),
  routes: z.array(z.string().min(1)).min(1),
  lazy: z.array(LazySchema),
  settled: z.record(z.string(), SettledSchema).optional(),
  baseline: z.record(z.string(), SizesSchema),
});
export type BundleConfig = z.infer<typeof BundleConfigSchema>;

/**
 * One exported chunk: its file name, the modules its source map lists, the Metro id of each module
 * it defines (by module path) and, for each module an `import()` in it loads (by that module's id),
 * the chunk files the loader fetches for that import.
 */
export type Chunk = {
  name: string;
  modules: readonly string[];
  moduleIds: Readonly<Record<string, number>>;
  asyncLoads: Readonly<Record<string, readonly string[]>>;
};

/**
 * The chunks one route loads, by file name; the lazy modules found among them; the chunk files it
 * loads that the export lacks; and the route or layout modules outside the entry whose loading
 * chunk list was not found, so the route's chunks cannot be told.
 */
export type RouteGroups = {
  route: string;
  routeFile: string | null;
  entry: string[];
  routeChunk: string | null;
  common: string[];
  lazyModules: string[];
  missing: string[];
  unresolved: string[];
};

export type RouteMeasure = {
  route: string;
  /** For the route opened at an address with a query that has a joined file of its own: its names. */
  query?: readonly string[];
  routeFile: string | null;
  sizes: RouteSizes;
  lazyModules: string[];
  missing: string[];
  unresolved: string[];
  /** Lazy modules that come with the joined file, because the page's screen asks for them at once. */
  joinedLazyModules?: string[];
};

/** How the table and the messages name a measure. */
function labelOf({ route, query }: Pick<RouteMeasure, 'route' | 'query'>): string {
  return query === undefined ? route : `${route}?${query.join('|')}`;
}

const APP_DIR = 'apps/mobile/app/';
export const CHUNK_DIR = '_expo/static/js/web/';
const ROUTE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'] as const;
const SCRIPT_TAG = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;

/** The module paths that can hold a route: `apps/mobile/app/<route>` with each extension. */
function routeFileCandidates(route: string): string[] {
  return ROUTE_EXTENSIONS.map((extension) => `${APP_DIR}${route}${extension}`);
}

/**
 * The module paths that can hold a layout of the route: `apps/mobile/app/<folder>_layout` with each
 * extension, for the app root and for every folder on the route's path.
 */
export function layoutFileCandidates(route: string): string[] {
  const folders = route.split('/').slice(0, -1);
  const prefixes = ['', ...folders.map((_, index) => `${folders.slice(0, index + 1).join('/')}/`)];
  return prefixes.flatMap((prefix) =>
    ROUTE_EXTENSIONS.map((extension) => `${APP_DIR}${prefix}_layout${extension}`),
  );
}

/** True when `module` matches a `lazy` pattern: the pattern starts the path or follows a `/`. */
export function matchesLazy(module: string, pattern: string): boolean {
  return module.startsWith(pattern) || module.includes(`/${pattern}`);
}

/** The `lazy` patterns that hold for `route`. */
export function lazyPatternsFor(route: string, lazy: readonly LazyEntry[]): string[] {
  return lazy.flatMap((entry) =>
    typeof entry === 'string' ? [entry] : entry.except.includes(route) ? [] : [entry.module],
  );
}

/** The file names of the chunks `index.html` loads with a script tag. */
export function entryChunkNames(html: string): string[] {
  const names: string[] = [];
  for (const match of html.matchAll(SCRIPT_TAG)) {
    const src = (match[1] ?? '').replace(/^\//, '');
    if (src.startsWith(CHUNK_DIR)) {
      const name = src.slice(CHUNK_DIR.length);
      if (!names.includes(name)) {
        names.push(name);
      }
    }
  }
  return names;
}

/** What an `import()` of one module loads. */
export function chunksLoadedFor(
  module: string,
  chunks: readonly Chunk[],
  entryNames: readonly string[],
): { names: string[]; isResolved: boolean } {
  const names = new Set<string>();
  const holders = chunks.filter((chunk) => chunk.modules.includes(module));
  let isResolved = true;
  for (const holder of holders) {
    names.add(holder.name);
    const id = holder.moduleIds[module];
    const lists = chunks.flatMap((chunk) => {
      const list = id === undefined ? undefined : chunk.asyncLoads[String(id)];
      return list === undefined ? [] : [list];
    });
    if (lists.length === 0 && !entryNames.includes(holder.name)) {
      isResolved = false;
    }
    for (const name of lists.flat()) {
      names.add(name);
    }
  }
  return { names: [...names], isResolved };
}

/**
 * Sorts the chunks a route loads on first load into three groups (D-164, 01 section 6.6 step 2).
 * The route loads the entry chunks `index.html` names and, for the route file and the layout of
 * the app root and of each folder on the route's path, the chunk that defines it and every chunk
 * the router's `import()` of it fetches (the dependency map's `paths` list, which holds every chunk
 * the imported module needs statically). A chunk reached only by another `import()`, such as one
 * inside the route's own code, is not loaded on first load and is not counted. The route chunk is
 * the chunk outside the entry that defines the route file; every other chunk the route loads is
 * common. Each chunk is in one group only, so it is counted once.
 */
export function groupChunks(
  route: string,
  chunks: readonly Chunk[],
  entryNames: readonly string[],
  lazy: readonly string[],
): RouteGroups {
  const candidates = routeFileCandidates(route);
  const holds = (chunk: Chunk): string | undefined =>
    chunk.modules.find((module) => candidates.includes(module));
  const entry = chunks.filter((chunk) => entryNames.includes(chunk.name));
  const routeChunk =
    chunks.find((chunk) => !entryNames.includes(chunk.name) && holds(chunk) !== undefined) ??
    entry.find((chunk) => holds(chunk) !== undefined) ??
    null;
  const routeFile = routeChunk === null ? null : (holds(routeChunk) ?? null);
  const firstLoad = [...(routeFile === null ? [] : [routeFile]), ...layoutFileCandidates(route)];
  const loaded = new Set(entry.map((chunk) => chunk.name));
  const unresolved: string[] = [];
  for (const module of firstLoad) {
    const { names, isResolved } = chunksLoadedFor(module, chunks, entryNames);
    if (!isResolved) {
      unresolved.push(module);
    }
    for (const name of names) {
      loaded.add(name);
    }
  }
  const known = new Set(chunks.map((chunk) => chunk.name));
  const missing = [...loaded].filter((name) => !known.has(name)).sort();
  const routeChunkName =
    routeChunk === null || entryNames.includes(routeChunk.name) ? null : routeChunk.name;
  const common = chunks.filter(
    (chunk) =>
      loaded.has(chunk.name) && !entryNames.includes(chunk.name) && chunk.name !== routeChunkName,
  );
  const counted = [...entry, ...chunks.filter((chunk) => chunk.name === routeChunkName), ...common];
  const isLazy = (module: string): boolean => lazy.some((pattern) => matchesLazy(module, pattern));
  const lazyModules = [
    ...new Set(counted.flatMap((chunk) => chunk.modules.filter((module) => isLazy(module)))),
  ].sort();
  return {
    route,
    routeFile,
    entry: entry.map((chunk) => chunk.name),
    routeChunk: routeChunkName,
    common: common.map((chunk) => chunk.name),
    lazyModules,
    missing,
    unresolved,
  };
}

/** Sums the gzipped sizes of each group; `sizeOf` gives one chunk's gzipped bytes. */
export function sizeGroups(groups: RouteGroups, sizeOf: (name: string) => number): RouteSizes {
  const sum = (names: readonly string[]): number =>
    names.reduce((total, name) => total + sizeOf(name), 0);
  const entry = sum(groups.entry);
  const common = sum(groups.common);
  const route = groups.routeChunk === null ? 0 : sizeOf(groups.routeChunk);
  return { entry, common, route, total: entry + common + route };
}

/**
 * One line per failure: a route with no chunk, a route at or over the limit (or, for a route whose
 * miss settled, over its settled figure), a route or layout whose chunk list was not found, a chunk
 * the export lacks, a lazy module loaded, a settled entry or a lazy exception for a route the check
 * does not measure.
 */
export function bundleProblems(
  measures: readonly RouteMeasure[],
  limitBytes: number,
  settled: Readonly<Record<string, SettledMiss>> = {},
  lazy: readonly LazyEntry[] = [],
): string[] {
  const problems: string[] = [];
  for (const { module, except } of lazy.filter((entry) => typeof entry !== 'string')) {
    for (const route of except.filter((name) => !measures.some(({ route }) => route === name))) {
      problems.push(`lazy module ${module}: its exception ${route} is not measured, remove it`);
    }
  }
  for (const route of Object.keys(settled).sort()) {
    if (!measures.some((measure) => measure.route === route)) {
      problems.push(`settled miss for ${route}: the route is not measured, remove the entry`);
    }
  }
  for (const measure of measures) {
    if (measure.routeFile === null) {
      problems.push(
        `route ${labelOf(measure)}: no chunk holds ${routeFileCandidates(measure.route).join(', ')}`,
      );
    }
    const miss = settled[measure.route];
    if (miss === undefined && measure.sizes.total >= limitBytes) {
      problems.push(
        `route ${labelOf(measure)}: ${String(measure.sizes.total)} gzipped bytes, the limit is under ${String(limitBytes)} (D-448, D-822)`,
      );
    }
    if (miss !== undefined && measure.sizes.total > miss.bytes) {
      problems.push(
        `route ${labelOf(measure)}: ${String(measure.sizes.total)} gzipped bytes, over its settled miss of ${String(miss.bytes)} (D-711; ${miss.question})`,
      );
    }
    for (const module of measure.unresolved) {
      problems.push(
        `route ${labelOf(measure)}: no chunk's import of ${module} names the chunks it loads, so the route's total is not known`,
      );
    }
    for (const name of measure.missing) {
      problems.push(
        `route ${labelOf(measure)}: loads ${CHUNK_DIR}${name}, which the export does not have`,
      );
    }
    for (const module of measure.lazyModules) {
      problems.push(
        `route ${labelOf(measure)}: the lazy module ${module} is in the route's entry, common or route chunk (D-164)`,
      );
    }
  }
  return problems;
}

/** A source path as the source map writes it, made relative to the repository root. */
export function normaliseSource(source: string, root: string): string {
  const path = source.startsWith('file://') ? fileURLToPath(source) : source;
  if (isAbsolute(path) && path.startsWith(root + sep)) {
    return relative(root, path).split(sep).join('/');
  }
  return path.startsWith('/') ? path.slice(1) : path;
}

type SourceMap = {
  sources?: string[] | undefined;
  sections?: { offset?: { line: number } | undefined; map: SourceMap }[] | undefined;
};
const SourceMapSchema: z.ZodType<SourceMap> = z.lazy(() =>
  z.object({
    sources: z.array(z.string()).optional(),
    sections: z
      .array(
        z.object({
          offset: z.object({ line: z.number().int().nonnegative() }).optional(),
          map: SourceMapSchema,
        }),
      )
      .optional(),
  }),
);

/** The source paths a source map lists, including those of an indexed map's sections. */
export function sourcesOf(map: unknown): string[] {
  const walk = (current: SourceMap): string[] => [
    ...(current.sources ?? []),
    ...(current.sections ?? []).flatMap((section) => walk(section.map)),
  ];
  return walk(SourceMapSchema.parse(map));
}

// The end of a Metro module definition: `__d(function(...){...},<id>,<dependency map>);`.
const MODULE_END = /\},(\d+),(?=[[{])/g;

const DependencyMapSchema = z.looseObject({
  paths: z.record(z.string(), z.union([z.array(z.string()), z.string(), z.null()])).optional(),
});

/**
 * The Metro id of a module definition and, for each module its `import()` calls load, the chunk
 * files the loader fetches (the dependency map's `paths`, by module id). Null when `text` is not one
 * `__d(...)` call that ends with an id and a JSON dependency map.
 */
export function parseModuleDefinition(
  text: string,
): { id: number; asyncLoads: Record<string, string[]> } | null {
  const body = text.trimEnd();
  if (!body.startsWith('__d(') || !body.endsWith(');')) {
    return null;
  }
  for (const match of [...body.matchAll(MODULE_END)].reverse()) {
    let dependencyMap: unknown;
    try {
      dependencyMap = JSON.parse(body.slice(match.index + match[0].length, -2));
    } catch {
      continue;
    }
    const parsed = DependencyMapSchema.safeParse(dependencyMap);
    const paths = parsed.success ? (parsed.data.paths ?? {}) : {};
    const asyncLoads = Object.fromEntries(
      Object.entries(paths).map(([id, urls]) => [
        id,
        (urls === null ? [] : typeof urls === 'string' ? [urls] : urls).map((url) =>
          url.slice(url.lastIndexOf('/') + 1),
        ),
      ]),
    );
    return { id: Number(match[1]), asyncLoads };
  }
  return null;
}

/**
 * Reads one chunk: its module list from its source map and, from each top-level section of an
 * indexed map (one per module, starting a line of the chunk), the module's id and async loads.
 */
export function parseChunk(name: string, text: string, map: unknown, root: string): Chunk {
  const modules = [...new Set(sourcesOf(map).map((source) => normaliseSource(source, root)))];
  const sections = SourceMapSchema.parse(map).sections ?? [];
  const lines = text.split('\n');
  const moduleIds: Record<string, number> = {};
  const asyncLoads: Record<string, string[]> = {};
  sections.forEach((section, index) => {
    const start = section.offset?.line;
    if (start === undefined) {
      return;
    }
    // A definition usually fills one line; the chunk's own code (its `__r` calls, its completion
    // script and the source map comment) may follow the last one.
    const end = sections[index + 1]?.offset?.line ?? lines.length;
    let parsed: ReturnType<typeof parseModuleDefinition> = null;
    for (let last = start + 1; parsed === null && last <= end; last += 1) {
      parsed = parseModuleDefinition(lines.slice(start, last).join('\n'));
    }
    if (parsed === null) {
      return;
    }
    for (const source of section.map.sources ?? []) {
      moduleIds[normaliseSource(source, root)] = parsed.id;
    }
    for (const [id, files] of Object.entries(parsed.asyncLoads)) {
      asyncLoads[id] = [...new Set([...(asyncLoads[id] ?? []), ...files])];
    }
  });
  return { name, modules, moduleIds, asyncLoads };
}

/** Reads every chunk of the export with its module list from `<chunk>.js.map`. */
export function readChunks(distDir: string, root: string): Chunk[] {
  const chunkDir = join(distDir, CHUNK_DIR);
  if (!existsSync(chunkDir)) {
    return [];
  }
  return readdirSync(chunkDir)
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((name) => {
      const mapPath = join(chunkDir, `${name}.map`);
      if (!existsSync(mapPath)) {
        throw new Error(`${CHUNK_DIR}${name} has no source map; run pnpm build:web`);
      }
      const map: unknown = JSON.parse(readFileSync(mapPath, 'utf8'));
      return parseChunk(name, readFileSync(join(chunkDir, name), 'utf8'), map, root);
    });
}

/** Gzipped bytes of one chunk at level 9. */
function gzippedSize(distDir: string, name: string): number {
  return gzipSync(readFileSync(join(distDir, CHUNK_DIR, name)), { level: 9 }).length;
}

/**
 * What a cold load of a page with a joined file downloads: the entry, the joined file, the chunks the
 * route loads that the file does not hold, and the chunks the page asks for early. A chunk the joined
 * file holds is not asked for again, so only the file counts.
 */
function sizeJoined(
  distDir: string,
  groups: RouteGroups,
  page: JoinedPage,
  held: ReadonlySet<string>,
): RouteSizes {
  const early = (page.preload ?? []).map((path) => path.slice(path.lastIndexOf('/') + 1));
  const outside: RouteGroups = {
    ...groups,
    routeChunk:
      groups.routeChunk === null || held.has(groups.routeChunk) ? null : groups.routeChunk,
    common: [...new Set([...groups.common, ...early])].filter((name) => !held.has(name)),
  };
  const sizes = sizeGroups(outside, (name) => gzippedSize(distDir, name));
  const joined = gzipSync(readFileSync(join(distDir, page.script)), { level: 9 }).length;
  return { ...sizes, joined, total: sizes.total + joined };
}

/** The chunks a joined file holds, by file name. A file that reports none cannot be weighed. */
function heldBy(distDir: string, script: string): Set<string> {
  const held = chunksHeldBy(readFileSync(join(distDir, script), 'utf8'));
  if (held.length === 0) {
    throw new Error(`${script} does not say which chunks it holds`);
  }
  return new Set(held.map((path) => path.slice(path.lastIndexOf('/') + 1)));
}

/**
 * Measures every route of `config` in the export at `distDir`. A route the export has a joined file
 * for is measured with it, and once more for each query that has a file of its own.
 */
export function measureBundle(distDir: string, root: string, config: BundleConfig): RouteMeasure[] {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  const entryNames = entryChunkNames(html);
  const chunks = readChunks(distDir, root);
  const pages = readJoinedList(distDir) ?? [];
  return config.routes.flatMap((route) => {
    const lazy = lazyPatternsFor(route, config.lazy);
    const groups = groupChunks(route, chunks, entryNames, lazy);
    const measured: RouteMeasure = {
      route,
      routeFile: groups.routeFile,
      sizes: sizeGroups(groups, (name) => gzippedSize(distDir, name)),
      lazyModules: groups.lazyModules,
      missing: groups.missing,
      unresolved: groups.unresolved,
    };
    const own = pages.filter((page) => page.route === route);
    const withFile = own.map((page): RouteMeasure => {
      const held = heldBy(distDir, page.script);
      const holds = chunks.filter(({ name }) => held.has(name)).flatMap(({ modules }) => modules);
      return {
        ...measured,
        ...(page.query === undefined ? {} : { query: page.query }),
        sizes: sizeJoined(distDir, groups, page, held),
        joinedLazyModules: [
          ...new Set(
            holds.filter((module) => lazy.some((pattern) => matchesLazy(module, pattern))),
          ),
        ].sort(),
      };
    });
    const plain = withFile.filter(({ query }) => query === undefined);
    return [
      ...(plain.length === 0 ? [measured] : plain),
      ...withFile.filter(({ query }) => query !== undefined),
    ];
  });
}

/** One line per page whose joined file brings lazy modules, so that they stay visible in every run. */
export function joinedNotes(measures: readonly RouteMeasure[]): string[] {
  return measures.flatMap((measure) => {
    const modules = measure.joinedLazyModules ?? [];
    return modules.length === 0
      ? []
      : [`route ${labelOf(measure)}: its joined file brings lazy modules: ${modules.join(', ')}`];
  });
}

/** One line per settled miss the check applies, so the miss stays visible in every run. */
export function settledNotes(measures: readonly RouteMeasure[], config: BundleConfig): string[] {
  const settled = config.settled ?? {};
  return measures.flatMap((measure) => {
    const miss = measure.query === undefined ? settled[measure.route] : undefined;
    return miss === undefined
      ? []
      : [
          `route ${measure.route}: settled miss since ${miss.date}, allowed up to ${String(miss.bytes)} instead of under ${String(config.limitBytes)}; waits on ${miss.question}`,
        ];
  });
}

/** The table of sizes and the change from the baseline. */
export function bundleTable(measures: readonly RouteMeasure[], config: BundleConfig): string {
  const hasJoined = measures.some(({ sizes }) => sizes.joined !== undefined);
  const rows = measures.map((measure) => {
    const baseline = config.baseline[labelOf(measure)];
    const change = baseline === undefined ? null : measure.sizes.total - baseline.total;
    return [
      labelOf(measure),
      String(measure.sizes.entry),
      ...(hasJoined ? [String(measure.sizes.joined ?? 0)] : []),
      String(measure.sizes.common),
      String(measure.sizes.route),
      String(measure.sizes.total),
      baseline === undefined ? 'none' : String(baseline.total),
      change === null ? 'none' : change > 0 ? `+${String(change)}` : String(change),
    ];
  });
  return formatTable(
    [
      'route',
      'entry',
      ...(hasJoined ? ['joined'] : []),
      'common',
      'route chunk',
      'total',
      'baseline',
      'change',
    ],
    rows,
  );
}

/** The configuration with its baseline replaced by the measured sizes. */
export function withBaseline(
  config: BundleConfig,
  measures: readonly RouteMeasure[],
): BundleConfig {
  return {
    ...config,
    baseline: Object.fromEntries(measures.map((measure) => [labelOf(measure), measure.sizes])),
  };
}

/** Writes the configuration with the measured baseline, formatted as the repository formats JSON. */
export async function writeBaseline(
  configPath: string,
  config: BundleConfig,
  measures: readonly RouteMeasure[],
): Promise<void> {
  await writeFormatted(configPath, `${JSON.stringify(withBaseline(config, measures), null, 2)}\n`);
}

/** The figures of BUD-web-js's record: each route's total, and whether every route meets the budget. */
export function bundleReport(input: {
  routes: Record<string, Omit<RouteSizes, 'total'>>;
  limitBytes: number;
  lazyViolations: readonly { route: string; module: string }[];
}): { routes: Record<string, RouteSizes>; pass: boolean } {
  const routes = Object.fromEntries(
    Object.entries(input.routes).map(([name, { entry, common, route, joined }]) => [
      name,
      {
        entry,
        common,
        route,
        ...(joined === undefined ? {} : { joined }),
        total: entry + common + route + (joined ?? 0),
      },
    ]),
  );
  return {
    routes,
    pass:
      input.lazyViolations.length === 0 &&
      Object.values(routes).every(({ total }) => total < input.limitBytes),
  };
}

/** Where and when a report was made; `device` never holds a host name (D-411). */
export type ReportMeta = {
  date: string;
  gitSha: string | null;
  environment: 'local' | 'ci';
  device: string;
};

function reportMeta(root: string): ReportMeta {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const { CI } = process.env;
  return {
    date: new Date().toISOString(),
    gitSha: head.status === 0 ? head.stdout.trim() : null,
    environment: CI === undefined || CI === '' ? 'local' : 'ci',
    device: `${cpus()[0]?.model ?? 'unknown processor'} (${platform()} ${arch()})`,
  };
}

/**
 * Writes the measurement as BUD-web-js's record. `pass` is the budget itself: a settled miss still
 * misses it, and so does a route whose chunks could not all be told.
 */
export function writeReport(
  path: string,
  measures: readonly RouteMeasure[],
  limitBytes: number,
  root: string,
  meta: ReportMeta,
): void {
  const lazyViolations = measures.flatMap((measure) =>
    measure.lazyModules.map((module) => ({
      route: labelOf(measure),
      module: normaliseSource(module, root),
    })),
  );
  const { routes, pass } = bundleReport({
    routes: Object.fromEntries(measures.map((measure) => [labelOf(measure), measure.sizes])),
    limitBytes,
    lazyViolations,
  });
  const complete = measures.every(
    ({ routeFile, missing, unresolved }) =>
      routeFile !== null && missing.length === 0 && unresolved.length === 0,
  );
  mkdirSync(dirname(path), { recursive: true });
  const record = { ...meta, limitBytes, routes, lazyViolations, pass: pass && complete };
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
}

/** The file `--report` names, null without the flag, undefined when the flag has no value. */
export function reportPath(args: readonly string[]): string | null | undefined {
  const index = args.indexOf('--report');
  if (index === -1) {
    return null;
  }
  const value = args[index + 1];
  return value === undefined || value === '' || value.startsWith('--') ? undefined : resolve(value);
}

/**
 * Checks the web export against the budget; `--update` also rewrites the baseline, and
 * `--report <file>` also writes the measurement as a record.
 */
export async function main(args: readonly string[]): Promise<number> {
  const report = reportPath(args);
  if (report === undefined) {
    console.error('--report needs a file');
    return 2;
  }
  const root = repoRoot();
  const configPath = join(root, 'docs/perf/web-bundle.json');
  const distDir = join(root, 'apps/mobile/dist');
  const parsed = BundleConfigSchema.safeParse(JSON.parse(readFileSync(configPath, 'utf8')));
  if (!parsed.success) {
    console.error(`docs/perf/web-bundle.json is not valid: ${z.prettifyError(parsed.error)}`);
    return 1;
  }
  if (!existsSync(join(distDir, 'index.html'))) {
    console.error('apps/mobile/dist/index.html does not exist; run pnpm build:web first');
    return 1;
  }
  if (readJoinedList(distDir) === null) {
    console.error(`apps/mobile/dist/${JOINED_LIST} does not exist; run pnpm build:web first`);
    return 1;
  }
  const config = parsed.data;
  const measures = measureBundle(distDir, root, config);
  console.log(bundleTable(measures, config));
  if (args.includes('--update')) {
    await writeBaseline(configPath, config, measures);
    console.log('wrote the measured baseline to docs/perf/web-bundle.json');
  }
  for (const note of [...settledNotes(measures, config), ...joinedNotes(measures)]) {
    console.log(note);
  }
  const problems = bundleProblems(measures, config.limitBytes, config.settled, config.lazy);
  for (const problem of problems) {
    console.error(problem);
  }
  if (report !== null) {
    writeReport(report, measures, config.limitBytes, root, reportMeta(root));
    console.log('wrote the report');
  }
  return problems.length === 0 ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}

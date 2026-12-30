import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { routeClassOf } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// TEST-url-freeze: the public URL shapes and the app's link prefixes of D-166 are frozen. Changing
// either needs a decision (D-166).

/** The public URL shapes: a page that must keep its address. */
export const FROZEN_PUBLIC_SHAPES = ['/office/:slug', '/c/:slug', '/u/:handle', '/p/:id'] as const;
/** The paths the app claims as links into it. */
export const APP_LINK_PREFIXES = [
  '/',
  '/explore',
  '/office/*',
  '/c/*',
  '/u/*',
  '/p/*',
  '/campaigns',
  '/chats/*',
  '/messages/*',
  '/settings/*',
  '/activity',
] as const;

/** The shapes the app builds now; the other two arrive with their screens. */
const BUILT_SHAPES: readonly string[] = [
  '/office/:slug',
  '/c/:slug',
  '/how-we-count',
  '/corrections',
  '/c/:slug/funding',
  '/committees/:fecId',
  '/c/:slug/record',
  '/c/:slug/record/:issueId',
  '/measures/:slug',
];
/** The first segments whose routes must keep a frozen shape. */
const FROZEN_FIRST_SEGMENTS: ReadonlySet<string> = new Set(['office', 'c', 'u', 'p']);
/** The folders whose route files must hold their frozen shape. */
const SHAPED_FOLDERS: readonly string[] = ['u/', 'p/'];
const ROUTE_FILE = /\.(tsx|ts|jsx|js)$/;
const APP_DIR = 'apps/mobile/app';

/** The URL shape of a route file under apps/mobile/app: groups dropped, [x] as :x, a trailing /index dropped. */
export function routeShape(file: string): string | null {
  const path = file.replace(ROUTE_FILE, '');
  const segments = path.split('/');
  const last = segments[segments.length - 1] ?? '';
  if (last === '_layout' || last.startsWith('+') || segments[0] === 'dev') {
    return null;
  }
  const kept = segments
    .filter((segment) => !(segment.startsWith('(') && segment.endsWith(')')))
    .map((segment) =>
      segment.startsWith('[') && segment.endsWith(']') ? `:${segment.slice(1, -1)}` : segment,
    );
  if (kept[kept.length - 1] === 'index') {
    kept.pop();
  }
  return `/${kept.join('/')}`;
}

/** Whether a prefix covers a path: the path itself, or for `/<x>/*` a path under `/<x>/`. */
function covers(prefix: string, path: string): boolean {
  return prefix.endsWith('/*') ? path.startsWith(prefix.slice(0, -1)) : prefix === path;
}

/** A shape with each parameter replaced by `x`, as a real address of it. */
function sampleOf(shape: string): string {
  return shape
    .split('/')
    .map((segment) => (segment.startsWith(':') ? 'x' : segment))
    .join('/');
}

/** Every rule below, as problems; [] when the tree passes. */
export function urlFreezeProblems(routeFiles: readonly string[]): string[] {
  const problems: string[] = [];
  const frozen: readonly string[] = FROZEN_PUBLIC_SHAPES;
  const routes = routeFiles.flatMap((file) => {
    const shape = routeShape(file);
    return shape === null ? [] : [{ file, shape }];
  });
  const shapes = new Set(routes.map((route) => route.shape));

  // (a) The shapes the app builds are routes.
  for (const shape of BUILT_SHAPES) {
    if (!shapes.has(shape)) {
      problems.push(`(a) ${shape} is the shape of no route file`);
    }
  }
  // (b) A route under a frozen first segment is a frozen shape or extends one.
  for (const { file, shape } of routes) {
    const first = shape.split('/')[1] ?? '';
    if (
      FROZEN_FIRST_SEGMENTS.has(first) &&
      !frozen.some((frozenShape) => shape === frozenShape || shape.startsWith(`${frozenShape}/`))
    ) {
      problems.push(`(b) ${file} has the shape ${shape}, which is no frozen shape nor under one`);
    }
  }
  // (c) A folder of a shape not built yet holds that shape once it holds any route.
  for (const folder of SHAPED_FOLDERS) {
    const own = frozen.find((shape) => shape.startsWith(`/${folder}`));
    if (
      own !== undefined &&
      routes.some(({ file }) => file.startsWith(folder)) &&
      !shapes.has(own)
    ) {
      problems.push(`(c) app/${folder} holds a route but not ${own}`);
    }
  }
  for (const shape of frozen) {
    // (d) The app claims the shape's links.
    if (!APP_LINK_PREFIXES.some((prefix) => covers(prefix, shape))) {
      problems.push(`(d) ${shape} is covered by no app link prefix`);
    }
    // (e) The server serves the page without a session.
    const routeClass = routeClassOf(sampleOf(shape));
    if (routeClass !== 'public') {
      problems.push(`(e) ${shape} is of class ${routeClass}, not public`);
    }
  }
  return problems;
}

/** Every file under apps/mobile/app, relative to it, with `/` between segments. */
function appRouteFiles(): string[] {
  return readdirSync(join(repoRoot(), APP_DIR), { recursive: true, encoding: 'utf8' })
    .map((path) => path.split('\\').join('/'))
    .filter((path) => ROUTE_FILE.test(path) && !/\.test\.[jt]sx?$/.test(path));
}

const BUILT = [
  '(tabs)/index.tsx',
  'office/[slug]/_layout.tsx',
  'office/[slug]/index.tsx',
  'c/[slug]/_layout.tsx',
  'c/[slug]/index.tsx',
  'how-we-count.tsx',
  'corrections.tsx',
  'c/[slug]/funding.tsx',
  'committees/[fecId].tsx',
  'c/[slug]/record/_layout.tsx',
  'c/[slug]/record/index.tsx',
  'c/[slug]/record/[issueId].tsx',
  'measures/[slug].tsx',
];

describe('the URL freeze', () => {
  it("the app's route files pass", () => {
    const files = appRouteFiles();
    expect(files).toContain('office/[slug]/index.tsx');
    // The person page is c/[slug]/index.tsx under its stack; its URL is still /c/:slug.
    expect(files).toContain('c/[slug]/index.tsx');
    expect(files).not.toContain('c/[slug].tsx');
    expect(files.filter((file) => routeShape(file) === '/c/:slug')).toEqual(['c/[slug]/index.tsx']);
    // The method pages: one route file each, served to a visitor with no session.
    expect(files).toContain('how-we-count.tsx');
    expect(files).toContain('corrections.tsx');
    expect(routeClassOf('/how-we-count')).toBe('record_page');
    expect(routeClassOf('/corrections')).toBe('record_page');
    // The person's Funding page and the committee page: one route file each, no session needed.
    expect(files).toContain('c/[slug]/funding.tsx');
    expect(files).toContain('committees/[fecId].tsx');
    expect(files.filter((file) => routeShape(file) === '/c/:slug/funding')).toEqual([
      'c/[slug]/funding.tsx',
    ]);
    expect(files.filter((file) => routeShape(file) === '/committees/:fecId')).toEqual([
      'committees/[fecId].tsx',
    ]);
    expect(routeClassOf('/c/x/funding')).toBe('record_page');
    expect(routeClassOf('/committees/C00000001')).toBe('record_page');
    // The person's Record page: one route file under its own stack, no session needed.
    expect(files).toContain('c/[slug]/record/_layout.tsx');
    expect(files.filter((file) => routeShape(file) === '/c/:slug/record')).toEqual([
      'c/[slug]/record/index.tsx',
    ]);
    expect(routeClassOf('/c/x/record')).toBe('record_page');
    // One topic's votes under the Record's stack, and a measure's page: no session needed.
    expect(files.filter((file) => routeShape(file) === '/c/:slug/record/:issueId')).toEqual([
      'c/[slug]/record/[issueId].tsx',
    ]);
    expect(files.filter((file) => routeShape(file) === '/measures/:slug')).toEqual([
      'measures/[slug].tsx',
    ]);
    expect(routeClassOf('/c/x/record/climate')).toBe('record_page');
    expect(routeClassOf('/measures/zz-2025-zz-101')).toBe('record_page');
    expect(urlFreezeProblems(files)).toEqual([]);
  });

  it('the Funding and committee pages need their route files', () => {
    expect(urlFreezeProblems(BUILT.filter((file) => file !== 'c/[slug]/funding.tsx'))).toEqual([
      '(a) /c/:slug/funding is the shape of no route file',
    ]);
    expect(urlFreezeProblems(BUILT.filter((file) => file !== 'committees/[fecId].tsx'))).toEqual([
      '(a) /committees/:fecId is the shape of no route file',
    ]);
    // A renamed parameter is another shape.
    expect(
      urlFreezeProblems([
        ...BUILT.filter((file) => file !== 'committees/[fecId].tsx'),
        'committees/[id].tsx',
      ]),
    ).toEqual(['(a) /committees/:fecId is the shape of no route file']);
  });

  it('the Record page needs its route file', () => {
    expect(urlFreezeProblems(BUILT.filter((file) => file !== 'c/[slug]/record/index.tsx'))).toEqual(
      ['(a) /c/:slug/record is the shape of no route file'],
    );
  });

  it('the votes screen and the measure page need their route files', () => {
    expect(
      urlFreezeProblems(BUILT.filter((file) => file !== 'c/[slug]/record/[issueId].tsx')),
    ).toEqual(['(a) /c/:slug/record/:issueId is the shape of no route file']);
    expect(urlFreezeProblems(BUILT.filter((file) => file !== 'measures/[slug].tsx'))).toEqual([
      '(a) /measures/:slug is the shape of no route file',
    ]);
    // A renamed parameter is another shape.
    expect(
      urlFreezeProblems([
        ...BUILT.filter((file) => file !== 'measures/[slug].tsx'),
        'measures/[id].tsx',
      ]),
    ).toEqual(['(a) /measures/:slug is the shape of no route file']);
  });

  it('a method page needs its route file', () => {
    expect(urlFreezeProblems(BUILT.filter((file) => file !== 'how-we-count.tsx'))).toEqual([
      '(a) /how-we-count is the shape of no route file',
    ]);
    expect(urlFreezeProblems(BUILT.filter((file) => file !== 'corrections.tsx'))).toEqual([
      '(a) /corrections is the shape of no route file',
    ]);
  });

  it('a renamed office route fails', () => {
    const files = BUILT.map((file) =>
      file === 'office/[slug]/index.tsx' ? 'office/[id]/index.tsx' : file,
    );
    const problems = urlFreezeProblems(files);
    expect(problems).toEqual([
      '(a) /office/:slug is the shape of no route file',
      '(b) office/[id]/index.tsx has the shape /office/:id, which is no frozen shape nor under one',
    ]);
    expect(urlFreezeProblems([...BUILT, 'c/[slug-name].tsx'])).toEqual([
      '(b) c/[slug-name].tsx has the shape /c/:slug-name, which is no frozen shape nor under one',
    ]);
  });

  it('a sub-route passes', () => {
    expect(urlFreezeProblems([...BUILT, 'office/[slug]/run.tsx'])).toEqual([]);
    expect(urlFreezeProblems([...BUILT, 'c/[slug]/funding.tsx'])).toEqual([]);
  });

  it('a user route needs its shape', () => {
    const problems = urlFreezeProblems([...BUILT, 'u/[id].tsx']);
    expect(problems).toEqual([
      '(b) u/[id].tsx has the shape /u/:id, which is no frozen shape nor under one',
      '(c) app/u/ holds a route but not /u/:handle',
    ]);
    expect(urlFreezeProblems([...BUILT, 'u/[handle].tsx', 'p/[id]/index.tsx'])).toEqual([]);
  });

  it('routeShape reads a route file as its URL shape', () => {
    expect(
      [
        '(tabs)/index.tsx',
        'office/[slug]/index.tsx',
        'c/[slug].tsx',
        'c/[slug]/index.tsx',
        'settings/location.tsx',
        '_layout.tsx',
      ].map(routeShape),
    ).toEqual(['/', '/office/:slug', '/c/:slug', '/c/:slug', '/settings/location', null]);
    expect(['+not-found.tsx', '+native-intent.tsx', 'dev/gallery.tsx'].map(routeShape)).toEqual([
      null,
      null,
      null,
    ]);
  });
});

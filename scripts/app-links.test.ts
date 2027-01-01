import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { APPLE_APP_LINK_COMPONENTS, movedPath, routeClassOf } from '@citizenrun/shared';
import type { AppleLinkComponent } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// TEST-app-links: the Apple association file's components against the app's route files, read from
// disk. The Android filters' parity is in apps/mobile/app.config.test.ts.

const ROUTE_FILE = /\.(tsx|ts|jsx|js)$/;
const APP_DIR = 'apps/mobile/app';

/** The URL shape of a route file under apps/mobile/app: groups dropped, [x] as :x, a trailing /index dropped. */
function routeShape(file: string): string | null {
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

/** A shape with each parameter replaced by `x`, as a real address of it. */
function sampleOf(shape: string): string {
  return shape
    .split('/')
    .map((segment) => (segment.startsWith(':') ? 'x' : segment))
    .join('/');
}

/** Every file under apps/mobile/app, relative to it, with `/` between segments. */
function appRouteFiles(): string[] {
  return readdirSync(join(repoRoot(), APP_DIR), { recursive: true, encoding: 'utf8' })
    .map((path) => path.split('\\').join('/'))
    .filter((path) => ROUTE_FILE.test(path) && !/\.test\.[jt]sx?$/.test(path));
}

/** Each route file's sample URL, for every file that is a page. */
function appRouteUrls(): { file: string; url: string }[] {
  return appRouteFiles().flatMap((file) => {
    const shape = routeShape(file);
    return shape === null ? [] : [{ file, url: sampleOf(shape) }];
  });
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whether a component's pattern matches a path: `*` any run of characters, every other character literally. */
function componentMatches(component: AppleLinkComponent, path: string): boolean {
  const source = component['/'].split('*').map(escapeForRegExp).join('.*');
  return new RegExp(`^${source}$`).test(path);
}

/** Whether a route file's URL shape is the one of a path: `:x` any one part of it. */
function routeMatches(shape: string, path: string): boolean {
  const [parts, given] = [shape.split('/'), path.split('/')];
  return (
    parts.length === given.length &&
    parts.every((part, index) => part.startsWith(':') || part === given[index])
  );
}

/** Apple's rule: the first matching component decides; an exclude is false, no match is false. */
function appleMatches(path: string): boolean {
  const first = APPLE_APP_LINK_COMPONENTS.find((component) => componentMatches(component, path));
  return first !== undefined && first.exclude !== true;
}

const DOCUMENT_PATHS = [
  '/privacy',
  '/terms',
  '/content-policy',
  '/child-safety',
  '/delete-account',
  '/dmca',
  '/support',
  '/report-intimate-image',
  '/credits',
];

describe('the app links', () => {
  it('every app-link include has a route file', () => {
    const urls = appRouteUrls();
    expect(urls.map((route) => route.url)).toContain('/office/x');
    const includes = APPLE_APP_LINK_COMPONENTS.filter((component) => component.exclude !== true);
    expect(includes.length).toBeGreaterThan(0);
    for (const component of includes) {
      const met = urls.filter(({ url }) => componentMatches(component, url) && appleMatches(url));
      // An old address that installed apps open leads to the page it has now.
      const moved = movedPath(component['/'].replace('*', 'x'));
      const now = urls.filter(({ url }) => routeMatches(url, moved ?? ''));
      expect(met.length + now.length, component['/']).toBeGreaterThan(0);
    }
    // `/office/*` is met by the office page's route file.
    const office = APPLE_APP_LINK_COMPONENTS.find((component) => component['/'] === '/office/*');
    expect(office).toBeDefined();
    expect(
      urls.some(
        ({ file, url }) =>
          file === 'office/[slug]/index.tsx' &&
          office !== undefined &&
          componentMatches(office, url),
      ),
    ).toBe(true);
  });

  it('every public route opens the app', () => {
    const publicRoutes = appRouteUrls().filter(({ url }) => routeClassOf(url) === 'public');
    expect(publicRoutes.map(({ url }) => url)).toEqual(
      expect.arrayContaining(['/', '/office/x', '/c/x', '/u/x', '/p/x']),
    );
    for (const { file, url } of publicRoutes) {
      expect(appleMatches(url), `${file} (${url})`).toBe(true);
    }
  });

  it('no document page opens the app', () => {
    for (const path of [...DOCUMENT_PATHS, '/unsubscribe', '/not-me', '/r/public_page']) {
      expect(appleMatches(path), path).toBe(false);
    }
  });

  it('the admin area never opens the app', () => {
    for (const path of ['/admin', '/admin/reports']) {
      expect(appleMatches(path), path).toBe(false);
    }
  });
});

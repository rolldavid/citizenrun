import { describe, expect, it } from 'vitest';
import { matchesRoutePattern, ROUTE_CLASSES, routeClassOf } from './route-classes.ts';
import type { RouteClass } from './route-classes.ts';

const CASES: ReadonlyArray<[string, RouteClass]> = [
  ['/', 'public'],
  ['/explore', 'public'],
  ['/office/county-treasurer', 'public'],
  ['/c/fixture-person', 'public'],
  ['/u/test_user', 'public'],
  ['/p/0195a7e0-0000-7000-8000-000000000001', 'public'],
  ['/welcome', 'auth'],
  ['/sign-in', 'auth'],
  ['/sign-in/google', 'return'],
  ['/sign-in/other', 'unknown'],
  ['/onboarding/photo', 'onboarding'],
  ['/onboarding/handle', 'onboarding'],
  ['/onboarding/issues', 'onboarding'],
  ['/onboarding/location', 'onboarding'],
  ['/create', 'session'],
  ['/campaigns', 'session'],
  ['/activity', 'session'],
  ['/profile', 'session'],
  ['/chats', 'session'],
  ['/chats/requests', 'session'],
  ['/chats/dm/0195a7e0-0000-7000-8000-000000000001', 'session'],
  ['/chats/group/0195a7e0-0000-7000-8000-000000000001', 'session'],
  ['/chats/discussion/0195a7e0-0000-7000-8000-000000000001', 'session'],
  ['/chats/0195a7e0-0000-7000-8000-000000000001', 'unknown'],
  ['/messages', 'session'],
  ['/messages/requests', 'session'],
  ['/messages/0195a7e0-0000-7000-8000-000000000001', 'session'],
  ['/office/county-treasurer/run', 'session'],
  ['/settings', 'session'],
  ['/settings/delete-account', 'session'],
  ['/settings/a/b', 'session'],
  ['/dev/gallery', 'dev'],
  ['/dev/screens/office/fixture', 'dev'],
  ['/c/fixture-person/funding', 'record_page'],
  ['/committees/C99999901', 'record_page'],
  ['/how-we-count', 'record_page'],
  ['/corrections', 'record_page'],
  ['/c/fixture-person/record', 'record_page'],
  ['/c/fixture-person/record/housing', 'record_page'],
  ['/measures/hr-6500-119', 'record_page'],
  ['/c/abc', 'public'],
  ['/measures', 'unknown'],
  ['/measures/a/b', 'unknown'],
  ['/c/fixture-person/record/housing/votes', 'unknown'],
];

it('a path matches a pattern segment by segment, with or without a slash at its end', () => {
  expect(matchesRoutePattern('/office/:slug', '/office/county-treasurer')).toBe(true);
  expect(matchesRoutePattern('/office/:slug', '/office/county-treasurer/')).toBe(true);
  expect(matchesRoutePattern('/office/:slug', '/office/county-treasurer/run')).toBe(false);
  expect(matchesRoutePattern('/explore', '/explore')).toBe(true);
  expect(matchesRoutePattern('/explore', '/')).toBe(false);
  expect(matchesRoutePattern('/', '/')).toBe(true);
});

describe('routeClassOf', () => {
  for (const [path, routeClass] of CASES) {
    it(path, () => {
      expect(routeClassOf(path)).toBe(routeClass);
    });
  }

  it('unknown paths', () => {
    for (const path of [
      '/admin',
      '/admin/reports',
      '/office',
      '/office/a/b/c',
      '/u',
      '/dev',
      '/SETTINGS',
      '/settings//x',
      '/nope',
      'settings',
      '',
      '//example.org',
      '/office/a/run/x',
      '/measures',
      '/c/fixture-person/record/a/b',
      '/committees',
      '/c/fixture-person/funding/x',
    ]) {
      expect(routeClassOf(path), path).toBe('unknown');
    }
  });

  it('query and fragment are ignored', () => {
    expect(routeClassOf('/c/fixture-person?tab=posts#top')).toBe('public');
    expect(routeClassOf('/explore#top')).toBe('public');
    expect(routeClassOf('/explore?view=map')).toBe('public');
    expect(routeClassOf('/explore/')).toBe('public');
    expect(routeClassOf('/explore/x')).toBe('unknown');
    expect(routeClassOf('/?next=%2Fexplore')).toBe('public');
    expect(routeClassOf('/admin?x=/explore')).toBe('unknown');
  });

  it('the record pages stand beside the person page', () => {
    expect(routeClassOf('/c/abc')).toBe('public');
    expect(routeClassOf('/c/abc/funding?cycle=2024')).toBe('record_page');
    expect(routeClassOf('/c/abc/record?vote=x&family=y')).toBe('record_page');
    expect(routeClassOf('/c/abc/record/housing')).toBe('record_page');
    expect(routeClassOf('/measures/x')).toBe('record_page');
    expect(routeClassOf('/measures')).toBe('unknown');
  });

  it('one trailing slash is ignored', () => {
    expect(routeClassOf('/onboarding/photo/')).toBe('onboarding');
    expect(routeClassOf('/')).toBe('public');
    expect(routeClassOf('/onboarding/photo//')).toBe('unknown');
  });

  it('percent-encoding is not decoded', () => {
    expect(routeClassOf('/u/a%2Fb')).toBe('public');
    expect(routeClassOf('/%73ettings')).toBe('unknown');
  });

  it('the table is the L-route-classes table', () => {
    expect(ROUTE_CLASSES.map((row) => row.routeClass)).toEqual([
      'record_page',
      'public',
      'auth',
      'return',
      'onboarding',
      'session',
      'dev',
    ]);
    const patterns = Object.fromEntries(ROUTE_CLASSES.map((row) => [row.routeClass, row.patterns]));
    expect(patterns).toEqual({
      record_page: [
        '/c/:slug/funding',
        '/c/:slug/record',
        '/c/:slug/record/:issueId',
        '/committees/:fecId',
        '/measures/:slug',
        '/how-we-count',
        '/corrections',
      ],
      public: ['/', '/explore', '/office/:slug', '/c/:slug', '/u/:handle', '/p/:id'],
      auth: ['/welcome', '/sign-in'],
      return: ['/sign-in/google'],
      onboarding: [
        '/onboarding/photo',
        '/onboarding/handle',
        '/onboarding/issues',
        '/onboarding/location',
      ],
      session: [
        '/create',
        '/campaigns',
        '/chats',
        '/chats/requests',
        '/chats/dm/:id',
        '/chats/group/:id',
        '/chats/discussion/:id',
        '/activity',
        '/profile',
        '/messages',
        '/messages/requests',
        '/messages/:id',
        '/office/:slug/run',
        '/settings',
        '/settings/*',
      ],
      dev: ['/dev/*'],
    });
  });
});

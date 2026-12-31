import type { RouteClass } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence } from '@/lib/session-state';
import { resetRouterMock, routerModule, routerCalls, setCanGoBack } from '@/test/router-mock';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';

import {
  activeItemFor,
  asksForFollowing,
  clearRememberedNext,
  closeRunPlanSheet,
  dismissTo,
  goBack,
  holdRunPlanSheet,
  isAtLocation,
  isNavigationReady,
  markNavigationReady,
  navigateTo,
  navTargetFor,
  nextPathOf,
  openDestination,
  openExploreOnOffice,
  peekRememberedNext,
  rememberNext,
  rememberTabItem,
  replaceWith,
  requestClaimDialog,
  requestSearchFocus,
  resetNavigationState,
  resolveGuard,
  safeInternalPath,
  searchParamOf,
  shellModeFor,
  signInHref,
  clearExploreOfficeParam,
  clearProfileListParam,
  exploreMapHref,
  mapOfficeSlug,
  tabRootFor,
  takeClaimDialogRequest,
  takeSearchFocusRequest,
  trackCurrentPath,
  visitorMayStay,
} from './navigation';
import type { GuardInput, GuardResult, GuardSession } from './navigation';
import { NAV_ITEMS } from './nav-items';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

afterEach(() => {
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});

const BASE: GuardInput = {
  path: '/',
  next: null,
  rememberedNext: null,
  session: { kind: 'none' },
  upgradeBlocked: false,
  revealShowing: false,
  devRoutesAllowed: true,
};

function guard(changes: Partial<GuardInput>): GuardResult {
  return resolveGuard({ ...BASE, ...changes });
}

function ready(
  onboardingStep: Extract<GuardSession, { kind: 'ready' }>['onboardingStep'],
  role: 'user' | 'admin' = 'user',
): GuardSession {
  return { kind: 'ready', onboardingStep, role };
}

const STAY: GuardResult = { kind: 'stay' };
const to = (path: string): GuardResult => ({ kind: 'redirect', to: path });

describe('safeInternalPath and next', () => {
  it('keeps an internal path', () => {
    expect(safeInternalPath('/settings/export')).toBe('/settings/export');
  });

  it('answers / for empty, relative and outside paths', () => {
    for (const path of [
      null,
      '',
      'settings',
      '//evil.example/x',
      '/\\evil.example',
      'https://evil.example/',
    ]) {
      expect(safeInternalPath(path), String(path)).toBe('/');
    }
  });

  it('reads next as a path alone', () => {
    expect(nextPathOf('/settings/export?x=1#y')).toBe('/settings/export');
    expect(nextPathOf(null)).toBeNull();
    expect(nextPathOf('')).toBeNull();
  });

  it('takes the first value of a parameter the address repeats', () => {
    expect(searchParamOf(['/settings', '/settings/export'])).toBe('/settings');
    expect(searchParamOf('/settings')).toBe('/settings');
    expect(searchParamOf([])).toBeNull();
    expect(searchParamOf(undefined)).toBeNull();
    expect(nextPathOf(searchParamOf(['/settings/export?x=1', '//evil.example']))).toBe(
      '/settings/export',
    );
  });

  it('never follows next into sign-in or onboarding', () => {
    for (const raw of ['/sign-in', '/welcome', '/onboarding/handle']) {
      expect(nextPathOf(raw), raw).toBeNull();
    }
  });
});

describe('resolveGuard', () => {
  it('lets a development route through whatever the session', () => {
    expect(guard({ path: '/dev/gallery', session: ready('photo') })).toEqual(STAY);
  });

  it('sends a development route to the first page in a production build', () => {
    expect(
      guard({ path: '/dev/gallery', devRoutesAllowed: false, session: ready('done') }),
    ).toEqual(to('/explore'));
    expect(guard({ path: '/dev/gallery', devRoutesAllowed: false })).toEqual(to('/explore'));
  });

  it('shows the update screen first', () => {
    expect(guard({ upgradeBlocked: true, path: '/welcome' })).toEqual({
      kind: 'system',
      screen: 'update',
    });
  });

  it('/ stays for a visitor, and until it is known who is here', () => {
    for (const session of [{ kind: 'none' }, { kind: 'pending' }] as const) {
      expect(guard({ path: '/', session }), session.kind).toEqual(STAY);
    }
    expect(guard({ path: '/', next: '/sign-in' })).toEqual(STAY);
  });

  it('/ leads a person with a session to Explore, also before their account is loaded', () => {
    for (const session of [{ kind: 'pending', held: true }, ready('done')] as const) {
      expect(guard({ path: '/', session }), session.kind).toEqual(to('/explore'));
    }
  });

  it('explore opens for everyone', () => {
    for (const session of [{ kind: 'none' }, { kind: 'pending' }, ready('done')] as const) {
      expect(guard({ path: '/explore', session }), session.kind).toEqual(STAY);
    }
  });

  it('an old start address leads to the page it names', () => {
    expect(guard({ path: '/', next: '/office/mayor' })).toEqual(to('/office/mayor'));
    expect(guard({ path: '/', next: '/settings/export', session: ready('done') })).toEqual(
      to('/settings/export'),
    );
  });

  it('an old start address asks a visitor to sign in for a private page, in one step', () => {
    expect(guard({ path: '/', next: '/settings/export' })).toEqual(
      to('/sign-in?next=%2Fsettings%2Fexport'),
    );
  });

  it('leads old chat addresses on, and a visitor to sign in for the new one', () => {
    expect(guard({ path: '/messages', session: ready('done') })).toEqual(to('/chats'));
    expect(guard({ path: '/messages/requests', session: ready('done') })).toEqual(
      to('/chats/requests'),
    );
    expect(guard({ path: '/messages/abc', session: ready('done') })).toEqual(to('/chats/dm/abc'));
    expect(guard({ path: '/messages/abc' })).toEqual(to('/sign-in?next=%2Fchats%2Fdm%2Fabc'));
  });

  it('keeps the share a chat was opened for', () => {
    expect(guard({ path: '/messages', query: '?share=1', session: ready('done') })).toEqual(
      to('/chats?share=1'),
    );
  });

  it('the page to make a post leads everyone to Explore', () => {
    for (const session of [{ kind: 'none' }, { kind: 'pending' }, ready('done')] as const) {
      expect(guard({ path: '/create', session }), session.kind).toEqual(to('/explore'));
    }
  });

  it('the list of follows leads to Campaigns', () => {
    const list = { path: '/profile', query: '?list=following' };
    expect(guard({ ...list, session: ready('done') })).toEqual(to('/campaigns'));
    expect(guard(list)).toEqual(to('/sign-in?next=%2Fcampaigns'));
    expect(guard({ path: '/profile', session: ready('done') })).toEqual(STAY);
  });

  it('a moved page waits behind onboarding and the update screen', () => {
    expect(guard({ path: '/messages', session: ready('handle') })).toEqual(
      to('/onboarding/handle'),
    );
    expect(guard({ path: '/', upgradeBlocked: true })).toEqual({
      kind: 'system',
      screen: 'update',
    });
  });

  it('sends a visitor from every private place to sign in, with the way back', () => {
    for (const path of ['/activity', '/campaigns', '/chats', '/chats/requests', '/chats/dm/abc']) {
      expect(guard({ path }), path).toEqual(to(`/sign-in?next=${encodeURIComponent(path)}`));
    }
  });

  it('lets a visitor with no session read public and sign-in pages', () => {
    for (const path of ['/office/fixture-office', '/welcome', '/sign-in']) {
      expect(guard({ path }), path).toEqual(STAY);
    }
  });

  it('sends a visitor with no session from onboarding to the welcome screen', () => {
    expect(guard({ path: '/onboarding/issues' })).toEqual(to('/welcome'));
  });

  it('sends a visitor with no session from a session route to sign-in with next', () => {
    expect(guard({ path: '/settings/export' })).toEqual(to('/sign-in?next=%2Fsettings%2Fexport'));
  });

  it('waits while the account is loading', () => {
    for (const path of ['/settings', '/onboarding/handle']) {
      expect(guard({ path, session: { kind: 'pending' } }), path).toEqual(STAY);
    }
  });

  it('sends a person mid-onboarding from any other path to their step', () => {
    for (const path of ['/', '/settings', '/sign-in']) {
      expect(guard({ path, session: ready('handle') }), path).toEqual(to('/onboarding/handle'));
    }
  });

  it('allows the current and earlier steps and brings a person back from a later one', () => {
    const session = ready('issues');
    expect(guard({ path: '/onboarding/photo', session })).toEqual(STAY);
    expect(guard({ path: '/onboarding/issues', session })).toEqual(STAY);
    expect(guard({ path: '/onboarding/location', session })).toEqual(to('/onboarding/issues'));
  });

  it('follows next once onboarding is done', () => {
    expect(guard({ path: '/sign-in', next: '/settings/export', session: ready('done') })).toEqual(
      to('/settings/export'),
    );
  });

  it('falls back to the remembered next, then to Explore', () => {
    const base = { path: '/onboarding/location', session: ready('done') };
    expect(guard({ ...base, rememberedNext: '/settings' })).toEqual(to('/settings'));
    expect(guard(base)).toEqual(to('/explore'));
    expect(guard({ ...base, next: '/sign-in' })).toEqual(to('/explore'));
  });

  it('does not move a person off onboarding while the reveal shows', () => {
    expect(
      guard({ path: '/onboarding/location', revealShowing: true, session: ready('done') }),
    ).toEqual(STAY);
  });

  it('an admin path is not found in the public app', () => {
    expect(guard({ path: '/admin', session: ready('done', 'admin') })).toEqual(STAY);
    expect(guard({ path: '/admin/reports', session: ready('done', 'user') })).toEqual(STAY);
  });

  it('stays otherwise', () => {
    expect(guard({ path: '/settings', session: ready('done') })).toEqual(STAY);
    expect(guard({ path: '/nowhere' })).toEqual(STAY);
  });
});

describe('the shell', () => {
  it('draws the bare shell where the contract says', () => {
    for (const path of ['/sign-in', '/onboarding/photo', '/dev/gallery', '/nowhere']) {
      expect(shellModeFor(path, false), path).toBe('bare');
    }
    expect(shellModeFor('/', true)).toBe('bare');
    expect(shellModeFor('/settings', false)).toBe('app');
  });

  it('marks the active item and remembers the tab under a pushed route', () => {
    expect(activeItemFor('/campaigns')).toBe('campaigns');
    expect(activeItemFor('/settings/export')).toBe('profile');
    rememberTabItem('campaigns');
    expect(activeItemFor('/office/x')).toBe('campaigns');
    expect(activeItemFor('/chats/discussion/x')).toBe('chats');
    resetNavigationState();
    expect(activeItemFor('/office/x')).toBeNull();
  });

  it("leads the shell's items to their routes", () => {
    expect(NAV_ITEMS.map(({ id }) => id)).toEqual([
      'explore',
      'campaigns',
      'chats',
      'activity',
      'profile',
    ]);
    for (const { id, path } of NAV_ITEMS) {
      expect(navTargetFor(id, true), id).toBe(path);
      expect(tabRootFor(id), id).toBe(path);
      expect(navTargetFor(id, false), id).toBe(
        id === 'explore' ? path : `/sign-in?next=${encodeURIComponent(path)}`,
      );
    }
    expect(navTargetFor('profile', false)).toBe('/sign-in?next=%2Fprofile');
  });

  it('marks the tab of each new route', () => {
    expect(activeItemFor('/activity')).toBe('activity');
    expect(activeItemFor('/profile')).toBe('profile');
    expect(activeItemFor('/settings/notifications')).toBe('profile');
    expect(activeItemFor('/settings/calendar')).toBe('profile');
  });
});

describe('the record pages', () => {
  const RECORD_PAGES = [
    '/c/fixture-person/funding',
    '/committees/C00000001',
    '/how-we-count',
    '/corrections',
  ];

  it('the record pages are open to visitors', () => {
    const expected: Record<RouteClass, boolean> = {
      public: true,
      auth: true,
      return: true,
      record_page: true,
      onboarding: false,
      session: false,
      dev: false,
      unknown: true,
    };
    for (const [cls, stays] of Object.entries(expected) as [RouteClass, boolean][]) {
      expect(visitorMayStay(cls), cls).toBe(stays);
    }
  });

  it('lets a visitor with no session read the record pages', () => {
    for (const path of RECORD_PAGES) {
      expect(guard({ path }), path).toEqual(STAY);
    }
  });

  it('shows the update screen on a record page', () => {
    expect(guard({ upgradeBlocked: true, path: '/c/fixture-person/funding' })).toEqual({
      kind: 'system',
      screen: 'update',
    });
  });

  it('waits on a record page while the account is loading', () => {
    expect(guard({ path: '/committees/C00000001', session: { kind: 'pending' } })).toEqual(STAY);
  });

  it('sends a person mid-onboarding from a record page to their step', () => {
    for (const path of RECORD_PAGES) {
      expect(guard({ path, session: ready('handle') }), path).toEqual(to('/onboarding/handle'));
    }
  });

  it('lets a signed-in person read the record pages', () => {
    for (const role of ['user', 'admin'] as const) {
      for (const path of RECORD_PAGES) {
        expect(guard({ path, session: ready('done', role) }), `${role} ${path}`).toEqual(STAY);
      }
    }
  });

  it('follows next to a record page', () => {
    expect(guard({ path: '/sign-in', next: '/how-we-count', session: ready('done') })).toEqual(
      to('/how-we-count'),
    );
  });

  it('draws the app shell on the record pages', () => {
    for (const path of RECORD_PAGES) {
      expect(shellModeFor(path, false), path).toBe('app');
    }
  });

  it("keeps the opening tab's item on a record page", () => {
    rememberTabItem('explore');
    expect(activeItemFor('/committees/C00000001')).toBe('explore');
    resetNavigationState();
    expect(activeItemFor('/how-we-count')).toBeNull();
  });
});

describe('the router calls', () => {
  it('navigates only to safe paths', () => {
    markNavigationReady();
    navigateTo('//evil.example');
    replaceWith('/settings');
    expect(routerCalls).toEqual([
      { op: 'push', path: '/' },
      { op: 'replace', path: '/settings' },
    ]);
  });

  it('never passes through an old address', () => {
    markNavigationReady();
    replaceWith('/create');
    navigateTo('/messages/abc');
    dismissTo('/profile?list=following');
    goBack('/messages');
    expect(routerCalls).toEqual([
      { op: 'replace', path: '/explore' },
      { op: 'push', path: '/chats/dm/abc' },
      { op: 'dismissTo', path: '/campaigns' },
      { op: 'replace', path: '/chats' },
    ]);
  });

  it('a destination opens in the tabs that stand, never in a second set of them', () => {
    markNavigationReady();
    trackCurrentPath('/explore');
    openDestination('campaigns');
    trackCurrentPath('/office/x');
    openDestination('explore');
    trackCurrentPath('/chats/dm/abc');
    openDestination('campaigns');
    expect(routerCalls).toEqual([
      { op: 'push', path: '/campaigns' },
      { op: 'dismissTo', path: '/explore' },
      { op: 'dismissTo', path: '/campaigns' },
    ]);
  });

  it('Chats opens over the destination, and in the place of a page over it', () => {
    markNavigationReady();
    trackCurrentPath('/campaigns');
    openDestination('chats');
    trackCurrentPath('/office/x');
    openDestination('chats');
    expect(routerCalls).toEqual([
      { op: 'push', path: '/chats' },
      { op: 'dismissTo', path: '/chats' },
    ]);
  });

  it('holds a navigation until the navigator is ready', () => {
    expect(isNavigationReady()).toBe(false);
    replaceWith('/welcome');
    replaceWith('/sign-in');
    expect(routerCalls).toEqual([]);
    markNavigationReady();
    expect(isNavigationReady()).toBe(true);
    expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in' }]);
  });

  it('goes back when it can, else replaces with the fallback', () => {
    markNavigationReady();
    setCanGoBack(true);
    goBack('/settings');
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
    setCanGoBack(false);
    goBack('/settings');
    expect(routerCalls).toEqual([
      { op: 'back', path: null },
      { op: 'replace', path: '/settings' },
    ]);
  });

  it('dismisses back to a root path', () => {
    markNavigationReady();
    dismissTo('/settings');
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/settings' }]);
  });
});

describe('the plan as the app’s own sheet', () => {
  const PLAN = '/office/county-treasurer/run';

  afterEach(() => {
    linksFake.reset();
  });

  it('a plan that takes the place of another route stands over its office’s page', () => {
    linksFake.setRouteSheet('transparentModal');
    markNavigationReady();
    for (const [go, op] of [
      [replaceWith, 'replace'],
      [dismissTo, 'dismissTo'],
    ] as const) {
      routerCalls.length = 0;
      go(PLAN);
      expect(routerCalls, op).toEqual([
        { op, path: '/office/county-treasurer' },
        { op: 'push', path: PLAN },
      ]);
    }
    // A plan that is opened over a page has that page under it.
    routerCalls.length = 0;
    navigateTo(PLAN);
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    for (const path of ['/office/county-treasurer', '/settings', '/office/run']) {
      routerCalls.length = 0;
      replaceWith(path);
      expect(routerCalls, path).toEqual([{ op: 'replace', path }]);
    }
  });

  it('a phone, whose navigator draws the sheet, is asked for nothing more', () => {
    markNavigationReady();
    replaceWith(PLAN);
    dismissTo(PLAN);
    expect(routerCalls).toEqual([
      { op: 'replace', path: PLAN },
      { op: 'dismissTo', path: PLAN },
    ]);
  });
});

describe('closing the plan before a link', () => {
  const OFFICE = '/office/county-treasurer';
  const PLAN = `${OFFICE}/run`;

  it('closes the sheet over the office when a link opens another page', () => {
    markNavigationReady();
    trackCurrentPath(PLAN);
    holdRunPlanSheet(OFFICE);
    for (const target of [
      '/messages',
      'fixture-scheme://messages/5d2c9b1e',
      'https://example.test/office/county-sheriff',
      '/office/county-sheriff/run',
    ]) {
      resetRouterMock();
      closeRunPlanSheet(target);
      expect(routerCalls, target).toEqual([{ op: 'dismissTo', path: OFFICE }]);
    }
  });

  it('keeps the plan when the link is the plan itself', () => {
    markNavigationReady();
    trackCurrentPath(PLAN);
    holdRunPlanSheet(OFFICE);
    for (const target of [PLAN, `https://example.test${PLAN}?from=mail`]) {
      closeRunPlanSheet(target);
    }
    expect(routerCalls).toEqual([]);
  });

  it('does nothing where no sheet is in front', () => {
    trackCurrentPath(PLAN);
    const release = holdRunPlanSheet(OFFICE);
    closeRunPlanSheet('/messages'); // a cold start: no navigator yet
    markNavigationReady();
    trackCurrentPath('/p/5d2c9b1e'); // a page opened from the plan
    closeRunPlanSheet('/messages');
    trackCurrentPath(PLAN);
    release(); // the plan as a page, or closed
    closeRunPlanSheet('/messages');
    expect(routerCalls).toEqual([]);
  });
});

describe('location memory', () => {
  it('keeps next in memory only', () => {
    rememberNext('/settings?x=1');
    expect(peekRememberedNext()).toBe('/settings');
    clearRememberedNext();
    expect(peekRememberedNext()).toBeNull();
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
  });

  it('knows the current location', () => {
    expect(isAtLocation('/sign-in?next=%2Fsettings', '/sign-in', '/settings')).toBe(true);
    expect(isAtLocation('/sign-in?next=%2Fsettings', '/sign-in', null)).toBe(false);
  });
});

describe('district links', () => {
  const href = '/explore?view=map&office=zz-wren-county-board';
  it('opens a district without storing an office', () => {
    markNavigationReady();
    openExploreOnOffice('zz-wren-county-board');
    expect(routerCalls).toEqual([{ op: 'push', path: href }]);
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
    expect(exploreMapHref('two words&more')).toBe('/explore?view=map&office=two%20words%26more');
  });
  it('preserves only a validated district through sign-in', () => {
    expect(guard({ path: href })).toEqual(STAY);
    expect(signInHref(href)).toBe('/sign-in?next=' + encodeURIComponent(href));
    expect(nextPathOf(href)).toBe(href);
    expect(nextPathOf(href + '&other=123')).toBe('/explore');
    expect(mapOfficeSlug(['zz-first', 'zz-other'])).toBe('zz-first');
    for (const slug of ['invalid/slug', 'upperCASE', '', 'x'.repeat(201)])
      expect(mapOfficeSlug(slug)).toBeNull();
  });
  it('clears just the office without adding history', () => {
    const set = vi.spyOn(routerModule.router, 'setParams');
    clearExploreOfficeParam();
    expect(set).toHaveBeenCalledWith({ office: undefined });
    expect(routerCalls).toEqual([]);
    set.mockRestore();
  });
});

describe('the Following list by its address', () => {
  it('is asked for by its one value and cleared without adding history', () => {
    expect(asksForFollowing('following')).toBe(true);
    expect(asksForFollowing(['following', 'x'])).toBe(true);
    for (const other of [undefined, '', 'followers']) {
      expect(asksForFollowing(other)).toBe(false);
    }
    const set = vi.spyOn(routerModule.router, 'setParams');
    clearProfileListParam();
    expect(set).toHaveBeenCalledWith({ list: undefined });
    expect(routerCalls).toEqual([]);
    set.mockRestore();
  });
});

describe('the search-focus request', () => {
  it('a search-focus request is taken once', () => {
    markNavigationReady();
    expect(takeSearchFocusRequest()).toBe(false);
    requestSearchFocus();
    expect(takeSearchFocusRequest()).toBe(true);
    expect(takeSearchFocusRequest()).toBe(false);
    requestSearchFocus();
    requestSearchFocus();
    expect(takeSearchFocusRequest()).toBe(true);
    expect(takeSearchFocusRequest()).toBe(false);
    expect(routerCalls).toEqual([]);
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
  });
});

describe('the claim dialog request', () => {
  it('a claim dialog request is taken once', () => {
    requestClaimDialog('p1');
    expect(takeClaimDialogRequest('p1')).toBe(true);
    expect(takeClaimDialogRequest('p1')).toBe(false);
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
  });

  it("another person's request is not taken", () => {
    requestClaimDialog('p1');
    expect(takeClaimDialogRequest('p2')).toBe(false);
    expect(takeClaimDialogRequest('p1')).toBe(true);
  });
});

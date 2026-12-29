import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GuardResult } from '@/lib/navigation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';

import { agreementsNeeded, buildShell, guardSessionOf, systemScreenFor } from './root.build';
import { messagesBadgeCount } from './unread-badges';
import { markContinued, resetSuspensionVisit } from './suspension-visit';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const STAY: GuardResult = { kind: 'stay' };

function changedTerms() {
  const me = fixtureMe();
  return fixtureMe({ consents: { ...me.consents, needed: ['terms'] } });
}

describe('guardSessionOf', () => {
  it('reads the session for the guard', () => {
    const me = fixtureMe({ onboardingStep: 'handle', role: 'admin' });
    expect(guardSessionOf('present', me)).toEqual({
      kind: 'ready',
      onboardingStep: 'handle',
      role: 'admin',
    });
    // A loaded Me wins over a presence not yet known.
    expect(guardSessionOf('unknown', me).kind).toBe('ready');
    expect(guardSessionOf('absent', null)).toEqual({ kind: 'none' });
    // A session that ended is gone even while its last Me is still cached.
    expect(guardSessionOf('absent', me)).toEqual({ kind: 'none' });
    expect(guardSessionOf('unknown', null)).toEqual({ kind: 'pending' });
    expect(guardSessionOf('present', null)).toEqual({ kind: 'pending' });
  });
});

describe('systemScreenFor', () => {
  const base = {
    upgradeBlocked: false,
    guard: STAY,
    minorEnded: false,
    me: null,
    path: '/explore',
  };

  it('shows the system screens in their order', () => {
    const needsTerms = changedTerms();
    expect(systemScreenFor(base)).toBeNull();
    expect(systemScreenFor({ ...base, me: fixtureMe() })).toBeNull();
    expect(systemScreenFor({ ...base, me: needsTerms })).toBe('agreements');
    expect(systemScreenFor({ ...base, me: needsTerms, minorEnded: true })).toBe('adultsOnly');
    expect(
      systemScreenFor({ ...base, me: needsTerms, minorEnded: true, upgradeBlocked: true }),
    ).toBe('update');
    expect(
      systemScreenFor({ ...base, minorEnded: true, guard: { kind: 'system', screen: 'update' } }),
    ).toBe('update');
    expect(systemScreenFor({ ...base, guard: { kind: 'redirect', to: '/welcome' } })).toBeNull();
  });
});

describe('the suspended screen and banner', () => {
  const SUSPENSION = { reason: 'spam', since: '2027-02-01T00:00:00.000Z' } as const;
  const base = { upgradeBlocked: false, guard: STAY, minorEnded: false, path: '/explore' };

  function suspendedMe() {
    return fixtureMe({ status: 'suspended', suspension: SUSPENSION });
  }

  afterEach(() => {
    resetSuspensionVisit();
  });

  it('a suspended account sees the screen first, then the banner', () => {
    const me = suspendedMe();
    const session = guardSessionOf('present', me);
    const first = systemScreenFor({ ...base, me });
    expect(first).toBe('suspended');
    expect(
      buildShell({
        path: '/explore',
        system: first,
        presence: 'present',
        session,
        me,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).suspended,
    ).toEqual(SUSPENSION);

    markContinued(me.id);
    const after = systemScreenFor({ ...base, me });
    expect(after).toBeNull();
    const shell = buildShell({
      path: '/explore',
      system: after,
      presence: 'present',
      session,
      me,
      unreadActivity: 0,
      unreadChats: 0,
      showGetAppBar: false,
      keysSupported: true,
    });
    expect(shell.suspended).toEqual(SUSPENSION);
    expect(shell.mode).toBe('app');
    expect(shell.active).toBe('explore');
  });

  it('an active account has neither', () => {
    const me = fixtureMe();
    expect(systemScreenFor({ ...base, me })).toBeNull();
    expect(
      buildShell({
        path: '/explore',
        system: null,
        presence: 'present',
        session: guardSessionOf('present', me),
        me,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).suspended,
    ).toBeNull();
  });

  it('the update screen wins over the suspension', () => {
    const me = suspendedMe();
    expect(systemScreenFor({ ...base, me, upgradeBlocked: true })).toBe('update');
    expect(systemScreenFor({ ...base, me, minorEnded: true })).toBe('adultsOnly');
  });

  it('the agreements screen wins over the suspension', () => {
    const me = fixtureMe({
      status: 'suspended',
      suspension: SUSPENSION,
      consents: { ...fixtureMe().consents, needed: ['terms'] },
    });
    expect(systemScreenFor({ ...base, me })).toBe('agreements');
    // Agreeing leaves the suspended screen next.
    expect(systemScreenFor({ ...base, me: suspendedMe() })).toBe('suspended');
  });

  it('the suspended screen takes the bare shell', () => {
    const me = suspendedMe();
    for (const path of ['/', '/settings', '/explore']) {
      const shell = buildShell({
        path,
        system: 'suspended',
        presence: 'present',
        session: guardSessionOf('present', me),
        me,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      });
      expect(shell.mode).toBe('bare');
      expect(shell.active).toBeNull();
    }
  });
});

describe('agreementsNeeded', () => {
  it('shows the agreements only after onboarding and never on export or deletion', () => {
    const me = changedTerms();
    expect(agreementsNeeded(me, '/')).toBe(true);
    expect(agreementsNeeded(me, '/settings')).toBe(true);
    expect(agreementsNeeded({ ...me, onboardingStep: 'issues' }, '/')).toBe(false);
    expect(agreementsNeeded(me, '/settings/export')).toBe(false);
    expect(agreementsNeeded(me, '/settings/delete-account')).toBe(false);
    expect(agreementsNeeded(fixtureMe(), '/')).toBe(false);
    expect(agreementsNeeded(null, '/')).toBe(false);
  });
});

describe('buildShell', () => {
  const signedIn = guardSessionOf('present', fixtureMe());

  it('copies the announcement bar flag', () => {
    expect(
      buildShell({
        path: '/explore',
        system: null,
        presence: 'present',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: true,
        keysSupported: true,
      }).showGetAppBar,
    ).toBe(true);
  });

  it('builds the shell with its empty members', () => {
    expect(
      buildShell({
        path: '/explore',
        system: null,
        presence: 'present',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }),
    ).toEqual({
      mode: 'app',
      active: 'explore',
      unread: { chats: 0, activity: 0 },
      viewer: 'account',
      account: null,
      page: null,
      searchKey: true,
      searchControl: false,
      signedIn: true,
      showGetAppBar: false,
      suspended: null,
    });
    expect(
      buildShell({
        path: '/explore',
        system: 'adultsOnly',
        presence: 'present',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).mode,
    ).toBe('bare');
    expect(
      buildShell({
        path: '/explore',
        system: 'update',
        presence: 'present',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).mode,
    ).toBe('bare');
    // The agreements sheet stands over the navigator, so the shell stays.
    expect(
      buildShell({
        path: '/explore',
        system: 'agreements',
        presence: 'present',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }),
    ).toMatchObject({
      mode: 'app',
      active: 'explore',
    });
    expect(
      buildShell({
        path: '/settings',
        system: null,
        presence: 'present',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).active,
    ).toBe('profile');
    expect(
      buildShell({
        path: '/explore',
        system: null,
        presence: 'present',
        session: { kind: 'pending' },
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).signedIn,
    ).toBe(false);
    expect(
      buildShell({
        path: '/explore',
        system: null,
        presence: 'absent',
        session: { kind: 'none' },
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).signedIn,
    ).toBe(false);
  });

  const input = {
    system: null,
    me: null,
    unreadActivity: 0,
    unreadChats: 0,
    showGetAppBar: false,
    keysSupported: true,
  } as const;
  const asVisitor = { ...input, presence: 'absent', session: { kind: 'none' } } as const;
  const asAccount = { ...input, presence: 'present', session: signedIn } as const;

  it('knows who is here from the session, before Me has loaded', () => {
    expect(buildShell({ ...asVisitor, path: '/explore' }).viewer).toBe('visitor');
    expect(buildShell({ ...asAccount, path: '/explore' }).viewer).toBe('account');
    const pending = { ...input, session: { kind: 'pending' }, path: '/explore' } as const;
    expect(buildShell({ ...pending, presence: 'present' }).viewer).toBe('account');
    expect(buildShell({ ...pending, presence: 'unknown' }).viewer).toBe('unknown');
    // Nobody could say who is here: drawn as for a visitor.
    expect(buildShell({ ...pending, presence: 'absent' })).toMatchObject({
      viewer: 'visitor',
      signedIn: false,
    });
  });

  it('names the person at the foot of the rail with the small picture', () => {
    const avatar = {
      kind: 'image',
      key: 'large',
      url: 'https://example.test/large.jpg',
      width: 512,
      height: 512,
      blurhash: null,
      thumb: { key: 'small', url: 'https://example.test/small.jpg', width: 96, height: 96 },
      poster: null,
      durationMs: null,
    } as const;
    const me = fixtureMe({ name: 'Carol Wynn', handle: 'carol_wynn', avatar });
    expect(buildShell({ ...asAccount, path: '/explore', me }).account).toEqual({
      name: 'Carol Wynn',
      handle: 'carol_wynn',
      image: { key: 'small', url: 'https://example.test/small.jpg' },
    });
    const large = fixtureMe({ avatar: { ...avatar, thumb: null } });
    expect(buildShell({ ...asAccount, path: '/explore', me: large }).account?.image).toEqual({
      key: 'large',
      url: 'https://example.test/large.jpg',
    });
    const none = fixtureMe({ avatar: null });
    expect(buildShell({ ...asAccount, path: '/explore', me: none }).account?.image).toBeNull();
    expect(buildShell({ ...asAccount, path: '/explore' }).account).toBeNull();
  });

  it('the start stands in the frame of Explore, whoever is here, so nothing moves on the way there', () => {
    for (const who of [asVisitor, asAccount]) {
      expect(buildShell({ ...who, path: '/' })).toMatchObject({ mode: 'app', active: 'explore' });
    }
  });

  it('shows the way to search on every page of the shell without a search field', () => {
    for (const path of ['/chats', '/activity', '/profile', '/settings', '/office/x', '/nowhere']) {
      expect(buildShell({ ...asAccount, path }).searchControl, path).toBe(true);
    }
    for (const path of ['/explore', '/campaigns', '/sign-in']) {
      expect(buildShell({ ...asAccount, path }).searchControl, path).toBe(false);
    }
    expect(buildShell({ ...asVisitor, path: '/office/x' }).searchControl).toBe(true);
    // No row comes and goes before it is known who is here.
    const unknown = { ...input, presence: 'unknown', session: { kind: 'pending' } } as const;
    expect(buildShell({ ...unknown, path: '/office/x' }).searchControl).toBe(false);
  });

  it('a visitor is in Explore on every page that is no row of their own', () => {
    for (const path of ['/explore', '/office/fixture-office', '/u/carol_wynn']) {
      expect(buildShell({ ...asVisitor, path }), path).toMatchObject({
        mode: 'app',
        active: 'explore',
      });
    }
    expect(buildShell({ ...asVisitor, path: '/how-we-count' })).toMatchObject({
      active: null,
      page: 'method',
    });
  });

  it('the settings pages are the Settings row', () => {
    for (const path of ['/settings', '/settings/appearance']) {
      expect(buildShell({ ...asAccount, path }).page, path).toBe('settings');
    }
    expect(buildShell({ ...asAccount, path: '/profile' }).page).toBeNull();
  });

  it('a path no route matches keeps the shell and marks no row', () => {
    for (const who of [asVisitor, asAccount]) {
      expect(buildShell({ ...who, path: '/no-such-page' })).toMatchObject({
        mode: 'app',
        active: null,
        page: null,
        searchKey: true,
      });
    }
    expect(buildShell({ ...asAccount, system: 'update', path: '/no-such-page' })).toMatchObject({
      mode: 'bare',
      searchKey: false,
    });
  });

  it('the search key is off where the page hears no keys', () => {
    expect(buildShell({ ...asAccount, path: '/activity', keysSupported: false }).searchKey).toBe(
      false,
    );
  });

  it('the search key is off where the shell is bare', () => {
    for (const path of ['/welcome', '/sign-in']) {
      expect(buildShell({ ...asVisitor, path }).searchKey, path).toBe(false);
    }
  });

  it('a system screen that replaces the navigator makes every path bare with no active item', () => {
    for (const path of ['/', '/settings', '/welcome']) {
      for (const system of ['update', 'adultsOnly'] as const) {
        const shell = buildShell({
          path,
          system,
          presence: 'present',
          session: signedIn,
          me: null,
          unreadActivity: 0,
          unreadChats: 0,
          showGetAppBar: false,
          keysSupported: true,
        });
        expect(shell.mode).toBe('bare');
        expect(shell.active).toBeNull();
      }
    }
    expect(
      buildShell({
        path: '/welcome',
        system: null,
        presence: 'absent',
        session: { kind: 'none' },
        me: null,
        unreadActivity: 0,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).mode,
    ).toBe('bare');
  });

  it("the Activity badge is Me's unread count", () => {
    const me = fixtureMe({ unreadNotifications: 7 });
    expect(
      buildShell({
        path: '/explore',
        system: null,
        presence: 'present',
        session: signedIn,
        me,
        unreadActivity: 7,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).unread,
    ).toEqual({ chats: 0, activity: 7 });
  });

  it('a large count passes through', () => {
    // C-CountBadge draws "99+"; the shell keeps the number.
    const me = fixtureMe({ unreadNotifications: 1000 });
    expect(
      buildShell({
        path: '/explore',
        system: null,
        presence: 'present',
        session: signedIn,
        me,
        unreadActivity: 1000,
        unreadChats: 0,
        showGetAppBar: false,
        keysSupported: true,
      }).unread.activity,
    ).toBe(1000);
  });

  it('the Chats badge shows unread active conversations only', () => {
    const shell = buildShell({
      path: '/explore',
      system: null,
      presence: 'present',
      session: signedIn,
      me: fixtureMe(),
      unreadActivity: 2,
      unreadChats: messagesBadgeCount({ messages: 3, requests: 5 }),
      showGetAppBar: false,
      keysSupported: true,
    });
    expect(shell.unread).toEqual({ chats: 3, activity: 2 });
  });
});

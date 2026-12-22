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
  const base = { upgradeBlocked: false, guard: STAY, minorEnded: false, me: null, path: '/' };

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
  const base = { upgradeBlocked: false, guard: STAY, minorEnded: false, path: '/' };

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
        path: '/',
        system: first,
        session,
        me,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).suspended,
    ).toEqual(SUSPENSION);

    markContinued(me.id);
    const after = systemScreenFor({ ...base, me });
    expect(after).toBeNull();
    const shell = buildShell({
      path: '/',
      system: after,
      session,
      me,
      unreadActivity: 0,
      unreadMessages: 0,
      showGetAppBar: false,
    });
    expect(shell.suspended).toEqual(SUSPENSION);
    expect(shell.mode).toBe('app');
    expect(shell.active).toBe('home');
  });

  it('an active account has neither', () => {
    const me = fixtureMe();
    expect(systemScreenFor({ ...base, me })).toBeNull();
    expect(
      buildShell({
        path: '/',
        system: null,
        session: guardSessionOf('present', me),
        me,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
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
        session: guardSessionOf('present', me),
        me,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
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
        path: '/',
        system: null,
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: true,
      }).showGetAppBar,
    ).toBe(true);
  });

  it('builds the shell with its empty members', () => {
    expect(
      buildShell({
        path: '/',
        system: null,
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }),
    ).toEqual({
      mode: 'app',
      active: 'home',
      unread: { messages: 0, activity: 0 },
      place: null,
      signedIn: true,
      showGetAppBar: false,
      suspended: null,
    });
    expect(
      buildShell({
        path: '/',
        system: 'adultsOnly',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).mode,
    ).toBe('bare');
    expect(
      buildShell({
        path: '/',
        system: 'update',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).mode,
    ).toBe('bare');
    // The agreements sheet stands over the navigator, so the shell stays.
    expect(
      buildShell({
        path: '/',
        system: 'agreements',
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }),
    ).toMatchObject({
      mode: 'app',
      active: 'home',
    });
    expect(
      buildShell({
        path: '/settings',
        system: null,
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).active,
    ).toBe('profile');
    expect(
      buildShell({
        path: '/',
        system: null,
        session: { kind: 'pending' },
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).signedIn,
    ).toBe(false);
    expect(
      buildShell({
        path: '/',
        system: null,
        session: { kind: 'none' },
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).signedIn,
    ).toBe(false);
  });

  it("shows the viewer's place", () => {
    const me = fixtureMe({
      location: {
        ...fixtureMe().location,
        isSet: true,
        precision: 'exact',
        placeName: 'Fixture City',
        districtCount: 4,
        officeCount: 38,
      },
    });
    expect(
      buildShell({
        path: '/',
        system: null,
        session: signedIn,
        me,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).place,
    ).toEqual({
      name: 'Fixture City',
      districtCount: 4,
      officeCount: 38,
    });
  });

  it('hides the place without a place name', () => {
    // A set location with no place name draws no counts.
    const me = fixtureMe({
      location: {
        ...fixtureMe().location,
        isSet: true,
        placeName: null,
        districtCount: 4,
        officeCount: 38,
      },
    });
    expect(
      buildShell({
        path: '/',
        system: null,
        session: signedIn,
        me,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).place,
    ).toBeNull();
    expect(
      buildShell({
        path: '/',
        system: null,
        session: signedIn,
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).place,
    ).toBeNull();
  });

  it('a system screen that replaces the navigator makes every path bare with no active item', () => {
    for (const path of ['/', '/settings', '/welcome']) {
      for (const system of ['update', 'adultsOnly'] as const) {
        const shell = buildShell({
          path,
          system,
          session: signedIn,
          me: null,
          unreadActivity: 0,
          unreadMessages: 0,
          showGetAppBar: false,
        });
        expect(shell.mode).toBe('bare');
        expect(shell.active).toBeNull();
      }
    }
    expect(
      buildShell({
        path: '/welcome',
        system: null,
        session: { kind: 'none' },
        me: null,
        unreadActivity: 0,
        unreadMessages: 0,
        showGetAppBar: false,
      }).mode,
    ).toBe('bare');
  });

  it("the Activity badge is Me's unread count", () => {
    const me = fixtureMe({ unreadNotifications: 7 });
    expect(
      buildShell({
        path: '/',
        system: null,
        session: signedIn,
        me,
        unreadActivity: 7,
        unreadMessages: 0,
        showGetAppBar: false,
      }).unread,
    ).toEqual({ messages: 0, activity: 7 });
  });

  it('a large count passes through', () => {
    // C-CountBadge draws "99+"; the shell keeps the number.
    const me = fixtureMe({ unreadNotifications: 1000 });
    expect(
      buildShell({
        path: '/',
        system: null,
        session: signedIn,
        me,
        unreadActivity: 1000,
        unreadMessages: 0,
        showGetAppBar: false,
      }).unread.activity,
    ).toBe(1000);
  });

  it('the Messages badge shows unread active conversations only', () => {
    const shell = buildShell({
      path: '/',
      system: null,
      session: signedIn,
      me: fixtureMe(),
      unreadActivity: 2,
      unreadMessages: messagesBadgeCount({ messages: 3, requests: 5 }),
      showGetAppBar: false,
    });
    expect(shell.unread).toEqual({ messages: 3, activity: 2 });
  });
});

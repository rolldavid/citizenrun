import type { PersonDetail } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { setSharesOpen } from '@/lib/shares-open';
import { setSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { writeMeToCache } from '@/features/system';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { renderHookWithClient } from '@/test/render-hook';
import { openSharing, takeShared } from '@/test/shares';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { personClaimed, personOfficeholder, personUnclaimed } from './person.fixtures';
import type { PersonReadyData, PersonViewModel } from './person.types';
import { usePersonFirst } from './use-person-first';
import { usePersonViewModel } from './use-person-view-model';

// Follow and "I'll help" are recording spies here: what a press asks for is under test.
const spy = vi.hoisted(() => ({
  order: [] as string[],
  help: { offered: false, sending: false, errorCode: null as 'help_not_available' | null },
}));
vi.mock('../data/use-person-follow', () => ({
  useTogglePersonFollow: () => () => {
    spy.order.push('follow');
  },
}));
vi.mock('../data/use-help-offer', () => ({
  useHelpOffer: () => ({
    ...spy.help,
    toggle: () => {
      spy.order.push('help');
    },
  }),
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

function readyOf(vm: PersonViewModel): PersonReadyData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const CAROL: PersonDetail = readyOf(personOfficeholder).person;
const SLUG = CAROL.slug;

function serve(routeSlug: string): void {
  installApiStub([
    { method: 'GET', path: `/v1/people/${routeSlug}`, reply: json(200, CAROL) },
    {
      method: 'GET',
      path: '/v1/offices/county-treasurer-wren',
      reply: json(200, {
        partisan: true,
        seats: 1,
        seatsKnown: true,
        bodySize: null,
        upcomingElections: [],
        endedOn: null,
        jurisdiction: { timezone: 'America/Chicago' },
        officeholders: [],
      }),
    },
  ]);
  configureTestApiClient();
}

async function loaded(routeSlug: string) {
  serve(routeSlug);
  const hook = renderHookWithClient(() => usePersonViewModel(routeSlug, usePersonFirst(routeSlug)));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

beforeEach(() => {
  spy.order.length = 0;
  spy.help = { offered: false, sending: false, errorCode: null };
  markNavigationReady();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  setSignUpRequest(null);
  linksFake.reset();
});

describe('the person page', () => {
  it('opens the share window on this person while sharing is open', async () => {
    openSharing();
    const hook = await loaded(SLUG);
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    // A visitor sends no messages.
    expect(takeShared()).toMatchObject({ type: 'person', message: null });
    expect(readyOf(hook.result.current).shareMenu.open).toBe(false);
  });

  it('pressed before it is known who is here, opens the window with the person for a message', async () => {
    setSharesOpen(null);
    const hook = await loaded(SLUG);
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    expect(readyOf(hook.result.current).shareMenu.open).toBe(false);
    act(() => {
      setSharesOpen(true);
    });
    expect(takeShared()).toMatchObject({ type: 'person', message: { type: 'person' } });
    setSharesOpen(false);
  });

  it('shares its link', async () => {
    const hook = await loaded(SLUG);
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    await act(async () => {
      readyOf(hook.result.current).shareMenu.onSelect('shareLink');
      await Promise.resolve();
    });
    expect(readyOf(hook.result.current).shareMenu.open).toBe(false);
  });

  it('of a merged person takes the address of the surviving one', async () => {
    await loaded('old-name');
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: `/c/${SLUG}` }]);
    });
  });
});

const DANA: PersonDetail = readyOf(personClaimed).person;

async function candidate(detail: PersonDetail, signedIn: boolean) {
  installApiStub([{ method: 'GET', path: `/v1/people/${detail.slug}`, reply: json(200, detail) }]);
  configureTestApiClient();
  if (signedIn) writeMeToCache(queryClient.get(), fixtureMe());
  const hook = renderHookWithClient(() =>
    usePersonViewModel(detail.slug, usePersonFirst(detail.slug)),
  );
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

describe('the presses of a candidate page', () => {
  it.each([false, true])('follow asks once, following already or not (%s)', async (following) => {
    const hook = await candidate({ ...DANA, viewer: { ...DANA.viewer, following } }, true);
    act(() => {
      readyOf(hook.result.current).onToggleFollow?.();
    });
    expect(spy.order).toEqual(['follow']);
  });

  describe('Follow from before it is known who is here', () => {
    const early = async () => {
      linksFake.scriptPageViewer('account');
      const hook = await candidate(
        { ...DANA, viewer: { ...DANA.viewer, following: false } },
        false,
      );
      act(() => {
        readyOf(hook.result.current).onToggleFollow?.();
      });
      expect(readyOf(hook.result.current).person.viewer.following).toBe(true);
      expect(spy.order).toEqual([]);
      return hook;
    };

    it('shows at once, and is sent once an account is here', async () => {
      await early();
      act(() => {
        writeMeToCache(queryClient.get(), fixtureMe());
      });
      await waitFor(() => {
        expect(spy.order).toEqual(['follow']);
      });
      expect(signUpRequest()).toBeNull();
    });

    it('goes back where nobody is here, and asks for an account', async () => {
      const hook = await early();
      act(() => {
        setSessionPresence('absent');
      });
      await waitFor(() => {
        expect(signUpRequest()?.action.kind).toBe('follow_person');
      });
      expect(readyOf(hook.result.current).person.viewer.following).toBe(false);
      expect(spy.order).toEqual([]);
    });
  });

  it.each([true, false])('an offer of help asks once, signed in or not (%s)', async (signedIn) => {
    const hook = await candidate(DANA, signedIn);
    act(() => {
      readyOf(hook.result.current).help?.onToggle();
    });
    expect(spy.order).toEqual(['help']);
  });

  it('a refused offer of help says why', async () => {
    const hook = await candidate(DANA, true);
    spy.help = { offered: false, sending: false, errorCode: 'help_not_available' };
    hook.rerender(undefined);
    expect(readyOf(hook.result.current).help?.errorCode).toBe('help_not_available');
  });

  it('a claim follows nobody and offers no help', async () => {
    const hook = await candidate(readyOf(personUnclaimed).person, true);
    act(() => {
      readyOf(hook.result.current).claim?.onClaim({
        website: 'https://campaign.example.test',
        senderEmail: 'press@campaign.example.test',
      });
    });
    expect(readyOf(hook.result.current).claim).not.toBeNull();
    expect(spy.order).toEqual([]);
  });
});

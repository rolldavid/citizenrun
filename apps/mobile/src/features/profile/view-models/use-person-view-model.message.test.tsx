import type { PersonDetail, UserProfile, UserSummary } from '@citizenrun/shared';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence } from '@/lib/session-state';
import { recipientFor, resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import type * as userQueries from '../data/user-queries';

import { personClaimed } from './person.fixtures';
import type { PersonReadyData, PersonViewModel } from './person.types';
import { usePersonFirst } from './use-person-first';
import { usePersonViewModel } from './use-person-view-model';

type UserQueries = typeof userQueries;

// E-PPL-01 and E-USR-01 answer what each case sets; everything else of the page is real.
const reads: { person: unknown; owner: unknown } = vi.hoisted(() => ({
  person: undefined,
  owner: undefined,
}));
vi.mock('../data/use-person', () => ({
  usePerson: () => ({
    data: reads.person,
    status: 'success',
    fetchStatus: 'idle',
    error: null,
    refetch: () => Promise.resolve(),
  }),
}));
vi.mock('../data/use-user-profile', async (importOriginal) => ({
  ...(await importOriginal<UserQueries>()),
  useUserProfileQuery: (handle: string | null) =>
    handle === null || reads.owner === undefined
      ? {
          data: undefined,
          status: 'pending',
          fetchStatus: 'fetching',
          error: null,
          refetch: () => Promise.resolve(),
          notFound: false,
        }
      : {
          data: reads.owner,
          status: 'success',
          fetchStatus: 'idle',
          error: null,
          refetch: () => Promise.resolve(),
          notFound: false,
        },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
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

const DANA: PersonDetail = readyOf(personClaimed).person;

function ownerId(n: number): string {
  return `01890000-0000-7000-8000-0000000009${String(n).padStart(2, '0')}`;
}

function ownerSummary(id: string): UserSummary {
  return {
    id,
    handle: 'test_dana',
    name: 'Dana Okafor',
    avatar: null,
    claimedPerson: { id: DANA.id, slug: DANA.slug },
    viewer: { following: false },
  };
}

function ownerProfile(id: string, canMessage: boolean): UserProfile {
  return fixtureUserProfile({ ...ownerSummary(id), canMessage });
}

async function loaded(person: PersonDetail, owner: UserProfile | undefined) {
  reads.person = person;
  reads.owner = owner;
  const hook = renderHookWithClient(() =>
    usePersonViewModel(person.slug, usePersonFirst(person.slug)),
  );
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

beforeEach(() => {
  installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  writeMeToCache(queryClient.get(), fixtureMe());
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetShareHandoff();
});

describe("the first drawing and the owner's profile", () => {
  it('waits for the owner, whose bio stands over the page, and comes with them', () => {
    const id = ownerId(6);
    reads.person = { ...DANA, claimedBy: ownerSummary(id) };
    reads.owner = undefined;
    const hook = renderHookWithClient(() =>
      usePersonViewModel(DANA.slug, usePersonFirst(DANA.slug)),
    );
    expect(hook.result.current).toEqual({ status: 'loading' });
    reads.owner = ownerProfile(id, false);
    hook.rerender();
    expect(readyOf(hook.result.current).claimedProfile?.bio).toBe(ownerProfile(id, false).bio);
  });

  it('waits no longer than a moment', async () => {
    const id = ownerId(7);
    reads.person = { ...DANA, claimedBy: ownerSummary(id) };
    reads.owner = undefined;
    const hook = renderHookWithClient(() =>
      usePersonViewModel(DANA.slug, usePersonFirst(DANA.slug)),
    );
    expect(hook.result.current).toEqual({ status: 'loading' });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(readyOf(hook.result.current).claimedProfile).toBeNull();
  });

  it('an unclaimed person is drawn at once', () => {
    reads.person = { ...DANA, claimed: false, claimedBy: null };
    reads.owner = undefined;
    const hook = renderHookWithClient(() =>
      usePersonViewModel(DANA.slug, usePersonFirst(DANA.slug)),
    );
    expect(hook.result.current.status).toBe('ready');
  });
});

describe("Message to a claimed profile's owner", () => {
  it('messageHref is null for an unclaimed person, for the owner and while canMessage is false', async () => {
    const unclaimedId = ownerId(1);
    const unclaimed = await loaded(
      { ...DANA, claimed: false, claimedBy: null },
      ownerProfile(unclaimedId, true),
    );
    expect(readyOf(unclaimed.result.current).messageHref).toBeNull();
    unclaimed.unmount();

    const ownId = ownerId(2);
    const own = await loaded(
      { ...DANA, claimedBy: ownerSummary(ownId), viewer: { ...DANA.viewer, isOwner: true } },
      ownerProfile(ownId, true),
    );
    expect(readyOf(own.result.current).messageHref).toBeNull();
    own.unmount();

    const refusedId = ownerId(3);
    const refused = await loaded(
      { ...DANA, claimedBy: ownerSummary(refusedId) },
      ownerProfile(refusedId, false),
    );
    expect(readyOf(refused.result.current).messageHref).toBeNull();
    refused.unmount();

    const loadingId = ownerId(4);
    const loading = await loaded({ ...DANA, claimedBy: ownerSummary(loadingId) }, undefined);
    expect(readyOf(loading.result.current).messageHref).toBeNull();
    loading.unmount();

    for (const id of [unclaimedId, ownId, refusedId, loadingId]) {
      expect(recipientFor(id)).toBeNull();
    }
  });

  it('messageHref is /messages/to-<owner id> and the owner is remembered when canMessage is true', async () => {
    const id = ownerId(5);
    const owner = ownerSummary(id);
    const hook = await loaded({ ...DANA, claimedBy: owner }, ownerProfile(id, true));
    expect(readyOf(hook.result.current).messageHref).toBe(`/chats/dm/to-${id}`);
    await waitFor(() => {
      expect(recipientFor(id)).toEqual(owner);
    });
  });
});

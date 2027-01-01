import type { Page, PublicPageData, UserProfile, UserSummary } from '@citizenrun/shared';
import { getGetUserQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { takePendingAction } from '@/lib/pending-action';
import { resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import type * as PublicPageDataModule from '@/lib/public-page-data';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { setSharesOpen } from '@/lib/shares-open';
import { peekPendingShare, recipientFor, resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { resetViewerPresenceForTests, setViewerPresence } from '@/lib/viewer';
import {
  FIXTURE_BELL_ID,
  fixtureUser,
  fixtureUserProfile,
} from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubRoute } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { queryClientFake } from '@/test/platform/query-client';
import { shareFake } from '@/test/platform/share';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { FOLLOW_PAGE_SIZE } from '../data/follow-list-queries';

import type { UserProfileViewModel } from './user-profile.types';
import { useUserProfileViewModel } from './use-user-profile-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The page's inlined data, as a test scripts it; the handle check is the screen's own. `onTake`
// runs as the answer is handed out.
const page = vi.hoisted((): { answer: PublicPageData | null; onTake: (() => void) | null } => ({
  answer: null,
  onTake: null,
}));
vi.mock('@/lib/public-page-data', async (importOriginal) => ({
  ...(await importOriginal<typeof PublicPageDataModule>()),
  takePublicPageData: (route: string): PublicPageData | null => {
    if (page.answer === null || page.answer.route !== route) return null;
    page.onTake?.();
    return page.answer;
  },
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index also exports its screens: the web builds of these two libraries, as its
// own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const HANDLE = 'test_bell';
const PROFILE_PATH = `/v1/users/${HANDLE}`;
const POSTS_PATH = `/v1/users/${HANDLE}/posts`;
const FOLLOWERS_PATH = `/v1/users/${HANDLE}/followers`;
const FOLLOWING_PATH = `/v1/users/${HANDLE}/following`;
const BLOCK_PATH = `/v1/users/${FIXTURE_BELL_ID}/block`;
const FOLLOW_PATH = `/v1/users/${FIXTURE_BELL_ID}/follow`;
const LOOKUP_PATH = `/v1/conversations/with/${FIXTURE_BELL_ID}`;

const BELL: UserProfile = fixtureUserProfile({
  id: FIXTURE_BELL_ID,
  handle: HANDLE,
  name: 'Bell Fixture',
  counts: { posts: 2, followers: 48, following: 31 },
});
const FOLLOWERS_PAGE: Page<UserSummary> = { items: [fixtureUser()], nextCursor: null };

let stub: ApiStub;

function profileRoutes(extra: readonly StubRoute[] = []): StubRoute[] {
  return [...extra, { method: 'GET', path: PROFILE_PATH, reply: json(200, BELL) }];
}

function requestsTo(path: string, method: RecordedRequest['method'] = 'GET'): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

function dataOf(vm: UserProfileViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

/** Lets the answers and the effects that follow them arrive. */
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function mount(options: { signedIn?: boolean } = {}) {
  if (options.signedIn !== false) writeMeToCache(queryClient.get(), fixtureMe());
  const hook = renderHookWithClient(() => useUserProfileViewModel({ handle: HANDLE }));
  await settle();
  return hook;
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  page.answer = null;
  page.onTake = null;
  resetViewerPresenceForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetShareHandoff();
  queryClientFake.setOnline(true);
});

describe('useUserProfileViewModel', () => {
  it('reads the profile, and never the posts of an account', async () => {
    stub.use(profileRoutes());
    const hook = await mount();
    expect(requestsTo(PROFILE_PATH)).toHaveLength(1);
    expect(requestsTo(POSTS_PATH)).toEqual([]);
    const data = dataOf(hook.result.current);
    expect(data.profile).toEqual(BELL);
    expect(data.blockedByViewer).toBe(false);
    expect(data.editHref).toBeNull();
    expect(data.followList).toBeNull();
  });

  it('a missing user is not found', async () => {
    stub.use([{ method: 'GET', path: PROFILE_PATH, reply: apiError(404, 'not_found') }]);
    const hook = await mount();
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'not_found' });
  });

  it('a report from the menu names the account, and leaves the page as it is', async () => {
    stub.use([
      { method: 'POST', path: '/v1/reports', reply: json(201, { id: FIXTURE_BELL_ID }) },
      { method: 'GET', path: PROFILE_PATH, reply: json(200, BELL) },
    ]);
    const hook = await mount();
    act(() => {
      dataOf(hook.result.current).menu.onReport?.();
    });
    expect(dataOf(hook.result.current).report.target).toEqual({
      type: 'user',
      id: FIXTURE_BELL_ID,
    });
    act(() => {
      dataOf(hook.result.current).report.onSubmit({ reason: 'impersonation', note: null });
    });
    await settle();
    expect(requestsTo('/v1/reports', 'POST').map((request) => request.body)).toEqual([
      { targetType: 'user', targetId: FIXTURE_BELL_ID, reason: 'impersonation', note: null },
    ]);
    expect(dataOf(hook.result.current).report.status).toBe('sent');
    expect(dataOf(hook.result.current).blockedByViewer).toBe(false);
  });

  it('blocking shows the blocked state, not the 404', async () => {
    stub.use([
      { method: 'POST', path: BLOCK_PATH, reply: json(200, { blocked: true }) },
      {
        method: 'GET',
        path: PROFILE_PATH,
        reply: (_request, index) => (index === 0 ? json(200, BELL) : apiError(404, 'not_found')),
      },
    ]);
    const hook = await mount();
    act(() => {
      dataOf(hook.result.current).menu.onBlock?.();
    });
    expect(dataOf(hook.result.current).block.target).toEqual({
      userId: FIXTURE_BELL_ID,
      handle: HANDLE,
    });
    act(() => {
      dataOf(hook.result.current).block.onConfirm();
    });
    await settle();
    expect(requestsTo(BLOCK_PATH, 'POST')).toHaveLength(1);
    // Every query was asked again and the profile now answers 404.
    expect(requestsTo(PROFILE_PATH)).toHaveLength(2);
    expect(hook.result.current.status).toBe('ready');
    const data = dataOf(hook.result.current);
    expect(data.blockedByViewer).toBe(true);
    expect(data.profile).toEqual(BELL);
    expect(data.block.status).toBe('done');
  });

  it('unblocking returns to the profile', async () => {
    let blocked = false;
    stub.use([
      {
        method: 'POST',
        path: BLOCK_PATH,
        reply: () => {
          blocked = true;
          return json(200, { blocked: true });
        },
      },
      {
        method: 'DELETE',
        path: BLOCK_PATH,
        reply: () => {
          blocked = false;
          return json(200, { blocked: false });
        },
      },
      {
        method: 'GET',
        path: PROFILE_PATH,
        reply: () => (blocked ? apiError(404, 'not_found') : json(200, BELL)),
      },
    ]);
    const hook = await mount();
    act(() => {
      dataOf(hook.result.current).menu.onBlock?.();
    });
    act(() => {
      dataOf(hook.result.current).block.onConfirm();
    });
    await settle();
    expect(dataOf(hook.result.current).blockedByViewer).toBe(true);
    const before = requestsTo(PROFILE_PATH).length;

    act(() => {
      dataOf(hook.result.current).onUnblock();
    });
    // Never the 404 between the unblock and the profile's new answer.
    await waitFor(() => {
      expect(requestsTo(BLOCK_PATH, 'DELETE')).toHaveLength(1);
    });
    expect(hook.result.current.status).toBe('ready');
    await settle();
    expect(requestsTo(PROFILE_PATH).length).toBeGreaterThan(before);
    expect(hook.result.current.status).toBe('ready');
    const data = dataOf(hook.result.current);
    expect(data.blockedByViewer).toBe(false);
    expect(data.profile).toEqual(BELL);
  });

  it('follow is optimistic', async () => {
    stub.use(profileRoutes([{ method: 'POST', path: FOLLOW_PATH, reply: { kind: 'hang' } }]));
    const hook = await mount();
    expect(dataOf(hook.result.current).profile.viewer.following).toBe(false);
    act(() => {
      dataOf(hook.result.current).onToggleFollow?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).profile.viewer.following).toBe(true);
    });
    expect(dataOf(hook.result.current).profile.counts.followers).toBe(49);
    expect(requestsTo(FOLLOW_PATH, 'POST')).toHaveLength(1);
  });

  describe('Follow from before it is known who is here', () => {
    afterEach(() => {
      resetSignUpRequest();
      linksFake.reset();
    });

    const early = async () => {
      linksFake.scriptPageViewer('account');
      stub.use(profileRoutes([{ method: 'POST', path: FOLLOW_PATH, reply: { kind: 'hang' } }]));
      const hook = await mount({ signedIn: false });
      act(() => {
        dataOf(hook.result.current).onToggleFollow?.();
      });
      expect(dataOf(hook.result.current).profile.viewer.following).toBe(true);
      expect(requestsTo(FOLLOW_PATH, 'POST')).toHaveLength(0);
      expect(signUpRequest()).toBeNull();
      return hook;
    };

    it('shows at once, and is sent once an account is here', async () => {
      const hook = await early();
      act(() => {
        writeMeToCache(queryClient.get(), fixtureMe());
      });
      await waitFor(() => {
        expect(requestsTo(FOLLOW_PATH, 'POST')).toHaveLength(1);
      });
      await settle();
      expect(dataOf(hook.result.current).profile.viewer.following).toBe(true);
      expect(signUpRequest()).toBeNull();
    });

    it('goes back where nobody is here, and asks for an account', async () => {
      const hook = await early();
      act(() => {
        setSessionPresence('absent');
      });
      await waitFor(() => {
        expect(signUpRequest()?.action).toMatchObject({ kind: 'follow_user', handle: HANDLE });
      });
      expect(dataOf(hook.result.current).profile.viewer.following).toBe(false);
      expect(requestsTo(FOLLOW_PATH, 'POST')).toHaveLength(0);
    });
  });

  it('the lists are fetched only when opened and signed in', async () => {
    stub.use(
      profileRoutes([
        { method: 'GET', path: FOLLOWERS_PATH, reply: json(200, FOLLOWERS_PAGE) },
        { method: 'GET', path: FOLLOWING_PATH, reply: json(200, { items: [], nextCursor: null }) },
      ]),
    );
    const hook = await mount();
    expect(requestsTo(FOLLOWERS_PATH)).toEqual([]);
    expect(requestsTo(FOLLOWING_PATH)).toEqual([]);

    act(() => {
      dataOf(hook.result.current).onOpenFollowers?.();
    });
    await settle();
    expect(requestsTo(FOLLOWERS_PATH).map((request) => request.query)).toEqual([
      { limit: String(FOLLOW_PAGE_SIZE) },
    ]);
    expect(FOLLOW_PAGE_SIZE).toBe(50);
    const list = dataOf(hook.result.current).followList;
    expect(list?.which).toBe('followers');
    expect(list?.capped).toBe(false);
    expect(list?.list.status).toBe('end');
    expect(list?.list.items).toEqual([
      {
        kind: 'user',
        entry: expect.objectContaining({ user: fixtureUser(), href: '/u/test_ames' }),
      },
    ]);
    expect(requestsTo(FOLLOWING_PATH)).toEqual([]);

    act(() => {
      dataOf(hook.result.current).followList?.onClose();
    });
    expect(dataOf(hook.result.current).followList).toBeNull();

    act(() => {
      dataOf(hook.result.current).onOpenFollowing?.();
    });
    await settle();
    expect(requestsTo(FOLLOWING_PATH)).toHaveLength(1);
    expect(dataOf(hook.result.current).followList).toMatchObject({
      which: 'following',
      list: { items: [], status: 'end' },
    });
  });

  it('a visitor gets no lists, and Follow sends nothing', async () => {
    stub.use(profileRoutes());
    const hook = await mount({ signedIn: false });
    const data = dataOf(hook.result.current);
    expect(data.onOpenFollowers).toBeNull();
    expect(data.onOpenFollowing).toBeNull();
    expect(data.followList).toBeNull();
    act(() => {
      data.onToggleFollow?.();
    });
    expect(requestsTo(FOLLOW_PATH, 'POST')).toEqual([]);
    expect(data.menu.onBlock).toBeNull();
    expect(data.menu.onShare).not.toBeNull();
    expect(requestsTo(FOLLOWERS_PATH)).toEqual([]);
    expect(requestsTo(FOLLOWING_PATH)).toEqual([]);
  });

  it("sharing prepares the user's link", async () => {
    stub.use(profileRoutes());
    const hook = await mount();
    act(() => {
      dataOf(hook.result.current).share();
    });
    await settle();
    const prepared = shareFake.calls.filter((call) => call.op === 'prepare');
    expect(prepared).toHaveLength(1);
    expect(prepared[0]?.kind).toBe('link');
    expect(prepared[0]?.url.endsWith('/u/test_bell')).toBe(true);
    expect(dataOf(hook.result.current).shareMenu.open).toBe(true);
  });

  it("one's own profile offers editing and no follow", async () => {
    stub.use([{ method: 'GET', path: PROFILE_PATH, reply: json(200, { ...BELL, isSelf: true }) }]);
    const hook = await mount();
    const data = dataOf(hook.result.current);
    expect(data.editHref).toBe('/settings/profile');
    expect(data.onToggleFollow).toBeNull();
    expect(data.menu.onBlock).toBeNull();
  });

  describe('Message', () => {
    const MESSAGEABLE: UserProfile = { ...BELL, canMessage: true };

    function messageRoutes(extra: readonly StubRoute[] = []): StubRoute[] {
      return [
        ...extra,
        {
          method: 'GET',
          path: LOOKUP_PATH,
          reply: json(200, { conversation: null, startMode: 'request' }),
        },
      ];
    }

    it('links to the new pair and remembers the recipient when canMessage is true', async () => {
      stub.use(
        messageRoutes([{ method: 'GET', path: PROFILE_PATH, reply: json(200, MESSAGEABLE) }]),
      );
      const hook = await mount();
      expect(dataOf(hook.result.current).messageHref).toBe(`/chats/dm/to-${FIXTURE_BELL_ID}`);
      expect(requestsTo(LOOKUP_PATH)).toHaveLength(1);
      expect(recipientFor(FIXTURE_BELL_ID)?.handle).toBe(HANDLE);
    });

    it('null and no lookup when canMessage is false', async () => {
      stub.use(profileRoutes());
      const hook = await mount();
      expect(dataOf(hook.result.current).messageHref).toBeNull();
      expect(requestsTo(LOOKUP_PATH)).toEqual([]);
    });

    it('messageHref is null after the viewer blocks this user', async () => {
      stub.use(
        messageRoutes([
          { method: 'POST', path: BLOCK_PATH, reply: json(200, { blocked: true }) },
          {
            method: 'GET',
            path: PROFILE_PATH,
            reply: (_request, index) =>
              index === 0 ? json(200, MESSAGEABLE) : apiError(404, 'not_found'),
          },
        ]),
      );
      const hook = await mount();
      expect(dataOf(hook.result.current).messageHref).toBe(`/chats/dm/to-${FIXTURE_BELL_ID}`);
      act(() => {
        dataOf(hook.result.current).menu.onBlock?.();
      });
      act(() => {
        dataOf(hook.result.current).block.onConfirm();
      });
      await settle();
      const data = dataOf(hook.result.current);
      expect(data.blockedByViewer).toBe(true);
      expect(data.messageHref).toBeNull();
      // The block asks every active query again once; after it the lookup is never enabled, so a
      // later refresh of every query asks nothing more of it.
      const asked = requestsTo(LOOKUP_PATH).length;
      await act(async () => {
        await queryClient.get().invalidateQueries();
      });
      await settle();
      expect(requestsTo(LOOKUP_PATH)).toHaveLength(asked);
      expect(dataOf(hook.result.current).messageHref).toBeNull();
    });

    it('the share menu offers Send in a message with the profile when signed in', async () => {
      stub.use(profileRoutes());
      const hook = await mount();
      act(() => {
        dataOf(hook.result.current).share();
      });
      await settle();
      const { shareMenu } = dataOf(hook.result.current);
      expect(shareMenu.open).toBe(true);
      expect(shareMenu.extraItems.map((item) => item.id)).toEqual(['sendInMessage']);
      act(() => {
        dataOf(hook.result.current).shareMenu.extraItems[0]?.onSelect();
      });
      expect(peekPendingShare()).toMatchObject({
        type: 'user',
        user: { id: FIXTURE_BELL_ID, handle: HANDLE },
      });
      expect(routerCalls.at(-1)).toMatchObject({ path: '/chats?share=1' });
      expect(dataOf(hook.result.current).shareMenu.open).toBe(false);
    });

    it('pressed before it is known who is here, the menu waits and then offers it', async () => {
      stub.use(profileRoutes());
      setSharesOpen(null);
      const hook = await mount({ signedIn: false });
      act(() => {
        dataOf(hook.result.current).share();
      });
      await settle();
      expect(dataOf(hook.result.current).shareMenu.open).toBe(false);
      act(() => {
        setSharesOpen(true);
      });
      await settle();
      const { shareMenu } = dataOf(hook.result.current);
      expect(shareMenu.open).toBe(true);
      expect(shareMenu.extraItems.map((item) => item.id)).toEqual(['sendInMessage']);
    });

    it('logged out, no Send in a message', async () => {
      stub.use(profileRoutes());
      const hook = await mount({ signedIn: false });
      expect(dataOf(hook.result.current).messageHref).toBeNull();
      act(() => {
        dataOf(hook.result.current).share();
      });
      await settle();
      expect(dataOf(hook.result.current).shareMenu.open).toBe(true);
      expect(dataOf(hook.result.current).shareMenu.extraItems).toEqual([]);
    });
  });
});

/** The user page's own data for this profile (E-WEB-17). */
function userPage(profile: UserProfile, handle = profile.handle): PublicPageData {
  return { v: 1, route: 'user', params: { handle }, mode: 'initial', data: profile };
}

function nextOf(href: string): string | null {
  return new URL(href, 'http://app.test').searchParams.get('next');
}

function heroRemovals(): number {
  return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
}

describe('useUserProfileViewModel on a public page', () => {
  it('initial data renders ready with no request on mount', async () => {
    page.answer = userPage(BELL);
    stub.use(profileRoutes());
    const hook = await mount();
    expect(hook.result.current.status).toBe('ready');
    expect(hook.result.current.status === 'ready' && hook.result.current.refreshing).toBe(false);
    expect(dataOf(hook.result.current).profile).toEqual(BELL);
    expect(stub.requests.filter(({ path }) => path.startsWith(PROFILE_PATH))).toEqual([]);
    hook.rerender();
    await settle();
    expect(requestsTo(PROFILE_PATH)).toEqual([]);
  });

  it('initialDataUpdatedAt is the load time', async () => {
    const loadedAt = Date.parse('2026-03-02T15:04:05.000Z');
    // The clock reads the load time as the answer is taken and has moved on by the time the query
    // is made in the same render.
    vi.setSystemTime(loadedAt);
    const clock: { restore: (() => void) | null } = { restore: null };
    page.onTake = () => {
      const spy = vi
        .spyOn(Date, 'now')
        .mockImplementationOnce(() => loadedAt)
        .mockImplementation(() => loadedAt + 90_000);
      clock.restore = () => {
        spy.mockRestore();
      };
    };
    page.answer = userPage(BELL);
    stub.use(profileRoutes());
    const hook = renderHookWithClient(() => useUserProfileViewModel({ handle: HANDLE }));
    expect(clock.restore).not.toBeNull();
    clock.restore?.();
    await settle();
    expect(hook.result.current.status).toBe('ready');
    const state = queryClient.get().getQueryState(getGetUserQueryKey(HANDLE));
    expect(state?.dataUpdatedAt).toBe(loadedAt);
    expect(requestsTo(PROFILE_PATH)).toEqual([]);
  });

  it('without an answer the profile loads as before', async () => {
    stub.use(profileRoutes());
    const hook = renderHookWithClient(() => useUserProfileViewModel({ handle: HANDLE }));
    expect(hook.result.current.status).toBe('loading');
    await settle();
    expect(requestsTo(PROFILE_PATH)).toHaveLength(1);
    expect(dataOf(hook.result.current).profile).toEqual(BELL);
    expect(heroRemovals()).toBe(0);
  });

  it('an answer for another handle is ignored', async () => {
    page.answer = userPage({ ...BELL, handle: 'test_cruz' });
    stub.use(profileRoutes());
    const hook = renderHookWithClient(() => useUserProfileViewModel({ handle: HANDLE }));
    expect(hook.result.current.status).toBe('loading');
    await settle();
    expect(requestsTo(PROFILE_PATH)).toHaveLength(1);
    expect(dataOf(hook.result.current).profile.handle).toBe(HANDLE);
  });

  it('logged out: Follow and Message ask in place, lists are not openable', async () => {
    setViewerPresence('signedOut');
    stub.use(profileRoutes());
    const hook = await mount({ signedIn: false });
    const data = dataOf(hook.result.current);
    expect(data.onToggleFollow).not.toBeNull();
    expect(data.onOpenFollowers).toBeNull();
    expect(data.onOpenFollowing).toBeNull();
    expect(data.messageHref).toBeNull();
    expect(data.followList).toBeNull();
    act(() => {
      data.onToggleFollow?.();
    });
    // The prompt opens over the page, about this account: nothing is sent, kept or navigated to.
    const subject = {
      kind: 'person',
      title: BELL.name,
      detail: `@${HANDLE}`,
      image: BELL.avatar === null ? null : { key: BELL.avatar.key, url: BELL.avatar.url },
    };
    expect(signUpRequest()?.action).toMatchObject({ kind: 'follow_user', handle: HANDLE });
    expect(signUpRequest()?.subject).toEqual(subject);
    act(() => {
      data.onAskToMessage?.();
    });
    expect(signUpRequest()?.action).toMatchObject({ kind: 'message', handle: HANDLE });
    expect(signUpRequest()?.subject).toEqual(subject);
    expect(routerCalls).toEqual([]);
    expect(takePendingAction()).toBeNull();
    expect(requestsTo(FOLLOW_PATH, 'POST')).toEqual([]);
    resetSignUpRequest();
  });

  it("logged out: I'll help asks in place and names who is helped", async () => {
    setViewerPresence('signedOut');
    const reply = json(200, { ...BELL, help: { offered: false } });
    stub.use(profileRoutes([{ method: 'GET', path: PROFILE_PATH, reply }]));
    const hook = await mount({ signedIn: false });
    const { help } = dataOf(hook.result.current);
    expect(help).not.toBeNull();
    act(() => {
      help?.onToggle();
    });
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'help', userId: BELL.id, handle: HANDLE },
      subject: { title: BELL.name },
    });
    expect(routerCalls).toEqual([]);
    expect(stub.requests.filter((request) => request.method !== 'GET')).toEqual([]);
    resetSignUpRequest();
  });

  it('publicPage set without a session on the web, null when signed in and in the phone apps', async () => {
    stub.use(profileRoutes());

    linksFake.appPromotionSupported = true;
    setViewerPresence('signedOut');
    const web = await mount({ signedIn: false });
    const publicPage = dataOf(web.result.current).publicPage;
    expect(publicPage).not.toBeNull();
    expect(nextOf(publicPage?.signUpHref ?? '')).toBe(`/u/${HANDLE}`);
    web.unmount();

    setViewerPresence('signedIn');
    const signedIn = await mount();
    expect(dataOf(signedIn.result.current).publicPage).toBeNull();
    signedIn.unmount();

    linksFake.appPromotionSupported = false;
    setViewerPresence('signedOut');
    const phone = await mount({ signedIn: false });
    expect(dataOf(phone.result.current).publicPage).toBeNull();
  });

  it("a signed-in visitor's hero is removed once on the first ready render", async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    page.answer = userPage(BELL);
    stub.use(profileRoutes());
    writeMeToCache(queryClient.get(), fixtureMe());
    const hook = renderHookWithClient(() => useUserProfileViewModel({ handle: HANDLE }));
    // The hero stays until the grid's first page makes the screen ready.
    if (hook.result.current.status !== 'ready') expect(heroRemovals()).toBe(0);
    await settle();
    expect(hook.result.current.status).toBe('ready');
    expect(heroRemovals()).toBe(1);
    hook.rerender();
    await settle();
    expect(heroRemovals()).toBe(1);
  });

  it('no hero removal from the hook for a visitor with no session', async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedOut');
    page.answer = userPage(BELL);
    stub.use(profileRoutes());
    const hook = await mount({ signedIn: false });
    expect(dataOf(hook.result.current).publicPage).not.toBeNull();
    expect(heroRemovals()).toBe(0);
  });
});

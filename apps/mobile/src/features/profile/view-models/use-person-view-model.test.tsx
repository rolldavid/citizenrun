import type { Page, PersonDetail, PostView, PublicPageData } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { takePendingAction } from '@/lib/pending-action';
import { resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import type * as PublicPageDataModule from '@/lib/public-page-data';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { peekPendingShare, resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { resetViewerPresenceForTests, setViewerPresence } from '@/lib/viewer';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply, StubRoute } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { shareFake } from '@/test/platform/share';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';
import { openSharing, takeShared } from '@/test/shares';

import { personClaimed, personOfficeholder, personUnclaimed } from './person.fixtures';
import type { PersonReadyData, PersonViewModel } from './person.types';
import { usePersonViewModel } from './use-person-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The page's inlined data, as a test scripts it; the slug check is the screen's own.
const page = vi.hoisted((): { answer: PublicPageData | null } => ({ answer: null }));
vi.mock('@/lib/public-page-data', async (importOriginal) => ({
  ...(await importOriginal<typeof PublicPageDataModule>()),
  takePublicPageData: (route: string): PublicPageData | null =>
    page.answer !== null && page.answer.route === route ? page.answer : null,
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The page reads the Funding section through the funding feature's index, which also exports its
// screens. react-native-safe-area-context 5.11.1 names its CommonJS build as `main`, which loads the
// phone's React Native; the module build is the one that runs on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 does the same; its module build is the one that runs on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides; nothing here
// draws an asset.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

function readyOf(vm: PersonViewModel): PersonReadyData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const CAROL: PersonDetail = readyOf(personOfficeholder).person;
const SLUG = CAROL.slug;
const OFFICE_SLUG = 'county-treasurer-wren';
const OFFICE_PATH = `/v1/offices/${OFFICE_SLUG}`;

function personRoute(slug: string, reply: StubReply): StubRoute {
  return { method: 'GET', path: `/v1/people/${slug}`, reply };
}

/** E-OFF-01 for the current seat's office. The page reads `partisan` and nothing else of it. */
function officeRoute(reply: StubReply): StubRoute {
  return { method: 'GET', path: OFFICE_PATH, reply };
}

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  page.answer = null;
  resetViewerPresenceForTests();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetShareHandoff();
});

const POSTS_PATH = `/v1/people/${CAROL.id}/posts`;
const TAGGED = fixturePost({ id: '01890000-0000-7000-8000-000000009401' });
const PROCESSING = fixturePost({
  id: '01890000-0000-7000-8000-000000009402',
  status: 'processing',
  media: [],
});
const POSTS_PAGE: Page<PostView> = { items: [TAGGED, PROCESSING], nextCursor: null };

function postsRoute(reply: StubReply): StubRoute {
  return { method: 'GET', path: POSTS_PATH, reply };
}

function requests(path: string) {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
}

/** Every request for an office, whichever office it names. */
function officeRequests() {
  return stub.requests.filter((request) => request.path.startsWith('/v1/offices/'));
}

async function loaded(slug: string = SLUG) {
  const hook = renderHookWithClient(() => usePersonViewModel(slug));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

describe('usePersonViewModel', () => {
  it('loads and looks up the current office', async () => {
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(json(200, { partisan: true }))]);
    const hook = renderHookWithClient(() => usePersonViewModel(SLUG));
    expect(hook.result.current).toEqual({ status: 'loading' });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    // The page is ready before the office answers, with no party, and gains it when it does.
    await waitFor(() => {
      expect(readyOf(hook.result.current).showParty).toBe(true);
    });
    const data = readyOf(hook.result.current);
    expect(data.person).toEqual(CAROL);
    expect(data.seats.map((each) => each.officeHref)).toEqual([
      '/office/county-treasurer-wren',
      '/office/deputy-treasurer-wren',
    ]);
    expect(requests(`/v1/people/${SLUG}`)).toHaveLength(1);
    expect(requests(OFFICE_PATH)).toHaveLength(1);
    expect(officeRequests()).toHaveLength(1);
    expect(routerCalls).toEqual([]);
  });

  it('the party stays off while the office has not answered', async () => {
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute({ kind: 'hang' })]);
    const hook = await loaded();
    expect(requests(OFFICE_PATH)).toHaveLength(1);
    expect(readyOf(hook.result.current).showParty).toBe(false);
  });

  it('a nonpartisan office shows no party', async () => {
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(json(200, { partisan: false }))]);
    const hook = await loaded();
    await waitFor(() => {
      expect(hook.client.isFetching()).toBe(0);
    });
    expect(requests(OFFICE_PATH)).toHaveLength(1);
    expect(readyOf(hook.result.current).showParty).toBe(false);
  });

  it('no lookup without a current seat', async () => {
    const past = CAROL.seats.map((seat) => ({ ...seat, until: '2018-12-31', current: false }));
    stub.use([personRoute(SLUG, json(200, { ...CAROL, seats: past }))]);
    const hook = await loaded();
    await waitFor(() => {
      expect(hook.client.isFetching()).toBe(0);
    });
    expect(officeRequests()).toEqual([]);
    expect(readyOf(hook.result.current).showParty).toBe(false);
    // A refresh reads the person again and still asks for no office.
    act(() => {
      readyOf(hook.result.current).onRefresh();
    });
    await waitFor(() => {
      expect(requests(`/v1/people/${SLUG}`)).toHaveLength(2);
    });
    await waitFor(() => {
      expect(hook.client.isFetching()).toBe(0);
    });
    expect(officeRequests()).toEqual([]);
  });

  it('a failed lookup leaves the tag off', async () => {
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(apiError(500, 'internal'))]);
    const hook = await loaded();
    await waitFor(() => {
      expect(hook.client.isFetching()).toBe(0);
    });
    expect(requests(OFFICE_PATH)).toHaveLength(1);
    expect(hook.result.current.status).toBe('ready');
    expect(readyOf(hook.result.current).showParty).toBe(false);
  });

  it('not found', async () => {
    stub.use([personRoute(SLUG, apiError(404, 'not_found'))]);
    const hook = renderHookWithClient(() => usePersonViewModel(SLUG));
    await waitFor(() => {
      expect(hook.result.current.status).toBe('error');
    });
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    expect(officeRequests()).toEqual([]);
    expect(routerCalls).toEqual([]);
  });

  it('a merged person moves the route', async () => {
    stub.use([
      personRoute('old-name', json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
    ]);
    const hook = await loaded('old-name');
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/c/carol-wynn' }]);
    });
    // Nothing the page draws again moves the route a second time.
    await waitFor(() => {
      expect(readyOf(hook.result.current).showParty).toBe(true);
    });
    hook.rerender();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/c/carol-wynn' }]);
  });

  it('refresh reads the person and the office again', async () => {
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(json(200, { partisan: true }))]);
    const hook = await loaded();
    await waitFor(() => {
      expect(readyOf(hook.result.current).showParty).toBe(true);
    });
    act(() => {
      readyOf(hook.result.current).onRefresh();
    });
    await waitFor(() => {
      expect(requests(`/v1/people/${SLUG}`)).toHaveLength(2);
      expect(requests(OFFICE_PATH)).toHaveLength(2);
    });
  });

  it('the website opens through the links module', async () => {
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(json(200, { partisan: true }))]);
    const hook = await loaded();
    readyOf(hook.result.current).links.website?.();
    expect(linksFake.calls).toEqual([{ op: 'openExternal', url: 'https://carolwynn.example' }]);
  });

  it('Funding stays off and unread while the switch is off', async () => {
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(json(200, { partisan: true }))]);
    const hook = await loaded();
    await waitFor(() => {
      expect(hook.client.isFetching()).toBe(0);
    });
    expect(readyOf(hook.result.current).funding).toBeNull();
    expect(readyOf(hook.result.current).soliciting).toBe(false);
    expect(stub.requests.some((request) => request.path.endsWith('/money'))).toBe(false);
  });

  it("the Funding section is drawn inline as the person's own when the person has Funding", async () => {
    const withFunding: PersonDetail = { ...CAROL, funding: { cycle: 2026 } };
    stub.use([
      personRoute(SLUG, json(200, withFunding)),
      officeRoute(json(200, { partisan: true })),
    ]);
    const hook = await loaded();
    // The section is the person's own: the funding feature, which the page loads on demand, reads
    // it (E-FND-01) where it draws it, and draws nothing after a 404 (use-funding-section.test.tsx).
    expect(readyOf(hook.result.current).funding).toEqual({
      href: '/c/carol-wynn/funding',
      section: { personId: CAROL.id },
    });
    expect(readyOf(hook.result.current).soliciting).toBe(false);
    expect(stub.requests.some((request) => request.path.endsWith('/money'))).toBe(false);
  });

  it('tagged posts fill the grid', async () => {
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    await waitFor(() => {
      expect(readyOf(hook.result.current).posts).not.toBeNull();
    });
    expect(requests(POSTS_PATH).map((request) => request.query)).toEqual([{ limit: '24' }]);
    expect(readyOf(hook.result.current).posts).toMatchObject({
      items: [{ post: TAGGED, href: `/p/${TAGGED.id}` }],
      status: 'end',
    });
  });

  it('the page does not wait for its posts', async () => {
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute({ kind: 'hang' }),
    ]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).posts).toBeNull();
  });

  it('a signed-in viewer can report the profile', async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    const { menu } = readyOf(hook.result.current);
    expect(menu.onShare).not.toBeNull();
    act(() => {
      menu.onReport?.();
    });
    expect(readyOf(hook.result.current).report.target).toEqual({ type: 'person', id: CAROL.id });
    act(() => {
      menu.onReportDiscussion?.();
    });
    expect(readyOf(hook.result.current).report.target).toEqual({
      type: 'person_discussion',
      id: CAROL.id,
    });
  });

  it('a visitor can only share', async () => {
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    const { menu } = readyOf(hook.result.current);
    expect(menu.onShare).not.toBeNull();
    expect(menu.onReport).toBeNull();
    expect(menu.onReportDiscussion).toBeNull();
  });

  it('a person cannot be blocked', async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).menu.onBlock).toBeNull();
    expect(readyOf(hook.result.current).block.target).toBeNull();
  });

  it("sharing prepares the person's link", async () => {
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    const prepared = shareFake.calls.filter((call) => call.op === 'prepare');
    expect(prepared.map((call) => call.url.endsWith('/c/carol-wynn'))).toEqual([true]);
  });

  it('messageHref is null', async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).messageHref).toBeNull();
    expect(stub.requests.filter((request) => request.path.startsWith('/v1/conversations'))).toEqual(
      [],
    );
  });

  it('while sharing is open the window takes the person to a message too', async () => {
    openSharing();
    writeMeToCache(queryClient.get(), fixtureMe());
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    expect(takeShared()).toMatchObject({
      type: 'person',
      key: CAROL.id,
      message: { type: 'person', person: { id: CAROL.id } },
    });
  });

  it('the share menu offers Send in a message with the person', async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    expect(readyOf(hook.result.current).shareMenu.extraItems.map((item) => item.id)).toEqual([
      'sendInMessage',
    ]);
    act(() => {
      readyOf(hook.result.current).shareMenu.extraItems[0]?.onSelect();
    });
    expect(peekPendingShare()).toMatchObject({
      type: 'person',
      person: { id: CAROL.id, slug: CAROL.slug },
    });
    expect(routerCalls.at(-1)).toMatchObject({ path: '/chats?share=1' });
  });

  it('a visitor is offered no Send in a message', async () => {
    stub.use([
      personRoute(SLUG, json(200, CAROL)),
      officeRoute(json(200, { partisan: true })),
      postsRoute(json(200, POSTS_PAGE)),
    ]);
    const hook = await loaded();
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    expect(readyOf(hook.result.current).shareMenu.extraItems).toEqual([]);
  });
});

/** The person as the page inlines it: every key but the one that holds user content. */
function personPage(person: PersonDetail): PublicPageData {
  const { claimedBy: _owner, ...data } = person;
  return { v: 1, route: 'person', params: { slug: person.slug }, mode: 'placeholder', data };
}

const HANG: StubReply = { kind: 'hang' };

function nextOf(href: string): string | null {
  return new URL(href, 'http://app.test').searchParams.get('next');
}

function heroRemovals(): number {
  return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
}

describe('usePersonViewModel on a public page', () => {
  it('renders ready from the page data before the API answers', async () => {
    page.answer = personPage(CAROL);
    stub.use([personRoute(SLUG, HANG), officeRoute(HANG), postsRoute(HANG)]);
    const hook = renderHookWithClient(() => usePersonViewModel(SLUG));
    const first = hook.result.current;
    expect(first.status).toBe('ready');
    expect(first.status === 'ready' && first.refreshing).toBe(true);
    expect(readyOf(first).person.name).toBe(CAROL.name);
    await waitFor(() => {
      expect(requests(`/v1/people/${SLUG}`)).toHaveLength(1);
    });
    expect(hook.result.current.status === 'ready' && hook.result.current.refreshing).toBe(true);
  });

  it('a claimed person waits for the request: the page data leaves the owner out', async () => {
    const dana = readyOf(personClaimed).person;
    const danaPosts = `/v1/people/${dana.id}/posts`;
    page.answer = personPage(dana);
    stub.use([personRoute(dana.slug, HANG), { method: 'GET', path: danaPosts, reply: HANG }]);
    const hook = renderHookWithClient(() => usePersonViewModel(dana.slug));
    expect(hook.result.current).toEqual({ status: 'loading' });
    // The posts are asked for with the person, not after.
    await waitFor(() => {
      expect(requests(`/v1/people/${dana.slug}`)).toHaveLength(1);
      expect(requests(danaPosts)).toHaveLength(1);
    });
    expect(hook.result.current).toEqual({ status: 'loading' });
  });

  it('publicPage set without a session on the web, null when signed in and in the phone apps', async () => {
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(HANG), postsRoute(HANG)]);

    linksFake.appPromotionSupported = true;
    setViewerPresence('signedOut');
    const web = await loaded();
    const publicPage = readyOf(web.result.current).publicPage;
    expect(publicPage).not.toBeNull();
    expect(nextOf(publicPage?.signUpHref ?? '')).toBe(`/c/${SLUG}`);
    web.unmount();

    setViewerPresence('signedIn');
    const signedIn = await loaded();
    expect(readyOf(signedIn.result.current).publicPage).toBeNull();
    signedIn.unmount();

    linksFake.appPromotionSupported = false;
    setViewerPresence('signedOut');
    const phone = await loaded();
    expect(readyOf(phone.result.current).publicPage).toBeNull();
  });

  it('publicPage is set while presence is unknown, null once signed in', async () => {
    linksFake.appPromotionSupported = true;
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(HANG), postsRoute(HANG)]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).publicPage).not.toBeNull();
    act(() => {
      setViewerPresence('signedIn');
    });
    expect(readyOf(hook.result.current).publicPage).toBeNull();
  });

  it("without a session Follow, Message and I'll help ask in place, and claim leads to sign-in", async () => {
    const carol = readyOf(personUnclaimed).person;
    const dana = readyOf(personClaimed).person;
    setSessionPresence('absent');
    expect(dana.help).not.toBeNull();
    stub.use([
      personRoute(carol.slug, json(200, carol)),
      personRoute(dana.slug, json(200, dana)),
      officeRoute(HANG),
      postsRoute(HANG),
    ]);

    const unclaimed = await loaded(carol.slug);
    const { onToggleFollow, claim } = readyOf(unclaimed.result.current);
    expect(onToggleFollow).not.toBeNull();
    expect(claim).not.toBeNull();
    act(() => {
      onToggleFollow?.();
    });
    // The prompt opens over the page, about this person and the office they run for.
    const office = carol.candidacies[0]?.office;
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'follow_person', personId: carol.id, slug: carol.slug },
      subject: {
        kind: 'person',
        title: carol.name,
        detail: `${office?.title ?? ''}, ${office?.jurisdictionName ?? ''}`,
        image: null,
      },
    });
    expect(routerCalls).toEqual([]);
    expect(takePendingAction()).toBeNull();
    // Nobody has claimed the page: there is no one to write to.
    expect(readyOf(unclaimed.result.current).onAskToMessage).toBeNull();
    act(() => {
      claim?.onOpen();
    });
    act(() => {
      claim?.onClaim({ website: 'https://example.test', senderEmail: 'a@example.test' });
    });
    unclaimed.unmount();

    const claimed = await loaded(dana.slug);
    const { help, onAskToMessage } = readyOf(claimed.result.current);
    act(() => {
      onAskToMessage?.();
    });
    expect(signUpRequest()?.action).toEqual({
      kind: 'message',
      userId: dana.claimedBy?.id,
      handle: dana.claimedBy?.handle,
    });
    expect(signUpRequest()?.subject?.title).toBe(dana.name);
    resetSignUpRequest();
    expect(help).not.toBeNull();
    act(() => {
      help?.onToggle();
    });
    expect(signUpRequest()?.action).toEqual({
      kind: 'help',
      userId: dana.claimedBy?.id,
      handle: dana.claimedBy?.handle,
    });
    expect(signUpRequest()?.subject?.title).toBe(dana.name);

    expect(routerCalls.map((call) => call.op)).toEqual(['push', 'push']);
    expect(routerCalls.map((call) => nextOf(call.path ?? ''))).toEqual([
      `/c/${carol.slug}`,
      `/c/${carol.slug}`,
    ]);
    expect(stub.requests.filter((request) => request.method !== 'GET')).toEqual([]);
  });

  it('a press on claim before it is known who is here waits, then opens the dialog', async () => {
    const carol = readyOf(personUnclaimed).person;
    page.answer = personPage(carol);
    stub.use([personRoute(carol.slug, json(200, carol)), officeRoute(HANG), postsRoute(HANG)]);
    const hook = await loaded(carol.slug);
    act(() => {
      readyOf(hook.result.current).claim?.onOpen();
    });
    expect(readyOf(hook.result.current).claim?.dialog).toBe('closed');
    expect(routerCalls).toEqual([]);

    act(() => {
      writeMeToCache(queryClient.get(), fixtureMe());
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).claim?.dialog).toBe('form');
    });
    expect(routerCalls).toEqual([]);
    act(() => {
      readyOf(hook.result.current).claim?.onClose();
    });
    expect(readyOf(hook.result.current).claim?.dialog).toBe('closed');
  });

  it('a press on claim before it is known who is here leads to sign-in once nobody is', async () => {
    const carol = readyOf(personUnclaimed).person;
    page.answer = personPage(carol);
    stub.use([personRoute(carol.slug, json(200, carol)), officeRoute(HANG), postsRoute(HANG)]);
    const hook = await loaded(carol.slug);
    act(() => {
      readyOf(hook.result.current).claim?.onOpen();
    });
    expect(routerCalls).toEqual([]);
    act(() => {
      setSessionPresence('absent');
    });
    expect(routerCalls.map((call) => nextOf(call.path ?? ''))).toEqual([`/c/${carol.slug}`]);
    expect(readyOf(hook.result.current).claim?.dialog).toBe('closed');
  });

  it("a signed-in visitor's hero is removed once on the first ready render", async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    page.answer = personPage(CAROL);
    stub.use([personRoute(SLUG, json(200, CAROL)), officeRoute(HANG), postsRoute(HANG)]);
    const hook = renderHookWithClient(() => usePersonViewModel(SLUG));
    expect(hook.result.current.status).toBe('ready');
    expect(heroRemovals()).toBe(1);

    hook.rerender();
    await waitFor(() => {
      expect(hook.result.current.status === 'ready' && hook.result.current.refreshing).toBe(false);
    });
    expect(heroRemovals()).toBe(1);
  });

  it('no hero removal from the hook for a visitor with no session', () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedOut');
    page.answer = personPage(CAROL);
    stub.use([personRoute(SLUG, HANG), officeRoute(HANG), postsRoute(HANG)]);
    const hook = renderHookWithClient(() => usePersonViewModel(SLUG));
    expect(readyOf(hook.result.current).publicPage).not.toBeNull();
    expect(heroRemovals()).toBe(0);
  });
});

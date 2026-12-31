import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, screen } from '@testing-library/react';
import { cloneElement, createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadSealedParts } from '@/features/sealed';
import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { showPrivateChats } from '@/lib/protected-chats';
import { endSession, readSessionPersonWith } from '@/lib/session-generation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { privateChat, privateChats, privateText } from '@/test/private-chats';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';

import { loadChatParts, loadInboxParts } from '../components/ready-parts';

import { MessagesLayout } from '../screens/messages-layout';
import { loadSealedScreens } from '../screens/sealed-screens';
import { ThreadScreen } from '../screens/thread-screen';

type Handed = {
  data?: readonly unknown[] | null;
  renderItem?: (info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};
// jsdom lays nothing out, so the library draws no item there.
vi.mock('@shopify/flash-list', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  FlashList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }: Handed) =>
    createElement(
      'div',
      null,
      ListHeaderComponent,
      (data ?? []).map((item, index) =>
        createElement('div', { key: index }, renderItem?.({ item, index, target: 'Cell' })),
      ),
      ListFooterComponent,
    ),
}));
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    Link: (props: { href: string; children: ReactElement }): ReactElement =>
      cloneElement(props.children, { href: props.href, role: 'link' } as Record<string, unknown>),
  };
});
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-image', () => ({ Image: (): ReactElement => <div /> }));

const CHAT = '01890000-0000-7000-8000-000000006701';
const ID = '01890000-0000-7000-8000-000000006702';
const DANA = fixtureUser({
  id: '01890000-0000-7000-8000-000000006703',
  handle: 'dana.okafor',
  name: 'Dana Okafor',
});
const STRANGER = '01890000-0000-7000-8000-000000006704';
const TEXT = '01890000-0000-7000-8000-000000006705';
const WORDS = 'For Dana alone';

const known = privateChat({ chat: CHAT, conversation: ID, other: DANA.id });

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  });
}
async function open(chats: ReturnType<typeof privateChats>): Promise<void> {
  act(() => {
    showPrivateChats({ status: 'open', open: chats });
  });
  setRoute(`/chats/dm/${ID}`);
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <MessagesLayout>
        <ThreadScreen routeId={ID} />
      </MessagesLayout>
    </QueryClientProvider>,
  );
  await settle();
}
const text = (): string => document.body.textContent;
const held = () =>
  privateChats(fixtureMe().id, {
    chats: [known],
    lines: [privateText({ message: TEXT, body: WORDS })],
  });
/** The device has given the chat to somebody else. */
function handOver(chats: ReturnType<typeof privateChats>): void {
  chats.now.chats = [{ ...known, conversation: null, other: STRANGER }];
}

beforeAll(async () => {
  await Promise.all([loadChatParts(), loadInboxParts(), loadSealedParts(), loadSealedScreens()]);
}, 60_000);
beforeEach(() => {
  installApiStub([
    {
      method: 'GET',
      path: `/v1/conversations/${ID}`,
      reply: json(200, {
        id: ID,
        other: DANA,
        state: 'active',
        muted: false,
        unread: false,
        lastReadId: null,
        otherLastReadId: null,
        canSend: true,
        requestMessagesLeft: null,
        linksClickable: true,
        unverifiedCandidate: false,
        lastMessage: null,
        createdAt: '2026-11-16T11:00:00.000Z',
      }),
    },
    {
      method: 'GET',
      path: '/v1/chats',
      reply: json(200, {
        threads: [],
        nextCursor: null,
        asOf: '2026-11-16T12:00:00.000Z',
        headChanged: false,
        addedByFollowsAt: null,
        joinsOpen: true,
        refreshSeconds: 60,
      }),
    },
  ]);
  configureTestApiClient();
  readSessionPersonWith(() => ({ id: fixtureMe().id, signedInAt: '2026-11-16T12:00:00.000Z' }));
  markNavigationReady();
  const me = fixtureMe();
  writeMeToCache(queryClient.get(), {
    ...me,
    flags: { ...me.flags, protectedChats: { enabled: true, message: null } },
  });
});
afterEach(() => {
  cleanup();
  act(() => {
    endSession();
  });
  readSessionPersonWith(() => null);
  queryClientFake.reset();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

describe.each([
  ['on a phone', [390, 844], false],
  ['on a desktop, beside the list', [1440, 900], true],
] as const)('a chat that is with somebody else by now, %s', (_where, [width, height], isBeside) => {
  beforeEach(() => {
    setViewport(width, height);
  });

  it('shows nothing of it at the opening', async () => {
    const chats = held();
    // The list was read a moment earlier.
    chats.chats.list.mockResolvedValueOnce(await chats.chats.list());
    handOver(chats);
    await open(chats);
    expect(screen.queryAllByTestId('messages.list-pane')).toHaveLength(isBeside ? 1 : 0);
    expect(text()).not.toContain(WORDS);
    expect(chats.chats.thread).toHaveBeenCalled();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
  });

  it('takes the lines away while it is open', async () => {
    const chats = held();
    await open(chats);
    expect(text()).toContain(WORDS);
    handOver(chats);
    act(() => {
      chats.tell();
    });
    await settle();
    expect(text()).not.toContain(WORDS);
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
  });

  it('takes the lines away after a return from the background', async () => {
    const chats = held();
    await open(chats);
    expect(text()).toContain(WORDS);
    act(() => {
      queryClientFake.setFocused(false);
    });
    handOver(chats);
    await settle();
    act(() => {
      queryClientFake.setFocused(true);
    });
    await settle();
    expect(text()).not.toContain(WORDS);
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
  });
});

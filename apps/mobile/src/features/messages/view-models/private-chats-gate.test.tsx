import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { cloneElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { loadSealedParts } from '@/features/sealed';
import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { showPrivateChats } from '@/lib/protected-chats';
import type { PrivateChats } from '@/lib/protected-chats';
import { endSession, readSessionPersonWith } from '@/lib/session-generation';
import { rememberRecipient } from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { authFake } from '@/test/platform/auth';
import { privateCoreFake } from '@/test/platform/private-core';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';

import { loadChatParts, loadInboxParts } from '../components/ready-parts';

import { LiveInbox } from '../screens/live-chats';
import { ThreadScreen } from '../screens/thread-screen';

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

const ID = '01890000-0000-7000-8000-0000000066a2';
const TITLE = 'Keep your private chats in this browser?';
const INBOX = { box: 'inbox', selectedId: null, selectedKind: null, share: false } as const;
const NO_CHATS = {
  threads: [],
  nextCursor: null,
  asOf: '2026-11-16T12:00:00.000Z',
  headChanged: false,
  addedByFollowsAt: null,
  joinsOpen: true,
  refreshSeconds: 60,
};
let stub: ApiStub;

async function draw(view: ReactElement): Promise<void> {
  renderWithProviders(<QueryClientProvider client={queryClient.get()}>{view}</QueryClientProvider>);
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  });
}
const text = (): string => document.body.textContent;
function asking(isWanted = false) {
  const state = { status: 'asking', isWanted, onKeep: vi.fn(), onClose: vi.fn() } as const;
  act(() => {
    showPrivateChats(state satisfies PrivateChats);
  });
  return state;
}

beforeAll(async () => {
  await Promise.all([loadChatParts(), loadInboxParts(), loadSealedParts()]);
});
beforeEach(() => {
  setViewport(390, 844);
  stub = installApiStub([]);
  configureTestApiClient();
  privateCoreFake.reset();
  authFake.reset();
  readSessionPersonWith(() => ({
    id: fixtureMe().id,
    signedInAt: '2026-11-16T12:00:00.000Z',
  }));
  markNavigationReady();
  const me = fixtureMe();
  writeMeToCache(queryClient.get(), {
    ...me,
    flags: { ...me.flags, protectedChats: { enabled: true, message: null } },
  });
});
afterEach(() => {
  act(() => {
    endSession();
  });
  vi.restoreAllMocks();
  readSessionPersonWith(() => null);
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

it('loads nothing of private chats while they are closed for a person', async () => {
  writeMeToCache(queryClient.get(), fixtureMe());
  await draw(<ThreadScreen routeId={ID} />);
  expect(privateCoreFake.opened).toEqual([]);
  expect(stub.requests.some(({ path }) => path.startsWith('/v1/chat-devices'))).toBe(false);
});

/** Me as the server says it once private chats have begun. */
function begun(isOpen: boolean, only = true): void {
  const me = fixtureMe();
  const flags = {
    ...me.flags,
    protectedChats: { enabled: isOpen, message: null },
    protectedOnly: { enabled: only, message: null },
  };
  act(() => {
    writeMeToCache(queryClient.get(), { ...me, flags });
  });
}
const PAUSED = 'Private chats are paused right now. Try again later.';
const CONVERSATION = {
  id: ID,
  other: fixtureUser({ id: '01890000-0000-7000-8000-0000000066a3', handle: 'dana.okafor' }),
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
};
const LAST = {
  id: '01890000-0000-7000-8000-0000000066a4',
  isOwn: false,
  kind: 'text',
  sharedType: null,
  preview: 'Written before',
  hidden: false,
  removed: false,
  createdAt: '2026-11-16T11:30:00.000Z',
};
function answerThread(conversation: object = CONVERSATION): void {
  stub.use([
    { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, conversation) },
    {
      method: 'GET',
      path: `/v1/conversations/${ID}/messages`,
      reply: json(200, { items: [], nextCursor: null }),
    },
    {
      method: 'GET',
      path: `/v1/conversations/with/${CONVERSATION.other.id}`,
      reply: json(200, { conversation: null, startMode: 'active' }),
    },
  ]);
}

it('draws no ordinary field once private chats have begun and are paused, also after a reload', async () => {
  begun(false);
  answerThread();
  await draw(<ThreadScreen routeId={ID} />);
  await waitFor(() => {
    expect(text()).toContain(PAUSED);
  });
  expect(screen.queryByTestId('messages.composer')).toBeNull();
  expect(stub.requests.some(({ path }) => path.startsWith('/v1/chat-'))).toBe(false);
  expect(stub.requests.some(({ path }) => path.endsWith('/messages'))).toBe(false);
});

it('takes the field away when the switch goes off while the chat is open', async () => {
  privateCoreFake.keep(fixtureMe().id);
  begun(true);
  answerThread();
  await draw(<ThreadScreen routeId={ID} />);
  await screen.findByTestId('messages.composer');
  begun(false);
  await waitFor(() => {
    expect(text()).toContain(PAUSED);
  });
  expect(screen.queryByTestId('messages.composer')).toBeNull();
  begun(true);
  expect(await screen.findByTestId('messages.composer')).toBeTruthy();
});

it('knows from this device that they had begun where the server says that there are none', async () => {
  storage.set(`privateChats:of:${fixtureMe().id}`, { until: null });
  begun(false, false);
  answerThread();
  await draw(<ThreadScreen routeId={ID} />);
  await waitFor(() => {
    expect(text()).toContain(PAUSED);
  });
  expect(screen.queryByTestId('messages.composer')).toBeNull();
});

it('opens neither an ordinary field nor kept chats for somebody who did not sign in', async () => {
  const stranger = '01890000-0000-7000-8000-0000000066b1';
  storage.set(`privateChats:of:${fixtureMe().id}`, { until: null });
  privateCoreFake.keep(stranger);
  queryClient.get().clear();
  readSessionPersonWith(() => ({ id: stranger, signedInAt: '2026-11-16T12:00:00.000Z' }));
  writeMeToCache(queryClient.get(), { ...fixtureMe(), id: stranger });
  answerThread();
  await draw(<ThreadScreen routeId={ID} />);
  await waitFor(() => {
    expect(text()).toContain(PAUSED);
  });
  expect(screen.queryByTestId('messages.composer')).toBeNull();
  expect(privateCoreFake.opened).toEqual([]);
  expect(storage.privateChatsNotes()).toEqual([{ person: fixtureMe().id, until: null }]);
});

it('opens nothing in a page that holds the scripts of a sign-in, which is loaded anew', async () => {
  privateCoreFake.keep(fixtureMe().id);
  authFake.putScripts();
  begun(true);
  answerThread();
  await draw(<ThreadScreen routeId={ID} />);
  await waitFor(() => {
    expect(authFake.calls).toEqual([{ op: 'leaveScripts' }]);
  });
  expect(privateCoreFake.opened).toEqual([]);
  expect(screen.queryByTestId('messages.composer')).toBeNull();
});

it('draws no ordinary chat before it is known who is here', async () => {
  queryClient.get().clear();
  await draw(<ThreadScreen routeId={ID} />);
  expect(screen.queryByTestId('messages.composer')).toBeNull();
  expect(stub.requests.some(({ path }) => path.startsWith('/v1/conversations'))).toBe(false);
});

it.each([
  ['a chat that is there', ID, CONVERSATION],
  ['a chat that is there and was written in', ID, { ...CONVERSATION, lastMessage: LAST }],
  ['somebody new', `to-${CONVERSATION.other.id}`, null],
])(
  'has no field with %s where private chats are not open, whatever the server allows',
  async (_name, routeId, conversation) => {
    begun(false, false);
    rememberRecipient(CONVERSATION.other);
    answerThread(conversation ?? CONVERSATION);
    await draw(<ThreadScreen routeId={routeId} />);
    await waitFor(() => {
      expect(text()).toContain('between two people are not available right now.');
    });
    expect(screen.queryAllByRole('textbox')).toEqual([]);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(stub.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  },
);

it('never draws an open chat in place of a private one that is still opening', async () => {
  showPrivateChats({ status: 'opening' });
  await draw(<ThreadScreen routeId={ID} />);
  expect(screen.queryByTestId('messages.composer')).toBeNull();
  expect(stub.requests.some(({ path }) => path.startsWith('/v1/conversations'))).toBe(false);
});

it('asks in a chat before it opens, and closing the question leads back to the chats', async () => {
  const state = asking();
  await draw(<ThreadScreen routeId={ID} />);
  expect(text()).toContain(TITLE);
  fireEvent.click(screen.getByTestId('sealed.keep-session'));
  expect(state.onKeep).toHaveBeenCalledExactlyOnceWith('session');
  fireEvent.click(screen.getByTestId('sealed.keep-sheet-cancel'));
  expect(state.onClose).toHaveBeenCalledTimes(1);
  expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
});

it('closes nothing and leads nowhere when another page opens over the question', async () => {
  const state = asking();
  const chat = `/chats/${ID}`;
  setRoute(chat);
  await draw(<ThreadScreen routeId={ID} />);
  act(() => {
    setRoute('/people/somebody');
  });
  await waitFor(() => {
    expect(screen.queryByTestId('sealed.keep-sheet')).toBeNull();
  });
  expect(state.onClose).not.toHaveBeenCalled();
  expect(routerCalls).toEqual([]);
  act(() => {
    setRoute(chat);
  });
  expect(await screen.findByTestId('sealed.keep-sheet')).toBeTruthy();
});

it('stands in front of nobody at the list, as one card that stays away once it is closed', async () => {
  const state = asking();
  stub.use([{ method: 'GET', path: '/v1/chats', reply: json(200, NO_CHATS) }]);
  await draw(<LiveInbox input={INBOX} variant="screen" />);
  const card = await screen.findByTestId('sealed.card');
  expect(text()).not.toContain(TITLE);
  fireEvent.click(within(card).getByRole('button', { name: 'Keep them here' }));
  expect(state.onKeep).toHaveBeenCalledExactlyOnceWith('trusted');
  fireEvent.click(within(card).getByRole('button', { name: 'Close' }));
  expect(screen.queryByTestId('sealed.card')).toBeNull();
  cleanup();
  await draw(<LiveInbox input={INBOX} variant="screen" />);
  expect(screen.queryByTestId('sealed.card')).toBeNull();
  expect(text()).not.toContain(TITLE);
});

it('asks over the list where the person wants to go on, unless the chat beside it asks', async () => {
  asking(true);
  await draw(<LiveInbox input={INBOX} variant="screen" />);
  expect(text()).toContain(TITLE);
  cleanup();
  await draw(<LiveInbox input={{ ...INBOX, selectedId: ID, selectedKind: 'dm' }} variant="pane" />);
  expect(text()).not.toContain(TITLE);
});

import { act, fireEvent, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { loadSealedParts } from '@/features/sealed';
import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { showPrivateChats } from '@/lib/protected-chats';
import type { PrivateChats } from '@/lib/protected-chats';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { privateCoreFake } from '@/test/platform/private-core';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { loadChatParts, loadInboxParts } from '../components/ready-parts';

import { LiveInbox } from './live-chats';
import { ThreadScreen } from './thread-screen';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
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
let stub: ApiStub;

async function draw(view: ReactElement): Promise<void> {
  renderWithProviders(view);
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  });
}
const text = (): string => document.body.textContent;
function asking(isAside = false) {
  const state = { status: 'asking', isAside, onKeep: vi.fn(), onClose: vi.fn() } as const;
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
  markNavigationReady();
  const me = fixtureMe();
  writeMeToCache(queryClient.get(), {
    ...me,
    flags: { ...me.flags, protectedChats: { enabled: true } },
  });
});
afterEach(() => {
  act(() => {
    showPrivateChats({ status: 'closed' });
  });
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
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(state.onClose).toHaveBeenCalledTimes(1);
  expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
});

it('asks at the list once, and not again after the person has put it aside', async () => {
  asking();
  await draw(<LiveInbox input={INBOX} variant="full" />);
  expect(text()).toContain(TITLE);
  asking(true);
  await vi.waitFor(() => {
    expect(text()).not.toContain(TITLE);
  });
});

it('leaves the question to the chat beside the list', async () => {
  asking();
  await draw(<LiveInbox input={{ ...INBOX, selectedId: ID, selectedKind: 'dm' }} variant="full" />);
  expect(text()).not.toContain(TITLE);
});

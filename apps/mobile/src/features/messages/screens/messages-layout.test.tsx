import { CHATS_CONTROLS } from '@citizenrun/shared';
import type { SharedItem } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, useContext, useImperativeHandle, useState } from 'react';
import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import { View } from 'react-native';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import type { InboxRouteInput, InboxViewModel } from '../view-models/inbox.types';
import { NewChatContext } from '../view-models/new-chat-start';
import type { NewChatViewModel } from '../view-models/new-chat.types';

import { InboxScreen } from './inbox-screen';
import { MessagesLayout } from './messages-layout';
import { loadInboxParts } from '../components/ready-parts';

/** The two methods of the library's list that the pane's list calls. */
type Handle = { scrollToOffset: () => void; getScrollableNode: () => null };

/** What a list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ItemSeparatorComponent?: ComponentType | null;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws no item there. A stand-in that draws every item
// takes its place.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { ref, data, renderItem, keyExtractor } = props;
    useImperativeHandle(
      ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
      [],
    );
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      props.ListHeaderComponent,
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index) },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      props.ListFooterComponent,
    );
  }
  return { ...actual, FlashList: StandIn };
});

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

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
}));

// The pane's view-model is the connected hook, which needs a session and a server. This stands in
// for it: it keeps what the route gave it and answers a ready inbox with that route's box and row.
const seen = vi.hoisted(() => {
  const state: { inputs: InboxRouteInput[] } = { inputs: [] };
  return state;
});
vi.mock('../view-models/use-inbox-view-model', async () => {
  const fixtures = await import('../view-models/inbox.fixtures');
  return {
    useInboxViewModel: (input: InboxRouteInput): InboxViewModel => {
      seen.inputs.push(input);
      const ready = input.box === 'requests' ? fixtures.requestsReady : fixtures.inboxReady;
      if (ready.status !== 'ready') {
        throw new Error('the fixture is not a ready state');
      }
      return {
        ...ready,
        data: {
          ...ready.data,
          box: input.box,
          selectedId: input.selectedId,
        },
      };
    },
  };
});

// New chat's own view-model asks a server. This stands in for it: it goes to the people and keeps
// what is typed, as long as it stays the same sheet.
vi.mock('../view-models/use-new-chat-view-model', async () => {
  const { newChat } = await import('../view-models/new-chat.fixtures');
  return {
    useNewChatViewModel: ({
      open,
      sharing,
      onClose,
    }: {
      open: boolean;
      sharing: SharedItem | null;
      onClose: () => void;
    }): NewChatViewModel => {
      const [step, setStep] = useState<NewChatViewModel['step']>(
        sharing === null ? 'choice' : 'direct',
      );
      const [text, setText] = useState('');
      return {
        ...newChat,
        open,
        step,
        sharing: sharing !== null,
        people: { ...newChat.people, text, onQueryChange: setText },
        onDirect: () => {
          setStep('direct');
        },
        onClose,
      };
    },
  };
});

const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
/** A window past the phone sizes whose slot is too narrow for a list and a thread side by side. */
const NARROW = [640, 900] as const;
const EXPANDED = [1440, 900] as const;
/** A thread's id, as its route writes it. */
const THREAD = '01890000-0000-7000-8000-000000002801';

function draw(viewport: readonly [number, number]): void {
  cleanup();
  seen.inputs = [];
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <MessagesLayout>
      <View testID="test.stack" />
    </MessagesLayout>,
  );
}

function lastInput(): InboxRouteInput {
  const input = seen.inputs.at(-1);
  if (input === undefined) {
    throw new Error('the pane asked for no view-model');
  }
  return input;
}

/** What the pane is headed: the chats, or what waits for an answer. */
function headed(): string | null {
  const pane = screen.getByTestId('messages.list-pane');
  return within(pane).getByRole('heading', { level: 1 }).textContent;
}

afterEach(() => {
  cleanup();
  resetRouterMock();
});

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadInboxParts();
}, 60_000);

describe('MessagesLayout', () => {
  it('renders the stack only where two panes do not fit', () => {
    for (const viewport of [COMPACT, NARROW]) {
      setRoute('/chats');
      draw(viewport);
      expect(screen.getByTestId('test.stack')).toBeTruthy();
      expect(screen.queryByTestId('messages.list-pane')).toBeNull();
      expect(screen.queryAllByRole('tab')).toHaveLength(0);
      // The list is the route's own screen there: the layout asks for no view-model.
      expect(seen.inputs).toEqual([]);
    }
  });

  it('expanded renders the list pane and the stack', () => {
    setRoute('/chats');
    draw(EXPANDED);
    const pane = screen.getByTestId('messages.list-pane');
    const stack = screen.getByTestId('test.stack');
    // The list stands before the stack, and holds none of it.
    expect(pane.contains(stack)).toBe(false);
    expect(pane.compareDocumentPosition(stack) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(within(pane).getAllByTestId('messages.row')).toHaveLength(7);
    expect(within(pane).getByRole('heading', { level: 1 }).textContent).toBe('Chats');
    // The pane is no screen: it has no way back and marks no main landmark.
    expect(within(pane).queryByTestId('shell.app-bar-back')).toBeNull();
    expect(pane.querySelector('[role="main"]')).toBeNull();
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(headed()).toBe('Chats');
  });

  it('a tablet has the two panes too, with a narrower list', () => {
    setRoute(`/chats/dm/${THREAD}`);
    draw(EXPANDED);
    expect(screen.getByTestId('messages.list-pane').style.width).toBe('360px');
    draw(MEDIUM);
    expect(screen.getByTestId('messages.list-pane').style.width).toBe('300px');
    expect(screen.getByTestId('test.stack')).toBeTruthy();
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: THREAD,
      selectedKind: 'dm',
      share: false,
    });
  });

  it('the pane remembers the box', () => {
    setRoute('/chats/requests');
    draw(EXPANDED);
    expect(lastInput()).toEqual({
      box: 'requests',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    expect(headed()).toBe('Requests');
    const stack = screen.getByTestId('test.stack');

    // A thread opened from Requests: the pane keeps that box and marks the thread's row.
    act(() => {
      setRoute(`/chats/dm/${THREAD}`);
    });
    expect(lastInput()).toEqual({
      box: 'requests',
      selectedId: THREAD,
      selectedKind: 'dm',
      share: false,
    });
    expect(headed()).toBe('Requests');
    // The stack at its right was not drawn anew.
    expect(screen.getByTestId('test.stack')).toBe(stack);

    // Back on the inbox, then on a thread: the inbox is the box it keeps.
    act(() => {
      setRoute('/chats');
    });
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    act(() => {
      setRoute(`/chats/dm/${THREAD}`);
    });
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: THREAD,
      selectedKind: 'dm',
      share: false,
    });
    expect(headed()).toBe('Chats');

    // A pair with no conversation yet is no row: nothing is marked.
    act(() => {
      setRoute('/chats/dm/to-01890000-0000-7000-8000-000000002802');
    });
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
  });

  it('a first render on a thread uses the inbox', () => {
    setRoute(`/chats/dm/${THREAD}`);
    draw(EXPANDED);
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: THREAD,
      selectedKind: 'dm',
      share: false,
    });
    expect(headed()).toBe('Chats');
  });

  it('a room opens beside the chats, with its row marked', () => {
    setRoute('/chats/requests');
    draw(EXPANDED);
    act(() => {
      setRoute(`/chats/discussion/${THREAD}`);
    });
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: THREAD,
      selectedKind: 'discussion',
      share: false,
    });
    expect(headed()).toBe('Chats');
  });

  it('the share request reaches the pane', () => {
    setRoute('/chats', { share: '1' });
    draw(EXPANDED);
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: true,
    });
  });
});

/** Draws the frame with the inbox as its screen, as the route of the list does. */
function drawInbox(viewport: readonly [number, number], stack: ReactElement | null = null): void {
  cleanup();
  setRoute('/chats');
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(<MessagesLayout>{stack ?? <InboxScreen box="inbox" />}</MessagesLayout>);
}

const searchField = (): HTMLInputElement => screen.getByTestId('messages.picker-search');

/** Presses New chat, wherever it stands, and goes to the people. */
function startDirect(): void {
  fireEvent.click(screen.getAllByTestId('messages.new')[0] ?? document.body);
  fireEvent.click(screen.getByTestId('messages.new-direct'));
}

describe('New chat', () => {
  it('stays open with what was typed in it while the window changes its width', () => {
    for (const [first, ...rest] of [
      [COMPACT, MEDIUM, COMPACT],
      [EXPANDED, NARROW, EXPANDED],
    ] as const) {
      drawInbox(first);
      startDirect();
      fireEvent.change(searchField(), { target: { value: 'jordan' } });
      for (const [width, height] of rest) {
        setViewport(width, height);
        expect(searchField().value, String(width)).toBe('jordan');
        expect(screen.getByTestId('messages.new-chat').contains(document.activeElement)).toBe(true);
      }
    }
  });

  it('begins anew each time', () => {
    drawInbox(COMPACT);
    startDirect();
    fireEvent.change(searchField(), { target: { value: 'jordan' } });
    fireEvent.click(screen.getByTestId('messages.new-chat-cancel'));
    startDirect();
    expect(searchField().value).toBe('');
  });

  it('opens at the people for something shared', () => {
    function Shares(): ReactElement {
      const start = useContext(NewChatContext);
      return (
        <button
          data-testid="test.share"
          onClick={() => {
            start?.({ type: 'post', post: fixturePost() });
          }}
        />
      );
    }
    drawInbox(COMPACT, <Shares />);
    expect(screen.queryByTestId('messages.new-chat')).toBeNull();
    fireEvent.click(screen.getByTestId('test.share'));
    expect(
      within(screen.getByTestId('messages.new-chat')).getByRole('heading', { level: 2 })
        .textContent,
    ).toBe('Send to');
  });
});

describe('the first view the server wrote for Chats', () => {
  const { start, startBeside, ...filters } = CHATS_CONTROLS;

  it.each([
    ['on a phone', COMPACT, [start]],
    ['with two panes', MEDIUM, [start, startBeside]],
    ['on a wide window', EXPANDED, [start, startBeside]],
  ] as const)(
    'goes as the page stands %s, which has every control of it',
    (_, viewport, starts) => {
      cleanup();
      linksFake.reset();
      setRoute('/chats');
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(
        <MessagesLayout>
          <InboxScreen box="inbox" />
        </MessagesLayout>,
      );
      expect(linksFake.calls.filter((call) => call.op === 'removePublicHero')).toEqual([
        { op: 'removePublicHero', list: 'messages.inbox' },
      ]);
      expect(screen.getByTestId('messages.inbox')).toBeTruthy();
      for (const control of [...Object.values(filters), ...starts]) {
        expect(screen.getAllByTestId(control), control).toHaveLength(1);
      }
    },
  );
});

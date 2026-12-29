import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, useCallback, useImperativeHandle } from 'react';
import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import { View } from 'react-native';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import type { InboxRouteInput, InboxViewModel } from '../view-models/inbox.types';

import { InboxScreen } from './inbox-screen';
import { MessagesLayout } from './messages-layout';
import { loadInboxReady, loadListPane } from '../components/ready-parts';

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
  const { usePickerHold } = await import('../view-models/picker-hold');
  return {
    useInboxViewModel: (input: InboxRouteInput): InboxViewModel => {
      seen.inputs.push(input);
      const ready = fixtures.inboxReady;
      if (ready.status !== 'ready') {
        throw new Error('the fixture is not a ready state');
      }
      const hold = usePickerHold(input.box);
      const { setPicker } = hold;
      const onNewMessage = useCallback((): void => {
        setPicker({ open: true, sharing: null });
      }, [setPicker]);
      return {
        ...ready,
        data: {
          ...ready.data,
          box: input.box,
          selectedId: input.selectedId,
          onNewMessage,
          picker: {
            ...ready.data.picker,
            open: hold.picker.open,
            text: hold.text,
            onQueryChange: hold.setText,
          },
        },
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
  await Promise.all([loadInboxReady(), loadListPane()]);
}, 60_000);

describe('MessagesLayout', () => {
  it('renders the stack only where two panes do not fit', () => {
    for (const viewport of [COMPACT, NARROW]) {
      setRoute('/messages');
      draw(viewport);
      expect(screen.getByTestId('test.stack')).toBeTruthy();
      expect(screen.queryByTestId('messages.list-pane')).toBeNull();
      expect(screen.queryAllByRole('tab')).toHaveLength(0);
      // The list is the route's own screen there: the layout asks for no view-model.
      expect(seen.inputs).toEqual([]);
    }
  });

  it('expanded renders the list pane and the stack', () => {
    setRoute('/messages');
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
    setRoute(`/messages/${THREAD}`);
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
    setRoute('/messages/requests');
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
      setRoute(`/messages/${THREAD}`);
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
      setRoute('/messages');
    });
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
    act(() => {
      setRoute(`/messages/${THREAD}`);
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
      setRoute('/messages/to-01890000-0000-7000-8000-000000002802');
    });
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: false,
    });
  });

  it('a first render on a thread uses the inbox', () => {
    setRoute(`/messages/${THREAD}`);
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
    setRoute('/messages/requests');
    draw(EXPANDED);
    act(() => {
      setRoute(`/messages/discussion/${THREAD}`);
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
    setRoute('/messages', { share: '1' });
    draw(EXPANDED);
    expect(lastInput()).toEqual({
      box: 'inbox',
      selectedId: null,
      selectedKind: null,
      share: true,
    });
  });
});

describe('a window that changes its width', () => {
  it('keeps the picker of a new message open, with what was typed in it', () => {
    for (const [first, ...rest] of [
      [COMPACT, MEDIUM, COMPACT],
      [EXPANDED, NARROW, EXPANDED],
    ] as const) {
      cleanup();
      setRoute('/messages');
      setViewport(first[0], first[1]);
      renderWithProviders(
        <MessagesLayout>
          <InboxScreen box="inbox" />
        </MessagesLayout>,
      );
      fireEvent.click(screen.getAllByTestId('messages.new')[0] ?? document.body);
      const field = (): HTMLInputElement => screen.getByTestId('messages.picker-search');
      fireEvent.change(field(), { target: { value: 'jordan' } });
      for (const [width, height] of rest) {
        setViewport(width, height);
        expect(field().value, String(width)).toBe('jordan');
        expect(screen.getByTestId('messages.picker').contains(document.activeElement)).toBe(true);
      }
    }
  });
});

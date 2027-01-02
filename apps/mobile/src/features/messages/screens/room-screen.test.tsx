import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { cloneElement, createElement, useImperativeHandle } from 'react';
import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { markNavigationReady } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setCanGoBack } from '@/test/router-mock';
import type * as ToastModule from '@/ui/components/toast';
import { color } from '@/ui/tokens';

import { GROUP_PARTS } from '../components/group-parts';
import { loadGroupSheet } from '../components/group-code';
import { loadChatParts, loadInboxParts } from '../components/ready-parts';
import * as inboxFixtures from '../view-models/inbox.fixtures';
import * as fixtures from '../view-models/room.fixtures';
import type { RoomMember, RoomOutside, RoomViewModel } from '../view-models/room.types';

import { RoomScreenView } from './room-screen';
import { RoomScreenPreview } from './thread-screen-preview';

/** The three methods of the library's list that the screen's list calls. */
type Handle = {
  scrollToOffset: () => void;
  scrollToEnd: (params?: { animated?: boolean }) => void;
  scrollToIndex: (params: { index: number }) => Promise<void>;
  getScrollableNode: () => null;
};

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
  viewabilityConfigCallbackPairs?: {
    viewabilityConfig: { viewAreaCoveragePercentThreshold?: number };
    onViewableItemsChanged: (info: {
      viewableItems: { item: unknown; index: number }[];
      changed: never[];
    }) => void;
  }[];
  onViewableItemsChanged?:
    | ((info: { viewableItems: { item: unknown; index: number }[]; changed: never[] }) => void)
    | null;
};

/** What the screen's list handed the library last, and its calls to go to its end. */
const flash = vi.hoisted(() => {
  const state: { handed: unknown } = { handed: null };
  return {
    state,
    scrollToEnd: vi.fn<(params?: { animated?: boolean }) => void>(),
    scrollToIndex: vi.fn<(params: { index: number }) => Promise<void>>(() => Promise.resolve()),
  };
});

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws every item takes its place.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { ref, data, renderItem, keyExtractor } = props;
    flash.state.handed = props;
    // The stand-in draws no scroll element, so there is nothing to scroll and no node to give.
    useImperativeHandle(
      ref,
      () => ({
        scrollToOffset: () => undefined,
        scrollToEnd: flash.scrollToEnd,
        scrollToIndex: flash.scrollToIndex,
        getScrollableNode: () => null,
        recomputeViewableItems: () => undefined,
      }),
      [],
    );
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      createElement('div', { 'data-part': 'header' }, props.ListHeaderComponent),
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      createElement('div', { 'data-part': 'footer' }, props.ListFooterComponent),
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The router's link hands its one child the address, the link role and a press that runs the
// child's own press and then follows the address. This stand-in does the same and keeps where it
// went.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  type Press = (event: { preventDefault?: () => void }) => void;
  return {
    ...routerModule,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    Link: (props: { href: string; children: ReactElement<{ onPress?: Press }> }): ReactElement => {
      const own = props.children.props.onPress;
      const onPress: Press = (event) => {
        own?.(event);
        // The router follows an in-app path itself and keeps the browser from loading it.
        event.preventDefault?.();
        routerModule.router.push(props.href);
      };
      return cloneElement(props.children, {
        href: props.href,
        role: 'link',
        onPress,
      } as Record<string, unknown>); // the child's props are not known to the stand-in
    },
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
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// The image library does not load in this environment. This stands in for its view: a picture
// with the name it was given, so a case can read what a photo is called.
vi.mock('expo-image', () => ({
  Image: (props: { alt?: string }): ReactElement =>
    createElement('div', { role: 'img', 'aria-label': props.alt ?? '' }),
}));

// The toasts the screen asks for; everything else of the module is its own.
const toasts = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@/ui/components/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof ToastModule>();
  return { ...actual, showToast: toasts.show };
});

/** A colour as the page writes it, whichever way it was given; '' for none. */
function rgb(value: string): string {
  const probe = document.createElement('i');
  probe.style.color = value;
  return probe.style.color;
}

const NOW = new Date('2026-11-16T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const FIXTURES: Readonly<Record<string, RoomViewModel>> = fixtures;

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

function under(view: ReactElement): ReactElement {
  return <NowOverrideContext.Provider value={NOW}>{view}</NowOverrideContext.Provider>;
}

async function draw(
  vm: RoomViewModel,
  viewport: readonly [number, number] = COMPACT,
): Promise<ReturnType<typeof renderWithProviders>> {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  const drawn = renderWithProviders(under(<RoomScreenView vm={vm} group={GROUP_PARTS} />));
  await settle();
  return drawn;
}

/** The discussion of the fixtures, changed as given. */
function room(fields: Partial<RoomMember>, from: RoomViewModel = fixtures.roomDiscussion) {
  if (from.status !== 'ready' || from.data.access !== 'member') throw new Error('no member');
  return { ...from, data: { ...from.data, ...fields } } satisfies RoomViewModel;
}

function outside(from: RoomViewModel, fields: Partial<RoomOutside>) {
  if (from.status !== 'ready' || from.data.access !== 'none') throw new Error('no outsider');
  return { ...from, data: { ...from.data, ...fields } } satisfies RoomViewModel;
}

function press(testID: string): void {
  fireEvent.click(screen.getByTestId(testID));
}

/** Opens the menu of the message that holds these words. */
async function openMenuOf(words: string): Promise<void> {
  const bubble = screen.getByText(words).closest('[data-testid="messages.bubble"]');
  if (!(bubble instanceof HTMLElement)) throw new Error('no bubble');
  fireEvent.contextMenu(bubble);
  if (screen.queryByTestId('messages.bubble-menu') === null) {
    fireEvent.click(within(bubble).getByTestId('messages.bubble-more'));
  }
  await settle();
}

beforeAll(async () => {
  markNavigationReady();
  await Promise.all([loadChatParts(), loadGroupSheet(), loadInboxParts()]);
});

afterEach(() => {
  resetRouterMock();
  flash.scrollToEnd.mockClear();
  flash.scrollToIndex.mockClear();
  toasts.show.mockClear();
});

describe('a room', () => {
  it('draws every state on a phone and beside the list', async () => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      if (name === 'roomMany') continue;
      await draw(vm);
      expect(screen.getByTestId('messages.thread-screen'), name).toBeTruthy();
      cleanup();
      setViewport(...EXPANDED);
      renderWithProviders(under(<RoomScreenPreview vm={vm} list={inboxFixtures.inboxReady} />));
      await settle();
      expect(screen.getByTestId('messages.thread-screen'), name).toBeTruthy();
    }
  }, 60_000);

  it('says what it is about and that a discussion is public, and leads to its record', async () => {
    await draw(fixtures.roomDiscussion);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('School Board, District 3');
    expect(screen.getByTestId('messages.room-detail').textContent).toBe('Discussion · Cedar Bend');
    const strip = screen.getByTestId('messages.audience');
    expect(strip.textContent).toBe('PublicView record');
    // The tag is said with its meaning.
    const tag = within(strip).getByRole('img', { name: 'Public, open to anyone signed in' });
    expect(tag.textContent).toBe('Public');
    expect(screen.getByRole('link', { name: 'View record' }).getAttribute('href')).toBe(
      '/office/zz-cedar-bend-school-board-3',
    );
    await draw(fixtures.roomGroup);
    // Its kind says it all.
    expect(screen.getByTestId('messages.room-detail').textContent).toBe('Group');
    expect(screen.queryByTestId('messages.audience')).toBeNull();
    expect(screen.queryByTestId('messages.record')).toBeNull();
  });

  it.each([fixtures.roomGroup, fixtures.roomSealed])(
    'has no line on who reads a group under its title, case %#',
    async (vm) => {
      await draw(vm);
      expect(screen.getByTestId('messages.room-title')).toBeTruthy();
      expect(screen.queryByTestId('messages.audience')).toBeNull();
      expect(screen.queryByTestId('messages.record')).toBeNull();
    },
  );

  it('draws red on nothing but what is destructive, and no word Send', async () => {
    const reds = new Set(
      [color.light, color.dark].flatMap(({ accent, danger, highlight }) =>
        [accent, danger, highlight].map(rgb),
      ),
    );
    const inRed = (): string[] =>
      Array.from(document.body.querySelectorAll<HTMLElement>('*'))
        .filter((node) => {
          const style = window.getComputedStyle(node);
          const words = Array.from(node.childNodes).some(({ nodeType }) => nodeType === 3);
          const { backgroundColor, borderTopColor, borderLeftColor } = style;
          return [
            ...[backgroundColor, borderTopColor, borderLeftColor].map(rgb),
            ...['fill', 'stroke'].map((name) => rgb(node.getAttribute(name) ?? '')),
            ...(words ? [rgb(style.color)] : []),
          ].some((each) => reds.has(each));
        })
        .map((node) => node.textContent);
    for (const vm of [fixtures.roomDiscussion, fixtures.roomGroup, fixtures.roomPaused]) {
      await draw(vm);
      expect(inRed()).toEqual([]);
      expect(screen.queryByText('Send')).toBeNull();
    }
    // What ends something is red, and nothing beside it.
    await draw(fixtures.roomDiscussion);
    press('messages.menu');
    await settle();
    expect(new Set(inRed().filter((text) => text !== ''))).toEqual(new Set(['Leave chat']));
  });

  it('is left only from its menu, after a question that stays by default', async () => {
    const onLeave = vi.fn();
    await draw(room({ onLeave }));
    expect(screen.queryByText('Leave chat')).toBeNull();
    press('messages.menu');
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave chat' }));
    await settle();
    const dialog = screen.getByTestId('messages.leave-dialog');
    expect(dialog.textContent).toContain('Leave this chat?');
    expect(dialog.textContent).toContain(
      "You'll stop receiving messages here. Your Campaigns won't change.",
    );
    press('messages.leave-stay');
    await settle();
    expect(onLeave).not.toHaveBeenCalled();
    press('messages.menu');
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave chat' }));
    await settle();
    press('messages.leave-confirm');
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('tells the last one in a group that it ends as they leave', async () => {
    const { room: group } = room({}, fixtures.roomGroup).data as RoomMember;
    await draw(room({ room: { ...group, memberCount: 1 }, onHandOver: null }, fixtures.roomGroup));
    press('messages.menu');
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave group' }));
    await settle();
    expect(screen.getByTestId('messages.leave-dialog').textContent).toContain('Leave this group?');
    expect(screen.getByTestId('messages.leave-dialog').textContent).toContain(
      'You are the only one in this group. Leaving ends it for good.',
    );
  });

  it('has its members in the menu of a group, and no question before an owner chooses another', async () => {
    const onOpenGroup = vi.fn();
    const onHandOver = vi.fn();
    await draw(room({ onOpenGroup, onHandOver }, fixtures.roomGroup));
    press('messages.menu');
    await settle();
    expect(screen.getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual([
      'Group members',
      'Mute',
      'Report this chat',
      'Leave group',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Group members' }));
    await settle();
    expect(onOpenGroup).toHaveBeenCalledTimes(1);
    press('messages.menu');
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave group' }));
    await settle();
    expect(onHandOver).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('messages.leave-dialog')).toBeNull();
    await draw(fixtures.roomDiscussion);
    press('messages.menu');
    await settle();
    expect(screen.queryByRole('menuitem', { name: 'Group members' })).toBeNull();
    // A discussion is the place's own: a message in it is reported, never the discussion.
    expect(screen.queryByRole('menuitem', { name: /report/iu })).toBeNull();
  });

  it('offers on a message of somebody else to reply, copy, report and block', async () => {
    const onReportMessage = vi.fn();
    const onCopy = vi.fn();
    await draw(room({ onReportMessage, onCopy }));
    await openMenuOf('Is there an agenda yet?');
    expect(screen.getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual([
      'Reply',
      'Copy text',
      'Report message',
      'Block @test_lee',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy text' }));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it('offers on ones own message to remove it, for everybody, after a question', async () => {
    const onRemove = vi.fn();
    await draw(room({ onRemove }));
    await openMenuOf("I'll bring a list. What should we ask first?");
    expect(screen.getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual([
      'Reply',
      'Copy text',
      'Remove message',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove message' }));
    await settle();
    expect(screen.getByTestId('messages.remove-dialog').textContent).toContain(
      'It is removed for everyone in this chat.',
    );
    press('messages.remove-confirm');
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('puts the message that is answered over the field, and the focus into the field', async () => {
    const onReply = vi.fn();
    const base = room({});
    const composer = { ...base.data.composer, onReply };
    const drawn = await draw(room({ composer }));
    await openMenuOf('Is there an agenda yet?');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reply' }));
    expect(onReply).toHaveBeenCalledTimes(1);
    const { replyTo } = room({}, fixtures.roomReplying).data.composer;
    drawn.rerender(under(<RoomScreenView vm={room({ composer: { ...composer, replyTo } })} />));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('messages.composer'));
    });
    expect(screen.getByTestId('messages.replying').textContent).toContain(
      'Replying to Morgan Vale',
    );
    fireEvent.keyDown(screen.getByTestId('messages.composer'), { key: 'Escape' });
    expect(onReply).toHaveBeenLastCalledWith(null);
  });

  it('says in the place of the field why nothing can be written', async () => {
    const said: Record<string, string> = {
      roomPaused: 'Sending is paused right now.',
      roomReadOnly: 'This chat is read-only right now.',
      roomArchived: 'This discussion has ended. You can still read it.',
      roomRestricted: "You can read this chat but can't send messages here until",
      roomMoved: 'This discussion goes on in another chat.',
    };
    for (const [name, words] of Object.entries(said)) {
      await draw(FIXTURES[name] ?? { status: 'loading' });
      expect(screen.getByTestId('messages.composer-closed').textContent, name).toContain(words);
      expect(screen.queryByTestId('messages.composer'), name).toBeNull();
    }
    expect(screen.getByRole('button', { name: 'Discuss' })).toBeTruthy();
  });

  it('keeps what is typed while a pause runs, and has no arrow until it is over', async () => {
    await draw(fixtures.roomSlow);
    const field = () => screen.getByTestId<HTMLTextAreaElement>('messages.composer');
    expect(field().value).toBe('A second thought.');
    expect(screen.getByTestId('messages.composer-wait').textContent).toBe(
      'You can send again in 0:14',
    );
    expect(screen.queryByTestId('messages.send')).toBeNull();

    // By the clock of the device it counts down, and the arrow comes back with the words.
    cleanup();
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    try {
      const nextAt = new Date(Date.now() + 2_000).toISOString();
      const { composer } = room({}, fixtures.roomSlow).data;
      renderWithProviders(<RoomScreenView vm={room({ composer: { ...composer, nextAt } })} />);
      const pass = (ms: number): void => {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
      };
      pass(0);
      expect(screen.getByTestId('messages.composer-wait').textContent).toMatch(/ 0:02$/);
      pass(1_000);
      expect(screen.getByTestId('messages.composer-wait').textContent).toMatch(/ 0:01$/);
      expect(screen.queryByTestId('messages.send')).toBeNull();
      pass(1_100);
      expect(screen.queryByTestId('messages.composer-wait')).toBeNull();
      expect(screen.getByTestId('messages.send')).toBeTruthy();
      expect(field().value).toBe('A second thought.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says of a message that waits for review that the other members do not see it yet', async () => {
    await draw(fixtures.roomMessages);
    expect(screen.getByText("Waiting for review. Other members can't see it yet.")).toBeTruthy();
  });

  it('has a way to the newest message only for a reader who is further up', async () => {
    const onNewest = vi.fn();
    await draw(room({ onNewest }));
    // It lies over the last messages: hidden but there, it would take their presses.
    expect(screen.queryByTestId('messages.to-newest')).toBeNull();
    await draw(room({ onNewest, atEnd: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Newest message' }));
    expect(onNewest).toHaveBeenCalledTimes(1);
    await draw(room({ onNewest, atEnd: false, hasUnseen: true }));
    expect(screen.getByRole('button', { name: 'New messages' })).toBeTruthy();
  });

  it('counts a message as seen that is longer than twice the list, once it fills half of it', async () => {
    const onVisible = vi.fn();
    const vm = room({ onVisible });
    await draw(vm);
    const handed = flash.state.handed as Handed;
    const { data } = handed;
    const last = (data?.length ?? 0) - 1;
    const tokens = [{ item: data?.[last], index: last }];
    act(() => {
      // Never half of it at once, so the library's first measure names nothing.
      handed.onViewableItemsChanged?.({ viewableItems: [], changed: [] });
      const covering = handed.viewabilityConfigCallbackPairs?.find(
        ({ viewabilityConfig }) => viewabilityConfig.viewAreaCoveragePercentThreshold === 50,
      );
      covering?.onViewableItemsChanged({ viewableItems: tokens, changed: [] });
    });
    expect(onVisible).toHaveBeenLastCalledWith([vm.data.entries.at(-1)?.key]);
  });

  it('begins a new bar with what is typed by then, after a rest of the room', async () => {
    const { composer } = room({}).data as RoomMember;
    const open = (text: string) => room({ composer: { ...composer, readDraft: () => text } });
    const drawn = await draw(open('Old words'));
    const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
    expect(field().value).toBe('Old words');
    drawn.rerender(
      under(
        <RoomScreenView
          vm={room({ composer: { ...composer, closed: { reason: 'paused', until: null } } })}
        />,
      ),
    );
    await settle();
    expect(screen.queryByRole('textbox')).toBeNull();
    drawn.rerender(under(<RoomScreenView vm={open('New words')} />));
    await settle();
    expect(field().value).toBe('New words');
  });

  it('opens at the line over what is new, and shows a message that is asked for', async () => {
    const drawn = await draw(fixtures.roomNew);
    const handed = flash.state.handed as { initialScrollIndex?: number; data: { kind: string }[] };
    expect(handed.data[handed.initialScrollIndex ?? -1]?.kind).toBe('new');
    const { entries } = room({}, fixtures.roomNew).data;
    const key = entries[0]?.key ?? '';
    drawn.rerender(
      under(<RoomScreenView vm={room({ show: { seq: 1, key } }, fixtures.roomNew)} />),
    );
    await settle();
    expect(flash.scrollToIndex).toHaveBeenCalledWith(expect.objectContaining({ index: 1 }));
  });
});

describe('a discussion for somebody who is not in it', () => {
  it('says what it is and offers one way in, by its state', async () => {
    const said: Record<string, [string | null, string | null]> = {
      roomOutside: [null, 'Join chat'],
      roomLeft: ['You left this chat.', 'Rejoin chat'],
      roomJustLeft: ["You left this chat. Your Campaigns haven't changed.", 'Rejoin chat'],
      roomFull: ['This discussion is full. You can still follow this campaign.', 'Try again'],
      roomJoinsPaused: ['Discussions open soon. Following keeps your place.', null],
      roomPending: ['This chat is being added. It opens here in a moment.', null],
      roomClosed: ['This discussion has ended.', null],
      roomUnavailable: ['This discussion is not available.', null],
    };
    for (const [name, [sentence, action]] of Object.entries(said)) {
      await draw(FIXTURES[name] ?? { status: 'loading' });
      const line = screen.queryByTestId('messages.outside-sentence');
      expect(line?.textContent ?? null, name).toBe(sentence);
      expect(
        screen.getByRole('img', { name: 'Public, open to anyone signed in' }).textContent,
        name,
      ).toBe('Public');
      expect(screen.queryByTestId('messages.join')?.textContent ?? null, name).toBe(action);
      expect(screen.queryByTestId('messages.composer'), name).toBeNull();
      expect(screen.queryByTestId('messages.thread'), name).toBeNull();
    }
  });

  it('comes in, or goes to the record', async () => {
    const onJoin = vi.fn();
    await draw(outside(fixtures.roomLeft, { onJoin }));
    press('messages.join');
    expect(onJoin).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('messages.record').getAttribute('href')).toBe(
      '/office/zz-cedar-bend-school-board-3',
    );
  });

  it('offers nobody outside a report', async () => {
    for (const state of [fixtures.roomOutside, fixtures.roomJoinsPaused]) {
      await draw(state);
      expect(screen.getByTestId('messages.record')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /report/iu })).toBeNull();
    }
  });

  it('says that a group is closed to who was in it, and to a stranger no more than of any address', async () => {
    const drawn = await draw(fixtures.roomNoAccess);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'You no longer have access to this group.',
    );
    drawn.unmount();
    await draw(fixtures.roomNotFound);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'This conversation is not available.',
    );
  });

  it('goes back to the list of chats on a phone', async () => {
    setCanGoBack(false);
    await draw(fixtures.roomOutside);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(routerCalls).toContainEqual({ op: 'replace', path: '/chats' });
  });
});

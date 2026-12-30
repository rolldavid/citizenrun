import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, useImperativeHandle } from 'react';
import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import { AccessibilityInfo } from 'react-native';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { markNavigationReady } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { hapticsFake } from '@/test/platform/haptics';
import { headFake } from '@/test/platform/head';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls, setCanGoBack } from '@/test/router-mock';
import type * as ToastModule from '@/ui/components/toast';
import { resetHapticGap } from '@/ui/haptic';
import { size } from '@/ui/tokens';

import * as inboxFixtures from '../view-models/inbox.fixtures';
import * as fixtures from '../view-models/thread.fixtures';
import type { ThreadMessage, ThreadReady, ThreadViewModel } from '../view-models/thread.types';

import { ThreadScreenView } from './thread-screen';
import { MessagesSplitPreview, ThreadScreenPreview } from './thread-screen-preview';
import { loadChatParts, loadInboxParts } from '../components/ready-parts';

/** The three methods of the library's list that the screen's list calls. */
type Handle = {
  scrollToOffset: () => void;
  scrollToEnd: (params?: { animated?: boolean }) => void;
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
  onViewableItemsChanged?:
    | ((info: { viewableItems: { item: unknown; index: number }[]; changed: never[] }) => void)
    | null;
};

/** What the screen's list handed the library last, and its calls to go to its end. */
const flash = vi.hoisted(() => {
  const state: { handed: unknown } = { handed: null };
  return { state, scrollToEnd: vi.fn<(params?: { animated?: boolean }) => void>() };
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

type Ready = Extract<ThreadViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, ThreadViewModel>> = fixtures;
const NAMES = Object.keys(FIXTURES);
/** Under an hour after the fixtures' newest message, so every stamp is a fixed one. */
const NOW = new Date('2026-11-16T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], [role="menuitem"], a, input, textarea';

const WAIT = 'Wait for a reply before sending more messages.';
const CLOSED = "You can't message this account.";
/** Lets what the first render asked for arrive: the composer is loaded when it is first drawn. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

/** Renders one view in a window, in place of whatever was drawn before. */
async function drawView(
  view: ReactElement,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): Promise<ReturnType<typeof renderWithProviders>> {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  const drawn = renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>{view}</NowOverrideContext.Provider>,
    options,
  );
  await settle();
  return drawn;
}

function fixture(name: string): ThreadViewModel {
  const vm = FIXTURES[name];
  if (vm === undefined) {
    throw new Error(`no fixture ${name}`);
  }
  return vm;
}

function readyOf(vm: ThreadViewModel): Ready {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

/** A ready fixture with its data changed as given. */
function withData(name: string, data: Partial<ThreadReady>): Ready {
  const ready = readyOf(fixture(name));
  return { ...ready, data: { ...ready.data, ...data } };
}

/** A ready fixture with its composer changed as given. */
function withComposer(name: string, composer: Partial<ThreadReady['composer']>): Ready {
  const ready = readyOf(fixture(name));
  return withData(name, { composer: { ...ready.data.composer, ...composer } });
}

/** The same view under the fixed clock, for a second render of a drawn screen. */
function at(vm: ThreadViewModel): ReactElement {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <ThreadScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

function draw(
  name: string,
  viewport: readonly [number, number] = COMPACT,
): Promise<ReturnType<typeof renderWithProviders>> {
  return drawView(<ThreadScreenView vm={fixture(name)} />, viewport);
}

function bubbles(): HTMLElement[] {
  return screen.queryAllByTestId('messages.bubble');
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** Every control drawn, in the page and in a layer over it, carries a name, a role and an id. */
function expectControlsNamed(said: string): void {
  for (const control of document.body.querySelectorAll<HTMLElement>(PRESSABLE)) {
    // A hidden part is no control.
    if (control.closest('[aria-hidden="true"]') !== null) continue;
    expect(control.getAttribute('data-testid') ?? '', said).toMatch(TEST_ID);
    const name =
      control.getAttribute('aria-label') ??
      control.getAttribute('placeholder') ??
      control.textContent;
    expect(name.trim(), `${said} ${control.getAttribute('data-testid') ?? ''}`).not.toBe('');
  }
}

/** The typed field of the composer, once the composer has loaded. */
async function field(): Promise<HTMLTextAreaElement> {
  const found = await screen.findByTestId('messages.composer');
  if (!(found instanceof HTMLTextAreaElement)) {
    throw new Error('the composer field is not a text area');
  }
  return found;
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await Promise.all([loadChatParts(), loadInboxParts()]);
}, 60_000);

beforeAll(() => {
  markNavigationReady();
});

afterEach(() => {
  cleanup();
  linksFake.reset();
  resetRouterMock();
  toasts.show.mockClear();
  flash.scrollToEnd.mockClear();
  vi.restoreAllMocks();
});

/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on the page has a name a screen reader says. */
function expectNamedControls(said: string): void {
  for (const role of CONTROL_ROLES) {
    expect(
      screen.queryAllByRole(role, { name: /\S/u }),
      `${said}: a ${role} with no name`,
    ).toHaveLength(screen.queryAllByRole(role).length);
  }
}

describe('ThreadScreenView', () => {
  it('the fixtures hold the states', () => {
    expect(NAMES).toEqual(
      expect.arrayContaining([
        'threadLoading',
        'threadActive',
        'threadNew',
        'threadNewActive',
        'threadRequestIncoming',
        'threadRequestOutgoing',
        'threadAwaitingReply',
        'threadBlocked',
        'threadPaused',
        'threadSuspended',
        'threadPending',
        'threadFailed',
        'threadPhotoProcessing',
        'threadPhotoBlocked',
        'threadPhoto',
        'threadRemoved',
        'threadCollapsed',
        'threadRevealed',
        'threadSharedKinds',
        'threadSharedUnavailable',
        'threadSharing',
        'threadAttachment',
        'threadAttachmentUploading',
        'threadAttachmentFailed',
        'threadAttachmentWords',
        'threadDraft',
        'threadLongDraft',
        'threadLinks',
        'threadMuted',
        'threadOlderLoading',
        'threadOlderFailed',
        'threadLongText',
        'threadNotFound',
        'threadError',
        'threadOffline',
        'threadStale',
      ]),
    );
  });

  // Every fixture renders: one case each, so none waits on the others where the runner is slow.
  for (const name of NAMES) {
    it(`renders every fixture with named controls: ${name}`, async () => {
      const errors = vi.spyOn(console, 'error');
      const warnings = vi.spyOn(console, 'warn');
      const vm = fixture(name);
      for (const viewport of [COMPACT, EXPANDED]) {
        await draw(name, viewport);
        const said = `${name} ${String(viewport[0])}`;
        expect(screen.getByTestId('messages.thread-screen'), said).toBeTruthy();
        expectControlsNamed(said);
        expectNamedControls(said);
        // A way back on a phone; none beside the list of conversations.
        expect(screen.queryAllByTestId('shell.app-bar-back'), said).toHaveLength(
          viewport === COMPACT ? 1 : 0,
        );
        if (vm.status === 'ready') {
          // One bubble for each message, in the thread's list, and the other member as the heading. The
          // oldest one waits for what came before it.
          const { items, status } = vm.data.messages;
          const list = screen.getByTestId('messages.thread');
          expect(within(list).queryAllByTestId('messages.bubble'), said).toHaveLength(
            status !== 'end' && items.length > 1 ? items.length - 1 : items.length,
          );
          const { user } = vm.data.other;
          expect(
            screen.getAllByRole('heading', { level: 1 }).map((heading) => heading.textContent),
            said,
          ).toEqual([user.name ?? `@${user.handle}`]);
        } else {
          expect(bubbles(), said).toHaveLength(0);
          expect(screen.queryByTestId('messages.thread'), said).toBeNull();
        }
        // The browser's history never holds the other member's name.
        expect(headFake.title(), said).toMatch(/^Chats · .+$/);
      }
      expect(errors).not.toHaveBeenCalled();
      expect(warnings).not.toHaveBeenCalled();
    });
  }

  it('renders in the dark theme', async () => {
    const errors = vi.spyOn(console, 'error');
    for (const name of ['threadActive', 'threadRequestIncoming', 'threadFailed', 'threadPhoto']) {
      for (const viewport of [COMPACT, EXPANDED]) {
        await drawView(<ThreadScreenView vm={fixture(name)} />, viewport, { theme: 'dark' });
        expect(bubbles().length, name).toBeGreaterThan(0);
      }
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('active', async () => {
    await draw('threadActive');
    const list = screen.getByTestId('messages.thread');
    expect(within(list).getAllByTestId('messages.bubble')).toHaveLength(6);
    // The person in the bar is as high as the avatar, and 44 to press inside the bar's own height.
    const reach = screen.getByTestId('messages.thread-profile').firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-4px', '-4px']);
    // The first message and the one after a gap of two hours each have a stamp, in the device's
    // zone, on the day they are read.
    const stamps = within(list).getAllByTestId('messages.stamp-live');
    expect(stamps).toHaveLength(2);
    expect(stamps.map((stamp) => stamp.textContent.replace(/\s/g, ' '))).toEqual([
      'Today, 9:02 AM',
      'Today, 11:05 AM',
    ]);
    // "Seen", with no time, under the viewer's last message.
    const seen = within(list).getByTestId('messages.seen');
    expect(seen.textContent).toBe('Seen');
    const all = bubbles();
    expect(follows(all[all.length - 1] as HTMLElement, seen)).toBe(true);
    // Each bubble is one element with one sentence for a name.
    expect(all[0]?.getAttribute('aria-label')?.replace(/\s/g, ' ')).toBe(
      'Dana Okafor, 9:02 AM: Hi Jo. I saw you bookmarked Ward 3. Are you thinking of running?',
    );
    expect(all[1]?.getAttribute('aria-label')?.replace(/\s/g, ' ')).toBe(
      'You, 11:05 AM: Thinking about it. How many signatures did you need?',
    );
    // The shared office is a card that leads to the office.
    const card = within(list).getByTestId('messages.shared');
    expect(card.getAttribute('href')).toBe('/office/zz-city-of-alder-city-council-ward-3');
    expect(within(card).getByText('City Council, Ward 3')).toBeTruthy();
    // The bar, with its photo and emoji buttons, and no arrow while there is nothing to send.
    expect((await field()).getAttribute('placeholder')).toBe('Message');
    expect(screen.queryByTestId('messages.send')).toBeNull();
    expect(screen.getByTestId('messages.emoji')).toBeTruthy();
    expect(await screen.findByTestId('messages.attach')).toBeTruthy();
    expect(screen.queryByTestId('messages.request-accept')).toBeNull();
    expect(screen.queryByTestId('messages.waiting')).toBeNull();
    // The other member in the bar is one link to the profile.
    const profile = screen.getByTestId('messages.thread-profile');
    expect(profile.getAttribute('href')).toBe('/u/dana.okafor');
    expect(profile.getAttribute('aria-label')).toBe('Dana Okafor. @dana.okafor');
    expect(within(profile).getByText('@dana.okafor')).toBeTruthy();
    // The link holds the words of its name and no others: the avatar's initials lie over it.
    expect(profile.textContent).toBe('Dana Okafor@dana.okafor');
    // A thread opens at its newest message, and its top is where older ones load.
    expect(flash.state.handed).toMatchObject({
      maintainVisibleContentPosition: { startRenderingFromBottom: true },
    });
  });

  it('back leaves for where the thread was opened from, or for the inbox', async () => {
    await draw('threadActive');
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
    routerCalls.length = 0;
    setCanGoBack(true);
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
  });

  it('request incoming', async () => {
    const onAccept = vi.fn();
    const onDecline = vi.fn();
    const view = await drawView(
      <ThreadScreenView vm={withComposer('threadRequestIncoming', { onAccept, onDecline })} />,
    );
    const accept = screen.getByTestId('messages.request-accept');
    const decline = screen.getByTestId('messages.request-decline');
    expect(accept.textContent).toBe('Accept');
    expect(decline.textContent).toBe('Decline');
    expect(screen.getByText('Accept this message request?')).toBeTruthy();
    // No composer and no photo button in a request.
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(screen.queryByTestId('messages.send')).toBeNull();
    expect(screen.queryByTestId('messages.attach')).toBeNull();
    // A link in a request is plain text: nothing in the thread can be followed.
    const list = screen.getByTestId('messages.thread');
    expect(within(list).getByText(/https:\/\/example\.test\/a/)).toBeTruthy();
    expect(within(list).queryAllByRole('link')).toHaveLength(0);
    expect(list.querySelectorAll('a')).toHaveLength(0);
    // The hidden message is collapsed, with its three buttons, and none of its words.
    const all = bubbles();
    const hidden = all[all.length - 1] as HTMLElement;
    expect(within(hidden).getByText('Hidden message')).toBeTruthy();
    expect(within(hidden).getByTestId('messages.bubble-show').textContent).toBe('Show');
    expect(within(hidden).getByTestId('messages.bubble-block').textContent).toBe('Block');
    expect(within(hidden).getByTestId('messages.bubble-report').textContent).toBe('Report');
    expect(screen.queryByText('A fixture message the filter held back.')).toBeNull();
    // A request is never "Seen".
    expect(screen.queryByTestId('messages.seen')).toBeNull();

    // Decline is sent once: while the answer is on its way a second press does nothing.
    fireEvent.click(decline);
    expect(onDecline).toHaveBeenCalledTimes(1);
    view.rerender(
      at(withComposer('threadRequestIncoming', { onAccept, onDecline, answering: 'decline' })),
    );
    fireEvent.click(screen.getByTestId('messages.request-decline'));
    expect(onDecline).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('messages.request-accept').getAttribute('aria-disabled')).toBe(
      'true',
    );
    fireEvent.click(screen.getByTestId('messages.request-accept'));
    expect(onAccept).not.toHaveBeenCalled();
    // With nothing on its way, Accept answers.
    view.rerender(at(withComposer('threadRequestIncoming', { onAccept, onDecline })));
    fireEvent.click(screen.getByTestId('messages.request-accept'));
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it('replaces the composer on a request', async () => {
    await draw('threadRequestIncoming');
    expect(screen.getByTestId('messages.request-accept')).toBeTruthy();
    expect(screen.getByTestId('messages.request-decline')).toBeTruthy();
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);

    // Where no message can be sent, one line of text stands in the composer's place.
    await draw('threadBlocked');
    expect(await screen.findAllByText(CLOSED)).toHaveLength(1);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryByTestId('messages.request-accept')).toBeNull();
    expect(screen.queryByTestId('messages.request-decline')).toBeNull();
  });

  it('a request cannot be answered without a connection', async () => {
    const onAccept = vi.fn();
    const onDecline = vi.fn();
    const stale: Ready = {
      ...withComposer('threadRequestIncoming', { onAccept, onDecline }),
      stale: true,
    };
    await drawView(<ThreadScreenView vm={stale} />);
    const accept = screen.getByTestId('messages.request-accept');
    expect(accept.textContent).toBe('Needs a connection');
    expect(accept.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(accept);
    fireEvent.click(screen.getByTestId('messages.request-decline'));
    expect(onAccept).not.toHaveBeenCalled();
    expect(onDecline).not.toHaveBeenCalled();
  });

  it('the hidden message offers Show, Block and Report', async () => {
    const onReveal = vi.fn();
    const onReport = vi.fn();
    const onOpen = vi.fn();
    const ready = readyOf(fixtures.threadCollapsed);
    const vm = withData('threadCollapsed', {
      messages: {
        ...ready.data.messages,
        items: ready.data.messages.items.map((entry) => ({ ...entry, onReveal, onReport })),
      },
      block: { ...ready.data.block, onOpen },
    });
    await drawView(<ThreadScreenView vm={vm} />);
    fireEvent.click(screen.getByTestId('messages.bubble-show'));
    expect(onReveal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('messages.bubble-report'));
    expect(onReport).toHaveBeenCalledTimes(1);
    // Block asks about the other member of the thread.
    fireEvent.click(screen.getByTestId('messages.bubble-block'));
    expect(onOpen.mock.calls).toEqual([
      [{ userId: ready.data.other.user.id, handle: 'test_longname' }],
    ]);
    // Shown, the message is whole again.
    await draw('threadRevealed');
    expect(screen.getByText('A fixture message the filter held back.')).toBeTruthy();
    expect(screen.queryByTestId('messages.bubble-show')).toBeNull();
  });

  it('closed lines', async () => {
    await draw('threadAwaitingReply');
    const wait = await screen.findByTestId('messages.wait-error');
    expect(wait.textContent).toBe(WAIT);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(screen.queryByTestId('messages.send')).toBeNull();
    expect(screen.queryByTestId('messages.attach')).toBeNull();

    await draw('threadBlocked');
    expect(await screen.findByText(CLOSED)).toBeTruthy();
    expect(screen.queryByTestId('messages.wait-error')).toBeNull();
    expect(screen.queryByTestId('messages.composer')).toBeNull();

    await draw('threadPaused');
    expect(await screen.findByText('Messages are paused for now. Try again later.')).toBeTruthy();
    expect(screen.queryByTestId('messages.wait-error')).toBeNull();
    // The flag's own message stands in the general sentence's place.
    await drawView(
      <ThreadScreenView
        vm={withComposer('threadPaused', { pausedMessage: 'Messages are back at noon.' })}
      />,
    );
    expect(await screen.findByText('Messages are back at noon.')).toBeTruthy();
    expect(screen.queryByText('Messages are paused for now. Try again later.')).toBeNull();

    await draw('threadSuspended');
    expect(
      await screen.findByText("Your account is suspended, so you can't make changes."),
    ).toBeTruthy();
    expect(screen.queryByTestId('messages.wait-error')).toBeNull();
  });

  it('tells the offerer the candidate is not verified', async () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      await draw('threadHelpWaiting', viewport);
      const line = screen.getByTestId('messages.unverified');
      expect(line.textContent).toBe('Not verified as a candidate.');
      // Plain words under the bar and above the messages: no notice, and nothing to press.
      expect(line.getAttribute('role')).toBeNull();
      expect(line.closest('[role="status"], [role="alert"], a, [role="button"]')).toBeNull();
      expect(follows(screen.getByTestId('messages.thread-profile'), line)).toBe(true);
      expect(follows(line, screen.getByTestId('messages.thread'))).toBe(true);
      expect(screen.getByTestId('messages.thread').contains(line)).toBe(false);
    }
    // It stays once the candidate has answered, while no claim is approved.
    await draw('threadHelpReplied');
    expect(screen.getByTestId('messages.unverified').textContent).toBe(
      'Not verified as a candidate.',
    );
    // With no connection it stands under the line that says so.
    await drawView(
      <ThreadScreenView vm={{ ...readyOf(fixture('threadHelpWaiting')), stale: true }} />,
    );
    expect(
      follows(
        screen.getByTestId('messages.thread-screen-offline-retry'),
        screen.getByTestId('messages.unverified'),
      ),
    ).toBe(true);
    // The candidate is told nothing of the kind, and no other thread is.
    await draw('threadHelpCandidate');
    expect(screen.queryByTestId('messages.unverified')).toBeNull();
    expect(screen.queryByText('Not verified as a candidate.')).toBeNull();
    await draw('threadActive');
    expect(screen.queryByTestId('messages.unverified')).toBeNull();
  });

  it('closes the composer until the candidate replies', async () => {
    await draw('threadHelpWaiting');
    // An active conversation the help gate holds: the one sentence, and nothing to send with.
    expect(readyOf(fixture('threadHelpWaiting')).data.conversation?.state).toBe('active');
    const wait = await screen.findByTestId('messages.wait-error');
    expect(wait.textContent).toBe(WAIT);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(screen.queryByTestId('messages.send')).toBeNull();
    expect(screen.queryByTestId('messages.attach')).toBeNull();
    // The offer itself is an ordinary bubble of the viewer's own.
    expect(bubbles().map((bubble) => bubble.textContent)).toEqual([
      "I'd like to help with your campaign",
    ]);

    // Once the candidate has answered, the composer is back.
    await draw('threadHelpReplied');
    fireEvent.change(await field(), { target: { value: 'Fixture ping.' } });
    expect(screen.getByTestId('messages.send')).toBeTruthy();
    expect(screen.queryByTestId('messages.wait-error')).toBeNull();
    expect(screen.queryByText(WAIT)).toBeNull();

    // The candidate can answer from the start.
    await draw('threadHelpCandidate');
    expect(await field()).toBeTruthy();
    expect(screen.queryByTestId('messages.wait-error')).toBeNull();
    expect(bubbles().map((bubble) => bubble.textContent)).toEqual([
      "I'd like to help with your campaign",
    ]);
  });

  it('keeps links as text', async () => {
    await draw('threadHelpReplied');
    const thread = screen.getByTestId('messages.thread');
    const reply = within(thread).getByText(/https:\/\/example\.test\/volunteer/);
    // The address is read, and nothing makes it a link.
    expect(reply.textContent).toBe(
      'Thank you. The sign-up sheet is at https://example.test/volunteer',
    );
    expect(reply.closest('a, [role="link"]')).toBeNull();
    expect(screen.queryAllByTestId('messages.bubble-link')).toHaveLength(0);
    expect(thread.querySelectorAll('a')).toHaveLength(0);
    // The same thread with links allowed draws the link: the fixture is what keeps it text.
    await drawView(
      <ThreadScreenView vm={withComposer('threadHelpReplied', { linksAllowed: true })} />,
    );
    expect(
      within(screen.getByTestId('messages.thread'))
        .getAllByTestId('messages.bubble-link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['https://example.test/volunteer']);
  });

  it('new pair', async () => {
    await draw('threadNew');
    expect(screen.getByTestId('messages.thread-new').textContent).toBe(
      "They don't follow you, so this goes to their requests as text only.",
    );
    expect(screen.queryByTestId('messages.seen')).toBeNull();
    expect(bubbles()).toHaveLength(0);
    // The composer is there, with no photo button in what will be a request.
    expect(await field()).toBeTruthy();
    expect(screen.queryByTestId('messages.attach')).toBeNull();
    // A pair that will talk at once says so.
    await draw('threadNewActive');
    expect(screen.getByTestId('messages.thread-new').textContent).toBe(
      'This starts a conversation.',
    );
    expect(await screen.findByTestId('messages.attach')).toBeTruthy();
    // An existing conversation with messages has no such line.
    await draw('threadActive');
    expect(screen.queryByTestId('messages.thread-new')).toBeNull();
  });

  it('waiting', async () => {
    await draw('threadRequestOutgoing');
    const waiting = screen.getByTestId('messages.waiting');
    expect(waiting.textContent).toBe('Waiting for them to accept.');
    const all = bubbles();
    expect(all).toHaveLength(2);
    expect(follows(all[all.length - 1] as HTMLElement, waiting)).toBe(true);
    expect(screen.queryByTestId('messages.seen')).toBeNull();
    // The composer stays while messages are left.
    expect(await field()).toBeTruthy();
  });

  it('send', async () => {
    const onSend = vi.fn();
    const onDraftChange = vi.fn();
    await drawView(
      <ThreadScreenView vm={withComposer('threadActive', { onSend, onDraftChange })} />,
    );
    const input = await field();
    // Nothing to send yet: no arrow, and nothing that stands in for one.
    expect(screen.queryByTestId('messages.send')).toBeNull();
    fireEvent.change(input, { target: { value: 'Fixture ping.' } });
    expect(onDraftChange).toHaveBeenLastCalledWith('Fixture ping.');
    fireEvent.click(screen.getByTestId('messages.send'));
    expect(onSend.mock.calls).toEqual([['Fixture ping.']]);
    // The field is cleared, the draft with it, and the newest message is brought into view.
    expect(input.value).toBe('');
    expect(onDraftChange).toHaveBeenLastCalledWith('');
    expect(flash.scrollToEnd).toHaveBeenCalledTimes(1);
    // Spaces alone are nothing to send.
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.queryByTestId('messages.send')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('the draft is read once, when the thread opens', async () => {
    const view = await drawView(
      <ThreadScreenView vm={withComposer('threadActive', { readDraft: () => 'A kept line.' })} />,
    );
    const input = await field();
    expect(input.value).toBe('A kept line.');
    fireEvent.change(input, { target: { value: 'A kept line. And more.' } });
    // A later draft from the view-model does not replace what is being typed.
    view.rerender(at(withComposer('threadActive', { readDraft: () => 'Something else.' })));
    expect(input.value).toBe('A kept line. And more.');
  });

  it('send waits for a photo that is uploading, and a ready photo or a shared item sends alone', async () => {
    const onSend = vi.fn();
    await drawView(<ThreadScreenView vm={withComposer('threadAttachmentUploading', { onSend })} />);
    expect(screen.queryByTestId('messages.send')).toBeNull();
    expect(screen.getByTestId('messages.attachment-status').textContent).toBe('Uploading, 40%');
    // Text does not make up for a photo that is not there yet.
    fireEvent.change(await field(), { target: { value: 'With words.' } });
    expect(screen.queryByTestId('messages.send')).toBeNull();
    fireEvent.keyDown(await field(), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();

    const onRemoveAttachment = vi.fn();
    await drawView(
      <ThreadScreenView vm={withComposer('threadAttachment', { onSend, onRemoveAttachment })} />,
    );
    // It goes by the arrow, as words do, and no button says so in words.
    const ready = await screen.findByTestId('messages.send');
    expect(ready.getAttribute('aria-label')).toBe('Send');
    expect(screen.queryByText(/^Send/)).toBeNull();
    expect(screen.queryByTestId('messages.attachment-status')).toBeNull();
    const remove = screen.getByTestId('messages.attachment-remove');
    expect(remove.getAttribute('aria-label')).toBe('Remove photo');
    fireEvent.click(remove);
    expect(onRemoveAttachment).toHaveBeenCalledTimes(1);
    fireEvent.click(ready);
    expect(onSend.mock.calls).toEqual([['']]);

    onSend.mockClear();
    await drawView(<ThreadScreenView vm={withComposer('threadSharing', { onSend })} />);
    const sharing = await screen.findByTestId('messages.send');
    expect(screen.queryByText(/^Send/)).toBeNull();
    // The item that is sent is shown as its card, which opens nothing from here.
    const attached = screen.getByTestId('messages.attachment');
    expect(within(attached).getByText('City Council, Ward 3')).toBeTruthy();
    expect(within(attached).queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByTestId('messages.attachment-remove').getAttribute('aria-label')).toBe(
      'Remove shared item',
    );
    fireEvent.click(sharing);
    expect(onSend.mock.calls).toEqual([['']]);
  });

  it('a failed upload says so beside the photo, offers a second try, and send waits', async () => {
    const onRetryAttachment = vi.fn();
    await drawView(
      <ThreadScreenView vm={withComposer('threadAttachmentFailed', { onRetryAttachment })} />,
    );
    expect((await screen.findByTestId('messages.attachment-status')).textContent).toBe(
      'Not uploaded.',
    );
    fireEvent.change(await field(), { target: { value: 'With words.' } });
    expect(screen.queryByTestId('messages.send')).toBeNull();
    fireEvent.click(screen.getByTestId('messages.attachment-retry'));
    expect(onRetryAttachment).toHaveBeenCalledTimes(1);
  });

  it('"+" asks for what is chosen, where something can be sent', async () => {
    const onAttach = vi.fn();
    await drawView(<ThreadScreenView vm={withComposer('threadActive', { onAttach })} />);
    fireEvent.click(await screen.findByTestId('messages.attach'));
    fireEvent.click(await screen.findByTestId('messages.attach-menu-file'));
    expect(onAttach.mock.calls).toEqual([['file']]);
    await drawView(
      <ThreadScreenView vm={withComposer('threadActive', { onAttach, canAttach: false })} />,
    );
    expect(await field()).toBeTruthy();
    expect(screen.queryByTestId('messages.attach')).toBeNull();
  });

  it('the composer stays in use without a connection', async () => {
    const onSend = vi.fn();
    const stale: Ready = { ...withComposer('threadActive', { onSend }), stale: true };
    await drawView(<ThreadScreenView vm={stale} />);
    expect(screen.getByText('No connection.')).toBeTruthy();
    fireEvent.change(await field(), { target: { value: 'Sent from a tunnel.' } });
    fireEvent.click(await screen.findByTestId('messages.send'));
    expect(onSend.mock.calls).toEqual([['Sent from a tunnel.']]);
  });

  it('bubble states', async () => {
    await draw('threadPending');
    const pending = bubbles().at(-1) as HTMLElement;
    expect(within(pending).getByText('Sending')).toBeTruthy();
    expect(pending.getAttribute('aria-label')).toMatch(/Sending$/);

    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    const failedReady = readyOf(fixtures.threadFailed);
    await drawView(
      <ThreadScreenView
        vm={withData('threadFailed', {
          messages: {
            ...failedReady.data.messages,
            items: failedReady.data.messages.items.map((entry) =>
              entry.local === 'failed' ? { ...entry, onRetry, onDiscard } : entry,
            ),
          },
        })}
      />,
    );
    // A refusal says why; a request that never left says only that it was not sent.
    expect(screen.getByText(`Not sent. ${WAIT}`)).toBeTruthy();
    expect(screen.getByText('Not sent.')).toBeTruthy();
    const retries = screen.getAllByTestId('messages.bubble-retry');
    const discards = screen.getAllByTestId('messages.bubble-discard');
    expect(retries).toHaveLength(2);
    expect(discards).toHaveLength(2);
    fireEvent.click(retries[1] as HTMLElement);
    fireEvent.click(discards[0] as HTMLElement);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);

    await draw('threadPhotoProcessing');
    expect(screen.getByText('Processing')).toBeTruthy();
    await draw('threadPhotoBlocked');
    expect(
      screen.getByText('This photo did not pass our check, so your message was not sent.'),
    ).toBeTruthy();
    await draw('threadRemoved');
    expect(screen.getAllByText('Message removed')).toHaveLength(2);
    await draw('threadSharedUnavailable');
    expect(screen.getByText('No longer available.')).toBeTruthy();
    expect(within(screen.getByTestId('messages.thread')).queryAllByRole('link')).toHaveLength(0);
  });

  it('a message that was not sent plays the warning haptic once, as it fails', async () => {
    const WARNING = { method: 'notify', kind: 'warning' };
    const failed = readyOf(fixtures.threadFailed);
    /** The failed thread with the sends named by `ids` still on their way. */
    const sending = (ids: readonly string[]): Ready => ({
      ...failed,
      data: {
        ...failed.data,
        messages: {
          ...failed.data.messages,
          items: failed.data.messages.items.map((entry) =>
            entry.local === 'failed' && ids.includes(entry.message.id)
              ? { ...entry, local: 'pending' as const }
              : entry,
          ),
        },
      },
    });
    const unsentIds = failed.data.messages.items
      .filter((entry) => entry.local === 'failed')
      .map((entry) => entry.message.id);
    expect(unsentIds).toHaveLength(2);
    const [first = '', second = ''] = unsentIds;
    hapticsFake.reset();
    resetHapticGap();

    // A thread opened with a message that had already failed says nothing new.
    const view = await drawView(<ThreadScreenView vm={sending([second])} />);
    expect(hapticsFake.calls).toEqual([]);
    // The send on its way fails: felt once.
    resetHapticGap();
    view.rerender(at(failed));
    expect(hapticsFake.calls).toEqual([WARNING]);
    // The same thread drawn again is not felt again.
    resetHapticGap();
    view.rerender(at({ ...failed, data: { ...failed.data } }));
    expect(hapticsFake.calls).toEqual([WARNING]);
    // A retry is a send on its way, which plays nothing; failing again is felt again.
    resetHapticGap();
    view.rerender(at(sending([first])));
    expect(hapticsFake.calls).toEqual([WARNING]);
    resetHapticGap();
    view.rerender(at(failed));
    expect(hapticsFake.calls).toEqual([WARNING, WARNING]);

    // A thread with nothing unsent plays nothing.
    hapticsFake.reset();
    resetHapticGap();
    await draw('threadActive');
    expect(hapticsFake.calls).toEqual([]);
  });

  it('photos are named by whose they are, and shared items are cards', async () => {
    await draw('threadPhoto');
    const photos = screen.getAllByTestId('messages.bubble-photo');
    expect(photos).toHaveLength(2);
    expect(await screen.findByRole('img', { name: 'Photo from Dana Okafor' })).toBeTruthy();
    expect(await screen.findByRole('img', { name: 'Your photo' })).toBeTruthy();

    await draw('threadSharedKinds');
    const cards = screen.getAllByTestId('messages.shared');
    expect(cards).toHaveLength(4);
    expect(cards.map((card) => card.getAttribute('role'))).toEqual([
      'link',
      'link',
      'link',
      'link',
    ]);
    expect(cards[1]?.getAttribute('href')).toBe('/c/cruz-fixture');
    expect(cards[2]?.getAttribute('href')).toBe('/u/carol.wynn');
  });

  it('links can be followed where the conversation lets them', async () => {
    await draw('threadLinks');
    const links = within(screen.getByTestId('messages.thread')).getAllByTestId(
      'messages.bubble-link',
    );
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.getAttribute('href')).toBe('https://example.test/filing');
      expect(link.getAttribute('target')).toBe('_blank');
    }
    // The same words where links are not allowed are text.
    await drawView(<ThreadScreenView vm={withComposer('threadLinks', { linksAllowed: false })} />);
    expect(screen.queryAllByTestId('messages.bubble-link')).toHaveLength(0);
    expect(screen.getByTestId('messages.thread').querySelectorAll('a')).toHaveLength(0);
  });

  it('menus and dialogs', async () => {
    const onToggleMute = vi.fn();
    const onDeleteConversation = vi.fn();
    const onOpenReport = vi.fn();
    const onOpenBlock = vi.fn();
    const removed: string[] = [];
    const reported: string[] = [];
    const ready = readyOf(fixtures.threadActive);
    const items: ThreadMessage[] = ready.data.messages.items.map((entry) => ({
      ...entry,
      onRemove: entry.message.isOwn
        ? () => {
            removed.push(entry.message.id);
          }
        : null,
      onReport: entry.message.isOwn
        ? null
        : () => {
            reported.push(entry.message.id);
          },
    }));
    const vm = withData('threadActive', {
      messages: { ...ready.data.messages, items },
      onToggleMute,
      onDeleteConversation,
      report: { ...ready.data.report, onOpen: onOpenReport },
      block: { ...ready.data.block, onOpen: onOpenBlock },
    });
    await drawView(<ThreadScreenView vm={vm} />);
    const conversationId = ready.data.conversation?.id ?? '';
    const otherId = ready.data.other.user.id;

    // The conversation's menu, from the bar's button.
    const opener = screen.getByTestId('messages.menu');
    expect(opener.getAttribute('aria-label')).toBe('Conversation options');
    expect(screen.queryByTestId('messages.menu-list')).toBeNull();
    fireEvent.click(opener);
    const menu = screen.getByTestId('messages.menu-list');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((row) => row.textContent),
    ).toEqual(['Mute', 'Report conversation', 'Block @dana.okafor', 'Delete conversation']);
    expectControlsNamed('menu');
    // Choosing a row closes the menu first.
    fireEvent.click(screen.getByTestId('messages.menu-list-mute'));
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('messages.menu-list')).toBeNull();

    fireEvent.click(opener);
    fireEvent.click(screen.getByTestId('messages.menu-list-report'));
    expect(onOpenReport.mock.calls).toEqual([[{ type: 'conversation', id: conversationId }]]);
    fireEvent.click(opener);
    fireEvent.click(screen.getByTestId('messages.menu-list-block'));
    expect(onOpenBlock.mock.calls).toEqual([[{ userId: otherId, handle: 'dana.okafor' }]]);

    // Delete asks first, and Cancel deletes nothing.
    fireEvent.click(opener);
    fireEvent.click(screen.getByTestId('messages.menu-list-delete'));
    expect(screen.queryByTestId('messages.menu-list')).toBeNull();
    const dialog = screen.getByTestId('messages.delete-dialog');
    expect(within(dialog).getByText('Delete this conversation?')).toBeTruthy();
    expect(
      within(dialog).getByText('It is removed for you only. The other person keeps their copy.'),
    ).toBeTruthy();
    expectControlsNamed('delete dialog');
    fireEvent.click(within(dialog).getByTestId('messages.dialog-cancel'));
    expect(onDeleteConversation).not.toHaveBeenCalled();
    fireEvent.click(opener);
    fireEvent.click(screen.getByTestId('messages.menu-list-delete'));
    const confirm = screen.getByTestId('messages.delete-confirm');
    expect(confirm.textContent).toBe('Delete');
    fireEvent.click(confirm);
    expect(onDeleteConversation).toHaveBeenCalledTimes(1);

    // A message's menu, from its more button: one's own can be removed, the other's reported.
    const mores = screen.getAllByTestId('messages.bubble-more');
    expect(mores).toHaveLength(items.length);
    fireEvent.click(mores[1] as HTMLElement);
    const own = screen.getByTestId('messages.bubble-menu');
    expect(
      within(own)
        .getAllByRole('menuitem')
        .map((row) => row.textContent),
    ).toEqual(['Remove message']);
    // No message can be copied from its menu.
    expect(within(own).queryByText(/copy/i)).toBeNull();
    fireEvent.click(screen.getByTestId('messages.bubble-menu-remove'));
    expect(screen.queryByTestId('messages.bubble-menu')).toBeNull();
    const removeDialog = screen.getByTestId('messages.remove-dialog');
    expect(within(removeDialog).getByText('Remove this message?')).toBeTruthy();
    expect(
      within(removeDialog).getByText(
        'It is removed for both of you. A report filed within 14 days can still include it.',
      ),
    ).toBeTruthy();
    expect(removed).toEqual([]);
    const confirmRemove = screen.getByTestId('messages.remove-confirm');
    expect(confirmRemove.textContent).toBe('Remove');
    fireEvent.click(confirmRemove);
    // The message whose menu was opened, and no other.
    expect(removed).toEqual([items[1]?.message.id]);

    fireEvent.click(mores[0] as HTMLElement);
    expect(
      within(screen.getByTestId('messages.bubble-menu'))
        .getAllByRole('menuitem')
        .map((row) => row.textContent),
    ).toEqual(['Report message']);
    fireEvent.click(screen.getByTestId('messages.bubble-menu-report'));
    expect(reported).toEqual([items[0]?.message.id]);
  });

  it('the menu of a request, of a muted thread and of a new pair', async () => {
    await draw('threadRequestIncoming');
    fireEvent.click(screen.getByTestId('messages.menu'));
    expect(
      within(screen.getByTestId('messages.menu-list'))
        .getAllByRole('menuitem')
        .map((row) => row.textContent),
    ).toEqual(['Report conversation', 'Block @test_longname']);

    await draw('threadMuted');
    fireEvent.click(screen.getByTestId('messages.menu'));
    expect(screen.getByTestId('messages.menu-list-mute').textContent).toBe('Unmute');

    // A pair with no conversation yet has nothing to mute, report or delete.
    await draw('threadNew');
    fireEvent.click(screen.getByTestId('messages.menu'));
    expect(
      within(screen.getByTestId('messages.menu-list'))
        .getAllByRole('menuitem')
        .map((row) => row.textContent),
    ).toEqual(['Block @carol.wynn']);
  });

  it('toasts once per seq', async () => {
    const view = await drawView(<ThreadScreenView vm={fixture('threadAttachmentFailed')} />);
    expect(toasts.show.mock.calls).toEqual([
      [{ kind: 'warning', text: 'A message holds one photo, video or file.' }],
    ]);
    // The same message drawn again is not said again.
    view.rerender(at(withData('threadAttachmentFailed', {})));
    expect(toasts.show).toHaveBeenCalledTimes(1);
    // A new one is.
    view.rerender(at(withData('threadAttachmentFailed', { toast: { seq: 2, kind: 'notSaved' } })));
    expect(toasts.show).toHaveBeenCalledTimes(2);
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: 'The file could not be saved. Try again.',
    });
    view.rerender(
      at(
        withData('threadAttachmentFailed', {
          toast: { seq: 3, kind: 'error', code: 'request_text_only' },
        }),
      ),
    );
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: 'Message requests can only contain text.',
    });
    view.rerender(
      at(
        withData('threadAttachmentFailed', {
          toast: { seq: 4, kind: 'attachment', notice: 'photosBlocked' },
        }),
      ),
    );
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'warning',
      text: 'Photo access is off for this app. Allow it in Settings to choose photos.',
    });
    expect(toasts.show).toHaveBeenCalledTimes(4);
    // A thread with nothing to say shows none.
    toasts.show.mockClear();
    await draw('threadActive');
    expect(toasts.show).not.toHaveBeenCalled();
  });

  it('not found', async () => {
    await draw('threadNotFound');
    const state = screen.getByTestId('messages.thread-not-found');
    expect(within(state).getByText('This conversation is not available.')).toBeTruthy();
    expect(screen.queryByTestId('messages.thread-retry')).toBeNull();
    expect(screen.queryByTestId('messages.menu')).toBeNull();
    // The way back stays.
    expect(screen.getByTestId('shell.app-bar-back')).toBeTruthy();

    const onRetry = vi.fn();
    await drawView(<ThreadScreenView vm={{ status: 'error', code: 'internal', onRetry }} />);
    // The heading says what happened, and the code's sentence stands under it.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("This didn't load.");
    expect(screen.getByText('Something went wrong on our side. Try again.')).toBeTruthy();
    const retry = screen.getByTestId('messages.thread-retry');
    expect(retry.textContent).toBe('Try again');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('messages.thread-not-found')).toBeNull();

    const onRetryOffline = vi.fn();
    await drawView(<ThreadScreenView vm={{ status: 'offline', onRetry: onRetryOffline }} />);
    expect(screen.getByText('No connection.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('messages.thread-retry'));
    expect(onRetryOffline).toHaveBeenCalledTimes(1);
  });

  it('loading draws four blocks and no thread', async () => {
    await draw('threadLoading');
    const loading = screen.getByTestId('messages.thread-loading');
    expect(within(loading).getAllByRole('progressbar', { hidden: true })).toHaveLength(4);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
  });

  it('older messages: two blocks while they load, a notice with a retry when they fail', async () => {
    await draw('threadOlderLoading');
    const older = screen.getByTestId('messages.older-loading');
    expect(within(older).getAllByRole('progressbar', { hidden: true })).toHaveLength(2);
    // Above the oldest message.
    expect(follows(older, bubbles()[0] as HTMLElement)).toBe(true);

    const onRetryMore = vi.fn();
    const ready = readyOf(fixtures.threadOlderFailed);
    await drawView(
      <ThreadScreenView
        vm={withData('threadOlderFailed', { messages: { ...ready.data.messages, onRetryMore } })}
      />,
    );
    const notice = screen.getByRole('alert');
    expect(follows(notice, bubbles()[0] as HTMLElement)).toBe(true);
    fireEvent.click(screen.getByTestId('messages.thread-retry-more'));
    expect(onRetryMore).toHaveBeenCalledTimes(1);
  });

  it('the list tells the view-model which messages are on screen', async () => {
    const onVisibleChange = vi.fn();
    await drawView(<ThreadScreenView vm={withData('threadActive', { onVisibleChange })} />);
    const handed = flash.state.handed as Handed;
    const rows = handed.data ?? [];
    act(() => {
      handed.onViewableItemsChanged?.({
        viewableItems: rows.map((item, index) => ({ item, index })),
        changed: [],
      });
    });
    // Messages only: a stamp and "Seen" are no message.
    const ids = readyOf(fixtures.threadActive).data.messages.items.map((entry) => entry.message.id);
    expect(onVisibleChange).toHaveBeenLastCalledWith(ids);
    expect(rows.length).toBeGreaterThan(ids.length);
  });

  it('announce', async () => {
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const ready = readyOf(fixtures.threadActive);
    const view = await drawView(<ThreadScreenView vm={fixture('threadActive')} />);
    // History is not news.
    expect(announce).not.toHaveBeenCalled();
    const [first] = ready.data.messages.items;
    if (first === undefined) throw new Error('the fixture has messages');
    const arrived: ThreadMessage = {
      ...first,
      message: {
        ...first.message,
        id: '019ab000-0000-7000-8000-000000004899',
        body: 'One more thing.',
        createdAt: '2026-11-16T16:40:00.000Z',
      },
      enter: 'incoming',
    };
    const items = [...ready.data.messages.items, arrived];
    view.rerender(at(withData('threadActive', { messages: { ...ready.data.messages, items } })));
    expect(announce.mock.calls).toEqual([['New message from Dana Okafor.']]);
    // Drawn again, it is not said again.
    view.rerender(
      at(withData('threadActive', { messages: { ...ready.data.messages, items: [...items] } })),
    );
    expect(announce).toHaveBeenCalledTimes(1);
    // One's own send is not announced.
    const own: ThreadMessage = {
      ...arrived,
      message: { ...arrived.message, id: '019ab000-0000-7000-8000-000000004900', isOwn: true },
      enter: 'sent',
    };
    view.rerender(
      at(
        withData('threadActive', { messages: { ...ready.data.messages, items: [...items, own] } }),
      ),
    );
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('keeps the composer last in the thread at expanded', async () => {
    await draw('threadActive', EXPANDED);
    const composer = await field();
    const drawn = bubbles();
    expect(drawn.length).toBeGreaterThan(0);
    for (const bubble of drawn) {
      expect(follows(bubble, composer)).toBe(true);
    }
    // The composer stands in the thread's own screen, after its list.
    const thread = screen.getByTestId('messages.thread');
    expect(follows(thread, composer)).toBe(true);
    expect(screen.getByTestId('messages.thread-screen').contains(composer)).toBe(true);
  });

  it("a received message's menu box is as wide as a menu", async () => {
    await draw('threadActive', EXPANDED);
    const items = readyOf(fixtures.threadActive).data.messages.items;
    const own = items.map((entry) => entry.message.isOwn);
    expect(new Set(own).size).toBe(2);
    const widths = screen
      .getAllByTestId('messages.bubble-anchor')
      .map((box) => window.getComputedStyle(box).width);
    // A menu lines its end edge up with its box's: under a box as wide as itself it starts at the
    // received message's own edge, in the thread, and not over the list beside it.
    expect(widths).toEqual(own.map((mine) => `${String(mine ? size.target : size.popoverMin)}px`));
  });

  it('expanded', async () => {
    await draw('threadActive', EXPANDED);
    expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getByTestId('messages.menu')).toBeTruthy();
    // No state of a chat draws the chair, which has red in it.
    await draw('threadNotFound', EXPANDED);
    expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
    expect(screen.getByTestId('messages.thread-not-found').querySelector('svg')).toBeNull();
    await draw('threadNotFound', COMPACT);
    expect(screen.getByTestId('messages.thread-not-found').querySelector('svg')).toBeNull();
  });
});

describe('ThreadScreenPreview and MessagesSplitPreview', () => {
  const list = inboxFixtures.inboxReady;

  it('a thread stands beside the list of conversations on a wide screen, and alone below it', async () => {
    await drawView(<ThreadScreenPreview vm={fixtures.threadActive} list={list} />, EXPANDED);
    const pane = screen.getByTestId('messages.list-pane');
    expect(within(pane).getAllByTestId('messages.row').length).toBeGreaterThan(0);
    expect(screen.getByTestId('messages.thread')).toBeTruthy();
    expect(within(pane).queryByTestId('messages.thread')).toBeNull();
    // One page, one main landmark: the thread's.
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();

    await drawView(<ThreadScreenPreview vm={fixtures.threadActive} list={list} />, COMPACT);
    expect(screen.queryByTestId('messages.list-pane')).toBeNull();
    expect(screen.queryAllByTestId('messages.row')).toHaveLength(0);
    expect(screen.getByTestId('messages.thread')).toBeTruthy();
    expect(screen.getByTestId('shell.app-bar-back')).toBeTruthy();
  });

  it('the wide inbox is the two panes with a thread open, and the inbox alone below it', async () => {
    await drawView(
      <MessagesSplitPreview vm={inboxFixtures.inboxExpanded} thread={fixtures.threadActive} />,
      EXPANDED,
    );
    const pane = screen.getByTestId('messages.list-pane');
    // The open thread's row is the marked one.
    expect(
      within(pane)
        .getAllByTestId('messages.row')
        .filter((row) => row.getAttribute('aria-current') !== null),
    ).toHaveLength(1);
    expect(screen.getByTestId('messages.thread')).toBeTruthy();
    expect(screen.queryByTestId('messages.pane-empty')).toBeNull();
    expect(screen.getAllByRole('main')).toHaveLength(1);

    await drawView(
      <MessagesSplitPreview vm={inboxFixtures.inboxExpanded} thread={fixtures.threadActive} />,
      COMPACT,
    );
    expect(screen.getByTestId('messages.inbox-screen')).toBeTruthy();
    expect(screen.queryByTestId('messages.thread')).toBeNull();
  });
});

describe('the field of a conversation beside the list', () => {
  it('is ready to type in on a desktop, and says whom the message is for', async () => {
    const list = inboxFixtures.inboxReady;
    await drawView(<ThreadScreenPreview vm={fixtures.threadActive} list={list} />, EXPANDED);
    const vm = fixtures.threadActive;
    if (vm.status !== 'ready') throw new Error('the fixture is a loaded thread');
    const { user } = vm.data.other;
    const typed = await field();
    expect(typed.placeholder).toBe(`Message ${user.name ?? user.handle}`);
    expect(document.activeElement).toBe(typed);
  });

  it('waits for a press on a touch screen, however wide it is', async () => {
    linksFake.setFinePointer(false);
    const list = inboxFixtures.inboxReady;
    await drawView(<ThreadScreenPreview vm={fixtures.threadActive} list={list} />, EXPANDED);
    expect(document.activeElement).not.toBe(await field());
  });

  it('waits for a press on a phone', async () => {
    const list = inboxFixtures.inboxReady;
    await drawView(<ThreadScreenPreview vm={fixtures.threadActive} list={list} />, COMPACT);
    const typed = await field();
    expect(typed.placeholder).toBe('Message');
    expect(document.activeElement).not.toBe(typed);
  });
});

describe('a window that changes its width', () => {
  it('keeps the message that is being typed, and the focus in its field', async () => {
    const list = inboxFixtures.inboxReady;
    for (const [first, ...rest] of [
      [COMPACT, EXPANDED, COMPACT],
      [EXPANDED, COMPACT, EXPANDED],
    ] as const) {
      await drawView(<ThreadScreenPreview vm={fixtures.threadActive} list={list} />, first);
      const typed = await field();
      fireEvent.change(typed, { target: { value: 'Not sent yet' } });
      act(() => {
        typed.focus();
      });
      for (const [width, height] of rest) {
        setViewport(width, height);
        expect(screen.getByTestId('messages.composer'), String(width)).toBe(typed);
        expect(typed.value).toBe('Not sent yet');
        expect(document.activeElement, String(width)).toBe(typed);
      }
    }
  });
});

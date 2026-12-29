import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, useImperativeHandle } from 'react';
import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { setViewerPresence } from '@/lib/viewer';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { linksFake } from '@/test/platform/links';
import { storage, storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls, setCanGoBack, setRoute } from '@/test/router-mock';
import type * as ToastModule from '@/ui/components/toast';
import { TABS_OVERHANG } from '@/ui/components/tabs';
import { radius } from '@/ui/tokens';

import * as fixtures from '../view-models/inbox.fixtures';
import type { InboxReady, InboxViewModel } from '../view-models/inbox.types';
import * as threadFixtures from '../view-models/thread.fixtures';

import { InboxScreenView, RequestsScreenView } from './inbox-screen';
import { MessagesSplitPreview } from './thread-screen-preview';
import { loadInboxReady } from '../components/inbox-ready-loader';
import { loadThreadReady } from '../components/thread-ready-loader';

/** The two methods of the library's list that the screen's list calls. */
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

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws every item takes its place.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { ref, data, renderItem, keyExtractor } = props;
    // The stand-in draws no scroll element, so there is nothing to scroll and no node to give.
    useImperativeHandle(
      ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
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

// The image library does not load in this environment. This stands in for its view: a photo is
// decoration here, and the row's name says whose it is.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
}));

// The toasts the screen asks for; everything else of the module is its own.
const toasts = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@/ui/components/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof ToastModule>();
  return { ...actual, showToast: toasts.show };
});

type Ready = Extract<InboxViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, InboxViewModel>> = fixtures;
const INBOX_NAMES = Object.keys(FIXTURES).filter((name) => name.startsWith('inbox'));
const REQUESTS_NAMES = Object.keys(FIXTURES).filter((name) => name.startsWith('requests'));
/** Under an hour after the fixtures' newest message, so every age is a fixed one. */
const NOW = new Date('2026-11-16T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], [role="tab"], a, input';

function viewOf(name: string, vm: InboxViewModel): ReactElement {
  return name.startsWith('requests') ? <RequestsScreenView vm={vm} /> : <InboxScreenView vm={vm} />;
}

/** Renders one view in a window, in place of whatever was drawn before. */
function drawView(
  view: ReactElement,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): ReturnType<typeof renderWithProviders> {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  return renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>{view}</NowOverrideContext.Provider>,
    options,
  );
}

function fixture(name: string): InboxViewModel {
  const vm = FIXTURES[name];
  if (vm === undefined) {
    throw new Error(`no fixture ${name}`);
  }
  return vm;
}

/** Draws one named fixture with the view its name asks for. */
function draw(name: string, viewport: readonly [number, number] = COMPACT): void {
  drawView(viewOf(name, fixture(name)), viewport);
}

function readyOf(vm: InboxViewModel): Ready {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

/** A ready fixture with its data changed as given. */
function withData(name: string, data: Partial<InboxReady>): Ready {
  const ready = readyOf(fixture(name));
  return { ...ready, data: { ...ready.data, ...data } };
}

function rows(): HTMLElement[] {
  return screen.queryAllByTestId('messages.row');
}

/** Every control drawn, in the page and in a sheet over it, carries a name, a role and an id. */
function expectControlsNamed(said: string): void {
  for (const control of document.body.querySelectorAll<HTMLElement>(PRESSABLE)) {
    // An avatar's initials stand over a row's target and are no control; a hidden part is none either.
    if (control.closest('[aria-hidden="true"]') !== null) continue;
    expect(control.getAttribute('data-testid') ?? '', said).toMatch(TEST_ID);
    const name =
      control.getAttribute('aria-label') ??
      control.getAttribute('placeholder') ??
      control.textContent;
    expect(name.trim(), `${said} ${control.getAttribute('data-testid') ?? ''}`).not.toBe('');
  }
}

/** Draws one named fixture in one window and checks what any state of the screen must hold. */
function expectFixture(name: string, viewport: readonly [number, number]): void {
  const vm = fixture(name);
  draw(name, viewport);
  const said = `${name} ${String(viewport[0])}`;
  // The bar's title is the one level 1 heading, and says which list it is.
  const isInbox = !name.startsWith('requests');
  expect(
    screen.getAllByRole('heading', { level: 1 }).map((heading) => heading.textContent),
    said,
  ).toEqual([isInbox ? 'Chats' : 'Requests']);
  // The filters stand over the chats in every state, and never over the requests.
  const filter = vm.status === 'ready' ? vm.data.chats.filter : 'all';
  expect(
    screen
      .queryAllByRole('tab')
      .filter((tab) => tab.getAttribute('aria-selected') === 'true')
      .map((tab) => tab.getAttribute('data-testid')),
    said,
  ).toEqual(isInbox ? [`messages.filter-${filter}`] : []);
  expectControlsNamed(said);
  if (vm.status === 'ready') {
    // One row for each chat, or for each request.
    const list = screen.getByTestId(isInbox ? 'messages.inbox' : 'messages.requests');
    expect(within(list).queryAllByTestId('messages.row'), said).toHaveLength(
      (isInbox ? vm.data.chats.list : vm.data.conversations).items.length,
    );
  } else {
    expect(rows(), said).toHaveLength(0);
  }
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await Promise.all([loadInboxReady(), loadThreadReady()]);
}, 60_000);

beforeAll(() => {
  markNavigationReady();
});

afterEach(() => {
  cleanup();
  resetRouterMock();
  toasts.show.mockClear();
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

describe('InboxScreenView and RequestsScreenView', () => {
  it('the fixtures hold the states', () => {
    expect(INBOX_NAMES).toEqual(
      expect.arrayContaining([
        'inboxLoading',
        'inboxReady',
        'inboxEmpty',
        'inboxPaused',
        'inboxPicker',
        'inboxPickerSharing',
        'inboxPickerLoading',
        'inboxPickerEmpty',
        'inboxExpanded',
        'inboxLongNames',
        'inboxError',
        'inboxOffline',
        'inboxStale',
      ]),
    );
    expect(REQUESTS_NAMES).toEqual(
      expect.arrayContaining([
        'requestsLoading',
        'requestsReady',
        'requestsEmpty',
        'requestsError',
        'requestsOffline',
        'requestsStale',
      ]),
    );
  });

  // Every fixture renders: one case each, so none waits on the others where the runner is slow.
  for (const name of Object.keys(FIXTURES)) {
    it(`renders every fixture with named controls: ${name}`, () => {
      const errors = vi.spyOn(console, 'error');
      const warnings = vi.spyOn(console, 'warn');
      expectFixture(name, COMPACT);
      expectNamedControls(`${name} at compact`);
      // One screen with a way back.
      expect(screen.getByTestId('messages.inbox-screen')).toBeTruthy();
      expect(screen.queryByTestId('messages.list-pane')).toBeNull();
      expect(screen.queryByTestId('messages.pane-empty')).toBeNull();
      expectFixture(name, EXPANDED);
      expectNamedControls(`${name} at expanded`);
      // The list beside the pane that waits for a thread.
      expect(screen.getByTestId('messages.list-pane')).toBeTruthy();
      expect(screen.getByTestId('messages.pane-empty')).toBeTruthy();
      expect(screen.queryByTestId('messages.inbox-screen')).toBeNull();
      expect(errors).not.toHaveBeenCalled();
      expect(warnings).not.toHaveBeenCalled();
      errors.mockRestore();
      warnings.mockRestore();
    });
  }

  it('renders in the dark theme', () => {
    const errors = vi.spyOn(console, 'error');
    for (const name of ['inboxReady', 'inboxExpanded', 'inboxPicker', 'requestsReady']) {
      for (const viewport of [COMPACT, EXPANDED]) {
        drawView(viewOf(name, fixture(name)), viewport, { theme: 'dark' });
        expect(rows().length, name).toBeGreaterThan(0);
      }
    }
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('rows', () => {
    draw('inboxReady');
    const drawn = rows();
    expect(drawn.map((row) => row.getAttribute('href'))).toEqual(
      readyOf(fixtures.inboxReady).data.chats.list.items.map((entry) => entry.href),
    );
    // What kind, when, who and what, as the row shows them, with the unread and the muted chats
    // saying so.
    expect(
      drawn.map((row) => (row.getAttribute('aria-label') ?? '').replace(/\d+:\d+\s[AP]M/u, 'TIME')),
    ).toEqual([
      'Discussion · Cedar Bend. TIME. School Board, District 3. Lee · Is there an agenda yet?',
      'Unread. Direct message. TIME. Dana Okafor. Are you still thinking about the water board seat? I can help with signatures.',
      'Unread. Group. TIME. Neighbors for Cedar Bend. Jo · I can bring copies.',
      'Direct message. TIME. Carol Wynn. You · Thanks, I will read the filing guide tonight.. Muted',
      'Discussion · Officeholder. Yesterday. Lee Fixture. Start the conversation',
      'Group. Friday. Library petition. Sam · File',
      'Discussion. Nov 2. City Council, Ward 2. Start the conversation',
    ]);
    expect(screen.getAllByTestId('messages.row-dot')).toHaveLength(2);
    // No row is the open thread on a phone.
    expect(drawn.filter((row) => row.getAttribute('aria-current') !== null)).toHaveLength(0);
  });

  it('renders a help thread like any row', () => {
    draw('inboxHelpThread');
    const [first] = rows();
    if (first === undefined) throw new Error('a row is drawn');
    // The viewer's own first message, said as any message of theirs is.
    expect(within(first).getByText("You · I'd like to help with your campaign")).toBeTruthy();
    // Nothing marks it apart from the rows under it: no dot, no tag, no notice.
    expect(within(first).queryByTestId('messages.row-dot')).toBeNull();
    expect(first.textContent).not.toMatch(/verified|candidate/i);
  });

  it('filters', () => {
    const onFilter = vi.fn();
    const { chats } = readyOf(fixtures.inboxReady).data;
    drawView(<InboxScreenView vm={withData('inboxReady', { chats: { ...chats, onFilter } })} />);
    expect(screen.getByRole('tablist').getAttribute('aria-label')).toBe('Kinds of chats');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'All',
      'DMs',
      'Groups',
      'Discussions',
    ]);
    fireEvent.click(screen.getByTestId('messages.filter-group'));
    expect(onFilter).toHaveBeenCalledWith('group');
    // The address stays: a filter is no page.
    expect(routerCalls).toEqual([]);

    // One kind alone, in the same rows.
    draw('inboxDms');
    expect(rows().map((row) => within(row).getAllByText('Direct message').length)).toEqual([1, 1]);
  });

  it('a kind that is on its way, or that failed, leaves the page and its filters', () => {
    draw('inboxFilterLoading');
    expect(screen.getByTestId('messages.filter-group').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('messages.inbox').querySelector('[role="progressbar"]')).toBeTruthy();
    expect(screen.queryByText('No groups yet.')).toBeNull();

    const { chats } = readyOf(fixtures.inboxFilterFailed).data;
    const onRetryMore = vi.fn();
    drawView(
      <InboxScreenView
        vm={withData('inboxFilterFailed', {
          chats: { ...chats, list: { ...chats.list, onRetryMore } },
        })}
      />,
    );
    expect(screen.queryByText('No groups yet.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryMore).toHaveBeenCalledTimes(1);
  });

  it('requests stand in a quiet row over the chats, with what waits', () => {
    draw('inboxReady');
    const row = screen.getByTestId('messages.requests-row');
    expect(row.getAttribute('href')).toBe('/messages/requests');
    expect(row.textContent).toContain('Requests');
    expect(row.textContent).toContain('Messages and invitations');
    // Two wait, and the row's name says so.
    expect(row.getAttribute('aria-label')).toContain('2');
    // An invitation counts as a request does.
    drawView(
      <InboxScreenView vm={withData('inboxReady', { counts: { requests: 2, invitations: 3 } })} />,
    );
    expect(screen.getByTestId('messages.requests-row').textContent).toContain('5');
    // Nothing waits: the way there stays, with no number.
    draw('inboxEmpty');
    expect(screen.getByTestId('messages.requests-row').textContent).not.toMatch(/\d/);
  });

  it('the filters end where the chats begin, so a phone reads them first', () => {
    draw('inboxReady');
    const tabs = screen.getByRole('tablist');
    const after = tabs.compareDocumentPosition(screen.getByTestId('messages.inbox'));
    expect(after & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // The row reaches past its box by the room of its focus ring, and that box now holds it.
    const box = [...document.querySelectorAll<HTMLElement>('*')].find(
      (part) => part.style.paddingBottom === `${String(TABS_OVERHANG)}px` && part.contains(tabs),
    );
    expect(box).toBeDefined();
  });

  it('the inbox is a place of its own, and Requests leads back to it', () => {
    draw('inboxReady');
    expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
    // Opened by its address: Back leads to the chats.
    draw('requestsReady');
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    expect(routerCalls).toEqual([{ op: 'replace', path: '/messages' }]);
    resetRouterMock();
    setCanGoBack(true);
    draw('requestsReady');
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
    resetRouterMock();
    draw('requestsReady', EXPANDED);
    fireEvent.click(screen.getByTestId('messages.requests-back'));
    expect(routerCalls.map(({ path }) => path)).toEqual(['/messages']);
  });

  it('new message', () => {
    const onNewMessage = vi.fn();
    drawView(<InboxScreenView vm={withData('inboxReady', { onNewMessage })} />);
    const button = screen.getByTestId('messages.new');
    expect(button.getAttribute('aria-label')).toBe('New chat');
    fireEvent.click(button);
    expect(onNewMessage).toHaveBeenCalledTimes(1);
    // A state with no data offers none.
    draw('inboxLoading');
    expect(screen.queryByTestId('messages.new')).toBeNull();
  });

  it('paused', () => {
    draw('inboxPaused');
    const banner = screen.getByTestId('messages.paused');
    expect(banner.textContent).toContain('Messages are paused for now. Try again later.');
    expect(screen.queryByTestId('messages.new')).toBeNull();
    // The conversations stay readable under it.
    expect(rows()).toHaveLength(7);
    // The message the switch was given takes the sentence's place.
    drawView(
      <InboxScreenView
        vm={withData('inboxPaused', {
          dmsOpen: { enabled: false, message: 'Fixture pause message.' },
        })}
      />,
    );
    expect(screen.getByTestId('messages.paused').textContent).toContain('Fixture pause message.');
    // An empty inbox still says so while paused, and offers no new message.
    drawView(
      <InboxScreenView
        vm={withData('inboxEmpty', { dmsOpen: { enabled: false, message: null } })}
      />,
    );
    expect(screen.getByTestId('messages.paused')).toBeTruthy();
    expect(screen.getByText('No chats yet.')).toBeTruthy();
    expect(screen.queryByTestId('messages.empty-new')).toBeNull();
    // Open, there is no banner.
    draw('inboxReady');
    expect(screen.queryByTestId('messages.paused')).toBeNull();
  });

  it('requests note', () => {
    draw('requestsReady');
    expect(screen.getByTestId('messages.requests-note').textContent).toBe(
      'Requests are text only. The sender is not told whether you saw them.',
    );
    // A hidden first message never shows its words, and a link in a preview is plain text.
    expect(
      rows().map((row) => within(row).getByTestId('messages.row-preview').textContent),
    ).toEqual([
      'Hello, are you the one running for the school board here?',
      'Hidden message',
      'The meeting notes are at https://example.test/a if you want them.',
    ]);
    expect(
      screen.getByTestId('messages.requests').querySelectorAll('a[href^="http"]'),
    ).toHaveLength(0);
    draw('inboxReady');
    expect(screen.queryByTestId('messages.requests-note')).toBeNull();
  });

  it('empty states', () => {
    const onNewMessage = vi.fn();
    drawView(<InboxScreenView vm={withData('inboxEmpty', { onNewMessage })} />);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('No chats yet.');
    expect(screen.getByText('Start a chat or join a discussion from Explore.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('messages.empty-new'));
    expect(onNewMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('messages.empty-explore').getAttribute('href')).toBe('/explore');
    expect(rows()).toHaveLength(0);

    // On a wide screen the pane beside the list offers New chat, once.
    drawView(<InboxScreenView vm={withData('inboxEmpty', { onNewMessage })} />, EXPANDED);
    expect(screen.queryByTestId('messages.empty-new')).toBeNull();
    expect(screen.getByTestId('messages.empty-explore')).toBeTruthy();
    fireEvent.click(screen.getByTestId('messages.pane-new'));
    expect(onNewMessage).toHaveBeenCalledTimes(2);

    // Each kind says how one begins.
    draw('inboxGroupsEmpty');
    expect(screen.getByText('Create a named group to organize together.')).toBeTruthy();
    expect(screen.getByTestId('messages.empty-new')).toBeTruthy();
    expect(screen.queryByTestId('messages.empty-explore')).toBeNull();
    draw('inboxDiscussionsEmpty');
    expect(
      screen.getByText('Follow an office or person, or choose Discuss on their page.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('messages.empty-new')).toBeNull();
    expect(screen.getByTestId('messages.empty-explore')).toBeTruthy();

    draw('requestsEmpty');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('No requests.');
    expect(screen.getByText("Messages from people you don't follow show up here.")).toBeTruthy();
    expect(screen.queryByTestId('messages.empty-new')).toBeNull();
    expect(within(screen.getByTestId('messages.requests')).queryAllByRole('button')).toHaveLength(
      0,
    );
    // The note stays above an empty box.
    expect(screen.getByTestId('messages.requests-note')).toBeTruthy();
  });

  it('picker', () => {
    const onPick = vi.fn();
    const onQueryChange = vi.fn();
    const open = readyOf(fixtures.inboxPicker).data.picker;
    drawView(
      <InboxScreenView
        vm={withData('inboxPicker', { picker: { ...open, onPick, onQueryChange } })}
      />,
    );
    const sheet = screen.getByTestId('messages.picker');
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(within(sheet).getByRole('heading', { level: 2 }).textContent).toBe('New chat');
    const field = within(sheet).getByTestId<HTMLInputElement>('messages.picker-search');
    expect(field.getAttribute('placeholder')).toBe('Search by name or handle');
    // The people written to lately, each named by its name and its handle.
    const accounts = within(sheet).getAllByTestId('messages.picker-row');
    expect(accounts.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Dana Okafor. @dana.okafor',
      'Carol Wynn. @carol.wynn',
      'Jo Fixture. @test_jo',
    ]);
    // A row is a button, never a link: a pick runs a lookup first.
    expect(accounts.map((row) => row.getAttribute('role'))).toEqual(['button', 'button', 'button']);
    // Inside the sheet a row stands on the sheet's own surface: no card, no shadow, no corner.
    for (const row of accounts) {
      const drawn = [row, ...row.querySelectorAll<HTMLElement>('*')];
      expect(drawn.filter((part) => part.style.boxShadow !== '')).toHaveLength(0);
      expect(
        drawn.filter((part) => part.style.borderRadius === `${String(radius.row)}px`),
      ).toHaveLength(0);
    }
    expect(sheet.querySelectorAll('a')).toHaveLength(0);
    fireEvent.click(accounts[1] as HTMLElement);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(open.recent[1]?.user.id);
    // What is typed stays in the field and goes to the view-model.
    fireEvent.change(field, { target: { value: '@jo' } });
    expect(onQueryChange).toHaveBeenLastCalledWith('@jo');
    expect(field.value).toBe('@jo');
    expect(routerCalls).toEqual([]);

    // Sharing: the title says so, and the accounts are the search's.
    draw('inboxPickerSharing');
    const sharing = screen.getByTestId('messages.picker');
    expect(within(sharing).getByRole('heading', { level: 2 }).textContent).toBe('Send to');
    expect(
      within(sharing)
        .getAllByTestId('messages.picker-row')
        .map((row) => row.getAttribute('aria-label')),
    ).toEqual(['Dana Okafor. @dana.okafor', 'Carol Wynn. @carol.wynn']);

    draw('inboxPickerEmpty');
    expect(screen.getByTestId('messages.picker-none').textContent).toBe('No accounts found.');
    expect(screen.queryAllByTestId('messages.picker-row')).toHaveLength(0);

    // While the search runs, three rows stand in for the accounts.
    draw('inboxPickerLoading');
    const loading = screen.getByTestId('messages.picker');
    expect(within(loading).queryAllByTestId('messages.picker-row')).toHaveLength(0);
    expect(within(loading).getAllByRole('progressbar')).toHaveLength(3);

    // Closed, the page holds no picker.
    draw('inboxReady');
    expect(screen.queryByTestId('messages.picker-search')).toBeNull();
  });

  it('an account with no name is named by its handle', () => {
    const open = readyOf(fixtures.inboxPicker).data.picker;
    const [first] = open.recent;
    if (first === undefined) {
      throw new Error('the fixture has no recent account');
    }
    const unnamed = { ...first, user: { ...first.user, name: null } };
    drawView(
      <InboxScreenView vm={withData('inboxPicker', { picker: { ...open, recent: [unnamed] } })} />,
    );
    const row = screen.getByTestId('messages.picker-row');
    expect(row.getAttribute('aria-label')).toBe('@dana.okafor');
    expect(row.textContent).toBe('@dana.okafor');
  });

  it('the picker field empties when the picker closes', () => {
    const open = readyOf(fixtures.inboxPicker);
    const view = drawView(<InboxScreenView vm={open} />);
    fireEvent.change(screen.getByTestId('messages.picker-search'), { target: { value: 'jo' } });
    const wrap = (vm: InboxViewModel): ReactElement => (
      <NowOverrideContext.Provider value={NOW}>
        <InboxScreenView vm={vm} />
      </NowOverrideContext.Provider>
    );
    view.rerender(wrap(fixtures.inboxReady));
    view.rerender(wrap(open));
    expect(screen.getByTestId<HTMLInputElement>('messages.picker-search').value).toBe('');
  });

  it('toast once per seq', () => {
    const refused = withData('inboxReady', { toast: { seq: 1, code: 'messages_not_allowed' } });
    const wrap = (vm: InboxViewModel): ReactElement => (
      <NowOverrideContext.Provider value={NOW}>
        <InboxScreenView vm={vm} />
      </NowOverrideContext.Provider>
    );
    const view = drawView(<InboxScreenView vm={refused} />);
    expect(toasts.show).toHaveBeenCalledTimes(1);
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: "This person isn't accepting messages from you.",
    });
    // The same refusal drawn again is not said again.
    view.rerender(wrap({ ...refused, refreshing: true }));
    view.rerender(
      wrap(withData('inboxReady', { toast: { seq: 1, code: 'messages_not_allowed' } })),
    );
    expect(toasts.show).toHaveBeenCalledTimes(1);
    // A new one is.
    view.rerender(wrap(withData('inboxReady', { toast: { seq: 2, code: 'dms_paused' } })));
    expect(toasts.show).toHaveBeenCalledTimes(2);
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: 'Messages are paused for now. Try again later.',
    });
    // No refusal, no toast.
    toasts.show.mockClear();
    draw('inboxReady');
    expect(toasts.show).not.toHaveBeenCalled();
  });

  it('expanded', () => {
    draw('inboxReady', EXPANDED);
    const pane = screen.getByTestId('messages.list-pane');
    expect(within(pane).getAllByTestId('messages.row')).toHaveLength(7);
    expect(within(pane).getByTestId('messages.new')).toBeTruthy();
    // The right pane says what to do, and is the page's one screen and one main landmark.
    const empty = screen.getByTestId('messages.pane-empty');
    expect(within(empty).getByRole('heading').textContent).toBe('Choose a conversation');
    expect(within(empty).getByTestId('messages.pane-new').textContent).toBe('New chat');
    expect(within(empty).getByTestId('messages.pane-campaigns').getAttribute('href')).toBe(
      '/campaigns',
    );
    expect(pane.contains(empty)).toBe(false);
    expect(screen.queryByTestId('messages.inbox-screen')).toBeNull();
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(pane.querySelector('[role="main"]')).toBeNull();
    // The list beside a thread has no way back.
    expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
    // No row is the open thread.
    expect(rows().filter((row) => row.getAttribute('aria-current') !== null)).toHaveLength(0);

    // With a thread open its row is the selected one, and only it.
    draw('inboxExpanded', EXPANDED);
    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([
      null,
      'page',
      null,
      null,
      null,
      null,
      null,
    ]);
    // What is open is being read: its row says nothing of unread.
    expect(rows()[1]?.getAttribute('aria-label')).not.toMatch(/Unread/);
  });

  it('draws the list and the thread as two panes at expanded', () => {
    drawView(
      <MessagesSplitPreview vm={fixture('inboxExpanded')} thread={threadFixtures.threadActive} />,
      EXPANDED,
    );
    const list = screen.getByTestId('messages.inbox');
    const thread = screen.getByTestId('messages.thread');
    expect(list.compareDocumentPosition(thread) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // The list stands in its own pane and the thread outside it.
    const pane = screen.getByTestId('messages.list-pane');
    expect(pane.contains(list)).toBe(true);
    expect(pane.contains(thread)).toBe(false);
    // A tablet has the two panes too.
    drawView(
      <MessagesSplitPreview vm={fixture('inboxExpanded')} thread={threadFixtures.threadActive} />,
      MEDIUM,
    );
    expect(screen.getByTestId('messages.list-pane')).toBeTruthy();
    expect(screen.getByTestId('messages.thread')).toBeTruthy();
    // A phone draws one column: the list alone, and no thread beside it.
    drawView(
      <MessagesSplitPreview vm={fixture('inboxExpanded')} thread={threadFixtures.threadActive} />,
      COMPACT,
    );
    expect(screen.getByTestId('messages.inbox')).toBeTruthy();
    expect(screen.queryByTestId('messages.list-pane')).toBeNull();
    expect(screen.queryByTestId('messages.thread')).toBeNull();
  });

  it('opens the picker as a dialog at medium', () => {
    draw('inboxPicker', MEDIUM);
    const dialog = screen.getByRole('dialog', { name: 'New chat' });
    expect(within(dialog).getByTestId('messages.picker-search')).toBeTruthy();
    // A dialog has no grabber: that belongs to the phone's sheet.
    expect(screen.queryByTestId('messages.picker-grabber')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
    // On a phone the same picker is the sheet, with its grabber.
    draw('inboxPicker', COMPACT);
    expect(screen.getByTestId('messages.picker-grabber')).toBeTruthy();
  });

  it('the list pane says when it is out of date', () => {
    const onRefresh = vi.fn();
    drawView(<InboxScreenView vm={{ ...withData('inboxStale', { onRefresh }) }} />, EXPANDED);
    const pane = screen.getByTestId('messages.list-pane');
    expect(pane.textContent).toContain('No connection. This may be out of date.');
    fireEvent.click(within(pane).getByTestId('messages.offline-retry'));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // On a phone the screen's own line says it.
    drawView(<InboxScreenView vm={{ ...withData('inboxStale', { onRefresh }) }} />);
    expect(screen.getByTestId('messages.inbox-screen').textContent).toContain(
      'No connection. This may be out of date.',
    );
    fireEvent.click(screen.getByTestId('messages.inbox-screen-offline-retry'));
    expect(onRefresh).toHaveBeenCalledTimes(2);
    // Up to date, neither says so.
    draw('inboxReady');
    expect(document.body.textContent).not.toContain('No connection.');
  });

  it('error and offline', () => {
    const onRetry = vi.fn();
    for (const viewport of [COMPACT, EXPANDED]) {
      onRetry.mockClear();
      drawView(<InboxScreenView vm={{ status: 'error', code: 'internal', onRetry }} />, viewport);
      // The heading says what happened, and the code's sentence stands under it.
      expect(screen.getAllByRole('heading', { level: 2 })[0]?.textContent).toBe(
        "This didn't load.",
      );
      expect(screen.getByText('Something went wrong on our side. Try again.')).toBeTruthy();
      const retry = screen.getByTestId('messages.retry');
      expect(retry.textContent).toBe('Try again');
      fireEvent.click(retry);
      expect(onRetry).toHaveBeenCalledTimes(1);

      drawView(<RequestsScreenView vm={{ status: 'offline', onRetry }} />, viewport);
      expect(screen.getAllByRole('heading', { level: 2 })[0]?.textContent).toBe('No connection.');
      expect(screen.getByText('This screen needs a connection the first time.')).toBeTruthy();
      fireEvent.click(screen.getByTestId('messages.retry'));
      expect(onRetry).toHaveBeenCalledTimes(2);
      // The title still says which list failed.
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Requests');
    }
  });

  it('loading', () => {
    draw('inboxLoading');
    // Six rows stand in for the conversations, under the filters.
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(
      screen.getByTestId('messages.inbox-screen').querySelectorAll('[role="progressbar"]'),
    ).toHaveLength(6);
    expect(rows()).toHaveLength(0);
  });
});

describe('the inbox nudge', () => {
  const NUDGE = 'nudge.messages_inbox';

  /** Every nudge on the page and every part of one, by the ids they carry. */
  function nudges(): Element[] {
    return [...document.querySelectorAll('[data-testid^="nudge."]')];
  }

  /** True when `later` comes after `earlier` in the document. */
  function follows(earlier: Element, later: Element): boolean {
    return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  function firstRow(): HTMLElement {
    const [row] = rows();
    if (row === undefined) {
      throw new Error('the list draws no row');
    }
    return row;
  }

  beforeEach(() => {
    resetNudgeVisitForTests();
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    // The announcement bar was closed: nothing holds an inline nudge back.
    storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
    setRoute('/messages');
  });

  afterEach(() => {
    cleanup();
    resetNudgeVisitForTests();
    setViewerPresence('unknown');
  });

  it('the inbox nudge heads the list', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      resetNudgeVisitForTests();
      draw('inboxReady', viewport);
      const where = String(viewport[0]);
      const nudge = screen.getByTestId(NUDGE);
      expect(screen.getAllByTestId(NUDGE), where).toHaveLength(1);
      // In the list's own header, over its first row; the filters stay above the list.
      const list = screen.getByTestId('messages.inbox');
      expect(list.querySelector('[data-part="header"]')?.contains(nudge), where).toBe(true);
      expect(follows(nudge, firstRow()), where).toBe(true);
      expect(follows(screen.getByTestId('messages.filter'), nudge), where).toBe(true);
      // One sentence and two buttons, each named.
      expect(within(nudge).getByText('Get replies the moment they arrive.'), where).toBeTruthy();
      expect(within(nudge).getByRole('button', { name: 'Get the app' }), where).toBeTruthy();
      expect(
        within(nudge).getByRole('button', { name: 'Close' }).getAttribute('data-testid'),
        where,
      ).toBe('nudge.dismiss');
    }
  });

  it('an empty inbox keeps the nudge above its empty state', () => {
    draw('inboxEmpty');
    expect(follows(screen.getByTestId(NUDGE), screen.getByText('No chats yet.'))).toBe(true);
  });

  it('loading is not eligible', () => {
    for (const name of ['inboxLoading', 'inboxError', 'inboxOffline']) {
      draw(name);
      expect(nudges(), name).toEqual([]);
    }
  });

  it('one kind alone gets no slot', () => {
    draw('inboxDms');
    expect(nudges()).toEqual([]);
  });

  it('requests get no slot', () => {
    setRoute('/messages/requests');
    for (const name of ['requestsReady', 'requestsEmpty']) {
      draw(name);
      expect(nudges(), name).toEqual([]);
    }
    expect(screen.getByTestId('messages.requests')).toBeTruthy();
  });

  it('paused: banner first, then the nudge', () => {
    draw('inboxPaused');
    const banner = screen.getByTestId('messages.paused');
    const nudge = screen.getByTestId(NUDGE);
    expect(follows(banner, nudge)).toBe(true);
    expect(follows(nudge, firstRow())).toBe(true);
  });

  it('the bar holds it', () => {
    storageFake.reset();
    draw('inboxReady');
    expect(nudges()).toEqual([]);
    expect(rows()).toHaveLength(7);
  });

  it('the picker holds no slot', () => {
    draw('inboxPicker');
    expect(screen.getAllByTestId(NUDGE)).toHaveLength(1);
    expect(screen.getByTestId('messages.inbox').contains(screen.getByTestId(NUDGE))).toBe(true);
  });

  it('the dismiss button closes it', () => {
    draw('inboxReady');
    expect(storage.get('nudge:dismissed:messages_inbox')).toBeNull();
    fireEvent.click(screen.getByTestId('nudge.dismiss'));
    expect(nudges()).toEqual([]);
    expect(storage.get('nudge:dismissed:messages_inbox')).not.toBeNull();
    expect(storageFake.calls).toContainEqual({ op: 'set', key: 'nudge:dismissed:messages_inbox' });
    // The rows keep their place under the tabs, and the next draw of the visit stays quiet.
    expect(rows()).toHaveLength(7);
    draw('inboxReady');
    expect(nudges()).toEqual([]);
  });
});

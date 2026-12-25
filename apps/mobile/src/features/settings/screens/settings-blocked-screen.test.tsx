import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useImperativeHandle } from 'react';
import type { ReactElement, ReactNode, Ref } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-blocked.fixtures';
import type { SettingsBlockedViewModel } from '@/features/settings/view-models/settings-blocked.types';
import { headFake } from '@/test/platform/head';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';

import { SettingsBlockedScreen, SettingsBlockedScreenView } from './settings-blocked-screen';

/** The two methods of the library's list that the screen's list calls. */
type Handle = { scrollToOffset: () => void; getScrollableNode: () => null };

/** What a list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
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

// The screen asks the router whether it is in front.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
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
// named by nothing.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
}));

// The route's screen reads its view-model from a hook; here the hook answers the value a case sets.
const hook = vi.hoisted(() => {
  const state: { vm: unknown } = { vm: null };
  return state;
});

vi.mock('@/features/settings/view-models/use-settings-blocked-view-model', () => ({
  useSettingsBlockedViewModel: (): unknown => hook.vm,
}));

type Ready = Extract<SettingsBlockedViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, SettingsBlockedViewModel>> = fixtures;
const ROW = 'settings.blocked-row';
const UNBLOCK = 'settings.blocked-unblock';
const COMPACT = [430, 932] as const;
const EXPANDED = [1440, 900] as const;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(
  vm: SettingsBlockedViewModel,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <ToastHost>
      <SettingsBlockedScreenView vm={vm} />
    </ToastHost>,
    options,
  );
  return screen.getByTestId('settings.blocked');
}

/** A ready fixture with its rows changed as given. */
function withRows(
  vm: Ready,
  change: (row: Ready['data']['blocked']['items'][number], index: number) => object,
): Ready {
  return {
    ...vm,
    data: {
      ...vm.data,
      blocked: {
        ...vm.data.blocked,
        items: vm.data.blocked.items.map((row, index) => ({ ...row, ...change(row, index) })),
      },
    },
  };
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

afterEach(() => {
  cleanup();
  hook.vm = null;
});

const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  let drawn = 0;
  for (const role of CONTROL_ROLES) {
    const controls = screen.queryAllByRole(role);
    drawn += controls.length;
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      controls.length,
    );
  }
  // Every state has a control: a bare page would pass for a named one.
  expect(drawn, fixture).toBeGreaterThan(0);
}

describe('renders every fixture with named controls', () => {
  it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
    draw(vm);
    expectNamedControls(name);
  });
});

describe('SettingsBlockedScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([
      'blockedEmpty',
      'blockedError',
      'blockedList',
      'blockedLoading',
      'blockedLongText',
      'blockedOffline',
      'blockedStale',
      'blockedUnblocking',
    ]);
    for (const viewport of [COMPACT, EXPANDED]) {
      for (const theme of ['light', 'dark'] as const) {
        for (const [name, vm] of Object.entries(FIXTURES)) {
          const root = draw(vm, viewport, { theme });
          expect(root.textContent, name).not.toContain('{{');
          expect(root.textContent, name).not.toMatch(/\b(settings|profile|errors|common):/);
          // The bar's title is the screen's one heading; beside the settings list, whose title is
          // the page's first, the card's title stands one level down and there is no way back.
          const alone = viewport === COMPACT;
          expect(
            within(root).getAllByRole('heading', { level: alone ? 1 : 2 })[0]?.textContent,
            name,
          ).toBe('Blocked accounts');
          expect(screen.queryAllByTestId('shell.app-bar-back'), name).toHaveLength(alone ? 1 : 0);
        }
      }
    }
  });

  it('gives a whole handle a line of its own beside a long name', () => {
    for (const vm of [fixtures.blockedLongText, fixtures.blockedStale]) {
      draw(vm);
      const rows = screen.getAllByTestId(ROW);
      for (const [index, { view }] of vm.data.blocked.items.entries()) {
        const { handle } = view.user;
        const written = within(rows[index] as HTMLElement).getByText(`@${handle}`);
        // Nothing cuts it: the account is told apart by it.
        expect(window.getComputedStyle(written).textOverflow, handle).not.toBe('ellipsis');
      }
    }
  });

  it('one row an account, each with Unblock', () => {
    const called: string[] = [];
    const vm = withRows(fixtures.blockedList, (row) => ({
      onUnblock: () => {
        called.push(row.view.user.handle);
      },
    }));
    draw(vm);
    const rows = screen.getAllByTestId(ROW);
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.textContent)).toEqual(
      vm.data.blocked.items.map((row) => expect.stringContaining(`@${row.view.user.handle}`)),
    );
    expect(rows[1]?.textContent).toContain('Bell Fixture');
    const buttons = screen.getAllByTestId(UNBLOCK);
    expect(buttons).toHaveLength(3);
    for (const [index, button] of buttons.entries()) {
      expect(button.textContent).toBe('Unblock');
      expect(rows[index]?.contains(button)).toBe(true);
    }
    // Each is named for its account, so three buttons do not read alike.
    expect(nameOf(buttons[1] as HTMLElement)).toBe('Unblock Bell Fixture');
    fireEvent.click(buttons[1] as HTMLElement);
    expect(called).toEqual(['test_bell']);
  });

  it('beside the settings list a short list is drawn whole, and a longer one scrolls', () => {
    draw(fixtures.blockedList, EXPANDED);
    const short = screen.getByTestId('settings.blocked-list');
    expect(short.style.flexGrow).toBe('');
    expect(within(short).getAllByTestId(ROW)).toHaveLength(3);
    // With more to read the list fills the card and scrolls in it, whatever it holds so far.
    const { data } = fixtures.blockedList;
    draw(
      { ...fixtures.blockedList, data: { ...data, blocked: { ...data.blocked, status: 'ready' } } },
      EXPANDED,
    );
    const list = screen.getByTestId('settings.blocked-list');
    expect(list.parentElement?.style.flexGrow).toBe('1');
    expect(screen.getAllByTestId(ROW)).toHaveLength(3);
  });

  it('rows are not links', () => {
    const root = draw(fixtures.blockedList);
    for (const row of screen.getAllByTestId(ROW)) {
      expect(row.getAttribute('role')).not.toBe('link');
      expect(row.getAttribute('href')).toBeNull();
      expect(row.tagName).not.toBe('A');
    }
    // Nothing on the page leads to a blocked account's profile.
    expect(root.querySelectorAll('a[href^="/u/"], [role="link"]')).toHaveLength(0);
  });

  it('Unblock is busy on the row that is on its way', () => {
    const onUnblock = vi.fn<() => void>();
    draw(withRows(fixtures.blockedUnblocking, () => ({ onUnblock })));
    const buttons = screen.getAllByTestId(UNBLOCK);
    expect(buttons.map((button) => button.getAttribute('aria-busy'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    // The busy one takes no second press; the others still do.
    fireEvent.click(buttons[1] as HTMLElement);
    expect(onUnblock).not.toHaveBeenCalled();
    fireEvent.click(buttons[0] as HTMLElement);
    expect(onUnblock).toHaveBeenCalledTimes(1);
  });

  it('the empty sentence', () => {
    const root = draw(fixtures.blockedEmpty);
    expect(within(root).getByText('You have not blocked anyone.')).toBeTruthy();
    expect(screen.queryAllByTestId(ROW)).toHaveLength(0);
    expect(screen.queryAllByTestId(UNBLOCK)).toHaveLength(0);
    // One sentence, and nothing to press but the way back.
    expect(root.querySelectorAll('[role="button"], [role="link"], a')).toHaveLength(1);
  });

  it('a refused unblock says why once', () => {
    const sentence = "This isn't available right now. Try again in a few minutes.";
    const refused: Ready = {
      ...fixtures.blockedList,
      data: { ...fixtures.blockedList.data, errorCode: 'unavailable' },
    };
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    // An unblock that fails while the screen is open says so once.
    const view = renderWithProviders(
      <ToastHost>
        <SettingsBlockedScreenView vm={fixtures.blockedUnblocking} />
      </ToastHost>,
    );
    expect(screen.queryByTestId('toast')).toBeNull();
    act(() => {
      view.rerender(
        <ToastHost>
          <SettingsBlockedScreenView vm={refused} />
        </ToastHost>,
      );
    });
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
    expect(screen.getByTestId('toast').textContent).toBe(sentence);
    // The rows stay as they were, and none is busy.
    expect(screen.getAllByTestId(ROW)).toHaveLength(3);
    expect(
      screen.getAllByTestId(UNBLOCK).map((button) => button.getAttribute('aria-busy')),
    ).toEqual(['false', 'false', 'false']);
    // Drawn again with the same refusal, it is not said a second time.
    act(() => {
      view.rerender(
        <ToastHost>
          <SettingsBlockedScreenView vm={{ ...refused }} />
        </ToastHost>,
      );
    });
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
  });

  it('with no connection nothing can be unblocked', () => {
    const onUnblock = vi.fn<() => void>();
    const stale: Ready = { ...withRows(fixtures.blockedList, () => ({ onUnblock })), stale: true };
    const root = draw(stale);
    expect(root.textContent).toContain('No connection. This may be out of date.');
    const buttons = screen.getAllByTestId(UNBLOCK);
    for (const button of buttons) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.textContent).toBe('Needs a connection');
      fireEvent.click(button);
    }
    expect(onUnblock).not.toHaveBeenCalled();
  });

  it('generic states', () => {
    const loading = draw(fixtures.blockedLoading);
    const waiting = [...loading.querySelectorAll('[role="progressbar"]')];
    expect(waiting).toHaveLength(3);
    // A person's row starts with their picture, and so does each row that stands for one.
    for (const row of waiting) {
      expect(row.querySelectorAll('[style*="border-radius: 9999px"]')).toHaveLength(1);
    }
    expect(screen.queryAllByTestId(ROW)).toHaveLength(0);

    const onRetry = vi.fn<() => void>();
    draw({ ...fixtures.blockedError, onRetry });
    fireEvent.click(screen.getByTestId('settings.blocked-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    expect(draw(fixtures.blockedOffline).textContent).toContain('No connection.');
  });
});

describe('SettingsBlockedScreen', () => {
  it('titles the document and draws its view-model', () => {
    hook.vm = fixtures.blockedList;
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    renderWithProviders(
      <ToastHost>
        <SettingsBlockedScreen />
      </ToastHost>,
    );
    expect(headFake.title()).toMatch(/^Blocked accounts · .+$/);
    expect(screen.getAllByTestId(ROW)).toHaveLength(3);
  });
});

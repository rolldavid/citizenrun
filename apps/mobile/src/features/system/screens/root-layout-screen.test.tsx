import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { Fragment, useEffect } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadOnDemandPages } from '@/conventions/testing/render-registry';
import { SCREEN_FIXTURES } from '@/features/dev';
import * as fixtures from '@/features/system/view-models/root.fixtures';
import type { NavItem, RootViewModel } from '@/features/system/view-models/root.types';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { useAskFullScreen } from '@/ui/shells/full-screen';

import { SuspendedBanner } from '../components/suspended-banner';

import { RootLayoutScreenView, useRootNav } from './root-layout-screen';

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

// jsdom lays nothing out, so the library draws no item there. A stand-in that draws every item
// takes its place.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: {
    data?: readonly unknown[];
    renderItem?: (info: { item: unknown; index: number; target: string }) => ReactNode;
    ListHeaderComponent?: ReactNode;
  }): JSX.Element {
    const { data = [], renderItem, ListHeaderComponent } = props;
    return (
      <>
        {ListHeaderComponent}
        {data.map((item, index) => (
          <Fragment key={index}>{renderItem?.({ item, index, target: 'Cell' })}</Fragment>
        ))}
      </>
    );
  }
  return { ...actual, FlashList: StandIn };
});

// What draws a ready Explore is a chunk of its own: loaded before the first case draws it.
beforeAll(async () => {
  await loadOnDemandPages();
}, 60_000);

const FIXTURE_NAMES = [
  'rootStarting',
  'rootSignedOut',
  'rootSignedIn',
  'rootSignedInAccount',
  'rootSignedInLongText',
  'rootUpdate',
  'rootAdultsOnly',
  'rootAgreements',
  'rootSuspended',
  'rootSuspendedBanner',
] as const;

const NARROW = [360, 740] as const;
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;

type Viewport = readonly [width: number, height: number];

function sized(viewport: Viewport): void {
  setViewport(viewport[0], viewport[1]);
}

/** One fixture as the registry draws it: the layout around Explore, with the system screen it names. */
function fixtureElement(name: (typeof FIXTURE_NAMES)[number]): ReactElement {
  const drawn = SCREEN_FIXTURES['root-layout']?.render(name) ?? null;
  if (drawn === null) {
    throw new Error(`the registry holds no root layout fixture ${name}`);
  }
  return drawn;
}

/** Renders one fixture, in place of whatever was drawn before. */
function draw(
  name: (typeof FIXTURE_NAMES)[number],
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  return renderWithProviders(fixtureElement(name), options).container;
}

/** A probe for the system screen that takes the navigator's place, while the view-model names one. */
function systemProbe(vm: RootViewModel): ReactElement | null {
  return vm.system === 'update' || vm.system === 'adultsOnly' ? (
    <View testID="probe.system" />
  ) : null;
}

/** The layout around two probes: one stands for the root stack, the other for a system screen. */
function probed(vm: RootViewModel): JSX.Element {
  return (
    <RootLayoutScreenView vm={vm} systemScreen={systemProbe(vm)} overlay={null}>
      <View testID="probe.stack" />
    </RootLayoutScreenView>
  );
}

/** Stands for what a screen holds: it tells each time it mounts. */
function Held({ onMount }: { onMount: () => void }): JSX.Element {
  useEffect(() => {
    onMount();
  }, [onMount]);
  return <View testID="probe.held" />;
}

/** The layout around a screen of the app in place of the root stack, and a probe for a system screen. */
function aroundScreen(vm: RootViewModel, onMount: () => void): JSX.Element {
  return (
    <RootLayoutScreenView vm={vm} systemScreen={systemProbe(vm)} overlay={null}>
      <Screen testID="probe.screen">
        <Held onMount={onMount} />
      </Screen>
    </RootLayoutScreenView>
  );
}

/** Stands for the tab navigator's bar: it shows what the root layout hands it, and uses it. */
function NavProbe(): JSX.Element {
  const nav = useRootNav();
  return (
    <View
      testID="probe.nav"
      onClick={() => {
        nav.onNavigate('profile');
        nav.onReselect('explore');
      }}
    >
      <View testID="probe.nav-active">{nav.active}</View>
      <View testID="probe.nav-activity">{nav.unread.activity}</View>
    </View>
  );
}

/** Explore as the layout shows it, its grid told a width: jsdom measures nothing. */
function exploreShown(): HTMLElement {
  const shown = screen.getByTestId('explore.screen');
  const grid = [...shown.querySelectorAll('[data-testid="explore.grid"]')].find(
    (part) => typeof Reflect.get(part, '__reactLayoutHandler') === 'function',
  );
  if (grid === undefined) {
    throw new Error('the grid does not read its layout');
  }
  const handler = Reflect.get(grid, '__reactLayoutHandler') as (event: unknown) => void;
  act(() => {
    Reflect.apply(handler, grid, [
      { nativeEvent: { layout: { x: 0, y: 0, width: 800, height: 800 } } },
    ]);
  });
  return shown;
}

/** The box the layout keeps the stack in, round Explore's own box. */
function boxOfExplore(): HTMLElement {
  return stackBox(stackBox(screen.getByTestId('explore.screen')));
}

/** The box the layout keeps the stack in. */
function stackBox(probe: HTMLElement): HTMLElement {
  const box = probe.parentElement;
  if (box === null) {
    throw new Error('the stack has no box');
  }
  return box;
}

/** The roles a person works a screen by. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  for (const role of CONTROL_ROLES) {
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      screen.queryAllByRole(role).length,
    );
  }
}

describe('RootLayoutScreenView', () => {
  // One case per fixture, so none of them has to draw the whole set inside one time limit.
  describe('renders every fixture with named controls', () => {
    it.each(FIXTURE_NAMES)('%s', (name) => {
      draw(name);
      expectNamedControls(name);
    });
  });

  it('has a fixture for every name', () => {
    expect(Object.keys(fixtures).sort()).toEqual([...FIXTURE_NAMES].sort());
  });

  // One case per viewport, so no case draws all 56 renders at once (each stays well inside the
  // five seconds on a slower machine).
  for (const viewport of [NARROW, COMPACT, MEDIUM, EXPANDED]) {
    it(`renders every fixture at ${String(viewport[0])} by ${String(viewport[1])}`, () => {
      sized(viewport);
      for (const name of FIXTURE_NAMES) {
        for (const theme of ['light', 'dark'] as const) {
          const container = draw(name, { theme });
          expect(container.textContent).not.toContain('{{');
          expect(screen.queryAllByRole('main').length).toBeLessThanOrEqual(1);
        }
      }
    });
  }

  it('draws the shell for the breakpoint', () => {
    sized(COMPACT);
    draw('rootSignedInAccount');
    expect(screen.queryByTestId('shell.rail')).toBeNull();
    expect(screen.getByTestId('explore.screen')).toBeTruthy();

    sized(MEDIUM);
    draw('rootSignedInAccount');
    expect(screen.getByTestId('shell.rail')).toBeTruthy();
    // The icon rail shows no label.
    expect(screen.getByTestId('shell.rail-explore').textContent).toBe('');

    sized(EXPANDED);
    draw('rootSignedInAccount');
    expect(screen.getByTestId('shell.rail')).toBeTruthy();
    const home = screen.getByTestId('shell.rail-explore');
    expect(home.textContent).toBe('Explore');
    expect(home.getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('shell.rail-campaigns').getAttribute('aria-current')).toBeNull();
    // One page: the shell's slot is the main landmark, and Explore's offices stand in it.
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.queryAllByRole('heading', { level: 1 }).length).toBeLessThanOrEqual(1);
    const shown = exploreShown();
    expect(screen.getByRole('main').contains(shown)).toBe(true);
    expect(within(shown).getAllByRole('link').length).toBeGreaterThan(0);
  });

  it('draws a visitor their own bar and rail', () => {
    sized(COMPACT);
    draw('rootSignedOut');
    expect(screen.getByTestId('shell.visitor-bar')).toBeTruthy();
    expect(screen.queryByTestId('shell.rail')).toBeNull();

    sized(EXPANDED);
    draw('rootSignedOut');
    expect(screen.queryByTestId('shell.visitor-bar')).toBeNull();
    expect(screen.getByTestId('shell.rail-explore').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('shell.rail-sign-up')).toBeTruthy();
    for (const gone of ['campaigns', 'chats', 'activity', 'profile', 'settings']) {
      expect(screen.queryByTestId(`shell.rail-${gone}`)).toBeNull();
    }
  });

  it('starting draws the shell and no screen', () => {
    sized(EXPANDED);
    draw('rootStarting');
    expect(screen.getByTestId('shell.rail')).toBeTruthy();
    expect(screen.queryByTestId('explore.screen')).toBeNull();
    expect(screen.queryByTestId('system.update')).toBeNull();
    expect(screen.getByRole('main').textContent).toBe('');

    sized(COMPACT);
    draw('rootStarting');
    expect(screen.queryByTestId('explore.screen')).toBeNull();
  });

  it('the banner it is handed stands once over the screen', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      sized(viewport);
      const onAppeal = vi.fn<() => void>();
      cleanup();
      renderWithProviders(
        <RootLayoutScreenView
          vm={fixtures.rootSuspendedBanner}
          systemScreen={null}
          overlay={null}
          banner={<SuspendedBanner onAppeal={onAppeal} />}
        >
          <Screen testID="probe.screen">
            <View testID="probe.held" />
          </Screen>
        </RootLayoutScreenView>,
      );
      // The shell's banner, drawn by the screen under it: one of it, over the screen's content.
      const banners = screen.getAllByTestId('system.suspended-banner');
      expect(banners).toHaveLength(1);
      const banner = banners[0] as HTMLElement;
      expect(banner.getAttribute('role')).toBe('status');
      expect(screen.getByTestId('probe.screen').contains(banner)).toBe(true);
      expect(
        banner.compareDocumentPosition(screen.getByTestId('probe.held')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
      fireEvent.click(screen.getByTestId('system.suspended-banner-appeal'));
      expect(onAppeal).toHaveBeenCalledTimes(1);
    }
    // Handed none, the shell draws none: an account in good standing sees no banner.
    sized(COMPACT);
    cleanup();
    renderWithProviders(
      <RootLayoutScreenView vm={fixtures.rootSignedIn} systemScreen={null} overlay={null}>
        <Screen testID="probe.screen">
          <View testID="probe.held" />
        </Screen>
      </RootLayoutScreenView>,
    );
    expect(screen.queryByTestId('system.suspended-banner')).toBeNull();
  });

  it('the bar over the pages leaves while a screen has the whole window', () => {
    function Asks({ on }: { on: boolean }): null {
      useAskFullScreen(on);
      return null;
    }
    const layout = (on: boolean): ReactElement => (
      <RootLayoutScreenView
        vm={fixtures.rootSignedIn}
        systemScreen={null}
        overlay={null}
        topBar={<View testID="probe.bar" />}
      >
        <Asks on={on} />
      </RootLayoutScreenView>
    );
    cleanup();
    const view = renderWithProviders(layout(true));
    expect(screen.queryByTestId('probe.bar')).toBeNull();
    view.rerender(layout(false));
    expect(screen.getByTestId('probe.bar')).toBeDefined();
  });

  it('the update screen covers a hidden stack', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      sized(viewport);
      draw('rootUpdate');
      const update = screen.getByTestId('system.update');
      expect(screen.queryByTestId('shell.rail')).toBeNull();
      expect(screen.queryByTestId('shell.skip-link')).toBeNull();
      // The stack is still there, out of reach.
      const stack = boxOfExplore();
      expect(stack.getAttribute('aria-hidden')).toBe('true');
      expect(window.getComputedStyle(stack).pointerEvents).toBe('none');
      expect(stack.contains(update)).toBe(false);
      expect(update.closest('[aria-hidden="true"]')).toBeNull();
      // A screen reader finds the update screen's title and nothing of the screen under it.
      expect(screen.getAllByRole('heading', { level: 1 })).toEqual([
        update.querySelector('[role="heading"], h1'),
      ]);
      // Explore's cards are drawn under it, and none of their links can be reached.
      const hidden = exploreShown();
      expect(hidden.querySelectorAll('a[href]').length).toBeGreaterThan(0);
      expect(within(hidden).queryAllByRole('link')).toHaveLength(0);
      expect(within(hidden).queryAllByRole('button')).toHaveLength(0);
    }
  });

  it('adults-only covers the stack', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      sized(viewport);
      draw('rootAdultsOnly');
      const adultsOnly = screen.getByTestId('system.adults-only');
      expect(adultsOnly.textContent).toContain('This app is for adults.');
      expect(screen.queryByTestId('shell.rail')).toBeNull();
      // Explore is still there under it, out of reach of touch and of a screen reader.
      const stack = boxOfExplore();
      expect(stack.getAttribute('aria-hidden')).toBe('true');
      expect(window.getComputedStyle(stack).pointerEvents).toBe('none');
      expect(stack.contains(adultsOnly)).toBe(false);
      expect(adultsOnly.closest('[aria-hidden="true"]')).toBeNull();
      expect(
        screen.getAllByRole('heading', { level: 1 }).map((heading) => heading.textContent),
      ).toEqual(['This app is for adults.']);
      expect(screen.queryByTestId('system.agreements')).toBeNull();
    }
  });

  it('agreements over a visible stack', () => {
    sized(EXPANDED);
    draw('rootAgreements');
    const sheet = screen.getByTestId('system.agreements');
    expect(sheet.textContent).toContain('We updated our terms.');
    const home = exploreShown();
    // Explore is whole under the sheet, with the links of its offices.
    expect(within(home).getAllByRole('link').length).toBeGreaterThan(0);
    // The stack keeps its place and its chrome: the sheet is modal by itself.
    const stack = boxOfExplore();
    expect(stack.getAttribute('aria-hidden')).not.toBe('true');
    expect(window.getComputedStyle(stack).pointerEvents).not.toBe('none');
    expect(stack.contains(sheet)).toBe(false);
    expect(home.closest('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByTestId('shell.rail')).toBeTruthy();
    expect(screen.getByTestId('shell.rail-explore').getAttribute('aria-current')).toBe('page');
    expect(screen.queryByTestId('system.adults-only')).toBeNull();
    expect(screen.queryByTestId('system.update')).toBeNull();

    sized(COMPACT);
    draw('rootAgreements');
    expect(screen.getByTestId('system.agreements')).toBeTruthy();
    expect(boxOfExplore().getAttribute('aria-hidden')).not.toBe('true');
  });

  it('draws what it is handed and nothing of its own choosing', () => {
    sized(EXPANDED);
    cleanup();
    // The view-model names the agreements; the layout draws only the overlay it is given.
    const view = renderWithProviders(
      <RootLayoutScreenView vm={fixtures.rootAgreements} systemScreen={null} overlay={null}>
        <View testID="probe.stack" />
      </RootLayoutScreenView>,
    );
    const stack = screen.getByTestId('probe.stack');
    expect(stackBox(stack).nextElementSibling).toBeNull();
    expect(screen.getByTestId('shell.rail')).toBeTruthy();

    view.rerender(
      <RootLayoutScreenView
        vm={fixtures.rootAgreements}
        systemScreen={null}
        overlay={<View testID="probe.overlay" />}
      >
        <View testID="probe.stack" />
      </RootLayoutScreenView>,
    );
    // After the stack, with no cover around it, and the stack is the one that was there.
    expect(stackBox(screen.getByTestId('probe.stack')).nextElementSibling).toBe(
      screen.getByTestId('probe.overlay'),
    );
    expect(screen.getByTestId('probe.stack')).toBe(stack);
    expect(stackBox(stack).getAttribute('aria-hidden')).not.toBe('true');
    expect(screen.getByTestId('shell.rail')).toBeTruthy();
  });

  it('the tab values reach the provider', () => {
    sized(COMPACT);
    const chosen: string[] = [];
    const vm: RootViewModel = {
      ...fixtures.rootSignedIn,
      shell: { ...fixtures.rootSignedIn.shell, unread: { chats: 0, activity: 3 } },
      onNavigate: (item: NavItem) => chosen.push(`navigate ${item}`),
      onReselect: (item: NavItem) => chosen.push(`reselect ${item}`),
    };
    cleanup();
    const view = renderWithProviders(
      <RootLayoutScreenView vm={vm} systemScreen={null} overlay={null}>
        <NavProbe />
      </RootLayoutScreenView>,
    );
    expect(screen.getByTestId('probe.nav-active').textContent).toBe(
      fixtures.rootSignedIn.shell.active,
    );
    expect(screen.getByTestId('probe.nav-activity').textContent).toBe('3');
    fireEvent.click(screen.getByTestId('probe.nav'));
    expect(chosen).toEqual(['navigate profile', 'reselect explore']);

    // A pushed route with no tab under it has no active item, and the count follows the view-model.
    view.rerender(
      <RootLayoutScreenView
        vm={{ ...vm, shell: { ...vm.shell, active: null, unread: { chats: 0, activity: 0 } } }}
        systemScreen={null}
        overlay={null}
      >
        <NavProbe />
      </RootLayoutScreenView>,
    );
    expect(screen.getByTestId('probe.nav-active').textContent).toBe('');
    expect(screen.getByTestId('probe.nav-activity').textContent).toBe('0');
  });

  it('the tab values are read inside the root layout only', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    cleanup();
    expect(() => renderWithProviders(<NavProbe />)).toThrow(
      'useRootNav is read outside the root layout',
    );
    logged.mockRestore();
  });

  it('the stack stays mounted under a system screen that comes and goes', () => {
    sized(EXPANDED);
    // A route that has no chrome of its own, so the shell around the stack is the same throughout.
    const bare: RootViewModel = {
      ...fixtures.rootSignedOut,
      shell: { ...fixtures.rootSignedOut.shell, mode: 'bare', active: null },
    };
    cleanup();
    const view = renderWithProviders(probed(bare));
    const stack = screen.getByTestId('probe.stack');
    expect(stackBox(stack).getAttribute('aria-hidden')).not.toBe('true');
    expect(window.getComputedStyle(stackBox(stack)).pointerEvents).not.toBe('none');
    expect(screen.queryByTestId('probe.system')).toBeNull();

    view.rerender(probed({ ...bare, system: 'update' }));
    expect(screen.getByTestId('probe.stack')).toBe(stack);
    expect(stackBox(stack).getAttribute('aria-hidden')).toBe('true');
    expect(window.getComputedStyle(stackBox(stack)).pointerEvents).toBe('none');
    expect(screen.getByTestId('probe.system')).toBeTruthy();

    view.rerender(probed(bare));
    expect(screen.getByTestId('probe.stack')).toBe(stack);
    expect(stackBox(stack).getAttribute('aria-hidden')).not.toBe('true');
    expect(window.getComputedStyle(stackBox(stack)).pointerEvents).not.toBe('none');
    expect(screen.queryByTestId('probe.system')).toBeNull();
  });

  it('the keyboard stays out of a covered stack, and reaches it again once the cover leaves', () => {
    sized(EXPANDED);
    const bare: RootViewModel = {
      ...fixtures.rootSignedOut,
      shell: { ...fixtures.rootSignedOut.shell, mode: 'bare', active: null },
    };
    cleanup();
    const view = renderWithProviders(probed(bare));
    const stack = screen.getByTestId('probe.stack');
    expect(stackBox(stack).hasAttribute('inert')).toBe(false);

    view.rerender(probed({ ...bare, system: 'update' }));
    expect(stackBox(stack).hasAttribute('inert')).toBe(true);
    // The system screen itself is never inert: it is where the keyboard goes.
    expect(screen.getByTestId('probe.system').closest('[inert]')).toBeNull();

    view.rerender(probed(bare));
    expect(stackBox(stack).hasAttribute('inert')).toBe(false);
  });

  it('when a system screen leaves, the focus goes to the heading of the screen under it', () => {
    sized(EXPANDED);
    /** A screen with a title under a system screen that holds one control, while there is one. */
    function titled(vm: RootViewModel, covered: boolean): JSX.Element {
      return (
        <RootLayoutScreenView
          vm={vm}
          systemScreen={covered ? <View testID="probe.continue" tabIndex={0} /> : null}
          overlay={null}
        >
          <Screen
            testID="probe.screen"
            appBar={{ variant: 'screen', title: 'In your districts', onBack: null }}
          >
            <View testID="probe.held" />
          </Screen>
        </RootLayoutScreenView>
      );
    }
    const bare: RootViewModel = {
      ...fixtures.rootSignedIn,
      shell: { ...fixtures.rootSignedIn.shell, mode: 'bare', active: null },
    };
    cleanup();
    const view = renderWithProviders(titled(bare, true));
    const pressed = screen.getByTestId('probe.continue');
    pressed.focus();
    expect(document.activeElement).toBe(pressed);
    // The control that was pressed leaves with its screen: the heading under it takes the focus.
    view.rerender(titled(fixtures.rootSignedIn, false));
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(heading);

    // A cover that comes back and leaves while another control has the focus moves nothing.
    view.rerender(titled(bare, true));
    view.rerender(titled(fixtures.rootSignedIn, false));
    expect(document.activeElement).toBe(heading);
    const home = screen.getByTestId('shell.rail-explore');
    home.focus();
    view.rerender(titled(fixtures.rootSignedIn, false));
    expect(document.activeElement).toBe(home);
  });

  it('Continue on the suspended screen leaves the focus at the start of what it uncovers', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      sized(viewport);
      cleanup();
      const view = renderWithProviders(fixtureElement('rootSuspended'));
      const pressed = screen.getByTestId('system.suspended-continue');
      pressed.focus();
      expect(document.activeElement).toBe(pressed);
      view.rerender(fixtureElement('rootSuspendedBanner'));
      expect(screen.queryByTestId('system.suspended-continue')).toBeNull();
      // The level 1 heading of Explore takes the focus, so a screen reader says where the person is
      // and the next Tab goes into Explore and not back to the top of the page.
      const active = document.activeElement;
      expect(active).not.toBe(document.body);
      expect(active).toBe(
        within(screen.getByTestId('explore.screen')).getByRole('heading', { level: 1 }),
      );
    }
  });

  it('the suspended screen keeps the keyboard on its own buttons', () => {
    sized(COMPACT);
    draw('rootSuspended');
    expect(screen.getByTestId('explore.screen').closest('[inert]')).not.toBeNull();
    expect(screen.getByTestId('system.suspended-continue').closest('[inert]')).toBeNull();
  });

  it('after Continue on the suspended screen the focus is at the start of the screen under it', () => {
    for (const at of [COMPACT, EXPANDED]) {
      sized(at);
      cleanup();
      const view = renderWithProviders(fixtureElement('rootSuspended'));
      const cont = screen.getByTestId('system.suspended-continue');
      cont.focus();
      expect(document.activeElement, String(at[0])).toBe(cont);
      // Continue: the system screen leaves, the stack it covered is shown under the banner.
      view.rerender(fixtureElement('rootSuspendedBanner'));
      expect(screen.queryByTestId('system.suspended-continue'), String(at[0])).toBeNull();
      const home = screen.getByTestId('explore.screen');
      // The focus is on Explore's heading, not on nothing, and the next Tab goes on from there.
      const focused = document.activeElement;
      expect(focused, String(at[0])).not.toBe(document.body);
      expect(focused instanceof HTMLElement && home.contains(focused), String(at[0])).toBe(true);
      expect(focused?.getAttribute('tabindex'), String(at[0])).toBe('-1');
      expect(focused?.closest('[inert]') ?? null, String(at[0])).toBeNull();
    }
  });

  it('when a system screen leaves, the focus goes to the level 1 heading of the screen under it', () => {
    sized(EXPANDED);
    const bare: RootViewModel = {
      ...fixtures.rootSignedOut,
      shell: { ...fixtures.rootSignedOut.shell, mode: 'bare', active: null },
    };
    const titled = (vm: RootViewModel): JSX.Element => (
      <RootLayoutScreenView vm={vm} systemScreen={systemProbe(vm)} overlay={null}>
        <View testID="probe.stack">
          {/* A screen under the stack's top, hidden as the navigator hides it. */}
          <View style={{ display: 'none' }}>
            <Text role="title" heading={1} testID="probe.hidden-heading">
              Hidden
            </Text>
          </View>
          <Text role="title" heading={1} testID="probe.heading">
            Shown
          </Text>
        </View>
      </RootLayoutScreenView>
    );
    cleanup();
    const view = renderWithProviders(titled({ ...bare, system: 'update' }));
    view.rerender(titled(bare));
    expect(document.activeElement).toBe(screen.getByTestId('probe.heading'));
  });

  it('a stack that was never covered keeps the focus where it is', () => {
    sized(EXPANDED);
    cleanup();
    const view = renderWithProviders(fixtureElement('rootSignedIn'));
    const before = document.activeElement;
    view.rerender(fixtureElement('rootSignedIn'));
    expect(document.activeElement).toBe(before);
  });

  it('a sheet over a visible stack leaves the stack to the keyboard', () => {
    sized(COMPACT);
    draw('rootAgreements');
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('an app route under a system screen loses its chrome and gets it back', () => {
    sized(EXPANDED);
    cleanup();
    const view = renderWithProviders(probed(fixtures.rootSignedOut));
    const stack = screen.getByTestId('probe.stack');
    expect(screen.getByTestId('shell.rail')).toBeTruthy();
    view.rerender(probed(fixtures.rootUpdate));
    expect(screen.queryByTestId('shell.rail')).toBeNull();
    expect(screen.getByTestId('probe.system')).toBeTruthy();
    expect(screen.getByTestId('probe.stack')).toBeTruthy();
    // The chrome goes and the stack is the one that was there.
    expect(screen.getByTestId('probe.stack')).toBe(stack);
    view.rerender(probed(fixtures.rootSignedOut));
    expect(screen.getByTestId('shell.rail')).toBeTruthy();
    expect(screen.queryByTestId('probe.system')).toBeNull();
    expect(screen.getByTestId('probe.stack')).toBeTruthy();
    expect(screen.getByTestId('probe.stack')).toBe(stack);
  });

  it('a screen of an app route stays mounted under a system screen that comes and goes', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      sized(viewport);
      const onMount = vi.fn();
      const open = fixtures.rootSignedOut;
      // The route under the cover is still a route of the app: only the system screen changes.
      const covered: RootViewModel = { ...open, system: 'update' };
      cleanup();
      const view = renderWithProviders(aroundScreen(open, onMount));
      const held = screen.getByTestId('probe.held');
      const area = screen.getByTestId('probe.screen-scroll');
      const slot = screen.getByRole('main');
      expect(slot.contains(held)).toBe(true);
      expect(screen.getByTestId('shell.skip-link')).toBeTruthy();

      view.rerender(aroundScreen(covered, onMount));
      expect(screen.getByTestId('probe.system')).toBeTruthy();
      expect(screen.queryByTestId('shell.skip-link')).toBeNull();
      expect(screen.getByTestId('probe.held')).toBe(held);
      expect(screen.getByTestId('probe.screen-scroll')).toBe(area);
      expect(slot.contains(held)).toBe(true);
      // The covered screen is out of a screen reader's reach, its landmark with it.
      expect(stackBox(screen.getByTestId('probe.screen')).getAttribute('aria-hidden')).toBe('true');
      expect(screen.queryByRole('main')).toBeNull();

      view.rerender(aroundScreen(open, onMount));
      expect(screen.queryByTestId('probe.system')).toBeNull();
      expect(screen.getAllByRole('main')).toEqual([slot]);
      expect(screen.getByTestId('probe.held')).toBe(held);
      expect(screen.getByTestId('probe.screen-scroll')).toBe(area);
      expect(onMount).toHaveBeenCalledTimes(1);
    }
  });

  it('the stack mounts when the app has started, and a change of width keeps it', () => {
    sized(EXPANDED);
    cleanup();
    const view = renderWithProviders(probed(fixtures.rootStarting));
    expect(screen.queryByTestId('probe.stack')).toBeNull();
    view.rerender(probed(fixtures.rootSignedOut));
    const stack = screen.getByTestId('probe.stack');
    sized(MEDIUM);
    sized(COMPACT);
    expect(screen.getByTestId('probe.stack')).toBe(stack);
  });

  it('the system screen fills the slot on the ground of the theme, above the stack', () => {
    sized(COMPACT);
    cleanup();
    renderWithProviders(probed(fixtures.rootUpdate));
    const cover = screen.getByTestId('probe.system').parentElement;
    expect(cover?.style.position).toBe('absolute');
    expect([cover?.style.top, cover?.style.right, cover?.style.bottom, cover?.style.left]).toEqual([
      '0px',
      '0px',
      '0px',
      '0px',
    ]);
    expect(cover?.style.backgroundColor).not.toBe('');
    expect(Number(cover?.style.zIndex)).toBeGreaterThan(0);
    // It comes after the stack, so it is what a reader meets.
    const stack = stackBox(screen.getByTestId('probe.stack'));
    expect(stack.nextElementSibling).toBe(cover);
  });

  it('hands a choice in the rail to the view-model', () => {
    sized(EXPANDED);
    const chosen: string[] = [];
    const vm: RootViewModel = {
      ...fixtures.rootSignedIn,
      onNavigate: (item: NavItem) => chosen.push(`navigate ${item}`),
      onReselect: (item: NavItem) => chosen.push(`reselect ${item}`),
    };
    cleanup();
    renderWithProviders(probed(vm));
    fireEvent.click(screen.getByTestId('shell.rail-campaigns'));
    fireEvent.click(screen.getByTestId('shell.rail-explore'));
    expect(chosen).toEqual(['navigate campaigns', 'reselect explore']);
  });
});

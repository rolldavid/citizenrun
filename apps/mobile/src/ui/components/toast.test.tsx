import { createI18n, typeRoles } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reportOptimisticFailure } from '@/lib/optimistic-failures';
import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { AppShell } from '@/ui/shells/app-shell';
import { ACCOUNT } from '@/ui/shells/viewer.fixtures';
import { clearBottomChrome, reportBottomChrome } from '@/ui/shells/bottom-chrome';
import { clearSideChrome, reportSideChrome } from '@/ui/shells/side-chrome';
import { ThemeProvider } from '@/ui/theme';
import { color, gutter, radius, size, space, z } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { Dialog } from './dialog';
import type { InteractionPreviewState } from './pressable';
import { Sheet } from './sheet';
import { hideToast, showToast, ToastHost, ToastOutlet } from './toast';
import { GROUND, PREVIEW, STATES } from './toast.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;
type ToastInput = Parameters<typeof showToast>[0];

const STATE_NAMES = ['success', 'info', 'action', 'warning', 'error', 'longText'] as const;

const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;

const PAGE = 'probe.page';
const OVERLAY = 'probe.overlay';
const WARNING_HAPTIC = { method: 'notify', kind: 'warning' };
/** Long enough for the frame after a toast is first drawn, when its rise begins. */
const A_FRAME_MS = 40;

// A haptic is dropped when it follows another too closely, so each case starts a minute after the last.
let clock = Date.UTC(2026, 0, 1);

beforeEach(() => {
  vi.useFakeTimers();
  clock += 60_000;
  vi.setSystemTime(clock);
  setViewport(...COMPACT);
});

afterEach(() => {
  // The host goes before the clock does, so the toast's own timers are stopped by the host.
  cleanup();
  vi.useRealTimers();
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function Page(): JSX.Element {
  return (
    <ToastHost>
      <View testID={PAGE} />
    </ToastHost>
  );
}

/** Mounts the host around a page, in place of whatever was drawn before. */
function mount(options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(<Page />, options);
}

function show(input: ToastInput): void {
  act(() => {
    showToast(input);
  });
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function toasts(testID = 'toast'): HTMLElement[] {
  return screen.queryAllByTestId(testID);
}

/** The one toast showing now. */
function toast(testID = 'toast'): HTMLElement {
  return screen.getByTestId(testID);
}

/**
 * Tells a view where it is laid out, as the page does. jsdom lays nothing out, so the handler the
 * page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(element: Element, y: number, height: number): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the view listens for no layout');
  }
  act(() => {
    Reflect.apply(handler, element, [{ nativeEvent: { layout: { x: 0, y, width: 390, height } } }]);
  });
}

/** The layer the host draws its toast in: the view after the page. */
function layer(): HTMLElement {
  const found = screen.getByTestId(PAGE).nextElementSibling;
  if (!(found instanceof HTMLElement)) {
    throw new Error('the host drew no layer');
  }
  return found;
}

/** The drawing of the toast's one icon. */
function iconOf(element: HTMLElement): string {
  const paths = element.querySelectorAll('svg path');
  expect(element.querySelectorAll('svg')).toHaveLength(1);
  return [...paths].map((path) => path.getAttribute('d') ?? '').join(' ');
}

describe('Toast', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      const icons = new Map<StateName, string>();
      for (const state of STATE_NAMES) {
        mount({ theme });
        show(STATES[state]);
        // At rest, after its rise.
        wait(A_FRAME_MS);
        const element = toast();
        const name = `${state} ${theme}`;
        // Ink, with one icon that carries the kind: never a color, and a button only for its action.
        expect(element.style.backgroundColor, name).toBe(written(color[theme].inverseBg));
        expect(element.style.borderRadius, name).toBe(`${String(radius.control)}px`);
        expect(element.style.paddingTop, name).toBe(`${String(space.x3)}px`);
        expect(element.style.paddingBottom, name).toBe(`${String(space.x3)}px`);
        expect(element.style.paddingLeft, name).toBe(`${String(space.x4)}px`);
        expect(element.style.paddingRight, name).toBe(`${String(space.x4)}px`);
        expect(element.style.maxWidth, name).toBe(`${String(size.toastMax)}px`);
        expect(element.style.flexDirection, name).toBe('row');
        expect(element.style.boxShadow, name).toBe(drawnShadow(theme, 'overlay'));
        expect(element.style.opacity, name).toBe('1');
        const words = within(element).getByText(STATES[state].text);
        expect(words.style.color, name).toBe(written(color[theme].inverseText));
        expect(within(element).queryAllByRole('button'), name).toHaveLength(
          state === 'action' ? 1 : 0,
        );
        expect(within(element).queryAllByRole('link'), name).toHaveLength(0);
        const icon = iconOf(element);
        expect(icon, name).toMatch(/^M/);
        expect(element.querySelector('svg path')?.getAttribute('stroke'), name).toBe(
          color[theme].inverseText,
        );
        icons.set(state, icon);
      }
      // A check, an information sign, a warning sign and an error sign; the long sentence is an error.
      expect(new Set(icons.values()).size, theme).toBe(4);
      expect(icons.get('action'), theme).toBe(icons.get('success'));
      expect(icons.get('longText'), theme).toBe(icons.get('error'));
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    const preview: Readonly<Partial<Record<StateName, InteractionPreviewState>>> = PREVIEW;
    expect(preview).toEqual({});
    expect(GROUND).toEqual({});
    expect(STATES.success).toEqual({ kind: 'success', text: 'Link copied' });
    expect(STATES.error).toEqual({
      kind: 'error',
      text: "Couldn't follow this office. Try again.",
    });
    expect(STATES.warning.kind).toBe('warning');
  });

  it('its action takes back what it tells of, and takes the toast away', () => {
    const onPress = vi.fn();
    const onGone = vi.fn();
    mount();
    show({
      kind: 'success',
      text: 'Text removed.',
      action: { label: 'Undo', onPress, testID: 'probe.undo' },
      onGone,
    });
    const undo = within(toast()).getByRole('button', { name: 'Undo' });
    expect(undo.getAttribute('data-testid')).toBe('probe.undo');
    fireEvent.click(undo);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(toasts()).toHaveLength(0);
    // Its time was stopped with it: nothing goes twice.
    wait(motion.duration.toastHold * 2);
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('a toast its action replaces stays', () => {
    mount();
    show({
      kind: 'success',
      text: 'Text removed.',
      action: {
        label: 'Undo',
        onPress: () => {
          showToast({ kind: 'info', text: 'Text put back.' });
        },
        testID: 'probe.undo',
      },
    });
    fireEvent.click(screen.getByTestId('probe.undo'));
    expect(toast().textContent).toContain('Text put back.');
  });

  it('is told once when it goes, by time, by another or by hand', () => {
    const onGone = vi.fn();
    mount();
    show({ kind: 'info', text: 'One', onGone });
    show({ kind: 'info', text: 'Two', onGone, testID: 'probe.two' });
    expect(onGone).toHaveBeenCalledTimes(1);
    act(() => {
      hideToast('probe.other');
    });
    expect(toasts('probe.two')).toHaveLength(1);
    act(() => {
      hideToast('probe.two');
    });
    expect(toasts('probe.two')).toHaveLength(0);
    expect(onGone).toHaveBeenCalledTimes(2);
    show({ kind: 'info', text: 'Three', onGone });
    wait(motion.duration.toastHold * 2);
    expect(onGone).toHaveBeenCalledTimes(3);
  });

  it('success is a polite status and error an assertive alert', () => {
    mount();
    show(STATES.success);
    expect(screen.getByRole('status')).toBe(toast());
    expect(toast().getAttribute('aria-live')).toBe('polite');
    show(STATES.error);
    expect(screen.getByRole('alert')).toBe(toast());
    expect(toast().getAttribute('aria-live')).toBe('assertive');
    show(STATES.warning);
    expect(screen.getByRole('alert')).toBe(toast());
    expect(toast().getAttribute('aria-live')).toBe('assertive');
  });

  it('an error or warning toast plays the warning haptic and success plays none', () => {
    mount();
    show(STATES.success);
    expect(hapticsFake.calls).toEqual([]);
    show(STATES.error);
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC]);
    wait(motion.duration.toastHold);
    show(STATES.warning);
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC, WARNING_HAPTIC]);
    wait(motion.duration.toastHold);
    show(STATES.success);
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC, WARNING_HAPTIC]);
  });

  it('rises in, holds four seconds and then fades out', () => {
    expect(motion.duration.toastHold).toBe(4000);
    expect(motion.distance.riseIncoming).toBe(8);
    mount();
    show(STATES.success);
    // The first frame is the start of the rise: clear, and the rise's distance low (MO-toast).
    expect(toast().style.opacity).toBe('0');
    expect(toast().style.transform).toBe(`translateY(${String(motion.distance.riseIncoming)}px)`);
    wait(A_FRAME_MS);
    // It lands in its place at full strength and stays there for the hold.
    expect(toast().style.opacity).toBe('1');
    expect(toast().style.transform).toBe('translateY(0px)');
    wait(motion.duration.toastHold - A_FRAME_MS - 1);
    expect(toast().style.opacity).toBe('1');
    expect(toast().style.transform).toBe('translateY(0px)');
    wait(1);
    // It leaves by the fade alone: it does not go back down.
    expect(toast().style.opacity).toBe('0');
    expect(toast().style.transform).not.toContain(String(motion.distance.riseIncoming));
    wait(motion.duration.fade - 1);
    expect(toasts()).toHaveLength(1);
    wait(1);
    expect(toasts()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('under reduced motion it fades in with no rise, holds and fades out', () => {
    mount({ reducedMotion: true });
    show(STATES.success);
    // Clear at first, and already in its place: it never moves.
    expect(toast().style.opacity).toBe('0');
    expect(toast().style.transform).toBe('');
    wait(A_FRAME_MS);
    expect(toast().style.opacity).toBe('1');
    expect(toast().style.transform).toBe('');
    wait(motion.duration.toastHold - A_FRAME_MS - 1);
    expect(toast().style.opacity).toBe('1');
    wait(1);
    expect(toast().style.opacity).toBe('0');
    expect(toast().style.transform).toBe('');
    wait(motion.duration.fade - 1);
    expect(toasts()).toHaveLength(1);
    wait(1);
    expect(toasts()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a new toast replaces the one showing', () => {
    mount();
    show(STATES.success);
    wait(motion.duration.toastHold - 1);
    show(STATES.error);
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText(STATES.error.text)).toBeDefined();
    expect(screen.queryByText(STATES.success.text)).toBeNull();
    // Its time starts again: the first toast's hold does not end the second.
    wait(motion.duration.toastHold - 1);
    expect(toast().style.opacity).toBe('1');
    wait(1 + motion.duration.fade);
    expect(toasts()).toHaveLength(0);

    // One that is fading out is replaced as well: the new one rises in to full strength.
    show(STATES.success);
    wait(motion.duration.toastHold);
    expect(toast().style.opacity).toBe('0');
    show(STATES.warning);
    expect(toasts()).toHaveLength(1);
    wait(A_FRAME_MS);
    expect(toast().style.opacity).toBe('1');
    expect(toast().style.transform).toBe('translateY(0px)');
    wait(motion.duration.fade);
    expect(within(toast()).getByText(STATES.warning.text)).toBeDefined();
  });

  it('does nothing without a host', () => {
    cleanup();
    renderWithProviders(<View testID={PAGE} />);
    showToast(STATES.error);
    expect(toasts()).toHaveLength(0);
    expect(hapticsFake.calls).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    // A host mounted afterwards has nothing to show.
    mount();
    expect(toasts()).toHaveLength(0);
    // And a host that leaves takes its toast with it.
    show(STATES.success);
    expect(toasts()).toHaveLength(1);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
    mount();
    expect(toasts()).toHaveLength(0);
  });

  it('takes the testID it is given', () => {
    mount();
    show({ ...STATES.success, testID: 'probe.toast' });
    expect(toasts()).toHaveLength(0);
    expect(within(toast('probe.toast')).getByText('Link copied')).toBeDefined();
  });

  it('stands above the bottom chrome on a phone and in the content slot beside the rail', () => {
    mount();
    show(STATES.success);
    // A phone with nothing at the bottom edge: over the bottom inset, which the fixture has none of.
    expect(layer().style.position).toBe('absolute');
    expect(layer().style.alignItems).toBe('center');
    expect(layer().style.zIndex).toBe(String(z.toast));
    expect(window.getComputedStyle(layer()).pointerEvents).toBe('none');
    expect(layer().style.left).toBe('0px');
    expect(layer().style.right).toBe('0px');
    expect(layer().style.bottom).toBe(`${String(space.x4)}px`);
    expect(layer().style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    expect(layer().style.paddingRight).toBe(`${String(gutter.regular)}px`);
    expect(layer().contains(toast())).toBe(true);

    // A tab bar reports its height, and the toast stands above it.
    act(() => {
      reportBottomChrome('probe', size.tabBar);
    });
    expect(layer().style.bottom).toBe(`${String(size.tabBar + space.x4)}px`);
    act(() => {
      clearBottomChrome('probe');
    });
    expect(layer().style.bottom).toBe(`${String(space.x4)}px`);

    // Medium, on a screen with no rail: centered in the window, which is the whole content slot.
    setViewport(...MEDIUM);
    expect(layer().style.left).toBe('0px');
    expect(layer().style.right).toBe('0px');
    expect(layer().style.bottom).toBe(`${String(space.x6)}px`);
    // The shell draws the icon rail and says so: the toast stands right of it.
    act(() => {
      reportSideChrome('probe', size.railIcon);
    });
    expect(layer().style.left).toBe(`${String(size.railIcon)}px`);
    expect(layer().style.right).toBe('0px');
    act(() => {
      clearSideChrome('probe');
    });

    // Expanded, with no rail: centered in the window.
    setViewport(...EXPANDED);
    expect(layer().style.left).toBe('0px');
    expect(layer().style.right).toBe('0px');
    expect(layer().style.bottom).toBe(`${String(space.x6)}px`);
    // Right of the labeled rail, centered in the rest of the window.
    act(() => {
      reportSideChrome('probe', size.rail);
    });
    expect(layer().style.left).toBe(`${String(size.rail)}px`);
    expect(layer().style.right).toBe('0px');
    act(() => {
      clearSideChrome('probe');
    });
    expect(layer().style.left).toBe('0px');
  });

  it('stands above the footer of a screen at medium and expanded', () => {
    // A footer's height, as a screen reports it at every width.
    const footer = size.button + space.x4 * 2;
    mount();
    show(STATES.success);
    for (const viewport of [MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      expect(layer().style.bottom).toBe(`${String(space.x6)}px`);
      act(() => {
        reportBottomChrome('probe', footer);
      });
      // Clear of the footer's button, never over it.
      expect(layer().style.bottom).toBe(`${String(footer + space.x6)}px`);
      act(() => {
        clearBottomChrome('probe');
      });
      expect(layer().style.bottom).toBe(`${String(space.x6)}px`);
    }
  });

  it('the shell says which rail it draws, and a shell without chrome says none', () => {
    const shell = (mode: 'app' | 'bare'): JSX.Element => (
      <ToastHost>
        <AppShell
          mode={mode}
          active="explore"
          onNavigate={() => undefined}
          onReselect={() => undefined}
          unread={{ activity: 0, chats: 0 }}
          viewer={ACCOUNT}
          topBar={null}
          banner={null}
        >
          <View testID={PAGE} />
        </AppShell>
      </ToastHost>
    );
    /** The left edge of the layer the host draws the toast in. */
    const leftOf = (mode: 'app' | 'bare', viewport: readonly [number, number]): string => {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(shell(mode));
      show(STATES.success);
      const drawn = toast().parentElement;
      if (drawn === null) {
        throw new Error('the host drew no layer');
      }
      return drawn.style.left;
    };
    expect(leftOf('app', COMPACT)).toBe('0px');
    expect(leftOf('app', MEDIUM)).toBe(`${String(size.railIcon)}px`);
    expect(leftOf('app', EXPANDED)).toBe(`${String(size.rail)}px`);
    // Welcome, sign-in, onboarding and the system screens have no rail: the toast is centered.
    expect(leftOf('bare', MEDIUM)).toBe('0px');
    expect(leftOf('bare', EXPANDED)).toBe('0px');
  });

  it('is drawn inside an open dialog, above its scrim, and nowhere else', () => {
    function WithDialog({ open }: { open: boolean }): JSX.Element {
      return (
        <ToastHost>
          <View testID={PAGE} />
          <Dialog
            open={open}
            onClose={() => undefined}
            title="Delete this post?"
            testID={OVERLAY}
          />
        </ToastHost>
      );
    }
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      const view = renderWithProviders(<WithDialog open={true} />);
      // A rail under the dialog does not move a toast that stands in the window.
      act(() => {
        reportSideChrome('probe', size.rail);
        reportBottomChrome('probe', size.tabBar);
      });
      show(STATES.error);
      const frame = screen.getByTestId(OVERLAY);
      const root = frame.parentElement;
      expect(toasts(), String(viewport[0])).toHaveLength(1);
      // In the dialog's own layer, beside its frame and its scrim, so nothing covers it and a
      // screen reader held inside the dialog reaches it.
      const drawn = toast().parentElement;
      expect(drawn?.parentElement, String(viewport[0])).toBe(root);
      expect(view.container.contains(toast()), String(viewport[0])).toBe(false);
      expect(drawn?.style.zIndex).toBe(String(z.toast));
      expect(Number(drawn?.style.zIndex)).toBeGreaterThan(Number(frame.style.zIndex));
      expect(window.getComputedStyle(drawn ?? frame).pointerEvents).toBe('none');
      // Centered in the window the dialog covers: no rail and no tab bar count.
      expect(drawn?.style.left, String(viewport[0])).toBe('0px');
      expect(drawn?.style.right, String(viewport[0])).toBe('0px');
      expect(drawn?.style.bottom, String(viewport[0])).toBe(
        `${String(viewport === COMPACT ? space.x4 : space.x6)}px`,
      );
      expect(toast().getAttribute('role')).toBe('alert');

      // The dialog closes and goes: the toast that still holds is the host's again.
      view.rerender(<WithDialog open={false} />);
      wait(motion.duration.fade);
      expect(screen.queryByTestId(OVERLAY)).toBeNull();
      expect(toasts(), String(viewport[0])).toHaveLength(1);
      expect(view.container.contains(toast()), String(viewport[0])).toBe(true);
      act(() => {
        clearSideChrome('probe');
        clearBottomChrome('probe');
      });
    }
  });

  it('a screen with a theme of its own draws the toast itself, in that theme and at its text size', () => {
    function WithScreen({ outlet }: { outlet: boolean }): JSX.Element {
      return (
        <ToastHost>
          <View testID={PAGE}>
            <ThemeProvider choice="dark" textScale={1.3}>
              <View testID="probe.screen" />
              {outlet ? <ToastOutlet place="screen" /> : null}
            </ThemeProvider>
          </View>
        </ToastHost>
      );
    }
    const words = (): HTMLElement => within(toast()).getByText(STATES.success.text);
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      const view = renderWithProviders(<WithScreen outlet={true} />, { theme: 'light' });
      act(() => {
        reportSideChrome('probe', viewport === COMPACT ? 0 : size.railIcon);
        reportBottomChrome('probe', viewport === COMPACT ? size.tabBar : 0);
      });
      show(STATES.success);
      const name = String(viewport[0]);
      // One toast, after the screen's own content and inside its theme: the host draws none.
      expect(toasts(), name).toHaveLength(1);
      const drawn = toast().parentElement;
      expect(drawn?.previousElementSibling, name).toBe(screen.getByTestId('probe.screen'));
      expect(screen.getByTestId(PAGE).nextElementSibling, name).toBeNull();
      expect(toast().style.backgroundColor, name).toBe(written(color.dark.inverseBg));
      expect(words().style.color, name).toBe(written(color.dark.inverseText));
      expect(words().style.fontSize, name).toBe(`${String(typeRoles.label.size * 1.3)}px`);
      // It stands where the host would set it: above the bottom chrome, right of the rail.
      expect(drawn?.style.bottom, name).toBe(
        `${String(viewport === COMPACT ? size.tabBar + space.x4 : space.x6)}px`,
      );
      expect(drawn?.style.left, name).toBe(`${String(viewport === COMPACT ? 0 : size.railIcon)}px`);
      expect(drawn?.style.zIndex, name).toBe(String(z.toast));

      // Without the outlet the host draws it, in the app's theme and at the app's text size.
      view.rerender(<WithScreen outlet={false} />);
      expect(toasts(), name).toHaveLength(1);
      expect(layer().contains(toast()), name).toBe(true);
      expect(toast().style.backgroundColor, name).toBe(written(color.light.inverseBg));
      expect(words().style.fontSize, name).toBe(`${String(typeRoles.label.size)}px`);
      act(() => {
        clearSideChrome('probe');
        clearBottomChrome('probe');
      });
    }
  });

  it('is drawn inside an open sheet on a phone', () => {
    function WithSheet({ open }: { open: boolean }): JSX.Element {
      return (
        <ToastHost>
          <View testID={PAGE} />
          <Sheet
            open={open}
            onClose={() => undefined}
            title="Not interested?"
            footer={<View testID="sheet-footer" />}
            testID={OVERLAY}
          >
            <View testID="sheet-content" />
          </Sheet>
        </ToastHost>
      );
    }
    renderWithProviders(<WithSheet open={true} />);
    show(STATES.success);
    const frame = screen.getByTestId(OVERLAY);
    expect(toasts()).toHaveLength(1);
    // Inside the sheet's frame, at the line between its content and its footer.
    const drawn = toast().parentElement;
    const anchor = drawn?.parentElement;
    const outlet = anchor?.parentElement;
    expect(outlet?.parentElement).toBe(frame);
    expect(anchor?.style.height).toBe('0px');
    expect(outlet?.previousElementSibling).toBe(screen.getByTestId('sheet-content'));
    expect(outlet?.nextElementSibling?.contains(screen.getByTestId('sheet-footer'))).toBe(true);
    expect(drawn?.style.position).toBe('absolute');
    expect(drawn?.style.zIndex).toBe(String(z.toast));
    // Centered on the sheet: the layer reaches back over the gutter its outlet stands inside.
    expect(drawn?.style.left).toBe(`${String(-gutter.regular)}px`);
    expect(drawn?.style.right).toBe(`${String(-gutter.regular)}px`);
    expect(drawn?.style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    // Until the sheet is laid out the toast rises from that line.
    expect(drawn?.style.bottom).toBe('0px');
    if (!(outlet instanceof HTMLElement)) {
      throw new Error('the sheet holds no outlet');
    }

    // A short sheet: the window has room over it, and the toast stands above its top edge, where
    // it covers neither the title, the content nor a button.
    layOut(frame, 0, 220);
    layOut(outlet, 150, 0);
    expect(toast().parentElement?.style.bottom).toBe(`${String(150 + space.x4)}px`);
    // A sheet that leaves less room than a toast takes: it rises from the line above the footer.
    layOut(frame, 0, COMPACT[1] - size.listRowMin * 3 + 1);
    expect(toast().parentElement?.style.bottom).toBe('0px');
    layOut(frame, 0, COMPACT[1] - size.listRowMin * 3);
    expect(toast().parentElement?.style.bottom).toBe(`${String(150 + space.x4)}px`);

    // A sheet that is closed draws no toast: the host does.
    cleanup();
    renderWithProviders(<WithSheet open={false} />);
    show(STATES.success);
    expect(toasts()).toHaveLength(1);
    expect(screen.queryByTestId(OVERLAY)?.contains(toast()) ?? false).toBe(false);
    expect(toast().parentElement?.style.bottom).toBe(`${String(space.x4)}px`);
    expect(toast().parentElement?.style.paddingLeft).toBe(`${String(gutter.regular)}px`);
  });
});

describe('the toast of a failed toggle', () => {
  type Failure = Parameters<typeof reportOptimisticFailure>[0];

  const { t } = createI18n();

  function fail(failure: Failure): void {
    act(() => {
      reportOptimisticFailure(failure);
    });
  }

  it('a failed follow shows its sentence and the warning haptic', () => {
    mount();
    fail({ action: 'follow', code: 'internal' });
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText('Follow did not go through. Try again.')).toBeDefined();
    // An error: it interrupts, and it is felt once.
    expect(toast().getAttribute('role')).toBe('alert');
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC]);

    // Each action has its own sentence, and a later failure replaces the one showing.
    const sentences = [
      ['unfollow', 'Unfollow did not go through. Try again.'],
      ['bookmark', 'Bookmark was not saved. Try again.'],
      ['unbookmark', 'Bookmark was not removed. Try again.'],
    ] as const;
    for (const [action, sentence] of sentences) {
      fail({ action, code: 'unavailable' });
      expect(toasts(), action).toHaveLength(1);
      expect(within(toast()).getByText(sentence), action).toBeDefined();
    }
    // It leaves as every toast does.
    wait(motion.duration.toastHold + motion.duration.fade);
    expect(toasts()).toHaveLength(0);
  });

  it("a limit shows the code's sentence", () => {
    mount();
    fail({ action: 'follow', code: 'daily_limit_reached' });
    expect(t('errors:daily_limit_reached')).toBe(
      "You've reached today's limit for this. Try again later.",
    );
    expect(within(toast()).getByText(t('errors:daily_limit_reached'))).toBeDefined();
    expect(screen.queryByText('Follow did not go through. Try again.')).toBeNull();

    // The other codes that say what to do read their own sentence too, whatever the action.
    fail({ action: 'bookmark', code: 'rate_limited' });
    expect(within(toast()).getByText(t('errors:rate_limited'))).toBeDefined();
    fail({ action: 'unfollow', code: 'office_retired' });
    expect(within(toast()).getByText(t('errors:office_retired'))).toBeDefined();
    fail({ action: 'unbookmark', code: 'onboarding_incomplete' });
    expect(within(toast()).getByText(t('errors:onboarding_incomplete'))).toBeDefined();
    fail({ action: 'follow', code: 'account_suspended' });
    expect(within(toast()).getByText(t('errors:account_suspended'))).toBeDefined();
    // Any other code names the action that did not go through.
    fail({ action: 'bookmark', code: 'not_found' });
    expect(within(toast()).getByText('Bookmark was not saved. Try again.')).toBeDefined();
  });

  it('a Log out that did not go through says the generic sentence', () => {
    mount();
    fail({ action: 'logOut', code: 'internal' });
    expect(within(toast()).getByText('Something went wrong. Try again.')).toBeDefined();
    expect(toast().getAttribute('role')).toBe('alert');
  });

  it('a discarded post that may be up says so and where to delete it', () => {
    mount();
    fail({ action: 'discardPost', code: 'unavailable' });
    expect(
      within(toast()).getByText(
        'The post you discarded may still be up, so look on your profile and delete it there.',
      ),
    ).toBeDefined();
    expect(toast().getAttribute('role')).toBe('alert');
  });

  it('a failed Run shows its sentence', () => {
    mount();
    fail({ action: 'run', code: 'internal' });
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText('Run did not go through. Try again.')).toBeDefined();
    expect(toast().getAttribute('role')).toBe('alert');
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC]);
  });

  it('a failed like says so', () => {
    mount();
    fail({ action: 'like', code: 'internal' });
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText('Like did not go through. Try again.')).toBeDefined();
    expect(toast().getAttribute('role')).toBe('alert');
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC]);
  });

  it('a failed unlike says so', () => {
    mount();
    fail({ action: 'unlike', code: 'unavailable' });
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText('Unlike did not go through. Try again.')).toBeDefined();
    expect(toast().getAttribute('role')).toBe('alert');
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC]);
  });

  it('a failed repost and a failed undo show their sentences', () => {
    mount();
    fail({ action: 'repost', code: 'internal' });
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText('Repost did not go through. Try again.')).toBeDefined();
    expect(toast().getAttribute('role')).toBe('alert');
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC]);

    fail({ action: 'unrepost', code: 'unavailable' });
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText('Repost was not removed. Try again.')).toBeDefined();
  });

  it('a failed metrics refresh says so', () => {
    mount();
    fail({ action: 'metricsRefresh', code: 'internal' });
    expect(toasts()).toHaveLength(1);
    expect(
      within(toast()).getByText('The figures were not counted again. Try again.'),
    ).toBeDefined();
    expect(toast().getAttribute('role')).toBe('alert');
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC]);

    // A code that says what to do reads its own sentence.
    fail({ action: 'metricsRefresh', code: 'rate_limited' });
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText(t('errors:rate_limited'))).toBeDefined();
  });

  it('a logout the server has not heard of is said calmly, not as an error', () => {
    mount();
    fail({ action: 'logOutUnconfirmed', code: 'internal' });
    expect(toasts()).toHaveLength(1);
    expect(within(toast()).getByText(t('ui.optimistic.logOutUnconfirmed'))).toBeDefined();
    expect(toast().getAttribute('role')).not.toBe('alert');
    expect(hapticsFake.calls).toEqual([]);
  });

  it('unsubscribes on unmount', () => {
    mount();
    cleanup();
    reportOptimisticFailure({ action: 'follow', code: 'internal' });
    expect(toasts()).toHaveLength(0);
    expect(hapticsFake.calls).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);

    // A host mounted afterwards is the only one listening: one failure is one toast, felt once.
    // The clock moves a second at each reading, so a second toast would be felt as well.
    let reading = Date.now();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => {
      reading += 1000;
      return reading;
    });
    mount();
    fail({ action: 'follow', code: 'internal' });
    now.mockRestore();
    expect(toasts()).toHaveLength(1);
    expect(hapticsFake.calls).toEqual([WARNING_HAPTIC]);
  });
});

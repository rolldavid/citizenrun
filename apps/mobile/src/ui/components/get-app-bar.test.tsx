import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import type { HostInstance } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, gutter, rule, size, space, wordsFrom } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { GetAppBar } from './get-app-bar';
import type { GetAppBarProps } from './get-app-bar';
import { GROUND, PREVIEW, STATES } from './get-app-bar.fixtures';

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

const STATE_NAMES = ['default', 'longText'] as const;

const ALL: Readonly<Record<StateName, GetAppBarProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

// A desktop window, where the bar is most often met; a case about a narrow one sets its own.
beforeEach(() => {
  setViewport(1440, 900);
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one bar, in place of whatever was drawn before, and gives it back. */
function draw(props: GetAppBarProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<GetAppBar {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The box a button draws: the part that carries its height and its fill. */
function faceOf(button: HTMLElement): HTMLElement {
  const face = button.querySelector<HTMLElement>('[style*="min-height"]');
  if (face === null) {
    throw new Error('the button has no face');
  }
  return face;
}

describe('GetAppBar', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const bar = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // A row on the well with the gutter at its sides: no rule, no shadow, no color.
          expect(bar.style.backgroundColor, name).toBe(written(color[theme].well));
          expect(bar.style.flexDirection, name).toBe('row');
          expect(bar.style.paddingLeft, name).toBe(`${String(gutter.regular)}px`);
          expect(bar.style.paddingRight, name).toBe(`${String(gutter.regular)}px`);
          expect(bar.style.boxShadow, name).toBe('');
          expect(bar.style.borderWidth, name).toBe('');
          expect(bar.style.borderBottomWidth, name).toBe('');
          // At least the bar's height, and never held to it: larger text makes it higher.
          expect(bar.style.minHeight, name).toBe(`${String(size.getAppBar)}px`);
          expect(bar.style.height, name).toBe('');
          // It stands where the shell puts it.
          expect(bar.style.position, name).toBe('');
          expect(bar.style.zIndex, name).toBe('');
          // The line in the caption role, in the text color, then the button 12 after it.
          const line = within(bar).getByText(props.text);
          expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
          expect(line.style.color, name).toBe(written(color[theme].text));
          const middle = line.parentElement?.parentElement;
          expect(middle?.style.justifyContent, name).toBe('center');
          expect(middle?.style.gap, name).toBe(`${String(space.x3)}px`);
          expect(middle?.style.flexGrow, name).toBe('1');
          // The small outline button: 36 high on the surface, its words in the text color.
          const button = within(bar).getByTestId(`${props.testID}-get-app`);
          expect(button.textContent, name).toBe(props.buttonLabel);
          expect(faceOf(button).style.minHeight, name).toBe(`${String(size.buttonSmall)}px`);
          expect(faceOf(button).style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(within(button).getByText(props.buttonLabel).style.color, name).toBe(
            written(color[theme].text),
          );
          // A spacer as wide as the close button stands at the other end, so the middle is the middle.
          const spacer = bar.firstElementChild;
          expect(spacer instanceof HTMLElement && spacer.style.width, name).toBe(
            `${String(size.buttonSmall)}px`,
          );
          expect(spacer?.childElementCount, name).toBe(0);
          expect(bar.lastElementChild?.contains(screen.getByTestId(`${props.testID}-close`))).toBe(
            true,
          );
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the two states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.get-app-bar-${kebab(state)}`);
      expect(ALL[state].buttonLabel, state).toBe('Get the app');
    }
    expect(STATES.default.text).toBe('Deadline alerts and one-tap calendar are in the app.');
    expect(STATES.longText.text.length).toBeGreaterThanOrEqual(130);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('the line is one line with an ellipsis', () => {
    for (const state of STATE_NAMES) {
      const bar = draw(ALL[state]);
      const line = within(bar).getByText(ALL[state].text);
      const drawn = window.getComputedStyle(line);
      expect(drawn.whiteSpace, state).toBe('nowrap');
      expect(drawn.textOverflow, state).toBe('ellipsis');
      expect(drawn.overflow, state).toBe('hidden');
      // The line gives way before the buttons do: it alone may shrink.
      expect(line.parentElement?.style.flexShrink, state).toBe('1');
      const button = within(bar).getByTestId(`${ALL[state].testID}-get-app`);
      expect(line.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }
  });

  it('says the short line on a phone, and the whole one from there up', () => {
    const props = { ...STATES.default, shortText: 'Get deadline alerts' };
    expect(within(draw(props)).getByText(STATES.default.text)).toBeDefined();
    expect(screen.queryByText('Get deadline alerts')).toBeNull();
    setViewport(390, 844);
    expect(within(draw(props)).getByText('Get deadline alerts')).toBeDefined();
    expect(screen.queryByText(STATES.default.text)).toBeNull();
  });

  it('leaves a line that would be cut to screen readers, and its button stands alone', () => {
    const props = { ...STATES.default, shortText: 'Get deadline alerts' };
    const holder = (width: number): HTMLElement | null => {
      setViewport(width, 740);
      const bar = draw(props);
      expect(within(bar).getByTestId(`${props.testID}-get-app`).textContent).toBe('Get the app');
      return within(bar).getByText('Get deadline alerts').parentElement;
    };
    expect(holder(360)?.style.position).toBe('');
    expect(holder(wordsFrom.appBarLine)?.style.position).toBe('');
    for (const width of [wordsFrom.appBarLine - 1, 300, 276]) {
      const line = holder(width);
      expect(line?.style.position).toBe('absolute');
      expect(line?.style.width).toBe(`${String(rule.hairline)}px`);
      expect(line?.closest('[aria-hidden="true"]')).toBeNull();
    }
  });

  it('takes the gutter of the window it is in', () => {
    expect(draw(STATES.default).style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    setViewport(360, 740);
    const narrow = draw(STATES.longText);
    expect(narrow.style.paddingLeft).toBe(`${String(gutter.narrow)}px`);
    expect(narrow.style.paddingRight).toBe(`${String(gutter.narrow)}px`);
    // The two buttons keep their own width there: neither may shrink, so the line is what is cut.
    for (const part of ['get-app', 'close']) {
      const button = within(narrow).getByTestId(`${STATES.longText.testID}-${part}`);
      expect(button.closest('[style*="flex-shrink"]'), part).toBeNull();
    }
    expect(within(narrow).getByText(STATES.longText.text).parentElement?.style.flexShrink).toBe(
      '1',
    );
  });

  it('the button and the close button call back', () => {
    const onGetApp = vi.fn();
    const onClose = vi.fn();
    draw({ ...STATES.default, onGetApp, onClose });
    fireEvent.click(screen.getByTestId(`${STATES.default.testID}-get-app`));
    expect(onGetApp).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(`${STATES.default.testID}-close`));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onGetApp).toHaveBeenCalledTimes(1);
  });

  it('part testIDs', () => {
    const derived = [`${STATES.default.testID}-get-app`, `${STATES.default.testID}-close`];
    const bar = draw({
      ...STATES.default,
      partTestIDs: { getApp: 'appbar.get-app', close: 'appbar.close' },
    });
    expect(within(bar).getByTestId('appbar.get-app').textContent).toBe('Get the app');
    expect(within(bar).getByTestId('appbar.close').getAttribute('aria-label')).toBe('Close');
    for (const id of derived) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    const plain = draw(STATES.default);
    for (const id of derived) {
      expect(within(plain).getByTestId(id), id).toBeDefined();
      expect(id).toMatch(TEST_ID);
    }
    expect(screen.queryByTestId('appbar.close')).toBeNull();
  });

  it('the close button is named', () => {
    for (const state of STATE_NAMES) {
      const bar = draw(ALL[state]);
      const close = within(bar).getByRole('button', { name: 'Close' });
      expect(close.getAttribute('data-testid'), state).toBe(`${ALL[state].testID}-close`);
      // The plain icon button: no fill and no edge of its own.
      const disc = close.querySelector<HTMLElement>('[style*="border-radius"]');
      expect(disc?.style.backgroundColor, state).toBe('');
      expect(disc?.style.borderWidth, state).toBe('');
    }
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const bar = draw(props);
      // The bar claims no role: a reader meets its line, then its two buttons, each with a name.
      expect(bar.getAttribute('role'), state).toBeNull();
      const buttons = within(bar).getAllByRole('button');
      expect(
        buttons.map((button) => button.getAttribute('aria-label')),
        state,
      ).toEqual([props.buttonLabel, 'Close']);
      for (const button of buttons) {
        expect(button.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
      expect(within(bar).queryByRole('link'), state).toBeNull();
    }
  });

  it('the button ref reaches the button', () => {
    const buttonRef = createRef<HostInstance>();
    const bar = draw({ ...STATES.default, buttonRef });
    const button = within(bar).getByTestId(`${STATES.default.testID}-get-app`);
    const holder: unknown = buttonRef.current;
    expect(holder instanceof HTMLElement && holder.contains(button)).toBe(true);
    // Round the button alone: neither the line nor the close button is inside it.
    expect(holder instanceof HTMLElement && holder.textContent).toBe(STATES.default.buttonLabel);
  });

  it('respects reduced motion', () => {
    // The bar arrives whole and leaves with a cut, with motion reduced or not.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const bar = draw(ALL[state], { reducedMotion });
        const line = within(bar).getByText(ALL[state].text);
        for (const part of [bar, line, line.parentElement?.parentElement]) {
          expect(AT_REST, state).toContain(part?.style.transform);
          expect(part?.style.animationName, state).toBe('');
          expect(part?.style.opacity, state).toBe('');
        }
      }
    }
  });
});

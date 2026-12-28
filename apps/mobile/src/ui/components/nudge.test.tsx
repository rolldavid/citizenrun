import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import type { HostInstance } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { Nudge } from './nudge';
import type { NudgeProps } from './nudge';
import { GROUND, PREVIEW, STATES } from './nudge.fixtures';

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

const ALL: Readonly<Record<StateName, NudgeProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one nudge, in place of whatever was drawn before, and gives back its row. */
function draw(props: NudgeProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<Nudge {...props} />, options);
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

describe('Nudge', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const row = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // A raised surface row with a row's corners, 8 by 12 inside as a list row has it, and no rule round it.
          expect(row.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(row.style.borderRadius, name).toBe(`${String(radius.row)}px`);
          expect(row.style.boxShadow, name).toBe(drawnShadow(theme, 'raised'));
          expect(row.style.paddingTop, name).toBe(`${String(space.x2)}px`);
          expect(row.style.paddingBottom, name).toBe(`${String(space.x2)}px`);
          expect(row.style.paddingLeft, name).toBe(`${String(space.rowPadding)}px`);
          expect(row.style.paddingRight, name).toBe(`${String(space.rowPadding)}px`);
          expect(row.style.borderWidth, name).toBe('');
          expect(row.style.borderTopWidth, name).toBe('');
          expect(row.style.flexDirection, name).toBe('row');
          // No fixed height: the row grows with its sentence.
          expect(row.style.height, name).toBe('');
          // The sentence in the label role, never cut, in the room the buttons leave.
          const line = within(row).getByText(props.text);
          expect(line.style.fontFamily, name).toBe(typography.label.style.fontFamily);
          expect(line.style.color, name).toBe(written(color[theme].text));
          expect(line.style.webkitLineClamp, name).toBe('');
          expect(window.getComputedStyle(line).whiteSpace, name).not.toBe('nowrap');
          expect(line.parentElement?.style.flexGrow, name).toBe('1');
          expect(line.parentElement?.style.marginRight, name).toBe(`${String(space.x3)}px`);
          // The small outline button, never the brand's nor Run's: on the surface, its words in ink.
          const button = within(row).getByTestId(`${props.testID}-button`);
          expect(button.textContent, name).toBe(props.buttonLabel);
          expect(faceOf(button).style.minHeight, name).toBe(`${String(size.buttonSmall)}px`);
          expect(faceOf(button).style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(within(button).getByText(props.buttonLabel).style.color, name).toBe(
            written(color[theme].text),
          );
          // The close button last, 4 after the button.
          const close = within(row).getByTestId(`${props.testID}-close`);
          expect(row.lastElementChild?.contains(close), name).toBe(true);
          expect(
            row.lastElementChild instanceof HTMLElement && row.lastElementChild.style.marginLeft,
            name,
          ).toBe(`${String(space.x1)}px`);
          expect(button.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
            0,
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
      expect(ALL[state].testID, state).toBe(`gallery.nudge-${kebab(state)}`);
      expect(ALL[state].buttonLabel, state).toBe('Get the app');
    }
    expect(STATES.default.text).toBe('Get deadline alerts on your phone.');
    expect(STATES.longText.text.length).toBeGreaterThanOrEqual(110);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('button and dismiss call back', () => {
    const onPress = vi.fn();
    const onDismiss = vi.fn();
    draw({ ...STATES.default, onPress, onDismiss });
    fireEvent.click(screen.getByTestId(`${STATES.default.testID}-button`));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(`${STATES.default.testID}-close`));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('part testIDs', () => {
    const row = draw({ ...STATES.default, partTestIDs: { close: 'nudge.dismiss' } });
    expect(within(row).getByTestId('nudge.dismiss').getAttribute('aria-label')).toBe('Close');
    expect(screen.queryByTestId(`${STATES.default.testID}-close`)).toBeNull();
    // The button keeps the id it takes from the nudge's own.
    expect(within(row).getByTestId(`${STATES.default.testID}-button`)).toBeDefined();
    const plain = draw(STATES.default);
    expect(within(plain).getByTestId(`${STATES.default.testID}-close`)).toBeDefined();
    expect(`${STATES.default.testID}-close`).toMatch(TEST_ID);
    expect(`${STATES.default.testID}-button`).toMatch(TEST_ID);
    expect(screen.queryByTestId('nudge.dismiss')).toBeNull();
  });

  it('it stays in the flow', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state]);
      const outOfFlow = ['absolute', 'fixed', 'sticky'];
      // The row and each of its three places stand in the layout of the screen that draws them.
      for (const part of [row, ...row.children]) {
        expect(outOfFlow, state).not.toContain(window.getComputedStyle(part).position);
        expect(window.getComputedStyle(part).zIndex, state).not.toMatch(/^[1-9]/);
      }
      // Nothing of it is lifted out but the reach of a small control, which stays inside that
      // control's own press target.
      for (const part of row.querySelectorAll<HTMLElement>('*')) {
        if (outOfFlow.includes(window.getComputedStyle(part).position)) {
          expect(part.closest('[role="button"]'), state).not.toBeNull();
        }
      }
    }
  });

  it('the close button is named', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state]);
      const close = within(row).getByRole('button', { name: 'Close' });
      expect(close.getAttribute('data-testid'), state).toBe(`${ALL[state].testID}-close`);
      const disc = close.querySelector<HTMLElement>('[style*="border-radius"]');
      expect(disc?.style.backgroundColor, state).toBe('');
      expect(disc?.style.borderWidth, state).toBe('');
    }
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const row = draw(props);
      expect(row.getAttribute('role'), state).toBeNull();
      const buttons = within(row).getAllByRole('button');
      expect(
        buttons.map((button) => button.getAttribute('aria-label')),
        state,
      ).toEqual([props.buttonLabel, 'Close']);
      for (const button of buttons) {
        expect(button.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('the button ref reaches the button', () => {
    const buttonRef = createRef<HostInstance>();
    const row = draw({ ...STATES.default, buttonRef });
    const button = within(row).getByTestId(`${STATES.default.testID}-button`);
    const holder: unknown = buttonRef.current;
    expect(holder instanceof HTMLElement && holder.contains(button)).toBe(true);
    expect(holder instanceof HTMLElement && holder.textContent).toBe(STATES.default.buttonLabel);
  });

  it('respects reduced motion', () => {
    // The nudge arrives whole and leaves with a cut, with motion reduced or not.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const row = draw(ALL[state], { reducedMotion });
        for (const part of [row, ...row.children]) {
          const style = part instanceof HTMLElement ? part.style : null;
          expect(AT_REST, state).toContain(style?.transform);
          expect(style?.animationName, state).toBe('');
          expect(style?.opacity, state).toBe('');
        }
      }
    }
  });
});

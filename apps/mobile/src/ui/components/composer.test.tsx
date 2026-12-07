import { cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { typeRoles } from '@citizenrun/shared';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, rule, size, space } from '@/ui/tokens';

import { COMPOSER_COUNT_FROM_END, Composer } from './composer';
import type { ComposerProps } from './composer';
import { GROUND, PREVIEW, STATES } from './composer.fixtures';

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

// The props the input receives: a phone's key event is handed to them as a phone hands it.
const drawn = vi.hoisted(() => {
  const state: { inputs: Record<string, unknown>[] } = { inputs: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    TextInput: (props: ReactNative.TextInputProps): ReactElement => {
      drawn.inputs.push({ ...props });
      return createElement(actual.TextInput, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'empty',
  'typed',
  'sending',
  'replying',
  'nearLimit',
  'closed',
  'fiveLines',
] as const;

const ALL: Readonly<Record<StateName, ComposerProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one bar, in place of whatever was drawn before. */
function draw(props: ComposerProps, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  drawn.inputs = [];
  renderWithProviders(<Composer {...props} />, options);
}

function field(props: ComposerProps): HTMLElement {
  return screen.getByTestId(`${props.testID}-field`);
}

function sendButton(props: ComposerProps): HTMLElement {
  return screen.getByTestId(`${props.testID}-send`);
}

/** The outlined frame the field stands in. */
function frameOf(props: ComposerProps): HTMLElement {
  const frame = field(props).parentElement?.parentElement;
  if (!(frame instanceof HTMLElement)) {
    throw new Error('the field has no frame');
  }
  return frame;
}

/** The bar: the element that carries the top line. */
function barOf(inside: HTMLElement): HTMLElement {
  const bar = inside.closest<HTMLElement>('[style*="border-top-width"]');
  if (bar === null) {
    throw new Error('no bar is drawn');
  }
  return bar;
}

/** Hands the input a key press as a phone does: the key, and nothing of the modifier keys. */
function phoneKey(key: string): { preventDefault: ReturnType<typeof vi.fn> } {
  const onKeyPress = drawn.inputs.at(-1)?.['onKeyPress'];
  if (typeof onKeyPress !== 'function') {
    throw new Error('the input takes no key press');
  }
  const event = { nativeEvent: { key }, preventDefault: vi.fn() };
  onKeyPress(event);
  return event;
}

beforeEach(() => {
  hapticsFake.reset();
  // Each test is its own moment: a haptic is never dropped for following another test's closely.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000 * Math.random() + 3_600_000);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Composer', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          if (state === 'closed') {
            const closed = screen.getByTestId(`${props.testID}-closed`);
            const bar = barOf(closed);
            expect(bar.style.backgroundColor, name).toBe(written(color[theme].bg));
            expect(closed.style.color, name).toBe(written(color[theme].textSecondary));
            continue;
          }
          // The bar is on the ground, with a soft hairline on top and a step of room above and below.
          const bar = barOf(field(props));
          expect(bar.style.backgroundColor, name).toBe(written(color[theme].bg));
          expect(bar.style.borderTopWidth, name).toBe(`${String(rule.hairline)}px`);
          expect(bar.style.borderTopColor, name).toBe(written(color[theme].ruleSoft));
          expect(bar.style.paddingTop, name).toBe(`${String(space.x2)}px`);
          expect(bar.style.paddingBottom, name).toBe(`${String(space.x2)}px`);
          // The field: a control outline at the control radius on the surface, 44 high at least.
          const frame = frameOf(props);
          expect(frame.style.borderWidth, name).toBe(`${String(rule.control)}px`);
          expect(frame.style.borderColor, name).toBe(written(color[theme].rule));
          expect(frame.style.borderRadius, name).toBe(`${String(radius.control)}px`);
          expect(frame.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(frame.style.minHeight, name).toBe(`${String(size.target)}px`);
          expect(frame.style.flexGrow, name).toBe('1');
          // It grows with its text from one line to five, and scrolls the rest inside.
          const lines = field(props).parentElement;
          const line = typeRoles.body.lineHeight * scale;
          expect(Number.parseFloat(lines?.style.minHeight ?? ''), name).toBeCloseTo(line, 3);
          expect(Number.parseFloat(lines?.style.maxHeight ?? ''), name).toBeCloseTo(5 * line, 3);
          expect(lines?.style.overflow, name).toBe('hidden');
          // The send button stands after the field, at the foot of the row.
          const send = sendButton(props);
          const row = frame.parentElement;
          expect(row?.style.flexDirection, name).toBe('row');
          expect(row?.style.alignItems, name).toBe('flex-end');
          expect(row?.style.gap, name).toBe(`${String(space.x2)}px`);
          expect(frame.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING, name).toBe(
            Node.DOCUMENT_POSITION_FOLLOWING,
          );
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the seven states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.empty).toMatchObject({
      value: '',
      placeholder: 'Add a comment',
      canSend: false,
      maxLength: 1000,
    });
    expect(STATES.typed.canSend).toBe(true);
    expect(STATES.sending.busy).toBe(true);
    expect(STATES.replying.replyingTo.text).toBe('Replying to @dana.okafor');
    expect(STATES.nearLimit.value).toHaveLength(985);
    expect(STATES.closed.closedText).toBe('Comments are closed.');
    expect(STATES.fiveLines.value.split('\n')).toHaveLength(7);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      if (state === 'closed') continue;
      expect(screen.getByRole('textbox', { name: props.placeholder }), state).toBe(field(props));
      expect(screen.getByRole('button', { name: 'Send' }), state).toBe(sendButton(props));
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(props.testID, state).toBe(`gallery.composer-${kebab(state)}`);
      for (const control of document.querySelectorAll('textarea, input, [role="button"], button')) {
        expect(control.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    draw(STATES.replying);
    expect(
      [...document.querySelectorAll('[data-testid]')].map((part) =>
        part.getAttribute('data-testid'),
      ),
    ).toEqual([
      'gallery.composer-replying-cancel',
      'gallery.composer-replying-field',
      'gallery.composer-replying-send',
    ]);
  });

  it('respects reduced motion', () => {
    // The bar grows with its text in one frame: nothing slides, with reduced motion or without.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        draw(props, { reducedMotion });
        if (state === 'closed') continue;
        const bar = barOf(field(props));
        const send = sendButton(props);
        for (const part of [bar, ...bar.querySelectorAll<HTMLElement>('*')]) {
          if (send.contains(part)) continue;
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('send waits for canSend', () => {
    const onSend = vi.fn();
    draw({ ...STATES.empty, onSend });
    // Nothing to send: the button is off, and a press and Enter do nothing.
    expect(sendButton(STATES.empty).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(sendButton(STATES.empty));
    fireEvent.keyDown(field(STATES.empty), { key: 'Enter', shiftKey: false });
    expect(onSend).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);

    draw({ ...STATES.typed, onSend });
    expect(sendButton(STATES.typed).getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(sendButton(STATES.typed));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'light' }]);
  });

  it('Enter sends on the web', () => {
    const onSend = vi.fn();
    const onChangeText = vi.fn();
    draw({ ...STATES.typed, onSend, onChangeText });
    // fireEvent gives back false when the key's own effect, a new line, was stopped.
    expect(fireEvent.keyDown(field(STATES.typed), { key: 'Enter', shiftKey: false })).toBe(false);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onChangeText).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'light' }]);
    // Any other key is the field's own.
    expect(fireEvent.keyDown(field(STATES.typed), { key: 'a', shiftKey: false })).toBe(true);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('Shift and Enter make a line', () => {
    const onSend = vi.fn();
    draw({ ...STATES.typed, onSend });
    expect(fireEvent.keyDown(field(STATES.typed), { key: 'Enter', shiftKey: true })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    // Enter that ends a word of an input method is not the end of the comment either.
    expect(
      fireEvent.keyDown(field(STATES.typed), { key: 'Enter', shiftKey: false, isComposing: true }),
    ).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
  });

  it('the return key makes a line on phones', () => {
    const onSend = vi.fn();
    draw({ ...STATES.typed, onSend });
    // A phone's event names the key and says nothing of Shift: the key makes a line.
    const event = phoneKey('Enter');
    expect(onSend).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
    // The field is one of many lines, so the return key has a line to make.
    expect(drawn.inputs.at(-1)?.['multiline']).toBe(true);
    expect(field(STATES.typed).tagName).toBe('TEXTAREA');
  });

  it('busy', () => {
    const onSend = vi.fn();
    draw({ ...STATES.sending, onSend });
    expect(sendButton(STATES.sending).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(sendButton(STATES.sending));
    fireEvent.keyDown(field(STATES.sending), { key: 'Enter', shiftKey: false });
    expect(onSend).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
    // What was typed stays in the field while it is sent.
    expect((field(STATES.sending) as HTMLTextAreaElement).value).toBe(STATES.sending.value);
  });

  it('replying', () => {
    const onCancel = vi.fn();
    const onSend = vi.fn();
    draw({
      ...STATES.replying,
      onSend,
      replyingTo: { text: 'Replying to @dana.okafor', onCancel },
    });
    const line = screen.getByText('Replying to @dana.okafor');
    expect(line.style.color).toBe(written(color.light.textSecondary));
    // The line stands over the field.
    expect(
      line.compareDocumentPosition(field(STATES.replying)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel.getAttribute('data-testid')).toBe('gallery.composer-replying-cancel');
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
    // Without a reply there is no such line and no such button.
    draw(STATES.typed);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('the count near the limit', () => {
    draw(STATES.nearLimit);
    const count = screen.getByText('985 / 1000');
    expect(count.style.color).toBe(written(color.light.textSecondary));
    expect(count.style.fontVariant).toContain('tabular-nums');
    // The field is described by its count.
    const described = field(STATES.nearLimit).getAttribute('aria-describedby') ?? '';
    expect(described).not.toBe('');
    expect(document.getElementById(described)?.textContent).toBe('985 / 1000');
    expect((field(STATES.nearLimit) as HTMLTextAreaElement).maxLength).toBe(1000);

    // Far from the limit there is no count.
    draw(STATES.typed);
    expect(screen.queryByText(/\d+ \/ 1000/)).toBeNull();
    expect(field(STATES.typed).getAttribute('aria-describedby')).toBeNull();

    // It appears with the twentieth character from the end, and not one before.
    expect(COMPOSER_COUNT_FROM_END).toBe(20);
    draw({ ...STATES.typed, value: 'a'.repeat(979) });
    expect(screen.queryByText('979 / 1000')).toBeNull();
    draw({ ...STATES.typed, value: 'a'.repeat(980) });
    expect(screen.getByText('980 / 1000')).toBeTruthy();
    // At the limit it is said once.
    draw({ ...STATES.typed, value: 'a'.repeat(1000) });
    expect(screen.getByText('1000 / 1000').closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('closed replaces the bar', () => {
    draw(STATES.closed);
    const closed = screen.getByTestId('gallery.composer-closed-closed');
    expect(closed.textContent).toBe('Comments are closed.');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelectorAll('textarea, input, button, [tabindex]')).toHaveLength(0);
    // The line is all the bar holds.
    expect(barOf(closed).textContent).toBe('Comments are closed.');
    expect(drawn.inputs).toHaveLength(0);
  });

  it('labelled by its placeholder', () => {
    draw(STATES.empty);
    const input = field(STATES.empty);
    expect(screen.getByRole('textbox', { name: 'Add a comment' })).toBe(input);
    expect(input.getAttribute('aria-label')).toBe('Add a comment');
    expect(input.getAttribute('placeholder')).toBe('Add a comment');
    // No label is drawn beside it: the bar holds no words but the unseen copy's closing mark.
    expect(barOf(input).textContent).toBe('\u200B');
  });

  it('typing is the caller’s', () => {
    const onChangeText = vi.fn();
    draw({ ...STATES.empty, onChangeText });
    fireEvent.change(field(STATES.empty), { target: { value: 'See you there.' } });
    expect(onChangeText.mock.calls).toEqual([['See you there.']]);
    // The bar keeps nothing: the field shows what it is given.
    expect((field(STATES.empty) as HTMLTextAreaElement).value).toBe('');
  });
});

import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { size } from '@/ui/tokens';

import { ReplyEditor } from './reply-editor';
import type { ReplyEditorProps } from './reply-editor';
import { GROUND, PREVIEW, STATES } from './reply-editor.fixtures';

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
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['new', 'editing', 'tooLong', 'refused', 'saving'] as const;

const ALL: Readonly<Record<StateName, ReplyEditorProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

/** Each theme once, and each text size once. */
const DRAWN = [
  ['light', 1],
  ['dark', 1.3],
] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';

beforeEach(() => {
  setViewport(...COMPACT);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Lets the sheet finish opening or closing. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(Math.max(motion.duration.sheet, motion.duration.fade) + 1);
  });
}

/** Renders one editor in place of whatever was drawn before, open and at rest. */
function draw(props: ReplyEditorProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<ReplyEditor {...props} />, options);
  settle();
  return screen.getByTestId(props.testID);
}

/** The field's own input. */
function field(props: ReplyEditorProps): HTMLTextAreaElement {
  const root = screen.getByTestId(`${props.testID}-field`);
  const input = root instanceof HTMLTextAreaElement ? root : root.querySelector('textarea');
  if (input === null) {
    throw new Error('the editor draws no field');
  }
  return input;
}

function save(props: ReplyEditorProps): HTMLElement {
  return screen.getByTestId(`${props.testID}-save`);
}

function disabled(control: HTMLElement): boolean {
  return control.getAttribute('aria-disabled') === 'true';
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement): number {
  const frame = control.matches('[style*="min-height"]')
    ? control
    : control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return parseFloat(frame?.style.minHeight ?? '0') + slop;
}

describe('ReplyEditor', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const [theme, scale] of DRAWN) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const root = draw(fixture, { theme, textScale: scale });
        const name = `${state} ${theme} ${String(scale)}`;
        // The heading names the topic, and the field holds the text as given.
        expect(within(root).getByRole('heading', { name: fixture.title }), name).toBeDefined();
        expect(field(fixture).value, name).toBe(fixture.value);
        // What a reply may hold is under the field, or the refusal in its place; then the count.
        expect(root.textContent, name).toContain(fixture.fieldError ?? fixture.helper);
        expect(root.textContent, name).toContain(
          `${String(Array.from(fixture.value).length)} / ${String(fixture.max)}`,
        );
        expect(save(fixture).textContent, name).toBe(fixture.saveLabel);
        expect(screen.queryByTestId(`${fixture.testID}-remove`) !== null, name).toBe(
          fixture.remove !== null,
        );
        expect(screen.queryByTestId(`${fixture.testID}-error`), name).toBeNull();
        // A sheet on a phone.
        expect(screen.queryByTestId(`${fixture.testID}-scrim`), name).not.toBeNull();
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('a dialog on a wide window', () => {
    setViewport(...EXPANDED);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(screen.getByRole('dialog', { name: fixture.title }), state).toBe(root);
      expect(field(fixture).value, state).toBe(fixture.value);
      expect(save(fixture).textContent, state).toBe(fixture.saveLabel);
    }
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      expect(fixture.testID, state).toBe(`gallery.reply-editor-${kebab(state)}`);
      expect(fixture.open, state).toBe(true);
      expect(fixture.max, state).toBe(500);
      expect(fixture.maxLineBreaks, state).toBe(5);
      expect(fixture.error, state).toBeNull();
    }
    expect(STATES.new.value).toBe('');
    expect(STATES.new.remove).toBeNull();
    expect(STATES.tooLong.value.split('\n')).toHaveLength(7);
    expect(STATES.refused.fieldError).not.toBeNull();
    expect(STATES.saving.busy).toBe(true);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // A dialog named by its heading, with one field named the same.
      expect(screen.getByRole('dialog', { name: fixture.title }), state).toBe(root);
      const input = field(fixture);
      expect(input.getAttribute('aria-label') ?? '', state).toContain(fixture.title);
      // One field of plain text: no formatting control and no preview.
      expect(root.querySelectorAll('textarea, input'), state).toHaveLength(1);
      const buttons = within(root)
        .getAllByRole('button')
        .map((node) => node.getAttribute('data-testid'));
      expect(buttons, state).toContain(`${fixture.testID}-save`);
      expect(within(root).getByRole('button', { name: fixture.saveLabel }), state).toBe(
        save(fixture),
      );
      if (fixture.remove !== null) {
        expect(within(root).getByRole('button', { name: fixture.remove.label }), state).toBe(
          screen.getByTestId(`${fixture.testID}-remove`),
        );
      }
    }
    // A refusal that is not about the text is an alert of its own.
    const failed = { ...STATES.editing, error: 'Something went wrong. Try again.' };
    draw(failed);
    expect(screen.getByTestId(`${failed.testID}-error`).textContent).toContain(failed.error);
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(screen.getByTestId(`${fixture.testID}-field`), state).toBeDefined();
      for (const element of root.querySelectorAll(PRESSABLE)) {
        const id = element.getAttribute('data-testid') ?? '';
        expect(id, state).toMatch(TEST_ID);
        expect(id.startsWith(`${fixture.testID}-`), state).toBe(true);
      }
    }
    // Closed, nothing of it is on the page.
    cleanup();
    renderWithProviders(<ReplyEditor {...STATES.editing} open={false} />);
    settle();
    expect(screen.queryByTestId(STATES.editing.testID)).toBeNull();
  });

  it('respects reduced motion', () => {
    cleanup();
    const fixture = STATES.editing;
    renderWithProviders(<ReplyEditor {...fixture} />, { reducedMotion: true });
    // Under reduced motion the sheet fades and does not rise.
    const sheet = screen.getByTestId(fixture.testID);
    expect(sheet.style.transform).toBe('');
    settle();
    expect(sheet.style.opacity).toBe('1');
    expect(sheet.style.transform).toBe('');
  });

  it('44-point targets', () => {
    for (const scale of [1, 1.3]) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        draw(fixture, { textScale: scale });
        const name = `${state} ${String(scale)}`;
        expect(targetHeight(save(fixture)), name).toBeGreaterThanOrEqual(size.target);
        const remove = screen.queryByTestId(`${fixture.testID}-remove`);
        if (remove !== null) {
          expect(targetHeight(remove), name).toBeGreaterThanOrEqual(size.target);
        }
        const box = field(fixture).closest<HTMLElement>('[style*="min-height"]');
        expect(parseFloat(box?.style.minHeight ?? '0'), name).toBeGreaterThanOrEqual(size.target);
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture, { textScale: 1.3 });
      // The field's text grows with the reader's size, and the helper is not cut.
      expect(parseFloat(field(fixture).style.fontSize), state).toBeCloseTo(16 * 1.3);
      const line = within(root).getByText(fixture.fieldError ?? fixture.helper);
      expect(line.style.maxHeight, state).toBe('');
      expect(line.style.cssText, state).not.toContain('line-clamp');
    }
  });

  it('save follows the reply rule', () => {
    const base = STATES.new;
    const cases: readonly (readonly [string, string, boolean])[] = [
      ['empty', '', false],
      ['one character', 'a', true],
      ['500 characters', 'a'.repeat(500), true],
      ['501 characters', 'a'.repeat(501), false],
      // Counted in characters: 500 of a character two code units long still fit.
      ['500 long characters', '\u{1F5F3}'.repeat(500), true],
      ['five line breaks', 'a\nb\nc\nd\ne\nf', true],
      ['six line breaks', 'a\nb\nc\nd\ne\nf\ng', false],
      // A line break written as two characters is one line break.
      ['five two-character breaks', 'a\r\nb\r\nc\r\nd\r\ne\r\nf', true],
      ['six two-character breaks', 'a\r\nb\r\nc\r\nd\r\ne\r\nf\r\ng', false],
      ['spaces only', '   \n  ', false],
      // The ends are trimmed before anything is counted.
      ['breaks at the ends', '\n\n\n\na\nb\n\n\n\n', true],
    ];
    for (const [name, value, allowed] of cases) {
      const onSave = vi.fn();
      const fixture = { ...base, value, onSave };
      draw(fixture);
      const control = save(fixture);
      expect(disabled(control), name).toBe(!allowed);
      fireEvent.click(control);
      expect(onSave, name).toHaveBeenCalledTimes(allowed ? 1 : 0);
    }
    // The field refuses a 501st character itself.
    draw(base);
    expect(field(base).maxLength).toBe(500);
    // Typing reaches the caller as typed; the editor keeps no text of its own.
    const onChange = vi.fn();
    const typed = { ...base, onChange };
    draw(typed);
    fireEvent.change(field(typed), { target: { value: 'A reply.' } });
    expect(onChange).toHaveBeenCalledWith('A reply.');
    expect(field(typed).value).toBe('');
    // With six line breaks the field says what a reply may hold, as its error.
    const root = draw(STATES.tooLong);
    expect(disabled(save(STATES.tooLong))).toBe(true);
    expect(within(root).getByRole('alert').textContent).toContain(STATES.tooLong.helper);
    // With five it is the helper it always was, and no error.
    const five = draw({ ...STATES.tooLong, value: 'One.\nTwo.\nThree.\nFour.\nFive.\nSix.' });
    expect(within(five).queryByRole('alert')).toBeNull();
    expect(within(five).getByText(STATES.tooLong.helper)).toBeDefined();
    // While a save is on its way nothing can be sent twice.
    const onSave = vi.fn();
    const saving = { ...STATES.saving, onSave };
    draw(saving);
    fireEvent.click(save(saving));
    expect(onSave).not.toHaveBeenCalled();
    expect(disabled(screen.getByTestId(`${saving.testID}-remove`))).toBe(true);
  });

  it('refused shows under the field', () => {
    const fixture = STATES.refused;
    const root = draw(fixture);
    // The server's message stands under the field, as the field's own error.
    const input = field(fixture);
    const message = within(root).getByRole('alert');
    expect(message.textContent).toContain(fixture.fieldError);
    const described = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(
      described.some((id) => id !== '' && document.getElementById(id)?.contains(message)),
    ).toBe(true);
    expect(input.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // It is not the sheet's own notice, and the text can be changed and sent again.
    expect(screen.queryByTestId(`${fixture.testID}-error`)).toBeNull();
    expect(disabled(save(fixture))).toBe(false);
  });

  it('remove only with a reply', () => {
    // A new reply has nothing to remove.
    draw(STATES.new);
    expect(screen.queryByTestId(`${STATES.new.testID}-remove`)).toBeNull();
    // An existing one has the control, last in the sheet, and it reaches its caller.
    const onPress = vi.fn();
    const fixture = { ...STATES.editing, remove: { label: 'Remove reply', onPress } };
    const root = draw(fixture);
    const remove = screen.getByTestId(`${fixture.testID}-remove`);
    expect(remove.textContent).toBe('Remove reply');
    const buttons = within(root)
      .getAllByRole('button')
      .filter((node) => (node.getAttribute('data-testid') ?? '').startsWith(`${fixture.testID}-`));
    expect(buttons.at(-1)).toBe(remove);
    fireEvent.click(remove);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    draw({ ...STATES.editing, onClose });
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

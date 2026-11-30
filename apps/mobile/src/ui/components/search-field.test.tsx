import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import type { KeyEventLike } from '@/ui/shortcuts';
import { color, opacity, rule, size } from '@/ui/tokens';

import { SearchField } from './search-field';
import type { SearchFieldProps } from './search-field';
import { GROUND, PREVIEW, STATES } from './search-field.fixtures';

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

const STATE_NAMES = ['empty', 'filled', 'busy', 'disabled', 'withShortcut'] as const;

const ALL: Readonly<Record<StateName, SearchFieldProps>> = STATES;

const COMPACT = [390, 844] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.search';
const QUESTION = 'who sets electric rates?';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one field, in place of whatever was drawn before, and gives back its input. */
function draw(props: SearchFieldProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  setViewport(...COMPACT);
  renderWithProviders(<SearchField {...props} />, options);
  return screen.getByTestId(props.testID);
}

function drawState(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  return draw(ALL[state], options);
}

/** A field under the probe id. */
function probe(given: Partial<SearchFieldProps> = {}): SearchFieldProps {
  return {
    label: 'Search',
    placeholder: 'Offices, people, places',
    value: '',
    onChangeText: () => undefined,
    testID: PROBE,
    ...given,
  };
}

/** A field whose caller holds what is typed, as a screen does. */
function Held(props: Partial<SearchFieldProps> & { start?: string }): JSX.Element {
  const { start = '', onChangeText, ...rest } = props;
  const [value, setValue] = useState(start);
  return (
    <SearchField
      {...probe(rest)}
      value={value}
      onChangeText={(next) => {
        setValue(next);
        onChangeText?.(next);
      }}
    />
  );
}

function drawHeld(props: Partial<SearchFieldProps> & { start?: string } = {}): HTMLElement {
  cleanup();
  setViewport(...COMPACT);
  renderWithProviders(<Held {...props} />);
  return screen.getByTestId(PROBE);
}

/** The frame round an input: the row that is at least an input high. */
function frameOf(input: HTMLElement): HTMLElement {
  const frame = input.closest<HTMLElement>(`[style*="min-height: ${String(size.input)}px"]`);
  if (frame === null) {
    throw new Error('the input stands in no frame');
  }
  return frame;
}

/** The search icon's box, which hides it from a screen reader. */
function iconOf(input: HTMLElement): HTMLElement {
  const icon = frameOf(input).querySelector('svg')?.closest<HTMLElement>('[aria-hidden="true"]');
  if (icon === null || icon === undefined) {
    throw new Error('the frame draws no icon');
  }
  return icon;
}

/** What wraps the icon and carries its pulse. */
function pulseOf(input: HTMLElement): HTMLElement {
  const wrapper = iconOf(input).parentElement;
  if (wrapper === null) {
    throw new Error('the icon has no wrapper');
  }
  return wrapper;
}

function opacityOf(element: HTMLElement): number {
  return element.style.opacity === '' ? 1 : Number(element.style.opacity);
}

function slash(overrides: Partial<Omit<KeyEventLike, 'preventDefault'>> = {}): KeyEventLike & {
  preventDefault: ReturnType<typeof vi.fn<() => void>>;
} {
  return {
    key: '/',
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    inTextField: false,
    ...overrides,
    preventDefault: vi.fn<() => void>(),
  };
}

function emit(event: KeyEventLike): void {
  act(() => {
    linksFake.emitKey(event);
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('SearchField', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const input = drawState(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          const off = fixture.disabled === true;
          // One line of text in the body role, as any text field.
          expect(input.tagName, name).toBe('INPUT');
          expect(input, name).toHaveProperty('value', fixture.value);
          expect(input.getAttribute('placeholder'), name).toBe('Offices, people, places');
          expect(input.style.fontSize, name).toBe(`${String(16 * scale)}px`);
          const frame = frameOf(input);
          expect(frame.style.backgroundColor, name).toBe(
            written(off ? color[theme].disabledBg : color[theme].surface),
          );
          expect(frame.style.borderRadius, name).toBe('16px');
          // The outline of a field, and none on one that is off.
          expect(frame.style.borderWidth, name).toBe(off ? '0px' : `${String(rule.control)}px`);
          // The search icon, and a clear button only while the field holds text.
          expect(iconOf(input).style.width, name).toBe(`${String(size.icon.medium)}px`);
          expect(within(frame).queryAllByRole('button'), name).toHaveLength(
            fixture.value === '' ? 0 : 1,
          );
          // No status line and no helper: nothing describes the field.
          expect(input.getAttribute('aria-describedby'), name).toBeNull();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.filled.value).toBe(QUESTION);
    expect(STATES.busy.busy).toBe(true);
    expect(STATES.disabled.disabled).toBe(true);
    // One specimen alone takes the key: two fields holding it at once are an error.
    expect(STATE_NAMES.filter((state) => ALL[state].slashShortcut === true)).toEqual([
      'withShortcut',
    ]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const input = drawState(state);
      expect(screen.getByRole('textbox', { name: 'Search' }), state).toBe(input);
      expect(input.getAttribute('aria-label'), state).toBe('Search');
      // The icon is decoration.
      expect(iconOf(input).getAttribute('aria-hidden'), state).toBe('true');
    }
    // The clear button is named from the catalog.
    const filled = drawState('filled');
    expect(within(frameOf(filled)).getByRole('button').getAttribute('aria-label')).toBe('Clear');
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const input = drawState(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(input.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      // Everything a person can press or type into carries an id.
      for (const element of document.querySelectorAll('input, button, [role="button"]')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    drawState('filled');
    expect(screen.getByTestId(`${STATES.filled.testID}-clear`)).toBeDefined();
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    for (const state of STATE_NAMES) {
      const input = drawState(state, { reducedMotion: true });
      // Nothing pulses: a waiting icon is held at the low point of the pulse, the others at full.
      const held = ALL[state].busy === true ? opacity.skeletonLow : 1;
      for (let elapsed = 0; elapsed < motion.duration.pulse; elapsed += 200) {
        act(() => {
          vi.advanceTimersByTime(200);
        });
        expect(opacityOf(pulseOf(input)), state).toBe(held);
      }
      for (const part of [input, frameOf(input)]) {
        expect(part.style.transform, state).toBe('');
        expect(part.style.animationName, state).toBe('');
        expect(part.style.transitionProperty, state).toBe('');
      }
    }
  });

  it('a hidden label and the search icon', () => {
    const input = drawState('empty');
    // Named "Search", with the label nowhere on the page.
    expect(screen.getByRole('textbox', { name: 'Search' })).toBe(input);
    expect(input.getAttribute('aria-labelledby')).toBeNull();
    expect(screen.queryByText('Search')).toBeNull();
    // The medium search icon in the secondary color stands before the input.
    const icon = iconOf(input);
    expect(icon.style.width).toBe(`${String(size.icon.medium)}px`);
    expect(icon.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    const strokes = [...icon.querySelectorAll('[stroke]')]
      .map((shape) => shape.getAttribute('stroke'))
      .filter((stroke) => stroke !== null && stroke !== 'none');
    expect(strokes.length).toBeGreaterThan(0);
    for (const stroke of strokes) {
      expect(written(stroke ?? '')).toBe(written(color.light.textSecondary));
    }
    // The keyboard's return key says search, unless the caller says otherwise.
    expect(input.getAttribute('enterkeyhint')).toBe('search');
    expect(draw(probe({ submitLabel: 'done' })).getAttribute('enterkeyhint')).toBe('done');
  });

  it('Escape clears, then blurs', () => {
    const onChangeText = vi.fn();
    const onClear = vi.fn();
    const onFocusChange = vi.fn();
    const onKeyPress = vi.fn();
    const input = drawHeld({ start: QUESTION, onChangeText, onClear, onFocusChange, onKeyPress });
    act(() => {
      input.focus();
    });
    expect(onFocusChange.mock.calls).toEqual([[true]]);

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onChangeText.mock.calls).toEqual([['']]);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(input).toHaveProperty('value', '');
    // The field keeps its focus: the first press only clears.
    expect(document.activeElement).toBe(input);
    expect(onFocusChange).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.activeElement).not.toBe(input);
    expect(onFocusChange.mock.calls).toEqual([[true], [false]]);
    expect(onChangeText).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
    // The caller hears each key too, and another key does neither.
    act(() => {
      input.focus();
    });
    fireEvent.keyDown(input, { key: 'a' });
    expect(onKeyPress.mock.calls).toEqual([['Escape'], ['Escape'], ['a']]);
    expect(document.activeElement).toBe(input);
    expect(onChangeText).toHaveBeenCalledTimes(1);
  });

  it('the clear button empties the field and keeps the focus in it', () => {
    const onChangeText = vi.fn();
    const input = drawHeld({ start: QUESTION, onChangeText });
    fireEvent.click(screen.getByTestId(`${PROBE}-clear`));
    expect(onChangeText.mock.calls).toEqual([['']]);
    expect(input).toHaveProperty('value', '');
    expect(document.activeElement).toBe(input);
    // Empty, it has nothing to clear.
    expect(screen.queryByTestId(`${PROBE}-clear`)).toBeNull();

    // A caller's own clear is called in place of the field's: the caller holds the text.
    const own = vi.fn();
    const held = vi.fn();
    draw(probe({ value: QUESTION, onChangeText: held, onClear: own }));
    fireEvent.click(screen.getByTestId(`${PROBE}-clear`));
    expect(own).toHaveBeenCalledTimes(1);
    expect(held).not.toHaveBeenCalled();
  });

  it('slash focuses the field', () => {
    const input = drawState('withShortcut');
    expect(document.activeElement).not.toBe(input);
    const event = slash();
    emit(event);
    expect(document.activeElement).toBe(input);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    // The key is typed, not taken, while a text field has the focus; and never with a modifier.
    act(() => {
      input.blur();
    });
    emit(slash({ inTextField: true }));
    emit(slash({ metaKey: true }));
    expect(document.activeElement).not.toBe(input);

    // Without the screen's focus the field registers nothing.
    const plain = drawState('empty');
    const unheld = slash();
    emit(unheld);
    expect(document.activeElement).not.toBe(plain);
    expect(unheld.preventDefault).not.toHaveBeenCalled();
  });

  it('busy pulses the icon', () => {
    vi.useFakeTimers();
    const watch = (input: HTMLElement): number[] => {
      const seen: number[] = [];
      for (let elapsed = 0; elapsed < motion.duration.pulse; elapsed += 100) {
        act(() => {
          vi.advanceTimersByTime(100);
        });
        seen.push(opacityOf(pulseOf(input)));
      }
      return seen;
    };
    const busy = watch(drawState('busy'));
    expect(Math.min(...busy)).toBeLessThan(1);
    expect(Math.min(...busy)).toBeGreaterThanOrEqual(opacity.skeletonLow - 0.001);
    expect(Math.max(...busy)).toBeLessThanOrEqual(1);
    // Not waiting, the icon is still.
    expect(new Set(watch(drawState('filled')))).toEqual(new Set([1]));
    // Only the icon pulses: the frame and the text do not.
    const input = drawState('busy');
    expect(frameOf(input).style.opacity).toBe('');
    expect(input.style.opacity).toBe('');
  });

  it('nothing typed leaves the field', () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const onChangeText = vi.fn();
    const input = drawHeld({ onChangeText });
    act(() => {
      input.focus();
    });
    // Typed a letter at a time, as a person does.
    for (let length = 1; length <= QUESTION.length; length += 1) {
      fireEvent.change(input, { target: { value: QUESTION.slice(0, length) } });
    }
    expect(input).toHaveProperty('value', QUESTION);
    expect(onChangeText).toHaveBeenLastCalledWith(QUESTION);
    for (const spy of spies) {
      for (const call of spy.mock.calls) {
        expect(call.map(String).join(' ')).not.toContain(QUESTION);
      }
    }
    // The text is the input's value and nothing else on the page: no id, name, hint or title.
    for (const element of document.querySelectorAll('*')) {
      for (const attribute of element.attributes) {
        if (element === input && attribute.name === 'value') continue;
        expect(attribute.value, attribute.name).not.toContain(QUESTION);
      }
    }
    expect(document.body.textContent).not.toContain(QUESTION);
  });

  it('reports focus, and submits what its caller holds', () => {
    const onFocusChange = vi.fn();
    const onSubmit = vi.fn();
    const input = draw(probe({ value: QUESTION, onFocusChange, onSubmit }));
    act(() => {
      input.focus();
    });
    act(() => {
      input.blur();
    });
    expect(onFocusChange.mock.calls).toEqual([[true], [false]]);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // autoFocus is how a screen moves focus into it on a request.
    const focused = draw(probe({ autoFocus: true }));
    expect(document.activeElement).toBe(focused);
  });
});

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { color, rule, wordsFrom } from '@/ui/tokens';

import { ZipField } from './zip-field';
import type { ZipFieldProps } from './zip-field';
import { STATES } from './zip-field.fixtures';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

afterEach(cleanup);

function draw(props: ZipFieldProps, textScale = 1): HTMLInputElement {
  setViewport(390, 844);
  renderWithProviders(<ZipField {...props} testID="specimen.zip" />, { textScale });
  return screen.getByTestId<HTMLInputElement>('specimen.zip');
}

describe('ZipField', () => {
  it('is a numeric field a browser can fill with a postal code', () => {
    const input = draw(STATES.empty);
    expect(input.getAttribute('aria-label')).toBe('ZIP code');
    expect(input.placeholder).toBe('ZIP code');
    expect(input.inputMode).toBe('numeric');
    expect(input.autocomplete).toBe('postal-code');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('submits by its button and by Enter, and keeps the focus', async () => {
    const onSubmit = vi.fn();
    const input = draw({ ...STATES.filled, onSubmit });
    fireEvent.click(screen.getByTestId('specimen.zip-submit'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input);
    const left = new Promise((resolve) => {
      input.addEventListener('blur', resolve, { once: true });
    });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(2);
    // The web's field gives the focus up a tick after Enter, and it is given back.
    await left;
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
  });

  it('says why a press led nowhere, and keeps what was typed', () => {
    const input = draw(STATES.failed);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Could not load. Try again.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(alert.id);
    expect(input.value).toBe('00501');
  });

  it('takes no second submit while it waits', () => {
    const onSubmit = vi.fn();
    const input = draw({ ...STATES.busy, onSubmit });
    fireEvent.click(screen.getByTestId('specimen.zip-submit'));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('puts its button under the field with larger text on a phone', () => {
    const beside = (): boolean =>
      screen
        .getByTestId('specimen.zip')
        .parentElement?.contains(screen.getByTestId('specimen.zip-submit')) === true;
    draw(STATES.empty);
    expect(beside()).toBe(true);
    cleanup();
    draw(STATES.empty, 1.3);
    expect(beside()).toBe(false);
    // A page enlarged in a browser says so by its window alone.
    for (const [width, stands] of [
      [wordsFrom.zipButton, true],
      [wordsFrom.zipButton - 1, false],
      [276, false],
    ] as const) {
      cleanup();
      setViewport(width, 600);
      renderWithProviders(<ZipField {...STATES.empty} testID="specimen.zip" />);
      expect(beside(), String(width)).toBe(stands);
    }
  });

  it('moves neither the digits nor the button when an error draws its line', () => {
    const ends = (): number[] => {
      const box = screen.getByTestId('specimen.zip').parentElement;
      if (box === null) throw new Error('no field is drawn');
      const { paddingLeft, paddingRight, borderLeftWidth, borderRightWidth } =
        getComputedStyle(box);
      const sum = (a: string, b: string): number =>
        Number.parseFloat(a) + (Number.parseFloat(b) || 0);
      return [sum(paddingLeft, borderLeftWidth), sum(paddingRight, borderRightWidth)];
    };
    for (const state of [STATES.empty, STATES.beside]) {
      draw({ ...state, error: null });
      const still = ends();
      cleanup();
      draw({ ...state, error: 'x' });
      expect(ends()).toEqual(still);
      cleanup();
    }
  });

  it('beside a button that asks the device has no pin, and on a phone an arrow with the whole name', () => {
    const pins = (): number => {
      const submit = screen.getByTestId('specimen.zip-submit');
      const drawn = screen.getByTestId('specimen.zip').parentElement?.querySelectorAll('svg') ?? [];
      return [...drawn].filter((icon) => !submit.contains(icon)).length;
    };
    draw(STATES.empty);
    expect(pins()).toBe(1);
    cleanup();
    // With larger text the arrow keeps its place in the field.
    for (const textScale of [1, 1.3]) {
      const input = draw(STATES.beside, textScale);
      const submit = screen.getByTestId('specimen.zip-submit');
      expect(pins()).toBe(0);
      expect(submit.getAttribute('aria-label')).toBe('Explore offices');
      expect(submit.textContent).toBe('');
      expect(input.parentElement?.contains(submit)).toBe(true);
      cleanup();
    }
    setViewport(1440, 900);
    renderWithProviders(<ZipField {...STATES.beside} testID="specimen.zip" />);
    expect(screen.getByTestId('specimen.zip-submit').textContent).toBe('Explore offices');
  });

  it('draws one line inside its edge while it has the focus, in the color of an error it has', () => {
    for (const [state, line, width] of [
      [STATES.empty, color.light.brand, rule.fieldState],
      [STATES.invalid, color.light.danger, rule.focus],
    ] as const) {
      const input = draw({ ...state, ground: 'hero' });
      fireEvent.focus(input);
      const field = input.parentElement;
      if (field === null) throw new Error('the input stands in a field');
      const probe = document.createElement('div');
      probe.style.outlineColor = line;
      expect(getComputedStyle(field).outlineColor).toBe(probe.style.outlineColor);
      expect(field.style.outlineOffset).toBe(`${String(-width)}px`);
      cleanup();
    }
  });
});

import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, gradient, radius, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { FactTile, FactTiles } from './fact-tile';
import type { FactTileProps } from './fact-tile';
import { GROUND, PREVIEW, STATES } from './fact-tile.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Nothing here loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no asset is loaded here');
  },
}));

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'plain',
  'numeral',
  'estimate',
  'unknown',
  'noIcon',
  'wide',
  'wash',
  'split',
  'pressable',
  'hovered',
  'long',
] as const;

const ALL: Readonly<Record<StateName, FactTileProps>> = STATES;

const SHOWN: Readonly<Partial<Record<StateName, InteractionPreviewState>>> = PREVIEW;

const COMPACT = [390, 844] as const;

/** Renders one tile in a row of tiles, in place of whatever was drawn before: its slot and its box. */
function draw(
  props: FactTileProps,
  options: RenderWithProvidersOptions = {},
  preview: InteractionPreviewState = {},
): { slot: HTMLElement; box: HTMLElement } {
  cleanup();
  setViewport(...COMPACT);
  renderWithProviders(
    <InteractionPreview state={preview}>
      <FactTiles>
        <FactTile {...props} />
      </FactTiles>
    </InteractionPreview>,
    options,
  );
  const label = screen.getByText(props.label);
  const row = [...document.querySelectorAll<HTMLElement>('*')].find(
    (part) => part.style.flexWrap === 'wrap' && part.contains(label),
  );
  const slot = row?.firstElementChild;
  const box = [...(row?.querySelectorAll<HTMLElement>('*') ?? [])].find(
    (part) => part.style.padding === `${String(space.x3 + space.pip)}px`,
  );
  if (!(slot instanceof HTMLElement) || box === undefined) {
    throw new Error('no tile was drawn');
  }
  return { slot, box };
}

describe('FactTile', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        const { box } = draw(props, { theme }, SHOWN[state]);
        const name = `${state} ${theme}`;
        // A soft tile: the row radius, 14 of padding, and no outline as its edge.
        expect(box.style.borderRadius, name).toBe(`${String(radius.row)}px`);
        expect(box.style.borderWidth, name).toBe('');
        if (props.form === 'wash') {
          // On the wash gradient, with no shadow.
          expect(box.style.boxShadow, name).toBe('');
          const paint = box.firstElementChild?.firstElementChild as HTMLElement;
          expect(paint.style.backgroundColor, name).toBe(
            written(gradient[theme].wash.stops[0]?.[0] ?? ''),
          );
        } else {
          expect(box.style.boxShadow, name).toBe(drawnShadow(theme, 'raised'));
          expect(box.style.backgroundColor, name).toBe(
            written(state === 'hovered' ? color[theme].hoverBg : color[theme].surface),
          );
        }
        // The label in eyebrow capitals in the secondary color.
        const label = screen.getByText(props.label);
        expect(label.style.textTransform, name).toBe('uppercase');
        expect(label.style.color, name).toBe(written(color[theme].textSecondary));
        // The value: the unknown tag where nobody knows, "about" before an estimate, never faded.
        if (props.value.text === null) {
          expect(within(box).getByText('not known yet'), name).toBeDefined();
          expect(box.textContent, name).not.toContain('—');
        } else {
          const drawn = props.value.about ? `about ${props.value.text}` : props.value.text;
          const value = within(box).getByText(drawn);
          expect(value.style.color, name).toBe(written(color[theme].text));
          expect(value.style.opacity, name).toBe('');
          const role =
            props.valueRole === 'heading'
              ? 'heading'
              : props.form === 'wash'
                ? 'numeralHero'
                : 'numeralTitle';
          expect(value.style.fontSize, name).toBe(
            `${String(typography[role].style.fontSize ?? 0)}px`,
          );
        }
        if (props.line !== null) {
          expect(within(box).getByText(props.line).style.color, name).toBe(
            written(color[theme].textSecondary),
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

  it('the fixtures hold the eleven states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({ hovered: { hovered: true } });
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // A tile that only shows a fact is read as text: no role, no name, nothing to press.
    for (const state of ['plain', 'unknown', 'wide', 'wash', 'split'] as const) {
      const { slot } = draw(ALL[state]);
      expect(slot.querySelectorAll('[role="button"], button, a, [tabindex]'), state).toHaveLength(
        0,
      );
    }
    // With a press it is one button, named the label and the value as drawn.
    const onPress = vi.fn();
    draw({ ...STATES.pressable, onPress });
    const button = screen.getByRole('button', { name: 'Term: 4 years' });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    draw({ ...STATES.pressable, value: { text: '$48,000', about: true } });
    expect(screen.getByRole('button', { name: 'Term: about $48,000' })).toBeDefined();
    draw({ ...STATES.pressable, value: { text: null, about: false } });
    expect(screen.getByRole('button', { name: 'Term: not known yet' })).toBeDefined();
  });

  it('a pressable tile with no line reads its label and value as separate words, in the order of its name', () => {
    // The words of a text: letters and digits, apart at anything else.
    const words = (text: string | null): string[] =>
      (text ?? '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== '');
    for (const scale of [1, 1.3]) {
      draw({ ...STATES.pressable, line: null }, { textScale: scale });
      const button = screen.getByRole('button');
      expect(words(button.getAttribute('aria-label')), String(scale)).toEqual(
        words(button.textContent),
      );
      // The space is out of the tile's layout and hidden from a screen reader.
      const spaces = [...button.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
        (part) => part.textContent === ' ',
      );
      expect(spaces, String(scale)).toHaveLength(1);
      expect(spaces[0]?.parentElement?.style.position, String(scale)).toBe('absolute');
    }
  });

  it('has a testID', () => {
    draw(STATES.pressable);
    expect(screen.getByTestId('gallery.fact-tile-pressable').getAttribute('role')).toBe('button');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => draw({ ...STATES.plain, onPress: () => undefined })).toThrow(/needs a testID/);
    errors.mockRestore();
  });

  it('two stand in a row, a wide or a split tile takes the row, and at large text they stack', () => {
    const basis = (props: FactTileProps, scale = 1): string =>
      draw(props, { textScale: scale }).slot.style.flexBasis;
    expect(basis(STATES.plain)).toBe('40%');
    expect(basis(STATES.wash)).toBe('40%');
    expect(basis(STATES.wide)).toBe('100%');
    expect(basis(STATES.split)).toBe('100%');
    expect(basis(STATES.plain, 1.3)).toBe('100%');
    // The row keeps 10 between tiles and between rows.
    const row = draw(STATES.plain).slot.parentElement;
    expect(row?.style.flexDirection).toBe('row');
    expect(row?.style.gap).toBe(`${String(space.x2 + space.pip)}px`);
    expect(draw(STATES.plain).slot.style.flexGrow).toBe('1');
  });

  it('a split tile puts the days-left block beside its date, on the coral tint', () => {
    for (const theme of ['light', 'dark'] as const) {
      const { box } = draw(STATES.split, { theme });
      const count = within(box).getByText('12');
      const words = within(box).getByText('days left');
      const block = count.parentElement as HTMLElement;
      expect(block.style.backgroundColor).toBe(written(color[theme].tintCoral));
      expect(block.style.borderRadius).toBe(`${String(radius.tile)}px`);
      expect(parseFloat(block.style.minWidth)).toBeGreaterThanOrEqual(52);
      expect(count.style.color).toBe(written(color[theme].onTintCoral));
      expect(words.style.color).toBe(written(color[theme].onTintCoral));
      expect(count.style.fontVariant).toBe('tabular-nums');
      // The date the days run to is on the same tile.
      expect(within(box).getByText('Fri, Nov 20')).toBeDefined();
    }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => draw({ ...STATES.split, line: null })).toThrow(/without its date/);
    errors.mockRestore();
  });

  it('the icon is the small one in the secondary color, and a tile without one draws none', () => {
    const { box } = draw(STATES.plain);
    const icon = box.querySelector('svg');
    expect(icon?.getAttribute('width')).toBe('16');
    expect(icon?.querySelector('path')?.getAttribute('stroke')).toBe(color.light.textSecondary);
    expect(draw(STATES.noIcon).box.querySelector('svg')).toBeNull();
  });
  it('the large figure of a wash tile steps down a size at large text', () => {
    const size = (scale: number): number =>
      parseFloat(
        within(draw(STATES.wash, { textScale: scale }).box).getByText('$48,000').style.fontSize,
      );
    expect(size(1)).toBe(typography.numeralHero.style.fontSize);
    expect(size(1.3)).toBeCloseTo((typography.numeralDisplay.style.fontSize ?? 0) * 1.3);
  });
});

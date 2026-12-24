import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { Chip } from './chip';
import type { ChipProps } from './chip';
import { GROUND, PREVIEW, STATES } from './chip.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A chip loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a chip loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'md',
  'mdSelected',
  'sm',
  'smSelected',
  'removable',
  'display',
  'radio',
  'more',
  'moreHolding',
  'long',
  'mdHover',
  'mdPressed',
  'mdFocus',
] as const;

const ALL: Readonly<Record<StateName, ChipProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.chip';
const ROLES = ['button', 'checkbox', 'radio'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

type Parts = {
  /** The chip: the raised box that holds the target and the close icon's target. */
  root: HTMLElement;
  /** The chip's own press target; null for a display chip. */
  target: HTMLElement | null;
  /** What the chip draws: the box that is at least a chip high. */
  body: HTMLElement;
  /** The chosen fill laid over the chip, shown or not. */
  chosen: HTMLElement;
  /** The close icon's target; null where the chip has none. */
  remove: HTMLElement | null;
};

/** The parts of the chip drawn under an id. */
function partsOf(testID: string): Parts {
  const found = screen.getByTestId(testID);
  const target = ROLES.includes(found.getAttribute('role') ?? '') ? found : null;
  const root = target === null ? found : target.parentElement;
  const body = root?.querySelector<HTMLElement>('[style*="min-height"]');
  const chosen = body?.firstElementChild;
  if (!root || !body || !(chosen instanceof HTMLElement)) {
    throw new Error('the chip is not drawn as a chip');
  }
  return { root, target, body, chosen, remove: screen.queryByTestId(`${testID}-remove`) };
}

/** Renders one state of the fixtures, inside its preview when it has one. */
function drawState(
  state: StateName,
  options: RenderWithProvidersOptions = {},
  preview: InteractionPreviewState | undefined = PREVIEW[state],
): Parts {
  cleanup();
  const element = <Chip {...ALL[state]} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return partsOf(ALL[state].testID);
}

/** Renders one chip under the probe id: a button reading "My issues" unless told otherwise. */
function draw(given: Partial<ChipProps> = {}): Parts {
  cleanup();
  renderWithProviders(
    <Chip label="My issues" onPress={() => undefined} testID={PROBE} {...given} />,
  );
  return partsOf(PROBE);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Chip', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const chip = drawState(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          const on = fixture.selected === true;
          const small = fixture.size === 'sm';
          const corner = small ? '9999px' : '16px';
          // The chip: a raised surface with no edge line, round when small, never wider than its row.
          expect(chip.root.style.borderRadius, name).toBe(corner);
          expect(chip.root.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(chip.root.style.borderWidth, name).toBe('');
          expect(chip.root.style.boxShadow, name).toBe(drawnShadow(theme, on ? 'brand' : 'raised'));
          expect(chip.root.style.maxWidth, name).toBe('100%');
          // At least a chip high, and never a set height: a long label takes a second line.
          expect(chip.body.style.minHeight, name).toBe(small ? '32px' : '44px');
          expect(chip.body.style.height, name).toBe('');
          expect(chip.body.style.paddingLeft, name).toBe('12px');
          expect(chip.body.style.paddingRight, name).toBe(
            fixture.onRemove === undefined ? '12px' : '36px',
          );
          // Chosen is the brand fill laid over it, shown or not.
          expect(chip.chosen.style.backgroundColor, name).toBe(written(color[theme].selectedBg));
          expect(chip.chosen.style.opacity, name).toBe(on ? '1' : '0');
          expect(chip.chosen.style.borderRadius, name).toBe(corner);
          // The label, in the label role.
          const words = screen.getByText(fixture.label);
          expect(chip.body.contains(words), name).toBe(true);
          expect(parseFloat(words.style.fontSize), name).toBeCloseTo(14 * scale);
          expect(words.style.color, name).toBe(
            written(on ? color[theme].selectedText : color[theme].text),
          );
          // No icon but the close icon of a chip that can be removed.
          expect(chip.root.querySelectorAll('svg'), name).toHaveLength(
            fixture.onRemove === undefined ? 0 : 1,
          );
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('on a surface it is filled with the well, and glows once chosen', () => {
    for (const selected of [false, true]) {
      const { root } = draw({ onSurface: true, selected });
      expect(root.style.backgroundColor).toBe(written(color.light.well));
      expect(root.style.boxShadow).toBe(selected ? drawnShadow('light', 'brand') : '');
    }
  });

  it('the fixtures hold the thirteen states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.chip-${kebab(state)}`);
    }
    expect(STATES.sm.size).toBe('sm');
    expect(STATES.removable.removeLabel).toBe('Remove Fixture tag');
    expect(STATES.more.expanded).toBe(false);
    expect(STATES.moreHolding.expanded).toBe(true);
    expect(PREVIEW).toEqual({
      mdHover: { hovered: true },
      mdPressed: { pressed: true },
      mdFocus: { focused: true },
    });
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const chip = drawState(state);
      const fixture = ALL[state];
      if (fixture.onPress === undefined) {
        continue;
      }
      // The target says the chip's label, once.
      expect(ROLES, state).toContain(chip.target?.getAttribute('role'));
      expect(chip.target?.getAttribute('aria-label'), state).toBe(fixture.label);
      expect(screen.getAllByText(fixture.label), state).toHaveLength(1);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const chip = drawState(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect((chip.target ?? chip.root).getAttribute('data-testid'), state).toBe(ALL[state].testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll('[role], a, button')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // Nothing in a chip moves, with reduced motion or without: the chosen fill is an opacity.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const chip = drawState(state, { reducedMotion }, { pressed: true });
        for (const part of [chip.root, ...chip.root.querySelectorAll<HTMLElement>('*')]) {
          if (chip.remove?.contains(part) === true) {
            continue;
          }
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
        }
      }
    }
    // The close icon is a small target of its own and holds still under reduced motion.
    const still = drawState('removable', { reducedMotion: true }, { pressed: true });
    for (const part of still.remove?.querySelectorAll<HTMLElement>('*') ?? []) {
      expect(['', 'scale(1)']).toContain(part.style.transform);
      expect(part.style.transition).toBe('');
    }
  });

  it('selected is the brand fill', () => {
    for (const theme of ['light', 'dark'] as const) {
      const chip = drawState('mdSelected', { theme });
      // The brand fill covers the chip, the chip glows in brand and the label is the selected text.
      expect(chip.chosen.style.backgroundColor, theme).toBe(written(color[theme].selectedBg));
      expect(chip.chosen.style.opacity, theme).toBe('1');
      expect(chip.chosen.style.position, theme).toBe('absolute');
      expect(chip.root.style.boxShadow, theme).toBe(drawnShadow(theme, 'brand'));
      expect(screen.getByText('My issues').style.color, theme).toBe(
        written(color[theme].selectedText),
      );
      expect(color[theme].selectedBg, theme).toBe(color[theme].brand);
    }
    // A chip that is not selected has the same parts, with the fill not shown.
    const idle = drawState('md');
    expect(idle.chosen.style.opacity).toBe('0');
    expect(idle.root.style.boxShadow).toBe(drawnShadow('light', 'raised'));
    expect(screen.getByText('My issues').style.color).toBe(written(color.light.text));
  });

  it('a pointer and a press fill the chip, and a chosen chip keeps its ground', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(drawState('mdHover', { theme }).target?.style.backgroundColor, theme).toBe(
        written(color[theme].hoverBg),
      );
      expect(drawState('mdPressed', { theme }).target?.style.backgroundColor, theme).toBe(
        written(color[theme].pressedBg),
      );
    }
    expect(drawState('md').target?.style.backgroundColor).toBe('');
    expect(drawState('md').target?.style.outlineStyle).toBe('');
    expect(drawState('mdFocus').target?.style.outlineStyle).toBe('solid');
    // The chosen fill lies inside the target, over the target's own fill.
    const on = drawState('mdSelected', {}, { hovered: true });
    expect(on.target?.contains(on.chosen)).toBe(true);
    expect(on.chosen.style.opacity).toBe('1');
  });

  it('roles', () => {
    // A chip that chooses nothing is a button.
    const md = drawState('md');
    expect(md.target?.getAttribute('role')).toBe('button');
    expect(md.target?.hasAttribute('aria-checked')).toBe(false);
    expect(md.target?.hasAttribute('aria-expanded')).toBe(false);
    // In a chip row it is a radio.
    const radio = drawState('radio');
    expect(radio.target?.getAttribute('role')).toBe('radio');
    expect(radio.target?.getAttribute('aria-checked')).toBe('false');
    // Given `selected` and no role, it is a checkbox.
    const selected = drawState('mdSelected');
    expect(selected.target?.getAttribute('role')).toBe('checkbox');
    expect(selected.target?.getAttribute('aria-checked')).toBe('true');
    // The chip that opens the rest of a row is a button that says whether it is open.
    expect(drawState('more').target?.getAttribute('aria-expanded')).toBe('false');
    const holding = drawState('moreHolding');
    expect(holding.target?.getAttribute('role')).toBe('button');
    expect(holding.target?.getAttribute('aria-expanded')).toBe('true');
    expect(holding.target?.hasAttribute('aria-checked')).toBe(false);
    // The role asked for wins over the default.
    expect(draw({ selected: true, role: 'radio' }).target?.getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('one stop in the Tab order unless its group takes it out', () => {
    expect(draw().target?.getAttribute('tabindex')).toBe('0');
    const out = draw({ focusable: false });
    expect(out.target?.getAttribute('tabindex')).toBe('-1');
    // Out of the Tab order it still takes a press and focus from code.
    expect(out.target?.getAttribute('aria-disabled')).toBeNull();
    let reached: unknown = null;
    draw({
      ref: (target) => {
        reached = target;
      },
    });
    expect(reached).toBe(screen.getByTestId(PROBE));
  });

  it('remove is its own target', () => {
    const onPress = vi.fn();
    const onRemove = vi.fn();
    cleanup();
    renderWithProviders(<Chip {...STATES.removable} onPress={onPress} onRemove={onRemove} />);
    const chip = partsOf(STATES.removable.testID);
    const targets = [...chip.root.querySelectorAll<HTMLElement>('[role]')];
    // Two pressables, side by side: neither holds the other.
    expect(targets).toEqual([chip.target, chip.remove]);
    expect(chip.target?.contains(chip.remove)).toBe(false);
    expect(chip.remove?.getAttribute('role')).toBe('button');
    expect(chip.remove?.getAttribute('aria-label')).toBe('Remove Fixture tag');
    expect(chip.remove?.getAttribute('data-testid')).toBe('gallery.chip-removable-remove');
    // A zone as wide as the smallest target at the chip's right end.
    const zone = chip.remove?.parentElement;
    expect(zone?.style.position).toBe('absolute');
    expect(zone?.style.right).toBe('0px');
    expect(zone?.style.width).toBe('44px');
    expect(chip.remove?.querySelectorAll('svg')).toHaveLength(1);
    fireEvent.click(chip.remove as HTMLElement);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    fireEvent.click(chip.target as HTMLElement);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('a chip that can be removed needs a name for its close icon', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() =>
      renderWithProviders(
        <Chip label="Fixture tag" onRemove={() => undefined} testID="probe.unnamed" />,
      ),
    ).toThrow('A chip that can be removed needs a removeLabel');
    errors.mockRestore();
    // A chip that is only removed has the one target, and carries its id itself.
    cleanup();
    renderWithProviders(
      <Chip
        label="Fixture tag"
        size="sm"
        onRemove={() => undefined}
        removeLabel="Remove Fixture tag"
        testID={PROBE}
      />,
    );
    const chip = partsOf(PROBE);
    expect(chip.target).toBeNull();
    expect(chip.root.querySelectorAll('[role]')).toHaveLength(1);
    expect(chip.remove?.getAttribute('aria-label')).toBe('Remove Fixture tag');
  });

  it('display has no target', () => {
    const chip = drawState('display');
    expect(chip.target).toBeNull();
    expect(chip.root.querySelectorAll('[role]')).toHaveLength(0);
    expect(chip.root.querySelectorAll('[tabindex]')).toHaveLength(0);
    expect(chip.root.getAttribute('role')).toBeNull();
    // The label is read as text.
    expect(chip.root.textContent).toBe('My issues');
    expect(chip.root.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('small chip reaches 44', () => {
    const onPress = vi.fn();
    const chip = draw({ size: 'sm', label: '$10,000', onPress });
    const reach = chip.target?.firstElementChild;
    if (!(reach instanceof HTMLElement)) {
      throw new Error('the small chip has nothing in it');
    }
    // 6 points above and below the 32-point drawing: the 44-point target.
    expect(reach.style.position).toBe('absolute');
    expect(reach.style.top).toBe('-6px');
    expect(reach.style.bottom).toBe('-6px');
    fireEvent.click(reach);
    expect(onPress).toHaveBeenCalledTimes(1);
    // A chip of the full height has nothing to add.
    const full = drawState('md');
    expect(full.target?.firstElementChild).toBe(full.body);
  });

  it('selection haptic', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.advanceTimersByTime(1000);
    const onPress = vi.fn();
    cleanup();
    renderWithProviders(<Chip {...STATES.md} onPress={onPress} />);
    fireEvent.click(screen.getByTestId(STATES.md.testID));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
    // The close icon plays none.
    vi.advanceTimersByTime(1000);
    cleanup();
    renderWithProviders(<Chip {...STATES.removable} />);
    fireEvent.click(screen.getByTestId(`${STATES.removable.testID}-remove`));
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
  });
});

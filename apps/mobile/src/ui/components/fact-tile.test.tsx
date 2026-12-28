import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, gradient, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { FactTile } from './fact-tile';
import { FactTiles } from './fact-tiles';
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

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);

// The props C-Pressable hands the native Pressable: a hint reaches a screen reader there and
// nowhere on the page.
const pressables = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[]; views: Record<string, unknown>[] } = {
    props: [],
    views: [],
  };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    Pressable: (props: ReactNative.PressableProps): ReactElement => {
      pressables.props.push({ ...props });
      return createElement(actual.Pressable, props);
    },
    View: (props: ReactNative.ViewProps): ReactElement => {
      pressables.views.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

/** The hint the tile's own target was given: the last native Pressable with this test id. */
function hintOf(testID: string): unknown {
  return pressables.props.findLast((props) => props['testID'] === testID)?.['accessibilityHint'];
}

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
  'upTo',
  'atLeast',
  'derived',
  'disputed',
  'stale',
  'withProof',
  'lead',
] as const;

const ALL: Readonly<Record<StateName, FactTileProps>> = STATES;

const SHOWN: Readonly<Partial<Record<StateName, InteractionPreviewState>>> = PREVIEW;

/** The words a tile sets before the figure of a legal limit. */
const LIMIT_WORDS: Readonly<Partial<Record<string, string>>> = {
  upTo: 'up to ',
  atLeast: 'at least ',
};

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
          const value = within(box).getByText(props.value.text);
          expect(value.textContent, name).toBe(
            props.value.about
              ? `about ${props.value.text}`
              : `${LIMIT_WORDS[props.qualifier ?? 'none'] ?? ''}${props.value.text}`,
          );
          expect(value.style.color, name).toBe(written(color[theme].text));
          expect(value.style.opacity, name).toBe('');
          const role = props.valueRole === 'heading' ? 'heading' : 'numeralTitle';
          expect(value.style.fontSize, name).toBe(
            `${String(typography[role].style.fontSize ?? 0)}px`,
          );
        }
        // One caption: the mark where the tile has one, else the line.
        const caption = props.mark?.text ?? props.line;
        if (caption !== null) {
          expect(within(box).getByText(caption).style.color, name).toBe(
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

  it('the fixtures hold the seventeen states', () => {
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
    // With a press it is one button, named the label and the value as drawn, then its caption.
    const onPress = vi.fn();
    draw({ ...STATES.pressable, onPress });
    const button = screen.getByRole('button', {
      name: 'Term: 4 years. Next election Tue, Nov 3, 2026',
    });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    draw({ ...STATES.pressable, value: { text: '$48,000', about: true } });
    expect(
      screen.getByRole('button', { name: 'Term: about $48,000. Next election Tue, Nov 3, 2026' }),
    ).toBeDefined();
    // With no caption under the value, the label and the value are the whole name.
    draw({ ...STATES.pressable, line: null });
    expect(screen.getByRole('button', { name: 'Term: 4 years' })).toBeDefined();
    draw({ ...STATES.pressable, value: { text: null, about: false } });
    expect(
      screen.getByRole('button', { name: 'Term: not known yet. Next election Tue, Nov 3, 2026' }),
    ).toBeDefined();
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

  it('a tile that is not pressed is one element for a phone, read in the order it is drawn', () => {
    for (const state of STATE_NAMES) {
      pressables.views = [];
      const { box } = draw(STATES[state]);
      const one = pressables.views.filter((props) => props['accessible'] === true);
      if (box.closest('[role="button"]') !== null) {
        // The pressed tile is already one element, its button.
        expect(one, state).toEqual([]);
        continue;
      }
      expect(one.length, state).toBeGreaterThan(0);
      const label = STATES[state].label;
      expect(box.textContent.startsWith(`${label} `), state).toBe(true);
      // The page needs no name and no role for it: its text is read as it stands.
      expect(box.getAttribute('aria-label'), state).toBeNull();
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
  it('up to before the figure', () => {
    for (const theme of ['light', 'dark'] as const) {
      const { box } = draw(STATES.upTo, { theme });
      const figure = within(box).getByText('$12,000');
      const word = within(box).getByText('up to');
      // The small word is text inside the figure's own line, before it, so both stand on one baseline.
      expect(figure.contains(word), theme).toBe(true);
      expect(figure.firstElementChild, theme).toBe(word);
      expect(figure.textContent, theme).toBe('up to $12,000');
      // bodyStrong before the large numeral, at full contrast: never faded, never a tag.
      expect(word.style.fontSize, theme).toBe(
        `${String(typography.bodyStrong.style.fontSize ?? 0)}px`,
      );
      expect(word.style.fontFamily, theme).toBe(typography.bodyStrong.style.fontFamily);
      expect(figure.style.fontSize, theme).toBe(
        `${String(typography.numeralTitle.style.fontSize ?? 0)}px`,
      );
      expect(window.getComputedStyle(word).color, theme).toBe(written(color[theme].text));
      expect(word.style.opacity, theme).toBe('');
      expect(word.style.textTransform, theme).toBe('');
      for (let part: HTMLElement | null = word; part !== null && part !== box;) {
        expect(part.style.borderRadius, theme).toBe('');
        expect(part.style.borderStyle, theme).toBe('');
        part = part.parentElement;
      }
    }
    // In a heading the same: the words, then the value.
    const heading = draw({
      ...STATES.plain,
      value: { text: '$12,000 a year', about: false },
      qualifier: 'upTo',
    });
    expect(within(heading.box).getByText('$12,000 a year').textContent).toBe(
      'up to $12,000 a year',
    );
    // A pressable tile is named with the words before the figure.
    draw({ ...STATES.upTo, onPress: () => undefined, testID: 'probe.up-to' });
    expect(
      screen.getByRole('button', { name: 'Pays: up to $12,000. A year, the most the law allows' }),
    ).toBeDefined();
    // The least the law allows reads the same way, with its own words.
    const least = draw({ ...STATES.atLeast, onPress: () => undefined, testID: 'probe.at-least' });
    const floor = within(least.box).getByText('$30,000');
    expect(floor.firstElementChild).toBe(within(least.box).getByText('at least'));
    expect(floor.textContent).toBe('at least $30,000');
    expect(
      screen.getByRole('button', {
        name: 'Pays: at least $30,000. A year, the least the law allows',
      }),
    ).toBeDefined();
    // Nobody knows the value: the unknown tag, and no qualifier beside it.
    const unknown = draw({ ...STATES.upTo, value: { text: null, about: false } });
    expect(within(unknown.box).getByText('not known yet')).toBeDefined();
    expect(within(unknown.box).queryByText('up to')).toBeNull();
    // The other qualifier reads as an estimate does.
    const about = draw({ ...STATES.plain, qualifier: 'about' });
    expect(within(about.box).getByText('4 years').textContent).toBe('about 4 years');
    expect(within(about.box).getByText('about').style.fontSize).toBe(
      `${String(typography.bodyStrong.style.fontSize ?? 0)}px`,
    );
  });

  it('a pressable tile fills its place, as tall as its neighbour', () => {
    draw({ ...STATES.plain, onPress: () => undefined, testID: 'probe.tall' });
    const target = screen.getByTestId('probe.tall');
    let box: HTMLElement | null = target;
    // From the target down to the tile's own ground, every box grows with its place.
    while (box !== null && box.style.padding === '') {
      expect(box.style.flexGrow).toBe('1');
      box = box.firstElementChild as HTMLElement | null;
    }
    expect(box?.style.flexGrow).toBe('1');
  });

  it('a lead tile keeps half a row at large text, where its value steps down a size', () => {
    for (const scale of [1, 1.3]) {
      const { slot, box } = draw(STATES.lead, { textScale: scale });
      const where = `at ${String(scale)}`;
      expect(slot.style.flexBasis, where).toBe('40%');
      const value = within(box).getByText('4 years');
      expect(parseFloat(value.style.fontSize), where).toBeCloseTo(
        (typography[scale === 1 ? 'numeralTitle' : 'numeralHeading'].style.fontSize ?? 0) * scale,
      );
    }
    // A plain tile of the same fact takes a whole row there.
    expect(draw(STATES.plain, { textScale: 1.3 }).slot.style.flexBasis).toBe('100%');
  });

  it('a lead figure too wide for half the row of a small phone steps down a size and stays whole', () => {
    const pay: FactTileProps = {
      ...STATES.lead,
      value: { text: '$52,900', about: false },
      valueRole: 'numeral',
    };
    for (const [width, role] of [
      [320, 'numeralHeading'],
      [360, 'numeralTitle'],
      [430, 'numeralTitle'],
    ] as const) {
      draw(pay);
      setViewport(width, 740);
      const value = screen.getByText('$52,900');
      expect(value.style.fontSize, String(width)).toBe(
        `${String(typography[role].style.fontSize ?? 0)}px`,
      );
    }
    // Words wrap between them, so they keep their size.
    draw(STATES.lead);
    setViewport(320, 740);
    const words = screen.getByText('4 years');
    expect(words.style.fontSize).toBe(`${String(typography.numeralTitle.style.fontSize ?? 0)}px`);
  });

  it('a derived, a disputed and a stale tile say so in one caption that wraps', () => {
    for (const state of ['derived', 'disputed', 'stale'] as const) {
      for (const scale of [1, 1.3]) {
        const props: FactTileProps = STATES[state];
        const where = `${state} at ${String(scale)}`;
        const { box } = draw(props, { textScale: scale });
        const mark = within(box).getByText(props.mark?.text ?? '');
        // In the caption's place and role, in the secondary color: no new color, no icon, no badge.
        expect(mark.style.fontFamily, where).toBe(typography.caption.style.fontFamily);
        expect(mark.style.color, where).toBe(written(color.light.textSecondary));
        expect(parseFloat(mark.style.fontSize), where).toBeCloseTo(
          (typography.caption.style.fontSize ?? 0) * scale,
        );
        // It wraps and is never cut.
        const drawn = window.getComputedStyle(mark);
        expect(drawn.whiteSpace, where).not.toBe('nowrap');
        expect(drawn.textOverflow, where).not.toBe('ellipsis');
        expect(mark.style.webkitLineClamp, where).toBeFalsy();
        // The mark stands where the line would: a tile has one caption.
        if (props.line !== null) {
          expect(within(box).queryByText(props.line), where).toBeNull();
        }
        // Only the label's icon is drawn.
        expect(box.querySelectorAll('svg'), where).toHaveLength(1);
      }
    }
  });

  it('a disputed tile keeps its value', () => {
    for (const theme of ['light', 'dark'] as const) {
      const { box } = draw(STATES.disputed, { theme });
      // The value the tile was sent, at full contrast in its own role: not faded, not an unknown tag.
      const value = within(box).getByText('$52,900 a year');
      expect(value.style.color, theme).toBe(written(color[theme].text));
      expect(value.style.opacity, theme).toBe('');
      expect(value.style.fontSize, theme).toBe(
        `${String(typography.heading.style.fontSize ?? 0)}px`,
      );
      expect(within(box).queryByText('not known yet'), theme).toBeNull();
      expect(within(box).getByText('Sources differ.'), theme).toBeDefined();
      // No dashed outline: that says "not known yet" and nothing else.
      for (const part of [box, ...box.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.borderStyle, theme).not.toBe('dashed');
      }
    }
  });

  it('a tile with a proof opens the sheet', () => {
    // The screen holds the sheet: the press is handed to it.
    const onPress = vi.fn();
    pressables.props = [];
    const held = draw({ ...STATES.withProof, onPress });
    const tile = screen.getByTestId('gallery.fact-tile-with-proof');
    expect(tile.getAttribute('role')).toBe('button');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    // The value and its caption are read, and the hint says what a press shows.
    expect(tile.getAttribute('aria-label')).toBe(
      'Pays: $52,900 a year. From the 2026 county budget',
    );
    expect(hintOf('gallery.fact-tile-with-proof')).toBe('Shows the source');
    fireEvent.click(tile);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    // A target of the smallest size at least, with nothing drawn to say it opens: no chevron, no
    // second icon, no underline.
    expect(held.box.style.minHeight).toBe(`${String(size.target)}px`);
    expect(held.box.querySelectorAll('svg')).toHaveLength(1);
    for (const part of [held.box, ...held.box.querySelectorAll<HTMLElement>('*')]) {
      expect(part.style.textDecorationLine).toBe('');
      expect(part.style.borderBottomWidth).toBe('');
    }
    // A mark is read after the value, in the caption's place.
    draw({ ...STATES.derived, onPress });
    expect(screen.getByTestId('gallery.fact-tile-derived').getAttribute('aria-label')).toBe(
      'Holder since: 2025. From the 2024 result.',
    );
    // A tile that opens something else carries no hint, and is named as it was.
    pressables.props = [];
    draw(STATES.pressable);
    expect(hintOf('gallery.fact-tile-pressable')).toBeUndefined();

    // With no handler the tile opens a sheet of its own, and closes it.
    vi.useFakeTimers();
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.withProof, proof: { ...STATES.withProof.proof, onClose } });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('gallery.fact-tile-with-proof'));
    const sheet = screen.getByTestId('gallery.fact-tile-with-proof-proof');
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(within(sheet).getByRole('heading', { name: '$52,900 a year' })).toBeDefined();
    expect(within(sheet).getByText('wrencounty.example')).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    vi.useRealTimers();

    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { testID: _dropped, ...unnamed } = STATES.withProof;
    expect(() => draw(unnamed)).toThrow(/needs a testID/);
    errors.mockRestore();
  });

  it('the pressable state has the name of all it prints and the role button', () => {
    // The caption under the value is on the tile, so it is in the name (WCAG 2.5.3).
    draw(STATES.pressable);
    const tile = screen.getByTestId(STATES.pressable.testID);
    expect(tile.getAttribute('role')).toBe('button');
    expect(tile.getAttribute('aria-label')).toBe('Term: 4 years. Next election Tue, Nov 3, 2026');
    // Every word the tile prints is a word of its name, in the order it is printed.
    const printed = tile.textContent
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    const named = (tile.getAttribute('aria-label') ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    expect(named).toEqual(printed);
  });

  it('a wash tile with a proof is the same target on the wash', () => {
    const { box } = draw({ ...STATES.upTo, proof: STATES.withProof.proof, testID: 'probe.wash' });
    expect(screen.getByTestId('probe.wash').getAttribute('aria-label')).toBe(
      'Pays: up to $12,000. A year, the most the law allows',
    );
    // On the wash gradient at rest, with no shadow, as the plain wash tile is.
    expect(box.style.boxShadow).toBe('');
    const paint = box.firstElementChild?.firstElementChild as HTMLElement;
    expect(paint.style.backgroundColor).toBe(written(gradient.light.wash.stops[0]?.[0] ?? ''));
    // Pressed, it shows the pressed fill, as every pressable surface does.
    const pressed = draw(
      { ...STATES.upTo, proof: STATES.withProof.proof, testID: 'probe.wash' },
      {},
      { pressed: true },
    );
    expect(pressed.box.style.backgroundColor).toBe(written(color.light.pressedBg));
  });

  it('the figure of a wash tile is as large as a lead tile and grows with the text', () => {
    const size = (scale: number): number =>
      parseFloat(
        within(draw(STATES.wash, { textScale: scale }).box).getByText('$48,000').style.fontSize,
      );
    expect(size(1)).toBe(typography.numeralTitle.style.fontSize);
    expect(size(1.3)).toBeCloseTo((typography.numeralTitle.style.fontSize ?? 0) * 1.3);
  });
});

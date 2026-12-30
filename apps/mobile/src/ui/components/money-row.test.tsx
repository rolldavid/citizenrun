import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size, space } from '@/ui/tokens';

import { MoneyRow } from './money-row';
import type { MoneyRowProps } from './money-row';
import { GROUND, PREVIEW, STATES } from './money-row.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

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

const STATE_NAMES = [
  'default',
  'withSideLine',
  'withNotes',
  'smallGroup',
  'underFloor',
  'focused',
  'long',
  'stateRow',
  'stateIe',
  'bundled',
  'bundledPeople',
  'bundledPeopleSmall',
] as const;

const ALL: Readonly<Record<StateName, MoneyRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
// The text styles a row may use, as family and size: the name, the amount, then body and caption.
const NAME = ['PlusJakartaSans-SemiBold', 14] as const;
const AMOUNT = ['PlusJakartaSans-ExtraBold', 20] as const;
const BODY = ['PlusJakartaSans-Regular', 16] as const;
const CAPTION = ['PlusJakartaSans-Regular', 13] as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one row in place of whatever was drawn before, and gives back its root. */
function draw(
  props: MoneyRowProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <MoneyRow {...props} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(props.testID);
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  // The space that keeps two boxes' words apart in the page's text draws nothing.
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
    (node) => node.textContent.trim() !== '',
  );
}

/** A text's style as family and size. */
function styleOf(node: HTMLElement): readonly [string, number] {
  return [node.style.fontFamily, parseFloat(node.style.fontSize)];
}

/** The lines a row draws under its sentence, in order: the comparison, then the notes. */
function under(props: MoneyRowProps): string[] {
  return [...(props.sideLine === null ? [] : [props.sideLine]), ...props.notes];
}

/** The bars a row draws: each a track that is hidden from a screen reader. */
function barsOf(row: HTMLElement): HTMLElement[] {
  return [...row.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
    (node) => node.style.height === `${String(space.x1)}px`,
  );
}

describe('MoneyRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const row = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The row stands on a raised card of its own.
          const card = row.firstElementChild as HTMLElement;
          expect(card.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(card.style.borderRadius, name).toBe(`${String(radius.row)}px`);
          expect(card.style.paddingTop, name).toBe(`${String(space.x3)}px`);
          // The sentence, under the name where the row has one, and in its place where it has none.
          const line = screen.getByText(fixture.line);
          const named = fixture.name !== null;
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo((named ? 13 : 16) * scale);
          expect(line.style.color, name).toBe(
            written(named ? color[theme].textSecondary : color[theme].text),
          );
          // The comparison and the notes under it, each a secondary caption, in the order given.
          const lines = words(row).slice(words(row).indexOf(line));
          expect(
            lines.slice(1, 1 + under(fixture).length).map((node) => node.textContent),
            name,
          ).toEqual(under(fixture));
          for (const node of lines.slice(1, 1 + under(fixture).length)) {
            expect(parseFloat(node.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(node.style.color, name).toBe(written(color[theme].textSecondary));
          }
          // The way to the committee's page closes the row that has one, a line of words and nothing else.
          expect(
            lines.slice(1 + under(fixture).length).map((node) => node.textContent),
            name,
          ).toEqual(fixture.committee === null ? [] : [fixture.committee.label]);
          expect(row.querySelector('svg'), name).toBeNull();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.money-row-${kebab(state)}`);
    }
    // The long state's line starts with a committee name of 120 characters.
    const committee = STATES.long.line.slice(0, STATES.long.line.indexOf(' gave '));
    expect(committee).toHaveLength(120);
    // A small group shows no amount and no count.
    expect(STATES.smallGroup.line).not.toMatch(/\$/);
    expect(STATES.smallGroup.sideLine).toBeNull();
    expect(STATES.focused.focused).toBe(true);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      // The row is a group named by its sentence, its comparison and its notes, one after another.
      const said = [fixture.line, ...under(fixture)].join(' ');
      expect(screen.getByRole('group', { name: said }), state).toBe(row);
      // Its one target is the way to the committee's page, spoken with whose page it is.
      const links = [...document.querySelectorAll(PRESSABLE)];
      expect(links, state).toHaveLength(fixture.committee === null ? 0 : 1);
      if (fixture.committee !== null) {
        const link = screen.getByRole('link', { name: fixture.committee.said });
        expect(row.contains(link), state).toBe(true);
        expect(link.getAttribute('href'), state).toBe(fixture.committee.href);
        expect(link.getAttribute('data-testid'), state).toBe(`${fixture.testID}-committee`);
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
  });

  it('44-point targets', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      if (fixture.committee === null) {
        continue;
      }
      const link = screen.getByTestId(`${fixture.testID}-committee`);
      const frame = [link, ...link.querySelectorAll<HTMLElement>('*')].find(
        (part) => part.style.minHeight !== '',
      );
      expect(frame?.style.minHeight, state).toBe(`${String(size.target)}px`);
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { textScale: 1.3 });
      for (const node of words(row)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      // The link's row grows with its words: a least height, and no height of its own.
      for (const frame of row.querySelectorAll<HTMLElement>('[style*="min-height"]')) {
        expect(frame.style.height, state).toBe('');
      }
    }
  });

  it('a small Form 3L group shows no figure', () => {
    const text = draw(STATES.bundledPeopleSmall).textContent;
    const dates = 'Tuesday, July 1, 2025 to Wednesday, December 31, 2025';
    expect(text).toBe(
      `Fixture for Congress reported contributions bundled by fewer than 5 registered lobbyists, ${dates} (FEC Form 3L).`,
    );
    expect(text).not.toContain('$');
    expect(text.replace(dates, '').replace('fewer than 5', '').replace('Form 3L', '')).not.toMatch(
      /\d/,
    );
  });

  it('leads with the name and the amount', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const drawn = words(draw(fixture));
      const lead = drawn.slice(0, drawn.indexOf(screen.getByText(fixture.line)));
      const expected = fixture.name === null ? [] : [fixture.name];
      expect(
        lead.map((node) => node.textContent),
        state,
      ).toEqual([...expected, ...(fixture.figure === null ? [] : [fixture.figure.text])]);
      if (lead[0] !== undefined) expect(styleOf(lead[0]), state).toEqual(NAME);
      if (lead[1] !== undefined) {
        expect(styleOf(lead[1]), state).toEqual(AMOUNT);
        expect(lead[1].style.fontVariant, state).toContain('tabular-nums');
        // The amount that stands apart is the one the sentence states.
        expect(fixture.line, state).toContain(lead[1].textContent);
      }
      // The sentence itself is whole and plain.
      const allowed = [BODY, CAPTION].map((style) => style.join(' '));
      const sentences = drawn.slice(lead.length).filter((node) => node.closest('a') === null);
      for (const node of sentences) {
        expect(allowed, `${state}: ${node.textContent}`).toContain(styleOf(node).join(' '));
        expect(node.children, state).toHaveLength(0);
      }
    }
  });

  it('draws one bar for an amount that has something to be compared with', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const share = fixture.figure?.share ?? null;
        const bars = barsOf(draw(fixture, { theme }));
        expect(bars, state).toHaveLength(share === null ? 0 : 1);
        const [bar] = bars;
        if (bar === undefined || share === null) continue;
        // One neutral ink for every row, on the track, and hidden: the sentence says it in words.
        expect(bar.style.backgroundColor, state).toBe(written(color[theme].track));
        expect(bar.style.height, state).toBe(`${String(space.x1)}px`);
        const fill = bar.firstElementChild as HTMLElement;
        expect(fill.style.backgroundColor, state).toBe(written(color[theme].text));
        expect(parseFloat(fill.style.width), state).toBeCloseTo(share * 100);
        // The smallest amount still shows as a point.
        expect(fill.style.minWidth, state).toBe(`${String(space.x1)}px`);
      }
    }
    // Nothing is an empty track; the whole is a full one and no more.
    const empty = barsOf(draw({ ...STATES.default, figure: { text: '$0', share: 0 } }));
    expect(empty[0]?.children).toHaveLength(0);
    const over = barsOf(draw({ ...STATES.default, figure: { text: '$9', share: 1.2 } }));
    expect((over[0]?.firstElementChild as HTMLElement).style.width).toBe('100%');
  });

  it('stands the amount under the name at large text', () => {
    const row = draw(STATES.long, { textScale: 1.3 });
    const head = screen.getByText(STATES.long.name).parentElement?.parentElement;
    expect(head?.style.flexDirection).not.toBe('row');
    expect(row.textContent).toContain(STATES.long.figure.text);
    draw(STATES.long);
    expect(
      screen.getByText(STATES.long.name).parentElement?.parentElement?.style.flexDirection,
    ).toBe('row');
  });

  it('nothing but the link is colored, and no channel has a mark', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const row = draw(ALL[state], { theme });
        const { success, danger, brand, dem, rep } = color[theme] as Record<string, string>;
        const marks = [success, danger, brand, dem, rep].flatMap((mark) =>
          mark === undefined ? [] : [written(mark)],
        );
        for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
          expect(marks, state).not.toContain(part.style.color);
          expect(marks, state).not.toContain(part.style.backgroundColor);
          expect(marks, state).not.toContain(part.style.borderColor);
        }
        expect(row.querySelectorAll('svg'), state).toHaveLength(0);
        expect(row.querySelectorAll('img'), state).toHaveLength(0);
      }
    }
  });

  it('a row a deep link names takes the focus once', () => {
    const row = draw(STATES.focused);
    expect(document.activeElement).toBe(row);
    // It can hold the focus without joining the Tab order, and draws no ring of its own.
    expect(row.getAttribute('tabindex')).toBe('-1');
    expect(row.style.outlineWidth).toBe('0px');
    // A row that is not named takes none.
    const other = draw(STATES.default);
    expect(document.activeElement).not.toBe(other);
    expect(other.getAttribute('tabindex')).toBeNull();
  });
});

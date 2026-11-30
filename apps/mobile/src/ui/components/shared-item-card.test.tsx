import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { elevationStyle } from '@/ui/elevation';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { SharedItemCard } from './shared-item-card';
import type { SharedItemCardProps } from './shared-item-card';
import { GROUND, PREVIEW, STATES } from './shared-item-card.fixtures';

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

const STATE_NAMES = ['office', 'longText', 'unavailable', 'notALink'] as const;

const ALL: Readonly<Record<StateName, SharedItemCardProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const CHEVRON_RIGHT = 'M9.500 5l7 7-7 7';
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

/** Renders one card, in place of whatever was drawn before, and gives back the element with its id. */
function draw(
  props: SharedItemCardProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const card = <SharedItemCard {...props} />;
  renderWithProviders(
    preview === undefined ? card : <InteractionPreview state={preview}>{card}</InteractionPreview>,
    options,
  );
  return screen.getByTestId(props.testID);
}

/** The card's own box: the part that carries its corner and its padding. */
function boxOf(card: HTMLElement): HTMLElement {
  const box = [card, ...card.querySelectorAll<HTMLElement>('*')].find(
    (part) =>
      part.style.borderRadius === `${String(radius.row)}px` &&
      part.style.paddingTop === `${String(space.x3)}px`,
  );
  if (box === undefined) {
    throw new Error('the card draws no box');
  }
  return box;
}

/** The chevrons drawn in a card. */
function chevrons(card: HTMLElement): Element[] {
  return [...card.querySelectorAll('path')].filter(
    (path) => path.getAttribute('d') === CHEVRON_RIGHT,
  );
}

describe('SharedItemCard', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const card = draw(fixture, { theme, textScale: scale });
          const box = boxOf(card);
          const name = `${state} ${theme} ${String(scale)}`;
          // It fills the cell or the row it stands in.
          expect(box.style.alignSelf, name).toBe('stretch');
          if (fixture.href === null && fixture.unavailableText !== undefined) {
            expect(box.style.backgroundColor, name).toBe(written(color[theme].well));
            continue;
          }
          // A raised surface card at the row radius, with no rule round it.
          expect(box.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(box.style.boxShadow, name).not.toBe('');
          expect(box.style.borderWidth, name).toBe('');
          const title = within(box).getByText(fixture.title);
          expect(title.style.fontFamily, name).toBe(typography.label.style.fontFamily);
          expect(parseFloat(title.style.fontSize), name).toBeCloseTo(
            (typography.label.style.fontSize ?? 0) * scale,
          );
          for (const line of fixture.lines) {
            const words = within(box).getByText(line);
            expect(words.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
            expect(words.style.color, name).toBe(written(color[theme].textSecondary));
          }
          // The large office tile leads.
          expect(
            [...box.querySelectorAll<HTMLElement>('*')].some(
              (part) => part.style.width === `${String(size.officeTile.lg)}px`,
            ),
            name,
          ).toBe(true);
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the four states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.shared-item-card-${kebab(state)}`);
    }
    expect(STATES.office).toMatchObject({
      kind: 'office',
      title: 'County Treasurer',
      lines: ['Fixture Wren County, ZZ · pays $52,900 a year', 'closes Fri, Nov 27'],
    });
    expect(STATES.unavailable).toMatchObject({
      href: null,
      unavailableText: 'No longer available.',
    });
    expect(STATES.notALink.href).toBeNull();
    expect('unavailableText' in STATES.notALink).toBe(false);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const card = draw(fixture);
      if (fixture.href === null) {
        expect(screen.queryAllByRole('link'), state).toHaveLength(0);
        expect(card.getAttribute('role'), state).toBeNull();
        continue;
      }
      // A link named by the title and its lines, as they are drawn.
      expect(card.tagName, state).toBe('A');
      expect(card.getAttribute('role'), state).toBe('link');
      expect(card.getAttribute('aria-label'), state).toBe(
        [fixture.title, ...fixture.lines].join('. '),
      );
      // The tile adds nothing: the title is printed beside it.
      expect(card.querySelectorAll('[role="img"]'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const card = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(card.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(document.querySelectorAll('[data-testid]'), state).toHaveLength(1);
    }
  });

  it('respects reduced motion', () => {
    // Pressed under reduced motion, the card takes its pressed fill and never moves.
    for (const state of STATE_NAMES) {
      const card = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [card, ...card.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
    // Hovered or pressed, the card paints its own fill under its shadow.
    expect(boxOf(draw(STATES.office, {}, { hovered: true })).style.backgroundColor).toBe(
      written(color.light.hoverBg),
    );
    expect(boxOf(draw(STATES.office, {}, { pressed: true })).style.backgroundColor).toBe(
      written(color.light.pressedBg),
    );
    // The shadow is the raised step's and does not change when pressed.
    expect(boxOf(draw(STATES.office, {}, { pressed: true })).style.boxShadow).toBe(
      boxOf(draw(STATES.office)).style.boxShadow,
    );
    expect(elevationStyle('light', 'raised')).not.toEqual({});
  });

  it('a link with two lines', () => {
    const card = draw(STATES.office);
    expect(card.getAttribute('role')).toBe('link');
    expect(card.getAttribute('href')).toBe('/office/fixture-county-treasurer');
    const box = boxOf(card);
    expect(within(box).getByText('County Treasurer')).toBeDefined();
    const first = within(box).getByText('Fixture Wren County, ZZ · pays $52,900 a year');
    const second = within(box).getByText('closes Fri, Nov 27');
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chevrons(box)).toHaveLength(1);
    // Never more than two lines.
    const three = draw({ ...STATES.office, lines: ['One line', 'Two lines', 'Three lines'] });
    expect(within(three).queryByText('Three lines')).toBeNull();

    // The long lines wrap: nothing is cut at any text size.
    for (const scale of [1, 1.3]) {
      const long = boxOf(draw(STATES.longText, { textScale: scale }));
      for (const line of STATES.longText.lines) {
        const words = within(long).getByText(line);
        expect(words.style.webkitLineClamp, line).toBe('');
        expect(window.getComputedStyle(words).whiteSpace, line).not.toBe('nowrap');
      }
      // The title stops at two lines.
      expect(within(long).getByText(STATES.longText.title).style.webkitLineClamp).toBe('2');
    }
  });

  it('unavailable', () => {
    for (const theme of ['light', 'dark'] as const) {
      const card = draw(STATES.unavailable, { theme });
      expect(screen.queryAllByRole('link')).toHaveLength(0);
      expect(screen.queryAllByRole('button')).toHaveLength(0);
      // The one sentence on the well, and nothing else: no tile, no title, no chevron.
      expect(card.style.backgroundColor, theme).toBe(written(color[theme].well));
      const sentence = within(card).getByText('No longer available.');
      expect(sentence.style.fontFamily, theme).toBe(typography.caption.style.fontFamily);
      expect(sentence.style.color, theme).toBe(written(color[theme].textSecondary));
      expect(card.textContent, theme).toBe('No longer available.');
      expect(chevrons(card), theme).toHaveLength(0);
    }
    // Not a link and nothing gone: the card without a target and without a chevron.
    const plain = draw(STATES.notALink);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(document.querySelectorAll('a, [tabindex]')).toHaveLength(0);
    expect(chevrons(plain)).toHaveLength(0);
    expect(within(plain).getByText('County Treasurer')).toBeDefined();
  });
});

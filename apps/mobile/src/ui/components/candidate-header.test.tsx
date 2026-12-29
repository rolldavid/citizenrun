import { cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { CandidateHeader } from './candidate-header';
import type { CandidateHeaderProps } from './candidate-header';
import { GROUND, PREVIEW, STATES } from './candidate-header.fixtures';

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

// The image library does not load in this environment. This stands in for its view; C-Avatar's own
// test covers the photo.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'unclaimed',
  'claimed',
  'discuss',
  'claimedDone',
  'owner',
  'officeholder',
  'duty',
  'bare',
  'longText',
] as const;

const ALL: Readonly<Record<StateName, CandidateHeaderProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const COMPACT = [390, 844] as const;
const WIDE = [1440, 900] as const;

beforeEach(() => {
  setViewport(...WIDE);
});
afterEach(() => {
  setViewport(...WIDE);
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one header, in place of whatever was drawn before, and gives back its root. */
function draw(
  props: CandidateHeaderProps,
  [width, height]: readonly [number, number] = WIDE,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  setViewport(width, height);
  renderWithProviders(<CandidateHeader {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The round avatar of a header. */
function avatarOf(header: HTMLElement): HTMLElement {
  const avatar = header.querySelector<HTMLElement>('[style*="border-radius: 9999px"]');
  if (avatar === null) {
    throw new Error('the header draws no avatar');
  }
  return avatar;
}

/** The ids of what can be pressed, in the order it is read and reached. */
function reached(header: HTMLElement): (string | null)[] {
  return [...header.querySelectorAll('[role="button"], [role="link"], a')].map((element) =>
    element.getAttribute('data-testid'),
  );
}

describe('CandidateHeader', () => {
  it.each([
    ['light', 1],
    ['light', 1.3],
    ['dark', 1],
    ['dark', 1.3],
  ] as const)('renders every state in %s at a text size of %s', (theme, textScale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, WIDE]) {
      for (const state of STATE_NAMES) {
        const header = draw(ALL[state], viewport, { theme, textScale });
        const name = `${state} ${theme} ${String(textScale)} ${String(viewport[0])}`;
        const role = viewport === COMPACT ? 'heading' : 'title';
        const heading = within(header).getByRole('heading', { level: 1 });
        expect(heading.textContent, name).toBe(ALL[state].name);
        expect(heading.style.fontFamily, name).toBe(typography[role].style.fontFamily);
        expect(heading.style.color, name).toBe(written(color[theme].text));
        // The photo adds nothing to what is read: the name stands beside it.
        expect(avatarOf(header).closest('[aria-hidden="true"]'), name).not.toBeNull();
        expect(ALL[state].testID, name).toMatch(TEST_ID);
        for (const id of reached(header)) {
          expect(id ?? '', name).toMatch(TEST_ID);
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seven states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('is reached in the order it is read: the link, the solid buttons, the quiet ones, and the menu after the row it ends', () => {
    for (const viewport of [COMPACT, WIDE]) {
      const id = STATES.claimed.testID;
      const quiet = [`${id}-message`, `${id}-donate`, `${id}-volunteer`];
      const more = [`${id}-more`];
      expect(reached(draw(STATES.claimed, viewport)), String(viewport[0])).toEqual([
        `${id}-link`,
        `${id}-follow`,
        `${id}-help`,
        ...more,
        ...quiet,
      ]);
    }
  });

  it('beside the photo two quiet buttons share the row of the solid ones, and three, or any on a phone, take their own', () => {
    const two = { ...STATES.claimed, quiet: STATES.claimed.quiet.slice(0, 2) };
    const inOneRow = (
      viewport: readonly [number, number],
      props: CandidateHeaderProps = two,
    ): boolean => {
      const header = draw(props, viewport);
      const follow = within(header).getByTestId(`${STATES.claimed.testID}-follow`);
      const message = within(header).getByTestId(`${STATES.claimed.testID}-message`);
      const help = within(header).getByTestId(`${STATES.claimed.testID}-help`);
      // The row is the nearest box round the two solid buttons.
      let row: HTMLElement | null = follow;
      while (row !== null && !row.contains(help)) row = row.parentElement;
      return row?.contains(message) ?? false;
    };
    expect(inOneRow(COMPACT)).toBe(false);
    expect(inOneRow(WIDE)).toBe(true);
    // The menu ends the one row, so no button is left alone on a line under it.
    expect(reached(draw(two)).at(-1)).toBe(`${two.testID}-more`);
    expect(inOneRow(WIDE, STATES.claimed)).toBe(false);
  });

  it('an unclaimed page shows no handle, no count and nothing of where it came from', () => {
    const header = draw(STATES.unclaimed);
    expect(header.textContent).not.toContain('@');
    expect(header.textContent).not.toMatch(/followers?|created|public records/iu);
    expect(avatarOf(header).textContent).toBe('CW');
    // A claimed one shows both.
    expect(within(draw(STATES.claimed)).getByText('@test_dana · 31 followers')).toBeDefined();
  });

  it('the office held stands before the race, each on lines of its own', () => {
    for (const viewport of [COMPACT, WIDE]) {
      const header = within(draw(STATES.duty, viewport));
      const office = header.getByText(/^Council member/u);
      const race = header.getByText(/^Running for Mayor/u);
      expect(office.compareDocumentPosition(race) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      expect(header.getByText('Council president')).toBeDefined();
    }
  });

  it('nothing in it takes a color of its own for a party', () => {
    // The line that names the party is the text color, as the rest of the line.
    for (const theme of ['light', 'dark'] as const) {
      const header = draw(STATES.unclaimed, WIDE, { theme });
      const line = within(header).getByText(/Independent/);
      expect(line.style.color).toBe(written(color[theme].text));
      expect(line.style.backgroundColor).toBe('');
    }
  });

  it('a photo carries its credit, and the initials carry none', () => {
    const credit = STATES.officeholder.photoCredit;
    expect(within(draw(STATES.officeholder)).getByText(credit)).toBeDefined();
    expect(within(draw({ ...STATES.officeholder, image: null })).queryByText(credit)).toBeNull();
  });

  it('with nothing to press it keeps no room for buttons', () => {
    for (const viewport of [COMPACT, WIDE]) {
      const header = draw(STATES.bare, viewport);
      expect(reached(header)).toEqual([]);
      expect(header.children).toHaveLength(1);
    }
  });

  it('a long name wraps, and large text is never cut', () => {
    for (const viewport of [COMPACT, WIDE]) {
      const header = draw(STATES.longText, viewport);
      const heading = within(header).getByRole('heading');
      expect(heading.parentElement?.parentElement?.style.flexWrap).toBe('wrap');
      expect(heading.parentElement?.style.flexShrink).toBe('1');
      expect(window.getComputedStyle(heading).webkitLineClamp).toBe('2');
      const large = within(draw(STATES.longText, viewport, { textScale: 1.3 }));
      expect(window.getComputedStyle(large.getByRole('heading')).webkitLineClamp).toBeFalsy();
    }
  });

  it('every person gets the same photo size', () => {
    for (const viewport of [COMPACT, WIDE]) {
      const widths = STATE_NAMES.map((state) => avatarOf(draw(ALL[state], viewport)).style.width);
      expect(new Set(widths).size).toBe(1);
      expect(Number.parseFloat(widths[0] ?? '0')).toBeGreaterThan(size.avatar.lg);
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const header = draw(ALL[state], WIDE, { reducedMotion: true });
      for (const part of [header, ...header.querySelectorAll<HTMLElement>('*')]) {
        expect(['', 'scale(1)'], state).toContain(part.style.transform);
      }
    }
  });
});

import { runAgainstAltText } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { clearOncePerItem } from '@/ui/motion';
import { color, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import {
  FIXTURE_LONG_NOTE,
  FIXTURE_SHARE_NOTE,
  officeShare,
  results,
  sleeperWin,
} from './__fixtures__/feed-items';
import {
  FIXTURE_ALT_TEXT,
  FIXTURE_NOW,
  fixtureAltText,
  fixtureOffice,
} from './__fixtures__/fixture-canvas';
import { pressOrder } from './__fixtures__/following-link';
import { OfficeCard } from './office-card';
import type { OfficeCardProps } from './office-card';
import { GROUND, PREVIEW, STATES } from './office-card.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Neither a canvas nor an icon loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a card loads no asset');
  },
}));

// The router's link, standing in a test: it gives its child the anchor a browser would get and
// follows it after the child's own press, so a case reads the order of the two.
vi.mock('expo-router', async () => {
  const { FollowingLink } = await import('./__fixtures__/following-link');
  return { Link: FollowingLink };
});

/** The states a feed card adds: the two posters, a shared office and a page of a set. */
const FEED_STATE_NAMES = [
  'sleeperWin',
  'results',
  'officeShare',
  'officeShareNoNote',
  'officeShareLongNote',
  'withPosition',
] as const;

type FeedStateName = (typeof FEED_STATE_NAMES)[number];

/** The states of a pay known only as its legal maximum or minimum, and of the President. */
const DEPTH_STATE_NAMES = ['payUpTo', 'payAtLeast', 'president'] as const;

type DepthStateName = (typeof DEPTH_STATE_NAMES)[number];
type StateName = Exclude<keyof typeof STATES, FeedStateName | DepthStateName>;

const STATE_NAMES = [
  'known',
  'unknown',
  'about',
  'noMatch',
  'approximate',
  'following',
  'withMeters',
  'wonBy',
  'unopposed',
  'wonByUnofficial',
  'closestSeat',
  'winLine',
  'winLineMoneyRecord',
] as const;

/** The states with a win line: a last result on record, or the clauses of what winning takes. */
const RESULT_STATE_NAMES = [
  'wonBy',
  'unopposed',
  'wonByUnofficial',
  'closestSeat',
  'winLine',
  'winLineMoneyRecord',
] as const;

const ALL: Readonly<Record<StateName, OfficeCardProps>> = STATES;
const FEED: Readonly<Record<FeedStateName, OfficeCardProps>> = STATES;
const DEPTH: Readonly<Record<DepthStateName, OfficeCardProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const UNKNOWN = 'not known yet';
const OFFICE_PAGE = '/office/fixture-county-treasurer';
const REASON = 'In your county';
const MATCH = 'Matches Property taxes';
const CLOSING = 'Filing closes Fri, Nov 27. Confirm with your election office.';
const SHARED = 'Dana Okafor shared an office';
const SHARER = 'test_dana_okafor';
const SHARER_PAGE = `/u/${SHARER}`;
/** Three lines of body text, and a note far longer than that. */
const THREE_LINES = 66;
const WHOLE = 200;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one card, in place of whatever was drawn before, and gives back its root. */
function draw(props: OfficeCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<OfficeCard {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The header row of a card: the row as high as a card's header. */
function headerOf(card: HTMLElement): HTMLElement {
  const header = [...card.children].find(
    (part): part is HTMLElement =>
      part instanceof HTMLElement && part.style.minHeight === `${String(size.cardHeaderMin)}px`,
  );
  if (header === undefined) {
    throw new Error('the card draws no header row');
  }
  return header;
}

/** The canvas of a card's box: the picture the box's link lies over, hidden from screen readers. */
function canvasOf(testID: string): HTMLElement {
  const canvas = screen.getByTestId(`${testID}-box`).parentElement?.previousElementSibling;
  if (!(canvas instanceof HTMLElement) || canvas.getAttribute('aria-hidden') !== 'true') {
    throw new Error('the box lies over no canvas');
  }
  return canvas;
}

/** True when `first` comes before `second` in the page. */
function before(first: HTMLElement, second: HTMLElement): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/**
 * Tells a box its height, as the page does once it is laid out. jsdom lays nothing out, so the
 * handler the page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(testID: string, height: number): void {
  const box = screen.getByTestId(testID);
  const handler: unknown = Reflect.get(box, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error(`the box ${testID} listens for no layout`);
  }
  act(() => {
    Reflect.apply(handler, box, [{ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } }]);
  });
}

/** Lays a sharer's note out: the cut text at one height and the whole text at another. */
function measureNote(card: string, cut: number, whole: number): void {
  layOut(`${card}-note-lines`, cut);
  layOut(`${card}-note-whole`, whole);
}

afterEach(() => {
  clearOncePerItem();
  pressOrder.length = 0;
});

describe('OfficeCard', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const card = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The reason, the canvas, the action row and the three rows every card has.
          const reason = within(headerOf(card)).getByText(props.header.reason);
          expect(reason.style.color, name).toBe(written(color[theme].text));
          expect(canvasOf(props.testID).querySelector('svg'), name).not.toBeNull();
          expect(screen.getByTestId(props.actions.testID), name).toBeTruthy();
          const closing = within(screen.getByTestId(`${props.testID}-closing`)).getByText(
            props.closingLine ?? '',
          );
          expect(parseFloat(closing.style.fontSize), name).toBeCloseTo(
            (typography.label.style.fontSize ?? 0) * scale,
          );
          expect(closing.style.color, name).toBe(written(color[theme].text));
          expect(screen.getByTestId(`${props.testID}-source`), name).toBeTruthy();
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the canvas draws its text without pair kerning', () => {
    const props = ALL.known;
    draw(props);
    const lines = [...canvasOf(props.testID).querySelectorAll<SVGTextElement>('svg text')];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      // The browser reads the style; the attribute is what the server's renderer reads.
      expect(line.style.getPropertyValue('font-kerning'), line.textContent).toBe('none');
      expect(line.getAttribute('kerning'), line.textContent).toBe('0');
    }
  });

  it('the fixtures hold the eleven states, then the states of a feed card and of depth', () => {
    expect(Object.keys(STATES)).toEqual([
      ...STATE_NAMES,
      ...FEED_STATE_NAMES,
      ...DEPTH_STATE_NAMES,
    ]);
    for (const state of DEPTH_STATE_NAMES) {
      expect(DEPTH[state].testID, state).toBe(`gallery.office-card-${kebab(state)}`);
      expect(DEPTH[state].actions.testID, state).toBe(
        `gallery.office-card-${kebab(state)}-actions`,
      );
      expect(DEPTH[state].winLine, state).toBeNull();
    }
    expect(STATES.payUpTo).toMatchObject({
      href: '/office/fixture-county-council-district-2',
      closingLine: CLOSING,
      costLine: 'Pays up to $12,000 a year. $50 to file.',
    });
    expect(STATES.payUpTo.altText).toContain('Pays up to $12,000 a year.');
    expect(STATES.president).toMatchObject({
      header: { illustration: 'us-president' },
      href: '/office/fixture-president',
      closingLine: 'Filing closes: date unavailable.',
      costLine: null,
    });
    expect(STATES.president.altText).toContain('President, Fixture Nation, US.');
    expect(STATES.president.altText).toContain('Pays $400,000 a year.');
    for (const state of FEED_STATE_NAMES) {
      expect(FEED[state].testID, state).toBe(`gallery.office-card-${kebab(state)}`);
      expect(FEED[state].actions.testID, state).toBe(`gallery.office-card-${kebab(state)}-actions`);
      expect(FEED[state].href, state).toBe(OFFICE_PAGE);
    }
    // Each poster's alt text is its builder's, for the feed item it stands for.
    expect(STATES.sleeperWin.altText).toBe(fixtureAltText(sleeperWin, 0));
    expect(STATES.results.altText).toBe(fixtureAltText(results, 0));
    expect(STATES.sleeperWin.altText).toContain('County Treasurer');
    expect(STATES.results.altText).toContain('County Treasurer');
    expect(STATES.results.altText).not.toBe(STATES.sleeperWin.altText);
    // A shared office: the sharer's line, which goes to her page, over the office's own card.
    for (const state of ['officeShare', 'officeShareNoNote', 'officeShareLongNote'] as const) {
      expect(STATES[state].repost, state).toEqual({ text: SHARED, href: SHARER_PAGE });
      expect(STATES[state].altText, state).toBe(fixtureAltText(officeShare, 0));
    }
    expect(STATES.officeShare.note).toEqual({ handle: SHARER, text: FIXTURE_SHARE_NOTE });
    expect(STATES.officeShareNoNote.note).toBeNull();
    expect(STATES.officeShareLongNote.note.text).toBe(FIXTURE_LONG_NOTE);
    expect(FIXTURE_LONG_NOTE).toHaveLength(280);
    expect(STATES.withPosition.header).toMatchObject({ position: '2 of 6', match: MATCH });
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.office-card-${kebab(state)}`);
      expect(ALL[state].actions.testID, state).toBe(`gallery.office-card-${kebab(state)}-actions`);
      expect(ALL[state].actions.run, state).toEqual({ state: 'idle' });
      expect(ALL[state].href, state).toBe(OFFICE_PAGE);
    }
    expect(STATES.known).toMatchObject({
      header: { illustration: 'county-treasurer', reason: REASON, match: MATCH },
      altText: FIXTURE_ALT_TEXT.known,
      ease: null,
      impact: null,
      closingLine: CLOSING,
      costLine: '$50 to file.',
      source: { confidence: 'medium', text: 'wrencounty.example. Checked Mon, Nov 9.' },
    });
    expect(STATES.unknown).toMatchObject({
      altText: FIXTURE_ALT_TEXT.allUnknown,
      closingLine: 'Filing closes: date unavailable.',
      costLine: null,
      source: { confidence: 'low', text: 'Low confidence · Sources' },
    });
    expect(STATES.about.source).toMatchObject({ confidence: 'low' });
    expect(STATES.about.altText).toBe(FIXTURE_ALT_TEXT.known);
    expect(STATES.noMatch.header.match).toBeNull();
    expect(STATES.approximate.header.match).toBe('May include you. Check your district.');
    expect(STATES.following.actions).toMatchObject({ following: true, bookmarked: true });
    expect(STATES.withMeters.ease).toMatchObject({ score: 72, phrase: 'Easier than most' });
    expect(STATES.withMeters.impact).toMatchObject({
      score: 45,
      phrase: 'Medium on Property taxes',
    });
    // Only the result and win line states carry a win line.
    for (const state of STATE_NAMES) {
      const withResult = (RESULT_STATE_NAMES as readonly string[]).includes(state);
      expect(ALL[state].winLine === null, state).toBe(!withResult);
    }
    expect(STATES.wonBy).toMatchObject({
      winLine: 'Won by 10.4 points (5,400 votes) in 2024.',
      costLine: '$50 to file. About $1,200 to run.',
      ease: { score: 72 },
      impact: { score: 45 },
    });
    expect(STATES.unopposed.winLine).toBe('The winner ran unopposed in 2024.');
    expect(STATES.wonByUnofficial.winLine).toBe(
      'Won by 10.4 points (5,400 votes) in 2024, unofficial.',
    );
    expect(STATES.closestSeat.winLine).toBe(
      'The closest seat was won by 10.4 points (5,400 votes) in 2024.',
    );
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('payUpTo and president states render the line', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    /** The words the canvas of a card draws, line by line. */
    const canvasLines = (testID: string): string[] =>
      [...canvasOf(testID).querySelectorAll('svg text')].map((line) => line.textContent);
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of DEPTH_STATE_NAMES) {
          const props = DEPTH[state];
          const card = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(card.getAttribute('role'), name).toBe('group');
          expect(within(headerOf(card)).getByText(props.header.reason), name).toBeTruthy();
          const box = screen.getByTestId(`${props.testID}-box`);
          expect(box.getAttribute('aria-label'), name).toBe(props.altText);
          expect(box.getAttribute('href'), name).toBe(props.href);
          const closing = within(screen.getByTestId(`${props.testID}-closing`)).getByText(
            props.closingLine ?? '',
          );
          expect(closing.style.color, name).toBe(written(color[theme].text));
          expect(screen.getByTestId(`${props.testID}-source`), name).toBeTruthy();
        }
        // The maximum: the canvas sets "up to" before the figure, and the cost line says it in words.
        draw(DEPTH.payUpTo, { theme, textScale: scale });
        const lines = canvasLines(DEPTH.payUpTo.testID);
        expect(lines).toContain('up to');
        expect(lines.indexOf('up to') + 1).toBe(lines.indexOf('$12,000'));
        // One line of words in the cost line's own role and color: "up to" is no tag and no color.
        const cost = screen.getByTestId(`${DEPTH.payUpTo.testID}-cost`);
        expect(cost.textContent).toBe('Pays up to $12,000 a year. $50 to file.');
        expect(cost.children).toHaveLength(0);
        expect(cost.style.color).toBe(written(color[theme].text));
        expect(parseFloat(cost.style.fontSize)).toBeCloseTo(
          (typography.caption.style.fontSize ?? 0) * scale,
        );
        // The minimum: a fact named as the law's least, beside the votes in the figure tile.
        draw(DEPTH.payAtLeast, { theme, textScale: scale });
        const least = canvasLines(DEPTH.payAtLeast.testID);
        expect(least).toContain('Least pay by law');
        expect(least).toContain('$30,000');
        expect(least).not.toContain('Pay');
        expect(screen.getByTestId(`${DEPTH.payAtLeast.testID}-cost`).textContent).toBe(
          'By law, the pay is at least $30,000 a year. $50 to file.',
        );
        // The President: the pay is the figure, and a card with no fee known has no cost line.
        draw(DEPTH.president, { theme, textScale: scale });
        expect(canvasLines(DEPTH.president.testID)).toContain('$400,000');
        expect(canvasLines(DEPTH.president.testID)).not.toContain('up to');
        expect(screen.queryByTestId(`${DEPTH.president.testID}-cost`)).toBeNull();
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const card = draw(props);
      expect(card.getAttribute('role'), state).toBe('group');
      // The box is the one link, named by the alt text of its canvas.
      const box = screen.getByRole('link', { name: props.altText });
      expect(screen.getAllByRole('link'), state).toEqual([box]);
      // The menu, Follow, Bookmark and the source row are buttons with names.
      for (const button of screen.getAllByRole('button')) {
        expect(button.getAttribute('aria-label') ?? button.textContent, state).not.toBe('');
      }
      expect(screen.getByRole('button', { name: 'More actions' }), state).toBeTruthy();
    }
    draw(STATES.known);
    expect(
      screen.getByRole('button', {
        name: 'Medium confidence. wrencounty.example. Checked Mon, Nov 9.',
      }),
    ).toBe(screen.getByTestId('gallery.office-card-known-source'));
    const onOpenMenu = vi.fn();
    const onPress = vi.fn();
    draw({ ...STATES.known, onOpenMenu, source: { ...STATES.known.source, onPress } });
    fireEvent.click(screen.getByTestId('gallery.office-card-known-menu'));
    fireEvent.click(screen.getByTestId('gallery.office-card-known-source'));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(1);
    // With no menu to open, the header draws no button.
    draw({ ...STATES.known, onOpenMenu: null });
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
        String(part.getAttribute('data-testid')),
      );
      // Every part is named after the card, and no id is given twice.
      expect(new Set(ids).size, state).toBe(ids.length);
      for (const id of ids) {
        expect(id.startsWith(props.testID), `${state} ${id}`).toBe(true);
      }
      expect(ids, state).toContain(props.testID);
      expect(ids, state).toContain(`${props.testID}-box`);
      expect(ids, state).toContain(`${props.testID}-closing`);
      expect(ids, state).toContain(`${props.testID}-source`);
    }
  });

  it('respects reduced motion', () => {
    // The card adds no motion of its own: a press on the box moves nothing (MO-press), and under
    // reduced motion no pip of a meter seen for the first time slides or scales.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        draw(props, { reducedMotion });
        const box = screen.getByTestId(`${props.testID}-box`);
        const canvas = canvasOf(props.testID);
        fireEvent.pointerDown(box);
        fireEvent.mouseDown(box);
        for (const part of [
          box,
          ...box.querySelectorAll<HTMLElement>('*'),
          canvas,
          ...canvas.querySelectorAll<HTMLElement>('*'),
        ]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
        const closing = screen.getByTestId(`${props.testID}-closing`);
        expect(closing.style.transform, state).toBe('');
        expect(closing.style.animationName, state).toBe('');
      }
    }
    clearOncePerItem();
    draw(STATES.withMeters, { reducedMotion: true });
    for (const meter of ['ease', 'impact'] as const) {
      const drawn = screen.getByTestId(`gallery.office-card-with-meters-${meter}`);
      // Nothing is in motion: the tile rests at its own size and the bar stands at its value.
      for (const part of drawn.querySelectorAll<HTMLElement>('*')) {
        expect(['', 'scale(1)', 'scaleX(1)'], meter).toContain(part.style.transform);
      }
    }
  });

  it('names only what is known, and says that the closing day is unavailable', () => {
    for (const theme of ['light', 'dark'] as const) {
      // Nothing known but the vote: the name and the canvas say that, and the line at full strength.
      const card = draw(STATES.unknown, { theme });
      const box = screen.getByTestId('gallery.office-card-unknown-box');
      expect(box.getAttribute('aria-label')).toBe(FIXTURE_ALT_TEXT.allUnknown);
      expect(box.getAttribute('aria-label')).not.toContain(UNKNOWN);
      expect(canvasOf('gallery.office-card-unknown').textContent).not.toContain(UNKNOWN);
      const closing = within(card).getByText(STATES.unknown.closingLine);
      expect(closing.textContent).toBe('Filing closes: date unavailable.');
      expect(closing.style.color).toBe(written(color[theme].text));
      expect(closing.style.opacity).toBe('');
      // The source row is there, and says how little is known.
      expect(
        screen.getByTestId('gallery.office-card-unknown-source').getAttribute('aria-label'),
      ).toContain('Low confidence');

      // An estimate: the canvas draws the word on the votes, the alt text says it.
      draw(STATES.about, { theme });
      const about = screen.getByTestId('gallery.office-card-about-box');
      expect(about.getAttribute('aria-label')).toContain('About 2,100 votes to win');
      const drawn = canvasOf('gallery.office-card-about').textContent;
      expect(drawn).toContain('about');
      expect(drawn).not.toContain(UNKNOWN);
      expect(
        within(screen.getByTestId('gallery.office-card-about-source')).getByText(
          'Low confidence · Sources',
        ),
      ).toBeTruthy();
    }
  });

  it('meta rows in order', () => {
    const card = draw(STATES.known);
    const closing = screen.getByTestId('gallery.office-card-known-closing');
    const cost = screen.getByTestId('gallery.office-card-known-cost');
    const source = screen.getByTestId('gallery.office-card-known-source');
    expect(within(closing).getByText(CLOSING)).toBeTruthy();
    expect(cost.textContent).toBe('$50 to file.');
    expect(parseFloat(cost.style.fontSize)).toBe(typography.caption.style.fontSize);
    expect(before(closing, cost)).toBe(true);
    expect(before(cost, source)).toBe(true);
    // The three rows stand in the meta block, under the action row.
    const meta = card.lastElementChild;
    expect(meta?.contains(closing)).toBe(true);
    expect(meta?.contains(cost)).toBe(true);
    expect(meta?.contains(source)).toBe(true);
    expect(before(screen.getByTestId('gallery.office-card-known-actions'), closing)).toBe(true);
    // No meter until both scores exist.
    expect(screen.queryByTestId('gallery.office-card-known-ease')).toBeNull();
    expect(screen.queryByTestId('gallery.office-card-known-impact')).toBeNull();
  });

  it('the result line sits between the closing and cost lines', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        const card = draw(STATES.wonBy, { theme, textScale: scale });
        const name = `${theme} ${String(scale)}`;
        const impact = screen.getByTestId('gallery.office-card-won-by-impact');
        const closing = screen.getByTestId('gallery.office-card-won-by-closing');
        const result = screen.getByTestId('gallery.office-card-won-by-win');
        const cost = screen.getByTestId('gallery.office-card-won-by-cost');
        const source = screen.getByTestId('gallery.office-card-won-by-source');
        // The five meta rows: the meters, the closing line, the result, the cost, the source.
        expect(before(impact, closing), name).toBe(true);
        expect(before(closing, result), name).toBe(true);
        expect(before(result, cost), name).toBe(true);
        expect(before(cost, source), name).toBe(true);
        expect(card.lastElementChild?.contains(result), name).toBe(true);
        expect(result.textContent, name).toBe('Won by 10.4 points (5,400 votes) in 2024.');
        // It is drawn as the cost line is: the same role, color and weight, and nothing round it.
        for (const property of [
          'fontFamily',
          'fontSize',
          'fontWeight',
          'lineHeight',
          'color',
          'opacity',
          'backgroundColor',
          'fontVariant',
        ] as const) {
          expect(result.style[property], `${name} ${property}`).toBe(cost.style[property]);
        }
        expect(parseFloat(result.style.fontSize), name).toBeCloseTo(
          (typography.caption.style.fontSize ?? 0) * scale,
        );
        expect(result.style.color, name).toBe(written(color[theme].text));
        expect(result.children, name).toHaveLength(0);
        // The sentence wraps: a figure is never cut with an ellipsis.
        expect(window.getComputedStyle(result).whiteSpace, name).not.toBe('nowrap');
        expect(result.style.webkitLineClamp, name).toBe('');
      }
    }
    // Every form of the sentence is drawn whole, "unofficial" as a word of it.
    for (const state of RESULT_STATE_NAMES) {
      draw(ALL[state]);
      const result = screen.getByTestId(`${ALL[state].testID}-win`);
      expect(result.textContent, state).toBe(ALL[state].winLine);
      expect(before(screen.getByTestId(`${ALL[state].testID}-closing`), result), state).toBe(true);
      expect(before(result, screen.getByTestId(`${ALL[state].testID}-cost`)), state).toBe(true);
    }
    draw(STATES.closestSeat);
    expect(screen.getByTestId('gallery.office-card-closest-seat-win').textContent).not.toMatch(/…/);
  });

  it('winLine states', () => {
    expect(STATES.winLine.winLine).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · File by Friday, November 27, 2026 · $50 fee · 0 signatures',
    );
    expect(STATES.winLineMoneyRecord.winLine).toBe(
      'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000) · Voted yes on Fixture Ord. 2026-14 (Housing costs)',
    );
    for (const state of ['winLine', 'winLineMoneyRecord'] as const) {
      for (const [width, height] of [
        [360, 740],
        [430, 932],
      ] as const) {
        for (const scale of [1, 1.3]) {
          setViewport(width, height);
          draw(STATES[state], { textScale: scale });
          const name = `${state} ${String(width)} ${String(scale)}`;
          const line = screen.getByTestId(`${STATES[state].testID}-win`);
          // Every clause is drawn whole, in the order it was sent: the line wraps and is never cut.
          expect(line.textContent, name).toBe(STATES[state].winLine);
          expect(window.getComputedStyle(line).whiteSpace, name).not.toBe('nowrap');
          expect(line.style.webkitLineClamp, name).toBe('');
          expect(line.style.textOverflow, name).toBe('');
          // It stands where the last result stood, between the closing line and the cost line.
          const closing = screen.getByTestId(`${STATES[state].testID}-closing`);
          const cost = screen.getByTestId(`${STATES[state].testID}-cost`);
          expect(before(closing, line), name).toBe(true);
          expect(before(line, cost), name).toBe(true);
          // The money and record clauses are words of the line: no tag, no tint, no color of their own.
          expect(line.children, name).toHaveLength(0);
          expect(line.style.color, name).toBe(cost.style.color);
        }
      }
    }
  });

  it('no result, no row', () => {
    for (const state of STATE_NAMES) {
      if ((RESULT_STATE_NAMES as readonly string[]).includes(state)) {
        continue;
      }
      draw(ALL[state]);
      expect(screen.queryByTestId(`${ALL[state].testID}-win`), state).toBeNull();
    }
    // A scored card with no result has its four rows and nothing else in the meta block.
    const meta = draw(STATES.withMeters).lastElementChild;
    expect(meta?.children).toHaveLength(4);
    expect(meta?.textContent).not.toMatch(/Won by|unopposed|unofficial/);
    // The same card with a result has one row more, and loses it again without one.
    expect(draw(STATES.wonBy).lastElementChild?.children).toHaveLength(5);
    expect(draw({ ...STATES.wonBy, winLine: null }).lastElementChild?.children).toHaveLength(4);
  });

  it('two meters side by side', () => {
    draw(STATES.withMeters);
    const ease = screen.getByTestId('gallery.office-card-with-meters-ease');
    const impact = screen.getByTestId('gallery.office-card-with-meters-impact');
    expect(ease.getAttribute('aria-label')).toBe('Ease: Easier than most. 7 of 10.');
    expect(impact.getAttribute('aria-label')).toBe('Impact: Medium on Property taxes. 5 of 10.');
    // One row of two equal tiles 8 apart, the feed form in each.
    const row = ease.parentElement?.parentElement;
    expect(row).toBe(impact.parentElement?.parentElement);
    expect(row?.style.flexDirection).toBe('row');
    expect(row?.style.columnGap).toBe(`${String(space.x2)}px`);
    for (const meter of [ease, impact]) {
      expect(meter.parentElement?.style.flexGrow).toBe('1');
      expect(
        [...meter.querySelectorAll<HTMLElement>('*')].some(
          (part) => part.style.height === `${String(size.meter.feed)}px`,
        ),
      ).toBe(true);
    }
    expect(before(ease, impact)).toBe(true);
    expect(before(impact, screen.getByTestId('gallery.office-card-with-meters-closing'))).toBe(
      true,
    );
  });

  it('one meter alone throws', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    cleanup();
    expect(() => renderWithProviders(<OfficeCard {...STATES.withMeters} impact={null} />)).toThrow(
      'A meter row needs both meters.',
    );
    expect(() => renderWithProviders(<OfficeCard {...STATES.withMeters} ease={null} />)).toThrow(
      'A meter row needs both meters.',
    );
    errors.mockRestore();
  });

  it('no cost line when null', () => {
    draw(STATES.unknown);
    expect(screen.queryByTestId('gallery.office-card-unknown-cost')).toBeNull();
    expect(screen.getByTestId('gallery.office-card-unknown-source')).toBeTruthy();
    expect(screen.getByTestId('gallery.office-card-unknown-closing')).toBeTruthy();
  });

  it('the header names no office', () => {
    const header = headerOf(draw(STATES.known));
    expect(within(header).getByText(REASON)).toBeTruthy();
    const match = within(header).getByText(MATCH);
    expect(match.style.color).toBe(written(color.light.textSecondary));
    expect(header.textContent).not.toContain('County Treasurer');
    // The leading tile is the office type's glyph, at 36 points.
    expect(
      [...header.querySelectorAll<HTMLElement>('*')].some(
        (part) =>
          part.style.width === `${String(size.officeTile.md)}px` &&
          part.style.height === `${String(size.officeTile.md)}px`,
      ),
    ).toBe(true);
    // With no match the reason stands alone.
    const alone = headerOf(draw(STATES.noMatch));
    expect(alone.textContent).toBe(REASON);
    expect(
      within(headerOf(draw(STATES.approximate))).getByText('May include you. Check your district.'),
    ).toBeTruthy();
  });

  it('renders the states of a feed card', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of FEED_STATE_NAMES) {
          const props = FEED[state];
          const card = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(card.getAttribute('role'), name).toBe('group');
          // The reason, the canvas the caller built, the office's row and its rows.
          expect(within(headerOf(card)).getByText(props.header.reason), name).toBeTruthy();
          expect(canvasOf(props.testID).querySelector('svg'), name).not.toBeNull();
          expect(screen.getByTestId(`${props.actions.testID}-run`), name).toBeTruthy();
          expect(screen.getByTestId(`${props.actions.testID}-follow`), name).toBeTruthy();
          expect(screen.getByTestId(`${props.actions.testID}-bookmark`), name).toBeTruthy();
          expect(screen.getByTestId(`${props.testID}-closing`), name).toBeTruthy();
          expect(screen.getByTestId(`${props.testID}-source`), name).toBeTruthy();
          // The box is a link named by the alt text of its canvas.
          const box = screen.getByTestId(`${props.testID}-box`);
          expect(box.getAttribute('role'), name).toBe('link');
          expect(box.getAttribute('aria-label'), name).toBe(props.altText);
          expect(props.altText, name).not.toBe('');
          // Everything a person can press has a name, and every id is the card's own, given once.
          for (const control of card.querySelectorAll<HTMLElement>(
            '[role="link"], [role="button"]',
          )) {
            expect(control.getAttribute('aria-label') ?? control.textContent, name).not.toBe('');
          }
          const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
            String(part.getAttribute('data-testid')),
          );
          expect(new Set(ids).size, name).toBe(ids.length);
          for (const id of ids) {
            expect(id.startsWith(props.testID), `${name} ${id}`).toBe(true);
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('a feed card adds no motion of its own', () => {
    for (const reducedMotion of [true, false]) {
      for (const state of FEED_STATE_NAMES) {
        const props = FEED[state];
        const card = draw(props, { reducedMotion });
        const box = screen.getByTestId(`${props.testID}-box`);
        fireEvent.pointerDown(box);
        fireEvent.mouseDown(box);
        // A poster arrives whole and holds still: nothing round it fades, rises or scales.
        for (
          let part: HTMLElement | null = canvasOf(props.testID);
          part !== null && part !== card.parentElement;
          part = part.parentElement
        ) {
          expect(['', '1'], state).toContain(part.style.opacity);
          expect(part.style.transform, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('a poster stands in the box as the office card does', () => {
    for (const state of ['sleeperWin', 'results'] as const) {
      const props = FEED[state];
      const card = draw(props);
      // The canvas draws its own ground: the component changes nothing for a poster.
      const canvas = canvasOf(props.testID);
      expect(canvas.querySelector('svg text'), state).not.toBeNull();
      expect(canvas.getAttribute('style'), state).toMatch(/aspect-ratio: ?0\.8\b/);
      // Header, row and meta rows exactly as for the office's own card.
      expect(within(headerOf(card)).getByText(MATCH), state).toBeTruthy();
      const closing = screen.getByTestId(`${props.testID}-closing`);
      const result = screen.getByTestId(`${props.testID}-win`);
      const cost = screen.getByTestId(`${props.testID}-cost`);
      const source = screen.getByTestId(`${props.testID}-source`);
      expect(before(screen.getByTestId(props.actions.testID), closing), state).toBe(true);
      expect(before(closing, result), state).toBe(true);
      expect(before(result, cost), state).toBe(true);
      expect(before(cost, source), state).toBe(true);
      // No line above the header, and no note.
      expect(card.firstElementChild, state).toBe(headerOf(card));
      expect(screen.queryByTestId(`${props.testID}-note`), state).toBeNull();
    }
  });

  it('office share draws the note as the first meta row', () => {
    const scored = {
      ease: { name: 'Ease', score: 72, phrase: 'Easier than most', onPress: () => undefined },
      impact: { name: 'Impact', score: 45, phrase: 'Medium', onPress: () => undefined },
    };
    const card = draw({ ...STATES.officeShare, ...scored });
    const id = 'gallery.office-card-office-share';
    // The sharer's line stands above the header and goes to her page.
    const line = screen.getByRole('link', { name: SHARED });
    expect(line.getAttribute('href')).toBe(SHARER_PAGE);
    expect(line.getAttribute('data-testid')).toBe(`${id}-repost`);
    expect(card.firstElementChild?.contains(line)).toBe(true);
    expect(before(line, headerOf(card))).toBe(true);
    // The note reads as a post's caption does: the handle in `bodyStrong`, a space, the words in `body`.
    const note = screen.getByTestId(`${id}-note`);
    expect(note.textContent).toBe(`@${SHARER} ${FIXTURE_SHARE_NOTE}`);
    const handle = note.firstElementChild;
    expect(handle?.textContent).toBe(`@${SHARER}`);
    expect(handle instanceof HTMLElement ? parseFloat(handle.style.fontSize) : null).toBe(
      typography.bodyStrong.style.fontSize,
    );
    expect(handle instanceof HTMLElement ? handle.style.fontFamily : null).toBe(
      typography.bodyStrong.style.fontFamily,
    );
    expect(parseFloat(note.style.fontSize)).toBe(typography.body.style.fontSize);
    expect(note.style.color).toBe(written(color.light.text));
    // It is the first row of the meta block, before the meters and the office's other rows.
    const meta = card.lastElementChild;
    expect(meta?.firstElementChild?.contains(note)).toBe(true);
    expect(before(screen.getByTestId(STATES.officeShare.actions.testID), note)).toBe(true);
    expect(before(note, screen.getByTestId(`${id}-ease`))).toBe(true);
    expect(before(note, screen.getByTestId(`${id}-closing`))).toBe(true);
    expect(meta?.children).toHaveLength(5);
    // A short note says nothing of more.
    measureNote(id, THREE_LINES, THREE_LINES);
    expect(screen.queryByRole('button', { name: 'more' })).toBeNull();

    // With no note the meta block starts with the office's own rows, under the same line.
    const bare = draw(STATES.officeShareNoNote);
    expect(screen.queryByTestId('gallery.office-card-office-share-no-note-note')).toBeNull();
    expect(screen.getByRole('link', { name: SHARED })).toBeTruthy();
    expect(bare.lastElementChild?.firstElementChild).toBe(
      screen.getByTestId('gallery.office-card-office-share-no-note-closing'),
    );
    // A card that is no share has neither.
    const plain = draw(STATES.known);
    expect(plain.firstElementChild).toBe(headerOf(plain));
    expect(screen.queryByRole('link', { name: SHARED })).toBeNull();
  });

  it('a long note is cut at three lines with more', () => {
    draw(STATES.officeShareLongNote);
    const id = 'gallery.office-card-office-share-long-note';
    // Nothing says there is more until the note is laid out.
    expect(screen.queryByTestId(`${id}-note-more`)).toBeNull();
    measureNote(id, THREE_LINES, WHOLE);
    const more = screen.getByRole('button', { name: 'more' });
    expect(more).toBe(screen.getByTestId(`${id}-note-more`));
    // The note is cut: the whole of it is laid out unseen, for its height alone.
    expect(screen.getByTestId(`${id}-note-whole`).getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(more);
    // The whole note in place: the cut and the word are gone, and so is the copy it was measured with.
    expect(screen.queryByTestId(`${id}-note-more`)).toBeNull();
    expect(screen.queryByTestId(`${id}-note-whole`)).toBeNull();
    expect(screen.getByTestId(`${id}-note`).textContent).toBe(`@${SHARER} ${FIXTURE_LONG_NOTE}`);
  });

  it('passes onOpen to the box', () => {
    draw({
      ...STATES.known,
      onOpen: () => {
        pressOrder.push('onOpen');
      },
    });
    fireEvent.click(screen.getByTestId('gallery.office-card-known-box'));
    // The screen is told once, before the office page is opened.
    expect(pressOrder).toEqual(['onOpen', `follow ${OFFICE_PAGE}`]);
    // The sharer's line is no part of the box: it opens her page and tells the screen nothing.
    pressOrder.length = 0;
    draw({
      ...STATES.officeShare,
      onOpen: () => {
        pressOrder.push('onOpen');
      },
    });
    fireEvent.click(screen.getByRole('link', { name: SHARED }));
    expect(pressOrder).toEqual([`follow ${SHARER_PAGE}`]);
    // Without the callback the box opens the page all the same.
    pressOrder.length = 0;
    draw(STATES.known);
    fireEvent.click(screen.getByTestId('gallery.office-card-known-box'));
    expect(pressOrder).toEqual([`follow ${OFFICE_PAGE}`]);
  });

  it('the position starts the second line of the header', () => {
    const line = (props: OfficeCardProps): string | null =>
      headerOf(draw(props)).querySelector<HTMLElement>('[style*="font-size"] + *')?.textContent ??
      null;
    // The position, then the match.
    expect(line(STATES.withPosition)).toBe(`2 of 6 · ${MATCH}`);
    const second = within(headerOf(draw(STATES.withPosition))).getByText(`2 of 6 · ${MATCH}`);
    expect(second.style.color).toBe(written(color.light.textSecondary));
    expect(parseFloat(second.style.fontSize)).toBe(typography.caption.style.fontSize);
    // With no match the position stands alone.
    const alone = headerOf(
      draw({ ...STATES.withPosition, header: { ...STATES.withPosition.header, match: null } }),
    );
    expect(alone.textContent).toBe(`${REASON}2 of 6`);
    // Null, or left out, the line is the match as before.
    const none = headerOf(
      draw({ ...STATES.withPosition, header: { ...STATES.withPosition.header, position: null } }),
    );
    expect(none.textContent).toBe(`${REASON}${MATCH}`);
    expect(headerOf(draw(STATES.known)).textContent).toBe(`${REASON}${MATCH}`);
  });

  it('the box opens the office page', () => {
    draw(STATES.known);
    const box = screen.getByRole('link', { name: FIXTURE_ALT_TEXT.known });
    expect(box.getAttribute('href')).toBe(OFFICE_PAGE);
    expect(box.getAttribute('data-testid')).toBe('gallery.office-card-known-box');
    // The link shows no words of its own: what the canvas draws is a picture beside it, so the
    // link's name, the alt text, has no visible label it would have to repeat word for word.
    expect(box.textContent).toBe('');
    expect(canvasOf('gallery.office-card-known').querySelector('svg text')).not.toBeNull();
  });

  it('the action row passes through', () => {
    const onToggleFollow = vi.fn();
    draw({ ...STATES.known, actions: { ...STATES.known.actions, onToggleFollow } });
    const follow = screen.getByTestId('gallery.office-card-known-actions-follow');
    expect(screen.getByTestId('gallery.office-card-known-actions-bookmark')).toBeTruthy();
    // Run is in its slot beside them.
    expect(
      screen.getByTestId('gallery.office-card-known-actions-run').getAttribute('aria-label'),
    ).toBe('Run for this office');
    fireEvent.click(follow);
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
  });

  it('the fixture alt text is the builder’s', () => {
    const t = getI18n().getFixedT('en') as unknown as TFunction;
    for (const variant of ['known', 'allUnknown'] as const) {
      const office = fixtureOffice(variant);
      const data = { office, featuredPerson: office.featuredOfficeholder, lastResult: null };
      expect(runAgainstAltText(data, t, { locale: 'en', now: FIXTURE_NOW }), variant).toBe(
        FIXTURE_ALT_TEXT[variant],
      );
    }
  });
});

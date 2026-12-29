import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { clearOncePerItem } from '@/ui/motion';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import {
  deadlineAbout,
  deadlineClosing,
  deadlineLongName,
  deadlineOpened,
  deadlineSoon,
  deadlineUnknown,
  FIXTURE_LONG_OFFICE_TITLE,
} from './__fixtures__/feed-items';
import { FIXTURE_ALT_TEXT, fixtureAltText } from './__fixtures__/fixture-canvas';
import { pressOrder } from './__fixtures__/following-link';
import { DeadlineCard } from './deadline-card';
import type { DeadlineCardProps } from './deadline-card';
import { GROUND, PREVIEW, STATES } from './deadline-card.fixtures';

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

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'closing',
  'soon',
  'opened',
  'done',
  'unknown',
  'about',
  'runUnavailable',
  'longName',
  'loading',
] as const;

const ALL: Readonly<Record<StateName, DeadlineCardProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const UNKNOWN = 'not known yet';
const FILING_SECTION = '/office/fixture-county-treasurer#filing';
const REASON = 'A filing deadline for County Treasurer is coming up';
const MATCH = 'Matches Property taxes';
const CLOSING = 'Filing closes Fri, Nov 27. Confirm with your election office.';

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
function draw(props: DeadlineCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<DeadlineCard {...props} />, options);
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

afterEach(() => {
  clearOncePerItem();
  pressOrder.length = 0;
});

describe('DeadlineCard', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    // Each state in both themes and at both text sizes: light at 100%, dark at 130%.
    for (const [theme, scale] of [
      ['light', 1],
      ['dark', 1.3],
    ] as const) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        const card = draw(props, { theme, textScale: scale });
        const name = `${state} ${theme} ${String(scale)}`;
        // The reason, the canvas, the office row and the rows every office card has.
        const reason = within(headerOf(card)).getByText(props.header.reason);
        expect(reason.style.color, name).toBe(written(color[theme].text));
        // A canvas that is not drawn yet is its skeleton: no picture stands in the box.
        expect(canvasOf(props.testID).querySelector('svg') === null, name).toBe(
          state === 'loading',
        );
        expect(screen.getByTestId(props.actions.testID), name).toBeTruthy();
        const closing = within(screen.getByTestId(`${props.testID}-closing`)).getByText(
          props.closingLine ?? '',
        );
        expect(parseFloat(closing.style.fontSize), name).toBeCloseTo(
          (typography.label.style.fontSize ?? 0) * scale,
        );
        expect(closing.style.color, name).toBe(written(color[theme].text));
        expect(screen.getByTestId(`${props.testID}-ease`), name).toBeTruthy();
        expect(screen.getByTestId(`${props.testID}-impact`), name).toBeTruthy();
        expect(screen.getByTestId(`${props.testID}-source`), name).toBeTruthy();
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the nine states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.deadline-card-${kebab(state)}`);
      expect(ALL[state].actions.testID, state).toBe(
        `gallery.deadline-card-${kebab(state)}-actions`,
      );
      expect(ALL[state].href, state).toBe(FILING_SECTION);
      // An office with no issue on record takes its level's label for a match.
      expect(ALL[state].header.match, state).toBe(state === 'unknown' ? 'County office' : MATCH);
    }
    // Each canvas's alt text is its builder's, for the feed item the state stands for.
    expect(STATES.closing.altText).toBe(fixtureAltText(deadlineClosing, 0));
    expect(STATES.soon.altText).toBe(fixtureAltText(deadlineSoon, 0));
    expect(STATES.opened.altText).toBe(fixtureAltText(deadlineOpened, 0));
    expect(STATES.about.altText).toBe(fixtureAltText(deadlineAbout, 0));
    expect(STATES.longName.altText).toBe(fixtureAltText(deadlineLongName, 0));
    expect(STATES.closing.altText).toContain('12 days left to file');
    expect(STATES.soon.altText).toContain('5 days left to file');
    expect(STATES.opened.altText).toContain('100 days left to file');
    expect(STATES.longName.altText).toContain(FIXTURE_LONG_OFFICE_TITLE);
    // With no deadline on record nothing counts down: the item shows the office itself.
    expect(deadlineUnknown.election.filingDeadline).toBeNull();
    expect(STATES.unknown.altText).toBe(FIXTURE_ALT_TEXT.allUnknown);
    expect(STATES.closing).toMatchObject({
      header: { illustration: 'county-treasurer', reason: REASON, match: MATCH },
      closingLine: CLOSING,
      costLine: '$50 to file.',
      winLine: null,
      actions: { run: { state: 'idle' }, following: false, bookmarked: false },
      source: { confidence: 'medium' },
    });
    expect(STATES.soon.closingLine).toBe(
      'Filing closes Fri, Nov 20. Confirm with your election office.',
    );
    expect(STATES.opened.closingLine).toBe(
      'Filing closes Tue, Feb 23. Confirm with your election office.',
    );
    expect(STATES.done.actions).toMatchObject({
      run: { state: 'running' },
      following: true,
      bookmarked: true,
    });
    expect(STATES.unknown).toMatchObject({
      ease: { score: null, phrase: null },
      impact: { score: null, phrase: null },
      closingLine: 'Filing closes: date unavailable.',
      costLine: null,
      source: { confidence: 'low' },
    });
    expect(STATES.about.ease.phrase).toBe('About: easier than most');
    expect(STATES.about.source.confidence).toBe('low');
    expect(STATES.runUnavailable.actions.run).toEqual({
      state: 'unavailable',
      label: 'Filing closed',
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const card = draw(props);
      expect(card.getAttribute('role'), state).toBe('group');
      // The box is the one link, named by the alt text of its canvas.
      const box = screen.getByRole('link', { name: props.altText });
      expect(screen.getAllByRole('link'), state).toEqual([box]);
      // The menu, the row's controls, the meters and the source row are buttons with names.
      for (const button of screen.getAllByRole('button')) {
        expect(button.getAttribute('aria-label') ?? button.textContent, state).not.toBe('');
      }
      expect(screen.getByRole('button', { name: 'More actions' }), state).toBeTruthy();
    }
    // Run says why it cannot be taken, and takes no press.
    draw(STATES.runUnavailable);
    const run = screen.getByTestId('gallery.deadline-card-run-unavailable-actions-run');
    expect(run.textContent).toBe('Filing closed');
    expect(run.getAttribute('aria-disabled')).toBe('true');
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
    // The card adds no motion of its own: a press on the box moves nothing (MO-press), nothing in
    // the canvas moves, and the closing line stands still, with motion reduced or not.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        draw(props, { reducedMotion });
        const box = screen.getByTestId(`${props.testID}-box`);
        const canvas = canvasOf(props.testID);
        fireEvent.pointerDown(box);
        fireEvent.mouseDown(box);
        const still = [box, ...box.querySelectorAll<HTMLElement>('*')];
        // A canvas that is drawn is a still; its skeleton alone pulses while it waits.
        if (state !== 'loading') {
          still.push(canvas, ...canvas.querySelectorAll<HTMLElement>('*'));
        }
        for (const part of still) {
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
    draw(STATES.closing, { reducedMotion: true });
    for (const meter of ['ease', 'impact'] as const) {
      const drawn = screen.getByTestId(`gallery.deadline-card-closing-${meter}`);
      // Nothing is in motion: the tile rests at its own size and the bar stands at its value.
      for (const part of drawn.querySelectorAll<HTMLElement>('*')) {
        expect(['', 'scale(1)', 'scaleX(1)'], meter).toContain(part.style.transform);
      }
    }
  });

  it('names only what is known, and says that the closing day is unavailable', () => {
    for (const theme of ['light', 'dark'] as const) {
      // Nothing known but the vote: the name and the canvas say that; the meters and the line say what is missing.
      const card = draw(STATES.unknown, { theme });
      const box = screen.getByTestId('gallery.deadline-card-unknown-box');
      expect(box.getAttribute('aria-label')).not.toContain(UNKNOWN);
      expect(canvasOf('gallery.deadline-card-unknown').textContent).not.toContain(UNKNOWN);
      for (const meter of ['ease', 'impact'] as const) {
        expect(
          within(screen.getByTestId(`gallery.deadline-card-unknown-${meter}`)).getByText(UNKNOWN),
        ).toBeTruthy();
      }
      const closing = within(card).getByText(STATES.unknown.closingLine ?? '');
      expect(closing.textContent).toBe('Filing closes: date unavailable.');
      expect(closing.style.color).toBe(written(color[theme].text));
      expect(closing.style.opacity).toBe('');
      expect(screen.queryByTestId('gallery.deadline-card-unknown-cost')).toBeNull();
      expect(
        screen.getByTestId('gallery.deadline-card-unknown-source').getAttribute('aria-label'),
      ).toContain('Low confidence');

      // An estimate: the canvas draws the word on its count of signatures, and the meter's phrase
      // begins with it.
      draw(STATES.about, { theme });
      const drawn = canvasOf('gallery.deadline-card-about').textContent;
      expect(drawn).toContain('about');
      expect(drawn).not.toContain(UNKNOWN);
      expect(
        within(screen.getByTestId('gallery.deadline-card-about-ease')).getByText(
          'About: easier than most',
        ),
      ).toBeTruthy();
    }
  });

  it('opens the office page at its filing section', () => {
    draw({
      ...STATES.closing,
      onOpen: () => {
        pressOrder.push('onOpen');
      },
    });
    const box = screen.getByRole('link', { name: STATES.closing.altText });
    expect(box.getAttribute('data-testid')).toBe('gallery.deadline-card-closing-box');
    expect(box.getAttribute('href')).toBe(FILING_SECTION);
    expect(box.getAttribute('href')?.endsWith('#filing')).toBe(true);
    // The screen is told once, before the page is opened.
    fireEvent.click(box);
    expect(pressOrder).toEqual(['onOpen', `follow ${FILING_SECTION}`]);
  });

  it('draws the closing line in native text', () => {
    const card = draw(STATES.closing);
    const canvas = canvasOf('gallery.deadline-card-closing');
    // The canvas says when filing closes, as a picture does: no screen reader meets it there.
    expect(canvas.textContent).toContain('Filing closes');
    expect(canvas.textContent).toContain('Fri, Nov 27');
    expect(canvas.textContent).toContain('Confirm with your election office.');
    // The same sentence stands under the row in the page's own text, with the caution sentence.
    const lines = within(card).getAllByText(CLOSING);
    expect(lines).toHaveLength(1);
    const line = lines[0];
    expect(line).toBeDefined();
    expect(canvas.contains(line ?? null)).toBe(false);
    expect(screen.getByTestId('gallery.deadline-card-closing-closing').contains(line ?? null)).toBe(
      true,
    );
    expect(line?.closest('[aria-hidden="true"]')).toBeNull();
    // Nothing is drawn over the canvas but the link that opens the page, which shows no words.
    expect(screen.getByTestId('gallery.deadline-card-closing-box').textContent).toBe('');
  });

  it('the header is the office card’s: two lines, a menu and no link', () => {
    const header = headerOf(draw(STATES.closing));
    expect(header.textContent).toBe(`${REASON}${MATCH}`);
    expect(within(header).queryByRole('link')).toBeNull();
    expect(screen.queryByTestId('gallery.deadline-card-closing-header')).toBeNull();
    expect(within(header).getByRole('button', { name: 'More actions' })).toBe(
      screen.getByTestId('gallery.deadline-card-closing-menu'),
    );
  });
});

import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { clearOncePerItem } from '@/ui/motion';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FIXTURE_FILER, newFiling, newFilingUnknown } from './__fixtures__/feed-items';
import { fixtureAltText } from './__fixtures__/fixture-canvas';
import { pressOrder } from './__fixtures__/following-link';
import { FilingCard } from './filing-card';
import type { FilingCardProps } from './filing-card';
import { GROUND, PREVIEW, STATES } from './filing-card.fixtures';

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

const STATE_NAMES = ['filed', 'done', 'unknown', 'loading'] as const;

const ALL: Readonly<Record<StateName, FilingCardProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const UNKNOWN = 'not known yet';
const OFFICE_PAGE = '/office/fixture-county-treasurer';
const CANDIDATE_PAGE = '/c/fixture-luis-marrero';
const REASON = "It's in Fixture Wren County, one of your districts";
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
function draw(props: FilingCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<FilingCard {...props} />, options);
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

afterEach(() => {
  clearOncePerItem();
  pressOrder.length = 0;
});

describe('FilingCard', () => {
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

  it('the fixtures hold the four states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.filing-card-${kebab(state)}`);
      expect(ALL[state].actions.testID, state).toBe(`gallery.filing-card-${kebab(state)}-actions`);
      expect(ALL[state].href, state).toBe(CANDIDATE_PAGE);
      expect(ALL[state].officeHref, state).toBe(OFFICE_PAGE);
      expect(ALL[state].header, state).toEqual({
        illustration: 'county-treasurer',
        reason: REASON,
        match: MATCH,
      });
    }
    // Each canvas's alt text is its builder's, for the feed item the state stands for.
    expect(STATES.filed.altText).toBe(fixtureAltText(newFiling, 0));
    expect(STATES.unknown.altText).toBe(fixtureAltText(newFilingUnknown, 0));
    expect(STATES.filed.altText).toContain(`${FIXTURE_FILER.name} filed for County Treasurer`);
    expect(STATES.filed).toMatchObject({
      closingLine: CLOSING,
      costLine: '$50 to file.',
      winLine: null,
      actions: { run: { state: 'idle' }, following: false, bookmarked: false },
    });
    expect(STATES.done.actions).toMatchObject({
      run: { state: 'running' },
      following: true,
      bookmarked: true,
    });
    expect(STATES.unknown).toMatchObject({
      ease: { score: null, phrase: null },
      impact: { score: null, phrase: null },
      closingLine: 'Filing deadline not known yet. Confirm with your election office.',
      source: { confidence: 'low' },
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const card = draw(props);
      expect(card.getAttribute('role'), state).toBe('group');
      // Two links: the header, named by the reason and the match it shows, then the box, named by
      // its canvas's alt text.
      const header = screen.getByRole('link', {
        name: (accessibleName) => accessibleName.startsWith(props.header.reason),
      });
      const box = screen.getByRole('link', { name: props.altText });
      expect(screen.getAllByRole('link'), state).toEqual([header, box]);
      // The menu, the row's controls, the meters and the source row are buttons with names.
      for (const button of screen.getAllByRole('button')) {
        expect(button.getAttribute('aria-label') ?? button.textContent, state).not.toBe('');
      }
      const menu = screen.getByRole('button', { name: 'More actions' });
      // The menu stands beside the header's link, never inside it.
      expect(header.contains(menu), state).toBe(false);
    }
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
      expect(ids, state).toContain(`${props.testID}-header`);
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
  });

  it('shows not known yet', () => {
    for (const theme of ['light', 'dark'] as const) {
      // No count of filers and no deadline: the alt text, the canvas, both meters and the closing
      // line all say so.
      const card = draw(STATES.unknown, { theme });
      const box = screen.getByTestId('gallery.filing-card-unknown-box');
      expect(box.getAttribute('aria-label')).toContain(UNKNOWN);
      expect(canvasOf('gallery.filing-card-unknown').textContent).toContain(UNKNOWN);
      for (const meter of ['ease', 'impact'] as const) {
        expect(
          within(screen.getByTestId(`gallery.filing-card-unknown-${meter}`)).getByText(UNKNOWN),
        ).toBeTruthy();
      }
      const closing = within(card).getByText(STATES.unknown.closingLine ?? '');
      expect(closing.textContent).toContain(UNKNOWN);
      expect(closing.style.color).toBe(written(color[theme].text));
      expect(closing.style.opacity).toBe('');
      expect(
        screen.getByTestId('gallery.filing-card-unknown-source').getAttribute('aria-label'),
      ).toContain('Low confidence');
      // A filing with its count and its deadline says neither is unknown.
      draw(STATES.filed, { theme });
      expect(canvasOf('gallery.filing-card-filed').textContent).not.toContain(UNKNOWN);
    }
  });

  it('the box opens the candidate page', () => {
    draw({
      ...STATES.filed,
      onOpen: () => {
        pressOrder.push('onOpen');
      },
    });
    const box = screen.getByRole('link', { name: STATES.filed.altText });
    expect(box.getAttribute('data-testid')).toBe('gallery.filing-card-filed-box');
    expect(box.getAttribute('href')).toBe(CANDIDATE_PAGE);
    expect(box.getAttribute('href')?.startsWith('/c/')).toBe(true);
    // The link shows no words of its own: the canvas names the person, as a picture beside it.
    expect(box.textContent).toBe('');
    expect(canvasOf('gallery.filing-card-filed').textContent).toContain(FIXTURE_FILER.name);
    // The screen is told once, before the candidate's page is opened.
    fireEvent.click(box);
    expect(pressOrder).toEqual(['onOpen', `follow ${CANDIDATE_PAGE}`]);
  });

  it('the header tile links to the office', () => {
    const card = draw({
      ...STATES.filed,
      onOpen: () => {
        pressOrder.push('onOpen');
      },
    });
    const header = screen.getByTestId('gallery.filing-card-filed-header');
    expect(header.getAttribute('role')).toBe('link');
    expect(header.getAttribute('href')).toBe(OFFICE_PAGE);
    // Named by every word it shows (WCAG 2.5.3).
    expect(header.getAttribute('aria-label')).toBe(`${REASON} ${MATCH}`);
    // The tile and the two lines are the one link, in the header row, before the box.
    expect(headerOf(card).contains(header)).toBe(true);
    // In the page's text the two lines are two runs of words, as the name says them: a space
    // stands between the last word of the first line and the first word of the second.
    expect(header.textContent).toBe(`${REASON} ${MATCH}`);
    expect(header.querySelector('svg')).not.toBeNull();
    expect(before(header, screen.getByTestId('gallery.filing-card-filed-box'))).toBe(true);
    // The screen is told once, before the office's page is opened.
    fireEvent.click(header);
    expect(pressOrder).toEqual(['onOpen', `follow ${OFFICE_PAGE}`]);
  });

  it('the row and the meta rows are the office’s', () => {
    const onToggleFollow = vi.fn();
    const card = draw({ ...STATES.filed, actions: { ...STATES.filed.actions, onToggleFollow } });
    expect(
      screen.getByTestId('gallery.filing-card-filed-actions-run').getAttribute('aria-label'),
    ).toBe('Run for this office');
    expect(screen.getByTestId('gallery.filing-card-filed-actions-bookmark')).toBeTruthy();
    fireEvent.click(screen.getByTestId('gallery.filing-card-filed-actions-follow'));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    // The meters, the closing line, the cost line, then the source row.
    const rows = ['ease', 'closing', 'cost', 'source'].map((part) =>
      screen.getByTestId(`gallery.filing-card-filed-${part}`),
    );
    for (const [at, row] of rows.entries()) {
      const next = rows[at + 1];
      if (next !== undefined) {
        expect(before(row, next), String(at)).toBe(true);
      }
    }
    expect(within(card).getByText(CLOSING)).toBeTruthy();
    // No photo of the person is drawn round the canvas.
    expect(card.querySelector('img')).toBeNull();
  });

  it('a position and a note are drawn as the office card draws them', () => {
    const card = draw({
      ...STATES.filed,
      header: { ...STATES.filed.header, position: '2 of 6' },
      note: { handle: 'test_dana_okafor', text: 'A fixture note.' },
    });
    expect(headerOf(card).textContent).toBe(`${REASON} 2 of 6 · ${MATCH}`);
    const note = screen.getByTestId('gallery.filing-card-filed-note');
    expect(note.textContent).toContain('A fixture note.');
    expect(before(note, screen.getByTestId('gallery.filing-card-filed-ease'))).toBe(true);
    // With no match the position stands alone, and with neither the header has one line.
    const alone = draw({
      ...STATES.filed,
      header: { ...STATES.filed.header, match: null, position: '2 of 6' },
    });
    expect(headerOf(alone).textContent).toBe(`${REASON} 2 of 6`);
    const bare = draw({ ...STATES.filed, header: { ...STATES.filed.header, match: null } });
    expect(headerOf(bare).textContent).toBe(REASON);
  });
});

import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { OfficeRow } from './office-row';
import type { OfficeRowProps } from './office-row';
import { GROUND, PREVIEW, STATES } from './office-row.fixtures';
import { InteractionPreview } from './pressable';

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
  'known',
  'flagged',
  'unknown',
  'long',
  'withTag',
  'withAction',
  'noDeadline',
  'runningPrivate',
  'runningPublic',
  'runningPublicUnlisted',
  'runningFiled',
  'runningLongTitle',
  'wonBy',
  'unopposed',
  'wonByUnofficial',
  'win',
  'winMoney',
  'payUpTo',
  'payAtLeast',
  'president',
] as const;

/** The states with a win line: a last result on record, or the clauses of what winning takes. */
const RESULT_STATE_NAMES = ['wonBy', 'unopposed', 'wonByUnofficial', 'win', 'winMoney'] as const;

/** The states of a run of the viewer's own, as the Running tab of a profile draws them. */
const RUNNING_STATE_NAMES = [
  'runningPrivate',
  'runningPublic',
  'runningPublicUnlisted',
  'runningFiled',
  'runningLongTitle',
] as const;

const ALL: Readonly<Record<StateName, OfficeRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const CHEVRON_RIGHT = 'M9.500 5l7 7-7 7';
const UNKNOWN = 'not known yet';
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

/** Renders one row, in place of whatever was drawn before, and gives back the element with its id. */
function draw(
  props: OfficeRowProps,
  options: RenderWithProvidersOptions = {},
  pressed = false,
): HTMLElement {
  cleanup();
  const row = <OfficeRow {...props} />;
  renderWithProviders(
    pressed ? <InteractionPreview state={{ pressed: true }}>{row}</InteractionPreview> : row,
    options,
  );
  return screen.getByTestId(props.testID);
}

/**
 * The whole row: the line that holds its minimum height. It is inside a row that is one link, and
 * around the link of a row that carries an action beside it.
 */
function frameOf(row: HTMLElement): HTMLElement {
  const frame = [row.parentElement?.parentElement, row, ...row.querySelectorAll<HTMLElement>('*')]
    .filter((part) => part !== null && part !== undefined)
    .find((part) => part.style.minHeight === `${String(size.listRowMin)}px`);
  if (frame === undefined) {
    throw new Error('the row draws no frame');
  }
  return frame;
}

/** True when `first` is drawn before `second`. */
function precedes(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The chevrons drawn in a row. */
function chevrons(frame: HTMLElement): Element[] {
  return [...frame.querySelectorAll('path')].filter(
    (path) => path.getAttribute('d') === CHEVRON_RIGHT,
  );
}

/** The window's size as the page reads it now, and a way back to it. */
function viewportNow(): () => void {
  const root = document.documentElement;
  const [width, height] = [root.clientWidth, root.clientHeight];
  const [innerWidth, innerHeight] = [window.innerWidth, window.innerHeight];
  return () => {
    setViewport(width, height);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight });
  };
}

/** The office tile a row leads with: the rounded square of the tile's size. */
function tileOf(frame: HTMLElement): HTMLElement {
  const tile = [...frame.querySelectorAll<HTMLElement>('*')].find(
    (part) =>
      part.style.width === `${String(size.officeTile.md)}px` &&
      part.style.height === `${String(size.officeTile.md)}px`,
  );
  if (tile === undefined) {
    throw new Error('the row draws no tile');
  }
  return tile;
}

describe('OfficeRow', () => {
  it('the row line is one line at the default text size and wraps with larger text', () => {
    const fixture = ALL[STATE_NAMES[0]];
    // A place and its pay: cut at one line at the size the type roles are drawn at.
    const rest = within(frameOf(draw(fixture))).getByText(fixture.line);
    expect(window.getComputedStyle(rest).textOverflow).toBe('ellipsis');
    // At 130% no text is cut (06a section 9 rule 6): the line wraps and the row grows with it.
    for (const scale of [1.15, 1.3]) {
      const line = within(frameOf(draw(fixture, { textScale: scale }))).getByText(fixture.line);
      expect(window.getComputedStyle(line).textOverflow, String(scale)).not.toBe('ellipsis');
    }
  });

  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const frame = frameOf(draw(fixture, { theme, textScale: scale }));
          const name = `${state} ${theme} ${String(scale)}`;
          // A regular row: at least 56 points, whatever it carries.
          expect(frame.style.minHeight, name).toBe('56px');
          const title = within(frame).getByText(fixture.title);
          expect(title.style.fontFamily, name).toBe(typography.label.style.fontFamily);
          expect(parseFloat(title.style.fontSize), name).toBeCloseTo(
            (typography.label.style.fontSize ?? 0) * scale,
          );
          // The line in grey caption; the date in the text color.
          const line = within(frame).getByText(fixture.line);
          expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
          expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          if (fixture.deadline !== null) {
            const date = within(frame).getByText(fixture.deadline);
            expect(date.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
            expect(date.style.color, name).toBe(written(color[theme].text));
          }
          tileOf(frame);
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seventeen states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.office-row-${kebab(state)}`);
    }
    expect(STATES.known).toMatchObject({
      illustration: 'county-treasurer',
      title: 'County Treasurer',
      line: 'Fixture Wren County, ZZ · pays $52,900 a year',
      deadline: 'closes Fri, Nov 27',
      flag: null,
      tag: null,
      action: null,
      href: '/office/fixture-county-treasurer',
    });
    expect(STATES.flagged).toMatchObject({
      deadline: 'closes Fri, Nov 20',
      flag: '5 days to file',
    });
    expect(STATES.unknown).toMatchObject({
      line: 'Fixture Alder, ZZ · pay not known yet',
      deadline: 'filing deadline not known yet',
    });
    expect(STATES.long.title).toHaveLength(70);
    expect(STATES.withTag.tag).toBe('Running');
    expect(STATES.withAction.action).not.toBeNull();
    expect(STATES.noDeadline.deadline).toBeNull();
    expect(STATES.runningPrivate).toMatchObject({
      line: 'Only you can see this',
      deadline: 'closes Sat, Dec 5',
      flag: null,
      href: '/office/fixture-county-treasurer/run',
    });
    expect(STATES.runningPublic).toMatchObject({
      line: 'Public · listed as not verified',
      deadline: 'closes Fri, Nov 20',
      flag: '5 days to file',
    });
    expect(STATES.runningPublicUnlisted).toMatchObject({
      line: 'Public · no longer listed',
      deadline: 'closed Mon, Oct 26',
      flag: null,
    });
    expect(STATES.runningFiled.line).toBe('Filed · verified');
    expect(STATES.runningLongTitle.title).toHaveLength(120);
    // Only the result and win states carry a win line.
    for (const state of STATE_NAMES) {
      const withResult = (RESULT_STATE_NAMES as readonly string[]).includes(state);
      expect(ALL[state].win === null, state).toBe(!withResult);
    }
    expect(STATES.wonBy.win).toBe('Won by 10.4 points (5,400 votes) in 2024.');
    expect(STATES.unopposed.win).toBe('The winner ran unopposed in 2024.');
    expect(STATES.wonByUnofficial.win).toBe(
      'Won by 10.4 points (5,400 votes) in 2024, unofficial.',
    );
    expect(STATES.payUpTo).toMatchObject({
      title: 'County Council, District 2',
      line: 'Fixture Wren County, ZZ · pays up to $12,000 a year',
      href: '/office/fixture-county-council-district-2',
    });
    expect(STATES.president).toMatchObject({
      illustration: 'us-president',
      title: 'President',
      line: 'Fixture Nation, US · pays $400,000 a year',
      deadline: 'filing deadline not known yet',
      href: '/office/fixture-president',
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('payUpTo and president states render the line', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of ['payUpTo', 'payAtLeast', 'president'] as const) {
          const props = STATES[state];
          const row = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // One line of words in the row line's own role and color: "up to" is no tag and no color.
          const line = within(row).getByText(props.line);
          expect(line.textContent, name).toBe(props.line);
          expect(line.children, name).toHaveLength(0);
          expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(
            (typography.caption.style.fontSize ?? 0) * scale,
          );
          expect(within(row).getByText(props.title), name).toBeTruthy();
          expect(within(row).getByText(props.deadline), name).toBeTruthy();
        }
      }
    }
    // The maximum is never written as the pay: the words stand before the amount.
    expect(STATES.payUpTo.line).toContain('pays up to $12,000 a year');
    expect(STATES.payUpTo.line).not.toContain('pays $12,000');
    // Nor is the minimum: the line gives it as the law's.
    expect(STATES.payAtLeast.line).toContain('pay by law at least $30,000 a year');
    expect(STATES.payAtLeast.line).not.toContain('pays');
    expect(STATES.president.line).not.toContain('up to');
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      // A link to the office's page, named by the title, the line and the deadline.
      expect(row.tagName, state).toBe('A');
      expect(row.getAttribute('role'), state).toBe('link');
      expect(row.getAttribute('href'), state).toBe(fixture.href);
      const said = row.getAttribute('aria-label') ?? '';
      expect(said, state).toContain(fixture.title);
      expect(said, state).toContain(fixture.line);
      if (fixture.deadline !== null) {
        expect(said, state).toContain(fixture.deadline);
      }
      // The tile adds nothing: the title names the office.
      expect(row.querySelectorAll('[role="img"]'), state).toHaveLength(0);
    }
    expect(draw(STATES.flagged).getAttribute('aria-label')).toBe(
      'County Treasurer. Fixture Wren County, ZZ · pays $52,900 a year. 5 days to file. closes Fri, Nov 20',
    );
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll('[role="button"], [role="link"], a')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // A row cuts to its fill and never moves; under reduced motion nothing in it does.
    for (const state of STATE_NAMES) {
      const frame = frameOf(draw(ALL[state], { reducedMotion: true }, true));
      for (const part of [frame, ...frame.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
  });

  it('shows not known yet', () => {
    for (const theme of ['light', 'dark'] as const) {
      const frame = frameOf(draw(STATES.unknown, { theme }));
      // Said in words, at the line's and the date's own contrast: never a dash or a blank.
      const line = within(frame).getByText('Fixture Alder, ZZ · pay not known yet');
      expect(line.style.opacity, theme).toBe('');
      const date = within(frame).getByText('filing deadline not known yet');
      expect(date.style.color, theme).toBe(written(color[theme].text));
      expect(frame.textContent, theme).toContain(UNKNOWN);
      expect(frame.textContent, theme).not.toMatch(/—|–/);
    }
  });

  it('the parts in order', () => {
    const row = draw(STATES.flagged);
    const frame = frameOf(row);
    expect(row.getAttribute('role')).toBe('link');
    const title = within(row).getByText('County Treasurer');
    const line = within(row).getByText('Fixture Wren County, ZZ · pays $52,900 a year');
    const flag = within(row).getByText('5 days to file');
    const date = within(row).getByText('closes Fri, Nov 20');
    // The title, the line, the flag, then the date: all inside the link.
    expect(precedes(title, line)).toBe(true);
    expect(precedes(line, flag)).toBe(true);
    expect(precedes(flag, date)).toBe(true);
    // The tile is the `md` one, decorative, before the title.
    const tile = tileOf(frame);
    expect(tile.getAttribute('aria-hidden')).toBe('true');
    expect(precedes(tile, title)).toBe(true);
    // No day count without its date, and the line is one line.
    expect(window.getComputedStyle(line).whiteSpace).toBe('nowrap');
  });

  it('the result line under the row line', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of RESULT_STATE_NAMES) {
          const fixture = ALL[state];
          const row = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const line = within(row).getByText(fixture.line);
          const result = within(row).getByText(fixture.win ?? '');
          const date = within(row).getByText(fixture.deadline ?? '');
          // The title, the line, the result, then the date: all inside the link.
          expect(precedes(within(row).getByText(fixture.title), line), name).toBe(true);
          expect(precedes(line, result), name).toBe(true);
          expect(precedes(result, date), name).toBe(true);
          expect(line.parentElement?.contains(result), name).toBe(true);
          // A caption in the line's own color, weight and size: no tag and no color of its own.
          for (const property of [
            'fontFamily',
            'fontSize',
            'fontWeight',
            'lineHeight',
            'color',
            'opacity',
            'backgroundColor',
          ] as const) {
            expect(result.style[property], `${name} ${property}`).toBe(line.style[property]);
          }
          expect(result.style.color, name).toBe(written(color[theme].textSecondary));
          expect(parseFloat(result.style.fontSize), name).toBeCloseTo(
            (typography.caption.style.fontSize ?? 0) * scale,
          );
          // The line is cut at one at the default size and wraps with larger text; the result
          // always wraps, so a figure is never cut with an ellipsis.
          if (scale === 1) {
            expect(window.getComputedStyle(line).whiteSpace, name).toBe('nowrap');
          } else {
            expect(window.getComputedStyle(line).whiteSpace, name).not.toBe('nowrap');
          }
          expect(window.getComputedStyle(result).whiteSpace, name).not.toBe('nowrap');
          expect(result.style.webkitLineClamp, name).toBe('');
        }
      }
    }
    // The name says the result where it is drawn, as one sentence among the row's parts.
    expect(draw(STATES.wonBy).getAttribute('aria-label')).toBe(
      'County Treasurer. Fixture Wren County, ZZ · pays $52,900 a year. Won by 10.4 points (5,400 votes) in 2024. closes Fri, Nov 27',
    );
    expect(draw(STATES.wonByUnofficial).getAttribute('aria-label')).toBe(
      'County Treasurer. Fixture Wren County, ZZ · pays $52,900 a year. Won by 10.4 points (5,400 votes) in 2024, unofficial. closes Fri, Nov 27',
    );
    // With no closing line the result closes the row.
    expect(draw({ ...STATES.unopposed, deadline: null }).getAttribute('aria-label')).toBe(
      'County Treasurer. Fixture Wren County, ZZ · pays $52,900 a year. The winner ran unopposed in 2024',
    );
    // The words of two parts never run together in the page's text.
    expect(frameOf(draw(STATES.wonBy)).textContent).toContain('a year Won by');
    expect(frameOf(draw(STATES.wonBy)).textContent).toContain('in 2024. closes');
  });

  it('win states', () => {
    expect(STATES.win.win).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · File by Friday, November 27, 2026 · $50 fee · 0 signatures',
    );
    expect(STATES.winMoney.win).toBe(
      'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000)',
    );
    for (const state of ['win', 'winMoney'] as const) {
      for (const scale of [1, 1.3]) {
        const fixture = ALL[state];
        const row = draw(fixture, { textScale: scale });
        const name = `${state} ${String(scale)}`;
        const line = within(row).getByText(fixture.win ?? '');
        // Every clause is drawn whole: the line wraps and is never cut.
        expect(window.getComputedStyle(line).whiteSpace, name).not.toBe('nowrap');
        expect(line.style.webkitLineClamp, name).toBe('');
        // The money clause is words of the line: no tag, no tint, no color of its own.
        expect(line.children, name).toHaveLength(0);
        expect(line.style.color, name).toBe(within(row).getByText(fixture.line).style.color);
        expect(precedes(line, within(row).getByText(fixture.deadline ?? '')), name).toBe(true);
      }
    }
    // The row's name says the line where it is drawn, between the row line and the date.
    expect(draw(STATES.winMoney).getAttribute('aria-label')).toBe(
      'County Treasurer. Fixture Wren County, ZZ · pays $52,900 a year. Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000). closes Fri, Nov 27',
    );
  });

  it('no result, no line', () => {
    for (const state of STATE_NAMES) {
      if ((RESULT_STATE_NAMES as readonly string[]).includes(state)) {
        continue;
      }
      const row = draw(ALL[state]);
      expect(row.textContent, state).not.toMatch(/Won by|unopposed|unofficial/);
      expect(row.getAttribute('aria-label'), state).not.toMatch(/Won by|unopposed|unofficial/);
    }
    // The row is the one it was: the same boxes under the line, and one more with a result.
    const without = within(draw(STATES.known)).getByText(STATES.known.line).parentElement;
    const boxes = without?.children.length ?? 0;
    const withResult = within(draw(STATES.wonBy)).getByText(STATES.wonBy.line).parentElement;
    // The result and the word space before it.
    expect(withResult?.children).toHaveLength(boxes + 2);
  });

  it('trailing', () => {
    // An action: the action at the right, beside the link, and no chevron.
    const link = draw(STATES.withAction);
    const frame = frameOf(link);
    const follow = within(frame).getByTestId('gallery.office-row-with-action-follow');
    expect(link.contains(follow)).toBe(false);
    expect(precedes(link, follow)).toBe(true);
    expect(chevrons(frame)).toHaveLength(0);
    // Pressing the action does not open the row.
    const opened = vi.fn();
    link.addEventListener('click', opened);
    fireEvent.click(follow);
    expect(opened).not.toHaveBeenCalled();

    // A tag: an outline tag "Running" at the right, and no chevron. The tag is on the row, so it
    // is in the row's name, last, where it is drawn (WCAG 2.5.3).
    expect(draw(STATES.withTag).getAttribute('aria-label')).toBe(
      'County Treasurer. Fixture Wren County, ZZ · pays $52,900 a year. closes Fri, Nov 27. Running',
    );
    // An action in the tag's place is a control of its own, and the row's name leaves it out.
    expect(draw(STATES.withAction).getAttribute('aria-label')).not.toContain('Follow');
    const tagged = frameOf(draw(STATES.withTag));
    const running = within(tagged).getByText('Running');
    expect(precedes(within(tagged).getByText('closes Fri, Nov 27'), running)).toBe(true);
    expect(chevrons(tagged)).toHaveLength(0);
    // The outline tag: a soft pill with no dashed edge, never solid's tint.
    const pill = running.parentElement as HTMLElement;
    expect(pill.style.backgroundColor).toBe(written(color.light.well));
    expect(pill.style.borderStyle).not.toBe('dashed');

    // Neither: a chevron.
    expect(chevrons(frameOf(draw(STATES.known)))).toHaveLength(1);
  });

  it('on a narrow screen with larger text the action stands under the words', () => {
    const restore = viewportNow();
    const fixture = STATES.withAction;
    const followId = 'gallery.office-row-with-action-follow';
    try {
      // The narrowest phone at 130% text: beside the button the title had a column so narrow
      // that a word broke in two.
      setViewport(360, 740);
      const link = draw(fixture, { textScale: 1.3 });
      const frame = frameOf(link);
      const follow = within(frame).getByTestId(followId);
      const title = within(frame).getByText(fixture.title);
      // The row is its words, then the button under them: two parts, one above the other.
      expect(frame.style.flexDirection).toBe('column');
      expect(frame.style.alignItems).toBe('stretch');
      expect(frame.children).toHaveLength(2);
      const [words, under] = [...frame.children] as [HTMLElement, HTMLElement];
      // The tile, the title, the line and the date have the row's whole measure.
      expect(words.contains(link)).toBe(true);
      expect(words.contains(title)).toBe(true);
      expect(words.contains(within(frame).getByText(fixture.line))).toBe(true);
      expect(words.contains(within(frame).getByText(fixture.deadline))).toBe(true);
      expect(words.contains(follow)).toBe(false);
      expect(words.style.flexBasis).not.toBe('0%');
      // The button under them, at the row's end, 8 points down, and still outside the link.
      expect(under.contains(follow)).toBe(true);
      expect(under.style.flexDirection).toBe('row');
      expect(under.style.justifyContent).toBe('flex-end');
      expect(under.style.marginTop).toBe(`${String(space.x2)}px`);
      expect(link.contains(follow)).toBe(false);
      // The title is held to no number of lines and is never cut with an ellipsis.
      const drawn = window.getComputedStyle(title);
      expect(title.style.webkitLineClamp).toBe('');
      expect(drawn.textOverflow).not.toBe('ellipsis');
      expect(drawn.whiteSpace).not.toBe('nowrap');
      // Pressing the button does not open the row.
      const opened = vi.fn();
      link.addEventListener('click', opened);
      fireEvent.click(follow);
      expect(opened).not.toHaveBeenCalled();

      // The same phone at the size the type roles are drawn at, and a wider phone with larger
      // text, keep the button beside the words.
      const beside = (scale: number): void => {
        const row = frameOf(draw(fixture, { textScale: scale }));
        const tail = row.lastElementChild as HTMLElement;
        expect(row.style.flexDirection, String(scale)).toBe('row');
        expect(row.style.alignItems, String(scale)).toBe('center');
        expect(tail.contains(within(row).getByTestId(followId)), String(scale)).toBe(true);
        expect(tail.style.marginLeft, String(scale)).toBe(`${String(space.x3)}px`);
        expect(tail.style.marginTop, String(scale)).toBe('');
      };
      beside(1);
      setViewport(430, 932);
      beside(1.3);
    } finally {
      restore();
    }
  });

  it('unknown in words', () => {
    const frame = frameOf(draw(STATES.unknown));
    expect(within(frame).getByText(/pay not known yet/)).toBeDefined();
    expect(within(frame).getByText('filing deadline not known yet')).toBeDefined();
    // No blank line: every text in the row has words.
    for (const part of frame.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      if (part.getAttribute('aria-hidden') === 'true') continue;
      expect(part.textContent.trim()).not.toBe('');
    }
    // A row with no deadline draws no closing line at all, not an empty one.
    const none = frameOf(draw(STATES.noDeadline));
    expect(within(none).queryByText(/closes/)).toBeNull();
  });

  it('two lines of title', () => {
    const frame = frameOf(draw(STATES.long));
    const title = within(frame).getByText(STATES.long.title);
    // Two lines at most, then an ellipsis.
    expect(title.style.webkitLineClamp).toBe('2');
  });

  it('running states read as one sentence', () => {
    // The title, who can see the run, then the flag before the closing date.
    expect(draw(STATES.runningPrivate).getAttribute('aria-label')).toBe(
      'County Treasurer. Only you can see this. closes Sat, Dec 5',
    );
    expect(draw(STATES.runningPublic).getAttribute('aria-label')).toBe(
      'County Treasurer. Public · listed as not verified. 5 days to file. closes Fri, Nov 20',
    );
    expect(draw(STATES.runningPublicUnlisted).getAttribute('aria-label')).toBe(
      'County Treasurer. Public · no longer listed. closed Mon, Oct 26',
    );
    expect(draw(STATES.runningFiled).getAttribute('aria-label')).toBe(
      'County Treasurer. Filed · verified. closes Fri, Nov 27',
    );
    for (const state of RUNNING_STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      // One link, to the run plan, that prints every part of its name.
      expect(row.getAttribute('role'), state).toBe('link');
      expect(row.getAttribute('href'), state).toMatch(/^\/office\/[a-z0-9-]+\/run$/);
      expect(row.getAttribute('aria-label'), state).toBe(
        [fixture.title, fixture.line, fixture.flag, fixture.deadline]
          .filter((part) => part !== null)
          .join('. '),
      );
      const frame = frameOf(row);
      const line = within(frame).getByText(fixture.line);
      // Who can see the run is one line, cut with an ellipsis.
      expect(window.getComputedStyle(line).whiteSpace, state).toBe('nowrap');
      if (fixture.deadline !== null) {
        expect(precedes(line, within(frame).getByText(fixture.deadline)), state).toBe(true);
      }
    }
    // The flag stands before the date.
    const flagged = frameOf(draw(STATES.runningPublic));
    expect(
      precedes(
        within(flagged).getByText('5 days to file'),
        within(flagged).getByText('closes Fri, Nov 20'),
      ),
    ).toBe(true);
  });

  it('no tag and no action on a running row', () => {
    for (const state of RUNNING_STATE_NAMES) {
      const fixture = ALL[state];
      expect(fixture.tag, state).toBeNull();
      expect(fixture.action, state).toBeNull();
      const row = draw(fixture);
      const frame = frameOf(row);
      // Nothing to press but the row itself, which ends in a chevron: no button, and never Run.
      expect(screen.queryAllByRole('button'), state).toHaveLength(0);
      expect(screen.getAllByRole('link'), state).toEqual([row]);
      expect(chevrons(frame), state).toHaveLength(1);
      expect(frame.textContent, state).not.toMatch(/\bRun\b/);
    }
  });

  it('a long title takes two lines', () => {
    const frame = frameOf(draw(STATES.runningLongTitle));
    const title = within(frame).getByText(STATES.runningLongTitle.title);
    // Two lines at most, then an ellipsis; the line and the date stay under it.
    expect(title.style.webkitLineClamp).toBe('2');
    expect(within(frame).getByText('Only you can see this')).toBeDefined();
    expect(within(frame).getByText('closes Fri, Nov 27')).toBeDefined();
  });
});

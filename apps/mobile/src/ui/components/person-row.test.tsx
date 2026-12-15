import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { avatarInitials } from './avatar';
import { Button } from './button';
import { FollowButton } from './follow-button';
import { PersonRow } from './person-row';
import type { PersonRowProps } from './person-row';
import { GROUND, PREVIEW, STATES } from './person-row.fixtures';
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

// The image library does not load in this environment. This stands in for its view; C-Avatar's own
// test covers the photo.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'holder',
  'withAction',
  'tagAndAction',
  'noPhoto',
  'notALink',
  'handleOnly',
  'longName',
  'account',
  'accountFollowing',
  'accountHandleOnly',
  'accountWithLine',
  'accountBlocked',
  'accountLongHandle',
] as const;

const ALL: Readonly<Record<StateName, PersonRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const CHEVRON_RIGHT = 'M9.500 5l7 7-7 7';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** Renders one row, in place of whatever was drawn before, and gives back the element with its id. */
function draw(
  props: PersonRowProps,
  options: RenderWithProvidersOptions = {},
  pressed = false,
): HTMLElement {
  cleanup();
  const row = <PersonRow {...props} />;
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

describe('PersonRow', () => {
  // One theme and one text size a case: thirteen rows four times over is a long case on a slow machine.
  it.each([
    ['renders every state', 'light', 1],
    ['renders every state at large text', 'light', 1.3],
    ['renders every state in the dark', 'dark', 1],
    ['renders every state in the dark at large text', 'dark', 1.3],
  ] as const)('%s', (_case, theme, scale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture, { theme, textScale: scale });
      const frame = frameOf(row);
      const name = `${state} ${theme} ${String(scale)}`;
      // A regular row: at least 56 points, whatever it carries.
      expect(frame.style.minHeight, name).toBe('56px');
      // The name, or the handle alone, in the label face.
      const title = within(frame).getAllByText(
        fixture.name ?? (fixture.handle === null ? '' : `@${fixture.handle}`),
      )[0];
      expect(title?.style.fontFamily, name).toBe(typography.label.style.fontFamily);
      expect(parseFloat(title?.style.fontSize ?? ''), name).toBeCloseTo(
        (typography.label.style.fontSize ?? 0) * scale,
      );
      // One round avatar of 36 leads: in the row, or over its link where it prints initials.
      const side = `${String(size.avatar.sm)}px`;
      const avatars = [
        ...(row.parentElement ?? frame).querySelectorAll<HTMLElement>(
          '[style*="border-radius: 9999px"]',
        ),
      ].filter((part) => part.style.width === side && part.style.height === side);
      expect(avatars, name).toHaveLength(1);
      if (fixture.line !== null) {
        const line = within(frame).getByText(fixture.line);
        expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the thirteen states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.holder).toMatchObject({
      name: 'Carol Wynn',
      handle: null,
      line: 'Holder since 2019',
      tag: { label: 'Independent', variant: 'outline' },
      action: null,
    });
    expect(STATES.withAction).toMatchObject({ name: 'Dana Okafor', handle: 'dana_okafor' });
    expect(STATES.withAction.tag).toBeNull();
    expect(STATES.withAction.action).not.toBeNull();
    expect(STATES.tagAndAction.tag).not.toBeNull();
    expect(STATES.tagAndAction.action).not.toBeNull();
    expect(STATES.noPhoto.image).toBeNull();
    expect(STATES.notALink.href).toBeNull();
    expect(STATES.handleOnly).toMatchObject({ name: null, handle: 'dana_okafor', line: null });
    expect(STATES.longName.name).toBe('Fixture Maria Guadalupe Hernandez Castellanos de la Fuente');
    expect(STATES.account).toMatchObject({
      image: null,
      name: 'Renee Castillo',
      handle: 'renee.castillo',
      line: null,
      tag: null,
      href: '/u/renee.castillo',
    });
    expect(STATES.account.action).not.toBeNull();
    expect(STATES.accountFollowing.action).not.toBeNull();
    expect(STATES.accountHandleOnly).toMatchObject({ name: null, handle: 'renee.castillo' });
    expect(STATES.accountWithLine.line).toBe('Follows you');
    expect(STATES.accountBlocked.href).toBeNull();
    expect(STATES.accountBlocked.action).not.toBeNull();
    expect(STATES.accountLongHandle.handle).toHaveLength(20);
    expect(STATES.accountLongHandle.name).toHaveLength(50);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      if (fixture.href === null) {
        expect(row.getAttribute('role'), state).toBeNull();
        expect(screen.queryAllByRole('link'), state).toHaveLength(0);
        continue;
      }
      // A link to the person's page, named by the name or the handle.
      expect(row.tagName, state).toBe('A');
      expect(row.getAttribute('role'), state).toBe('link');
      expect(row.getAttribute('href'), state).toBe(fixture.href);
      expect(row.getAttribute('aria-label'), state).toContain(
        fixture.name ?? (fixture.handle === null ? '' : `@${fixture.handle}`),
      );
      // The avatar adds nothing: the name is printed beside it.
      expect(row.querySelectorAll('[role="img"]'), state).toHaveLength(0);
      // Its initials are drawn over the link and never in it: the link's name does not hold them.
      if (fixture.image === null) {
        const initials = avatarInitials(fixture.name, fixture.handle);
        expect(screen.getByText(initials), state).toBeTruthy();
        expect(within(row).queryByText(initials), state).toBeNull();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(fixture.testID, state).toMatch(/^gallery\.person-row-/);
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

  it('name and handle', () => {
    // A phone at the text size the type roles are drawn at.
    const restore = viewportNow();
    setViewport(390, 844);
    const named = frameOf(draw(STATES.withAction));
    const title = within(named).getByText('Dana Okafor');
    const handle = within(named).getByText('@dana_okafor');
    expect(title.style.fontFamily).toBe(typography.label.style.fontFamily);
    // The handle in meta, after the name on its line, and the first of the two to be cut short.
    expect(handle.style.fontFamily).toBe('PlusJakartaSans-SemiBold');
    expect(precedes(title, handle)).toBe(true);
    expect(window.getComputedStyle(handle).whiteSpace).toBe('nowrap');
    expect(window.getComputedStyle(handle).textOverflow).toBe('ellipsis');
    expect(handle.parentElement?.style.flexBasis).toBe('0%');
    expect(handle.parentElement?.parentElement).toBe(title.parentElement?.parentElement);

    // With no name the handle alone is the title, as it is written, drawn once and in the label face.
    const alone = frameOf(draw(STATES.handleOnly));
    const only = within(alone).getAllByText('@dana_okafor');
    expect(only).toHaveLength(1);
    expect(only[0]?.style.fontFamily).toBe(typography.label.style.fontFamily);
    expect(within(alone).queryByText('dana_okafor')).toBeNull();
    expect(draw(STATES.handleOnly).getAttribute('aria-label')).toBe('@dana_okafor');

    // A person from public records has a name and no handle.
    const holder = frameOf(draw(STATES.holder));
    expect(holder.querySelector('[style*="flex-basis: 0%"]')).toBeNull();
    restore();
  });

  it('beside an action on a phone with larger text, the handle goes under the name whole', () => {
    const restore = viewportNow();
    const titleLine = (row: HTMLElement, handleText: string): [HTMLElement, HTMLElement] => {
      const frame = frameOf(row);
      const handle = within(frame).getByText(handleText);
      const holder = handle.parentElement;
      const line = holder?.parentElement;
      if (!(holder instanceof HTMLElement) || !(line instanceof HTMLElement)) {
        throw new Error('the handle has no line');
      }
      return [holder, line];
    };
    try {
      // A phone at the text size the type roles are drawn at: the handle takes the room the name
      // leaves on its line and is cut there.
      setViewport(390, 844);
      const [atRest, restLine] = titleLine(draw(STATES.account), '@renee.castillo');
      expect(atRest.style.flexBasis).toBe('0%');
      expect(['', 'nowrap']).toContain(restLine.style.flexWrap);
      // The same phone with larger text. Beside the button the handle would be cut to its first
      // letter, or to nothing: it keeps its own width and the line wraps it under the name.
      for (const scale of [1.15, 1.3]) {
        for (const state of ['account', 'withAction', 'accountFollowing'] as const) {
          const fixture = ALL[state];
          const written = `@${fixture.handle ?? ''}`;
          const [holder, line] = titleLine(draw(fixture, { textScale: scale }), written);
          const name = `${state} ${String(scale)}`;
          expect(holder.style.flexBasis, name).not.toBe('0%');
          expect(holder.style.flexGrow, name).not.toBe('1');
          expect(holder.style.flexShrink, name).toBe('1');
          expect(line.style.flexWrap, name).toBe('wrap');
          // Still after the name, on the name's line or under it, and held to no number of lines:
          // with larger text the handle is never cut with an ellipsis.
          const title = within(frameOf(draw(fixture, { textScale: scale }))).getByText(
            fixture.name ?? '',
          );
          const handle = within(frameOf(draw(fixture, { textScale: scale }))).getByText(written);
          expect(precedes(title, handle), name).toBe(true);
          const drawn = window.getComputedStyle(handle);
          expect(drawn.textOverflow, name).not.toBe('ellipsis');
          expect(drawn.whiteSpace, name).not.toBe('nowrap');
          expect(drawn.webkitLineClamp, name).toBeFalsy();
        }
      }
      // With no action, and in a wider window, larger text keeps the handle whole as well: at 130%
      // no text is cut short (06a section 9 rule 6).
      const [plain, plainLine] = titleLine(
        draw({ ...STATES.account, action: null }, { textScale: 1.3 }),
        '@renee.castillo',
      );
      expect(plain.style.flexBasis).not.toBe('0%');
      expect(plainLine.style.flexWrap).toBe('wrap');
      setViewport(820, 1180);
      const [wide, wideLine] = titleLine(
        draw(STATES.account, { textScale: 1.3 }),
        '@renee.castillo',
      );
      expect(wide.style.flexBasis).not.toBe('0%');
      expect(wideLine.style.flexWrap).toBe('wrap');
      // At the text size the type roles are drawn at, the wider window cuts the handle as before.
      const [rest, restWide] = titleLine(draw(STATES.account), '@renee.castillo');
      expect(rest.style.flexBasis).toBe('0%');
      expect(['', 'nowrap']).toContain(restWide.style.flexWrap);
    } finally {
      restore();
    }
  });

  it('on a narrow screen with larger text the action stands under the words and the handle is whole', () => {
    const restore = viewportNow();
    /** The id of the button a fixture carries as its action. */
    const actionId = (fixture: PersonRowProps): string =>
      (fixture.action as ReactElement<{ testID: string }>).props.testID;
    const crowdedStates = [
      'withAction',
      'tagAndAction',
      'account',
      'accountFollowing',
      'accountWithLine',
      'accountBlocked',
      'accountLongHandle',
    ] as const;
    try {
      // The narrowest phone at 130% text: beside the button the words had a column a few letters
      // wide, where a handle was cut and a word broke in two.
      setViewport(360, 740);
      for (const state of crowdedStates) {
        const fixture = ALL[state];
        const row = draw(fixture, { textScale: 1.3 });
        const frame = frameOf(row);
        const action = within(frame).getByTestId(actionId(fixture));
        const title = within(frame).getByText(fixture.name ?? '');
        const handle = within(frame).getByText(`@${fixture.handle ?? ''}`);
        // The row is its words, then the button under them: two parts, one above the other.
        expect(frame.style.flexDirection, state).toBe('column');
        expect(frame.style.alignItems, state).toBe('stretch');
        expect(frame.children, state).toHaveLength(2);
        const [words, under] = [...frame.children] as [HTMLElement, HTMLElement];
        // The words have the row's whole measure: the button takes no width off them.
        expect(words.contains(title), state).toBe(true);
        expect(words.contains(handle), state).toBe(true);
        if (fixture.line !== null) {
          expect(words.contains(within(frame).getByText(fixture.line)), state).toBe(true);
        }
        expect(words.contains(action), state).toBe(false);
        expect(words.style.flexBasis, state).not.toBe('0%');
        // The button under them, at the row's end, 8 points down.
        expect(under.contains(action), state).toBe(true);
        expect(under.style.flexDirection, state).toBe('row');
        expect(under.style.justifyContent, state).toBe('flex-end');
        expect(under.style.marginTop, state).toBe(`${String(space.x2)}px`);
        // A link still never holds its button.
        if (fixture.href !== null) {
          expect(row.contains(action), state).toBe(false);
        }
        // Neither the name nor the handle is held to a number of lines or cut with an ellipsis.
        for (const text of [title, handle]) {
          const drawn = window.getComputedStyle(text);
          expect(drawn.textOverflow, state).not.toBe('ellipsis');
          expect(drawn.whiteSpace, state).not.toBe('nowrap');
          expect(drawn.webkitLineClamp, state).toBeFalsy();
        }
      }
      // The same phone at the size the type roles are drawn at keeps the button beside the words,
      // and cuts the handle at one line.
      const beside = (frame: HTMLElement, fixture: PersonRowProps): void => {
        const action = within(frame).getByTestId(actionId(fixture));
        expect(frame.style.flexDirection, fixture.testID).toBe('row');
        expect(frame.style.alignItems, fixture.testID).toBe('center');
        const tail = frame.lastElementChild as HTMLElement;
        expect(tail.contains(action), fixture.testID).toBe(true);
        expect(tail.style.marginLeft, fixture.testID).toBe(`${String(space.x3)}px`);
        expect(tail.style.marginTop, fixture.testID).toBe('');
      };
      for (const state of crowdedStates) {
        const fixture = ALL[state];
        const frame = frameOf(draw(fixture));
        beside(frame, fixture);
        const handle = within(frame).getByText(`@${fixture.handle ?? ''}`);
        expect(window.getComputedStyle(handle).textOverflow, state).toBe('ellipsis');
      }
      // A wider phone keeps the button beside the words with larger text too.
      setViewport(430, 932);
      for (const state of crowdedStates) {
        beside(frameOf(draw(ALL[state], { textScale: 1.3 })), ALL[state]);
      }
    } finally {
      restore();
    }
  });

  it('trailing order', () => {
    // A tag and no action: the tag at the right, after the words, and no chevron.
    const holder = frameOf(draw(STATES.holder));
    const party = within(holder).getByText('Independent');
    expect(precedes(within(holder).getByText('Carol Wynn'), party)).toBe(true);
    expect(precedes(within(holder).getByText('Holder since 2019'), party)).toBe(true);
    expect(chevrons(holder)).toHaveLength(0);

    // An action: the action at the right, beside the link and not inside it.
    const link = draw(STATES.withAction);
    const withAction = frameOf(link);
    const follow = within(withAction).getByTestId('gallery.person-row-with-action-follow');
    expect(link.contains(follow)).toBe(false);
    expect(precedes(link, follow)).toBe(true);
    expect(chevrons(withAction)).toHaveLength(0);

    // Both: the action keeps the right, and the tag moves in front of the line.
    const bothLink = draw(STATES.tagAndAction);
    const both = frameOf(bothLink);
    const filed = within(both).getByText('Filed');
    const line = within(both).getByText('Filed Thu, Nov 12');
    expect(precedes(within(both).getByText('Luis Marrero'), filed)).toBe(true);
    expect(precedes(filed, line)).toBe(true);
    expect(bothLink.contains(filed)).toBe(true);
    const action = within(both).getByTestId('gallery.person-row-tag-and-action-follow');
    expect(bothLink.contains(action)).toBe(false);
    expect(precedes(line, action)).toBe(true);
    expect(chevrons(both)).toHaveLength(0);

    // A link with neither: a chevron.
    expect(chevrons(frameOf(draw(STATES.handleOnly)))).toHaveLength(1);
    // Neither, and no link: nothing at the right.
    const plain = frameOf(draw(STATES.notALink));
    expect(chevrons(plain)).toHaveLength(0);
    expect(plain.querySelectorAll('svg')).toHaveLength(0);
  });

  it('a long line wraps and a tag never takes its width off the words, at 100% and at 130%', () => {
    // A filing's line and a status word as long as the pages print them.
    const filed: PersonRowProps = {
      ...STATES.holder,
      line: 'Filed Thu, Nov 12 · created from public filings',
      tag: { label: 'Committee registered', variant: 'outline' },
      testID: 'gallery.person-row-filed',
    };
    const rows: readonly PersonRowProps[] = [
      STATES.holder,
      STATES.withAction,
      STATES.tagAndAction,
      STATES.noPhoto,
      STATES.notALink,
      STATES.longName,
      filed,
    ];
    for (const scale of [1, 1.3]) {
      for (const fixture of rows) {
        const where = `${fixture.testID} at ${String(scale)}`;
        const frame = frameOf(draw(fixture, { textScale: scale }));
        const line = within(frame).getByText(fixture.line ?? '');
        // The line is held to no number of lines and is never cut with an ellipsis.
        const drawn = window.getComputedStyle(line);
        expect(drawn.webkitLineClamp, where).toBeFalsy();
        expect(drawn.textOverflow, where).not.toBe('ellipsis');
        expect(drawn.whiteSpace, where).not.toBe('nowrap');
        // Nothing holds the row to a height: it grows with its words.
        for (let box: HTMLElement | null = line; box !== null && box !== frame.parentElement;) {
          expect(box.style.height, where).toBe('');
          expect(box.style.maxHeight, where).toBe('');
          box = box.parentElement;
        }
        if (fixture.tag === null || fixture.action !== null) {
          continue;
        }
        // A tag at the right: the words and the tag stand in one row that wraps. The words are as
        // wide as what they print, so a tag that does not fit beside them goes under them and
        // they keep the whole measure.
        const title = within(frame).getAllByText(fixture.name ?? '')[0];
        const tag = within(frame).getByText(fixture.tag.label);
        const words = [...frame.querySelectorAll<HTMLElement>('*')].find(
          (part) =>
            title !== undefined &&
            part.contains(title) &&
            part.contains(line) &&
            !part.contains(tag),
        );
        const parts = words?.parentElement;
        expect(parts?.contains(tag), where).toBe(true);
        expect(parts?.style.flexDirection, where).toBe('row');
        expect(parts?.style.flexWrap, where).toBe('wrap');
        expect(parts?.style.minWidth, where).toBe('0px');
        expect(words?.style.flexGrow, where).toBe('1');
        expect(words?.style.flexShrink, where).toBe('1');
        expect(words?.style.flexBasis, where).not.toBe('0%');
        expect(words?.style.minWidth, where).toBe('0px');
        expect(precedes(line, tag), where).toBe(true);
      }
    }
  });

  it('not a link', () => {
    const row = draw(STATES.notALink);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(document.querySelectorAll('a, [tabindex]')).toHaveLength(0);
    expect(row.getAttribute('aria-label')).toBeNull();
    // The words are read as they are drawn.
    expect(within(row).getByText('Tasha Whitfield')).toBeDefined();
    expect(within(row).getByText('Director, Fixture Wren County Water Board')).toBeDefined();
  });

  it('the name is read with its line and tag', () => {
    let row = draw(STATES.holder);
    // The link's name holds the person's name, the line and the tag, in the order they are drawn.
    const said = row.getAttribute('aria-label') ?? '';
    expect(said).toContain('Carol Wynn');
    expect(said).toContain('Holder since 2019');
    expect(screen.getByRole('link', { name: 'Carol Wynn. Holder since 2019. Independent' })).toBe(
      row,
    );
    // A tag that shares the line is read before it, and a handle after the name.
    draw(STATES.tagAndAction);
    expect(
      screen.getByRole('link', { name: 'Luis Marrero. @luis_marrero. Filed. Filed Thu, Nov 12' }),
    ).toBeTruthy();
    // A declaration's status is heard on the link.
    draw(STATES.noPhoto);
    expect(
      screen.getByRole('link', { name: 'Tasha Whitfield. Says she is running. Not verified' }),
    ).toBeTruthy();
    draw(STATES.withAction);
    expect(
      screen.getByRole('link', {
        name: 'Dana Okafor. @dana_okafor. Running for Fixture Alder City Council',
      }),
    ).toBeTruthy();
    draw(STATES.handleOnly);
    expect(screen.getByRole('link', { name: '@dana_okafor' })).toBeTruthy();
    row = draw(STATES.holder);
    // The tag's word is in the row, as text and in sentence case, and hidden from nobody.
    const tag = within(row).getByText('Independent');
    expect(tag.closest('[aria-hidden="true"]')).toBeNull();
    expect(row.textContent).toContain('Carol Wynn');
    expect(row.textContent).toContain('Holder since 2019');
    expect(row.textContent).toContain('Independent');

    // A row that is no link is read as it is drawn: the name, the line and the tag.
    const plain = draw({ ...STATES.holder, href: null });
    expect(plain.getAttribute('aria-label')).toBeNull();
    expect(plain.textContent).toContain('Carol Wynn');
    expect(plain.textContent).toContain('Holder since 2019');
    expect(plain.textContent).toContain('Independent');
  });

  it("the page's text keeps a space between the parts the name lists", () => {
    // Each part stands in a box of its own; a word space keeps the last word of one off the first
    // of the next, so the printed text reads as the link's name does.
    const words = (row: HTMLElement): string => row.textContent.replace(/\s+/g, ' ').trim();
    expect(words(draw(STATES.tagAndAction))).toContain(
      'Luis Marrero @luis_marrero Filed Filed Thu, Nov 12',
    );
    expect(words(draw(STATES.withAction))).toContain(
      'Dana Okafor @dana_okafor Running for Fixture Alder City Council',
    );
  });

  it('an account row', () => {
    const row = draw(STATES.account);
    // One link to the account's page, named with the name and the handle as it is written.
    expect(row.tagName).toBe('A');
    expect(row.getAttribute('href')).toBe('/u/renee.castillo');
    expect(screen.getByRole('link', { name: 'Renee Castillo. @renee.castillo' })).toBe(row);
    const frame = frameOf(row);
    const name = within(frame).getByText('Renee Castillo');
    const handle = within(frame).getByText('@renee.castillo');
    expect(name.style.fontFamily).toBe(typography.label.style.fontFamily);
    expect(handle.style.fontFamily).toBe(typography.meta.style.fontFamily);
    expect(precedes(name, handle)).toBe(true);
    // The follow button is a target of its own, beside the link and never inside it.
    const follow = within(frame).getByRole('button', { name: 'Follow Renee Castillo' });
    expect(follow.getAttribute('data-testid')).toBe('gallery.person-row-account-follow');
    expect(row.contains(follow)).toBe(false);
    expect(follow.closest('a')).toBeNull();
    expect(chevrons(frame)).toHaveLength(0);

    // Pressing it toggles and does not follow the row's link.
    const onToggle = vi.fn();
    const pressable = draw({
      ...STATES.account,
      action: (
        <FollowButton
          following={false}
          onToggle={onToggle}
          size="sm"
          subject="Renee Castillo"
          itemKey="probe-person"
          testID="probe.follow"
        />
      ),
    });
    const followed = vi.fn();
    pressable.addEventListener('click', followed);
    fireEvent.click(screen.getByTestId('probe.follow'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(followed).not.toHaveBeenCalled();

    // Following: the same row, and the button says so.
    const following = frameOf(draw(STATES.accountFollowing));
    expect(within(following).getByRole('button').getAttribute('aria-pressed')).toBe('true');
    // A line under the name is read with it.
    draw(STATES.accountWithLine);
    expect(
      screen.getByRole('link', { name: 'Renee Castillo. @renee.castillo. Follows you' }),
    ).toBeTruthy();
    // The longest handle is cut short on the name's line, and the name is never lost to it.
    const long = frameOf(draw(STATES.accountLongHandle));
    const longHandle = within(long).getByText('@riverbend_waterboard');
    expect(window.getComputedStyle(longHandle).textOverflow).toBe('ellipsis');
    expect(within(long).getByText(STATES.accountLongHandle.name)).toBeDefined();
  });

  it('handle only', () => {
    const row = draw(STATES.accountHandleOnly);
    const frame = frameOf(row);
    // The handle, as it is written, is the title: once, in the label face.
    const titles = within(frame).getAllByText('@renee.castillo');
    expect(titles).toHaveLength(1);
    expect(titles[0]?.style.fontFamily).toBe(typography.label.style.fontFamily);
    expect(within(frame).queryByText('renee.castillo')).toBeNull();
    expect(row.getAttribute('aria-label')).toBe('@renee.castillo');
  });

  it('blocked is not a link', () => {
    const onUnblock = vi.fn();
    const row = draw({
      ...STATES.accountBlocked,
      action: (
        <Button
          variant="secondary"
          size="sm"
          label="Unblock"
          onPress={onUnblock}
          testID="probe.unblock"
        />
      ),
    });
    // A blocked account's page cannot be opened: no link anywhere in the row.
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(document.querySelectorAll('a')).toHaveLength(0);
    expect(within(row).getByText('Renee Castillo')).toBeDefined();
    expect(within(row).getByText('@renee.castillo')).toBeDefined();
    // The one button undoes the block.
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    fireEvent.click(screen.getByTestId('probe.unblock'));
    expect(onUnblock).toHaveBeenCalledTimes(1);
    // The fixture draws the same row.
    draw(STATES.accountBlocked);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Unblock' })).toBeDefined();
  });
});

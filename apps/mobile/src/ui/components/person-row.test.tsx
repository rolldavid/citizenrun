import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';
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
  'partyTag',
  'nonpartisan',
  'duty',
  'partyUnknown',
  'partyConflict',
  'fusion',
  'statusAndParty',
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

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** The pill a tag's word stands in. */
function pillOf(word: HTMLElement): HTMLElement {
  const pill = word.closest<HTMLElement>('[style*="border-radius: 9999px"]');
  if (pill === null) {
    throw new Error('the word stands in no tag');
  }
  return pill;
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
  // One theme and one text size a case: nineteen rows four times over is a long case on a slow machine.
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

  it('the fixtures hold the nineteen states', () => {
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
    // The party states: one word a tag, the status before the party, and a note only where sources differ.
    expect(STATES.partyTag.tags).toEqual([{ text: 'Democratic', variant: 'neutral' }]);
    expect(STATES.nonpartisan.tags).toEqual([{ text: 'Nonpartisan', variant: 'neutral' }]);
    expect(STATES.partyUnknown.tags).toEqual([{ text: 'Party not known yet', variant: 'unknown' }]);
    expect(STATES.partyConflict.tags.map((tag) => tag.text)).toEqual(['Democratic', 'Independent']);
    expect(STATES.partyConflict.note).toBe('Sources differ on party.');
    expect(STATES.fusion.tags).toEqual([
      { text: 'Democratic, Working families', variant: 'neutral' },
    ]);
    expect(STATES.statusAndParty.tags).toEqual([
      { text: 'Filed', variant: 'solid' },
      { text: 'Republican', variant: 'neutral' },
    ]);
    for (const state of [
      'partyTag',
      'nonpartisan',
      'partyUnknown',
      'fusion',
      'statusAndParty',
    ] as const) {
      expect('note' in STATES[state], state).toBe(false);
    }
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
    const named = frameOf(draw({ ...STATES.withAction, action: null }));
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
      // A phone at the text size the type roles are drawn at, and no button: the handle takes the
      // room the name leaves on its line and is cut there.
      setViewport(390, 844);
      const plainAccount = { ...STATES.account, action: null };
      const [atRest, restLine] = titleLine(draw(plainAccount), '@renee.castillo');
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
      const [rest, restWide] = titleLine(draw(plainAccount), '@renee.castillo');
      expect(rest.style.flexBasis).toBe('0%');
      expect(['', 'nowrap']).toContain(restWide.style.flexWrap);
    } finally {
      restore();
    }
  });

  it('beside an action the name and the handle are two lines, each cut at its end', () => {
    const restore = viewportNow();
    /** How a text is cut: at one line, at a number of lines, or not at all. */
    const cutOf = (text: HTMLElement): string => {
      const drawn = window.getComputedStyle(text);
      if (drawn.whiteSpace === 'nowrap') return 'one';
      return text.style.webkitLineClamp === '' ? 'whole' : text.style.webkitLineClamp;
    };
    const states = ['account', 'accountFollowing', 'accountLongHandle', 'accountBlocked'] as const;
    try {
      for (const width of [360, 430, 1440]) {
        setViewport(width, 900);
        for (const state of states) {
          const fixture = ALL[state];
          const where = `${state} ${String(width)}`;
          const row = draw(fixture);
          const frame = frameOf(row);
          const name = within(frame).getByText(fixture.name ?? '');
          const handle = within(frame).getByText(`@${fixture.handle ?? ''}`);
          const button = within(frame).getByRole('button');
          // The handle stands under the name, in the column of words.
          expect(handle.parentElement, where).toBe(name.parentElement);
          expect(precedes(name, handle), where).toBe(true);
          expect(handle.style.fontFamily, where).toBe(typography.meta.style.fontFamily);
          expect(cutOf(name), where).toBe('one');
          expect(cutOf(handle), where).toBe('one');
          // The button is beside them, in the middle of the row, and never goes to a line of its own.
          expect(frame.style.flexDirection, where).toBe('row');
          expect(frame.style.alignItems, where).toBe('center');
          expect(['', 'nowrap'], where).toContain(frame.style.flexWrap);
          expect(frame.lastElementChild?.contains(button), where).toBe(true);
          // What is cut is still said whole.
          if (fixture.href !== null) {
            expect(row.getAttribute('aria-label'), where).toBe(
              `${fixture.name ?? ''}. @${fixture.handle ?? ''}`,
            );
          }
        }
        // The handle that stands for a name is one line, and a name with no handle takes two.
        const alone = within(frameOf(draw(STATES.accountHandleOnly))).getByText('@renee.castillo');
        expect(cutOf(alone), String(width)).toBe('one');
        const person = draw({ ...STATES.account, handle: null });
        expect(cutOf(within(person).getByText('Renee Castillo')), String(width)).toBe('2');
        // A handle asked for whole is never cut, as a title or under the name.
        for (const name of [null, STATES.account.name]) {
          const whole = draw({ ...STATES.account, name, stackHandle: true });
          expect(cutOf(within(whole).getByText('@renee.castillo')), String(width)).toBe('whole');
        }
      }
      // With larger text nothing is cut and the handle follows the name on its line.
      for (const width of [360, 430, 1440]) {
        setViewport(width, 900);
        for (const state of states) {
          const fixture = ALL[state];
          const where = `${state} ${String(width)} at 1.3`;
          const frame = frameOf(draw(fixture, { textScale: 1.3 }));
          const name = within(frame).getByText(fixture.name ?? '');
          const handle = within(frame).getByText(`@${fixture.handle ?? ''}`);
          expect(handle.parentElement, where).not.toBe(name.parentElement);
          expect(cutOf(name), where).toBe('whole');
          expect(cutOf(handle), where).toBe('whole');
          expect(frame.style.flexDirection, where).toBe(width === 360 ? 'column' : 'row');
        }
      }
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
        // Beside a link it stands clear of the ring the link has with the keyboard's focus.
        expect(tail.style.marginLeft, fixture.testID).toBe(
          `${String(fixture.href === null ? space.x3 : space.x4)}px`,
        );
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

  it('a line that is to be cut stays on one line, is said whole, and wraps with larger text', () => {
    const line =
      'Running for Fixture Soil and Water Conservation District Board of Supervisors · Fixture Alder';
    const row: PersonRowProps = { ...STATES.handleOnly, name: 'Dana Okafor', line, cutLine: true };
    for (const scale of [1, 1.3]) {
      const frame = frameOf(draw(row, { textScale: scale }));
      const drawn = window.getComputedStyle(within(frame).getByText(line));
      expect(drawn.textOverflow === 'ellipsis', String(scale)).toBe(scale === 1);
      expect(screen.getByRole('link', { name: new RegExp(line, 'u') })).toBeTruthy();
    }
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
        const long = within(frame).getByText(fixture.tag.label);
        const holder = pillOf(long).parentElement;
        if (holder?.style.maxWidth === '100%') {
          // A long tag on a phone or with larger text stands under the line, in a row of its own
          // that ends at the row's measure: it reaches past nothing, and takes no width off the
          // words. The case after this one says when.
          expect(fixture.tag.label.length, where).toBeGreaterThan(18);
          expect(holder.parentElement?.style.flexWrap, where).toBe('wrap');
          expect(holder.parentElement?.contains(line), where).toBe(false);
          expect(precedes(line, long), where).toBe(true);
          expect(chevrons(frame), where).toHaveLength(0);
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

  it('a party is a word in a neutral tag, and an unknown party the dashed tag', () => {
    const restore = viewportNow();
    try {
      for (const theme of ['light', 'dark'] as const) {
        for (const [width, height] of [
          [360, 740],
          [1440, 900],
        ] as const) {
          setViewport(width, height);
          const where = `${theme} ${String(width)}`;
          // A neutral tag: the well, with the text color. No party has a color of its own.
          const fills = new Set<string>();
          for (const state of ['partyTag', 'nonpartisan', 'partyConflict', 'fusion'] as const) {
            const frame = frameOf(draw(STATES[state], { theme }));
            for (const tag of STATES[state].tags) {
              const word = within(frame).getByText(tag.text);
              const pill = pillOf(word);
              expect(pill.style.backgroundColor, `${state} ${where}`).toBe(
                written(color[theme].well),
              );
              expect(pill.style.borderStyle, `${state} ${where}`).not.toBe('dashed');
              expect(word.style.color, `${state} ${where}`).toBe(written(color[theme].text));
              expect(word.style.textTransform, `${state} ${where}`).toBe('uppercase');
              fills.add(pill.style.backgroundColor);
            }
          }
          expect(fills.size, where).toBe(1);
          // Not known yet: the dashed outline, no fill, full contrast, and said once.
          const unknown = frameOf(draw(STATES.partyUnknown, { theme }));
          const word = within(unknown).getByText('Party not known yet');
          expect(pillOf(word).style.borderStyle, where).toBe('dashed');
          expect(pillOf(word).style.backgroundColor, where).toBe('');
          expect(word.style.color, where).toBe(written(color[theme].text));
          expect(unknown.textContent.match(/not known yet/giu), where).toHaveLength(1);
          // A filing in force is the solid tag; the party beside it stays neutral.
          const both = frameOf(draw(STATES.statusAndParty, { theme }));
          expect(pillOf(within(both).getByText('Filed')).style.backgroundColor, where).toBe(
            written(color[theme].tintBlue),
          );
          expect(pillOf(within(both).getByText('Republican')).style.backgroundColor, where).toBe(
            written(color[theme].well),
          );
        }
      }
    } finally {
      restore();
    }
  });

  it('one tag is the row it was: the one-tag form and a list of one draw the same', () => {
    const restore = viewportNow();
    try {
      for (const [width, height] of [
        [360, 740],
        [1440, 900],
      ] as const) {
        setViewport(width, height);
        for (const scale of [1, 1.3]) {
          const one = frameOf(draw(STATES.holder, { textScale: scale })).outerHTML;
          const listed = frameOf(
            draw(
              {
                ...STATES.holder,
                tag: null,
                tags: [{ text: 'Independent', variant: 'neutral' }],
              },
              { textScale: scale },
            ),
          ).outerHTML;
          expect(listed, `${String(width)} at ${String(scale)}`).toBe(one);
        }
      }
      // Where both are given, the list is what is drawn.
      const both = frameOf(
        draw({ ...STATES.holder, tags: [{ text: 'Nonpartisan', variant: 'neutral' }] }),
      );
      expect(within(both).getByText('Nonpartisan')).toBeDefined();
      expect(within(both).queryByText('Independent')).toBeNull();
      // An empty list draws no tag, whatever the one-tag form holds.
      const none = frameOf(draw({ ...STATES.holder, tags: [] }));
      expect(within(none).queryByText('Independent')).toBeNull();
      expect(chevrons(none)).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it('sources that differ: both words, each its own tag, then the note', () => {
    const restore = viewportNow();
    try {
      // On a phone the two tags stand under the line, and the note under them.
      setViewport(390, 844);
      const row = draw(STATES.partyConflict);
      const frame = frameOf(row);
      const line = within(frame).getByText('Holder since 2019');
      const first = within(frame).getByText('Democratic');
      const second = within(frame).getByText('Independent');
      const note = within(frame).getByText('Sources differ on party.');
      expect(precedes(within(frame).getByText('Ben Holloway'), line)).toBe(true);
      expect(precedes(line, first)).toBe(true);
      expect(precedes(first, second)).toBe(true);
      expect(precedes(second, note)).toBe(true);
      expect(pillOf(first)).not.toBe(pillOf(second));
      // The note is one more caption line in the secondary color, and wraps.
      expect(note.style.fontFamily).toBe(typography.caption.style.fontFamily);
      expect(note.style.color).toBe(written(color.light.textSecondary));
      expect(window.getComputedStyle(note).whiteSpace).not.toBe('nowrap');
      // Read in the order drawn.
      expect(
        screen.getByRole('link', {
          name: 'Ben Holloway. Holder since 2019. Democratic. Independent. Sources differ on party',
        }),
      ).toBe(row);
      expect(row.textContent.replace(/\s+/g, ' ').trim()).toContain(
        'Ben Holloway Holder since 2019 Democratic Independent Sources differ on party.',
      );
      // A marked row takes no chevron.
      expect(chevrons(frame)).toHaveLength(0);

      // On a wide window the tags stand at the row's end, beside the words, and the note under the line.
      setViewport(1440, 900);
      const wideRow = draw(STATES.partyConflict);
      const wide = frameOf(wideRow);
      const wideNote = within(wide).getByText('Sources differ on party.');
      expect(precedes(within(wide).getByText('Holder since 2019'), wideNote)).toBe(true);
      expect(precedes(wideNote, within(wide).getByText('Democratic'))).toBe(true);
      expect(
        screen.getByRole('link', {
          name: 'Ben Holloway. Holder since 2019. Sources differ on party. Democratic. Independent',
        }),
      ).toBe(wideRow);
      // With larger text they go under the line there too.
      const large = frameOf(draw(STATES.partyConflict, { textScale: 1.3 }));
      expect(
        precedes(
          within(large).getByText('Independent'),
          within(large).getByText('Sources differ on party.'),
        ),
      ).toBe(true);
    } finally {
      restore();
    }
  });

  it('three tags wrap and none is cut', () => {
    const restore = viewportNow();
    try {
      // The narrowest phone at the largest text: a status, two parties that differ, and the note.
      setViewport(360, 740);
      const three: PersonRowProps = {
        ...STATES.statusAndParty,
        tags: [
          { text: 'Committee registered', variant: 'neutral' },
          { text: 'Democratic, Working families', variant: 'neutral' },
          { text: 'Party not known yet', variant: 'unknown' },
        ],
        note: 'Sources differ on party.',
        testID: 'gallery.person-row-three-tags',
      };
      for (const scale of [1, 1.3]) {
        const where = `at ${String(scale)}`;
        const frame = frameOf(draw(three, { textScale: scale }));
        const words = (three.tags ?? []).map((tag) => within(frame).getByText(tag.text));
        // Every word is drawn whole, in the order given, under the line.
        expect(
          words.map((word) => word.textContent),
          where,
        ).toEqual(['Committee registered', 'Democratic, Working families', 'Party not known yet']);
        const line = within(frame).getByText('Filed Thu, Nov 12');
        const [first, second, third] = words;
        if (first === undefined || second === undefined || third === undefined) {
          throw new Error('a tag is missing');
        }
        expect(precedes(line, first), where).toBe(true);
        expect(precedes(first, second), where).toBe(true);
        expect(precedes(second, third), where).toBe(true);
        // The tags stand in one row that wraps, so a tag that does not fit goes to the next line.
        const holders = words.map((word) => pillOf(word).parentElement);
        const row = holders[0]?.parentElement;
        expect(row?.style.flexDirection, where).toBe('row');
        expect(row?.style.flexWrap, where).toBe('wrap');
        expect(row?.style.gap, where).toBe(`${String(space.x2)}px`);
        for (const holder of holders) {
          expect(holder?.parentElement, where).toBe(row);
          // A tag keeps the width of its words beside another: none is squeezed to share a line.
          expect(holder?.style.flexShrink, where).toBe('0');
          expect(holder?.style.flexBasis, where).not.toBe('0%');
          expect(holder?.style.width, where).toBe('');
          expect(holder?.style.maxWidth, where).toBe('100%');
        }
        // Nothing holds the row to a height: it grows with its tags.
        for (let box: HTMLElement | null = third; box !== null && box !== frame.parentElement;) {
          expect(box.style.height, where).toBe('');
          expect(box.style.maxHeight, where).toBe('');
          box = box.parentElement;
        }
        // The words keep the whole measure: the tags take no width off them.
        expect(row?.contains(line), where).toBe(false);
        expect(precedes(third, within(frame).getByText('Sources differ on party.')), where).toBe(
          true,
        );
      }
    } finally {
      restore();
    }
  });

  it('one long tag stands under the line on a phone and with larger text, and beside the words otherwise', () => {
    const restore = viewportNow();
    try {
      /** True when the tag is in the wrapping row under the line, held to the row's measure. */
      const under = (frame: HTMLElement, word: string): boolean => {
        const holder = pillOf(within(frame).getByText(word)).parentElement;
        return (
          holder?.style.maxWidth === '100%' &&
          holder.parentElement?.style.marginTop === `${String(space.x1)}px`
        );
      };
      // Two parties in one tag are longer than a phone's row holds beside a name.
      setViewport(360, 740);
      expect(under(frameOf(draw(STATES.fusion)), 'Democratic, Working families')).toBe(true);
      expect(under(frameOf(draw(STATES.partyUnknown)), 'Party not known yet')).toBe(true);
      // A short tag stays the row's own mark, beside the words.
      expect(under(frameOf(draw(STATES.partyTag)), 'Democratic')).toBe(false);
      expect(under(frameOf(draw(STATES.partyTag, { textScale: 1.3 })), 'Democratic')).toBe(false);
      // On a wide window the long tag stands at the row's end, and under the line with larger text.
      setViewport(1440, 900);
      expect(under(frameOf(draw(STATES.fusion)), 'Democratic, Working families')).toBe(false);
      const large = draw(STATES.fusion, { textScale: 1.3 });
      expect(under(frameOf(large), 'Democratic, Working families')).toBe(true);
      // A tag is one line. The longer it is, the less it grows with larger text, so it stays whole
      // in the narrowest row: 28 characters keep the size of their role, and a short tag grows as
      // every text does.
      const eyebrow = typography.eyebrow.style.fontSize ?? 0;
      const sizeOf = (frame: HTMLElement, word: string): number =>
        parseFloat(within(frame).getByText(word).style.fontSize);
      expect(sizeOf(frameOf(large), 'Democratic, Working families')).toBeCloseTo(eyebrow);
      expect(
        sizeOf(frameOf(draw(STATES.partyUnknown, { textScale: 1.3 })), 'Party not known yet'),
      ).toBeCloseTo(eyebrow * 1.3);
      const pair = draw(
        { ...STATES.fusion, tags: [{ text: 'Democratic, Libertarian', variant: 'neutral' }] },
        { textScale: 1.3 },
      );
      expect(sizeOf(frameOf(pair), 'Democratic, Libertarian')).toBeCloseTo((eyebrow * 28) / 23);
      // One longer than any row is held to the row's measure: nothing reaches past the row card.
      const held = pillOf(
        within(frameOf(large)).getByText('Democratic, Working families'),
      ).parentElement;
      expect(held?.style.overflow).toBe('hidden');
      expect(held?.style.maxWidth).toBe('100%');
      // Read after the line either way, and the row takes no chevron.
      expect(large.getAttribute('aria-label')).toBe(
        'Luis Marrero. Filed Thu, Nov 12. Democratic, Working families',
      );
      expect(chevrons(frameOf(large))).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it('beside an action the tags go in front of the line, the status first', () => {
    const row = draw({
      ...STATES.statusAndParty,
      action: (
        <Button
          variant="secondary"
          size="sm"
          label="Follow"
          onPress={() => undefined}
          testID="gallery.person-row-status-and-party-follow"
        />
      ),
      note: 'Sources differ on party.',
    });
    const frame = frameOf(row);
    const status = within(frame).getByText('Filed');
    const party = within(frame).getByText('Republican');
    const line = within(frame).getByText('Filed Thu, Nov 12');
    expect(precedes(within(frame).getByText('Tasha Whitfield'), status)).toBe(true);
    expect(precedes(status, party)).toBe(true);
    expect(precedes(party, line)).toBe(true);
    expect(precedes(line, within(frame).getByText('Sources differ on party.'))).toBe(true);
    // The tags are in the link and the action is beside it.
    expect(row.contains(party)).toBe(true);
    expect(row.getAttribute('aria-label')).toBe(
      'Tasha Whitfield. Filed. Republican. Filed Thu, Nov 12. Sources differ on party',
    );
    expect(
      row.contains(within(frame).getByTestId('gallery.person-row-status-and-party-follow')),
    ).toBe(false);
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
    // The longest handle is cut short on its own line, and the name is never lost to it.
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

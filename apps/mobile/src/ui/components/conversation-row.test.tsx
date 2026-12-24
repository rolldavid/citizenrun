import { cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, colorAliases, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { ConversationRow } from './conversation-row';
import type { ConversationRowProps } from './conversation-row';
import { GROUND, PREVIEW, STATES } from './conversation-row.fixtures';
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

// The props each press target receives: the page does not carry a phone's selected state.
const drawn = vi.hoisted(() => {
  const state: { targets: Record<string, unknown>[] } = { targets: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    Pressable: (props: ReactNative.PressableProps): ReactElement => {
      drawn.targets.push({ ...props });
      return createElement(actual.Pressable, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'read',
  'unread',
  'muted',
  'unreadMuted',
  'ownPreview',
  'photo',
  'removed',
  'hidden',
  'requestWithLink',
  'selected',
  'selectedUnread',
  'noName',
  'longName',
  'pressed',
  'focus',
] as const;

const ALL: Readonly<Record<StateName, ConversationRowProps>> = STATES;
const PREVIEWS: Readonly<Partial<Record<StateName, InteractionPreviewState>>> = PREVIEW;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const REMOVED = 'Message removed';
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

/** Renders one row, in place of whatever was drawn before, and gives back its link. */
function draw(
  props: ConversationRowProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  drawn.targets = [];
  const row = <ConversationRow {...props} />;
  renderWithProviders(
    preview === undefined ? row : <InteractionPreview state={preview}>{row}</InteractionPreview>,
    options,
  );
  return screen.getByTestId(props.testID);
}

/** The row card: the part that carries its corner and its least height. */
function cardOf(row: HTMLElement): HTMLElement {
  const card = [...row.querySelectorAll<HTMLElement>('*')].find(
    (part) =>
      part.style.borderRadius === `${String(radius.row)}px` &&
      part.style.minHeight === `${String(size.listRowMin)}px`,
  );
  if (card === undefined) {
    throw new Error('the row draws no card');
  }
  return card;
}

/** The props of the press target drawn under a testID. */
function targetOf(testID: string): Record<string, unknown> {
  const target = drawn.targets.findLast((props) => props.testID === testID);
  if (target === undefined) {
    throw new Error(`no press target is drawn as ${testID}`);
  }
  return target;
}

/**
 * The name a row says: the words it shows, in the order it draws them, and that it is muted or
 * unread.
 */
function nameOf(fixture: ConversationRowProps): string {
  const handle = `@${fixture.person.handle}`;
  const who = fixture.person.name === null ? handle : `${fixture.person.name}. ${handle}`;
  const what = fixture.preview ?? REMOVED;
  const shown = `${who}. ${fixture.ageLabel}. ${what}`;
  const said = fixture.muted === true ? `${shown}. Muted` : shown;
  return fixture.unread ? `Unread. ${said}` : said;
}

/** The words of a text, lower case, one space apart: what a name and a row are compared by. */
function wordsOf(text: string): string {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
    .join(' ');
}

/**
 * The text a row holds inside its link, as the page reads it: each piece in order with nothing put
 * between two of them, so a word that runs into the next part's first word shows as one word.
 */
function shownIn(row: HTMLElement): string {
  return row.textContent;
}

describe('ConversationRow', () => {
  it.each([
    ['renders every state', 'light', 1],
    ['renders every state in the dark at large text', 'dark', 1.3],
  ] as const)('%s', (_case, theme, scale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const selected = fixture.selected === true;
      const row = draw(fixture, { theme, textScale: scale }, PREVIEWS[state]);
      const card = cardOf(row);
      const name = `${state} ${theme} ${String(scale)}`;
      const quiet = written(color[theme].textSecondary);
      const strong = written(selected ? color[theme].onTintBlue : color[theme].text);
      // A row card: a raised surface with the row's corner, its padding and its least height. The
      // open thread's row lies flat.
      expect(card.style.flexDirection, name).toBe('row');
      expect(card.style.paddingLeft, name).toBe(`${String(space.rowPadding)}px`);
      expect(card.style.paddingTop, name).toBe(`${String(space.x2)}px`);
      expect(card.style.boxShadow !== '', name).toBe(!selected);
      expect(card.style.height, name).toBe('');
      expect(card.style.backgroundColor, name).toBe(
        written(
          selected
            ? color[theme].tintBlue
            : state === 'pressed'
              ? color[theme][colorAliases.pressedBg]
              : color[theme].surface,
        ),
      );
      // The name in label, or the handle alone; the handle after a name in meta, quiet.
      const handle = within(card).getByText(`@${fixture.person.handle}`);
      if (fixture.person.name === null) {
        expect(handle.style.fontFamily, name).toBe(typography.label.style.fontFamily);
        expect(handle.style.color, name).toBe(strong);
      } else {
        const person = within(card).getByText(fixture.person.name);
        expect(person.style.fontFamily, name).toBe(typography.label.style.fontFamily);
        expect(person.style.color, name).toBe(strong);
        expect(handle.style.fontFamily, name).toBe(typography.meta.style.fontFamily);
        expect(handle.style.color, name).toBe(quiet);
      }
      // The age in caption, quiet.
      const age = within(card).getByText(fixture.ageLabel);
      expect(age.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
      expect(age.style.color, name).toBe(quiet);
      // One line of the last message in caption: at full contrast while unread, quiet when read.
      const preview = screen.getByTestId(`${fixture.testID}-preview`);
      expect(preview.textContent, name).toBe(fixture.preview ?? REMOVED);
      expect(preview.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
      expect(preview.style.color, name).toBe(
        fixture.unread || selected ? written(color[theme].text) : quiet,
      );
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the fifteen states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.conversation-row-${kebab(state)}`);
    }
    expect(STATES.ownPreview.preview).toBe('You: Thanks. I will go to the clerk on Monday.');
    expect(STATES.photo.preview).toBe('Photo');
    expect(STATES.removed.preview).toBeNull();
    expect(STATES.hidden.preview).toBe('Hidden message');
    expect(STATES.requestWithLink.preview).toContain('https://example.test/a');
    expect(STATES.noName.person.name).toBeNull();
    expect(STATES.longName.person.name).toHaveLength(60);
    expect(STATES.longName.person.handle).toHaveLength(30);
    expect(Array.from(STATES.longName.preview)).toHaveLength(140);
    expect(PREVIEW).toEqual({ pressed: { pressed: true }, focus: { focused: true } });
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      // One link, named with who, when and what.
      expect(row.tagName, state).toBe('A');
      expect(row.getAttribute('role'), state).toBe('link');
      expect(row.getAttribute('href'), state).toBe(fixture.href);
      expect(row.getAttribute('aria-label'), state).toBe(nameOf(fixture));
      // The name holds every word the link shows, in the order it shows them, with none between.
      expect(shownIn(row).trim(), state).not.toBe('');
      expect(wordsOf(nameOf(fixture)), state).toContain(wordsOf(shownIn(row)));
      expect(screen.getAllByRole('link'), state).toHaveLength(1);
      // The avatar adds nothing: the name is printed beside it.
      expect(document.querySelectorAll('[role="img"]'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(document.querySelectorAll('a, [role="link"], [role="button"]'), state).toHaveLength(1);
    }
  });

  it('respects reduced motion', () => {
    // Pressed under reduced motion, the row takes its pressed fill and never moves.
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      const moved = row.parentElement ?? row;
      for (const part of [moved, ...moved.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
    expect(
      cardOf(draw(STATES.read, { reducedMotion: true }, { pressed: true })).style.backgroundColor,
    ).toBe(written(color.light[colorAliases.pressedBg]));
  });

  it('removed preview', () => {
    draw(STATES.removed);
    expect(screen.getByTestId('gallery.conversation-row-removed-preview').textContent).toBe(
      REMOVED,
    );
  });

  it('unread label and dot', () => {
    for (const theme of ['light', 'dark'] as const) {
      const unread = draw(STATES.unread, { theme });
      expect(unread.getAttribute('aria-label')).toMatch(/^Unread\. /);
      // A round brand dot, 8 across, that no screen reader meets.
      const dot = screen.getByTestId('gallery.conversation-row-unread-dot');
      expect(dot.style.width).toBe(`${String(size.unreadDot)}px`);
      expect(dot.style.height).toBe(`${String(size.unreadDot)}px`);
      expect(dot.style.borderRadius).toBe(`${String(radius.full)}px`);
      expect(dot.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(dot.getAttribute('aria-hidden')).toBe('true');
    }
    const read = draw(STATES.read);
    expect(read.getAttribute('aria-label')).not.toMatch(/Unread/);
    expect(screen.queryByTestId('gallery.conversation-row-read-dot')).toBeNull();
  });

  it('muted', () => {
    const muted = draw(STATES.muted);
    expect(muted.getAttribute('aria-label')).toBe(
      'Dana Okafor. @dana.okafor. 3 h. Bring ID and the filing form.. Muted',
    );
    // The mute icon stands after the age, on the title line.
    const age = within(muted).getByText('3 h');
    const icon = age.parentElement?.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).not.toBeUndefined();
    // A row that is not muted draws no icon at all.
    expect(draw(STATES.read).querySelectorAll('svg')).toHaveLength(0);
    expect(draw(STATES.unreadMuted).getAttribute('aria-label')).toMatch(/^Unread\. .*\. Muted$/);
  });

  it('selected', () => {
    for (const theme of ['light', 'dark'] as const) {
      const row = draw(STATES.selectedUnread, { theme });
      // The open thread's row says so: the page marks the current item, a phone the selected state.
      expect(targetOf(STATES.selectedUnread.testID).accessibilityState).toEqual({ selected: true });
      expect(row.getAttribute('aria-current')).toBe('page');
      // The ground is the blue tint: the name in its own color, the message at full contrast.
      expect(cardOf(row).style.backgroundColor, theme).toBe(written(color[theme].tintBlue));
      const quiet = written(color[theme].textSecondary);
      expect(within(row).getByText('Dana Okafor').style.color, theme).toBe(
        written(color[theme].onTintBlue),
      );
      expect(within(row).getByText('@dana.okafor').style.color, theme).toBe(quiet);
      expect(within(row).getByText('3 h').style.color, theme).toBe(quiet);
      draw(STATES.selected, { theme });
      expect(
        screen.getByTestId('gallery.conversation-row-selected-preview').style.color,
        theme,
      ).toBe(written(color[theme].text));
      draw(STATES.selectedUnread, { theme });
      expect(
        screen.getByTestId('gallery.conversation-row-selected-unread-dot').style.backgroundColor,
        theme,
      ).toBe(written(color[theme].brand));
      // A pointer and a press leave the ground as it is.
      for (const preview of [{ hovered: true }, { pressed: true }]) {
        expect(cardOf(draw(STATES.selected, { theme }, preview)).style.backgroundColor).toBe(
          written(color[theme].tintBlue),
        );
      }
    }
    draw(STATES.read);
    expect(targetOf(STATES.read.testID).accessibilityState).toBeUndefined();
    expect(screen.getByTestId(STATES.read.testID).getAttribute('aria-current')).toBeNull();
    // At rest a row fills under a pointer.
    expect(cardOf(draw(STATES.read, {}, { hovered: true })).style.backgroundColor).toBe(
      written(color.light[colorAliases.hoverBg]),
    );
  });

  it('a link stays text', () => {
    const row = draw(STATES.requestWithLink);
    // The address is drawn as the words it is: only the row itself is a link.
    expect(within(row).getByText('The form is at https://example.test/a')).toBeDefined();
    expect(row.querySelectorAll('a, [role="link"], [href]')).toHaveLength(0);
    expect(screen.getAllByRole('link')).toEqual([row]);
  });

  it('long names', () => {
    const fixture = STATES.longName;
    const row = draw(fixture, { textScale: 1.3 });
    // The name, the handle and the preview each keep to one line and end in an ellipsis.
    for (const words of [fixture.person.name, `@${fixture.person.handle}`, fixture.preview]) {
      const line = window.getComputedStyle(within(row).getByText(words));
      expect(line.whiteSpace, words).toBe('nowrap');
      expect(line.textOverflow, words).toBe('ellipsis');
    }
    // The handle gives way before the name does, and keeps room for its start: the name says it.
    const handle = within(row).getByText(`@${fixture.person.handle}`).parentElement;
    const person = within(row).getByText(fixture.person.name).parentElement;
    expect(handle?.style.minWidth).toBe(`${String(size.target)}px`);
    expect(handle?.style.flexGrow).toBe('1');
    expect(person?.style.flexGrow).not.toBe('1');
    // Nothing holds the words to a height: the row grows with the text size.
    for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
      if (part.style.width !== '' && part.style.width === part.style.height) continue;
      expect(part.style.height, part.tagName).toBe('');
    }
  });

  it('initials stand over the target', () => {
    // An avatar that prints initials is no part of the link: the link's name holds every word in it.
    const row = draw(STATES.read);
    expect(row.textContent).not.toContain('DO');
    expect(row.parentElement?.textContent).toContain('DO');
  });
});

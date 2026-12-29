import { act, cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { elevationStyle } from '@/ui/elevation';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { SharedItemCard, SharedItemLongPressContext } from './shared-item-card';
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

// The image library draws nothing in jsdom: this stands in for its view, and says what it was given.
vi.mock('expo-image', () => ({
  Image: (props: {
    source?: { uri?: string };
    contentFit?: string;
    recyclingKey?: string;
    alt?: string;
  }): ReactElement =>
    createElement('div', {
      'data-photo': props.source?.uri,
      'data-fit': props.contentFit,
      'data-key': props.recyclingKey,
      'data-alt': props.alt,
    }),
}));

// The props each press target receives: the page does not carry a long press.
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
  'office',
  'longText',
  'unavailable',
  'notALink',
  'post',
  'postNoPhoto',
  'user',
  'insideMessage',
] as const;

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

/** The round avatar a card of a person draws over its link, beside the link in its frame. */
function avatarOver(card: HTMLElement): HTMLElement {
  const avatar = [...(card.parentElement?.querySelectorAll<HTMLElement>('*') ?? [])].find(
    (part) => part.style.borderRadius === `${String(radius.full)}px`,
  );
  if (avatar === undefined) {
    throw new Error('the card draws no avatar');
  }
  return avatar;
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

  it('the fixtures hold the eight states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.shared-item-card-${kebab(state)}`);
    }
    expect(STATES.office).toMatchObject({
      kind: 'office',
      title: 'County Treasurer',
      lines: ['Fixture Wren County, ZZ · pays $52,900 a year', 'Closes Fri, Nov 27'],
    });
    expect(STATES.unavailable).toMatchObject({
      href: null,
      unavailableText: 'No longer available.',
    });
    expect(STATES.notALink.href).toBeNull();
    expect('unavailableText' in STATES.notALink).toBe(false);
    expect(STATES.post.kind).toBe('post');
    expect(STATES.postNoPhoto.kind).toBe('post');
    expect(STATES.user).toMatchObject({ kind: 'user', title: 'Renee Castillo' });
    expect(STATES.insideMessage.lines[1]).toBe('Pays $18,400 · closes Fri, Nov 20');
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
    const second = within(box).getByText('Closes Fri, Nov 27');
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chevrons(box)).toHaveLength(1);
    // A third line is drawn and in the link's name, and never a fourth.
    const lines = ['One line', 'Two lines', 'Three lines', 'Four lines'];
    const three = draw({ ...STATES.office, lines });
    expect(within(three).getByText('Three lines')).toBeDefined();
    expect(within(three).queryByText('Four lines')).toBeNull();
    expect(three.getAttribute('aria-label')).toBe(
      'County Treasurer. One line. Two lines. Three lines',
    );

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

  it('keeps the room of a line it does not have, and says nothing in it', () => {
    const lines = STATES.office.lines.slice(0, 1);
    const captions = (props: SharedItemCardProps): (string | null)[] => {
      const card = draw(props);
      const line = within(card).getByText(lines[0] ?? '');
      const parts = Array.from(line.parentElement?.children ?? [], (each) => each.textContent);
      // The space that parts two lines in a copied text is no line.
      return parts.filter((text) => text !== ' ');
    };
    const whole = captions(STATES.office);
    const kept = captions({ ...STATES.office, lines, roomFor: 2 });
    expect(kept).toHaveLength(whole.length);
    expect(kept.at(-1)).toBe('\u00a0');
    expect(draw({ ...STATES.office, lines, roomFor: 2 }).getAttribute('aria-label')).toBe(
      `County Treasurer. ${lines[0] ?? ''}`,
    );
    // In a message there is no such room.
    expect(captions({ ...STATES.office, lines })).toHaveLength(whole.length - 1);
  });

  it('post with thumb', async () => {
    const card = draw(STATES.post);
    const box = boxOf(card);
    // The square crop of the post's first photo leads: 48 across, square corners, cut to fill.
    const photo = await screen.findByText(
      (_text, element) => element?.getAttribute('data-photo') !== null && element !== null,
    );
    expect(photo.getAttribute('data-photo')).toMatch(/^data:image\/png;base64,/);
    expect(photo.getAttribute('data-fit')).toBe('cover');
    expect(photo.getAttribute('data-key')).toBe('fixture-shared-post-photo');
    expect(photo.getAttribute('data-alt')).toBe('Photo from Dana Okafor');
    const thumb = photo.parentElement;
    expect(thumb?.style.width).toBe(`${String(size.officeTile.lg)}px`);
    expect(thumb?.style.height).toBe(`${String(size.officeTile.lg)}px`);
    expect(thumb?.style.borderRadius).toBe(`${String(radius.none)}px`);
    // Until it loads the square is the well: this photo carries no color of its own.
    expect(thumb?.style.backgroundColor).toBe(written(color.light.well));
    expect(thumb?.textContent).toBe('');
    expect(box.contains(photo)).toBe(true);
    // Then the author as the title, one line of the post, and the chevron of a link.
    expect(within(box).getByText('Dana Okafor').style.fontFamily).toBe(
      typography.label.style.fontFamily,
    );
    expect(
      within(box).getByText('Mill Road again tomorrow if anyone wants to come.'),
    ).toBeDefined();
    expect(card.getAttribute('href')).toBe('/p/fixture-post-mill-road');
    expect(chevrons(box)).toHaveLength(1);

    // A post with no photo leads with its author's avatar, round and 48 across.
    const plain = draw(STATES.postNoPhoto);
    expect(boxOf(plain).querySelector('[data-photo]')).toBeNull();
    expect(avatarOver(plain).style.width).toBe(`${String(size.avatar.md)}px`);
  });

  it("cuts a post's caption at two lines and no other line", () => {
    const caption = "A caption of a person's own words, as long as they wrote it.";
    const post = draw({ ...STATES.post, lines: [caption] });
    expect(within(post).getByText(caption).style.cssText).toContain('line-clamp: 2');
    // An office's lines are facts: they wrap and nothing is cut.
    for (const line of STATES.office.lines) {
      expect(within(draw(STATES.office)).getByText(line).style.cssText).not.toContain('line-clamp');
    }
  });

  it('user', () => {
    const card = draw(STATES.user);
    const box = boxOf(card);
    expect(card.getAttribute('role')).toBe('link');
    expect(card.getAttribute('href')).toBe('/u/renee.castillo');
    expect(card.getAttribute('aria-label')).toBe('Renee Castillo. @renee.castillo');
    // A round avatar leads; the name is the title and the handle the one line under it.
    const avatar = avatarOver(card);
    expect(avatar.style.width).toBe(`${String(size.avatar.md)}px`);
    expect(avatar.style.height).toBe(`${String(size.avatar.md)}px`);
    expect(within(box).getByText('Renee Castillo').style.fontFamily).toBe(
      typography.label.style.fontFamily,
    );
    expect(within(box).getByText('@renee.castillo').style.color).toBe(
      written(color.light.textSecondary),
    );
    // The avatar prints initials, so it stands over the link and not in it: the link keeps its
    // room, and its name holds every word it shows.
    expect(avatar.textContent).toBe('RC');
    expect(card.contains(avatar)).toBe(false);
    expect(within(card).queryByText('RC')).toBeNull();
    const over = avatar.closest<HTMLElement>('[aria-hidden="true"][style*="position: absolute"]');
    expect(over?.style.left).toBe(`${String(space.x3)}px`);
    expect(over?.parentElement).toBe(card.parentElement);
    const room = box.firstElementChild;
    expect(room instanceof HTMLElement && room.style.width).toBe(`${String(size.avatar.md)}px`);
    expect(room?.textContent).toBe('');
    expect(chevrons(box)).toHaveLength(1);
  });

  it('a long press where its holder has one', () => {
    const onLongPress = vi.fn();
    const target = (): Record<string, unknown> | undefined =>
      drawn.targets.findLast((props) => props.testID === STATES.office.testID);
    cleanup();
    drawn.targets = [];
    renderWithProviders(
      <SharedItemLongPressContext.Provider value={onLongPress}>
        <SharedItemCard {...STATES.office} />
      </SharedItemLongPressContext.Provider>,
    );
    // The press target hands its handler the event of the long press: the holder is given none.
    const longPress = target()?.onLongPress;
    if (typeof longPress !== 'function') {
      throw new Error('the card takes no long press');
    }
    act(() => {
      longPress({ nativeEvent: { pageX: 1, pageY: 1 } });
    });
    expect(onLongPress.mock.calls).toEqual([[]]);
    // Anywhere else a long press is no gesture of the card's.
    drawn.targets = [];
    draw(STATES.office);
    expect(target()?.onLongPress).toBeUndefined();
  });

  it('unavailable draws only the sentence and is not a link', () => {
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

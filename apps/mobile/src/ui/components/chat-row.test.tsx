import { cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, colorAliases, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { ChatRow } from './chat-row';
import type { ChatRowProps } from './chat-row';
import { PREVIEW, STATES } from './chat-row.fixtures';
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

const ALL: Readonly<Record<StateName, ChatRowProps>> = STATES;
const STATE_NAMES = Object.keys(STATES) as StateName[];
const PREVIEWS: Readonly<Partial<Record<StateName, InteractionPreviewState>>> = PREVIEW;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one row, in place of whatever was drawn before, and gives back its link. */
function draw(
  props: ChatRowProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  drawn.targets = [];
  const row = <ChatRow {...props} />;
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
  if (card === undefined) throw new Error('the row draws no card');
  return card;
}

/** The name a row says: the words it shows, in the order it draws them, then muted or unread. */
function nameOf({ detail, time, title, preview, muted, unread }: ChatRowProps): string {
  const said = [detail, time, title, preview, ...(muted === null ? [] : [muted])].join('. ');
  return unread ? `Unread. ${said}` : said;
}

/** The words of a text, lower case, one space apart: what a name and a row are compared by. */
function wordsOf(text: string): string {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
    .join(' ');
}

describe('ChatRow', () => {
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
      const quiet = written(color[theme].textSecondary);
      expect(card.style.paddingLeft, state).toBe(`${String(space.rowPadding)}px`);
      expect(card.style.boxShadow !== '', state).toBe(!selected);
      expect(card.style.height, state).toBe('');
      expect(card.style.backgroundColor, state).toBe(
        written(
          selected
            ? color[theme].tintBlue
            : state === 'pressed'
              ? color[theme][colorAliases.pressedBg]
              : color[theme].surface,
        ),
      );
      const title = within(card).getByText(fixture.title);
      expect(title.style.fontFamily, state).toBe(typography.label.style.fontFamily);
      expect(title.style.color, state).toBe(
        written(selected ? color[theme].onTintBlue : color[theme].text),
      );
      expect(within(card).getByText(fixture.detail).style.color, state).toBe(quiet);
      expect(within(card).getByText(fixture.time).style.color, state).toBe(quiet);
      // One line of the last message: at full contrast while unread, quiet when read.
      const preview = screen.getByTestId(`${fixture.testID}-preview`);
      expect(preview.textContent, state).toBe(fixture.preview);
      expect(preview.style.color, state).toBe(
        fixture.unread || selected ? written(color[theme].text) : quiet,
      );
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('is one link that says every word it shows, in their order', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('role'), state).toBe('link');
      expect(row.getAttribute('href'), state).toBe(fixture.href);
      expect(row.getAttribute('aria-label'), state).toBe(nameOf(fixture));
      expect(wordsOf(nameOf(fixture)), state).toContain(wordsOf(row.textContent));
      expect(document.querySelectorAll('a, [role="link"], [role="button"]'), state).toHaveLength(1);
      // The picture adds nothing: the name stands beside it.
      expect(document.querySelectorAll('[role="img"]'), state).toHaveLength(0);
    }
  });

  it('tells the kinds apart by their pictures', () => {
    const cornerOf = (letters: string, props: ChatRowProps): string => {
      const row = draw(props);
      // The letters are for the eye: no part of the link.
      expect(row.textContent).not.toContain(letters);
      const drawnLetters = within(row.parentElement ?? row).getByText(letters);
      return drawnLetters.parentElement?.style.borderRadius ?? '';
    };
    expect(cornerOf('DO', STATES.direct)).toBe(`${String(radius.full)}px`);
    expect(cornerOf('NB', STATES.group)).toBe(`${String(radius.tile)}px`);
    // An office has its drawing, inside the link.
    expect(draw(STATES.discussion).querySelector('svg')).not.toBeNull();
  });

  it('letters lie flat, each kind on its own tint, and a person keeps the disc on the open row', () => {
    const groundOf = (letters: string, props: ChatRowProps): string => {
      const row = draw(props);
      return (
        within(row.parentElement ?? row).getByText(letters).parentElement?.style.backgroundColor ??
        ''
      );
    };
    expect(groundOf('DO', STATES.direct)).toBe(written(color.light.tintBlue));
    expect(groundOf('DO', { ...STATES.direct, selected: true })).toBe(written(color.light.surface));
    expect(groundOf('NB', STATES.group)).toBe(written(color.light.tintViolet));
  });

  it('never moves under reduced motion', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      const moved = row.parentElement ?? row;
      for (const part of [moved, ...moved.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
  });

  it('marks what is unread with a dot no screen reader meets', () => {
    draw(STATES.unread);
    const dot = screen.getByTestId(`${STATES.unread.testID}-dot`);
    expect(dot.style.width).toBe(`${String(size.unreadDot)}px`);
    expect(dot.style.backgroundColor).toBe(written(color.light.brand));
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    draw(STATES.group);
    expect(screen.queryByTestId(`${STATES.group.testID}-dot`)).toBeNull();
  });

  it('the open chat lies on the tint, under a pointer and a press too', () => {
    for (const preview of [undefined, { hovered: true }, { pressed: true }]) {
      const row = draw(STATES.selected, {}, preview);
      expect(row.getAttribute('aria-current')).toBe('page');
      expect(cardOf(row).style.backgroundColor).toBe(written(color.light.tintBlue));
    }
    // A phone hears the selected state.
    expect(drawn.targets.at(-1)?.accessibilityState).toEqual({ selected: true });
    const other = draw(STATES.discussion, {}, { hovered: true });
    expect(other.getAttribute('aria-current')).toBeNull();
    expect(cardOf(other).style.backgroundColor).toBe(written(color.light[colorAliases.hoverBg]));
  });

  it('long words are cut, but the place never in larger text, and no part holds the words to a height', () => {
    const { detail, preview } = STATES.longName;
    const isCut = (row: HTMLElement, words: string): boolean => {
      const line = window.getComputedStyle(within(row).getByText(words));
      return line.whiteSpace === 'nowrap' && line.textOverflow === 'ellipsis';
    };
    const usual = draw(STATES.longName);
    expect([detail, preview].map((words) => isCut(usual, words))).toEqual([true, true]);
    const row = draw(STATES.longName, { textScale: 1.3 });
    expect([detail, preview].map((words) => isCut(row, words))).toEqual([false, true]);
    for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
      if (part.style.width !== '' && part.style.width === part.style.height) continue;
      expect(part.style.height, part.tagName).toBe('');
    }
  });
});

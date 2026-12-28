import { cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size, space } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { Avatar } from './avatar';
import { Button } from './button';
import { IconButton } from './icon-button';
import { IssueTile } from './issue-tile';
import { ListRow } from './list-row';
import type { ListRowProps } from './list-row';
import { GROUND, PREVIEW, STATES } from './list-row.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { Tag } from './tag';
import { Text } from './text';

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

// The props each native Text receives: the web writes a one-line limit as a class, not as a style.
const texts = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    Text: (props: ReactNative.TextProps): ReactElement => {
      texts.props.push({ ...props });
      return createElement(actual.Text, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'chevron',
  'value',
  'count',
  'action',
  'hrefWithAction',
  'avatarLeading',
  'iconLeading',
  'issueLeading',
  'subtitle',
  'longTitle',
  'unread',
  'compact',
  'noDivider',
  'destructive',
  'chevronHovered',
  'chevronPressed',
  'chevronFocused',
  'floating',
  'floatingAction',
  'floatingHovered',
  'floatingPressed',
] as const;

const ALL: Readonly<Record<StateName, ListRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.list-row';
const EDIT = 'probe.list-row-edit';
const CHEVRON = 'M9.500 5l7 7-7 7';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one state of the fixtures, inside its preview when it has one. */
function drawState(
  state: StateName,
  options: RenderWithProvidersOptions = {},
  preview: InteractionPreviewState | undefined = PREVIEW[state],
): HTMLElement {
  cleanup();
  const element = <ListRow {...ALL[state]} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(ALL[state].testID);
}

/** Renders one row under the probe id. */
function draw(
  given: Partial<ListRowProps> = {},
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  renderWithProviders(<ListRow title="Notifications" testID={PROBE} {...given} />, options);
  return screen.getByTestId(PROBE);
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

/** The frame of a row: the line that holds its minimum height and the rule under it. */
function frameOf(row: HTMLElement): HTMLElement {
  const frame = [row, ...row.querySelectorAll<HTMLElement>('*')]
    .concat(row.parentElement?.parentElement ?? [])
    .find((part) => part.style.paddingTop === '8px' && part.style.minHeight !== '');
  if (frame === undefined) {
    throw new Error('the row draws no frame');
  }
  return frame;
}

/** The words of a text, without case or punctuation: how a name and what a target prints compare. */
function wordsOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The words a target prints, part by part in the order of the page. */
function printedIn(target: HTMLElement): string {
  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  while (walker.nextNode() !== null) {
    parts.push(walker.currentNode.nodeValue ?? '');
  }
  return wordsOf(parts.join(' '));
}

/** What is drawn over a target: the box, out of the row's layout, that holds the given part. */
function overOf(part: HTMLElement): HTMLElement {
  let box: HTMLElement | null = part;
  while (box !== null && !(box.style.top === '0px' && box.style.bottom === '0px')) {
    box = box.parentElement;
  }
  if (box === null || box.style.position !== 'absolute') {
    throw new Error('the part is drawn in the row, not over it');
  }
  return box;
}

/** The boxes of a small avatar's size inside an element: an avatar's disc, or its empty room. */
function smallAvatars(inside: Element): HTMLElement[] {
  const side = `${String(size.avatar.sm)}px`;
  return [...inside.querySelectorAll<HTMLElement>('*')].filter(
    (part) => part.style.width === side && part.style.height === side,
  );
}

/** The small button a row carries as its action. */
function edit(onPress: () => void): NonNullable<ListRowProps['trailing']> {
  return {
    kind: 'action',
    node: <Button variant="secondary" size="sm" label="Edit" testID={EDIT} onPress={onPress} />,
  };
}

describe('ListRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    // The narrowest phone.
    const restore = viewportNow();
    setViewport(360, 740);
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const row = drawState(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          const frame = frameOf(row);
          // At least 56 points, or 44 when compact, with 8 above and below.
          expect(frame.style.minHeight, name).toBe(fixture.size === 'compact' ? '44px' : '56px');
          expect(frame.style.paddingBottom, name).toBe('8px');
          // One line of parts, but for a row with a button at 130% in this narrow window: its
          // button stands under the words. Every action of the fixtures is a button.
          const under = scale > 1 && fixture.trailing?.kind === 'action';
          expect(frame.style.flexDirection, name).toBe(under ? 'column' : 'row');
          expect(frame.style.alignItems, name).toBe(under ? 'stretch' : 'center');
          // No line under a row, whatever the caller asks: a surface groups rows, and space parts them.
          expect(frame.style.borderBottomWidth, name).toBe('');
          expect(frame.style.borderWidth, name).toBe('');
          if (fixture.form === 'floating') {
            // A row card: a raised surface at the row radius, with the row padding at its sides.
            expect(frame.style.borderRadius, name).toBe(`${String(radius.row)}px`);
            expect(frame.style.boxShadow, name).toBe(drawnShadow(theme, 'raised'));
            expect(frame.style.paddingLeft, name).toBe(`${String(space.rowPadding)}px`);
            expect(frame.style.paddingRight, name).toBe(`${String(space.rowPadding)}px`);
          } else {
            expect(frame.style.boxShadow, name).toBe('');
            expect(frame.style.paddingLeft, name).toBe('');
          }
          // The title: the label role, in the danger color on a destructive row.
          const title = screen.getByText(fixture.title);
          expect(parseFloat(title.style.fontSize), name).toBeCloseTo(14 * scale);
          expect(title.style.color, name).toBe(
            written(fixture.destructive === true ? color[theme].danger : color[theme].text),
          );
          // A subtitle in words: one caption line in the secondary color.
          if (typeof fixture.subtitle === 'string') {
            const subtitle = screen.getByText(fixture.subtitle);
            expect(parseFloat(subtitle.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(subtitle.style.color, name).toBe(written(color[theme].textSecondary));
          }
        }
      }
    }
    restore();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the twenty-one states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.list-row-${kebab(state)}`);
    }
    expect(PREVIEW).toEqual({
      chevronHovered: { hovered: true },
      chevronPressed: { pressed: true },
      chevronFocused: { focused: true },
      floatingHovered: { hovered: true },
      floatingPressed: { pressed: true },
    });
    expect(GROUND).toEqual({});
  });

  it('a row card fills itself under a pointer and while pressed, and moves when pressed', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(frameOf(drawState('floating', { theme })).style.backgroundColor, theme).toBe(
        written(color[theme].surface),
      );
      expect(frameOf(drawState('floatingAction', { theme })).style.backgroundColor, theme).toBe(
        written(color[theme].surface),
      );
      expect(frameOf(drawState('floatingHovered', { theme })).style.backgroundColor, theme).toBe(
        written(color[theme].hoverBg),
      );
      expect(frameOf(drawState('floatingPressed', { theme })).style.backgroundColor, theme).toBe(
        written(color[theme].pressedBg),
      );
    }
    // The press moves the whole card; under reduced motion it only fills.
    const pressed = drawState('floatingPressed');
    expect(pressed.querySelector<HTMLElement>('[style*="transform"]')?.style.transform).toBe(
      'scale(0.96)',
    );
    const still = drawState('floatingPressed', { reducedMotion: true });
    expect(['', 'scale(1)']).toContain(
      still.querySelector<HTMLElement>('[style*="transform"]')?.style.transform ?? '',
    );
    expect(frameOf(still).style.backgroundColor).toBe(written(color.light.pressedBg));
    // A row on a surface has no ground of its own.
    expect(frameOf(drawState('chevron')).style.backgroundColor).toBe('');
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const row = drawState(state);
      const fixture = ALL[state];
      // A handle after the title on its line is read with the title.
      const titled = state === 'avatarLeading' ? `${fixture.title} @carol_wynn` : fixture.title;
      const worded =
        typeof fixture.subtitle === 'string' ? `${titled}. ${fixture.subtitle}` : titled;
      // A setting or a count at the row's end is read with it.
      const said =
        fixture.trailing?.kind === 'value'
          ? `${worded}. ${fixture.trailing.text}`
          : fixture.trailing?.kind === 'count'
            ? `${worded}. ${String(fixture.trailing.value)}`
            : worded;
      if (fixture.href !== undefined) {
        expect(screen.getByRole('link', { name: said }), state).toBe(row);
      } else if (fixture.onPress !== undefined) {
        const name = fixture.unread === true ? `Unread. ${said}` : said;
        expect(screen.getByRole('button', { name }), state).toBe(row);
        expect(screen.getAllByRole('button'), state).toHaveLength(1);
      } else {
        // A row that opens nothing has no role: its words are read as text.
        expect(row.getAttribute('role'), state).toBeNull();
        expect(row.getAttribute('aria-label'), state).toBeNull();
      }
      // The chevron, the dot and a leading icon are decoration.
      for (const icon of row.querySelectorAll('svg')) {
        expect(icon.closest('[aria-hidden="true"]'), state).not.toBeNull();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const row = drawState(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll('[role="button"], a, button')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // A row on a surface cuts to its fill and never moves, with reduced motion or without it; a row
    // card moves when pressed, and holds still under reduced motion.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        if (ALL[state].trailing?.kind === 'action') {
          continue;
        }
        const card = ALL[state].form === 'floating';
        const row = drawState(state, { reducedMotion }, { pressed: true });
        for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
          if (card && !reducedMotion) {
            expect(['', 'scale(0.96)'], state).toContain(part.style.transform);
          } else {
            expect(card ? ['', 'scale(1)'] : [''], state).toContain(part.style.transform);
          }
          expect(part.style.transition, state).toBe('');
        }
      }
    }
  });

  it('a pointer and a press fill the row, and focus rings it', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(drawState('chevronHovered', { theme }).style.backgroundColor, theme).toBe(
        written(color[theme].hoverBg),
      );
      expect(drawState('chevronPressed', { theme }).style.backgroundColor, theme).toBe(
        written(color[theme].pressedBg),
      );
    }
    expect(drawState('chevronFocused').style.outlineStyle).toBe('solid');
    const resting = drawState('chevron');
    expect(resting.style.backgroundColor).toBe('');
    expect(resting.style.outlineStyle).toBe('');
    // The fill is round and reaches a little past the words, which stay on the card's edge.
    expect(resting.style.borderRadius).toBe(`${String(radius.control)}px`);
    expect(resting.style.marginLeft).toBe(`${String(-space.x2)}px`);
    expect(resting.style.paddingLeft).toBe(`${String(space.x2)}px`);
  });

  it('the trailing element', () => {
    const chevron = drawState('chevron');
    expect(chevron.querySelector('svg path')?.getAttribute('d')).toBe(CHEVRON);
    expect(chevron.querySelector('svg')?.getAttribute('width')).toBe('20');
    expect(chevron.querySelector('svg path')?.getAttribute('stroke')).toBe(
      color.light.textSecondary,
    );
    drawState('value');
    expect(screen.getByText('System').style.color).toBe(written(color.light.textSecondary));
    drawState('count');
    expect(screen.getByText('128').style.fontVariantNumeric).toBe('tabular-nums');
    // The dot of an unread row: 8 points, round, in brand, before the trailing element.
    const unread = drawState('unread');
    const dot = [...unread.querySelectorAll<HTMLElement>('*')].find(
      (part) => part.style.width === '8px' && part.style.height === '8px',
    );
    expect(dot?.style.borderRadius).toBe('9999px');
    expect(dot?.style.backgroundColor).toBe(written(color.light.brand));
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
    expect(dot?.nextElementSibling?.querySelector('svg path')?.getAttribute('d')).toBe(CHEVRON);
    expect(dot?.parentElement?.style.columnGap).toBe('8px');
    expect(dot?.parentElement?.style.marginLeft).toBe('12px');
  });

  it('a tag stands in the row of the words, which wraps, and every other trailing element in the tail', () => {
    const row = draw({
      subtitle: 'Holder since 2019',
      trailing: { kind: 'tag', node: <Tag label="Independent" variant="outline" /> },
    });
    const title = screen.getByText('Notifications');
    const line = screen.getByText('Holder since 2019');
    const tag = screen.getByText('Independent');
    // The words: the innermost box that holds the title and the line. The tag stands beside it.
    const inner = [...row.querySelectorAll<HTMLElement>('*')]
      .filter((part) => part.contains(title) && part.contains(line))
      .at(-1);
    const parts = inner?.parentElement;
    expect(inner?.contains(tag)).toBe(false);
    expect(parts?.contains(tag)).toBe(true);
    // One row that wraps, 12 points between the words and a tag beside them, 4 over a tag under.
    expect(parts?.style.flexDirection).toBe('row');
    expect(parts?.style.flexWrap).toBe('wrap');
    expect(parts?.style.alignItems).toBe('center');
    expect(parts?.style.columnGap).toBe(`${String(space.x3)}px`);
    expect(parts?.style.rowGap).toBe(`${String(space.x1)}px`);
    expect(parts?.style.flexGrow).toBe('1');
    expect(parts?.style.minWidth).toBe('0px');
    // The words are as wide as what they print and give way, so the tag goes under words too
    // wide to share the row and never takes its width off them.
    expect(inner?.style.flexGrow).toBe('1');
    expect(inner?.style.flexShrink).toBe('1');
    expect(inner?.style.flexBasis).not.toBe('0%');
    expect(inner?.style.minWidth).toBe('0px');
    // No tail is left: the tag is not drawn twice.
    expect(screen.getAllByText('Independent')).toHaveLength(1);
    expect(parts?.nextElementSibling).toBeNull();

    // A chevron keeps the tail, and the words take what it leaves.
    const chevron = drawState('chevron');
    const plain = [...chevron.querySelectorAll<HTMLElement>('*')].find(
      (part) =>
        part.style.minWidth === '0px' && part.contains(screen.getByText(STATES.chevron.title)),
    );
    expect(plain?.style.flexBasis).toBe('0%');
    expect(plain?.style.flexWrap).toBe('');
    expect((plain?.nextElementSibling as HTMLElement).style.marginLeft).toBe('12px');
  });

  it('the leading element stands 12 points before the words', () => {
    for (const state of ['avatarLeading', 'iconLeading', 'issueLeading'] as const) {
      const row = drawState(state);
      const title = screen.getByText(ALL[state].title);
      const words = [...row.querySelectorAll<HTMLElement>('*')].find(
        (part) => part.style.minWidth === '0px' && part.contains(title),
      );
      expect(words?.style.flexGrow, state).toBe('1');
      expect(words?.previousElementSibling, state).not.toBeNull();
      expect((words?.previousElementSibling as HTMLElement).style.marginRight, state).toBe('12px');
    }
    // A handle after the name stands on the name's line.
    drawState('avatarLeading');
    const handle = screen.getByText('@carol_wynn');
    expect(handle.parentElement?.style.flexDirection).toBe('row');
    expect(handle.parentElement?.style.alignItems).toBe('baseline');
    // A space stands between the two, so the line's text reads as the row's name does.
    expect(handle.parentElement?.textContent).toBe('Carol Wynn @carol_wynn');
  });

  it('the avatarLeading state has the name of all it prints and the role button', () => {
    const row = drawState('avatarLeading');
    expect(row.getAttribute('role')).toBe('button');
    // The handle after the name is on the row, so it is in the name (WCAG 2.5.3).
    expect(row.getAttribute('aria-label')).toBe('Carol Wynn @carol_wynn. Wren County Treasurer');
    // What stands after the title and is not plain words is left to say itself.
    const mixed = draw({
      ...STATES.avatarLeading,
      testID: PROBE,
      titleSuffix: <Tag label="Filed" variant="solid" />,
    });
    expect(mixed.getAttribute('aria-label')).toBe('Carol Wynn. Wren County Treasurer');
  });

  it('a long title takes two lines and a subtitle one', () => {
    texts.props = [];
    drawState('longTitle');
    const lines = (words: string): unknown =>
      texts.props.find((props) => props['children'] === words)?.['numberOfLines'];
    expect(lines(STATES.longTitle.title)).toBe(2);
    expect(lines(STATES.longTitle.subtitle)).toBe(1);
    // Nodes given as the subtitle are drawn as the caller made them.
    texts.props = [];
    draw({ subtitle: <Text role="caption">Filing closes Fri, Nov 27</Text> });
    expect(lines('Filing closes Fri, Nov 27')).toBeUndefined();
    expect(screen.getByText('Filing closes Fri, Nov 27')).toBeTruthy();
  });

  it('with larger text neither the title nor the subtitle is cut', () => {
    const restore = viewportNow();
    const long = STATES.longTitle;
    const lines = (words: string): unknown =>
      texts.props.find((props) => props['children'] === words)?.['numberOfLines'];
    try {
      for (const [width, height] of [
        [360, 740],
        [1440, 900],
      ] as const) {
        setViewport(width, height);
        for (const [scale, title, subtitle] of [
          [1, 2, 1],
          [1.3, undefined, undefined],
        ] as const) {
          texts.props = [];
          drawState('longTitle', { textScale: scale });
          const where = `${String(width)} at ${String(scale)}`;
          expect(screen.getByText(long.title), where).toBeTruthy();
          expect(lines(long.title), where).toBe(title);
          expect(lines(long.subtitle), where).toBe(subtitle);
        }
      }
    } finally {
      restore();
    }
  });

  it('beside an action the title is never cut', () => {
    const long = STATES.longTitle.title;
    const title = (): Record<string, unknown> | undefined =>
      texts.props.find((props) => props['children'] === long);
    const forms: Partial<ListRowProps>[] = [{}, { href: '/dev/gallery' }, { form: 'floating' }];
    for (const given of forms) {
      texts.props = [];
      draw({ title: long, trailing: edit(() => undefined), ...given });
      // The whole title is drawn, on as many lines as it takes, and the row grows with it.
      expect(title()).toBeDefined();
      expect(title()?.['numberOfLines']).toBeUndefined();
      expect(screen.getByText(long)).toBeTruthy();
    }
    // Any other row still cuts a long title at two lines.
    const others: Partial<ListRowProps>[] = [
      {},
      { trailing: { kind: 'chevron' } },
      { trailing: { kind: 'count', value: 3 } },
    ];
    for (const given of others) {
      texts.props = [];
      draw({ title: long, href: '/dev/gallery', ...given });
      expect(title()?.['numberOfLines']).toBe(2);
    }
  });

  it('on a narrow screen with larger text a button stands under the words', () => {
    const restore = viewportNow();
    const long = STATES.longTitle.title;
    const line = 'Mentions and replies';
    const forms: Partial<ListRowProps>[] = [
      {},
      { href: '/dev/gallery' },
      { form: 'floating' },
      { form: 'floating', href: '/dev/gallery', unread: true },
    ];
    /** The row with a button, as the window and the text size draw it now. */
    const drawn = (
      given: Partial<ListRowProps>,
      scale: number,
    ): { row: HTMLElement; frame: HTMLElement; button: HTMLElement } => {
      texts.props = [];
      const row = draw(
        { title: long, subtitle: line, trailing: edit(() => undefined), ...given },
        { textScale: scale },
      );
      return { row, frame: frameOf(row), button: screen.getByTestId(EDIT) };
    };
    /** The button in the tail, beside the words. */
    const beside = (frame: HTMLElement, button: HTMLElement, where: string): void => {
      const tail = frame.lastElementChild as HTMLElement;
      expect(frame.style.flexDirection, where).toBe('row');
      expect(frame.style.alignItems, where).toBe('center');
      expect(tail.contains(button), where).toBe(true);
      // Beside a link it stands clear of the ring the link has with the keyboard's focus.
      const linked = frame.querySelector('[role="link"]') !== null;
      expect(tail.style.marginLeft, where).toBe(`${String(linked ? space.x4 : space.x3)}px`);
      expect(tail.style.marginTop, where).toBe('');
    };
    try {
      // The narrowest phone at 130% text: beside the button the words had a column a few letters
      // wide, where a word broke in two.
      setViewport(360, 740);
      for (const given of forms) {
        const where = JSON.stringify(given);
        const { row, frame, button } = drawn(given, 1.3);
        const title = screen.getByText(long);
        // The row is its words, then the button under them: two parts, one above the other.
        expect(frame.style.flexDirection, where).toBe('column');
        expect(frame.style.alignItems, where).toBe('stretch');
        expect(frame.style.minHeight, where).toBe(`${String(size.listRowMin)}px`);
        expect(frame.children, where).toHaveLength(2);
        const [words, under] = [...frame.children] as [HTMLElement, HTMLElement];
        // The words have the row's whole measure: the button takes no width off them.
        expect(words.contains(title), where).toBe(true);
        expect(words.contains(screen.getByText(line)), where).toBe(true);
        expect(words.contains(button), where).toBe(false);
        expect(words.style.flexBasis, where).not.toBe('0%');
        // The button under them, at the row's end, 8 points down.
        expect(under.contains(button), where).toBe(true);
        expect(under.style.flexDirection, where).toBe('row');
        expect(under.style.justifyContent, where).toBe('flex-end');
        expect(under.style.marginTop, where).toBe(`${String(space.x2)}px`);
        // The title is drawn whole, and a link still never holds its button.
        expect(
          texts.props.find((props) => props['children'] === long)?.['numberOfLines'],
          where,
        ).toBeUndefined();
        if (given.href !== undefined) {
          expect(row.getAttribute('role'), where).toBe('link');
          expect(row.contains(button), where).toBe(false);
        }
      }
      // The button still runs its own press and never the row's.
      const onEdit = vi.fn();
      const onRow = vi.fn();
      draw({ href: '/dev/gallery', onPress: onRow, trailing: edit(onEdit) }, { textScale: 1.3 });
      fireEvent.click(screen.getByTestId(EDIT));
      expect(onEdit).toHaveBeenCalledTimes(1);
      expect(onRow).not.toHaveBeenCalled();
      // The fixtures, as the gallery draws them at 130%.
      for (const [state, id] of [
        ['action', 'gallery.list-row-action-edit'],
        ['hrefWithAction', 'gallery.list-row-href-with-action-edit'],
      ] as const) {
        const frame = frameOf(drawState(state, { textScale: 1.3 }));
        expect(frame.style.flexDirection, state).toBe('column');
        expect(frame.lastElementChild?.contains(screen.getByTestId(id)), state).toBe(true);
        expect((frame.lastElementChild as HTMLElement).style.justifyContent, state).toBe(
          'flex-end',
        );
      }
      // An icon alone is no wider than a target: it keeps its place beside the words.
      const icon: NonNullable<ListRowProps['trailing']> = {
        kind: 'action',
        node: <IconButton icon="more" label="More" onPress={() => undefined} testID={EDIT} />,
      };
      for (const given of forms) {
        const row = draw(
          { title: long, subtitle: line, trailing: icon, ...given },
          { textScale: 1.3 },
        );
        beside(frameOf(row), screen.getByTestId(EDIT), `icon ${JSON.stringify(given)}`);
      }
      // A row with no action is one line of parts at any size.
      const plain = frameOf(draw({ onPress: () => undefined }, { textScale: 1.3 }));
      expect(plain.style.flexDirection).toBe('row');
      // The same phone at the size the type roles are drawn at keeps the button beside the words,
      // and so does a wider phone with larger text.
      for (const given of forms) {
        const narrow = drawn(given, 1);
        beside(narrow.frame, narrow.button, `360 at 1 ${JSON.stringify(given)}`);
      }
      setViewport(430, 932);
      for (const given of forms) {
        const wide = drawn(given, 1.3);
        beside(wide.frame, wide.button, `430 at 1.3 ${JSON.stringify(given)}`);
      }
    } finally {
      restore();
    }
  });

  it("an avatar's initials stand over the target, never in it", () => {
    const carol = (
      <Avatar size="sm" image={null} name="Carol Wynn" handle="carol_wynn" decorative={true} />
    );
    const given = { leading: carol, title: 'Carol Wynn', subtitle: 'Wren County Treasurer' };
    const targets: Partial<ListRowProps>[] = [
      { href: '/dev/gallery' },
      { onPress: () => undefined },
    ];
    for (const form of ['inCard', 'floating'] as const) {
      for (const how of targets) {
        const row = draw({ ...given, ...how, form, trailing: { kind: 'chevron' } });
        // Every word the target prints is in its name, and the initials are not among them.
        expect(printedIn(row), form).toBe('carol wynn wren county treasurer');
        expect(wordsOf(row.getAttribute('aria-label') ?? ''), form).toContain(printedIn(row));
        // The target keeps the avatar's room, empty, so the words stand where they stood.
        expect(smallAvatars(row), form).toHaveLength(1);
        expect(smallAvatars(row)[0]?.childElementCount, form).toBe(0);
        expect(smallAvatars(row)[0]?.parentElement?.style.marginRight, form).toBe('12px');
        // The initials are drawn once, over the target: in the box round it, at the start of the
        // row and the middle of its height, passed through by a pointer and by a screen reader.
        const over = overOf(screen.getByText('CW'));
        expect(row.contains(over), form).toBe(false);
        expect(over.parentElement, form).toBe(row.parentElement);
        expect(smallAvatars(over), form).toHaveLength(1);
        expect(over.style.top, form).toBe('0px');
        expect(over.style.bottom, form).toBe('0px');
        expect(over.style.left, form).toBe(
          form === 'floating' ? `${String(space.rowPadding)}px` : '0px',
        );
        expect(window.getComputedStyle(over).pointerEvents, form).toBe('none');
      }
    }

    // A link with an action beside it: the avatar lies over the link, and the action stays clear.
    const link = draw({ ...given, href: '/dev/gallery', trailing: edit(() => undefined) });
    expect(printedIn(link)).toBe('carol wynn wren county treasurer');
    const beside = overOf(screen.getByText('CW'));
    expect(beside.parentElement).toBe(link.parentElement);
    expect(beside.style.left).toBe('0px');
    expect(beside.parentElement?.contains(screen.getByTestId(EDIT))).toBe(false);

    // A pressed row card moves once, as one with the avatar over it, and fills.
    const pressed = (options: RenderWithProvidersOptions = {}): HTMLElement => {
      cleanup();
      renderWithProviders(
        <InteractionPreview state={{ pressed: true }}>
          <ListRow {...given} form="floating" href="/dev/gallery" testID={PROBE} />
        </InteractionPreview>,
        options,
      );
      return screen.getByTestId(PROBE);
    };
    const moved = pressed();
    expect(moved.parentElement?.style.transform).toBe('scale(0.96)');
    expect(moved.parentElement?.contains(screen.getByText('CW'))).toBe(true);
    expect(moved.querySelector('[style*="transform"]')).toBeNull();
    expect(frameOf(moved).style.backgroundColor).toBe(written(color.light.pressedBg));
    // Under reduced motion it only fills.
    const still = pressed({ reducedMotion: true });
    expect(['', 'scale(1)']).toContain(still.parentElement?.style.transform ?? '');
    expect(frameOf(still).style.backgroundColor).toBe(written(color.light.pressedBg));

    // A row that is no target prints the initials in itself: there is no name for them to miss.
    const plain = draw(given);
    expect(plain.textContent).toContain('CW');
    expect(smallAvatars(document.body)).toHaveLength(1);
    // An avatar with nothing to print stays in the target, with nothing over it.
    const nobody = draw({
      ...given,
      href: '/dev/gallery',
      leading: <Avatar size="sm" image={null} name={null} handle={null} decorative={true} />,
    });
    expect(smallAvatars(nobody)).toHaveLength(1);
    expect(smallAvatars(document.body)).toHaveLength(1);
  });

  it('a setting or a count at the end of a row is part of its name', () => {
    // What a person reads on the row is what a screen reader and a voice command are given.
    const setting = draw({ href: '/dev/gallery', trailing: { kind: 'value', text: 'System' } });
    expect(setting.getAttribute('aria-label')).toBe('Notifications. System');
    const counted = draw({ onPress: () => undefined, trailing: { kind: 'count', value: 128 } });
    expect(counted.getAttribute('aria-label')).toBe('Notifications. 128');
    // A long count is grouped, as it is spoken and as it is drawn.
    const many = draw({ onPress: () => undefined, trailing: { kind: 'count', value: 1_234_567 } });
    expect(many.getAttribute('aria-label')).toBe('Notifications. 1,234,567');
    expect(many.textContent).toBe('Notifications 1,234,567');
    const both = draw({
      href: '/dev/gallery',
      subtitle: 'Mentions and replies',
      trailing: { kind: 'value', text: 'System' },
    });
    expect(both.getAttribute('aria-label')).toBe('Notifications. Mentions and replies. System');
    // A chevron says nothing.
    const plain = draw({ href: '/dev/gallery', trailing: { kind: 'chevron' } });
    expect(plain.getAttribute('aria-label')).toBe('Notifications');
  });

  it('the parts of a row read as separate words, in the order of its name', () => {
    // The words of a text: letters and digits, apart at anything else.
    const words = (text: string | null): string[] =>
      (text ?? '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== '');
    const setting = draw({
      href: '/dev/gallery',
      trailing: { kind: 'value', text: 'Match my device' },
    });
    expect(setting.textContent).toBe('Notifications Match my device');
    const counted = draw({ onPress: () => undefined, trailing: { kind: 'count', value: 128 } });
    expect(counted.textContent).toBe('Notifications 128');
    const captioned = draw({ href: '/dev/gallery', subtitle: 'Mentions and replies' });
    expect(captioned.textContent).toBe('Notifications Mentions and replies');
    const all = draw({
      href: '/dev/gallery',
      subtitle: 'Mentions and replies',
      trailing: { kind: 'value', text: 'System' },
    });
    expect(all.textContent).toBe('Notifications Mentions and replies System');
    // A row's name holds the words it shows, one after another.
    for (const row of [setting, counted, captioned, all]) {
      expect(words(row.textContent)).toEqual(words(row.getAttribute('aria-label')));
    }
    for (const state of ['value', 'count', 'iconLeading', 'unread'] as const) {
      const row = drawState(state);
      const name = words(row.getAttribute('aria-label')).join(' ');
      expect(` ${name} `, state).toContain(` ${words(row.textContent).join(' ')} `);
    }
    // A row with one part gains nothing, and a row that opens nothing reads the same way.
    expect(draw({ href: '/dev/gallery', trailing: { kind: 'chevron' } }).textContent).toBe(
      'Notifications',
    );
    expect(draw({ trailing: { kind: 'value', text: 'Soon' } }).textContent).toBe(
      'Notifications Soon',
    );
    // A space is out of the row's layout and hidden from a screen reader.
    const spaces = [...all.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
      (part) => part.textContent === ' ',
    );
    expect(spaces).toHaveLength(2);
    for (const space of spaces) {
      expect(space.parentElement?.style.position).toBe('absolute');
    }
  });

  it('link row', () => {
    const row = draw({ href: '/dev/gallery', subtitle: 'Mentions and replies' });
    expect(row.tagName).toBe('A');
    expect(row.getAttribute('role')).toBe('link');
    expect(row.getAttribute('href')).toBe('/dev/gallery');
    expect(screen.getByRole('link', { name: 'Notifications. Mentions and replies' })).toBe(row);
    // Without a subtitle in words the name is the title.
    expect(draw({ href: '/dev/gallery' }).getAttribute('aria-label')).toBe('Notifications');
    expect(
      draw({ href: '/dev/gallery', subtitle: <IssueTile issueId="schools" /> }).getAttribute(
        'aria-label',
      ),
    ).toBe('Notifications');
    // A row that runs something on the page is a button.
    const button = draw({ onPress: () => undefined, subtitle: 'Mentions and replies' });
    expect(screen.getByRole('button', { name: 'Notifications. Mentions and replies' })).toBe(
      button,
    );
  });

  it('unread name', () => {
    const row = draw({
      href: '/dev/gallery',
      title: 'Dana Okafor',
      subtitle: 'Are you thinking of running?',
      unread: true,
    });
    expect(row.getAttribute('aria-label')).toBe(
      'Unread. Dana Okafor. Are you thinking of running?',
    );
    expect(draw({ onPress: () => undefined, unread: true }).getAttribute('aria-label')).toBe(
      'Unread. Notifications',
    );
    expect(draw({ onPress: () => undefined }).getAttribute('aria-label')).toBe('Notifications');
  });

  it('action is a sibling', () => {
    const restore = viewportNow();
    setViewport(360, 740);
    const onEdit = vi.fn();
    const onRow = vi.fn();
    const row = draw({
      href: '/dev/gallery',
      onPress: onRow,
      subtitle: 'Mentions and replies',
      trailing: edit(onEdit),
    });
    const button = screen.getByTestId(EDIT);
    // The action keeps its place beside the link at any width.
    expect(['', 'nowrap']).toContain(row.parentElement?.parentElement?.style.flexWrap);
    // Neither target holds the other.
    expect(row.contains(button)).toBe(false);
    expect(button.contains(row)).toBe(false);
    expect(row.getAttribute('role')).toBe('link');
    // The button runs its own press and never the row's.
    fireEvent.click(button);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
    // A press on the row's words opens the row and never runs the button. The router follows an
    // in-app path itself and keeps the browser from loading it.
    row.addEventListener('click', (event) => {
      event.preventDefault();
    });
    fireEvent.click(screen.getByText('Notifications'));
    expect(onRow).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledTimes(1);
    // The fixture: the link and its button side by side in one row.
    const link = drawState('hrefWithAction');
    const beside = screen.getByTestId('gallery.list-row-href-with-action-edit');
    expect(link.contains(beside)).toBe(false);
    expect(frameOf(link).contains(beside)).toBe(true);
    restore();
  });

  it('a button leaves the line of its link with larger text and in a window under 360', () => {
    const restore = viewportNow();
    const wrapOf = (textScale: number): string | undefined =>
      draw({ href: '/dev/gallery', trailing: edit(() => undefined) }, { textScale }).parentElement
        ?.parentElement?.style.flexWrap;
    try {
      for (const width of [360, 430, 1440]) {
        setViewport(width, 900);
        expect(['', 'nowrap'], String(width)).toContain(wrapOf(1));
      }
      // A page enlarged to 400% is 320 wide: beside the button its words would be cut to a few letters.
      for (const width of [320, 359]) {
        setViewport(width, 900);
        expect(wrapOf(1), String(width)).toBe('wrap');
        const frame = frameOf(draw({ href: '/dev/gallery', trailing: edit(() => undefined) }));
        // Under the link too the button stands clear of its ring.
        expect(frame.style.rowGap, String(width)).toBe(`${String(space.x2)}px`);
      }
      // The narrow phone has the button under the words by then; a wider row wraps where it must.
      for (const width of [430, 1440]) {
        setViewport(width, 900);
        expect(wrapOf(1.3), String(width)).toBe('wrap');
      }
    } finally {
      restore();
    }
  });

  it('the link beside an action reaches a full target, above and below its line', () => {
    // The link's line stands inside the row's padding, so it is shorter than a target.
    const reachOf = (target: HTMLElement): HTMLElement | null => {
      const first = target.firstElementChild;
      return first instanceof HTMLElement && first.style.position === 'absolute' ? first : null;
    };
    const regular = reachOf(drawState('hrefWithAction'));
    const short = (size.target - (size.listRowMin - space.x2 * 2)) / 2;
    expect(regular?.style.top).toBe(`-${String(short)}px`);
    expect(regular?.style.bottom).toBe(`-${String(short)}px`);
    expect(regular?.style.left).toBe('0px');
    expect(regular?.style.right).toBe('0px');
    // A press on what reaches past the line follows the link.
    const onRow = vi.fn();
    const link = draw({ href: '/dev/gallery', onPress: onRow, trailing: edit(() => undefined) });
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    const reach = reachOf(link);
    expect(reach).not.toBeNull();
    if (reach !== null) fireEvent.click(reach);
    expect(onRow).toHaveBeenCalledTimes(1);
    // A compact row's line is shorter still.
    const compact = reachOf(
      draw({ href: '/dev/gallery', size: 'compact', trailing: edit(() => undefined) }),
    );
    const shorter = (size.target - (size.listRowCompact - space.x2 * 2)) / 2;
    expect(compact?.style.top).toBe(`-${String(shorter)}px`);
    expect(compact?.style.bottom).toBe(`-${String(shorter)}px`);
    // A row that is one target is as high as the row, and reaches no further.
    expect(reachOf(draw({ href: '/dev/gallery' }))).toBeNull();
  });

  it('an action row is not a target', () => {
    const onEdit = vi.fn();
    const onRow = vi.fn();
    const row = draw({ onPress: onRow, trailing: edit(onEdit) });
    expect(row.getAttribute('role')).toBeNull();
    expect(row.getAttribute('tabindex')).toBeNull();
    expect(screen.getAllByRole('button')).toEqual([screen.getByTestId(EDIT)]);
    fireEvent.click(screen.getByText('Notifications'));
    expect(onRow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(EDIT));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
    // The same for the fixture, which has no press of its own.
    expect(drawState('action').getAttribute('role')).toBeNull();
  });

  it('the hovered ground reaches the tile', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const hovered = (keyline: boolean): void => {
      cleanup();
      renderWithProviders(
        <InteractionPreview state={{ hovered: true }}>
          <ListRow
            {...STATES.issueLeading}
            leading={<IssueTile issueId="rent-housing" keyline={keyline} />}
          />
        </InteractionPreview>,
      );
    };
    expect(() => {
      hovered(false);
    }).toThrow('An issue tile on a hovered ground needs its keyline');
    cleanup();
    expect(() => {
      renderWithProviders(
        <InteractionPreview state={{ pressed: true }}>
          <ListRow
            {...STATES.issueLeading}
            leading={<IssueTile issueId="rent-housing" keyline={false} />}
          />
        </InteractionPreview>,
      );
    }).toThrow('An issue tile on a hovered ground needs its keyline');
    // With its keyline the tile is drawn on the fill.
    expect(() => {
      hovered(true);
    }).not.toThrow();
    const row = screen.getByTestId(STATES.issueLeading.testID);
    expect(row.style.backgroundColor).toBe(written(color.light.hoverBg));
    const tile = [...row.querySelectorAll<HTMLElement>('*')].find(
      (part) => part.style.width === '28px' && part.style.height === '28px',
    );
    expect(tile?.style.borderWidth).toBe('1.5px');
    // A row at rest asks nothing of its tile.
    cleanup();
    expect(() => {
      renderWithProviders(
        <ListRow
          {...STATES.issueLeading}
          leading={<IssueTile issueId="rent-housing" keyline={false} />}
        />,
      );
    }).not.toThrow();
    errors.mockRestore();
  });
});

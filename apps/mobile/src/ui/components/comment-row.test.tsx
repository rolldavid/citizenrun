import { LINK_REL } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { CommentRow } from './comment-row';
import type { CommentRowProps } from './comment-row';
import { GROUND, PREVIEW, STATES } from './comment-row.fixtures';
import { Icon } from './icon';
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

// The props each View receives: the page does not carry the accessibility actions of a row.
const drawn = vi.hoisted(() => {
  const state: { views: Record<string, unknown>[] } = { views: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      drawn.views.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'live',
  'withLink',
  'reply',
  'withReplies',
  'pending',
  'held',
  'removed',
  'noName',
  'noMenu',
  'long',
] as const;

const ALL: Readonly<Record<StateName, CommentRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PENDING = 'Waiting for review. Only you can see it.';
const HELD = 'Held for review. Only you can see this.';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one row, in place of whatever was drawn before, and gives back its root. */
function draw(
  props: CommentRowProps,
  options: RenderWithProvidersOptions = {},
  pressed = false,
): HTMLElement {
  cleanup();
  drawn.views = [];
  const row = <CommentRow {...props} />;
  renderWithProviders(
    pressed ? <InteractionPreview state={{ pressed: true }}>{row}</InteractionPreview> : row,
    options,
  );
  return screen.getByTestId(props.testID);
}

/** The round avatars of a row: its round boxes that are no button. */
function avatarsOf(row: HTMLElement): HTMLElement[] {
  return [...row.querySelectorAll<HTMLElement>('[style*="border-radius: 9999px"]')].filter(
    (part) =>
      part.style.width !== '' &&
      part.style.width === part.style.height &&
      part.closest('[role="button"]') === null,
  );
}

/** The props of the last View drawn under a testID. */
function viewOf(testID: string): Record<string, unknown> {
  const view = drawn.views.findLast((props) => props.testID === testID);
  if (view === undefined) {
    throw new Error(`no view is drawn as ${testID}`);
  }
  return view;
}

/** True when `first` is drawn before `second`. */
function precedes(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The path data an icon draws. */
function pathsOf(name: 'heart' | 'heartFilled'): string[] {
  cleanup();
  const { container } = renderWithProviders(<Icon name={name} size="medium" tone="primary" />);
  return [...container.querySelectorAll('path')].map((path) => path.getAttribute('d') ?? '');
}

describe('CommentRow', () => {
  // One theme and one text size a case: ten rows four times over is a long case on a slow machine.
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
      const name = `${state} ${theme} ${String(scale)}`;
      expect(row.style.flexDirection, name).toBe('row');
      // A reply stands in once, by the width of a comment's avatar and 8 more.
      expect(row.style.paddingLeft, name).toBe(
        fixture.isReply ? `${String(size.avatar.sm + space.x2)}px` : '',
      );
      if (fixture.status === 'held' || fixture.status === 'removed') {
        // One quiet line.
        const line = within(row).getByText(fixture.statusText ?? '');
        expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
        expect(line.style.color, name).toBe(written(color[theme].textSecondary));
        expect(avatarsOf(row), name).toHaveLength(0);
        continue;
      }
      // One round avatar: 36, or 28 on a reply.
      const avatars = avatarsOf(row);
      expect(avatars, name).toHaveLength(1);
      const side = fixture.isReply ? size.avatar.xs : size.avatar.sm;
      expect(avatars[0]?.style.width, name).toBe(`${String(side)}px`);
      // The words 12 from it.
      expect(row.style.columnGap, name).toBe(`${String(space.x3)}px`);
      // The name in label and the handle after it in meta, quiet; the handle alone in label.
      const author = screen.getByTestId(`${fixture.testID}-author`);
      const handle = within(author).getByText(`@${fixture.author.handle}`);
      if (fixture.author.name === null) {
        expect(handle.style.fontFamily, name).toBe(typography.label.style.fontFamily);
        expect(handle.style.color, name).toBe(written(color[theme].text));
      } else {
        const person = within(author).getByText(fixture.author.name);
        expect(person.style.fontFamily, name).toBe(typography.label.style.fontFamily);
        expect(handle.style.fontFamily, name).toBe(typography.meta.style.fontFamily);
        expect(handle.style.color, name).toBe(written(color[theme].textSecondary));
        expect(precedes(person, handle), name).toBe(true);
      }
      // What was written, in body at full contrast, whole.
      const body = screen.getByTestId(`${fixture.testID}-body`);
      expect(body.textContent, name).toBe(fixture.body);
      expect(body.style.fontFamily, name).toBe(typography.body.style.fontFamily);
      expect(parseFloat(body.style.fontSize), name).toBeCloseTo(
        (typography.body.style.fontSize ?? 0) * scale,
      );
      expect(body.style.color, name).toBe(written(color[theme].text));
      expect(window.getComputedStyle(body).textOverflow, name).not.toBe('ellipsis');
      // The age in caption, quiet, after the words.
      const age = within(row).getByText(fixture.ageLabel);
      expect(age.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
      expect(age.style.color, name).toBe(written(color[theme].textSecondary));
      expect(precedes(body, age), name).toBe(true);
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it("the author's picture is part of the link, which is 44 points high there and nowhere over the words", () => {
    for (const state of ['live', 'reply', 'noName'] as const) {
      draw(ALL[state]);
      const link = screen.getByTestId(`${ALL[state].testID}-author`);
      const { position, top, left, width, height } = (link.firstElementChild as HTMLElement).style;
      const side = ALL[state].isReply ? size.avatar.xs : size.avatar.sm;
      expect([position, width, height], state).toEqual(['absolute', '44px', '44px']);
      // From the row's own top edge, and from the picture's left edge.
      expect(top, state).toBe(`-${String(space.x2)}px`);
      expect(left, state).toBe(`-${String(side + space.x3)}px`);
      // The words start past the picture and its gap, so nothing in them is covered.
      expect(size.target, state).toBeLessThanOrEqual(size.avatar.sm + space.x3);
    }
  });

  it('the fixtures hold the ten states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.live).toMatchObject({
      author: { name: 'Dana Okafor', handle: 'dana.okafor', href: '/u/dana.okafor' },
      body: 'Mill Road again tomorrow if anyone wants to come.',
      status: 'live',
      statusText: null,
      ageLabel: '3 h',
      isReply: false,
      replyLabel: 'Reply',
    });
    expect(STATES.withLink.body).toContain('https://example.test/route');
    expect(STATES.reply).toMatchObject({ isReply: true, author: { name: 'Renee Castillo' } });
    expect(STATES.withReplies.repliesToggle.label).toBe('View 3 more replies');
    expect(STATES.pending).toMatchObject({ status: 'pending', statusText: PENDING, onReply: null });
    expect(STATES.held).toMatchObject({ status: 'held', statusText: HELD, body: null });
    expect(STATES.removed).toMatchObject({ status: 'removed', body: null });
    expect(STATES.noName.author.name).toBeNull();
    expect(STATES.noMenu.onOpenMenu).toBeNull();
    expect(STATES.long.body).toHaveLength(1000);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      // The row is one group.
      expect(row.getAttribute('role'), state).toBe('group');
      // The avatar adds nothing: the name is printed beside it.
      expect(row.querySelectorAll('[role="img"]'), state).toHaveLength(0);
      if (fixture.status === 'held' || fixture.status === 'removed') {
        expect(row.querySelectorAll('[role="button"], [role="link"], a'), state).toHaveLength(0);
        continue;
      }
      // The author is a link, named with the name and the handle as it is written.
      const author = screen.getByTestId(`${fixture.testID}-author`);
      expect(author.getAttribute('role'), state).toBe('link');
      expect(author.getAttribute('aria-label'), state).toBe(
        fixture.author.name === null
          ? `@${fixture.author.handle}`
          : `${fixture.author.name}. @${fixture.author.handle}`,
      );
      // Every button says what it does.
      for (const button of within(row).getAllByRole('button', { hidden: true })) {
        expect(button.getAttribute('aria-label') ?? button.textContent, state).not.toBe('');
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(fixture.testID, state).toMatch(/^gallery\.comment-row-/);
      expect(row.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id.
      for (const element of row.querySelectorAll('[role="button"], [role="link"], a')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    // The parts are named after the row.
    draw(STATES.withReplies);
    for (const part of ['author', 'body', 'reply', 'menu', 'replies']) {
      expect(screen.getByTestId(`gallery.comment-row-with-replies-${part}`), part).toBeDefined();
    }
  });

  it('respects reduced motion', () => {
    // A row stands still; under reduced motion nothing in it moves when pressed either.
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { reducedMotion: true }, true);
      for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
  });

  it('a live comment', () => {
    const onReply = vi.fn();
    const onOpenMenu = vi.fn();
    const row = draw({ ...STATES.live, onReply, onOpenMenu });
    // The author, a link to their page.
    const author = screen.getByTestId('gallery.comment-row-live-author');
    expect(author.tagName).toBe('A');
    expect(author.getAttribute('href')).toBe('/u/dana.okafor');
    expect(author.textContent).toBe('Dana Okafor@dana.okafor');
    // The words and the age.
    expect(
      within(row).getByText('Mill Road again tomorrow if anyone wants to come.'),
    ).toBeDefined();
    expect(within(row).getByText('3 h')).toBeDefined();
    // Reply, in caption and quiet, beside the age.
    const reply = within(row).getByRole('button', { name: 'Reply' });
    expect(reply.getAttribute('data-testid')).toBe('gallery.comment-row-live-reply');
    const word = within(reply).getByText('Reply');
    expect(word.style.fontFamily).toBe(typography.caption.style.fontFamily);
    expect(word.style.color).toBe(written(color.light.textSecondary));
    expect(precedes(within(row).getByText('3 h'), reply)).toBe(true);
    fireEvent.click(reply);
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(onOpenMenu).not.toHaveBeenCalled();
    // The menu's button, at the right.
    const more = within(row).getByRole('button', { name: 'More actions' });
    expect(more.getAttribute('data-testid')).toBe('gallery.comment-row-live-menu');
    expect(precedes(reply, more)).toBe(true);
    fireEvent.click(more);
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(within(row).getAllByRole('button')).toHaveLength(2);

    // With no menu there is no button for one, and with no name the handle alone is the author.
    const bare = draw(STATES.noMenu);
    expect(within(bare).queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.queryByTestId('gallery.comment-row-no-menu-menu')).toBeNull();
    draw(STATES.noName);
    expect(screen.getByTestId('gallery.comment-row-no-name-author').textContent).toBe(
      '@dana.okafor',
    );
  });

  it('links in a comment', () => {
    draw(STATES.withLink);
    const body = screen.getByTestId('gallery.comment-row-with-link-body');
    const link = screen.getByTestId('gallery.comment-row-with-link-body-link');
    expect(body.contains(link)).toBe(true);
    expect(link.tagName).toBe('A');
    expect(link.textContent).toBe('https://example.test/route');
    expect(link.getAttribute('href')).toBe('https://example.test/route');
    expect(link.getAttribute('rel')).toBe(LINK_REL);
    expect(link.getAttribute('target')).toBe('_blank');
    // The rest of the sentence is plain text round it.
    expect(body.textContent).toBe(STATES.withLink.body);
    expect(body.querySelectorAll('a')).toHaveLength(1);
    // A comment with no address holds no link.
    draw(STATES.live);
    expect(screen.getByTestId('gallery.comment-row-live-body').querySelectorAll('a')).toHaveLength(
      0,
    );
  });

  it('a reply is indented once', () => {
    const row = draw(STATES.reply);
    // The small avatar, and the row's start 44 in.
    const avatars = avatarsOf(row);
    expect(avatars).toHaveLength(1);
    expect(avatars[0]?.style.width).toBe(`${String(size.avatar.xs)}px`);
    expect(size.avatar.sm + space.x2).toBe(44);
    expect(row.style.paddingLeft).toBe('44px');
    // A comment starts at the edge, with the larger avatar.
    const comment = draw(STATES.live);
    expect(comment.style.paddingLeft).toBe('');
    expect(avatarsOf(comment)[0]?.style.width).toBe(`${String(size.avatar.sm)}px`);
    // One line of a held reply stands in by the same.
    expect(draw({ ...STATES.held, isReply: true }).style.paddingLeft).toBe('44px');
  });

  it('more replies', () => {
    const onPress = vi.fn();
    const row = draw({
      ...STATES.withReplies,
      repliesToggle: { label: 'View 3 more replies', onPress },
    });
    const toggle = within(row).getByRole('button', { name: 'View 3 more replies' });
    expect(toggle.getAttribute('data-testid')).toBe('gallery.comment-row-with-replies-replies');
    const words = within(toggle).getByText('View 3 more replies');
    expect(words.style.fontFamily).toBe(typography.caption.style.fontFamily);
    expect(words.style.color).toBe(written(color.light.textSecondary));
    // Under the age and Reply.
    expect(precedes(within(row).getByRole('button', { name: 'Reply' }), toggle)).toBe(true);
    fireEvent.click(toggle);
    expect(onPress).toHaveBeenCalledTimes(1);
    // No toggle where there are no more replies.
    expect(within(draw(STATES.live)).queryByText(/more repl/)).toBeNull();
  });

  it('pending shows its text and the note', () => {
    for (const theme of ['light', 'dark'] as const) {
      const row = draw(STATES.pending, { theme });
      const body = screen.getByTestId('gallery.comment-row-pending-body');
      expect(body.textContent, theme).toBe('Count me in for Mill Road.');
      // The reason under the words, in caption and quiet, before the age.
      const note = within(row).getByText(PENDING);
      expect(note.style.fontFamily, theme).toBe(typography.caption.style.fontFamily);
      expect(note.style.color, theme).toBe(written(color[theme].textSecondary));
      expect(precedes(body, note), theme).toBe(true);
      expect(precedes(note, within(row).getByText('1 min')), theme).toBe(true);
      // Nobody can answer what nobody else sees.
      expect(within(row).queryByRole('button', { name: 'Reply' }), theme).toBeNull();
      expect(screen.queryByTestId('gallery.comment-row-pending-reply'), theme).toBeNull();
    }
    // A live comment never shows a status line, whatever it is handed.
    const live = draw({ ...STATES.live, statusText: PENDING });
    expect(within(live).queryByText(PENDING)).toBeNull();
  });

  it('held and removed are one line', () => {
    for (const state of ['held', 'removed'] as const) {
      const fixture = STATES[state];
      // Even handed its words, a held comment never draws them.
      const row = draw({ ...fixture, body: 'Mill Road again tomorrow if anyone wants to come.' });
      expect(row.textContent, state).toBe(fixture.statusText);
      expect(avatarsOf(row), state).toHaveLength(0);
      expect(within(row).queryByText('Dana Okafor'), state).toBeNull();
      expect(within(row).queryByText('@dana.okafor'), state).toBeNull();
      expect(within(row).queryByText(/Mill Road/), state).toBeNull();
      expect(within(row).queryByText('3 h'), state).toBeNull();
      expect(row.querySelectorAll('[role="button"], [role="link"], a, svg'), state).toHaveLength(0);
      expect(screen.queryByTestId(`${fixture.testID}-author`), state).toBeNull();
      expect(screen.queryByTestId(`${fixture.testID}-body`), state).toBeNull();
    }
  });

  it('no like count', () => {
    const hearts = [...pathsOf('heart'), ...pathsOf('heartFilled')];
    expect(hearts.length).toBeGreaterThan(0);
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state]);
      // Nothing is named for liking, and no heart is drawn.
      for (const part of row.querySelectorAll('[aria-label]')) {
        expect(part.getAttribute('aria-label') ?? '', state).not.toMatch(/\blikes?\b/i);
      }
      expect(within(row).queryByRole('button', { name: /like/i }), state).toBeNull();
      expect(within(row).queryByText(/\blikes?\b/i), state).toBeNull();
      for (const path of row.querySelectorAll('path')) {
        expect(hearts, state).not.toContain(path.getAttribute('d'));
      }
    }
  });

  it('Reply needs its label', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { replyLabel: _replyLabel, ...unnamed } = STATES.live;
    expect(() => draw(unnamed)).toThrow(/needs the word/);
    errors.mockRestore();
    // With no way to answer, no word is needed.
    expect(() => draw({ ...unnamed, onReply: null })).not.toThrow();
    expect(screen.queryByTestId('gallery.comment-row-live-reply')).toBeNull();
  });

  it('accessibility actions', () => {
    const onReply = vi.fn();
    const onOpenMenu = vi.fn();
    draw({ ...STATES.live, onReply, onOpenMenu });
    const group = viewOf('gallery.comment-row-live');
    expect(group.role).toBe('group');
    expect(group.accessibilityActions).toEqual([
      { name: 'reply', label: 'Reply' },
      { name: 'menu', label: 'More actions' },
    ]);
    const dispatch = group.onAccessibilityAction;
    if (typeof dispatch !== 'function') {
      throw new Error('the row takes no action');
    }
    act(() => {
      dispatch({ nativeEvent: { actionName: 'reply' } });
    });
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(onOpenMenu).not.toHaveBeenCalled();
    act(() => {
      dispatch({ nativeEvent: { actionName: 'menu' } });
    });
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onReply).toHaveBeenCalledTimes(1);

    // Only what the row can do: a pending comment has its menu, a held one nothing.
    draw(STATES.pending);
    expect(viewOf('gallery.comment-row-pending').accessibilityActions).toEqual([
      { name: 'menu', label: 'More actions' },
    ]);
    draw(STATES.noMenu);
    expect(viewOf('gallery.comment-row-no-menu').accessibilityActions).toEqual([
      { name: 'reply', label: 'Reply' },
    ]);
    draw(STATES.held);
    expect(viewOf('gallery.comment-row-held').accessibilityActions).toBeUndefined();
    expect(viewOf('gallery.comment-row-held').onAccessibilityAction).toBeUndefined();
  });
});

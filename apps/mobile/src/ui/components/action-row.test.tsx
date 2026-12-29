import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import type { DiscussForm } from '@/lib/discuss-slot';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import type * as UseBreakpoint from '@/ui/shells/use-breakpoint';
import { color, gutter, rule, size, space, z } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { ActionRow } from './action-row';
import type { ActionRowProps, RunSlot } from './action-row';
import { GROUND, PREVIEW, STATES } from './action-row.fixtures';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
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

// The props each native Pressable receives, so the cases below can read what a phone is told: the
// web drops those props before they reach the page.
const pressables = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    Pressable: (props: ReactNative.PressableProps): ReactElement => {
      pressables.props.push({ ...props });
      return createElement(actual.Pressable, props);
    },
  };
});

// The window the row reads: a phone unless a case sets another, tight or not as a case sets it.
const layout = vi.hoisted(() => {
  const state: { width: number; isTight: boolean } = { width: 360, isTight: false };
  return state;
});

vi.mock('@/ui/shells/use-breakpoint', async (importOriginal) => {
  const actual = await importOriginal<typeof UseBreakpoint>();
  return {
    ...actual,
    useBreakpoint: (): UseBreakpoint.Layout => ({
      ...actual.layoutFor({ width: layout.width, height: 900, fontScale: 1, topBarHeight: 0 }),
      isTight: layout.isTight,
    }),
  };
});

type OfficeRowProps = Extract<ActionRowProps, { kind: 'office' }>;
type PostRowProps = Extract<ActionRowProps, { kind: 'post' }>;

/** The office states. */
const STATE_NAMES = [
  'rowRunIdle',
  'rowRunning',
  'rowUnavailableClosed',
  'rowUnavailableNoElection',
  'rowUnavailablePlaceholder',
  'stickyRunIdle',
  'stickyRunning',
  'stickyUnavailableClosed',
  'stickyUnavailableNoElection',
  'stickyUnavailablePlaceholder',
  'stackedRunIdle',
  'stackedRunning',
  'stackedUnavailableClosed',
  'stackedUnavailableNoElection',
  'stackedUnavailablePlaceholder',
  'stickyTight',
  'runningFollowingBookmarked',
  'withPartTestIDs',
] as const;

/** The office page's three actions, with the way into its discussion beside Follow. */
const DISCUSS_STATE_NAMES = [
  'stickyDiscuss',
  'stickyDiscussRunning',
  'stickyDiscussClosed',
  'stackedDiscuss',
] as const;

const POST_STATE_NAMES = [
  'postIdle',
  'postLiked',
  'postNoCounts',
  'postLargeCounts',
  'postPagePartIds',
] as const;

/** A title page's one button and a prompt's two. */
const SINGLE_STATE_NAMES = ['single', 'singleStates', 'singleLong'] as const;
const LOCATION_STATE_NAMES = ['location'] as const;
/** The post states a repost adds. */
const REPOST_STATE_NAMES = ['postReposted', 'postRepostDisabled'] as const;
/** Every post state, in the order a loop draws them. */
const EVERY_POST_STATE = [...POST_STATE_NAMES, ...REPOST_STATE_NAMES] as const;

type StateName = (typeof STATE_NAMES)[number];
type SingleRowProps = Extract<ActionRowProps, { kind: 'single' }>;
type LocationRowProps = Extract<ActionRowProps, { kind: 'location' }>;

const ALL: Readonly<Record<StateName, OfficeRowProps>> = STATES;
/** The office fixtures by a name built in a loop. */
const FIXTURES: Readonly<Partial<Record<string, OfficeRowProps>>> = ALL;
const POSTS: Readonly<Record<(typeof EVERY_POST_STATE)[number], PostRowProps>> = STATES;
const SINGLES: Readonly<Record<(typeof SINGLE_STATE_NAMES)[number], SingleRowProps>> = STATES;
const LOCATIONS: Readonly<Record<(typeof LOCATION_STATE_NAMES)[number], LocationRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const RUN_LONG = 'Run for this office';
const CHECK = 'M5 12.500 9.500 17 19 7.500';
const BOOKMARK = 'M8.500 4h7a2 2 0 0 1 2 2v14L12 16.200 6.500 20V6a2 2 0 0 1 2-2z';
const SUCCESS = { method: 'notify', kind: 'success' } as const;
/** A frame, and a step shorter than one so no frame of a run is missed. */
const STEP_MS = 10;
/** Longer than the stamp's spring takes to settle. */
const SETTLED_MS = 1500;
/** A haptic is dropped when it follows another too closely. */
const HAPTIC_GAP_MS = 200;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** The ids of a row's three parts. */
function ids(props: OfficeRowProps): { run: string; follow: string; bookmark: string } {
  return {
    run: props.partTestIDs?.run ?? `${props.testID}-run`,
    follow: props.partTestIDs?.follow ?? `${props.testID}-follow`,
    bookmark: props.partTestIDs?.bookmark ?? `${props.testID}-bookmark`,
  };
}

/** Renders one row, in place of whatever was drawn before, and gives back its root. */
function draw(props: ActionRowProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  pressables.props = [];
  renderWithProviders(<ActionRow {...props} />, options);
  // A title page's one button takes the row's id, and its row the id after it.
  return screen.getByTestId(props.kind === 'single' ? `${props.testID}-row` : props.testID);
}

/** The props C-Pressable gave the native Pressable of one part. */
function nativeProps(testID: string): Record<string, unknown> {
  const found = pressables.props.findLast((props) => props['testID'] === testID);
  if (found === undefined) {
    throw new Error(`no native Pressable was rendered for ${testID}`);
  }
  return found;
}

/** The visible words of a button: its label, without the hidden twin under it. */
function wordsOf(button: HTMLElement): string {
  return button.textContent;
}

/** The words of a text as a name is compared with a label: lower case, without punctuation. */
function wordsIn(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '');
}

/** The box a button draws: its fill, its height and its corners. */
function boxOf(button: HTMLElement): HTMLElement {
  const box = button.querySelector<HTMLElement>('[style*="min-height"]');
  if (box === null) {
    throw new Error('the button draws no box');
  }
  return box;
}

/** The zero-height copy of a control's other state, found from the control. */
function twinOf(control: HTMLElement, root: HTMLElement): HTMLElement | null {
  for (
    let part = control.parentElement;
    part !== null && part !== root;
    part = part.parentElement
  ) {
    const twin = [...part.children].find(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.style.height === '0px' && !child.contains(control),
    );
    if (twin !== undefined) {
      return twin;
    }
  }
  return null;
}

/** The slot of a control: the child of the row, or of the stacked layout's second row, that holds it. */
function slotOf(control: HTMLElement, root: HTMLElement): HTMLElement {
  let slot: HTMLElement = control;
  while (slot.parentElement !== null && slot.parentElement !== root) {
    // In the stacked layout the second row holds two slots; a slot is the child of its row.
    if (slot.parentElement.style.flexDirection === 'row') {
      break;
    }
    slot = slot.parentElement;
  }
  return slot;
}

/** What fixes the size of each slot of a row, in order: its flex, its width and its twin's box. */
function slotShapes(props: OfficeRowProps): string[] {
  const root = draw(props);
  const controls = [ids(props).run, ids(props).follow, ids(props).bookmark].map((id) =>
    screen.getByTestId(id),
  );
  return controls.map((control) => {
    const slot = slotOf(control, root);
    const twin = twinOf(control, root);
    const box = twin?.firstElementChild;
    return JSON.stringify({
      grow: slot.style.flexGrow,
      shrink: slot.style.flexShrink,
      basis: slot.style.flexBasis,
      width: slot.style.width,
      twin:
        twin === null
          ? null
          : {
              height: twin.style.height,
              overflow: twin.style.overflow,
              hidden: twin.getAttribute('aria-hidden'),
              padding: box instanceof HTMLElement ? box.style.paddingLeft : null,
            },
    });
  });
}

/** The layer Run leaves its glow on: hidden, under the button and as large as it. */
function glowOf(root: HTMLElement): HTMLElement {
  const glow = [...root.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(
    (layer) =>
      layer.style.position === 'absolute' &&
      layer.style.top === '0px' &&
      layer.style.bottom === '0px',
  );
  if (glow === undefined) {
    throw new Error('Run keeps no layer for its glow');
  }
  return glow;
}

/** The scale the stamp holds a control at: 1 at rest. */
function stampScale(control: HTMLElement, root: HTMLElement): number {
  for (
    let part = control.parentElement;
    part !== null && part !== root;
    part = part.parentElement
  ) {
    const found = /^scale\(([0-9.]+)\)$/.exec(part.style.transform);
    if (found?.[1] !== undefined) {
      return Number(found[1]);
    }
  }
  return 1;
}

/** The opacity of the view the stamp fades under reduced motion: 1 at rest. */
function stampFade(control: HTMLElement, root: HTMLElement): number {
  for (
    let part = control.parentElement;
    part !== null && part !== root;
    part = part.parentElement
  ) {
    if (part.style.opacity !== '') {
      return Number(part.style.opacity);
    }
  }
  return 1;
}

/**
 * Every transform in a row that is not a control at rest, so a case can say nothing in it is scaled,
 * turned or moved. A press target holds its own scale, 1 while nothing presses it.
 */
function movedIn(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLElement>('*')]
    .map((part) => part.style.transform)
    .filter((transform) => transform !== '' && transform !== 'scale(1)');
}

/** What `read` gives at each step of `ms`. */
function watch(ms: number, read: () => number): number[] {
  const seen: number[] = [];
  for (let elapsed = 0; elapsed < ms; elapsed += STEP_MS) {
    act(() => {
      vi.advanceTimersByTime(STEP_MS);
    });
    seen.push(read());
  }
  return seen;
}

/** A row that holds its own truth, as a screen does: a press follows or bookmarks, and undoes it. */
function Live({ fixture }: { fixture: OfficeRowProps }): JSX.Element {
  const [following, setFollowing] = useState(fixture.following);
  const [bookmarked, setBookmarked] = useState(fixture.bookmarked);
  return (
    <ActionRow
      {...fixture}
      following={following}
      bookmarked={bookmarked}
      onToggleFollow={() => {
        setFollowing(!following);
      }}
      onToggleBookmark={() => {
        setBookmarked(!bookmarked);
      }}
    />
  );
}

/** A post's row that holds its own like, as a screen does. */
function LivePost({
  fixture,
  onToggle,
}: {
  fixture: PostRowProps;
  onToggle: () => void;
}): JSX.Element {
  const [liked, setLiked] = useState(fixture.liked);
  return (
    <ActionRow
      {...fixture}
      liked={liked}
      likeCount={fixture.likeCount + Number(liked) - Number(fixture.liked)}
      onToggleLike={() => {
        onToggle();
        setLiked(!liked);
      }}
    />
  );
}

/** A post's row that holds its own repost, as a screen does. */
function LiveRepost({
  fixture,
  onToggle,
}: {
  fixture: PostRowProps;
  onToggle: () => void;
}): JSX.Element {
  const [reposted, setReposted] = useState(fixture.reposted);
  return (
    <ActionRow
      {...fixture}
      reposted={reposted}
      repostCount={fixture.repostCount + Number(reposted) - Number(fixture.reposted)}
      onToggleRepost={() => {
        onToggle();
        setReposted(!reposted);
      }}
    />
  );
}

/** The brand block a reposted icon stands on, which the stamp lands; null while not reposted. */
function repostBlock(repost: HTMLElement): HTMLElement | null {
  return repost.querySelector<HTMLElement>(`[style*="width: ${String(size.repostBlock)}px"]`);
}

/** The scale the repost block is held at: 1 at rest, and where there is no block. */
function repostScale(repost: HTMLElement): number {
  const found = /^scale\(([0-9.]+)\)$/.exec(repostBlock(repost)?.style.transform ?? '');
  return found?.[1] === undefined ? 1 : Number(found[1]);
}

/** The ids of a post row's four controls. */
function postIds(props: PostRowProps): Record<'like' | 'comment' | 'repost' | 'share', string> {
  return {
    like: props.partTestIDs?.like ?? `${props.testID}-like`,
    comment: props.partTestIDs?.comment ?? `${props.testID}-comment`,
    repost: props.partTestIDs?.repost ?? `${props.testID}-repost`,
    share: props.partTestIDs?.share ?? `${props.testID}-share`,
  };
}

/** The view that stamps the heart: the nearest box round the icon that holds a scale or a fade. */
function heartOf(like: HTMLElement): HTMLElement {
  for (
    let part = like.querySelector('svg')?.parentElement ?? null;
    part !== null && part !== like;
    part = part.parentElement
  ) {
    if (part.style.transform !== '' || part.style.opacity !== '') {
      return part;
    }
  }
  throw new Error('the heart stands in no view that stamps it');
}

/** The scale the heart is held at: 1 at rest. */
function heartScale(like: HTMLElement): number {
  const found = /^scale\(([0-9.]+)\)$/.exec(heartOf(like).style.transform);
  return found?.[1] === undefined ? 1 : Number(found[1]);
}

/** The shapes a like sends out: small brand boxes over the row, out of its layout. */
function burstShapes(like: HTMLElement): HTMLElement[] {
  return [...like.querySelectorAll<HTMLElement>('*')].filter(
    (part) =>
      part.style.position === 'absolute' &&
      part.style.backgroundColor === written(color.light.brand),
  );
}

// A haptic is dropped when it follows another too closely, so each case starts a minute after the last.
let clock = Date.UTC(2026, 0, 1);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock += 60_000;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
  layout.width = 360;
  layout.isTight = false;
});

describe('ActionRow', () => {
  // Every state in both themes at both text sizes: a hosted runner draws them about ten times slower.
  it('renders every state', { timeout: 20_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const part = ids(fixture);
          // Run, Follow and Bookmark, left to right. Never a fourth action.
          const buttons = within(root).getAllByRole('button');
          const follow = screen.getByTestId(part.follow);
          const bookmark = screen.getByTestId(part.bookmark);
          expect(buttons, name).toEqual([screen.getByTestId(part.run), follow, bookmark]);
          // Follow is a surface button, and the brand button with the check once following.
          expect(boxOf(follow).style.backgroundColor, name).toBe(
            written(fixture.following ? color[theme].brand : color[theme].surface),
          );
          expect(wordsOf(follow), name).toBe(fixture.following ? 'Following' : 'Follow');
          // Bookmark is the icon alone, filled once bookmarked; framed on the office page only.
          expect(bookmark.textContent, name).toBe('');
          expect(bookmark.querySelector('[style*="border-width"]') !== null, name).toBe(
            fixture.layout === 'sticky' || fixture.layout === 'stacked',
          );
          expect(bookmark.querySelector('path')?.getAttribute('d'), name).toBe(BOOKMARK);
          expect(bookmark.querySelector('path')?.getAttribute('fill') !== 'none', name).toBe(
            fixture.bookmarked,
          );
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the office states, the post states, then the states of a feed card', () => {
    expect(Object.keys(STATES)).toEqual([
      ...STATE_NAMES.slice(0, -2),
      ...DISCUSS_STATE_NAMES,
      ...STATE_NAMES.slice(-2),
      ...POST_STATE_NAMES,
      ...SINGLE_STATE_NAMES,
      ...LOCATION_STATE_NAMES,
      ...REPOST_STATE_NAMES,
    ]);
    expect(STATES.single).toMatchObject({ kind: 'single', label: 'See the 5 offices' });
    expect(STATES.singleStates).toMatchObject({ kind: 'single', label: 'See the states' });
    expect(STATES.singleLong.kind).toBe('single');
    expect(STATES.location).toMatchObject({
      kind: 'location',
      primaryLabel: 'Use my location',
      secondaryLabel: 'Type an address',
    });
    expect(STATES.postReposted).toMatchObject({ kind: 'post', reposted: true, canRepost: true });
    expect(STATES.postRepostDisabled).toMatchObject({ kind: 'post', canRepost: false });
    for (const state of [
      ...SINGLE_STATE_NAMES,
      ...LOCATION_STATE_NAMES,
      ...REPOST_STATE_NAMES,
    ] as const) {
      expect(STATES[state].testID, state).toMatch(/^gallery\.action-row-[a-z0-9-]+$/);
    }
    for (const state of STATE_NAMES) {
      expect(ALL[state].kind, state).toBe('office');
      expect(ALL[state].itemKey, state).toBe('fixture-office');
    }
    // Each layout holds Run idle, running and three reasons it cannot be taken.
    for (const [prefix, rowLayout] of [
      ['row', undefined],
      ['sticky', 'sticky'],
      ['stacked', 'stacked'],
    ] as const) {
      const runs = {
        RunIdle: { state: 'idle' },
        Running: { state: 'running' },
        UnavailableClosed: { state: 'unavailable', label: 'Filing closed' },
        UnavailableNoElection: { state: 'unavailable', label: 'No date yet' },
        UnavailablePlaceholder: { state: 'unavailable', label: 'No filing details yet' },
      } as const;
      for (const [suffix, run] of Object.entries(runs)) {
        const fixture = FIXTURES[`${prefix}${suffix}`];
        expect(fixture?.run, `${prefix}${suffix}`).toEqual(run);
        expect(fixture?.layout, `${prefix}${suffix}`).toBe(rowLayout);
        expect(fixture, `${prefix}${suffix}`).toMatchObject({
          following: false,
          bookmarked: false,
        });
      }
    }
    expect(STATES.stickyTight).toMatchObject({ layout: 'sticky', run: { state: 'idle' } });
    expect(STATES.runningFollowingBookmarked).toMatchObject({
      run: { state: 'running' },
      following: true,
      bookmarked: true,
    });
    expect(STATES.withPartTestIDs.testID).toBe('office.actions');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const part = ids(fixture);
      // The row is no group of its own: three buttons, each with a name.
      expect(root.getAttribute('role'), state).toBeNull();
      for (const button of within(root).getAllByRole('button')) {
        expect(button.getAttribute('aria-label') ?? '', state).not.toBe('');
      }
      expect(screen.getByTestId(part.run).getAttribute('aria-label'), state).toContain(RUN_LONG);
      expect(screen.getByTestId(part.follow).getAttribute('aria-label'), state).toBe(
        fixture.following ? 'Following' : 'Follow',
      );
      expect(screen.getByTestId(part.bookmark).getAttribute('aria-label'), state).toBe(
        fixture.bookmarked ? 'Bookmarked' : 'Bookmark',
      );
      // The twin under a button, and the layer of Run's glow, are never read.
      for (const hidden of root.querySelectorAll('[aria-hidden="true"]')) {
        expect(hidden.querySelectorAll('[role], [aria-label]'), state).toHaveLength(0);
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      if (state !== 'withPartTestIDs') {
        expect(fixture.testID, state).toMatch(/^gallery\.action-row-/);
      }
      // Everything a person can press carries an id.
      for (const button of within(root).getAllByRole('button')) {
        expect(button.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    renderWithProviders(<Live fixture={STATES.rowRunIdle} />, { reducedMotion: true });
    const root = screen.getByTestId(STATES.rowRunIdle.testID);
    const part = ids(STATES.rowRunIdle);
    fireEvent.click(screen.getByTestId(part.follow));
    // The done state fades in where it stands: nothing is scaled or turned.
    const fades = watch(SETTLED_MS, () => stampFade(screen.getByTestId(part.follow), root));
    expect(Math.min(...fades)).toBeLessThan(1);
    expect(fades.at(-1)).toBe(1);
    expect(movedIn(root)).toEqual([]);
    expect(stampScale(screen.getByTestId(part.follow), root)).toBe(1);
    // The commitment is still felt.
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'medium' }]);
  });

  it('the way into the discussion stands after Follow, in a form there is room for', () => {
    const asked = (
      fixture: OfficeRowProps,
      width: number,
      textScale: 1 | 1.3 = 1,
    ): { forms: DiscussForm[]; ids: (string | null)[] } => {
      const forms: DiscussForm[] = [];
      layout.width = width;
      const root = draw(
        {
          ...fixture,
          discuss: (form) => {
            forms.push(form);
            return fixture.discuss?.(form);
          },
        },
        { textScale },
      );
      return {
        forms,
        ids: within(root)
          .getAllByRole('button')
          .map((button) => button.getAttribute('data-testid')),
      };
    };
    const { stickyDiscuss, stackedDiscuss } = STATES;
    const word = { look: 'button', size: 'lg', fullWidth: false };
    const sign = { ...word, look: 'icon' };
    // A small phone, and any phone with larger text, has the sign alone; Run and Follow keep words.
    for (const [width, textScale, form] of [
      [360, 1, sign],
      [360, 1.3, sign],
      [430, 1.3, sign],
      [390, 1, word],
      [430, 1, word],
      [820, 1, word],
      [820, 1.3, word],
    ] as const) {
      const where = `${String(width)} ${String(textScale)}`;
      const { forms, ids: order } = asked(stickyDiscuss, width, textScale);
      expect(forms, where).toEqual([form]);
      expect(order, where).toEqual([
        `${stickyDiscuss.testID}-run`,
        `${stickyDiscuss.testID}-follow`,
        `${stickyDiscuss.testID}-entry`,
      ]);
      expect(wordsOf(screen.getByTestId(`${stickyDiscuss.testID}-follow`)), where).toBe('Follow');
    }
    // "Filing closed" would break into two lines beside three words: the sign gives it the room.
    const closed = {
      ...stickyDiscuss,
      run: { state: 'unavailable', label: 'Filing closed' },
    } as unknown as typeof stickyDiscuss;
    expect(asked(closed, 390).forms).toEqual([sign]);
    expect(asked(closed, 820).forms).toEqual([word]);
    // The card beside the page has room for every word.
    const card = asked(stackedDiscuss, 1440);
    expect(card.forms).toEqual([{ look: 'button', size: 'md', fullWidth: true }]);
    expect(card.ids).toEqual([
      `${stackedDiscuss.testID}-run`,
      `${stackedDiscuss.testID}-follow`,
      `${stackedDiscuss.testID}-entry`,
    ]);
    // A bar with none keeps no place for it.
    expect(draw({ ...stickyDiscuss, discuss: null }).children).toHaveLength(2);
  });

  it('Run is always in its slot', () => {
    expectTypeOf<RunSlot['state']>().toEqualTypeOf<'idle' | 'running' | 'unavailable'>();
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const part = ids(fixture);
      const run = screen.getByTestId(part.run);
      const follow = screen.getByTestId(part.follow);
      const bookmark = screen.getByTestId(part.bookmark);
      // Three slots, each holding its own control and nothing of another's.
      const slots = [run, follow, bookmark].map((control) => slotOf(control, root));
      expect(new Set(slots).size, state).toBe(3);
      // Bookmark keeps its fixed slot, and Follow never takes the room of two.
      expect(slots[2]?.style.width, state).toBe(`${String(size.target)}px`);
      expect(slots[1]?.style.flexGrow, state).not.toBe('2');
      if (fixture.layout === 'stacked') {
        // Run across the card, then Follow filling the second row beside Bookmark.
        expect(root.children, state).toHaveLength(2);
        expect(root.children[0]?.contains(run), state).toBe(true);
        expect(slots[1]?.style.flexGrow, state).toBe('1');
      } else {
        expect([...root.children], state).toEqual(slots);
        // Under a card Run and Follow are equal; in the bar Run takes the free width.
        expect(slots[0]?.style.flexGrow, state).toBe('1');
        expect(slots[1]?.style.flexGrow, state).toBe(fixture.layout === 'sticky' ? '' : '1');
      }
    }
    // The row: 60 points at least, 8 above and below, 8 between slots, the card's padding at its sides.
    const row = draw(STATES.rowRunIdle);
    expect(row.style.flexDirection).toBe('row');
    expect(row.style.minHeight).toBe(`${String(size.actionRow)}px`);
    expect(row.style.paddingTop).toBe(`${String(space.x2)}px`);
    expect(row.style.columnGap).toBe(`${String(space.x2)}px`);
    expect(row.style.paddingLeft).toBe(`${String(space.cardPadding)}px`);
    // The same inside a card at every width.
    layout.width = 1440;
    expect(draw(STATES.rowRunIdle).style.paddingLeft).toBe(`${String(space.cardPadding)}px`);
  });

  it('idle reads Run', () => {
    // Under a card the word is short; its name is the sentence.
    draw(STATES.rowRunIdle);
    const row = screen.getByTestId(ids(STATES.rowRunIdle).run);
    expect(screen.getByRole('button', { name: RUN_LONG })).toBe(row);
    expect(wordsOf(row)).toBe('Run');
    // In the bar and in the action card it is the sentence.
    for (const state of ['stickyRunIdle', 'stackedRunIdle'] as const) {
      draw(STATES[state]);
      const run = screen.getByTestId(ids(STATES[state]).run);
      expect(screen.getByRole('button', { name: RUN_LONG }), state).toBe(run);
      expect(wordsOf(run), state).toBe(RUN_LONG);
    }
    // The bar's Run shortens where the window is tight; its name does not.
    layout.isTight = true;
    draw(STATES.stickyTight);
    const tight = screen.getByTestId(ids(STATES.stickyTight).run);
    expect(wordsOf(tight)).toBe('Run');
    expect(tight.getAttribute('aria-label')).toBe(RUN_LONG);
    layout.isTight = false;

    // Idle is the accent button on its own glow, with no icon; it holds no state.
    for (const theme of ['light', 'dark'] as const) {
      draw(STATES.rowRunIdle, { theme });
      const idle = screen.getByTestId(ids(STATES.rowRunIdle).run);
      expect(idle.getAttribute('aria-pressed'), theme).toBeNull();
      expect(idle.querySelectorAll('path'), theme).toHaveLength(0);
      expect(boxOf(idle).style.backgroundColor, theme).toBe(written(color[theme].accent));
      expect(boxOf(idle).style.boxShadow, theme).toBe(drawnShadow(theme, 'run'));
    }
    // A press on Run reaches the caller. The haptic waits for the run to land.
    const pressed = vi.fn();
    draw({ ...STATES.rowRunIdle, onRun: pressed });
    fireEvent.click(screen.getByTestId(ids(STATES.rowRunIdle).run));
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([]);
  });

  it('running reads Running', () => {
    for (const state of ['rowRunning', 'stickyRunning', 'stackedRunning'] as const) {
      const onRun = vi.fn();
      draw({ ...STATES[state], onRun });
      const part = ids(STATES[state]);
      const running = screen.getByTestId(part.run);
      // The brand button with the check, selected, and named by what it shows and the long form.
      expect(wordsOf(running), state).toBe('Running');
      expect(running.getAttribute('aria-label'), state).toBe(`Running. ${RUN_LONG}`);
      expect(running.getAttribute('aria-pressed'), state).toBe('true');
      expect(nativeProps(part.run)['accessibilityState'], state).toMatchObject({ selected: true });
      expect(running.querySelector('path')?.getAttribute('d'), state).toBe(CHECK);
      expect(running.querySelectorAll('path'), state).toHaveLength(1);
      expect(boxOf(running).style.backgroundColor, state).toBe(written(color.light.brand));
      // Its press opens the plan through the caller.
      fireEvent.click(running);
      expect(onRun, state).toHaveBeenCalledTimes(1);
    }
    expect(hapticsFake.calls).toEqual([]);
  });

  it('unavailable says why', () => {
    const reasons = {
      UnavailableClosed: 'Filing closed',
      UnavailableNoElection: 'No date yet',
      UnavailablePlaceholder: 'No filing details yet',
    } as const;
    for (const prefix of ['row', 'sticky', 'stacked'] as const) {
      for (const [suffix, reason] of Object.entries(reasons)) {
        const state = `${prefix}${suffix}`;
        const fixture = FIXTURES[state];
        if (fixture === undefined) {
          throw new Error(`no fixture named ${state}`);
        }
        const onRun = vi.fn();
        draw({ ...fixture, onRun });
        const part = ids(fixture);
        const run = screen.getByTestId(part.run);
        // A disabled button whose words are the reason: grey, never dashed, never hidden, no glow.
        expect(wordsOf(run), state).toBe(reason);
        expect(run.getAttribute('aria-disabled'), state).toBe('true');
        expect(boxOf(run).style.backgroundColor, state).toBe(written(color.light.disabledBg));
        expect(boxOf(run).style.borderStyle, state).not.toBe('dashed');
        expect(boxOf(run).style.boxShadow, state).toBe('');
        expect(run.querySelectorAll('path'), state).toHaveLength(0);
        // The reason is read once, in the name, on the web and on a phone alike.
        expect(nativeProps(part.run)['aria-label'], state).toBe(`${reason}. ${RUN_LONG}`);
        expect(nativeProps(part.run)['accessibilityHint'], state).toBeUndefined();
        fireEvent.click(run);
        expect(onRun, state).not.toHaveBeenCalled();
      }
    }
    expect(hapticsFake.calls).toEqual([]);
  });

  it('what Run shows is in its name', () => {
    // Every state of Run in every layout, at both widths of the bar's label.
    const runs = [
      { state: 'idle' },
      { state: 'running' },
      { state: 'unavailable', label: 'Filing closed' },
    ] as const;
    for (const rowLayout of ['row', 'sticky', 'stacked'] as const) {
      for (const run of runs) {
        for (const isTight of [false, true]) {
          layout.isTight = isTight;
          const fixture: OfficeRowProps = { ...STATES.rowRunIdle, layout: rowLayout, run };
          draw(fixture);
          const button = screen.getByTestId(ids(fixture).run);
          const where = `${rowLayout} ${run.state} ${isTight ? 'tight' : 'wide'}`;
          const shown = wordsIn(wordsOf(button));
          const named = wordsIn(button.getAttribute('aria-label') ?? '');
          expect(shown.length, where).toBeGreaterThan(0);
          // The words a person sees stand together in the name a screen reader says.
          const starts = named.map((_, at) => at).filter((at) => at + shown.length <= named.length);
          expect(
            starts.some((at) => shown.every((word, offset) => word === named[at + offset])),
            `${where}: "${shown.join(' ')}" in "${named.join(' ')}"`,
          ).toBe(true);
          // What it shows leads the name, and the long form is always in it.
          expect(named.slice(0, shown.length), where).toEqual(shown);
          expect(button.getAttribute('aria-label'), where).toContain(RUN_LONG);
        }
      }
    }
    layout.isTight = false;
  });

  it('Follow and Bookmark names and states', () => {
    draw(STATES.runningFollowingBookmarked);
    const done = ids(STATES.runningFollowingBookmarked);
    const follow = screen.getByTestId(done.follow);
    expect(screen.getByRole('button', { name: 'Following' })).toBe(follow);
    expect(wordsOf(follow)).toBe('Following');
    expect(follow.getAttribute('aria-pressed')).toBe('true');
    expect(follow.querySelector('path')?.getAttribute('d')).toBe(CHECK);
    expect(nativeProps(done.follow)['accessibilityHint']).toBe('Press to stop following');
    expect(nativeProps(done.follow)['accessibilityState']).toMatchObject({ selected: true });
    const bookmark = screen.getByTestId(done.bookmark);
    expect(screen.getByRole('button', { name: 'Bookmarked' })).toBe(bookmark);
    expect(bookmark.getAttribute('aria-pressed')).toBe('true');
    expect(nativeProps(done.bookmark)['accessibilityState']).toMatchObject({ selected: true });

    draw(STATES.rowRunIdle);
    const idle = ids(STATES.rowRunIdle);
    const unfollowed = screen.getByTestId(idle.follow);
    expect(screen.getByRole('button', { name: 'Follow' })).toBe(unfollowed);
    expect(unfollowed.getAttribute('aria-pressed')).toBe('false');
    expect(unfollowed.querySelectorAll('path')).toHaveLength(0);
    expect(nativeProps(idle.follow)['accessibilityHint']).toBeUndefined();
    const unmarked = screen.getByTestId(idle.bookmark);
    expect(screen.getByRole('button', { name: 'Bookmark' })).toBe(unmarked);
    expect(unmarked.getAttribute('aria-pressed')).toBe('false');

    // A press reaches the caller; the row holds no truth of its own.
    const onToggleFollow = vi.fn();
    const onToggleBookmark = vi.fn();
    draw({ ...STATES.rowRunIdle, onToggleFollow, onToggleBookmark });
    fireEvent.click(screen.getByTestId(idle.follow));
    fireEvent.click(screen.getByTestId(idle.bookmark));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    expect(onToggleBookmark).toHaveBeenCalledTimes(1);
    expect(wordsOf(screen.getByTestId(idle.follow))).toBe('Follow');
  });

  it('a control with nothing to do is not drawn, in the row, the bar and the card', () => {
    const none = { onToggleFollow: null, onToggleBookmark: null } as const;
    for (const layout of ['row', 'sticky', 'stacked'] as const) {
      const props = { ...STATES.rowRunIdle, layout, ...none };
      expect(within(draw(props)).getAllByRole('button'), layout).toEqual([
        screen.getByTestId(ids(props).run),
      ]);
      const followed = { ...props, following: true, onToggleFollow: (): void => undefined };
      expect(within(draw(followed)).getAllByRole('button'), layout).toHaveLength(2);
      expect(screen.getByTestId(ids(props).follow).textContent, layout).toBe('Following');
    }
  });

  it('slots keep their size', () => {
    // A done state changes nothing that sizes a slot.
    expect(slotShapes(STATES.runningFollowingBookmarked)).toEqual(slotShapes(STATES.rowRunIdle));
    expect(slotShapes(STATES.rowRunning)).toEqual(slotShapes(STATES.rowRunIdle));
    expect(slotShapes(STATES.stickyRunning)).toEqual(slotShapes(STATES.stickyRunIdle));
    expect(slotShapes(STATES.stackedRunning)).toEqual(slotShapes(STATES.stackedRunIdle));
    expect(slotShapes({ ...STATES.stickyRunIdle, following: true, bookmarked: true })).toEqual(
      slotShapes(STATES.stickyRunIdle),
    );

    // Under Follow stands what its other state draws: no height, never seen, never read.
    const idleRoot = draw(STATES.rowRunIdle);
    const idleFollow = screen.getByTestId(ids(STATES.rowRunIdle).follow);
    const idleTwin = twinOf(idleFollow, idleRoot);
    expect(idleTwin?.style.height).toBe('0px');
    expect(idleTwin?.style.overflow).toBe('hidden');
    expect(idleTwin?.getAttribute('aria-hidden')).toBe('true');
    expect(idleTwin?.textContent).toBe('Following');
    expect(idleTwin?.querySelector('path')?.getAttribute('d')).toBe(CHECK);
    // The twin's box is the button's: 16 at each side and the outline's width.
    const idleBox = idleTwin?.firstElementChild;
    expect(idleBox instanceof HTMLElement ? idleBox.style.paddingLeft : '').toBe(
      `${String(space.x4 + rule.hairline)}px`,
    );
    expect(idleBox instanceof HTMLElement ? idleBox.style.columnGap : '').toBe(
      `${String(space.x2)}px`,
    );
    // The button fills the lock, so it is as wide as the wider of the two.
    expect(idleFollow.parentElement?.style.alignSelf).toBe('stretch');

    const doneRoot = draw(STATES.runningFollowingBookmarked);
    const doneTwin = twinOf(
      screen.getByTestId(ids(STATES.runningFollowingBookmarked).follow),
      doneRoot,
    );
    expect(doneTwin?.textContent).toBe('Follow');
    expect(doneTwin?.querySelectorAll('path')).toHaveLength(0);

    // Run is locked the same way in the bar and the action card, where it is not an equal slot.
    for (const prefix of ['sticky', 'stacked'] as const) {
      const idle = STATES[`${prefix}RunIdle`];
      const running = STATES[`${prefix}Running`];
      const root = draw(idle);
      expect(twinOf(screen.getByTestId(ids(idle).run), root)?.textContent, prefix).toBe('Running');
      const done = draw(running);
      expect(twinOf(screen.getByTestId(ids(running).run), done)?.textContent, prefix).toBe(
        RUN_LONG,
      );
    }
    // Under a card the slots are equal whatever they hold, and Run needs no twin.
    const row = draw(STATES.rowRunIdle);
    expect(twinOf(screen.getByTestId(ids(STATES.rowRunIdle).run), row)).toBeNull();
    // Bookmark's slot is its target: it has no words to lock.
    expect(twinOf(screen.getByTestId(ids(STATES.rowRunIdle).bookmark), row)).toBeNull();
  });

  it('part ids', () => {
    const named = draw(STATES.withPartTestIDs);
    expect(named.getAttribute('data-testid')).toBe('office.actions');
    expect(within(named).getByTestId('office.run-button').getAttribute('aria-label')).toBe(
      RUN_LONG,
    );
    expect(within(named).getByTestId('office.follow-button').getAttribute('aria-label')).toBe(
      'Follow',
    );
    expect(within(named).getByTestId('office.bookmark-button').getAttribute('aria-label')).toBe(
      'Bookmark',
    );
    expect(screen.queryByTestId('office.actions-run')).toBeNull();

    // Without them each part takes the row's id and its own name.
    const derived = draw(STATES.rowRunIdle);
    for (const part of ['run', 'follow', 'bookmark'] as const) {
      expect(within(derived).getByTestId(`gallery.action-row-row-run-idle-${part}`)).toBeDefined();
    }
    // A screen may name one part and leave the rest.
    const mixed = draw({ ...STATES.rowRunIdle, partTestIDs: { follow: 'office.follow-button' } });
    expect(within(mixed).getByTestId('office.follow-button')).toBeDefined();
    expect(within(mixed).getByTestId('gallery.action-row-row-run-idle-run')).toBeDefined();
    expect(within(mixed).getByTestId('gallery.action-row-row-run-idle-bookmark')).toBeDefined();
  });

  it('stamp and haptic only when turning on', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    const part = ids(STATES.rowRunIdle);
    const { rerender } = renderWithProviders(<Live fixture={STATES.rowRunIdle} />);
    const root = screen.getByTestId(STATES.rowRunIdle.testID);
    const followScale = (): number => stampScale(screen.getByTestId(part.follow), root);
    const bookmarkScale = (): number => stampScale(screen.getByTestId(part.bookmark), root);
    // A mount plays nothing.
    expect(watch(SETTLED_MS, followScale).every((value) => value === 1)).toBe(true);

    // Follow: the done state lands from the done scale, once, with the medium haptic.
    fireEvent.click(screen.getByTestId(part.follow));
    expect(wordsOf(screen.getByTestId(part.follow))).toBe('Following');
    const landing = watch(SETTLED_MS, followScale);
    expect(Math.max(...landing)).toBeGreaterThan(1);
    expect(Math.max(...landing)).toBeLessThanOrEqual(motion.scale.done);
    expect(landing.at(-1)).toBe(1);
    expect(watch(SETTLED_MS, followScale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'medium' }]);
    // Its neighbour did not stamp with it.
    expect(bookmarkScale()).toBe(1);

    // Undoing cuts back: no stamp, no haptic.
    vi.advanceTimersByTime(HAPTIC_GAP_MS);
    fireEvent.click(screen.getByTestId(part.follow));
    expect(wordsOf(screen.getByTestId(part.follow))).toBe('Follow');
    expect(watch(SETTLED_MS, followScale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'medium' }]);

    // Bookmark: the filled icon lands the same way with the light haptic, and its undo is still.
    fireEvent.click(screen.getByTestId(part.bookmark));
    expect(screen.getByTestId(part.bookmark).getAttribute('aria-label')).toBe('Bookmarked');
    const marked = watch(SETTLED_MS, bookmarkScale);
    expect(Math.max(...marked)).toBeGreaterThan(1);
    expect(marked.at(-1)).toBe(1);
    expect(followScale()).toBe(1);
    expect(hapticsFake.calls).toEqual([
      { method: 'impact', weight: 'medium' },
      { method: 'impact', weight: 'light' },
    ]);
    vi.advanceTimersByTime(HAPTIC_GAP_MS);
    fireEvent.click(screen.getByTestId(part.bookmark));
    expect(watch(SETTLED_MS, bookmarkScale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toHaveLength(2);

    // A row that arrives done, as a list's row handed another office does, plays nothing.
    rerender(
      <Live fixture={{ ...STATES.runningFollowingBookmarked, itemKey: 'another-office' }} />,
    );
    const other = screen.getByTestId(STATES.runningFollowingBookmarked.testID);
    const arrived = ids(STATES.runningFollowingBookmarked);
    const scales = watch(SETTLED_MS, () =>
      Math.max(
        stampScale(screen.getByTestId(arrived.run), other),
        stampScale(screen.getByTestId(arrived.follow), other),
        stampScale(screen.getByTestId(arrived.bookmark), other),
      ),
    );
    expect(scales.every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toHaveLength(2);
  });

  it('a done state a screen sets stamps without a press', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    const part = ids(STATES.rowRunIdle);
    const { rerender } = renderWithProviders(<ActionRow {...STATES.rowRunIdle} />);
    const root = screen.getByTestId(STATES.rowRunIdle.testID);
    const followScale = (): number => stampScale(screen.getByTestId(part.follow), root);
    rerender(<ActionRow {...STATES.rowRunIdle} following={true} />);
    const landing = watch(SETTLED_MS, followScale);
    expect(Math.max(...landing)).toBeGreaterThan(1);
    expect(landing.at(-1)).toBe(1);
    // The same props again start no second run, and turning off plays nothing.
    rerender(<ActionRow {...STATES.rowRunIdle} following={true} />);
    expect(watch(SETTLED_MS, followScale).every((value) => value === 1)).toBe(true);
    rerender(<ActionRow {...STATES.rowRunIdle} following={false} />);
    expect(watch(SETTLED_MS, followScale).every((value) => value === 1)).toBe(true);
    // Follow's haptic belongs to the press.
    expect(hapticsFake.calls).toEqual([]);
  });

  it('MO-run plays once on the change', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    const part = ids(STATES.rowRunIdle);
    const { rerender } = renderWithProviders(<ActionRow {...STATES.rowRunIdle} />);
    const root = screen.getByTestId(STATES.rowRunIdle.testID);
    const glow = glowOf(root);
    const runScale = (): number => stampScale(screen.getByTestId(part.run), root);
    // Idle: the button stands on its own glow, and the layer draws nothing, so no shadow is stacked.
    expect(glow.style.boxShadow).toBe('');
    expect(watch(SETTLED_MS, runScale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([]);

    rerender(<ActionRow {...STATES.rowRunIdle} run={{ state: 'running' }} />);
    // The success haptic, once, as "Running" is drawn.
    expect(wordsOf(screen.getByTestId(part.run))).toBe('Running');
    expect(hapticsFake.calls).toEqual([SUCCESS]);
    // The layer takes Run's glow as the button loses it, and fades out with it over the fade.
    expect(glow.style.boxShadow).toBe(drawnShadow('light', 'run'));
    expect(glow.style.opacity).toBe('0');
    // "Running" starts at the run scale, larger than any other done state, and lands at rest.
    const landing = watch(SETTLED_MS, runScale);
    expect(landing[0]).toBeGreaterThan(motion.scale.done);
    expect(Math.max(...landing)).toBeLessThanOrEqual(motion.scale.run);
    expect(Math.max(...landing)).toBe(landing[0]);
    expect(landing.at(-1)).toBe(1);
    // A pop, not a bounce: past its size at rest by under a tenth of the pop, and nothing is turned.
    expect(1 - Math.min(...landing)).toBeLessThan((motion.scale.run - 1) / 10);
    expect(movedIn(root)).toEqual([]);
    // The same props again play nothing more.
    rerender(<ActionRow {...STATES.rowRunIdle} run={{ state: 'running' }} />);
    expect(watch(SETTLED_MS, runScale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([SUCCESS]);

    // A run that ends cuts back: the layer is clear again, nothing stamps and nothing is felt.
    rerender(<ActionRow {...STATES.rowRunIdle} />);
    expect(wordsOf(screen.getByTestId(part.run))).toBe('Run');
    expect(glow.style.boxShadow).toBe('');
    expect(watch(SETTLED_MS, runScale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([SUCCESS]);

    // Running again plays again: once for each change.
    rerender(<ActionRow {...STATES.rowRunIdle} run={{ state: 'running' }} />);
    expect(Math.max(...watch(SETTLED_MS, runScale))).toBeGreaterThan(motion.scale.done);
    expect(hapticsFake.calls).toEqual([SUCCESS, SUCCESS]);
  });

  it('a row first drawn running plays nothing, and neither does a run that could not be taken', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    // An office page that opens on a running office, and a list's row handed one.
    for (const state of ['rowRunning', 'stickyRunning', 'stackedRunning'] as const) {
      const root = draw(STATES[state]);
      const run = (): number => stampScale(screen.getByTestId(ids(STATES[state]).run), root);
      expect(
        watch(SETTLED_MS, run).every((value) => value === 1),
        state,
      ).toBe(true);
      // Its glow is gone from the first frame.
      expect(glowOf(root).style.opacity, state).toBe('0');
    }
    const { rerender } = renderWithProviders(
      <ActionRow {...STATES.rowRunIdle} itemKey="first-office" />,
    );
    rerender(<ActionRow {...STATES.rowRunning} itemKey="second-office" />);
    const other = screen.getByTestId(STATES.rowRunning.testID);
    const arrived = (): number => stampScale(screen.getByTestId(ids(STATES.rowRunning).run), other);
    expect(watch(SETTLED_MS, arrived).every((value) => value === 1)).toBe(true);
    // Only taking Run plays: an office that closes and one that is then found running do not.
    rerender(<ActionRow {...STATES.rowUnavailableClosed} itemKey="second-office" />);
    rerender(
      <ActionRow
        {...STATES.rowUnavailableClosed}
        run={{ state: 'running' }}
        itemKey="second-office"
      />,
    );
    const closed = screen.getByTestId(STATES.rowUnavailableClosed.testID);
    const found = (): number =>
      stampScale(screen.getByTestId(ids(STATES.rowUnavailableClosed).run), closed);
    expect(watch(SETTLED_MS, found).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([]);
  });

  it('reduced motion', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    const part = ids(STATES.stickyRunIdle);
    const { rerender } = renderWithProviders(<ActionRow {...STATES.stickyRunIdle} />, {
      reducedMotion: true,
    });
    const root = screen.getByTestId(STATES.stickyRunIdle.testID);
    rerender(<ActionRow {...STATES.stickyRunIdle} run={{ state: 'running' }} />);
    // The commitment is still felt, once.
    expect(hapticsFake.calls).toEqual([SUCCESS]);
    // "Running" fades in where it stands over the one short fade: nothing is scaled, turned or moved.
    const fades = watch(SETTLED_MS, () => stampFade(screen.getByTestId(part.run), root));
    expect(Math.min(...fades)).toBeLessThan(1);
    expect(fades.at(-1)).toBe(1);
    // Over by the fade's length, give or take two frames.
    expect((fades.findLastIndex((value) => value < 1) + 1) * STEP_MS).toBeLessThanOrEqual(
      motion.duration.fade + 4 * STEP_MS,
    );
    expect(movedIn(root)).toEqual([]);
    // The glow goes with it.
    expect(glowOf(root).style.opacity).toBe('0');
    expect(hapticsFake.calls).toEqual([SUCCESS]);
  });

  it('neighbours do not move', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    for (const prefix of ['row', 'sticky', 'stacked'] as const) {
      cleanup();
      const idle = STATES[`${prefix}RunIdle`];
      const part = ids(idle);
      const { rerender } = renderWithProviders(<ActionRow {...idle} />);
      const root = screen.getByTestId(idle.testID);
      // What lays a neighbour out: its slot's flex and width, and every style of its own box.
      const boxes = (): string[] =>
        [part.follow, part.bookmark].map((id) => {
          const control = screen.getByTestId(id);
          const slot = slotOf(control, root);
          return JSON.stringify({
            slot: [
              slot.style.flexGrow,
              slot.style.flexShrink,
              slot.style.flexBasis,
              slot.style.width,
            ],
            box: control.getAttribute('style'),
            scale: stampScale(control, root),
          });
        });
      const runSlot = (): string => {
        const slot = slotOf(screen.getByTestId(part.run), root);
        return [
          slot.style.flexGrow,
          slot.style.flexShrink,
          slot.style.flexBasis,
          slot.style.width,
        ].join('|');
      };
      const before = boxes();
      const slotBefore = runSlot();
      rerender(<ActionRow {...idle} run={{ state: 'running' }} />);
      // In the frame of the change, while the stamp lands, and at rest.
      expect(boxes(), prefix).toEqual(before);
      for (let elapsed = 0; elapsed < SETTLED_MS; elapsed += STEP_MS * 10) {
        act(() => {
          vi.advanceTimersByTime(STEP_MS * 10);
        });
        expect(boxes(), `${prefix} at ${String(elapsed)}`).toEqual(before);
      }
      // Run's own slot is as it was: only what is inside it changed.
      expect(runSlot(), prefix).toBe(slotBefore);
      rerender(<ActionRow {...idle} />);
      expect(boxes(), prefix).toEqual(before);
      vi.advanceTimersByTime(HAPTIC_GAP_MS);
    }
  });

  it('the sticky bar fills the bottom inset', () => {
    const inset = { top: 47, right: 0, bottom: 34, left: 0 };
    const within34 = (props: OfficeRowProps): HTMLElement => {
      cleanup();
      renderWithProviders(
        <SafeAreaInsetsContext.Provider value={inset}>
          <ActionRow {...props} />
        </SafeAreaInsetsContext.Provider>,
      );
      return screen.getByTestId(props.testID);
    };
    const bar = within34(STATES.stickyRunIdle);
    expect(bar.style.paddingBottom).toBe(`${String(space.x3 + 34)}px`);
    expect(bar.style.paddingTop).toBe(`${String(space.x3)}px`);
    // The tab bar's ground under a soft hairline, above the content it stands over.
    expect(bar.style.backgroundColor).toBe(written(color.light.tabBarBg));
    expect(bar.style.borderTopWidth).toBe(`${String(rule.hairline)}px`);
    expect(bar.style.borderTopColor).toBe(written(color.light.ruleSoft));
    expect(bar.style.zIndex).toBe(String(z.sticky));
    expect(bar.style.paddingLeft).toBe(`${String(gutter.narrow)}px`);
    // A bar wider than the page's content keeps its buttons in the content's place.
    expect(draw({ ...STATES.stickyRunIdle, sideRoom: 40 }).style.paddingLeft).toBe(
      `${String(gutter.narrow + 40)}px`,
    );
    // With no inset the bar keeps its own 12.
    expect(draw(STATES.stickyRunIdle).style.paddingBottom).toBe(`${String(space.x3)}px`);
    // No other layout reads the inset.
    expect(within34(STATES.rowRunIdle).style.paddingBottom).toBe(`${String(space.x2)}px`);
    expect(within34(STATES.stackedRunIdle).style.paddingBottom).toBe('');

    // Run takes the free width, Follow its locked width, Bookmark its slot.
    const three = draw(STATES.stickyRunIdle);
    const shapes = [...three.children].map((slot) =>
      slot instanceof HTMLElement
        ? [slot.style.flexGrow, slot.style.flexShrink, slot.style.width]
        : [],
    );
    expect(shapes).toEqual([
      ['1', '1', ''],
      ['', '0', ''],
      ['', '', `${String(size.target)}px`],
    ]);

    // The action card: Run across the card, then Follow and Bookmark on a second row.
    const card = draw(STATES.stackedRunIdle);
    const stacked = ids(STATES.stackedRunIdle);
    expect(card.style.rowGap).toBe(`${String(space.x2)}px`);
    expect(card.children).toHaveLength(2);
    expect(card.children[0]?.contains(screen.getByTestId(stacked.run))).toBe(true);
    expect(card.children[1]?.contains(screen.getByTestId(stacked.follow))).toBe(true);
    expect(card.children[1]?.contains(screen.getByTestId(stacked.bookmark))).toBe(true);
  });

  it('the bar and the action card hold a large Run and a framed Bookmark, and no row does', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      const part = ids(fixture);
      const inBar = fixture.layout === 'sticky';
      const onPage = inBar || fixture.layout === 'stacked';
      const high = (large: boolean): string =>
        `${String(large ? size.buttonLarge : size.button)}px`;
      // Run in each of its states; Follow is as high as it in the bar, where it stands beside it.
      expect(boxOf(screen.getByTestId(part.run)).style.minHeight, state).toBe(high(onPage));
      expect(boxOf(screen.getByTestId(part.follow)).style.minHeight, state).toBe(high(inBar));
      // Bookmark is a raised surface disc on the office page, and the bare icon everywhere else.
      const disc = screen
        .getByTestId(part.bookmark)
        .querySelector<HTMLElement>('[style*="border-width"]');
      expect(disc !== null, state).toBe(onPage);
      if (disc !== null) {
        expect(disc.style.backgroundColor, state).toBe(written(color.light.surface));
        expect(disc.style.boxShadow, state).toBe(drawnShadow('light', 'raised'));
      }
    }
  });

  it('renders every post state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of EVERY_POST_STATE) {
          const fixture = POSTS[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const part = postIds(fixture);
          // Like, comment, repost and share, left to right. Never a fifth control.
          expect(within(root).getAllByRole('button'), name).toEqual(
            [part.like, part.comment, part.repost, part.share].map((id) => screen.getByTestId(id)),
          );
          // The heart is filled once liked, in the text color.
          const heart = screen.getByTestId(part.like).querySelector('path');
          expect(heart?.getAttribute('stroke'), name).toBe(color[theme].text);
          expect(heart?.getAttribute('fill') !== 'none', name).toBe(fixture.liked);
          // The row is the card's: its height, its padding, and nothing drawn round it.
          expect(root.style.minHeight, name).toBe(`${String(size.actionRow)}px`);
          expect(root.style.paddingLeft, name).toBe(`${String(space.cardPadding)}px`);
          expect(root.style.borderTopWidth, name).toBe('');
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the post fixtures', () => {
    for (const state of POST_STATE_NAMES) {
      expect(POSTS[state].kind, state).toBe('post');
      expect(POSTS[state].itemKey, state).toBe('fixture-post');
      // Reposting cannot be taken yet.
      expect(POSTS[state].canRepost, state).toBe(false);
      expect(POSTS[state].reposted, state).toBe(false);
    }
    expect(STATES.postIdle).toMatchObject({ liked: false, likeCount: 48, commentCount: 12 });
    expect(STATES.postIdle.repostCount).toBe(0);
    expect(STATES.postLiked).toMatchObject({ liked: true, likeCount: 49 });
    expect(STATES.postNoCounts).toMatchObject({ likeCount: 0, commentCount: 0, repostCount: 0 });
    expect(STATES.postLargeCounts).toMatchObject({ likeCount: 12_400, commentCount: 10_250 });
    expect(STATES.postPagePartIds.repostCount).toBe(3);
    for (const state of ['postIdle', 'postLiked', 'postNoCounts', 'postLargeCounts'] as const) {
      expect(STATES[state].testID, state).toMatch(TEST_ID);
    }
  });

  it('post controls are named with their counts', () => {
    draw(STATES.postIdle);
    const part = postIds(STATES.postIdle);
    const like = screen.getByRole('button', { name: 'Like, 48 likes' });
    expect(like).toBe(screen.getByTestId(part.like));
    expect(like.getAttribute('aria-pressed')).toBe('false');
    expect(like.textContent).toBe('48');
    expect(screen.getByRole('button', { name: 'Comments, 12 comments' })).toBe(
      screen.getByTestId(part.comment),
    );
    expect(screen.getByTestId(part.comment).textContent).toBe('12');
    // A count of 0 takes the plural form.
    expect(screen.getByTestId(part.repost).getAttribute('aria-label')).toBe('Repost, 0 reposts');
    expect(screen.getByRole('button', { name: 'Share' })).toBe(screen.getByTestId(part.share));
    expect(screen.getByTestId(part.share).textContent).toBe('');
    // Each control is a target of the smallest size at least, and the count is tabular.
    for (const id of Object.values(part)) {
      const box = screen.getByTestId(id).querySelector<HTMLElement>('[style*="min-height"]');
      expect(box?.style.minHeight, id).toBe(`${String(size.target)}px`);
    }
    const count = within(like).getByText('48');
    expect(count.style.fontVariant).toContain('tabular-nums');
    expect(count.style.color).toBe(written(color.light.text));

    // Liked: the same control says so, with its count.
    draw(STATES.postLiked);
    const liked = screen.getByRole('button', { name: 'Like, 49 likes' });
    expect(liked.getAttribute('aria-pressed')).toBe('true');
    // One of each reads the singular.
    draw({ ...STATES.postIdle, likeCount: 1, commentCount: 1, repostCount: 1 });
    expect(screen.getByTestId(part.like).getAttribute('aria-label')).toBe('Like, 1 like');
    expect(screen.getByTestId(part.comment).getAttribute('aria-label')).toBe('Comments, 1 comment');
    expect(screen.getByTestId(part.repost).getAttribute('aria-label')).toBe('Repost, 1 repost');
  });

  it('comment and share call their own handlers', () => {
    const onOpenComments = vi.fn();
    const onShare = vi.fn();
    const onToggleLike = vi.fn();
    draw({ ...STATES.postIdle, onOpenComments, onShare, onToggleLike });
    const part = postIds(STATES.postIdle);
    fireEvent.click(screen.getByTestId(part.comment));
    fireEvent.click(screen.getByTestId(part.share));
    expect(onOpenComments).toHaveBeenCalledTimes(1);
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onToggleLike).not.toHaveBeenCalled();
    // Neither is felt.
    expect(hapticsFake.calls).toEqual([]);
  });

  it('a count of 0 is not drawn', () => {
    draw(STATES.postNoCounts);
    const part = postIds(STATES.postNoCounts);
    for (const id of Object.values(part)) {
      expect(screen.getByTestId(id).textContent, id).toBe('');
    }
    expect(screen.queryByTestId('gallery.action-row-post-no-counts-repost-count')).toBeNull();
    // The name still says the count.
    expect(screen.getByTestId(part.like).getAttribute('aria-label')).toBe('Like, 0 likes');
  });

  it('large counts are compact', () => {
    draw(STATES.postLargeCounts);
    const part = postIds(STATES.postLargeCounts);
    expect(screen.getByTestId(part.like).textContent).toBe('12.4K');
    expect(screen.getByTestId(part.comment).textContent).toBe('10.3K');
    // The name says the count as it is drawn, then the whole count.
    const nameOf = (id: string): string | null => screen.getByTestId(id).getAttribute('aria-label');
    expect(nameOf(part.like)).toBe('12.4K. Like, 12,400 likes');
    expect(nameOf(part.comment)).toBe('10.3K. Comments, 10,250 comments');
    // One short of ten thousand is written out, and the name holds it as written.
    draw({ ...STATES.postIdle, likeCount: 9_999, commentCount: 10_000 });
    expect(screen.getByTestId(postIds(STATES.postIdle).like).textContent).toBe('9,999');
    expect(nameOf(postIds(STATES.postIdle).like)).toBe('Like, 9,999 likes');
    expect(screen.getByTestId(postIds(STATES.postIdle).comment).textContent).toBe('10K');
  });

  it('a like stamps once, on the press that likes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    const onToggle = vi.fn();
    const part = postIds(STATES.postIdle);
    const { rerender } = renderWithProviders(
      <LivePost fixture={STATES.postIdle} onToggle={onToggle} />,
    );
    const like = (): HTMLElement => screen.getByTestId(part.like);
    const scale = (): number => heartScale(like());
    // A mount plays nothing.
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    expect(burstShapes(like())).toEqual([]);

    // The press that likes: the filled heart lands from the like scale, four shapes leave it, and
    // it is felt once.
    fireEvent.click(like());
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(like().getAttribute('aria-label')).toBe('Like, 49 likes');
    expect(like().querySelector('path')?.getAttribute('fill')).not.toBe('none');
    expect(burstShapes(like())).toHaveLength(4);
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'light' }]);
    const landing: number[] = [];
    const shapes: number[] = [];
    for (let elapsed = 0; elapsed < SETTLED_MS; elapsed += STEP_MS) {
      act(() => {
        vi.advanceTimersByTime(STEP_MS);
      });
      landing.push(scale());
      shapes.push(burstShapes(like()).length);
    }
    expect(Math.max(...landing)).toBeGreaterThan(1);
    expect(Math.max(...landing)).toBeLessThanOrEqual(motion.scale.like);
    expect(landing.at(-1)).toBe(1);
    // The four shapes travel together and are cut at the end of the burst.
    const travelled = shapes.filter((count) => count > 0);
    expect(travelled.every((count) => count === 4)).toBe(true);
    expect(travelled.length * STEP_MS).toBeLessThan(motion.duration.burst);
    expect(travelled.length * STEP_MS).toBeGreaterThanOrEqual(motion.duration.burst - 2 * STEP_MS);
    expect(shapes.at(-1)).toBe(0);

    // The press that takes the like back cuts to the outline: no stamp, no shape, no haptic.
    fireEvent.click(like());
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(like().querySelector('path')?.getAttribute('fill')).toBe('none');
    expect(burstShapes(like())).toEqual([]);
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toHaveLength(1);

    // A like that arrives from data plays nothing: the same row told it is liked, and a row handed
    // another post that is.
    rerender(<ActionRow {...STATES.postIdle} liked={true} likeCount={49} />);
    expect(burstShapes(like())).toEqual([]);
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    rerender(<ActionRow {...STATES.postLiked} itemKey="another-post" />);
    const other = screen.getByTestId(postIds(STATES.postLiked).like);
    expect(burstShapes(other)).toEqual([]);
    expect(watch(SETTLED_MS, () => heartScale(other)).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toHaveLength(1);
  });

  it('the shapes leave toward the four corners', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    renderWithProviders(<LivePost fixture={STATES.postIdle} onToggle={() => undefined} />);
    const like = screen.getByTestId(postIds(STATES.postIdle).like);
    fireEvent.click(like);
    act(() => {
      vi.advanceTimersByTime(motion.duration.burst / 2);
    });
    const moves = burstShapes(like).map((shape) => {
      const found = /^translateX\((-?[0-9.]+)px\) translateY\((-?[0-9.]+)px\)$/.exec(
        shape.style.transform,
      );
      return found === null ? null : [Math.sign(Number(found[1])), Math.sign(Number(found[2]))];
    });
    // Top left, top right, bottom right, bottom left.
    expect(moves).toEqual([
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]);
    // No shape is larger than the burst shape, and none travels past the burst distance.
    for (const shape of burstShapes(like)) {
      expect(parseFloat(shape.style.width)).toBeLessThanOrEqual(size.burstShape);
      expect(parseFloat(shape.style.height)).toBeLessThanOrEqual(size.burstShape);
      const [x, y] = [...shape.style.transform.matchAll(/(-?[0-9.]+)px/g)].map((found) =>
        Number(found[1]),
      );
      expect(Math.hypot(x ?? 0, y ?? 0)).toBeLessThanOrEqual(motion.distance.burst);
      expect(Number(shape.style.opacity)).toBeLessThan(1);
    }
  });

  it('no burst under reduced motion', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    renderWithProviders(<LivePost fixture={STATES.postIdle} onToggle={() => undefined} />, {
      reducedMotion: true,
    });
    const root = screen.getByTestId(STATES.postIdle.testID);
    const like = screen.getByTestId(postIds(STATES.postIdle).like);
    fireEvent.click(like);
    expect(burstShapes(like)).toEqual([]);
    // The filled heart fades in where it stands over the one short fade.
    const fades = watch(SETTLED_MS, () => Number(heartOf(like).style.opacity));
    expect(Math.min(...fades)).toBeLessThan(1);
    expect(fades.at(-1)).toBe(1);
    expect((fades.findLastIndex((value) => value < 1) + 1) * STEP_MS).toBeLessThanOrEqual(
      motion.duration.fade + 4 * STEP_MS,
    );
    expect(movedIn(root)).toEqual([]);
    expect(burstShapes(like)).toEqual([]);
    // The like is still felt.
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'light' }]);
  });

  it('repost keeps its place, drawn disabled, where it cannot be taken', () => {
    const onToggleRepost = vi.fn();
    draw({ ...STATES.postPagePartIds, onToggleRepost });
    const repost = screen.getByTestId('gallery.post-repost-button');
    expect(repost.getAttribute('aria-disabled')).toBe('true');
    expect(repost.getAttribute('tabindex')).toBe('-1');
    expect(repost.getAttribute('aria-label')).toBe('Repost, 3 reposts');
    fireEvent.click(repost);
    expect(onToggleRepost).not.toHaveBeenCalled();
    // The icon and the count are in the disabled color.
    expect(repost.querySelector('path')?.getAttribute('stroke')).toBe(color.light.disabledText);
    const count = screen.getByTestId('gallery.post-repost-count');
    expect(count.textContent).toBe('3');
    expect(count.style.color).toBe(written(color.light.disabledText));
    expect(nativeProps('gallery.post-repost-button')['disabled']).toBe(true);

    // Where it can be taken it is a control like its neighbours, and a press toggles it.
    draw({ ...STATES.postPagePartIds, canRepost: true, onToggleRepost });
    const open = screen.getByTestId('gallery.post-repost-button');
    expect(open.getAttribute('aria-disabled')).toBeNull();
    expect(open.getAttribute('tabindex')).toBe('0');
    expect(open.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(open);
    expect(onToggleRepost).toHaveBeenCalledTimes(1);
    // The press asks for the repost; nothing is felt until the post turns reposted (MO-follow).
    expect(hapticsFake.calls).toEqual([]);
    expect(screen.getByTestId('gallery.post-repost-count').style.color).toBe(
      written(color.light.text),
    );

    // Reposted: the icon in the color that reads on brand, on its brand block.
    draw({ ...STATES.postPagePartIds, canRepost: true, reposted: true });
    const done = screen.getByTestId('gallery.post-repost-button');
    expect(done.getAttribute('aria-pressed')).toBe('true');
    expect(done.querySelector('path')?.getAttribute('stroke')).toBe(color.light.onBrand);
    const block = done.querySelector<HTMLElement>(
      `[style*="width: ${String(size.repostBlock)}px"]`,
    );
    expect(block?.style.backgroundColor).toBe(written(color.light.brand));
    expect(block?.style.height).toBe(`${String(size.repostBlock)}px`);
  });

  it('the end of the row holds the dots of a carousel, and the row keeps its height', () => {
    const post = STATES.postIdle;
    draw({ ...post, page: { count: 1, index: 0 } });
    expect(screen.queryByTestId(`${post.testID}-dots`)).toBeNull();
    draw({ ...post, page: { count: 10, index: 9 } });
    // A phone has room for five: the last five, with the one in view among them.
    const dots = screen.getByTestId(`${post.testID}-dots`);
    expect(dots.getAttribute('aria-hidden')).toBe('true');
    expect([...dots.children].map((dot) => (dot as HTMLElement).style.width)).toEqual([
      ...Array.from({ length: 4 }, () => `${String(size.pageDot.rest)}px`),
      `${String(size.pageDot.current)}px`,
    ]);
  });

  it('no bookmark on posts', () => {
    for (const state of EVERY_POST_STATE) {
      const root = draw(POSTS[state]);
      expect(screen.queryByTestId(`${POSTS[state].testID}-bookmark`), state).toBeNull();
      expect(within(root).queryByLabelText('Bookmark'), state).toBeNull();
      // The slot stays at the right edge, empty, as wide as a target.
      const slot = root.lastElementChild;
      expect(slot instanceof HTMLElement && slot.style.width, state).toBe(
        `${String(size.target)}px`,
      );
      expect(slot?.childElementCount, state).toBe(0);
      expect(root.childElementCount, state).toBe(2);
    }
  });

  it('the row is the same whatever its state', () => {
    // What places each control: the row's own box and each control's box, without their counts.
    const shape = (props: PostRowProps): string[] => {
      const root = draw(props);
      const controls = root.firstElementChild;
      return [
        root.style.minHeight,
        root.style.paddingLeft,
        controls instanceof HTMLElement ? controls.style.marginLeft : '',
        ...Object.values(postIds(props)).map((id) => {
          const box = screen.getByTestId(id).querySelector<HTMLElement>('[style*="min-height"]');
          return `${box?.style.minHeight ?? ''} ${box?.style.paddingLeft ?? ''} ${box?.style.columnGap ?? ''}`;
        }),
      ];
    };
    const idle = shape(STATES.postIdle);
    expect(shape(STATES.postLiked)).toEqual(idle);
    expect(shape(STATES.postNoCounts)).toEqual(idle);
    expect(shape({ ...STATES.postIdle, canRepost: true, reposted: true })).toEqual(idle);
  });

  it('repost stamps only on the press that reposts', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    const onToggle = vi.fn();
    const fixture = { ...STATES.postIdle, canRepost: true };
    const part = postIds(fixture);
    const { rerender } = renderWithProviders(<LiveRepost fixture={fixture} onToggle={onToggle} />);
    const repost = (): HTMLElement => screen.getByTestId(part.repost);
    const scale = (): number => repostScale(repost());
    // A mount plays nothing, and nothing is on a block yet.
    expect(repostBlock(repost())).toBeNull();
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([]);

    // The press that reposts: the icon on its brand block lands from the done scale, once, and is
    // felt once.
    fireEvent.click(repost());
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(repost().getAttribute('aria-pressed')).toBe('true');
    expect(repostBlock(repost())?.style.backgroundColor).toBe(written(color.light.brand));
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'medium' }]);
    const landing = watch(SETTLED_MS, scale);
    expect(Math.max(...landing)).toBeGreaterThan(1);
    expect(Math.max(...landing)).toBeLessThanOrEqual(motion.scale.done);
    expect(landing.at(-1)).toBe(1);
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    // Neither neighbour stamped with it, and the control is as wide as it was.
    expect(heartScale(screen.getByTestId(part.like))).toBe(1);

    // The press that takes the repost back cuts to the plain icon: no stamp, no haptic.
    fireEvent.click(repost());
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(repost().getAttribute('aria-pressed')).toBe('false');
    expect(repostBlock(repost())).toBeNull();
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toHaveLength(1);

    // A repost that arrives from data plays nothing: the same row told it is reposted, and a row
    // handed another post that is.
    rerender(<ActionRow {...fixture} reposted={true} repostCount={1} />);
    expect(repostBlock(repost())).not.toBeNull();
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    rerender(<ActionRow {...STATES.postReposted} itemKey="another-post" />);
    const other = (): HTMLElement => screen.getByTestId(postIds(STATES.postReposted).repost);
    expect(repostBlock(other())).not.toBeNull();
    expect(watch(SETTLED_MS, () => repostScale(other())).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toHaveLength(1);

    // In a cell handed another post, the first press that reposts stamps again, once.
    rerender(<LiveRepost fixture={{ ...fixture, itemKey: 'a-third-post' }} onToggle={onToggle} />);
    vi.advanceTimersByTime(HAPTIC_GAP_MS);
    fireEvent.click(repost());
    const again = watch(SETTLED_MS, scale);
    expect(Math.max(...again)).toBeGreaterThan(1);
    expect(again.at(-1)).toBe(1);
    expect(hapticsFake.calls).toHaveLength(2);
  });

  it('the repost control is selected when reposted', () => {
    draw({ ...STATES.postIdle, canRepost: true, reposted: true, repostCount: 12 });
    const done = screen.getByTestId(postIds(STATES.postIdle).repost);
    expect(done.getAttribute('aria-pressed')).toBe('true');
    expect(done.getAttribute('aria-label')).toBe('Repost, 12 reposts');
    expect(nativeProps(postIds(STATES.postIdle).repost)['accessibilityState']).toMatchObject({
      selected: true,
    });
    draw({ ...STATES.postIdle, canRepost: true, reposted: false, repostCount: 12 });
    const idle = screen.getByTestId(postIds(STATES.postIdle).repost);
    expect(idle.getAttribute('aria-pressed')).toBe('false');
    expect(nativeProps(postIds(STATES.postIdle).repost)['accessibilityState']).toMatchObject({
      selected: false,
    });
  });

  it('a repost confirmed in a dialog stamps when the post turns reposted, not at the press', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    const onToggleRepost = vi.fn();
    const fixture = { ...STATES.postIdle, canRepost: true, onToggleRepost };
    const part = postIds(fixture);
    const { rerender } = renderWithProviders(<ActionRow {...fixture} />);
    const repost = (): HTMLElement => screen.getByTestId(part.repost);
    const scale = (): number => repostScale(repost());

    // The press opens the dialog: the post is not reposted yet, so nothing lands and nothing is felt.
    fireEvent.click(repost());
    expect(onToggleRepost).toHaveBeenCalledTimes(1);
    expect(repostBlock(repost())).toBeNull();
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([]);

    // The dialog confirms: the block lands from the done scale, once, and is felt once.
    rerender(<ActionRow {...fixture} reposted={true} repostCount={1} />);
    expect(repost().getAttribute('aria-pressed')).toBe('true');
    expect(repostBlock(repost())?.style.backgroundColor).toBe(written(color.light.brand));
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'medium' }]);
    const landing = watch(SETTLED_MS, scale);
    expect(Math.max(...landing)).toBeGreaterThan(1);
    expect(Math.max(...landing)).toBeLessThanOrEqual(motion.scale.done);
    expect(landing.at(-1)).toBe(1);

    // A refusal puts the post back with no motion; the line sent again lands again.
    rerender(<ActionRow {...fixture} reposted={false} repostCount={0} />);
    expect(repostBlock(repost())).toBeNull();
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toHaveLength(1);
    rerender(<ActionRow {...fixture} reposted={true} repostCount={1} />);
    const again = watch(SETTLED_MS, scale);
    expect(Math.max(...again)).toBeGreaterThan(1);
    expect(again.at(-1)).toBe(1);
    expect(hapticsFake.calls).toHaveLength(2);

    // A cell handed another post that is reposted, with no press on it, plays nothing.
    rerender(<ActionRow {...fixture} itemKey="another-post" reposted={false} repostCount={0} />);
    rerender(<ActionRow {...fixture} itemKey="another-post" reposted={true} repostCount={1} />);
    expect(repostBlock(repost())).not.toBeNull();
    expect(watch(SETTLED_MS, scale).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toHaveLength(2);
  });

  it('repost under reduced motion fades', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    cleanup();
    const fixture = { ...STATES.postIdle, canRepost: true };
    renderWithProviders(<LiveRepost fixture={fixture} onToggle={() => undefined} />, {
      reducedMotion: true,
    });
    const root = screen.getByTestId(fixture.testID);
    const repost = screen.getByTestId(postIds(fixture).repost);
    fireEvent.click(repost);
    // The block fades in where it stands over the one short fade: nothing is scaled or moved.
    const fades = watch(SETTLED_MS, () => Number(repostBlock(repost)?.style.opacity ?? '1'));
    expect(Math.min(...fades)).toBeLessThan(1);
    expect(fades.at(-1)).toBe(1);
    expect((fades.findLastIndex((value) => value < 1) + 1) * STEP_MS).toBeLessThanOrEqual(
      motion.duration.fade + 4 * STEP_MS,
    );
    expect(movedIn(root)).toEqual([]);
    // The repost is still felt.
    expect(hapticsFake.calls).toEqual([{ method: 'impact', weight: 'medium' }]);
  });

  it('a repost that cannot be taken is neither stamped nor felt', () => {
    vi.useFakeTimers();
    vi.setSystemTime(clock);
    const onToggleRepost = vi.fn();
    draw({ ...STATES.postRepostDisabled, onToggleRepost });
    const repost = screen.getByTestId(postIds(STATES.postRepostDisabled).repost);
    fireEvent.click(repost);
    expect(onToggleRepost).not.toHaveBeenCalled();
    expect(repostBlock(repost)).toBeNull();
    expect(watch(SETTLED_MS, () => repostScale(repost)).every((value) => value === 1)).toBe(true);
    expect(hapticsFake.calls).toEqual([]);
    // Its count is drawn, in the disabled color, in its place.
    expect(repost.textContent).toBe('3');
  });

  it('renders the states of a title page and a prompt', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of [...SINGLE_STATE_NAMES, ...LOCATION_STATE_NAMES] as const) {
          const fixture = STATES[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The row is the card's: its height, its padding, and nothing drawn round it.
          expect(root.style.minHeight, name).toBe(`${String(size.actionRow)}px`);
          expect(root.style.paddingLeft, name).toBe(`${String(space.cardPadding)}px`);
          expect(root.style.columnGap, name).toBe(`${String(space.x2)}px`);
          expect(root.style.borderTopWidth, name).toBe('');
          // Every button has a name, a role and an id, and the first is the brand's.
          const buttons = within(root).getAllByRole('button');
          expect(buttons, name).toHaveLength(fixture.kind === 'single' ? 1 : 2);
          for (const button of buttons) {
            expect(button.getAttribute('data-testid') ?? '', name).toMatch(TEST_ID);
            expect(wordsOf(button), name).not.toBe('');
          }
          const [first] = buttons;
          expect(first === undefined ? '' : boxOf(first).style.backgroundColor, name).toBe(
            written(color[theme].brand),
          );
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('single has one primary button and an empty third slot', () => {
    const onPress = vi.fn();
    for (const state of SINGLE_STATE_NAMES) {
      const fixture = SINGLES[state];
      const root = draw({ ...fixture, onPress });
      // One button, named by its label, under the row's own id.
      const button = screen.getByRole('button', { name: fixture.label });
      expect(within(root).getAllByRole('button'), state).toEqual([button]);
      expect(button.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(root.getAttribute('data-testid'), state).toBe(`${fixture.testID}-row`);
      // It spans the two slots: the one box that takes the free width, then the slot left empty,
      // as wide as a target, at the right edge. Nothing to bookmark, and no fourth thing.
      expect(root.childElementCount, state).toBe(2);
      const [span, slot] = [...root.children];
      expect(span instanceof HTMLElement && span.style.flexGrow, state).toBe('1');
      expect(span?.contains(button), state).toBe(true);
      expect(slot instanceof HTMLElement && slot.style.width, state).toBe(
        `${String(size.target)}px`,
      );
      expect(slot?.childElementCount, state).toBe(0);
      expect(within(root).queryByLabelText('Bookmark'), state).toBeNull();
      expect(movedIn(root), state).toEqual([]);
    }
    expect(screen.getByRole('button', { name: STATES.singleLong.label })).toBeDefined();
    // A press reaches the caller, once, and is not felt.
    draw({ ...STATES.single, onPress });
    onPress.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'See the 5 offices' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([]);
    // Given an address in place of a handler, the button is a link to it.
    const { onPress: _onPress, ...plain } = STATES.single;
    draw({ ...plain, href: '/office/fixture-county-treasurer' });
    const link = screen.getByTestId(STATES.single.testID);
    expect(link.getAttribute('role')).toBe('link');
    expect(link.getAttribute('href')).toBe('/office/fixture-county-treasurer');
  });

  it('location has two buttons and an empty third slot', () => {
    const onPrimary = vi.fn();
    const onSecondary = vi.fn();
    const fixture = LOCATIONS.location;
    const root = draw({ ...fixture, onPrimary, onSecondary });
    const primary = screen.getByRole('button', { name: 'Use my location' });
    const secondary = screen.getByRole('button', { name: 'Type an address' });
    expect(within(root).getAllByRole('button')).toEqual([primary, secondary]);
    expect(primary.getAttribute('data-testid')).toBe(`${fixture.testID}-primary`);
    expect(secondary.getAttribute('data-testid')).toBe(`${fixture.testID}-secondary`);
    // The brand button, then the surface one.
    expect(boxOf(primary).style.backgroundColor).toBe(written(color.light.brand));
    expect(boxOf(secondary).style.backgroundColor).toBe(written(color.light.surface));
    // Two equal slots, then the slot left empty at the right edge.
    expect(root.childElementCount).toBe(3);
    const [first, second, slot] = [...root.children];
    for (const equal of [first, second]) {
      expect(equal instanceof HTMLElement && equal.style.flexGrow).toBe('1');
      expect(equal instanceof HTMLElement && equal.style.minWidth).toBe('0px');
    }
    expect(slot instanceof HTMLElement && slot.style.width).toBe(`${String(size.target)}px`);
    expect(slot?.childElementCount).toBe(0);
    expect(within(root).queryByLabelText('Bookmark')).toBeNull();
    fireEvent.click(primary);
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onSecondary).not.toHaveBeenCalled();
    fireEvent.click(secondary);
    expect(onSecondary).toHaveBeenCalledTimes(1);
    expect(onPrimary).toHaveBeenCalledTimes(1);
    // Neither is felt.
    expect(hapticsFake.calls).toEqual([]);
  });

  it('the three rows under a card share one grid', () => {
    // What places each child of a row: its share of the free width, or its fixed width.
    const grid = (props: ActionRowProps): string[] => {
      const root = draw(props);
      return [
        `${root.style.minHeight} ${root.style.paddingLeft} ${root.style.paddingTop} ${root.style.columnGap}`,
        ...[...root.children].map((slot) =>
          slot instanceof HTMLElement ? `${slot.style.flexGrow} ${slot.style.width}` : '',
        ),
      ];
    };
    const office = grid(STATES.rowRunIdle);
    expect(office).toHaveLength(4);
    // A prompt's two buttons stand where Run and Follow do, and the empty slot where Bookmark does.
    expect(grid(STATES.location)).toEqual(office);
    // A title page's one button takes the two slots; the frame and the third slot are the same.
    const single = grid(STATES.single);
    expect(single[0]).toBe(office[0]);
    expect(single.slice(1)).toEqual([office[1], office[3]]);
  });

  it('registry ids', () => {
    const named = draw(STATES.postPagePartIds);
    expect(within(named).getByTestId('gallery.post-like').getAttribute('aria-label')).toBe(
      'Like, 48 likes',
    );
    expect(within(named).getByTestId('gallery.post-repost-button').getAttribute('aria-label')).toBe(
      'Repost, 3 reposts',
    );
    expect(within(named).getByTestId('gallery.post-repost-count').textContent).toBe('3');
    expect(screen.queryByTestId('gallery.action-row-post-page-part-ids-like')).toBeNull();
    expect(screen.queryByTestId('gallery.action-row-post-page-part-ids-repost')).toBeNull();
    // The parts a screen does not name take the row's id and their own name.
    expect(
      within(named).getByTestId('gallery.action-row-post-page-part-ids-comment'),
    ).toBeDefined();
    expect(within(named).getByTestId('gallery.action-row-post-page-part-ids-share')).toBeDefined();
    // Without any, every part does.
    const derived = draw({ ...STATES.postIdle, repostCount: 2 });
    for (const part of ['like', 'comment', 'repost', 'share', 'repost-count'] as const) {
      expect(within(derived).getByTestId(`gallery.action-row-post-idle-${part}`)).toBeDefined();
    }
  });
});

describe('the share control', () => {
  it('stands before the bookmark of an office row that can be shared, and takes no room elsewhere', () => {
    const onShare = vi.fn<() => void>();
    const plain = draw(STATES.rowRunIdle);
    const before = within(plain).getAllByRole('button');
    const root = draw({ ...STATES.rowRunIdle, onShare });
    const buttons = within(root).getAllByRole('button');
    expect(buttons).toHaveLength(before.length + 1);
    const share = within(root).getByRole('button', { name: 'Share' });
    expect(buttons.indexOf(share)).toBe(buttons.length - 2);
    fireEvent.click(share);
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('keeps its place, disabled, where a post cannot be shared', () => {
    const onShare = vi.fn<() => void>();
    const post = Object.values(STATES).find((state) => state.kind === 'post');
    if (post?.kind !== 'post') throw new Error('no post state');
    const root = draw({ ...post, onShare, canShare: false });
    const share = within(root).getByRole('button', { name: 'Share' });
    expect(share.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(share);
    expect(onShare).not.toHaveBeenCalled();
  });
});

import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { pressOrder } from './__fixtures__/following-link';
import { hitSlopFor } from './pressable';
import { RepostHeader } from './repost-header';
import type { RepostHeaderProps } from './repost-header';
import { GROUND, PREVIEW, STATES } from './repost-header.fixtures';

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

// The router's link, standing in a test: it gives its child the anchor a browser would get and
// follows it after the child's own press.
vi.mock('expo-router', async () => {
  const { FollowingLink } = await import('./__fixtures__/following-link');
  return { Link: FollowingLink };
});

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

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'repostedOne',
  'repostedTwo',
  'repostedMore',
  'sharedOffice',
  'longName',
] as const;

const ALL: Readonly<Record<StateName, RepostHeaderProps & { testID: string }>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
/** How the repost icon's drawing starts. */
const REPOST = 'M6.500 11V9.500A2.500 2.500 0 0 1 9 7h9';
const SHARER_PAGE = '/u/test_dana_okafor';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one header, in place of whatever was drawn before, and gives back the row its id names. */
function draw(
  props: RepostHeaderProps & { testID: string },
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  pressables.props = [];
  renderWithProviders(<RepostHeader {...props} />, options);
  return screen.getByTestId(props.testID);
}

/**
 * The row that holds the icon and the words: the header itself, or the box a link holds after the
 * clear one that reaches past it.
 */
function rowOf(header: HTMLElement): HTMLElement {
  const row = header.style.minHeight === '' ? header.lastElementChild : header;
  if (!(row instanceof HTMLElement)) {
    throw new Error('the header draws no row');
  }
  return row;
}

afterEach(() => {
  pressOrder.length = 0;
});

describe('RepostHeader', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const header = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // One caption line in the secondary color, whole: it wraps and is never cut.
          const line = within(header).getByText(props.text);
          expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(
            (typography.caption.style.fontSize ?? 0) * scale,
          );
          expect(line.className, name).not.toMatch(/textOverflow|whiteSpace/);
          expect(line.style.overflow, name).toBe('');
          // The small repost icon before it, in the same color, at the row's start.
          const row = rowOf(header);
          const icon = row.querySelector('svg');
          expect(icon?.getAttribute('width'), name).toBe(String(size.icon.small));
          expect(icon?.querySelector('path')?.getAttribute('stroke'), name).toBe(
            color[theme].textSecondary,
          );
          expect(row.firstElementChild?.contains(icon ?? null), name).toBe(true);
          // At least as high as the repost block, with the icon and the words apart by one step;
          // the row has no fixed height, so larger text and a second line make it taller.
          expect(row.style.minHeight, name).toBe(`${String(size.repostBlock)}px`);
          expect(row.style.height, name).toBe('');
          expect(row.style.columnGap, name).toBe(`${String(space.x2)}px`);
          expect(row.style.flexDirection, name).toBe('row');
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.repost-header-${kebab(state)}`);
    }
    expect(STATES.repostedOne.text).toBe('Reposted by Renee Castillo');
    expect(STATES.repostedTwo.text).toBe('Reposted by Renee Castillo and Dana Okafor');
    expect(STATES.repostedMore.text).toBe('Reposted by Renee Castillo and 2 others');
    expect(STATES.sharedOffice).toMatchObject({
      text: 'Dana Okafor shared an office',
      href: SHARER_PAGE,
    });
    // A name as long as one may be.
    expect(STATES.longName.text).toContain(
      'Alexandrina Montgomery-Fitzgerald of the Riverbend Neighbors',
    );
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const header = draw(props);
      const linked = 'href' in props;
      // A line that goes somewhere is a link named by its sentence; a plain line has no role and
      // is read with the item, as its text.
      expect(header.getAttribute('role'), state).toBe(linked ? 'link' : null);
      expect(header.getAttribute('aria-label'), state).toBe(linked ? props.text : null);
      expect(header.textContent, state).toBe(props.text);
      // The icon says nothing of its own.
      const icon = header.querySelector('svg');
      expect(icon?.closest('[aria-hidden="true"]'), state).not.toBeNull();
      expect(header.querySelectorAll('[role="img"]'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const header = draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(header.getAttribute('data-testid'), state).toBe(props.testID);
      expect(document.querySelectorAll('[data-testid]'), state).toHaveLength(1);
    }
    // A linked line whose caller names no id still has one for its target.
    cleanup();
    renderWithProviders(<RepostHeader text="Dana Okafor shared an office" href={SHARER_PAGE} />);
    expect(screen.getByRole('link').getAttribute('data-testid')).toBe('repost-header');
    // A plain line with none carries none.
    cleanup();
    renderWithProviders(<RepostHeader text="Reposted by Renee Castillo" />);
    expect(document.querySelectorAll('[data-testid]')).toHaveLength(0);
    expect(screen.getByText('Reposted by Renee Castillo')).toBeTruthy();
  });

  it('respects reduced motion', () => {
    // The line never moves, and a press on a linked one fills it and scales nothing (a row's press).
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const header = draw(ALL[state], { reducedMotion });
        fireEvent.pointerDown(header);
        fireEvent.mouseDown(header);
        for (const part of [header, ...header.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.animationName, state).toBe('');
          expect(['', '1'], state).toContain(part.style.opacity);
        }
      }
    }
  });

  it('is a link with a 44-point target when href is set', () => {
    const link = draw(STATES.sharedOffice);
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('role')).toBe('link');
    expect(link.getAttribute('href')).toBe(SHARER_PAGE);
    expect(screen.getByRole('link', { name: 'Dana Okafor shared an office' })).toBe(link);
    // The row is 28 high: slop above and below brings it to the smallest target, and none is
    // added at its sides, where the row is wider than one.
    const slop = (size.target - size.repostBlock) / 2;
    expect(hitSlopFor({ width: size.target, height: size.repostBlock })).toEqual({
      top: slop,
      bottom: slop,
      left: 0,
      right: 0,
    });
    const native = pressables.props.findLast(
      (props) => props['testID'] === STATES.sharedOffice.testID,
    );
    expect(native?.['hitSlop']).toEqual({ top: slop, bottom: slop, left: 0, right: 0 });
    // On the page the target itself reaches as far past the row, where there is no hit slop.
    const reach = link.firstElementChild;
    expect(reach instanceof HTMLElement && reach.style.position).toBe('absolute');
    expect(reach instanceof HTMLElement && reach.style.top).toBe(`${String(-slop)}px`);
    expect(reach instanceof HTMLElement && reach.style.bottom).toBe(`${String(-slop)}px`);
    // The row keeps room for its fill at each side, and its icon stays where a plain row's is.
    const row = link.lastElementChild;
    expect(row instanceof HTMLElement && row.style.paddingLeft).toBe(`${String(space.x2)}px`);
    expect(link.parentElement?.style.marginLeft).toBe(`${String(-space.x2)}px`);
    expect(link.parentElement?.style.marginRight).toBe(`${String(-space.x2)}px`);
    // A press goes to the address.
    fireEvent.click(link);
    expect(pressOrder).toEqual([`follow ${SHARER_PAGE}`]);
  });

  it('is plain text without href', () => {
    const header = draw(STATES.repostedOne);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(header.tagName).toBe('DIV');
    expect(header.hasAttribute('tabindex')).toBe(false);
    expect(header.hasAttribute('href')).toBe(false);
    expect(within(header).getByText('Reposted by Renee Castillo')).toBeTruthy();
    // No press target was made for it.
    expect(pressables.props).toEqual([]);
    // Nothing but the icon and the sentence: no avatar, no note.
    expect(header.childElementCount).toBe(2);
    expect(header.querySelector('path')?.getAttribute('d')).toContain(REPOST);
  });

  it('sets the testID on the row', () => {
    const plain = draw({ text: 'Reposted by Renee Castillo', testID: 'feed.repost-header' });
    expect(plain.getAttribute('data-testid')).toBe('feed.repost-header');
    expect(plain.textContent).toBe('Reposted by Renee Castillo');
    expect(plain).toBe(rowOf(plain));
    // A linked row carries it on its target, which holds the text.
    const linked = draw({
      text: 'Dana Okafor shared an office',
      href: SHARER_PAGE,
      testID: 'feed.repost-header',
    });
    expect(linked.getAttribute('role')).toBe('link');
    expect(linked.textContent).toBe('Dana Okafor shared an office');
    expect(screen.getAllByTestId('feed.repost-header')).toHaveLength(1);
  });
});

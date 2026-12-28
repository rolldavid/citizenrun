import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import { StatRow } from './stat-row';
import type { StatRowProps } from './stat-row';
import { GROUND, PREVIEW, STATES } from './stat-row.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['three', 'loggedOut', 'withPress', 'one', 'large', 'registryIds'] as const;

const ALL: Readonly<Record<StateName, StatRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PHONE = [390, 844] as const;
const WIDE = [1440, 900] as const;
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
  props: StatRowProps,
  options: RenderWithProvidersOptions = {},
  pressed = false,
): HTMLElement {
  cleanup();
  const row = <StatRow {...props} />;
  renderWithProviders(
    pressed ? <InteractionPreview state={{ pressed: true }}>{row}</InteractionPreview> : row,
    options,
  );
  return screen.getByTestId(props.testID);
}

/** The text a word is drawn in, whichever text it is part of. */
function textOf(row: HTMLElement, words: string): HTMLElement {
  return within(row).getByText(words);
}

/** The text a number is drawn in: the number is followed by the space before its word. */
function numberOf(row: HTMLElement, count: string): HTMLElement {
  return within(row).getByText((_content, element) =>
    [...(element?.childNodes ?? [])].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent === count,
    ),
  );
}

beforeEach(() => {
  setViewport(...WIDE);
});
afterEach(() => {
  setViewport(...WIDE);
});

describe('StatRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const [width, height] of [PHONE, WIDE]) {
      setViewport(width, height);
      for (const theme of ['light', 'dark'] as const) {
        for (const scale of [1, 1.3]) {
          for (const state of STATE_NAMES) {
            const fixture = ALL[state];
            const row = draw(fixture, { theme, textScale: scale });
            const name = `${state} ${theme} ${String(scale)} ${String(width)}`;
            // One row that wraps where the figures do not fit.
            expect(row.style.flexDirection, name).toBe('row');
            expect(row.style.flexWrap, name).toBe('wrap');
            for (const stat of fixture.stats) {
              // The number is the strong one, at full contrast, with figures of one width.
              const number = numberOf(row, stat.count);
              expect(number.style.fontFamily, name).toBe(typography.bodyStrong.style.fontFamily);
              expect(parseFloat(number.style.fontSize), name).toBeCloseTo(
                (typography.bodyStrong.style.fontSize ?? 0) * scale,
              );
              expect(number.style.color, name).toBe(written(color[theme].text));
              expect(number.style.fontVariantNumeric, name).toBe('tabular-nums');
              // Its word is the quieter face, at full contrast too.
              const word = textOf(row, stat.word);
              const role = width === PHONE[0] ? 'caption' : 'body';
              expect(word.style.fontFamily, name).toBe(typography[role].style.fontFamily);
              expect(parseFloat(word.style.fontSize), name).toBeCloseTo(
                (typography[role].style.fontSize ?? 0) * scale,
              );
            }
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.three.stats.map((stat) => stat.text)).toEqual([
      '4 posts',
      '31 followers',
      '58 following',
    ]);
    expect(STATES.one.stats.map((stat) => stat.text)).toEqual(['1 post']);
    expect(STATES.large.stats.map((stat) => stat.text)).toContain('12,400 followers');
    expect(STATES.registryIds.partTestIDs).toEqual({
      followers: 'gallery.profile-followers',
      following: 'gallery.profile-following',
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      // The row is no control and has no name of its own: its counts are read as they are drawn.
      expect(row.getAttribute('role'), state).toBeNull();
      expect(row.getAttribute('aria-label'), state).toBeNull();
      for (const stat of fixture.stats) {
        const target = textOf(row, stat.word).closest('[role="link"], [role="button"]');
        if ('href' in stat) {
          expect(target?.getAttribute('role'), state).toBe('link');
          expect(target?.getAttribute('aria-label'), state).toBe(stat.text);
        } else if ('onPress' in stat) {
          expect(target?.getAttribute('role'), state).toBe('button');
          expect(target?.getAttribute('aria-label'), state).toBe(stat.text);
        } else {
          expect(target, state).toBeNull();
        }
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(fixture.testID, state).toMatch(/^gallery\.stat-row-/);
      expect(row.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id.
      for (const element of row.querySelectorAll('[role="button"], [role="link"], a')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    // A count that is pressed moves a little; under reduced motion nothing in the row does.
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { reducedMotion: true }, true);
      for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
  });

  it('stats with links', () => {
    const row = draw(STATES.three);
    // The posts are counted and lead nowhere.
    const posts = textOf(row, 'posts');
    expect(posts.closest('a, [role="link"], [role="button"]')).toBeNull();
    // The followers and the following are links to their lists.
    const links = within(row).getAllByRole('link');
    expect(links).toHaveLength(2);
    const followers = screen.getByTestId('gallery.stat-row-three-followers');
    const following = screen.getByTestId('gallery.stat-row-three-following');
    expect(links).toEqual([followers, following]);
    expect(followers.tagName).toBe('A');
    expect(followers.getAttribute('href')).toBe('/u/renee.castillo/followers');
    expect(followers.textContent).toBe('31 followers');
    expect(following.tagName).toBe('A');
    expect(following.getAttribute('href')).toBe('/u/renee.castillo/following');
    expect(following.textContent).toBe('58 following');
    expect(within(row).queryAllByRole('button')).toHaveLength(0);
  });

  it('logged out', () => {
    const row = draw(STATES.loggedOut);
    expect(within(row).queryAllByRole('link')).toHaveLength(0);
    expect(within(row).queryAllByRole('button')).toHaveLength(0);
    expect(row.querySelectorAll('a, [tabindex]')).toHaveLength(0);
    // The counts are still read.
    expect(row.textContent).toBe('4 posts31 followers58 following');
  });

  it('stats with a press', () => {
    const onFollowers = vi.fn();
    const onFollowing = vi.fn();
    const pressed: StatRowProps = {
      ...STATES.withPress,
      stats: [
        { id: 'posts', count: '4', word: 'posts', text: '4 posts' },
        {
          id: 'followers',
          count: '31',
          word: 'followers',
          text: '31 followers',
          onPress: onFollowers,
        },
        {
          id: 'following',
          count: '58',
          word: 'following',
          text: '58 following',
          onPress: onFollowing,
        },
      ],
    };
    const row = draw(pressed);
    expect(textOf(row, 'posts').closest('[role="button"], [role="link"]')).toBeNull();
    // Buttons, and no links: they open a list over the page.
    expect(within(row).queryAllByRole('link')).toHaveLength(0);
    expect(row.querySelectorAll('a')).toHaveLength(0);
    const followers = within(row).getByRole('button', { name: '31 followers' });
    const following = within(row).getByRole('button', { name: '58 following' });
    expect(followers.getAttribute('data-testid')).toBe(`${STATES.withPress.testID}-followers`);
    expect(following.getAttribute('data-testid')).toBe(`${STATES.withPress.testID}-following`);
    fireEvent.click(followers);
    expect(onFollowers).toHaveBeenCalledTimes(1);
    expect(onFollowing).not.toHaveBeenCalled();
    fireEvent.click(following);
    expect(onFollowers).toHaveBeenCalledTimes(1);
    expect(onFollowing).toHaveBeenCalledTimes(1);

    // A screen's own ids take the place of the derived ones.
    const named = draw({
      ...pressed,
      partTestIDs: {
        followers: 'gallery.profile-followers',
        following: 'gallery.profile-following',
      },
    });
    expect(within(named).getByRole('button', { name: '31 followers' })).toBe(
      screen.getByTestId('gallery.profile-followers'),
    );
    expect(within(named).getByRole('button', { name: '58 following' })).toBe(
      screen.getByTestId('gallery.profile-following'),
    );
    expect(screen.queryByTestId(`${STATES.withPress.testID}-followers`)).toBeNull();
  });

  it('is read as its sentences, number then word, with nothing between two figures', () => {
    for (const [width, height] of [PHONE, WIDE]) {
      setViewport(width, height);
      const row = draw(STATES.three);
      expect(row.textContent).toBe('4 posts31 followers58 following');
      for (const stat of STATES.three.stats) {
        // Each figure is one element, whose text is the sentence a person hears.
        const word = textOf(row, stat.word);
        const figure = [...row.children].find((child) => child.contains(word));
        expect(figure?.textContent, stat.id).toBe(stat.text);
      }
      expect(row.children).toHaveLength(STATES.three.stats.length);
    }
  });

  it('on a phone the word stands under its number, and elsewhere beside it', () => {
    const stacked = (): boolean => {
      const row = draw(STATES.three);
      return !numberOf(row, '31').contains(textOf(row, 'followers'));
    };
    setViewport(...PHONE);
    expect(stacked()).toBe(true);
    setViewport(...WIDE);
    expect(stacked()).toBe(false);
  });

  it('registry ids', () => {
    const row = draw(STATES.registryIds);
    const followers = screen.getByTestId('gallery.profile-followers');
    const following = screen.getByTestId('gallery.profile-following');
    expect(within(row).getAllByRole('link')).toEqual([followers, following]);
    expect(followers.getAttribute('href')).toBe('/u/renee.castillo/followers');
    expect(following.getAttribute('href')).toBe('/u/renee.castillo/following');
    expect(screen.queryByTestId('gallery.stat-row-registry-ids-followers')).toBeNull();
  });
});

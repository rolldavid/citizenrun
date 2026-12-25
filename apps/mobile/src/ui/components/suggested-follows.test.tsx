import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import {
  OFFICE_FAMILY_TINT,
  OFFICE_ILLUSTRATION_FAMILY,
  color,
  radius,
  rule,
  size,
  space,
} from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FIXTURE_CHROME_STRINGS } from './__fixtures__/feed-chrome';
import { pressOrder } from './__fixtures__/following-link';
import { SUGGESTED_FOLLOWS_MAX, SuggestedFollows } from './suggested-follows';
import type { SuggestedFollowsProps } from './suggested-follows';
import { GROUND, PREVIEW, STATES } from './suggested-follows.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Neither a glyph nor an icon loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a row loads no asset');
  },
}));

// The image library does not load in this environment. This stands in for its view; C-Avatar's own
// test covers the photo.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
}));

// The router's link, standing in a test: it gives its child the anchor a browser would get and
// follows it after the child's own press, so a case reads the order of the two.
vi.mock('expo-router', async () => {
  const { FollowingLink } = await import('./__fixtures__/following-link');
  return { Link: FollowingLink };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'feedThree',
  'asideFive',
  'asideThree',
  'noPhoto',
  'withOffice',
  'withOfficeFollowing',
  'withOfficeLongName',
  'nameless',
  'personNoFollow',
  'longNames',
  'allFollowing',
] as const;

const ALL: Readonly<Record<StateName, SuggestedFollowsProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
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

/** Renders one module, in place of whatever was drawn before, and gives back its root. */
function draw(props: SuggestedFollowsProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<SuggestedFollows {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** What a row shows as its name: the name, or the handle after its sign. */
function shownOf(item: SuggestedFollowsProps['items'][number]): string {
  return item.name ?? `@${String(item.handle)}`;
}

/** The links of the module's rows, in order. */
function rowsOf(props: SuggestedFollowsProps): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[data-testid^="${props.testID}-row-"]`)];
}

afterEach(() => {
  pressOrder.length = 0;
});

describe('SuggestedFollows', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const root = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(within(root).getByText(props.title), name).toBeDefined();
          expect(rowsOf(props), name).toHaveLength(props.items.length);
          for (const item of props.items) {
            // The name at full contrast over the reason in the secondary color. In the right column
            // the reason keeps to three lines at the default text size; nothing else is cut.
            const title = within(root).getByText(shownOf(item));
            const line = within(root).getByText(item.line);
            expect(title.style.color, name).toBe(written(color[theme].text));
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
            expect(parseFloat(title.style.fontSize), name).toBeCloseTo(
              (typography.label.style.fontSize ?? 0) * scale,
            );
            expect(title.style.whiteSpace, name).not.toBe('nowrap');
            const held = props.placement === 'aside' && scale === 1;
            expect(line.style.getPropertyValue('-webkit-line-clamp'), name).toBe(held ? '3' : '');
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the eleven states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.suggested-follows-${kebab(state)}`);
      for (const item of ALL[state].items) {
        // An account's handle is plainly a test one.
        expect(item.handle === null || item.handle.startsWith('test_'), state).toBe(true);
      }
    }
    expect(STATES.feedThree.title).toBe(FIXTURE_CHROME_STRINGS.people);
    expect(STATES.feedThree.placement).toBe('feed');
    expect(STATES.feedThree.items.map((item) => item.kind)).toEqual(['person', 'person', 'user']);
    expect(STATES.feedThree.items.map((item) => item.following)).toEqual([false, true, false]);
    expect(STATES.asideFive.items).toHaveLength(5);
    expect(STATES.asideThree.items).toHaveLength(3);
    expect(STATES.noPhoto.items.every((item) => item.image === null)).toBe(true);
    expect(STATES.longNames.items[0].name).toHaveLength(60);
    expect(ALL.allFollowing.items.every((item) => item.following)).toBe(true);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const root = draw(props);
      // The head is a heading; each row is a link that says its name and its reason.
      expect(
        within(root).getByRole('heading', { level: 2, name: props.title }),
        state,
      ).toBeDefined();
      const links = within(root).getAllByRole('link');
      expect(
        links.map((link) => link.getAttribute('aria-label')),
        state,
      ).toEqual(props.items.map((item) => `${shownOf(item)}. ${item.line}`));
      // Each button names whom it follows.
      const followable = props.items.filter((item) => item.canFollow !== false);
      expect(
        within(root)
          .getAllByRole('button')
          .map((button) => button.getAttribute('aria-label')),
        state,
      ).toEqual(
        followable.map((item) =>
          item.following ? `Following ${shownOf(item)}` : `Follow ${shownOf(item)}`,
        ),
      );
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
        String(part.getAttribute('data-testid')),
      );
      expect(new Set(ids).size, state).toBe(ids.length);
      expect(ids, state).toEqual([
        props.testID,
        ...props.items.flatMap((item) => [
          `${props.testID}-row-${item.id}`,
          ...(item.canFollow === false ? [] : [`${props.testID}-${item.id}`]),
        ]),
      ]);
    }
  });

  it('respects reduced motion', () => {
    // The module arrives whole: nothing in it fades, rises or runs, with motion reduced or not.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state], { reducedMotion });
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(AT_REST, state).toContain(part.style.transform);
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('caps the rows by placement', () => {
    expect(SUGGESTED_FOLLOWS_MAX).toEqual({ feed: 3, aside: 5 });
    const five = STATES.asideFive.items;
    draw({ ...STATES.asideFive, placement: 'feed' });
    expect(rowsOf(STATES.asideFive).map((row) => row.getAttribute('data-testid'))).toEqual(
      five.slice(0, 3).map((item) => `${STATES.asideFive.testID}-row-${item.id}`),
    );
    draw(STATES.asideFive);
    expect(rowsOf(STATES.asideFive)).toHaveLength(5);
    // One more than the column holds: the first 5 are drawn.
    draw({ ...STATES.asideFive, items: [...five, { ...five[0], id: 'fixture-sixth' }] });
    expect(rowsOf(STATES.asideFive)).toHaveLength(5);
    expect(screen.queryByTestId(`${STATES.asideFive.testID}-row-fixture-sixth`)).toBeNull();
  });

  it('uses a section header in the aside and an eyebrow heading in the feed', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of ['asideThree', 'feedThree'] as const) {
        const props = ALL[state];
        const root = draw(props, { theme });
        const name = `${state} ${theme}`;
        // The head: capitals in the brand text color, a level 2 heading, with 8 under it.
        const head = within(root).getByRole('heading', { level: 2 });
        expect(head.style.fontFamily, name).toBe(typography.eyebrow.style.fontFamily);
        expect(head.style.textTransform, name).toBe('uppercase');
        expect(head.style.color, name).toBe(written(color[theme].brandText));
        expect(root.firstElementChild?.contains(head), name).toBe(true);
        expect((root.firstElementChild as HTMLElement).style.paddingBottom, name).toBe(
          `${String(space.x2)}px`,
        );
        // No rule and no feed gap inside the module: the rows are cards, 8 apart.
        for (const part of root.querySelectorAll<HTMLElement>('*')) {
          expect(part.style.height, name).not.toBe(`${String(rule.hairline)}px`);
          expect(part.style.height, name).not.toBe(`${String(space.feedGap)}px`);
        }
        const rows = root.children[1] as HTMLElement;
        expect(rows.style.rowGap, name).toBe(`${String(space.x2)}px`);
        expect(rows.children, name).toHaveLength(3);
        for (const row of rows.children) {
          const card = row as HTMLElement;
          expect(card.style.borderRadius, name).toBe(`${String(radius.row)}px`);
          expect(card.style.backgroundColor, name).toBe(written(color[theme].surface));
          expect(card.style.boxShadow, name).not.toBe('');
        }
      }
    }
    // In the feed the module stands where a card does, 12 from the gap over it and under it; in
    // the right column it is as wide as what holds it.
    const feed = draw(STATES.feedThree);
    expect(feed.style.width).not.toBe('');
    expect(feed.style.paddingTop).toBe(`${String(space.x3)}px`);
    expect(feed.style.paddingBottom).toBe(`${String(space.x3)}px`);
    const aside = draw(STATES.asideThree);
    expect(aside.style.width).toBe('');
    expect(aside.style.paddingTop).toBe('');
  });

  it('each follow button has the derived testID and toggles with kind and id', () => {
    const onToggleFollow = vi.fn();
    const props = { ...STATES.feedThree, onToggleFollow };
    draw(props);
    for (const item of props.items) {
      fireEvent.click(screen.getByTestId(`${props.testID}-${item.id}`));
      expect(onToggleFollow).toHaveBeenLastCalledWith(item.kind, item.id);
    }
    expect(onToggleFollow).toHaveBeenCalledTimes(3);
    expect(onToggleFollow.mock.calls[2]).toEqual(['user', 'fixture-tasha']);
    // The followed one reads Following with the check; the others read Follow.
    expect(screen.getByTestId(`${props.testID}-fixture-luis`).textContent).toBe('Following');
    expect(screen.getByTestId(`${props.testID}-fixture-dana`).textContent).toBe('Follow');
    // The small button: 36 high.
    const box = screen
      .getByTestId(`${props.testID}-fixture-dana`)
      .querySelector<HTMLElement>('[style*="min-height"]');
    expect(box?.style.minHeight).toBe(`${String(size.buttonSmall)}px`);
  });

  it('in the right column the button never goes under the name', () => {
    try {
      for (const [width, scale] of [
        [1440, 1],
        [1440, 1.3],
        [360, 1.3],
      ] as const) {
        setViewport(width, 900);
        const root = draw(STATES.asideFive, { textScale: scale });
        for (const row of (root.children[1] as HTMLElement).children) {
          const card = row as HTMLElement;
          expect(card.style.flexDirection, String(width)).toBe('row');
          expect(['', 'nowrap'], String(width)).toContain(card.style.flexWrap);
        }
      }
    } finally {
      setViewport(1440, 900);
    }
  });

  it('a row links to its href and the button is a separate target', () => {
    const onToggleFollow = vi.fn();
    const props = { ...STATES.asideThree, onToggleFollow };
    draw(props);
    for (const item of props.items) {
      const link = screen.getByTestId(`${props.testID}-row-${item.id}`);
      const button = screen.getByTestId(`${props.testID}-${item.id}`);
      expect(link.getAttribute('href'), item.id).toBe(item.href);
      expect(link.contains(button), item.id).toBe(false);
      expect(button.contains(link), item.id).toBe(false);
    }
    // A press on the button follows no link, and a press on the link toggles nothing.
    fireEvent.click(screen.getByTestId(`${props.testID}-fixture-dana`));
    expect(pressOrder).toEqual([]);
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId(`${props.testID}-row-fixture-dana`));
    expect(pressOrder).toEqual(['follow /c/test-dana-okafor']);
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
  });

  it('a person that cannot be followed has no button', () => {
    const props = STATES.personNoFollow;
    const root = draw(props);
    const row = screen.getByTestId(`${props.testID}-row-fixture-dana`);
    expect(row.getAttribute('role')).toBe('link');
    expect(row.getAttribute('href')).toBe('/c/test-dana-okafor');
    expect(within(row).queryByRole('button')).toBeNull();
    expect(screen.queryByTestId(`${props.testID}-fixture-dana`)).toBeNull();
    // The other row keeps its button: the module holds one, and it is not Dana's.
    const buttons = within(root).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Follow Tasha Whitfield',
    ]);
  });

  it('an office item draws an office tile', () => {
    for (const theme of ['light', 'dark'] as const) {
      const props = STATES.withOffice;
      draw(props, { theme });
      const row = screen.getByTestId(`${props.testID}-row-fixture-county-treasurer`);
      // A rounded square of 36 points in a tint, with the office's glyph: never a disc.
      const tile = [...row.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(
        (part) => part.style.width === `${String(size.officeTile.md)}px`,
      );
      expect(size.officeTile.md).toBe(36);
      expect(tile?.style.height, theme).toBe(`${String(size.officeTile.md)}px`);
      expect(tile?.style.borderRadius, theme).toBe(`${String(radius.small)}px`);
      // The tint is the one of the office's family.
      const family = OFFICE_ILLUSTRATION_FAMILY['county-treasurer'];
      expect(family, theme).toBeDefined();
      expect(tile?.style.backgroundColor, theme).toBe(
        written(color[theme][OFFICE_FAMILY_TINT[family ?? 'money']]),
      );
      expect(tile?.querySelector('svg'), theme).not.toBeNull();
      expect(row.getAttribute('aria-label'), theme).toBe(
        'County Treasurer, Wren County. Like offices you follow or bookmark',
      );
      // A person's row beside it is led by a disc of the same size.
      expect(size.avatar.sm).toBe(size.officeTile.md);
      const person = screen.getByTestId(`${props.testID}-row-fixture-dana`);
      const disc = [...person.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(
        (part) => part.style.width === `${String(size.avatar.sm)}px`,
      );
      expect(disc?.style.borderRadius, theme).toBe(`${String(radius.full)}px`);
    }
  });

  it('an office row has a full-size square tile', () => {
    const props = STATES.withOffice;
    expect(props.items.map((item) => item.kind)).toEqual(['office', 'person', 'user']);
    const root = draw(props);
    // The row size of the tile, which is the avatar's beside it: one leading column.
    expect(size.officeTile.md).toBe(size.avatar.sm);
    const side = `${String(size.officeTile.md)}px`;
    const leads = [...root.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
      (part) => part.style.width === side && part.style.height === side,
    );
    expect(leads).toHaveLength(3);
    const squares = leads.filter((part) => part.style.borderRadius === `${String(radius.small)}px`);
    expect(squares).toHaveLength(1);
    const [tile] = squares;
    expect(
      screen.getByTestId(`${props.testID}-row-fixture-county-treasurer`).contains(tile ?? null),
    ).toBe(true);
    expect(tile?.querySelector('svg')).not.toBeNull();
    // The person and the account stay round, at the same size.
    expect(
      leads.filter((part) => part.style.borderRadius === `${String(radius.full)}px`),
    ).toHaveLength(2);
  });

  it("an office row's follow button", () => {
    const onToggleFollow = vi.fn();
    const props = { ...STATES.withOffice, onToggleFollow };
    draw(props);
    const [office] = props.items;
    const button = screen.getByTestId(`${props.testID}-${office.id}`);
    expect(button.getAttribute('role')).toBe('button');
    expect(button.getAttribute('aria-label')).toBe(`Follow ${shownOf(office)}`);
    expect(button.textContent).toBe('Follow');
    fireEvent.click(button);
    expect(onToggleFollow.mock.calls).toEqual([['office', office.id]]);
    // A press on the button opens no office.
    expect(pressOrder).toEqual([]);

    const followed = STATES.withOfficeFollowing;
    draw(followed);
    const done = screen.getByTestId(`${followed.testID}-${followed.items[0].id}`);
    expect(done.textContent).toBe('Following');
    expect(done.getAttribute('aria-label')).toBe(`Following ${shownOf(followed.items[0])}`);
    // The rows beside it are not followed.
    expect(screen.getByTestId(`${followed.testID}-fixture-dana`).textContent).toBe('Follow');
  });

  it('a long office name wraps, to four lines in the right column', () => {
    const props = STATES.withOfficeLongName;
    const [office] = props.items;
    expect(office.name).toHaveLength(75);
    for (const [width, scale] of [
      [1440, 1],
      [360, 1.3],
    ] as const) {
      setViewport(width, 900);
      const root = draw(props, { textScale: scale });
      const name = `${String(width)} ${String(scale)}`;
      // The whole name, on as many lines as it needs; in the narrow right column at most four.
      const title = within(root).getByText(office.name);
      expect(title.textContent, name).toBe(office.name);
      const cut = scale === 1;
      expect(title.style.webkitLineClamp, name).toBe(cut ? '4' : '');
      expect(title.style.whiteSpace, name).not.toBe('nowrap');
      // The button holds the width of the wider of its two states, whatever the name takes.
      const button = screen.getByTestId(`${props.testID}-${office.id}`);
      const twin = [...(button.parentElement?.parentElement?.parentElement?.children ?? [])].find(
        (part): part is HTMLElement =>
          part instanceof HTMLElement && part.style.height === '0px' && !part.contains(button),
      );
      expect(twin?.textContent, name).toBe('Following');
      expect(button.textContent, name).toBe('Follow');
      expect(button.getAttribute('aria-label'), name).toBe(`Follow ${shownOf(office)}`);
    }
    setViewport(1440, 900);
  });

  it('a nameless user shows the handle', () => {
    const props = STATES.nameless;
    const root = draw(props);
    expect(within(root).getByText('@test_ann')).toBeDefined();
    expect(screen.getByTestId(`${props.testID}-row-fixture-ann`).getAttribute('aria-label')).toBe(
      "@test_ann. Says they're running for an office near you",
    );
    expect(screen.getByTestId(`${props.testID}-fixture-ann`).getAttribute('aria-label')).toBe(
      'Follow @test_ann',
    );
  });

  it('renders nothing without items', () => {
    for (const placement of ['feed', 'aside'] as const) {
      cleanup();
      const { container } = renderWithProviders(
        <SuggestedFollows {...STATES.feedThree} items={[]} placement={placement} />,
      );
      expect(screen.queryByTestId(STATES.feedThree.testID), placement).toBeNull();
      expect(screen.queryByRole('heading'), placement).toBeNull();
      expect(container.textContent, placement).toBe('');
    }
  });
});

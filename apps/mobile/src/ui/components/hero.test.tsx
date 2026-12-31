import { cleanup, screen, within } from '@testing-library/react';
import { View } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { Hero } from './hero';
import type { HeroProps } from './hero';
import { Text } from './text';
import { GROUND, PREVIEW, STATES } from './hero.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Nothing here loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no asset is loaded here');
  },
}));

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

type StateName = keyof typeof STATES;

const STATE_NAMES = ['welcome', 'office', 'withAction', 'home', 'long'] as const;

const ALL: Readonly<Record<StateName, HeroProps>> = STATES;

const COMPACT = [390, 844] as const;

/** Renders one hero, in place of whatever was drawn before, and gives back its root. */
function draw(props: HeroProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  setViewport(...COMPACT);
  renderWithProviders(<Hero {...props} />, options);
  return screen.getByTestId(props.testID);
}

describe('Hero', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const hero = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The gradient surface with the two round lower corners.
          const surface = hero.firstElementChild as HTMLElement;
          expect(surface.style.overflow, name).toBe('hidden');
          expect(surface.style.borderBottomLeftRadius, name).toBe(`${String(radius.hero)}px`);
          expect(surface.style.borderBottomRightRadius, name).toBe(`${String(radius.hero)}px`);
          expect(surface.style.borderTopLeftRadius, name).toBe('');
          // The title in the color of text on a gradient, the same in both themes.
          const title = within(surface).getByRole('heading', { level: 1 });
          expect(title.textContent, name).toBe(props.title);
          expect(title.style.color, name).toBe(written(color[theme].onHero));
          expect(title.style.fontFamily, name).toContain(
            String(typography[props.titleRole ?? 'display'].style.fontFamily),
          );
          for (const line of props.lines ?? []) {
            expect(within(surface).getByText(line).style.color, name).toBe(
              written(color[theme].onHeroSecondary),
            );
          }
          if (props.pill !== undefined && props.pill !== null) {
            const pill = within(surface).getByText(props.pill.label);
            expect(pill.style.color, name).toBe(written(color[theme].heroInk));
            expect(
              pill.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING,
              name,
            ).toBeTruthy();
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

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const hero = draw(props);
      // One level 1 heading on the screen: the hero's title. The bar on a hero draws no second one.
      const headings = within(hero).getAllByRole('heading');
      expect(
        headings.filter((heading) => heading.getAttribute('aria-level') === '1'),
        state,
      ).toHaveLength(1);
      expect(within(hero).getByRole('heading', { level: 1 }).textContent, state).toBe(props.title);
      // The hero itself is not a landmark, a group or a target.
      expect(hero.getAttribute('role'), state).toBeNull();
      expect(hero.getAttribute('aria-label'), state).toBeNull();
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      expect(draw(ALL[state]).getAttribute('data-testid'), state).toBe(ALL[state].testID);
    }
  });

  it('the title column stops short of the glow, and the hero keeps its room under the last line', () => {
    const hero = draw(STATES.welcome);
    const title = within(hero).getByRole('heading', { level: 1 });
    const content = [...hero.querySelectorAll<HTMLElement>('*')].find(
      (part) => part.style.paddingRight !== '' && part.contains(title),
    );
    // 56 short of the right edge, 8 under the status bar, 44 under the last line.
    expect(content?.style.paddingRight).toBe(`${String(space.x12 + space.x2)}px`);
    expect(content?.style.paddingTop).toBe(`${String(space.x2)}px`);
    expect(content?.style.paddingBottom).toBe(`${String(space.x8 + space.x3)}px`);
    expect(content?.style.paddingLeft).not.toBe('');
    // The hero never fixes its height: it grows with its text.
    for (const part of [hero, ...hero.querySelectorAll<HTMLElement>('*')]) {
      if (part.contains(title)) {
        expect(part.style.height).toBe('');
        expect(part.style.maxHeight).toBe('');
      }
    }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => draw({ ...STATES.welcome, lines: ['One.', 'Two.', 'Three.'] })).toThrow(
      /two lines/,
    );
    errors.mockRestore();
  });

  it('a drawing stands on a white plate at the right of the title, at its light colors in both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      const hero = draw(STATES.office, { theme });
      const title = within(hero).getByRole('heading', { level: 1 });
      const plate = [...hero.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(
        (part) => part.style.width === '104px' && part.style.height === '104px',
      );
      expect(plate?.style.backgroundColor).toBe(written(color.light.surface));
      expect(plate?.style.borderRadius).toBe(`${String(radius.card)}px`);
      expect(plate?.style.boxShadow).toBe(drawnShadow(theme, 'featured'));
      // In the same row as the title column, after it.
      const row = plate?.parentElement;
      expect(row?.style.flexDirection).toBe('row');
      expect(row?.contains(title)).toBe(true);
      expect(
        title.compareDocumentPosition(plate as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(draw(STATES.welcome).querySelector('[style*="width: 104px"]')).toBeNull();
  });

  it('at large text the plate stands above the title, which takes the whole measure', () => {
    const hero = draw(STATES.office, { textScale: 1.3 });
    const title = within(hero).getByRole('heading', { level: 1 });
    const plate = [...hero.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(
      (part) => part.style.width === '104px' && part.style.height === '104px',
    );
    // Read in the same order, title first; drawn the other way round, so no word runs under the plate.
    const stack = plate?.parentElement;
    expect(stack?.style.flexDirection).toBe('column-reverse');
    expect(stack?.contains(title)).toBe(true);
    expect(
      title.compareDocumentPosition(plate as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // A hero with no plate keeps its one column at any text size.
    const plain = draw(STATES.welcome, { textScale: 1.3 });
    expect(plain.querySelector('[style*="column-reverse"]')).toBeNull();
  });

  it('as a block it rounds all four corners, and on a wide page its drawing stands before the title', () => {
    for (const [width, height, led] of [
      [820, 1180, false],
      [1440, 900, true],
    ] as const) {
      cleanup();
      setViewport(width, height);
      renderWithProviders(<Hero {...ALL.office} form="block" />);
      const surface = screen.getByTestId(ALL.office.testID).firstElementChild as HTMLElement;
      expect(surface.style.borderTopLeftRadius).toBe(`${String(radius.hero)}px`);
      expect(surface.style.borderBottomRightRadius).toBe(`${String(radius.hero)}px`);
      const title = within(surface).getByRole('heading', { level: 1 });
      const row = title.parentElement?.parentElement;
      expect(row?.style.flexDirection).toBe(led ? 'row-reverse' : 'row');
      // The plate is larger beside the action card, and square at both sizes.
      const plate = row?.lastElementChild as HTMLElement;
      const side = `${String(led ? size.heroPlate.wide : size.heroPlate.base)}px`;
      expect([plate.style.width, plate.style.height]).toEqual([side, side]);
    }
    setViewport(...COMPACT);
  });

  it('a title held to two lines is whole at large text', () => {
    const title = (options: RenderWithProvidersOptions): HTMLElement =>
      within(draw({ ...ALL.long, titleLines: 2 }, options)).getByRole('heading', { level: 1 });
    expect(title({}).style.webkitLineClamp).toBe('2');
    expect(title({ textScale: 1.3 }).style.webkitLineClamp).toBe('');
  });

  it('while its title loads, bars stand in its place and there is no heading', () => {
    for (const theme of ['light', 'dark'] as const) {
      const hero = draw({ title: null, testID: 'test.hero' }, { theme });
      expect(within(hero).queryByRole('heading')).toBeNull();
      const bars = within(hero).getByRole('progressbar');
      const drawn = [...bars.querySelectorAll<HTMLElement>('*')].filter(
        (part) => part.style.backgroundColor !== '',
      );
      expect(drawn.length).toBeGreaterThan(1);
      for (const bar of drawn) {
        expect(bar.style.backgroundColor).toBe(written(color[theme].heroGlass));
      }
    }
  });

  it('a mark stands above the title, on the gradient, and the title is what takes the focus', () => {
    const hero = draw({
      ...STATES.welcome,
      mark: (
        <Text role="label" tone="onHero" testID="probe.mark">
          {'Mark'}
        </Text>
      ),
    });
    const surface = hero.firstElementChild as HTMLElement;
    const mark = within(surface).getByTestId('probe.mark');
    const title = within(surface).getByRole('heading', { level: 1 });
    expect(mark.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mark.parentElement?.style.marginBottom).toBe(`${String(space.x8)}px`);
    // A screen reader announces the screen by its heading.
    expect(document.activeElement).toBe(title);
    expect(draw(STATES.welcome).querySelector('[data-testid="probe.mark"]')).toBeNull();
  });

  it('what is given as overlap rides up over the lower edge, outside the gradient', () => {
    const hero = draw(STATES.office);
    const surface = hero.firstElementChild as HTMLElement;
    const riding = hero.lastElementChild as HTMLElement;
    expect(riding).not.toBe(surface);
    expect(riding.style.marginTop).toBe(`${String(-size.heroOverlap)}px`);
    expect(within(riding).getByText('Votes to win')).toBeDefined();
    // The tiles are on their own surface and shadow, and no part of them is inside the gradient.
    expect(surface.contains(within(riding).getByText('Votes to win'))).toBe(false);
    const tile = within(riding)
      .getByText('Votes to win')
      .closest<HTMLElement>('[style*="box-shadow"]');
    expect(tile?.style.backgroundColor).toBe(written(color.light.surface));
    // The hero keeps the room they ride into under its last line.
    const content = [...surface.querySelectorAll<HTMLElement>('*')].find(
      (part) => part.style.paddingBottom === `${String(space.x8 + space.x3 + size.heroOverlap)}px`,
    );
    expect(content).toBeDefined();
    expect(draw(STATES.welcome).children).toHaveLength(1);
  });

  it('the bar on a hero has no ground, glass icon buttons and no title of its own', () => {
    for (const theme of ['light', 'dark'] as const) {
      const hero = draw(STATES.withAction, { theme });
      const back = within(hero).getByTestId('shell.app-bar-back');
      const share = within(hero).getByTestId('gallery.hero-share');
      for (const button of [back, share]) {
        // A glass disc with the icon in the color of text on a gradient.
        const disc = button.querySelector<HTMLElement>('[style*="background-color"]');
        expect(disc?.style.backgroundColor).toBe(written(color[theme].heroGlass));
        expect(button.querySelector('path')?.getAttribute('stroke')).toBe(color[theme].onHero);
      }
      // The bar itself paints nothing over the gradient.
      const bar = back.closest<HTMLElement>('[style*="flex-direction: row"]');
      expect(bar?.style.backgroundColor).toBe('');
      // The office is said once, by the hero's title line.
      expect(within(hero).getAllByText('School Board, Seat 4')).toHaveLength(1);
    }
    // Home's bar on a hero: the mark with no tile and the name, both in the color of text on a
    // gradient, and Messages in glass.
    const home = draw(STATES.home);
    const mark = within(home).getByRole('img');
    expect(mark.children).toHaveLength(2);
    expect((mark.firstElementChild as HTMLElement).style.borderRadius).toBe('');
    expect([...mark.querySelectorAll('path')].map((path) => path.getAttribute('fill'))).toEqual([
      color.light.onHero,
      color.light.onHero,
    ]);
    const messages = within(home).getByTestId('shell.app-bar-messages');
    expect(
      messages.querySelector<HTMLElement>('[style*="background-color"]')?.style.backgroundColor,
    ).toBe(written(color.light.heroGlass));
  });

  it('a plate that fits gives way to a long name, and no word of the name breaks', () => {
    const plateOf = (title: string, viewport: [number, number], textScale: number) => {
      cleanup();
      setViewport(...viewport);
      renderWithProviders(
        <Hero
          title={title}
          titleRole="title"
          titleLines={3}
          plate="fit"
          drawing={<View testID="gallery.plate" />}
          testID="gallery.hero-fit"
        />,
        { textScale },
      );
      const heading = screen.getByRole('heading', { level: 1 });
      const plate = [
        ...screen.getByTestId('gallery.hero-fit').querySelectorAll<HTMLElement>('*'),
      ].find(
        (part) =>
          part.style.width !== '' &&
          part.style.width === part.style.height &&
          part.contains(screen.getByTestId('gallery.plate')),
      );
      return {
        side: plate?.style.width,
        cut: heading.style.getPropertyValue('-webkit-line-clamp'),
        size: heading.style.fontSize,
      };
    };
    const SMALL = `${String(size.heroPlate.small)}px`;
    const FULL = `${String(size.heroPlate.base)}px`;
    // A short name keeps the plate at its full side.
    expect(plateOf('Ana Reyes', [390, 844], 1)).toMatchObject({ side: FULL, cut: '3' });
    // A long word needs the room beside it: the plate shrinks first.
    expect(plateOf('Marisol Vandermeersch', [360, 740], 1)).toMatchObject({
      side: SMALL,
      cut: '3',
    });
    // No side leaves the word whole: the plate stands above, and the name is never cut.
    expect(plateOf('Bartholomew Featherstonehaugh', [360, 740], 1)).toMatchObject({
      side: FULL,
      cut: '',
    });
    // At large text the plate always stands above, and a word wider than the page steps down.
    const large = plateOf('Bartholomew Featherstonehaughley', [360, 740], 1.3);
    expect(large).toMatchObject({ side: FULL, cut: '' });
    expect(Number.parseFloat(large.size)).toBeLessThan(
      Number.parseFloat(plateOf('Ana Reyes', [360, 740], 1.3).size),
    );
  });

  it('a plate that keeps its side gives way too, once, where a page enlarged in a browser breaks a word', () => {
    const drawn = (title: string, width: number): { stacked: boolean; size: number } => {
      cleanup();
      setViewport(width, 600);
      renderWithProviders(
        <Hero
          title={title}
          titleRole="title"
          titleLines={5}
          drawing={<View testID="gallery.plate" />}
          testID="gallery.hero-fixed"
        />,
      );
      const heading = screen.getByRole('heading', { level: 1 });
      return {
        stacked:
          screen
            .getByTestId('gallery.plate')
            .closest('[style*="flex-direction: column-reverse"]') !== null,
        size: Number.parseFloat(heading.style.fontSize),
      };
    };
    const BOARD = 'Durham County Board of Commissioners';
    for (const width of [360, 320]) expect(drawn(BOARD, width).stacked).toBe(false);
    for (const width of [300, 276]) expect(drawn(BOARD, width).stacked).toBe(true);
    expect(drawn('Durham city', 276).stacked).toBe(false);
    // Where even its own line has no room for the word, the title takes a smaller step.
    expect(drawn(BOARD, 276).size).toBe(drawn(BOARD, 360).size);
    expect(drawn(BOARD, 240).size).toBeLessThan(drawn(BOARD, 276).size);
  });
});

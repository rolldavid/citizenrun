import { OFFICE_ART_IDS, OFFICE_ART_META } from '@citizenrun/cards';
import type * as Cards from '@citizenrun/cards';
import { BRAND } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { sessionFake } from '@/test/platform/session';
import { renderWithProviders } from '@/test/render';
import { ISSUE_IDS, color, issue, mapStyle, radius, rule, size } from '@/ui/tokens';

import { ArtScreen } from './art-screen';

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
// A drawing of the sheet loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing loads no asset');
  },
}));

// The set as it is: every drawing is its own. For one case, two drawings are made to name a relative,
// so the list of copies is still drawn.
const set = vi.hoisted(() => ({
  twoCopies: false,
  copies: [
    { id: 'us-president', relative: 'city-council' },
    { id: 'us-vice-president', relative: 'city-council' },
  ] as const,
}));
vi.mock('@citizenrun/cards', async (importOriginal) => {
  const cards = await importOriginal<typeof Cards>();
  const withCopies = {
    ...cards.OFFICE_ART_META,
    ...Object.fromEntries(
      set.copies.map(({ id, relative }) => [
        id,
        { ...cards.OFFICE_ART_META[id], placeholderOf: relative },
      ]),
    ),
  };
  return {
    ...cards,
    get OFFICE_ART_META(): unknown {
      return set.twoCopies ? withCopies : cards.OFFICE_ART_META;
    },
  };
});

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const ICON_SIZES = [
  ['small', 16],
  ['medium', 20],
  ['standard', 24],
] as const;
const MARKS = ['wordmark-minimum', 'wordmark-app-bar', 'wordmark-rail'] as const;
const LOCKUPS = ['lockup-app-bar', 'lockup-rail', 'lockup-tile'] as const;

/** The six offices drawn first, with the size of the spot each source declares. */
const FIRST_SIX = {
  'county-treasurer': [7, 23],
  'school-board': [12, 6],
  'water-district-board': [24, 8],
  'city-council': [12, 21],
  sheriff: [14, 8],
  'utility-commission': [14, 24],
} as const;
/** The drawing a drawing copies, or null when it is its own. Typed wide: the set may hold no copy. */
function relativeOf(id: (typeof OFFICE_ART_IDS)[number]): string | null {
  return OFFICE_ART_META[id].placeholderOf;
}
/** The drawings that are copies, with the drawing each copies, and the drawings that are their own. */
const COPIES = OFFICE_ART_IDS.flatMap((id) => {
  const relative = relativeOf(id);
  return relative === null ? [] : [{ id, relative }];
});
const COPY_IDS: readonly string[] = COPIES.map(({ id }) => id);
const OWN_IDS = OFFICE_ART_IDS.filter((id) => !COPY_IDS.includes(id));
/** The three grounds a drawing is shown on: a card's surface, the page, and a white plate on a gradient. */
const GROUNDS = ['surface', 'page', 'plate'] as const;

/**
 * The page's ids read once. The sheet holds some hundreds of drawings, and a search of the whole
 * page for each of them is most of the time a case would take.
 */
function indexed(): {
  at: (testID: string) => HTMLElement;
  drawingAt: (testID: string) => SVGSVGElement;
  tileAt: (testID: string) => HTMLElement;
} {
  const found = new Map<string, HTMLElement>();
  for (const element of document.querySelectorAll<HTMLElement>('[data-testid^="art."]')) {
    const testID = element.getAttribute('data-testid') ?? '';
    if (found.has(testID)) {
      throw new Error(`${testID} is on the page twice`);
    }
    found.set(testID, element);
  }
  const at = (testID: string): HTMLElement => {
    const element = found.get(testID);
    if (element === undefined) {
      throw new Error(`nothing on the page has the id ${testID}`);
    }
    return element;
  };
  return {
    at,
    drawingAt: (testID) => {
      const drawings = at(testID).querySelectorAll('svg');
      if (drawings.length !== 1 || drawings[0] === undefined) {
        throw new Error(`${testID} holds ${String(drawings.length)} drawings`);
      }
      return drawings[0];
    },
    tileAt: (testID) => {
      const tile = at(testID).firstElementChild;
      if (!(tile instanceof HTMLElement)) {
        throw new Error(`${testID} holds no tile`);
      }
      return tile;
    },
  };
}

/** The fills a drawing uses, as a sorted list. */
function fillsOf(drawing: SVGSVGElement): string[] {
  const fills = [...drawing.querySelectorAll('[fill]')].map((shape) => shape.getAttribute('fill'));
  return [...new Set(fills.filter((fill): fill is string => fill !== null))].sort();
}

/**
 * Checks the colors of an office drawing: its body is the one gradient it declares, from the art
 * start to the art end; its second surface and its spot are there; and it holds nothing but those
 * and the paper of its ground (a drawing may need no paper cut).
 */
function expectRoles(
  drawing: SVGSVGElement,
  roles: { body: readonly [string, string]; paper: string; tone: string; spot: string },
  name: string,
): void {
  const gradients = drawing.querySelectorAll('linearGradient');
  expect(gradients, name).toHaveLength(1);
  const gradient = gradients[0];
  expect(gradient?.getAttribute('gradientUnits'), name).toBe('userSpaceOnUse');
  expect(
    [...(gradient?.querySelectorAll('stop') ?? [])].map((stop) => stop.getAttribute('stop-color')),
    name,
  ).toEqual([...roles.body]);
  const body = `url(#${gradient?.getAttribute('id') ?? ''})`;
  const fills = fillsOf(drawing);
  expect(fills, name).toEqual(expect.arrayContaining([body, roles.tone, roles.spot]));
  expect(
    fills.filter((fill) => ![body, roles.paper, roles.tone, roles.spot].includes(fill)),
    name,
  ).toEqual([]);
}

/** The shapes of a drawing with their colors left out, so two drawings compare by outline. */
function outlineOf(drawing: SVGSVGElement): string {
  return [...drawing.querySelectorAll('path, rect, circle')]
    .map((shape) =>
      ['d', 'x', 'y', 'width', 'height', 'cx', 'cy', 'r']
        .map((name) => shape.getAttribute(name) ?? '')
        .join(','),
    )
    .join(' ');
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders the sheet, in place of whatever was drawn before. */
function draw(): void {
  cleanup();
  renderWithProviders(<ArtScreen />);
}

function press(testID: string): void {
  fireEvent.click(screen.getByTestId(testID));
}

/** The drawing under an id: the one svg it holds. */
function drawingOf(testID: string): SVGSVGElement {
  const drawings = screen.getByTestId(testID).querySelectorAll('svg');
  if (drawings.length !== 1 || drawings[0] === undefined) {
    throw new Error(`${testID} holds ${String(drawings.length)} drawings`);
  }
  return drawings[0];
}

/** The square a tile draws under an id. */
function tileOf(testID: string): HTMLElement {
  const tile = screen.getByTestId(testID).firstElementChild;
  if (!(tile instanceof HTMLElement)) {
    throw new Error(`${testID} holds no tile`);
  }
  return tile;
}

/** The fill of a control button's own box. */
function fillOf(testID: string): string {
  const box = screen.getByTestId(testID).querySelector<HTMLElement>('[style*="min-height"]');
  if (box === null) {
    throw new Error(`the button ${testID} has no box`);
  }
  return box.style.backgroundColor;
}

/** The ground the sheet paints behind everything: the view its own theme provider draws. */
function ground(): string {
  const root = screen.getByTestId('art.scroll').parentElement;
  if (root === null) {
    throw new Error('the sheet has no ground');
  }
  return window.getComputedStyle(root).backgroundColor;
}

describe('ArtScreen', () => {
  it('every issue icon at three sizes', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    draw();
    press('art.theme-light');
    const { at, drawingAt, tileAt } = indexed();
    expect(ISSUE_IDS).toHaveLength(19);

    // 57 icons: each issue's, alone, at 16, 20 and 24 points, in the text color.
    const icons = document.querySelectorAll('[data-testid^="art.icon-"]');
    expect(icons).toHaveLength(57);
    for (const id of ISSUE_IDS) {
      for (const [name, points] of ICON_SIZES) {
        const icon = drawingAt(`art.icon-${id}-${name}`);
        expect(icon.getAttribute('width'), `${id} ${name}`).toBe(String(points));
        expect(icon.getAttribute('height'), `${id} ${name}`).toBe(String(points));
        for (const path of icon.querySelectorAll('path')) {
          expect(path.getAttribute('fill'), `${id} ${name}`).toBe(color.light.text);
        }
      }
      // The three sizes of an issue are one drawing.
      const outlines = ICON_SIZES.map(([name]) =>
        [...drawingAt(`art.icon-${id}-${name}`).querySelectorAll('path')]
          .map((path) => path.getAttribute('d'))
          .join(' '),
      );
      expect(new Set(outlines).size, id).toBe(1);
    }
    // No two issues share a drawing.
    const drawn = ISSUE_IDS.map((id) =>
      [...drawingAt(`art.icon-${id}-standard`).querySelectorAll('path')]
        .map((path) => path.getAttribute('d'))
        .join(' '),
    );
    expect(new Set(drawn).size).toBe(19);

    // 19 tiles in the first section: each issue's tint with its own icon in the issue's color.
    expect(document.querySelectorAll('[data-testid^="art.tile-"]')).toHaveLength(19);
    for (const [index, id] of ISSUE_IDS.entries()) {
      const tile = tileAt(`art.tile-${id}`);
      expect(tile.style.width, id).toBe('28px');
      expect(tile.style.backgroundColor, id).toBe(written(issue[id].tintLight));
      expect(tile.style.borderWidth, id).toBe('');
      const glyph = [...tile.querySelectorAll('path')];
      expect(glyph.map((path) => path.getAttribute('d')).join(' '), id).toBe(drawn[index]);
      for (const path of glyph) {
        expect(path.getAttribute('fill'), id).toBe(issue[id].light);
      }
    }

    // 19 keylined tiles on the hover fill, each with its id beside it.
    const keylined = document.querySelectorAll<HTMLElement>('[data-testid^="art.keyline-tile-"]');
    expect(keylined).toHaveLength(19);
    for (const id of ISSUE_IDS) {
      const holder = at(`art.keyline-tile-${id}`);
      const tile = tileAt(`art.keyline-tile-${id}`);
      expect(tile.style.backgroundColor, id).toBe(written(issue[id].tintLight));
      expect(tile.style.borderWidth, id).toBe(`${String(rule.control)}px`);
      expect(tile.style.borderColor, id).toBe(written(color.light.rule));
      expect(holder.textContent, id).toBe(id);
      expect(holder.parentElement?.style.backgroundColor, id).toBe(written(color.light.hoverBg));
    }

    // The empty chair, once, at its own size.
    const chair = drawingAt('art.empty-chair');
    expect(chair.getAttribute('width')).toBe(String(size.drawingEmpty));
    expect(document.querySelectorAll('[data-testid="art.empty-chair"]')).toHaveLength(1);

    // Six wordmark specimens: the name at three cap heights, in both tones.
    const marks = document.querySelectorAll('[data-testid^="art.wordmark-"]');
    expect(marks).toHaveLength(6);
    for (const mark of MARKS) {
      const primary = drawingAt(`art.${mark}-primary`);
      const inverse = drawingAt(`art.${mark}-inverse`);
      expect(primary.querySelector('path')?.getAttribute('fill'), mark).toBe(color.light.text);
      expect(inverse.querySelector('path')?.getAttribute('fill'), mark).toBe(
        color.light.inverseText,
      );
      // The inverse marks stand on ink.
      expect(at(`art.${mark}-inverse`).parentElement?.style.backgroundColor, mark).toBe(
        written(color.light.inverseBg),
      );
      expect(at(`art.${mark}-primary`).parentElement?.style.backgroundColor, mark).toBe('');
      // The same drawing in both tones.
      expect(inverse.getAttribute('height'), mark).toBe(primary.getAttribute('height'));
    }
    // The name at 14, 17 and 20 points of cap height, smallest first.
    const heights = MARKS.slice(0, 3).map((mark) =>
      Number(drawingAt(`art.${mark}-primary`).getAttribute('height')),
    );
    expect([...heights].sort((a, b) => a - b)).toEqual(heights);
    expect(new Set(heights).size).toBe(3);

    // The lockup: in the phone's bar, in the rail and its tile alone, each one image named once.
    for (const lockup of LOCKUPS) {
      const image = within(at(`art.${lockup}`)).getByRole('img', { name: BRAND.displayName });
      const [tile, name] = [...image.children] as HTMLElement[];
      expect(tile?.style.borderRadius, lockup).toBe(`${String(radius.small)}px`);
      expect(tile?.querySelector('path')?.getAttribute('fill'), lockup).toBe(color.light.onHero);
      expect(name === undefined, lockup).toBe(lockup === 'lockup-tile');
    }
    // On a gradient the two with a name lose the tile: the mark and the name are white.
    const gradient = at('art.lockup-ground-gradient');
    for (const lockup of LOCKUPS.slice(0, 2)) {
      const image = within(at(`art.${lockup}-on-gradient`)).getByRole('img');
      expect(gradient.contains(image), lockup).toBe(true);
      expect(image.children, lockup).toHaveLength(2);
      expect((image.firstElementChild as HTMLElement).style.borderRadius, lockup).toBe('');
      expect(
        [...image.querySelectorAll('path')].map((path) => path.getAttribute('fill')),
        lockup,
      ).toEqual([color.light.onHero, color.light.onHero]);
    }
    expect(document.querySelector('[data-testid="art.lockup-tile-on-gradient"]')).toBeNull();

    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('each issue has its id, and its chip at both sizes with a short name', () => {
    draw();
    const { at } = indexed();
    const names = new Set<string>();
    for (const id of ISSUE_IDS) {
      const row = at(`art.issue-${id}`);
      // The id, in the meta role, before the drawings.
      expect(row.textContent.startsWith(id), id).toBe(true);
      const small = at(`art.chip-sm-${id}`);
      const medium = at(`art.chip-md-${id}`);
      expect(row.contains(small), id).toBe(true);
      expect(row.contains(medium), id).toBe(true);
      expect(small.style.minHeight, id).toBe('32px');
      expect(medium.style.minHeight, id).toBe('44px');
      // Both print the same short name, and neither is a control.
      expect(small.textContent, id).toBe(medium.textContent);
      expect(small.textContent.length, id).toBeGreaterThan(0);
      expect(small.textContent.length, id).toBeLessThanOrEqual(20);
      names.add(small.textContent);
      for (const chip of [small, medium]) {
        expect(chip.getAttribute('role'), id).toBeNull();
        expect(chip.querySelectorAll('[role], [tabindex]'), id).toHaveLength(0);
      }
    }
    expect(names.size).toBe(19);
    // The issues stand in their order.
    const rows = [...document.querySelectorAll('[data-testid^="art.issue-"]')].map((row) =>
      (row.getAttribute('data-testid') ?? '').slice('art.issue-'.length),
    );
    expect(rows).toEqual([...ISSUE_IDS]);
  });

  it('has a heading for the page and one for each section', () => {
    draw();
    expect(screen.getByRole('heading', { level: 1, name: 'Art' })).toBeDefined();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual([
      'Issue icons',
      'Tiles on a hovered ground',
      'Empty chair',
      'Wordmark',
      'Lockup',
      'Office illustrations',
      'Placeholders',
      'Office glyphs',
    ]);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    // The only targets are the two controls, and each carries an id.
    const targets = document.querySelectorAll('a, button, [role="button"], [role="checkbox"]');
    expect(targets).toHaveLength(5);
    for (const target of targets) {
      expect(target.getAttribute('data-testid') ?? '').toMatch(TEST_ID);
    }
  });

  it('opens in the system theme, and the theme control switches it', () => {
    draw();
    // The chosen value is the brand button; the others are surface buttons.
    expect(fillOf('art.theme-system')).toBe(written(color.light.brand));
    expect(fillOf('art.theme-light')).toBe(written(color.light.surface));
    expect(fillOf('art.theme-dark')).toBe(written(color.light.surface));
    press('art.theme-dark');
    expect(ground()).toBe(written(color.dark.bg));
    expect(fillOf('art.theme-dark')).toBe(written(color.dark.brand));
    expect(fillOf('art.theme-system')).toBe(written(color.dark.surface));
    // The drawings follow: an icon alone in the dark theme's text color, a tile in its dark tint.
    expect(
      drawingOf('art.icon-rent-housing-standard').querySelector('path')?.getAttribute('fill'),
    ).toBe(color.dark.text);
    expect(tileOf('art.tile-rent-housing').style.backgroundColor).toBe(
      written(issue['rent-housing'].tintDark),
    );
    expect(
      screen.getByTestId('art.keyline-tile-rent-housing').parentElement?.style.backgroundColor,
    ).toBe(written(color.dark.hoverBg));
    expect(tileOf('art.keyline-tile-rent-housing').style.borderColor).toBe(
      written(color.dark.rule),
    );
    press('art.theme-light');
    expect(ground()).toBe(written(color.light.bg));
    expect(tileOf('art.tile-rent-housing').style.backgroundColor).toBe(
      written(issue['rent-housing'].tintLight),
    );
  });

  it('the text control scales the words and never a drawing', () => {
    draw();
    const heading = screen.getByRole('heading', { level: 1, name: 'Art' });
    const before = parseFloat(heading.style.fontSize);
    press('art.text-130');
    expect(parseFloat(heading.style.fontSize)).toBeCloseTo(before * 1.3);
    expect(drawingOf('art.icon-rent-housing-small').getAttribute('width')).toBe('16');
    expect(tileOf('art.tile-rent-housing').style.width).toBe('28px');
    expect(drawingOf('art.empty-chair').getAttribute('width')).toBe(String(size.drawingEmpty));
    press('art.text-100');
    expect(parseFloat(heading.style.fontSize)).toBeCloseTo(before);
  });

  it('keeps its heading clear of the status bar', () => {
    cleanup();
    renderWithProviders(
      <SafeAreaInsetsContext.Provider value={{ top: 47, right: 0, bottom: 34, left: 0 }}>
        <ArtScreen />
      </SafeAreaInsetsContext.Provider>,
    );
    const inset = screen.getByTestId('art.scroll').previousElementSibling;
    expect(inset instanceof HTMLElement ? inset.style.height : '').toBe('47px');
  });

  it('every drawing whole on the surface, on the page and on a white plate over a gradient', () => {
    draw();
    press('art.theme-light');
    const light = color.light;
    let { at, drawingAt } = indexed();
    // Each drawing of the set on three grounds, one of them the white plate.
    expect(OFFICE_ART_IDS).toHaveLength(41);
    expect(document.querySelectorAll('[data-testid^="art.office-"]')).toHaveLength(123);
    expect(
      document.querySelectorAll('[data-testid^="art.office-"][data-testid$="-plate"]'),
    ).toHaveLength(41);
    expect(
      [...document.querySelectorAll('[data-testid^="art.drawn-"]')].map((block) =>
        (block.getAttribute('data-testid') ?? '').slice('art.drawn-'.length),
      ),
    ).toEqual([...OFFICE_ART_IDS]);
    expect(at('art.ground-surface').style.backgroundColor).toBe(written(light.surface));
    expect(at('art.ground-page').style.backgroundColor).toBe(written(light.bg));
    const papers = { surface: light.surface, page: light.bg, plate: light.surface };
    for (const id of OFFICE_ART_IDS) {
      // The id and the size of its spot: a drawing has no crop line.
      const [width, height] = OFFICE_ART_META[id].spot;
      expect(at(`art.drawn-${id}`).textContent, id).toBe(
        `${id} · spot ${String(width)} by ${String(height)}`,
      );
      for (const ground of GROUNDS) {
        const name = `${id} on ${ground}`;
        const specimen = at(`art.office-${id}-${ground}`);
        const within = ground === 'plate' ? 'art.ground-gradient' : `art.ground-${ground}`;
        expect(at(within).contains(specimen), name).toBe(true);
        const drawing = drawingAt(`art.office-${id}-${ground}`);
        // Whole: the full square grid at 96 points.
        expect(drawing.getAttribute('width'), name).toBe('96');
        expect(drawing.getAttribute('height'), name).toBe('96');
        expect(drawing.getAttribute('viewBox'), name).toBe('0 0 96 96');
        // No issue color enters a drawing: its second surface is the art tint on every ground.
        expectRoles(
          drawing,
          {
            body: [light.artStart, light.artEnd],
            paper: papers[ground],
            tone: light.artTint,
            spot: light.accent,
          },
          name,
        );
        expect(outlineOf(drawing), name).toBe(outlineOf(drawingAt(`art.office-${id}-surface`)));
      }
      // On the gradient the drawing stands on a white plate.
      expect(at(`art.office-${id}-plate`).style.backgroundColor, id).toBe(written(light.surface));
      expect(at(`art.office-${id}-surface`).textContent, id).toBe(id);
    }
    // The six drawn first keep the spot their source declares.
    for (const [id, [width, height]] of Object.entries(FIRST_SIX)) {
      expect(at(`art.drawn-${id}`).textContent, id).toBe(
        `${id} · spot ${String(width)} by ${String(height)}`,
      );
    }
    // No two drawings that are their own share an outline, a copy has its relative's, and no two
    // drawings on the page share a gradient id.
    expect(
      new Set(OWN_IDS.map((id) => outlineOf(drawingAt(`art.office-${id}-surface`)))).size,
    ).toBe(OWN_IDS.length);
    for (const { id, relative } of COPIES) {
      expect(outlineOf(drawingAt(`art.office-${id}-surface`)), id).toBe(
        outlineOf(drawingAt(`art.office-${relative}-surface`)),
      );
    }
    const gradientIds = [...document.querySelectorAll('svg linearGradient')].map((gradient) =>
      gradient.getAttribute('id'),
    );
    expect(new Set(gradientIds).size).toBe(gradientIds.length);

    // In the dark theme the two grounds follow the theme, and the plate keeps its light-theme roles.
    press('art.theme-dark');
    const dark = color.dark;
    ({ at, drawingAt } = indexed());
    expect(at('art.ground-surface').style.backgroundColor).toBe(written(dark.surface));
    expect(at('art.ground-page').style.backgroundColor).toBe(written(dark.bg));
    expectRoles(
      drawingAt('art.office-sheriff-surface'),
      {
        body: [dark.artStart, dark.artEnd],
        paper: dark.surface,
        tone: dark.artTint,
        spot: dark.accent,
      },
      'sheriff on the dark surface',
    );
    expectRoles(
      drawingAt('art.office-sheriff-page'),
      { body: [dark.artStart, dark.artEnd], paper: dark.bg, tone: dark.artTint, spot: dark.accent },
      'sheriff on the dark page',
    );
    expect(at('art.office-sheriff-plate').style.backgroundColor).toBe(written(light.surface));
    expectRoles(
      drawingAt('art.office-sheriff-plate'),
      {
        body: [light.artStart, light.artEnd],
        paper: light.surface,
        tone: light.artTint,
        spot: light.accent,
      },
      'sheriff on its plate in the dark theme',
    );
  });

  it('every placeholder once', () => {
    // No drawing of the set names a relative, so two are made to.
    expect(COPY_IDS).toEqual([]);
    set.twoCopies = true;
    try {
      draw();
      press('art.theme-light');
      const light = color.light;
      const { at, drawingAt } = indexed();
      const specimens = [...document.querySelectorAll('[data-testid^="art.placeholder-"]')];
      // One specimen for each drawing that names a relative, and no line that says there is none.
      expect(
        specimens.map((specimen) =>
          (specimen.getAttribute('data-testid') ?? '').slice('art.placeholder-'.length),
        ),
      ).toEqual(set.copies.map(({ id }) => id));
      expect(document.querySelectorAll('[data-testid="art.placeholders-none"]')).toHaveLength(0);
      for (const { id, relative } of set.copies) {
        expect(at(`art.placeholder-${id}`).textContent, id).toBe(`${id} · copy of ${relative}`);
        // A copy copies a drawing that is its own.
        expect(OWN_IDS, id).toContain(relative);
        const drawing = drawingAt(`art.placeholder-${id}`);
        expect(drawing.getAttribute('width'), id).toBe('96');
        // Its source's drawing in the same roles: the art tint, never a grey of its own.
        expectRoles(
          drawing,
          {
            body: [light.artStart, light.artEnd],
            paper: light.surface,
            tone: light.artTint,
            spot: light.accent,
          },
          id,
        );
        expect(fillsOf(drawing), id).not.toContain(light.textSecondary);
        // The drawing its source holds, as the sheet shows it on the surface.
        expect(outlineOf(drawing), id).toBe(outlineOf(drawingAt(`art.office-${id}-surface`)));
      }
      // Every drawing is still on the sheet.
      expect(document.querySelectorAll('[data-testid^="art.office-"]')).toHaveLength(123);
    } finally {
      set.twoCopies = false;
    }
  });

  it('says none under Placeholders, as every drawing is its own', () => {
    draw();
    expect(COPY_IDS).toEqual([]);
    expect(OWN_IDS).toEqual(OFFICE_ART_IDS);
    expect(document.querySelectorAll('[data-testid^="art.placeholder-"]')).toHaveLength(0);
    expect(screen.getByTestId('art.placeholders-none').textContent).toBe('none');
    // The section keeps its heading, and every drawing is still on the sheet.
    expect(screen.getByRole('heading', { level: 2, name: 'Placeholders' })).toBeDefined();
    expect(document.querySelectorAll('[data-testid^="art.office-"]')).toHaveLength(123);
  });

  it('every glyph as a tile and two pins', () => {
    draw();
    press('art.theme-light');
    const light = color.light;
    const { at, drawingAt } = indexed();
    expect(OFFICE_ART_IDS).toHaveLength(41);
    expect(document.querySelectorAll('[data-testid^="art.glyph-tile-"]')).toHaveLength(41);
    expect(document.querySelectorAll('[data-testid^="art.pin-large-"]')).toHaveLength(41);
    expect(document.querySelectorAll('[data-testid^="art.pin-medium-"]')).toHaveLength(41);
    const drawn: string[] = [];
    for (const id of OFFICE_ART_IDS) {
      const row = at(`art.glyph-row-${id}`);
      expect(row.textContent, id).toBe(id);
      // The tile as an office tile of a row: a 36 point ink square holding the glyph at 22.
      const tile = at(`art.glyph-tile-${id}`);
      expect(tile.style.width, id).toBe(`${String(size.officeTile.md)}px`);
      expect(tile.style.height, id).toBe('36px');
      expect(tile.style.borderRadius, id).toBe(`${String(radius.control)}px`);
      expect(tile.style.backgroundColor, id).toBe(written(light.inverseBg));
      const onTile = drawingAt(`art.glyph-tile-${id}`);
      expect(onTile.getAttribute('width'), id).toBe('22');
      expect(fillsOf(onTile), id).toEqual([light.inverseText]);
      // The two pins: an ink disc of 36 or 28 inside its keyline, the glyph at 60% of the disc.
      for (const [name, disc, glyph] of [
        ['large', 36, '22'],
        ['medium', 28, '17'],
      ] as const) {
        const pin = at(`art.pin-${name}-${id}`);
        expect(row.contains(pin), id).toBe(true);
        expect(size.pin[name], name).toBe(disc);
        expect(pin.style.width, `${id} ${name}`).toBe(`${String(disc + 3)}px`);
        expect(pin.style.height, `${id} ${name}`).toBe(`${String(disc + 3)}px`);
        expect(pin.style.borderWidth, `${id} ${name}`).toBe(`${String(mapStyle.pinKeyline)}px`);
        expect(pin.style.borderColor, `${id} ${name}`).toBe(written(light.pinKeyline));
        expect(pin.style.backgroundColor, `${id} ${name}`).toBe(written(light.pinBg));
        expect(pin.style.borderRadius, `${id} ${name}`).toBe(`${String(radius.full)}px`);
        const onPin = drawingAt(`art.pin-${name}-${id}`);
        expect(onPin.getAttribute('width'), `${id} ${name}`).toBe(glyph);
        expect(onPin.getAttribute('viewBox'), `${id} ${name}`).toBe('0 0 24 24');
        expect(fillsOf(onPin), `${id} ${name}`).toEqual([light.pinGlyph]);
        // The same glyph on the tile and on both pins.
        expect(outlineOf(onPin), `${id} ${name}`).toBe(outlineOf(onTile));
      }
      drawn.push(outlineOf(onTile));
    }
    // Each drawing that is its own has a glyph of its own; a copy shows its relative's glyph.
    const glyphOf = (id: string): string | undefined => drawn[OFFICE_ART_IDS.indexOf(id as never)];
    expect(new Set(OWN_IDS.map(glyphOf)).size).toBe(OWN_IDS.length);
    for (const { id, relative } of COPIES) {
      expect(glyphOf(id), id).toBe(glyphOf(relative));
    }
  });

  it('the sheet sends nothing', () => {
    const fetched = vi.spyOn(globalThis, 'fetch');
    draw();
    press('art.theme-dark');
    press('art.text-130');
    expect(fetched).not.toHaveBeenCalled();
    expect(sessionFake.calls).toEqual([]);
    // The one call is the key subscription of the shortcut provider the test renders around the screen.
    expect(linksFake.calls).toEqual([{ op: 'subscribeKeyDown' }]);
    expect(document.querySelectorAll('img')).toHaveLength(0);
    fetched.mockRestore();
  });
});

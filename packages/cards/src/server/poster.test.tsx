import type { TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { POSTER_FIXTURES } from '../__fixtures__/poster.fixtures.ts';
import { CANVAS, glowClear } from '../canvas.ts';
import { gradientLine } from '../primitives/gradients.tsx';
import type { CanvasColors, CardTheme } from '../colors.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import type { PosterModel } from '../model/poster-parts.ts';
import { altText as resultsAltText, buildResultsModel } from '../model/results.ts';
import { altText as sleeperWinAltText, buildSleeperModel } from '../model/sleeper-win.ts';
import { kickerFitProblems } from '../regions/fit.ts';
import { layoutPoster, PosterCanvas } from '../templates/poster.tsx';
import {
  CARD_COLORS,
  cardT,
  expectAltGolden,
  expectCardGolden,
  plainCanvasProblems,
  ruleProblems,
} from './testing/golden.ts';

// TEST-card-render and CARD-tests for the poster: CARD-sleeper-win and CARD-results.

type FixtureName = keyof typeof POSTER_FIXTURES;
type Fixture = (typeof POSTER_FIXTURES)[FixtureName];

const FIXTURE_NAMES = Object.keys(POSTER_FIXTURES) as FixtureName[];
const THEMES: readonly CardTheme[] = ['light', 'dark'];
const SIZE = { width: 540, height: 675 };
const RIGHT = CANVAS.width - CANVAS.margin;
/** The line the district and the address block stand on, and the top of the fact tiles under it. */
const BASE = 902;
const TILES_TOP = 936;

let tEn: TFunction;
let tPseudo: TFunction;

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
});

const ctx = FIXTURE_CTX;

function modelOf(fixture: Fixture): PosterModel {
  return fixture.kind === 'sleeper_win'
    ? buildSleeperModel(fixture.data, tEn, ctx)
    : buildResultsModel(fixture.data, tEn, ctx);
}

function altOf(fixture: Fixture, t: TFunction): string {
  return fixture.kind === 'sleeper_win'
    ? sleeperWinAltText(fixture.data, t, ctx)
    : resultsAltText(fixture.data, t, ctx);
}

function renderOf(name: FixtureName): (colors: CanvasColors) => ReactElement {
  const model = modelOf(POSTER_FIXTURES[name]);
  return function render(colors) {
    return <PosterCanvas model={model} colors={colors} width={SIZE.width} />;
  };
}

function markupOf(name: FixtureName, theme: CardTheme): string {
  return renderToStaticMarkup(renderOf(name)(CARD_COLORS[theme]));
}

const TEXT_ELEMENT = /<text\b([^>]*)>([^<]*)<\/text>/g;

/** Each `<text>` element of the markup: its attributes as written and its content. */
function textsOf(markup: string): { attributes: string; content: string }[] {
  return [...markup.matchAll(TEXT_ELEMENT)].map((match) => ({
    attributes: match[1] ?? '',
    content: match[2] ?? '',
  }));
}

function linesOf(name: FixtureName): string[] {
  return textsOf(markupOf(name, 'light')).map((text) => text.content);
}

describe('Poster renders to PNG', () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(`poster.${name}`, renderOf(name), SIZE);
    });

    it(`${name} alt text matches its golden files`, () => {
      const fixture = POSTER_FIXTURES[name];
      expectAltGolden(`poster.${name}`, 'en', altOf(fixture, tEn));
      expectAltGolden(`poster.${name}`, 'pseudo', altOf(fixture, tPseudo));
    });
  }
});

describe('poster checks', () => {
  it('a poster is the same in both themes', () => {
    for (const name of FIXTURE_NAMES) {
      expect(markupOf(name, 'dark'), name).toBe(markupOf(name, 'light'));
    }
  });

  it('plain canvas, with no ruled line', () => {
    for (const name of FIXTURE_NAMES) {
      for (const theme of THEMES) {
        const markup = markupOf(name, theme);
        expect(plainCanvasProblems(markup, CARD_COLORS[theme], false), `${name} ${theme}`).toEqual(
          [],
        );
        expect(ruleProblems(markup), `${name} ${theme}`).toEqual([]);
        expect(markup, `${name} ${theme}`).not.toContain('rotate(');
      }
    }
  });

  it('the ground is the featured gradient under one coral glow in the top right corner', () => {
    const colors = CARD_COLORS.light;
    const markup = markupOf('sleeperUncontested', 'light');
    // Across the whole canvas at 120 degrees, in the canvas's own units.
    const line = gradientLine(CANVAS.gradient.featured, { x: 0, y: 0, width: 1080, height: 1350 });
    const ground = new RegExp(
      `<linearGradient id="([^"]+)" gradientUnits="userSpaceOnUse" x1="${String(line.x1)}" y1="${String(line.y1)}" x2="${String(line.x2)}" y2="${String(line.y2)}">`,
    ).exec(markup);
    expect(ground).not.toBeNull();
    expect(markup).toContain(
      colors.posterStops
        .map(([color, offset]) => `<stop offset="${String(offset)}" stop-color="${color}"></stop>`)
        .join(''),
    );
    expect(markup).toContain(
      `<rect x="0" y="0" width="1080" height="1350" fill="url(#${ground?.[1] ?? ''})"></rect>`,
    );
    const glow =
      /<radialGradient id="([^"]+)" gradientUnits="userSpaceOnUse" cx="1080" cy="0" r="320">/.exec(
        markup,
      );
    expect(glow).not.toBeNull();
    expect(markup).toContain(
      `<stop offset="0" stop-color="${colors.highlight}" stop-opacity="0.9"></stop><stop offset="1" stop-color="${colors.highlight}" stop-opacity="0"></stop>`,
    );
    expect(markup).toContain(
      `<rect x="760" y="0" width="320" height="320" fill="url(#${glow?.[1] ?? ''})"></rect>`,
    );
    expect(markup.split('<radialGradient').length - 1).toBe(1);
  });

  it('the statement is the one heavy line, clear of the glow', () => {
    for (const name of FIXTURE_NAMES) {
      const model = modelOf(POSTER_FIXTURES[name]);
      const layout = layoutPoster(model);
      expect(layout.statement.cut, name).toBe(false);
      expect(layout.statement.lines.map((line) => line.text).join(' '), name).toBe(model.statement);
      // Its cap top is at y 172; its right edge there keeps the glow's clear distance.
      const [first] = layout.statement.lines;
      expect(first?.baseline, name).toBe(172 + Math.round(0.745 * layout.statement.size * 10) / 10);
      const widest = Math.max(
        ...layout.statement.lines.map((line) =>
          measureText(line.text, { face: 'bold', size: layout.statement.size }),
        ),
      );
      expect(widest, name).toBeLessThanOrEqual(CANVAS.measure);
      expect(glowClear(RIGHT, 172), name).toBe(true);
      expect(kickerFitProblems(model.kicker, 'poster'), name).toEqual([]);
    }
    const layout = layoutPoster(modelOf(POSTER_FIXTURES.sleeperUncontested));
    expect(layout.statement).toEqual({
      size: 150,
      x: 63,
      lines: [
        { text: 'Nobody ran', baseline: 283.8 },
        { text: 'last time.', baseline: 427.8 },
      ],
      cut: false,
    });
    // ExtraBold, in the poster's text color.
    const statement = textsOf(markupOf('sleeperUncontested', 'light')).filter((text) =>
      text.attributes.includes('font-weight="800"'),
    );
    expect(statement.map((text) => text.content)).toEqual([
      'Nobody ran',
      'last time.',
      '$52.9K',
      '12',
    ]);
  });

  it('at most three numbers', () => {
    for (const name of FIXTURE_NAMES) {
      const numbers = textsOf(markupOf(name, 'light')).filter(
        (text) => text.attributes.includes('font-weight="800"') && /\d/.test(text.content),
      );
      expect(numbers.length, name).toBeLessThanOrEqual(3);
    }
  });

  it('the picture is whole, inside the margin, and stands on the base line', () => {
    for (const name of FIXTURE_NAMES) {
      const { district, column } = layoutPoster(modelOf(POSTER_FIXTURES[name]));
      expect(district.x + district.size, name).toBe(RIGHT);
      expect(district.y + district.size, name).toBe(BASE);
      expect(district.size, name).toBeGreaterThanOrEqual(280);
      expect(district.size, name).toBeLessThanOrEqual(420);
      // The column of text ends 36 short of it.
      expect(CANVAS.margin + column + 36, name).toBe(district.x);
    }
    // A two-line statement leaves room for the largest district.
    expect(layoutPoster(modelOf(POSTER_FIXTURES.sleeperUncontested)).district).toEqual({
      x: 594,
      y: 482,
      size: 420,
    });
  });

  it('a longer statement leaves a smaller district, never under its least size', () => {
    const base = modelOf(POSTER_FIXTURES.sleeperUncontested);
    // A five-digit margin takes three lines at the largest size.
    const three = layoutPoster({ ...base, statement: 'Won by 12,345 votes.' });
    expect(three.statement.size).toBe(150);
    expect(three.statement.lines.map((line) => line.text)).toEqual(['Won by', '12,345', 'votes.']);
    expect(three.statement.lines.at(-1)?.baseline).toBe(571.8);
    // 902 less the statement's last baseline less 44, in whole units.
    expect(three.district).toEqual({ x: 728, y: 616, size: 286 });
    // The column beside a smaller district is wider: the district's name takes one line and the
    // office its largest size, so the block still stands on the base line.
    expect(three.column).toBe(626);
    expect(three.label).toEqual([{ text: 'FIXTURE WREN COUNTY', baseline: 890 }]);
    expect(three.office).toEqual({
      size: 64,
      lines: [{ text: 'County Treasurer', baseline: 778 }],
    });
    // The second sentence has room for one line only, and it is never cut short: it is left off.
    expect(base.second).toBe('The 2023 winner had no opponent.');
    expect(three.second).toEqual([]);

    // Four lines at the smallest size: the sentence fits again, whole, 40 units over the office.
    const four = layoutPoster({
      ...base,
      statement: 'Nobody at all ran for this seat when it was last on the ballot here.',
    });
    expect(four.statement.size).toBe(104);
    expect(four.statement.lines).toHaveLength(4);
    expect(four.statement.cut).toBe(false);
    expect(four.district.size).toBe(308);
    expect(four.second.map((line) => line.text)).toEqual(['The 2023 winner had no', 'opponent.']);

    // A sentence longer than its two lines is not drawn in part.
    const long = layoutPoster({
      ...base,
      second: 'The 2023 winner had no opponent, and nobody filed against the winner before that.',
    });
    expect(long.second).toEqual([]);
    // No statement leaves the district under its least size.
    for (const model of [three, four]) {
      expect(model.district.size).toBeGreaterThanOrEqual(280);
      expect(model.district.y + model.district.size).toBe(BASE);
    }
  });

  it('the address block stands on the base line, and the district is never unlabeled', () => {
    for (const name of FIXTURE_NAMES) {
      const layout = layoutPoster(modelOf(POSTER_FIXTURES[name]));
      expect(layout.label.length, name).toBeGreaterThan(0);
      expect(layout.label.at(-1)?.baseline, name).toBe(BASE - 12);
      expect(layout.place?.baseline, name).toBe((layout.label[0]?.baseline ?? 0) - 54);
      expect(layout.office.lines.at(-1)?.baseline, name).toBe((layout.place?.baseline ?? 0) - 58);
      // Everything of the block is above the fact tiles.
      expect(BASE, name).toBeLessThan(TILES_TOP);
      // The second sentence keeps 40 units over the office.
      const officeTop = (layout.office.lines[0]?.baseline ?? 0) - 0.745 * layout.office.size;
      for (const line of layout.second) {
        expect(line.baseline + 40, name).toBeLessThanOrEqual(officeTop);
      }
    }
    expect(linesOf('sleeperUncontested')).toEqual([
      'DATA CENTERS',
      'Nobody ran',
      'last time.',
      'The 2023 winner',
      'had no opponent.',
      'County Treasurer',
      'Election Apr 6, 2027',
      'FIXTURE WREN',
      'COUNTY',
      'Pays a year',
      '$52.9K',
      'Days to file',
      '12',
      'closes Fri, Nov 27',
      'Last election: fixture.test, 2023.',
      'Pay: wrencounty.example, Nov 9.',
    ]);
  });

  it('a long office takes two lines at its smallest size, and a long district name two', () => {
    const layout = layoutPoster(modelOf(POSTER_FIXTURES.longOfficeAndDistrict));
    expect(layout.office).toEqual({
      size: 44,
      lines: [
        { text: 'Fixture Water District', baseline: 680 },
        { text: 'Board Member', baseline: 730 },
      ],
    });
    expect(layout.label).toEqual([
      { text: 'FIXTURE ALDER WATER', baseline: 842 },
      { text: 'DISTRICT, ZONE 4', baseline: 890 },
    ]);
    // A one-line office takes the first size that fits the column.
    expect(layoutPoster(modelOf(POSTER_FIXTURES.sleeperUncontested)).office).toEqual({
      size: 52,
      lines: [{ text: 'County Treasurer', baseline: 730 }],
    });
  });

  it('the drawing stands on a white plate, or the place of a seat in its state', () => {
    const colors = CARD_COLORS.light;
    const model = modelOf(POSTER_FIXTURES.noOutline);
    expect(model.place).toBeNull();
    const markup = markupOf('noOutline', 'light');
    expect(markup).toContain(
      `<rect x="594" y="482" width="420" height="420" fill="${colors.onHero}" rx="28"></rect>`,
    );
    // The drawing is whole, inside the plate: 364 units of a 96-unit grid.
    expect(markup).toContain('<g transform="translate(622 510) scale(3.792)">');
    expect(markup).not.toContain('M150 90 L610 0');
    // Its roles are the poster's own, the same in both themes: a flat body in the poster blue.
    // The one linear gradient is the ground's.
    expect(markup.split('<linearGradient').length - 1).toBe(1);
    // A seat that is lent its drawing: the state in its tint and the district on it, once.
    for (const theme of THEMES) {
      const seat = markupOf('inItsState', theme);
      expect(seat).toContain(`<rect x="594" y="482" width="420" height="420"`);
      expect(seat).toContain(`fill="${CARD_COLORS.light.placeTint}"`);
      expect(seat.split('M150 90 L610 0').length - 1).toBe(1);
      expect(seat).not.toContain('scale(3.792)');
      // A small one has a pin and no shape.
      const small = markupOf('pinInItsState', theme);
      expect(small).not.toContain('M150 90 L610 0');
      expect(small).toContain(`fill="${colors.accent}"`);
    }
  });

  it('the results posters say whether the result is final', () => {
    expect(linesOf('results')).toEqual(
      expect.arrayContaining([
        'Won by 312',
        'votes.',
        'Election Nov 3, 2026',
        'Turnout',
        'about',
        '23%',
        'Candidates',
        '3',
        'Results: elections.fixture.test, Nov 9.',
        'Certified results.',
      ]),
    );
    expect(linesOf('results')).not.toContain('These results are');
    expect(linesOf('resultsUnofficial')).toEqual(
      expect.arrayContaining(['These results are', 'not final yet.', 'Unofficial results.']),
    );
  });

  it('a poster flags a deadline of seven days or fewer, and a day count has its date', () => {
    const colors = CARD_COLORS.light;
    const flagged = markupOf('fiveDays', 'light');
    expect(flagged.split(`fill="${colors.highlight}"`).length - 1).toBe(1);
    expect(linesOf('fiveDays')).toEqual(
      expect.arrayContaining(['Days to file', '5', 'closes Fri, Nov 20']),
    );
    for (const name of FIXTURE_NAMES) {
      if (name === 'fiveDays') {
        continue;
      }
      expect(markupOf(name, 'light'), name).not.toContain(`fill="${colors.highlight}"`);
    }
    for (const name of FIXTURE_NAMES) {
      const model = modelOf(POSTER_FIXTURES[name]);
      for (const fact of model.facts) {
        if (fact.kind === 'figure' && fact.label === tEn('cards:fact.daysToFile_other')) {
          expect(fact.dateLine, name).not.toBeNull();
          expect(linesOf(name), name).toContain(fact.dateLine);
        }
      }
    }
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createI18n } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { G, Rect, Svg } from '@citizenrun/cards/primitives';
import { THUMBNAIL_FIXTURES, THUMBNAIL_NOW } from '../__fixtures__/thumbnail.fixtures.ts';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import type { CardContext } from '../feed.ts';
import { fitWrapped, setStrictGlyphs } from '../layout-text.ts';
import type { RunAgainstData } from '../model/run-against.ts';
import { buildOfficeThumb, thumbFitProblems } from '../model/thumbnail.ts';
import type { ThumbModel } from '../model/thumbnail.ts';
import { BOLD, COLORS, LABEL, MEDIUM } from '../regions/testing/support.ts';
import { draw, elementsOf, linesOf, lineWith, marginProblems } from '../regions/testing/tree.ts';
import type { Drawn } from '../regions/testing/tree.ts';
import { ThumbnailCanvas } from '../templates/thumbnail.tsx';
import {
  CARD_COLORS,
  cardT,
  expectCardGolden,
  gradientIds,
  plainCanvasProblems,
  ruleProblems,
  scanTags,
} from './testing/golden.ts';

// TEST-card-render and CARD-tests for the office thumbnail.

type FixtureName = keyof typeof THUMBNAIL_FIXTURES;

const FIXTURE_NAMES = Object.keys(THUMBNAIL_FIXTURES) as FixtureName[];
const THEMES: readonly CardTheme[] = ['light', 'dark'];
const SIZE = { width: 540, height: 675 };
const ctx: CardContext = { locale: 'en', now: THUMBNAIL_NOW };

let tEn: TFunction;

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
});

function modelOf(data: RunAgainstData): ThumbModel {
  return buildOfficeThumb(data, tEn, ctx);
}

function renderOf(data: RunAgainstData): (colors: CanvasColors) => ReactElement {
  const model = modelOf(data);
  return function render(colors) {
    return <ThumbnailCanvas model={model} colors={colors} width={SIZE.width} />;
  };
}

function markupOf(data: RunAgainstData, theme: CardTheme): string {
  return renderToStaticMarkup(renderOf(data)(CARD_COLORS[theme]));
}

/** The canvas of a model as primitives, drawn with colors that name their own role. */
function canvasOf(model: ThumbModel, width = SIZE.width): Drawn {
  const [root] = draw(<ThumbnailCanvas model={model} colors={COLORS} width={width} />);
  if (root === undefined) {
    throw new Error('The thumbnail drew nothing.');
  }
  return root;
}

/** The groups a canvas places by a transform: its drawing, and its tile's glyph. */
function placedGroups(root: Drawn): Drawn[] {
  return elementsOf([root], G).filter((group) => group.props.transform !== undefined);
}

/** The known fixture's office with some of its fields replaced. */
function dataWith(overrides: Partial<OfficeSummary>): RunAgainstData {
  const { known } = THUMBNAIL_FIXTURES;
  return { ...known, office: { ...known.office, ...overrides } };
}

const NOTHING_KNOWN: Partial<OfficeSummary> = {
  payKind: null,
  payAnnualCents: null,
  payAmountCents: null,
  payPeriod: null,
  votesToWin: null,
  votesEstimated: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  fieldMeta: {},
};

const TEXT_ELEMENT = /<text\b([^>]*)>([^<]*)<\/text>/g;

/** Each `<text>` element of the markup: its attributes as written and its content. */
function textsOf(markup: string): { attributes: string; content: string }[] {
  return [...markup.matchAll(TEXT_ELEMENT)].map((match) => ({
    attributes: match[1] ?? '',
    content: (match[2] ?? '').replaceAll('&amp;', '&'),
  }));
}

/** The ExtraBold text elements that hold a digit: the numbers of a canvas. */
function boldNumbers(markup: string): string[] {
  return textsOf(markup)
    .filter((text) => text.attributes.includes('font-weight="800"') && /\d/.test(text.content))
    .map((text) => text.content);
}

describe('office thumbnail matches its golden image', () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(`thumbnail.${name}`, renderOf(THUMBNAIL_FIXTURES[name]), SIZE);
    });
  }
});

describe('thumbnail checks', () => {
  it('nothing under 72 units', () => {
    expect(CANVAS.thumbnailMinType).toBe(72);
    const models = [
      ...FIXTURE_NAMES.map((name) => modelOf(THUMBNAIL_FIXTURES[name])),
      modelOf(dataWith(NOTHING_KNOWN)),
      // A title long enough to take its smallest step.
      modelOf(dataWith({ title: 'Fixture Regional Water and Sanitation District Board Members' })),
    ];
    let lines = 0;
    for (const model of models) {
      for (const theme of THEMES) {
        const markup = renderToStaticMarkup(
          <ThumbnailCanvas model={model} colors={CARD_COLORS[theme]} width={SIZE.width} />,
        );
        for (const tag of scanTags(markup).filter((scanned) => scanned.name === 'text')) {
          const size = Number(tag.attributes.get('font-size'));
          expect(size, `${model.title} ${theme}`).toBeGreaterThanOrEqual(CANVAS.thumbnailMinType);
          lines += 1;
        }
      }
    }
    expect(lines).toBeGreaterThan(0);
  });

  it('plain thumbnail', () => {
    for (const name of FIXTURE_NAMES) {
      for (const theme of THEMES) {
        const markup = markupOf(THUMBNAIL_FIXTURES[name], theme);
        expect(plainCanvasProblems(markup, CARD_COLORS[theme], false), `${name} ${theme}`).toEqual(
          [],
        );
        // A thumbnail holds no photo and no glow, and it declares one gradient: its drawing's body.
        const tags = scanTags(markup).map((tag) => tag.name);
        expect(tags, `${name} ${theme}`).not.toContain('image');
        const gradients = gradientIds(markup);
        expect(gradients.radial, `${name} ${theme}`).toEqual([]);
        expect(gradients.linear.length, `${name} ${theme}`).toBe(1);
        // No ruled line: the last line stands in a pill.
        expect(ruleProblems(markup), `${name} ${theme}`).toEqual([]);
        // Nothing moves and nothing is written twice over: no transform but the placed drawings'.
        for (const tag of scanTags(markup)) {
          const transform = tag.attributes.get('transform');
          if (transform !== undefined) {
            expect(transform, `${name} ${theme}`).toMatch(
              /^translate\(-?[\d.]+ -?[\d.]+\) scale\([\d.]+\)$/,
            );
          }
        }
      }
    }
  });

  it('one number', () => {
    for (const name of FIXTURE_NAMES) {
      for (const theme of THEMES) {
        const numbers = boldNumbers(markupOf(THUMBNAIL_FIXTURES[name], theme));
        expect(numbers.length, `${name} ${theme}`).toBeLessThanOrEqual(3);
      }
    }
    expect(boldNumbers(markupOf(THUMBNAIL_FIXTURES.known, 'light'))).toEqual(['$52,900']);
    expect(boldNumbers(markupOf(THUMBNAIL_FIXTURES.noDeadline, 'light'))).toEqual(['$18,400']);
    expect(boldNumbers(markupOf(THUMBNAIL_FIXTURES.estimate, 'light'))).toEqual(['2,100']);
    // The figure is the only ExtraBold line of a thumbnail.
    for (const name of FIXTURE_NAMES) {
      const heavy = textsOf(markupOf(THUMBNAIL_FIXTURES[name], 'light')).filter((text) =>
        text.attributes.includes('font-weight="800"'),
      );
      expect(heavy.length, name).toBe(1);
    }
  });

  it('a day count has its date', () => {
    const lines = (name: FixtureName): string[] =>
      textsOf(markupOf(THUMBNAIL_FIXTURES[name], 'light')).map((text) => text.content);
    expect(lines('known')).toContain('12 days · Fri, Nov 27');
    expect(lines('estimate')).toContain('5 days · Fri, Nov 20');
    // No line of any fixture holds a day count without a date after it.
    for (const name of FIXTURE_NAMES) {
      for (const line of lines(name)) {
        if (/\bdays?\b/.test(line) && /\d/.test(line)) {
          expect(line, name).toMatch(/^\d+ days? · \w{3}, \w{3} \d{1,2}$/);
        }
      }
    }
    // With the days as the figure, the caption names them and the last line still dates them.
    const counted = modelOf(
      dataWith({
        payKind: null,
        payAnnualCents: null,
        payAmountCents: null,
        payPeriod: null,
        votesToWin: null,
        votesEstimated: null,
      }),
    );
    const drawn = linesOf([canvasOf(counted)]).map((line) => line.text);
    expect(drawn).toEqual(['County', 'Treasurer', '12', 'days to file', '12 days · Fri, Nov 27']);
  });

  it('no sticker, no source, no flag', () => {
    const sources = createI18n().getResourceBundle('en', 'cards') as {
      source: Record<string, string>;
    };
    const sourceWords = Object.values(sources.source).map(
      (value) => value.split(/[:{]/)[0] ?? value,
    );
    expect(sourceWords.length).toBeGreaterThan(0);
    for (const name of FIXTURE_NAMES) {
      for (const theme of THEMES) {
        const colors = CARD_COLORS[theme];
        const markup = markupOf(THUMBNAIL_FIXTURES[name], theme);
        const label = `${name} ${theme}`;
        for (const text of textsOf(markup)) {
          for (const words of sourceWords) {
            expect(text.content.startsWith(`${words}:`), label).toBe(false);
          }
          // No capital label either: a thumbnail has no kicker, no sticker and no flag.
          expect(text.attributes.includes(`font-weight="${LABEL.fontWeight}"`), label).toBe(
            text.attributes.includes(`font-size="${String(CANVAS.type.thumb.title[0][0])}"`) ||
              text.attributes.includes(`font-size="${String(CANVAS.type.thumb.title[1][0])}"`),
          );
        }
        expect(markup, label).not.toContain('rotate(');
        for (const tag of scanTags(markup)) {
          expect(tag.attributes.get('fill'), label).not.toBe(colors.highlight);
          expect(tag.attributes.get('fill'), label).not.toBe(colors.accent === colors.highlight);
        }
      }
    }
    // The estimate fixture closes in five days, where a card would raise its flag.
    expect(markupOf(THUMBNAIL_FIXTURES.estimate, 'light')).not.toContain(
      CARD_COLORS.light.highlight,
    );
  });

  it('positions', () => {
    const root = canvasOf(modelOf(THUMBNAIL_FIXTURES.known));
    expect(root.type).toBe(Svg);
    expect(root.props).toEqual({
      width: 540,
      height: 675,
      viewBox: '0 0 1080 1350',
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': true,
      focusable: 'false',
    });
    expect(canvasOf(modelOf(THUMBNAIL_FIXTURES.known), 179).props).toMatchObject({
      width: 179,
      height: 223.8,
    });

    // The ground, the issue's tile and the pill, in drawing order.
    expect(elementsOf([root], Rect).map((rect) => rect.props)).toEqual([
      { x: 0, y: 0, width: 1080, height: 1350, fill: 'c-surface' },
      { x: 66, y: 66, width: 120, height: 120, fill: 'c-issue-tint', rx: CANVAS.radius.thumbTile },
      { x: 66, y: 1160, width: 948, height: 124, fill: 'c-tint-blue', rx: 62 },
    ]);

    // The drawing, whole, against the right margin; then the tile's glyph in the issue's color.
    const groups = placedGroups(root);
    expect(groups.map((group) => group.props.transform)).toEqual([
      'translate(674 66) scale(3.542)',
      'translate(87.6 87.6) scale(3.2)',
    ]);
    // The drawing comes right after the paper, under every line of text.
    expect(root.children[1]).toBe(groups[0]);
    const [body] = elementsOf([root], 'linearGradient');
    expect(elementsOf(body?.children ?? [], 'stop').map((stop) => stop.props.stopColor)).toEqual([
      'c-art-start',
      'c-art-end',
    ]);
    expect(marginProblems([root])).toEqual([]);

    // The title from cap top 226, a line step of its size plus 6; then the figure, the caption and the line.
    expect(linesOf([root]).map((line) => [line.text, line.props.x, line.props.y])).toEqual([
      ['County', 66, round1(226 + CAP_HEIGHT * 104)],
      ['Treasurer', 66, round1(226 + CAP_HEIGHT * 104 + 110)],
      ['$52,900', round1(66 - 0.02 * 223), 1000],
      ['a year', 66, 1098],
      ['12 days · Fri, Nov 27', 110, 1247],
    ]);
    expect(lineWith([root], 'County').props).toMatchObject({ ...LABEL, fontSize: 104 });
    expect(lineWith([root], '$52,900').props).toMatchObject({ ...BOLD, fontSize: 223 });
    expect(lineWith([root], 'a year').props).toMatchObject({ ...MEDIUM, fontSize: 72 });
    expect(lineWith([root], '12 days · Fri, Nov 27').props).toMatchObject({
      ...MEDIUM,
      fontSize: 72,
      fill: 'c-text',
    });
    for (const line of linesOf([root])) {
      expect(line.props.fill, line.text ?? '').toBe('c-text');
      // Tracked text is switched off: no line carries letter spacing.
      expect(line.props.letterSpacing, line.text ?? '').toBeUndefined();
    }
  });

  it('the estimate word leads the figure', () => {
    const root = canvasOf(modelOf(THUMBNAIL_FIXTURES.estimate));
    const about = lineWith([root], 'about');
    const figure = lineWith([root], '2,100');
    expect(about.props).toMatchObject({ ...MEDIUM, x: 66, y: 1000, fontSize: 72 });
    // The word is 208.2 wide at 72, and the figure starts 22 after it, fitted to what is left.
    expect(figure.props).toMatchObject({ ...BOLD, x: 296.2, y: 1000, fontSize: 256 });
    expect(lineWith([root], 'votes to win').props).toMatchObject({ x: 66, y: 1098 });
  });

  it('without a tile the title starts at the top', () => {
    const untiled = modelOf(dataWith({ headlineIssueId: null, issues: [] }));
    expect(untiled.issueId).toBeNull();
    const root = canvasOf(untiled);
    const { size } = fitWrapped(untiled.title, 'title', CANVAS.type.thumb.title, 560);
    expect(lineWith([root], 'County').props.y).toBe(round1(80 + CAP_HEIGHT * size));
    // Only the ground and the pill are left, and the drawing's group is the only one.
    expect(elementsOf([root], Rect).length).toBe(2);
    expect(placedGroups(root).length).toBe(1);

    // An issue the colors do not hold is no issue: no tile, and the title at the top.
    const unknownIssue = canvasOf({ ...modelOf(THUMBNAIL_FIXTURES.known), issueId: 'schools' });
    expect(elementsOf([unknownIssue], Rect).length).toBe(2);
    expect(lineWith([unknownIssue], 'County').props.y).toBe(round1(80 + CAP_HEIGHT * size));
    const notAnIssue = canvasOf({ ...modelOf(THUMBNAIL_FIXTURES.known), issueId: 'not-an-issue' });
    expect(elementsOf([notAnIssue], Rect).length).toBe(2);
  });

  it('a long title keeps to its column', () => {
    const long = modelOf(
      dataWith({ title: 'Fixture Regional Water and Sanitation District Board Members' }),
    );
    const root = canvasOf(long);
    const title = linesOf([root]).slice(0, 3);
    expect(title.map((line) => line.text)).toEqual(['Fixture', 'Regional', 'Water and…']);
    expect(title.map((line) => line.props.y)).toEqual([
      round1(226 + CAP_HEIGHT * 88),
      round1(226 + CAP_HEIGHT * 88 + 94),
      round1(226 + CAP_HEIGHT * 88 + 188),
    ]);
    expect(thumbFitProblems(long)).toEqual([]);
  });

  it('unknown is said once', () => {
    const model = modelOf(dataWith(NOTHING_KNOWN));
    for (const theme of THEMES) {
      const markup = renderToStaticMarkup(
        <ThumbnailCanvas model={model} colors={CARD_COLORS[theme]} width={SIZE.width} />,
      );
      const contents = textsOf(markup).map((text) => text.content);
      expect(contents.filter((content) => content === 'not known yet').length, theme).toBe(1);
      // A canvas with no figure has no ExtraBold at all.
      expect(markup, theme).not.toContain('font-weight="800"');
    }
    const root = canvasOf(model);
    expect(linesOf([root]).map((line) => [line.text, line.props.x, line.props.y])).toEqual([
      ['County', 66, round1(226 + CAP_HEIGHT * 104)],
      ['Treasurer', 66, round1(226 + CAP_HEIGHT * 104 + 110)],
      ['not known yet', 66, 1000],
      ['pay', 66, 1098],
      ['Fixture Wren County, ZZ', 110, 1247],
    ]);
    expect(lineWith([root], 'not known yet').props).toMatchObject({
      ...MEDIUM,
      fontSize: CANVAS.type.heroUnknown[0],
    });
  });

  it('nothing drawable for the last line leaves the pill off', () => {
    const root = canvasOf({ ...modelOf(THUMBNAIL_FIXTURES.known), lastLine: '' });
    expect(elementsOf([root], Rect).map((rect) => rect.props.fill)).toEqual([
      'c-surface',
      'c-issue-tint',
    ]);
  });

  it('pure', () => {
    // Neither the builder nor the template reads a clock: the day comes from ctx.now alone.
    for (const file of ['model/thumbnail.ts', 'templates/thumbnail.tsx']) {
      const source = readFileSync(join(import.meta.dirname, '..', file), 'utf8');
      expect(source, file).not.toMatch(/Date\.now|new Date\(\s*\)|performance\.now/);
    }
    for (const name of FIXTURE_NAMES) {
      const data = THUMBNAIL_FIXTURES[name];
      expect(markupOf(data, 'light'), name).toBe(markupOf(data, 'light'));
    }
  });

  it('no line leaves its slot', () => {
    for (const name of FIXTURE_NAMES) {
      expect(thumbFitProblems(modelOf(THUMBNAIL_FIXTURES[name])), name).toEqual([]);
    }
  });
});

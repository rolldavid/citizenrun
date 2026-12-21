import type { TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import {
  buildConfirmDistrictsModel,
  altText as confirmDistrictsAltText,
} from '../model/confirm-districts.ts';
import type { HeadlineModel } from '../model/headline-parts.ts';
import {
  buildSpotlightTitleModel,
  altText as issueSpotlightAltText,
} from '../model/issue-spotlight.ts';
import { buildStoryModel, altText as nationwideStoryAltText } from '../model/nationwide-story.ts';
import { buildNewFilingModel, altText as newFilingAltText } from '../model/new-filing.ts';
import { buildPaidTitleModel, altText as paidOfficesAltText } from '../model/paid-offices.ts';
import { buildSetLocationModel, altText as setLocationAltText } from '../model/set-location.ts';
import { HeadlineCanvas, headlineFitProblems, layoutHeadline } from '../templates/headline.tsx';
import { draw, marginProblems } from '../regions/testing/tree.ts';
import {
  CARD_COLORS,
  cardT,
  expectAltGolden,
  expectCardGolden,
  gradientIds,
  plainCanvasProblems,
  ruleProblems,
} from './testing/golden.ts';

// TEST-card-render and CARD-tests for the headline canvas and the six cards that use it.

type FixtureName = keyof typeof HEADLINE_FIXTURES;

const FIXTURE_NAMES = Object.keys(HEADLINE_FIXTURES) as FixtureName[];
const THEMES: readonly CardTheme[] = ['light', 'dark'];
const SIZE = { width: 540, height: 675 };

let tEn: TFunction;
let tPseudo: TFunction;

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
});

const ctx = FIXTURE_CTX;
const F = HEADLINE_FIXTURES;

/** The model of a fixture and its alt text, each by the card's own builder. */
function cardOf(name: FixtureName, t: TFunction): { model: HeadlineModel | null; alt: string } {
  switch (name) {
    case 'spotlightTitle':
      return {
        model: buildSpotlightTitleModel(F[name], t, ctx),
        alt: issueSpotlightAltText(F[name], t, ctx),
      };
    case 'paidTitle':
      return {
        model: buildPaidTitleModel(F[name], t, ctx),
        alt: paidOfficesAltText(F[name], t, ctx),
      };
    case 'newFiling':
    case 'newFilingLongOffice':
      return {
        model: buildNewFilingModel(F[name], t, ctx),
        alt: newFilingAltText(F[name], t, ctx),
      };
    case 'story':
    case 'storyWithFacts':
      return {
        model: buildStoryModel(F[name], t, ctx),
        alt: nationwideStoryAltText(F[name], t, ctx),
      };
    case 'setLocation':
      return { model: buildSetLocationModel(t), alt: setLocationAltText(F[name], t, ctx) };
    case 'confirmDistricts':
      return {
        model: buildConfirmDistrictsModel(t),
        alt: confirmDistrictsAltText(F[name], t, ctx),
      };
  }
}

function modelOf(name: FixtureName): HeadlineModel {
  const { model } = cardOf(name, tEn);
  if (model === null) {
    throw new Error(`${name} has no canvas`);
  }
  return model;
}

function renderOf(name: FixtureName): (colors: CanvasColors) => ReactElement {
  const model = modelOf(name);
  return function render(colors) {
    return <HeadlineCanvas model={model} colors={colors} width={SIZE.width} />;
  };
}

function markupOf(name: FixtureName, theme: CardTheme): string {
  return renderToStaticMarkup(renderOf(name)(CARD_COLORS[theme]));
}

describe('Headline renders to PNG', () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(`headline.${name}`, renderOf(name), SIZE);
    });

    it(`${name} alt text matches its golden files`, () => {
      expectAltGolden(`headline.${name}`, 'en', cardOf(name, tEn).alt);
      expectAltGolden(`headline.${name}`, 'pseudo', cardOf(name, tPseudo).alt);
    });
  }
});

const TEXT_ELEMENT = /<text\b([^>]*)>([^<]*)<\/text>/g;

/** Each `<text>` element of the markup: its attributes as written and its content. */
function textsOf(markup: string): { attributes: string; content: string }[] {
  return [...markup.matchAll(TEXT_ELEMENT)].map((match) => ({
    attributes: match[1] ?? '',
    content: (match[2] ?? '').replaceAll('&amp;', '&'),
  }));
}

function linesOf(name: FixtureName): string[] {
  return textsOf(markupOf(name, 'light')).map((text) => text.content);
}

/** The lines of a fixture set in the heaviest face. */
function heavyOf(name: FixtureName): string[] {
  return textsOf(markupOf(name, 'light'))
    .filter((text) => text.attributes.includes('font-weight="800"'))
    .map((text) => text.content);
}

/** How many times `part` is written in `markup`. */
function count(markup: string, part: string): number {
  return markup.split(part).length - 1;
}

/** A model with another statement in the place of its own. */
function withStatement(model: HeadlineModel, text: string): HeadlineModel {
  if (model.top.kind !== 'statement') {
    throw new Error('Expected a canvas with a statement.');
  }
  return { ...model, top: { ...model.top, text } };
}

/** The top of the fact tiles, the right margin, and the lines a drawing stands on. */
const TILES_TOP = 936;
const RIGHT = 1014;
const FOOT = 1284;

describe('headline checks', () => {
  it('plain canvas, with no ruled line', () => {
    for (const name of FIXTURE_NAMES) {
      for (const theme of THEMES) {
        const markup = markupOf(name, theme);
        expect(plainCanvasProblems(markup, CARD_COLORS[theme], false), `${name} ${theme}`).toEqual(
          [],
        );
        expect(ruleProblems(markup), `${name} ${theme}`).toEqual([]);
        expect(markup, `${name} ${theme}`).not.toContain('opacity');
        // Nothing on a headline canvas is outlined, and none carries a sticker or a flag here.
        expect(markup, `${name} ${theme}`).not.toContain('stroke');
        expect(markup, `${name} ${theme}`).not.toContain(CARD_COLORS[theme].highlight);
      }
      expect(headlineFitProblems(modelOf(name)), name).toEqual([]);
      expect(layoutHeadline(modelOf(name)).statement.cut, name).toBe(false);
    }
  });

  it('keeps every tile, drawing and glyph inside the margin', () => {
    for (const name of FIXTURE_NAMES) {
      const tree = draw(renderOf(name)(CARD_COLORS.light));
      expect(tree[0]?.props, name).toMatchObject({
        width: 540,
        height: 675,
        viewBox: '0 0 1080 1350',
        'aria-hidden': true,
      });
      expect(marginProblems(tree), name).toEqual([]);
    }
  });

  it('a canvas with no figure has nothing in the heaviest face', () => {
    expect(heavyOf('spotlightTitle')).toEqual(['5']);
    expect(heavyOf('paidTitle')).toEqual(['$40,000']);
    // The statement of a filing and of a story is no figure: only their two facts are heavy.
    expect(heavyOf('newFiling')).toEqual(['3', '12']);
    expect(heavyOf('newFilingLongOffice')).toEqual(['3', '12']);
    expect(heavyOf('storyWithFacts')).toEqual(['14', '6']);
    expect(heavyOf('story')).toEqual([]);
    expect(heavyOf('setLocation')).toEqual([]);
    expect(heavyOf('confirmDistricts')).toEqual([]);
    for (const name of FIXTURE_NAMES) {
      // At most three numbers, and every heavy line is one.
      expect(heavyOf(name).length, name).toBeLessThanOrEqual(3);
      for (const line of heavyOf(name)) {
        expect(line, name).toMatch(/\d/);
      }
      // Every statement and sentence is in the title face.
      const { statement } = layoutHeadline(modelOf(name));
      for (const line of statement.lines) {
        const drawn = textsOf(markupOf(name, 'light')).find((text) => text.content === line.text);
        expect(drawn?.attributes, `${name}: ${line.text}`).toContain('font-weight="700"');
        expect(drawn?.attributes, `${name}: ${line.text}`).toContain(
          `font-size="${String(statement.size)}"`,
        );
      }
    }
  });

  it('a title page leads with its figure, fitted to the measure, over its sentence', () => {
    const spotlight = layoutHeadline(modelOf('spotlightTitle'));
    // One digit takes the largest size; its cap top is at 196 and it hangs 2% of its size left.
    expect(spotlight.figure).toEqual({ text: '5', size: 280, x: 66 - 0.02 * 280, baseline: 404.6 });
    expect(spotlight.statement).toEqual({
      size: 96,
      x: 66 - 0.01 * 96,
      lines: [
        { text: 'offices near you', baseline: 532.1 },
        { text: 'that decide data', baseline: 632.1 },
        { text: 'center deals.', baseline: 732.1 },
      ],
      cut: false,
    });
    const paid = layoutHeadline(modelOf('paidTitle'));
    expect(paid.figure).toMatchObject({ text: '$40,000', size: 210, baseline: 352.5 });
    expect(measureText('$40,000', { face: 'bold', size: 210 })).toBeLessThanOrEqual(948);
    expect(measureText('$40,000', { face: 'bold', size: 211 })).toBeGreaterThan(948);
    // The sentence starts 56 under the figure's baseline, by its cap top.
    expect(paid.statement.lines[0]?.baseline).toBe(480);
    expect(paid.statement.lines.map((line) => line.text)).toEqual([
      'or more a year, at',
      'offices in your',
      'state.',
    ]);
    for (const layout of [spotlight, paid]) {
      // The sentence ends 40 units or more over the tile.
      expect((layout.statement.lines.at(-1)?.baseline ?? 0) + 40).toBeLessThanOrEqual(884);
      expect(layout.tile).toEqual({ x: 614, y: 884, size: 400 });
      expect(layout.art).toBeNull();
    }
    const figure = textsOf(markupOf('spotlightTitle', 'light')).find(
      (text) => text.content === '5',
    );
    expect(figure?.attributes).toContain('x="60.4" y="404.6"');
    expect(figure?.attributes).toContain(`fill="${CARD_COLORS.light.text}"`);
  });

  it("the tile of a title page is whole: the issue's own, or the brand's for a card with no issue", () => {
    for (const theme of THEMES) {
      const colors = CARD_COLORS[theme];
      const issue = colors.issue['data-centers-ai'];
      if (issue === undefined) {
        throw new Error('The colors hold the issue.');
      }
      const spotlight = markupOf('spotlightTitle', theme);
      expect(spotlight).toContain(
        `<rect x="614" y="884" width="400" height="400" fill="${issue.tint}" rx="120"></rect><g transform="translate(686 956) scale(10.667)"><g><path fill="${issue.color}"`,
      );
      expect(gradientIds(spotlight)).toEqual({ linear: [], radial: [] });

      // Paid offices has no issue: the blue tint, and the banknote painted corner to corner like a drawing's body.
      const paid = markupOf('paidTitle', theme);
      const [gradient] = gradientIds(paid).linear;
      expect(gradientIds(paid)).toEqual({ linear: [gradient], radial: [] });
      expect(paid).toContain(
        `<linearGradient id="${gradient ?? ''}" gradientUnits="userSpaceOnUse" x1="614" y1="884" x2="1014" y2="1284"><stop offset="0" stop-color="${colors.artStart}"></stop><stop offset="1" stop-color="${colors.artEnd}"></stop></linearGradient>`,
      );
      expect(paid).toContain(
        `<rect x="614" y="884" width="400" height="400" fill="${colors.tintBlue}" rx="120"></rect><g transform="translate(686 956) scale(10.667)"><g><path fill="url(#${gradient ?? ''})"`,
      );
      // No issue color is on the canvas, and no kicker tile.
      for (const value of Object.values(colors.issue)) {
        expect(paid).not.toContain(`"${value.color}"`);
      }
      expect(count(paid, '<rect')).toBe(3);
    }
    // An icon this build does not know draws no tile, and the canvas still draws.
    const unknown: HeadlineModel = {
      ...modelOf('paidTitle'),
      middle: { kind: 'bigIcon', iconIssueId: 'fixture-issue', fill: 'text' },
    };
    const markup = renderToStaticMarkup(
      <HeadlineCanvas model={unknown} colors={CARD_COLORS.light} width={540} />,
    );
    expect(count(markup, '<rect')).toBe(2);
    expect(markup).toContain('$40,000');
  });

  it('the pager is a pill for the page in view and a dot for each page after it', () => {
    for (const theme of THEMES) {
      const colors = CARD_COLORS[theme];
      const markup = markupOf('spotlightTitle', theme);
      expect(markup).toContain(
        `<rect x="66" y="1236" width="60" height="24" fill="${colors.brand}" rx="12"></rect>`,
      );
      // Five offices after the title page, 40 units apart.
      for (const cx of [154, 194, 234, 274, 314]) {
        expect(markup).toContain(
          `<circle cx="${String(cx)}" cy="1248" r="12" fill="${colors.rule}"></circle>`,
        );
      }
      expect(count(markup, '<circle')).toBe(5);
      const note = textsOf(markup).find((text) => text.content === 'In your districts');
      expect(note?.attributes).toContain('x="66" y="1180"');
      expect(note?.attributes).toContain('font-weight="400" font-size="40"');
      expect(note?.attributes).toContain(`fill="${colors.textSecondary}"`);
    }
    expect(count(markupOf('paidTitle', 'light'), '<circle')).toBe(4);
    expect(linesOf('spotlightTitle')).toEqual([
      'DATA CENTERS',
      '5',
      'offices near you',
      'that decide data',
      'center deals.',
      'In your districts',
    ]);
    // A note too long for its slot is cut before the tile.
    const long: HeadlineModel = {
      ...modelOf('paidTitle'),
      bottom: { kind: 'pager', note: 'In your state and across the country too', pages: 2 },
    };
    const { pager } = layoutHeadline(long);
    expect(pager?.note?.text.endsWith('…')).toBe(true);
    expect(measureText(pager?.note?.text ?? '', { face: 'regular', size: 40 })).toBeLessThanOrEqual(
      500,
    );
    expect(pager?.dots).toEqual([{ cx: 154, cy: 1248 }]);
    // A carousel of one page has the pill alone.
    expect(
      layoutHeadline({ ...long, bottom: { kind: 'pager', note: '', pages: 1 } }).pager,
    ).toEqual({ note: null, pill: { x: 66, y: 1236, width: 60, height: 24 }, dots: [] });
  });

  it("a person is a name, a tag and a date, beside the office's drawing", () => {
    const model = modelOf('newFiling');
    const layout = layoutHeadline(model);
    const tagWidth = measureText('FILED', { face: 'label', size: 40, tracking: 0.04 });
    expect(layout.person).toEqual({
      name: { text: 'Fixture Luis Marrero', baseline: 684 },
      tag: {
        text: 'FILED',
        pill: { x: 66, y: 708, width: tagWidth + 48, height: 56 },
        x: 90,
        baseline: 750,
        cut: false,
      },
      date: { text: 'Nov 9', x: 66 + tagWidth + 48 + 20, baseline: 750 },
    });
    for (const theme of THEMES) {
      const colors = CARD_COLORS[theme];
      const markup = markupOf('newFiling', theme);
      // The tag is a tint pill with the brand's words: no coral, no outline and no photo.
      expect(markup).toContain(
        `<rect x="66" y="708" width="${String(Math.round((tagWidth + 48) * 10) / 10)}" height="56" fill="${colors.tintBlue}" rx="28"></rect>`,
      );
      const texts = textsOf(markup);
      const name = texts.find((text) => text.content === 'Fixture Luis Marrero');
      expect(name?.attributes).toContain('x="66" y="684"');
      expect(name?.attributes).toContain('font-weight="600" font-size="56"');
      expect(name?.attributes).toContain(`fill="${colors.text}"`);
      const tag = texts.find((text) => text.content === 'FILED');
      expect(tag?.attributes).toContain('x="90" y="750"');
      expect(tag?.attributes).toContain(`fill="${colors.onTintBlue}"`);
      const date = texts.find((text) => text.content === 'Nov 9');
      expect(date?.attributes).toContain('font-weight="400" font-size="42"');
      expect(date?.attributes).toContain(`fill="${colors.text}"`);
      expect(markup).not.toContain('<image');
    }
    expect(linesOf('newFiling')).toEqual([
      'NEW FILING',
      'Someone filed',
      'for County',
      'Treasurer.',
      'Fixture Luis Marrero',
      'FILED',
      'Nov 9',
      'Filed so far',
      '3',
      'Days to file',
      '12',
      'closes Fri, Nov 27',
      'Filings: elections.fixture.test, Nov 9.',
      'Confirm with your election office.',
    ]);

    // A name too long for its column is cut before the drawing; one that cannot be drawn is left off.
    if (model.middle.kind !== 'person') {
      throw new Error('Expected a person.');
    }
    const longName = layoutHeadline({
      ...model,
      middle: { ...model.middle, name: 'Fixture Maximiliana Villaseñor-Hutchinson de la Cruz' },
    }).person;
    expect(longName?.name?.text.endsWith('…')).toBe(true);
    expect(
      measureText(longName?.name?.text ?? '', { face: 'medium', size: 56 }),
    ).toBeLessThanOrEqual(560);
    const noName = { ...model, middle: { ...model.middle, name: null } };
    expect(layoutHeadline(noName).person?.name).toBeNull();
    expect(
      textsOf(
        renderToStaticMarkup(
          <HeadlineCanvas model={noName} colors={CARD_COLORS.light} width={540} />,
        ),
      ).map((text) => text.content),
    ).toEqual(linesOf('newFiling').filter((line) => line !== 'Fixture Luis Marrero'));

    // The longest tag with its date keeps to the name's column, so neither reaches the drawing.
    for (const tag of ['Qualified', 'On ballot', 'Advanced', 'Twelve chars']) {
      const person = layoutHeadline({
        ...model,
        middle: { ...model.middle, tag, date: 'Sep 30' },
      }).person;
      const dateEnd = (person?.date?.x ?? 0) + measureText('Sep 30', { face: 'regular', size: 42 });
      expect(person?.tag.cut, tag).toBe(false);
      expect(dateEnd, tag).toBeLessThanOrEqual(66 + 560);
    }
    // With no date the pill stands alone.
    expect(
      layoutHeadline({ ...model, middle: { ...model.middle, date: null } }).person?.date,
    ).toBeNull();
  });

  it('the drawing beside a person is whole, and as large as the statement leaves room for', () => {
    // Three lines at 112 end at 491.4: the drawing keeps 40 units under them and stands on 860.
    expect(layoutHeadline(modelOf('newFiling')).art).toEqual({ x: 686, y: 532, size: 328 });
    expect(layoutHeadline(modelOf('newFilingLongOffice')).art).toEqual({
      x: 694,
      y: 540,
      size: 320,
    });
    expect(layoutHeadline(modelOf('newFilingLongOffice')).statement).toMatchObject({
      size: 84,
      lines: [
        { text: 'Someone filed for' },
        { text: 'Fixture Regional Water' },
        { text: 'and Sanitation District' },
        { text: 'Board Members.', baseline: 499.6 },
      ],
    });
    // A statement of two lines leaves the drawing its full 340 units, with its top at 520.
    const short = withStatement(modelOf('newFiling'), 'Someone filed for Mayor.');
    expect(layoutHeadline(short).statement.lines).toHaveLength(2);
    expect(layoutHeadline(short).art).toEqual({ x: 674, y: 520, size: 340 });

    // Whatever the office is called, the statement ends over the drawing and over the name.
    const words = ['Fixture', 'Regional', 'Water', 'and', 'Sanitation', 'District', 'Board', 'of'];
    for (let length = 1; length <= 24; length += 1) {
      const title = Array.from({ length }, (_unused, index) => words[index % words.length]).join(
        ' ',
      );
      const layout = layoutHeadline(
        withStatement(modelOf('newFiling'), `Someone filed for ${title}.`),
      );
      const foot = layout.statement.lines.at(-1)?.baseline ?? 0;
      const art = layout.art;
      if (art === null) {
        throw new Error('Expected a drawing.');
      }
      expect(art.y, title).toBeGreaterThanOrEqual(foot + 40);
      expect(art.x + art.size, title).toBe(RIGHT);
      expect(art.y + art.size, title).toBe(860);
      expect(art.y + art.size, title).toBeLessThan(TILES_TOP);
      expect(art.size, title).toBeGreaterThanOrEqual(272);
      expect(art.size, title).toBeLessThanOrEqual(340);
      // The name's cap top is at 684 less its cap height.
      expect(foot + 40, title).toBeLessThanOrEqual(684 - 0.745 * 56);
      // The name's column ends before the drawing starts.
      expect(66 + 560, title).toBeLessThan(art.x);
    }
  });

  it('the drawing of a story is whole under its statement, over the facts or the one source line', () => {
    for (const name of ['story', 'storyWithFacts'] as const) {
      const layout = layoutHeadline(modelOf(name));
      expect(layout.statement).toMatchObject({
        size: 96,
        lines: [
          { text: 'Utility regulators are', baseline: 247.5 },
          { text: 'on the ballot in 11', baseline: 347.5 },
          { text: 'states this year.', baseline: 447.5 },
        ],
      });
      expect(layout.art).toEqual({ x: 674, y: 570, size: 340 });
      expect(layout.person).toBeNull();
      const markup = markupOf(name, 'light');
      expect(markup).toContain('<g transform="translate(674 570) scale(3.542)">');
      // The drawing's body is the one gradient of the canvas.
      expect(gradientIds(markup).linear).toHaveLength(1);
    }
    expect(linesOf('story')).toEqual([
      'NATIONWIDE',
      'Utility regulators are',
      'on the ballot in 11',
      'states this year.',
      'Election offices, checked Nov 9.',
    ]);
    expect(linesOf('storyWithFacts')).toEqual([
      'NATIONWIDE',
      'Utility regulators are',
      'on the ballot in 11',
      'states this year.',
      'Seats up',
      '14',
      'With no filer yet',
      '6',
      'Election offices, checked Nov 9.',
    ]);
    const source = textsOf(markupOf('story', 'light')).at(-1);
    expect(source?.attributes).toContain('x="66" y="1234"');
    // A story with no source line and no facts draws nothing under its drawing.
    const bare: HeadlineModel = { ...modelOf('story'), bottom: { kind: 'none' } };
    expect(
      textsOf(
        renderToStaticMarkup(
          <HeadlineCanvas model={bare} colors={CARD_COLORS.light} width={540} />,
        ),
      ).map((text) => text.content),
    ).toEqual(linesOf('story').slice(0, -1));
  });

  it("the location prompt: a paragraph, three shapes and the label on the viewer's own", () => {
    const layout = layoutHeadline(modelOf('setLocation'));
    expect(layout.statement).toMatchObject({
      size: 112,
      lines: [
        { text: 'See the offices', baseline: 259.4 },
        { text: 'on your own', baseline: 375.4 },
        { text: 'ballot.', baseline: 491.4 },
      ],
    });
    // Under a three-line statement the paragraph takes the measure, 86 under the statement, and
    // ends clear of the shapes, which stay where they are.
    expect(layout.location?.paragraph).toEqual([
      { text: 'Your address finds your districts. It is never', baseline: 577.4 },
      { text: 'shown to anyone.', baseline: 633.4 },
    ]);
    expect(layout.location?.shapes.map((shape) => [shape.x, shape.y, shape.size])).toEqual([
      [380, 640, 340],
      [690, 820, 320],
      [330, 900, 360],
    ]);
    expect(layout.location?.you).toEqual({
      text: 'YOU',
      pill: { x: 436, y: 1056, width: 128, height: 56 },
      x: 500,
      baseline: 1098,
    });
    for (const theme of THEMES) {
      const colors = CARD_COLORS[theme];
      const markup = markupOf('setLocation', theme);
      // Two shapes in the art tint, the viewer's own in the brand, drawn last; no outline on any.
      expect(markup).toContain(
        `<g transform="translate(380 640) scale(3.4)"><path d="M8 12 46 6l8 14 30-4 8 30-10 8 4 26-34 10-12-16-26 6-6-30 10-12z" fill="${colors.artTint}"></path></g><g transform="translate(690 820) scale(3.2)"><path d="M6 30 30 8l32 6 8 22 24 10-12 40-40-6-14 14-22-22z" fill="${colors.artTint}"></path></g><g transform="translate(330 900) scale(3.6)"><path d="M14 6h42l4 18 28 6-6 34-22 4-4 24H22l-6-30-10-8z" fill="${colors.brand}"></path></g><rect x="436" y="1056" width="128" height="56" fill="${colors.surface}" rx="28"></rect>`,
      );
      const texts = textsOf(markup);
      const you = texts.at(-1);
      expect(you?.content).toBe('YOU');
      expect(you?.attributes).toContain('x="500" y="1098"');
      expect(you?.attributes).toContain('text-anchor="middle"');
      expect(you?.attributes).toContain(`fill="${colors.text}"`);
      const paragraph = texts.find((text) => text.content === 'shown to anyone.');
      expect(paragraph?.attributes).toContain('font-weight="400" font-size="44"');
      expect(paragraph?.attributes).toContain(`fill="${colors.textSecondary}"`);
      // The paper, and the label's pill: no tile, no fact and no source.
      expect(count(markup, '<rect')).toBe(2);
    }
    expect(linesOf('setLocation')).toEqual([
      'YOUR DISTRICTS',
      'See the offices',
      'on your own',
      'ballot.',
      'Your address finds your districts. It is never',
      'shown to anyone.',
      'YOU',
    ]);
  });

  it('a longer paragraph is drawn whole, and the shapes give way to it inside the foot margin', () => {
    const layout = layoutHeadline(modelOf('confirmDistricts'));
    const location = layout.location;
    if (location === null) {
      throw new Error('Expected the location prompt.');
    }
    expect(location.cut).toBe(false);
    expect(location.paragraph).toEqual([
      { text: 'District lines were redrawn near you. Confirm', baseline: 577.4 },
      { text: 'your location to keep your offices right. It is', baseline: 633.4 },
      { text: 'never stored.', baseline: 689.4 },
    ]);
    for (const line of location.paragraph) {
      expect(measureText(line.text, { face: 'regular', size: 44 })).toBeLessThanOrEqual(948);
    }
    // The paragraph ends at 689.4, so the shapes and the label move down by 50 units together.
    expect(location.shapes.map((shape) => shape.y)).toEqual([690, 870, 950]);
    expect(location.you.pill.y).toBe(1106);
    expect(location.you.baseline).toBe(1148);
    // The lowest corner of a shape is 92 units down its 100-unit box.
    for (const shape of location.shapes) {
      expect(shape.y + (92 * shape.size) / 100).toBeLessThanOrEqual(FOOT);
      expect(shape.x + shape.size).toBeLessThanOrEqual(RIGHT);
    }
    expect(linesOf('confirmDistricts')).toEqual([
      'YOUR DISTRICTS',
      'Your districts',
      'may have',
      'changed.',
      'District lines were redrawn near you. Confirm',
      'your location to keep your offices right. It is',
      'never stored.',
      'YOU',
    ]);
    // A statement of two lines leaves the paragraph its column of 480 units, as four lines.
    const short = layoutHeadline(withStatement(modelOf('setLocation'), 'See your own ballot.'));
    expect(short.statement.lines).toHaveLength(2);
    expect(short.location?.paragraph.map((line) => line.text)).toEqual([
      'Your address finds',
      'your districts. It is',
      'never shown to',
      'anyone.',
    ]);
    for (const line of short.location?.paragraph ?? []) {
      expect(measureText(line.text, { face: 'regular', size: 44 })).toBeLessThanOrEqual(480);
    }
    expect(short.location?.shapes.map((shape) => shape.y)).toEqual([640, 820, 900]);
  });

  it('names each line that does not keep to its slot', () => {
    const filing = modelOf('newFiling');
    const endless = Array.from({ length: 60 }, () => 'Fixture').join(' ');
    expect(headlineFitProblems(withStatement(filing, `Someone filed for ${endless}.`))).toContain(
      'the statement is cut',
    );
    if (filing.middle.kind !== 'person') {
      throw new Error('Expected a person.');
    }
    expect(
      headlineFitProblems({
        ...filing,
        middle: { ...filing.middle, tag: 'A tag far too long for the column beside a drawing' },
      }),
    ).toEqual(['the tag is cut']);
    const prompt = modelOf('setLocation');
    if (prompt.middle.kind !== 'location') {
      throw new Error('Expected the location prompt.');
    }
    expect(
      headlineFitProblems({ ...prompt, middle: { ...prompt.middle, paragraph: endless } }),
    ).toEqual(['the paragraph is cut']);
    const title = modelOf('spotlightTitle');
    if (title.top.kind !== 'titlePage') {
      throw new Error('Expected a title page.');
    }
    expect(headlineFitProblems({ ...title, top: { ...title.top, sentence: endless } })).toContain(
      'the statement is cut',
    );
  });

  it('two canvases on one page share no gradient id', () => {
    const colors = CARD_COLORS.light;
    const page = renderToStaticMarkup(
      <>
        <HeadlineCanvas model={modelOf('paidTitle')} colors={colors} width={540} />
        <HeadlineCanvas model={modelOf('paidTitle')} colors={colors} width={540} />
        <HeadlineCanvas model={modelOf('newFiling')} colors={colors} width={540} />
        <HeadlineCanvas model={modelOf('story')} colors={colors} width={540} />
      </>,
    );
    const ids = gradientIds(page).linear;
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });
});

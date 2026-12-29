import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertNever, createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { G, Rect, Svg } from '@citizenrun/cards/primitives';
import { DEADLINE_FIXTURES } from '../__fixtures__/deadline.fixtures.ts';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { POSTER_FIXTURES } from '../__fixtures__/poster.fixtures.ts';
import {
  CANDIDATE_THUMBNAIL_FIXTURES,
  KIND_THUMBNAIL_FIXTURES,
  THUMBNAIL_FIXTURES,
  THUMBNAIL_NOW,
} from '../__fixtures__/thumbnail.fixtures.ts';
import { CANVAS, CAP_HEIGHT, glowClear, round1 } from '../canvas.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import type { CardContext } from '../feed.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import type { RunAgainstData } from '../model/run-against.ts';
import { buildOfficeThumb, thumbFitProblems, TILE_MARGIN } from '../model/thumbnail.ts';
import type { OfficeThumbModel, ThumbModel } from '../model/thumbnail.ts';
import { buildCandidateThumb } from '../model/thumbnail-candidate.ts';
import type { CandidateThumbModel } from '../model/thumbnail-candidate.ts';
import {
  buildDeadlineThumb,
  buildPosterThumb,
  buildStatementThumb,
  buildStoryThumb,
  buildTitleThumb,
} from '../model/thumbnail-kinds.ts';
import { BOLD, COLORS, LABEL, MEDIUM } from '../regions/testing/support.ts';
import { draw, elementsOf, linesOf, lineWith, marginProblems } from '../regions/testing/tree.ts';
import type { Drawn } from '../regions/testing/tree.ts';
import { layoutTileTitle, ThumbnailCanvas } from '../templates/thumbnail.tsx';
import { CandidateThumbnailCanvas } from '../templates/thumbnail-candidate.tsx';
import {
  KindThumbnailCanvas,
  layoutDeadlineThumb,
  layoutPosterThumb,
  layoutStatementThumb,
  layoutTitleThumb,
} from '../templates/thumbnail-kinds.tsx';
import {
  CARD_COLORS,
  cardT,
  expectCardGolden,
  gradientIds,
  plainCanvasProblems,
  ruleProblems,
  scanTags,
} from './testing/golden.ts';

// TEST-card-render and CARD-tests for the thumbnails: the office's, then the other four kinds'.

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

function modelOf(data: RunAgainstData): OfficeThumbModel {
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
  const [root] = draw(<KindThumbnailCanvas model={model} colors={COLORS} width={width} />);
  if (root === undefined) {
    throw new Error('The thumbnail drew nothing.');
  }
  return root;
}

/** The groups a canvas places by a transform: its drawing, and its tile's glyph. */
function placedGroups(root: Drawn): Drawn[] {
  return elementsOf([root], G).filter((group) => group.props.transform !== undefined);
}

const TEXT_ELEMENT = /<text\b([^>]*)>([^<]*)<\/text>/g;

/** Each `<text>` element of the markup: its attributes as written and its content. */
function textsOf(markup: string): { attributes: string; content: string }[] {
  return [...markup.matchAll(TEXT_ELEMENT)].map((match) => ({
    attributes: match[1] ?? '',
    content: (match[2] ?? '').replaceAll('&amp;', '&'),
  }));
}

type CandidateName = keyof typeof CANDIDATE_THUMBNAIL_FIXTURES;

const CANDIDATE_NAMES = Object.keys(CANDIDATE_THUMBNAIL_FIXTURES) as CandidateName[];

/** The fixtures' photo as bytes: a canvas on the server draws no address. */
const PHOTO_DATA_URI =
  'data:image/jpeg;base64,' +
  readFileSync(new URL('../__fixtures__/photo.jpg', import.meta.url)).toString('base64');

function candidateModelOf(name: CandidateName): CandidateThumbModel {
  const model = buildCandidateThumb(CANDIDATE_THUMBNAIL_FIXTURES[name], tEn);
  return { ...model, photoHref: model.photoHref === null ? null : PHOTO_DATA_URI };
}

function candidateRenderOf(model: CandidateThumbModel): (colors: CanvasColors) => ReactElement {
  return function render(colors) {
    return <CandidateThumbnailCanvas model={model} colors={colors} width={SIZE.width} />;
  };
}

/** Each line of a canvas with where it stands. */
function placedLines(root: Drawn): unknown[][] {
  return linesOf([root]).map((line) => [line.text, line.props.x, line.props.y]);
}

describe('office thumbnail matches its golden image', () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(`thumbnail.${name}`, renderOf(THUMBNAIL_FIXTURES[name]), SIZE);
    });
  }
});

describe('candidate thumbnail matches its golden image', () => {
  for (const name of CANDIDATE_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(`thumbnail.${name}`, candidateRenderOf(candidateModelOf(name)), SIZE);
    });
  }
});

describe('thumbnail checks', () => {
  /** The markup of every tile the app draws, in both themes. */
  function tiles(): { label: string; theme: CardTheme; markup: string; photo: boolean }[] {
    return THEMES.flatMap((theme) => [
      ...FIXTURE_NAMES.map((name) => ({
        label: `${name} ${theme}`,
        theme,
        markup: markupOf(THUMBNAIL_FIXTURES[name], theme),
        photo: false,
      })),
      ...CANDIDATE_NAMES.map((name) => {
        const model = candidateModelOf(name);
        return {
          label: `${name} ${theme}`,
          theme,
          markup: renderToStaticMarkup(candidateRenderOf(model)(CARD_COLORS[theme])),
          photo: model.photoHref !== null,
        };
      }),
    ]);
  }

  it('nothing under 72 units', () => {
    expect(CANVAS.thumbnailMinType).toBe(72);
    let lines = 0;
    for (const { label, markup } of tiles()) {
      for (const tag of scanTags(markup).filter((scanned) => scanned.name === 'text')) {
        expect(Number(tag.attributes.get('font-size')), label).toBeGreaterThanOrEqual(
          CANVAS.thumbnailMinType,
        );
        lines += 1;
      }
    }
    expect(lines).toBeGreaterThan(0);
  });

  it('plain thumbnail', () => {
    for (const { label, theme, markup, photo } of tiles()) {
      expect(plainCanvasProblems(markup, CARD_COLORS[theme], photo), label).toEqual([]);
      // No glow and no ruled line; nothing is tilted.
      expect(gradientIds(markup).radial, label).toEqual([]);
      expect(ruleProblems(markup), label).toEqual([]);
      for (const tag of scanTags(markup)) {
        const transform = tag.attributes.get('transform');
        if (transform !== undefined) {
          expect(transform, label).toMatch(/^translate\(-?[\d.]+ -?[\d.]+\) scale\([\d.]+\)$/);
        }
      }
    }
    // An office's tile holds no photo, and one gradient at most: its drawing's.
    for (const name of FIXTURE_NAMES) {
      const markup = markupOf(THUMBNAIL_FIXTURES[name], 'light');
      expect(
        scanTags(markup).map((tag) => tag.name),
        name,
      ).not.toContain('image');
      const { kind } = modelOf(THUMBNAIL_FIXTURES[name]).picture;
      expect(gradientIds(markup).linear.length, name).toBe(kind === 'drawing' ? 1 : 0);
    }
  });

  it('one strong figure, and none where none is known', () => {
    const heavy = (name: FixtureName): string[] =>
      textsOf(markupOf(THUMBNAIL_FIXTURES[name], 'light'))
        .filter((text) => text.attributes.includes('font-weight="800"'))
        .map((text) => text.content);
    expect(FIXTURE_NAMES.map((name) => [name, heavy(name)])).toEqual([
      ['known', ['$52,900']],
      ['noDeadline', ['$18,400']],
      ['estimate', ['2,100']],
      ['farDeadline', ['548']],
      ['unpaid', ['Unpaid']],
      ['nothingKnown', []],
      ['largeFigure', ['1.2M']],
      ['openDrawing', ['$18,400']],
      ['openDistrict', ['548']],
    ]);
  });

  it('the pill of an open seat stands on the picture and covers none of it', () => {
    const PILL_TOP = 600;
    for (const [name, words] of [
      ['openDrawing', 'Likely open: not on the list'],
      ['openDistrict', 'Open: seat is vacant'],
    ] as const) {
      const root = canvasOf(modelOf(THUMBNAIL_FIXTURES[name]));
      expect(lineWith([root], words).props.x, name).toBe(54 + 39);
      const pill = elementsOf([root], Rect).find((rect) => rect.props.y === PILL_TOP);
      expect(pill?.props, name).toMatchObject({ x: 54, height: 130, fill: 'c-surface', rx: 65 });
      expect(54 + Number(pill?.props.width), name).toBeLessThanOrEqual(1080 - 54);
    }
    // The drawing's square is 400 units high and ends above the pill, under the date's.
    const drawing = placedGroups(canvasOf(modelOf(THUMBNAIL_FIXTURES.openDrawing)))[0];
    const [, y, scale] =
      /^translate\([\d.]+ ([\d.]+)\) scale\(([\d.]+)\)$/.exec(String(drawing?.props.transform)) ??
      [];
    expect(Number(y)).toBeGreaterThanOrEqual(54 + 130);
    expect(Number(y) + 96 * Number(scale)).toBeLessThanOrEqual(PILL_TOP);
  });

  it('a day count has its date', () => {
    const contents = tiles().flatMap(({ markup }) => textsOf(markup).map((text) => text.content));
    expect(contents).toContain('12 days · Nov 27');
    expect(contents).toContain('5 days · Nov 20');
    for (const line of contents.filter((each) => /\d+ days?\b/.test(each))) {
      expect(line).toMatch(/^\d+ days? · \w{3} \d{1,2}(, \d{4})?$/);
    }
  });

  it('no sticker and no source line; coral only in the last seven days', () => {
    const sources = createI18n().getResourceBundle('en', 'cards') as {
      source: Record<string, string>;
    };
    const sourceWords = Object.values(sources.source).map(
      (value) => value.split(/[:{]/)[0] ?? value,
    );
    expect(sourceWords.length).toBeGreaterThan(0);
    for (const { label, theme, markup } of tiles()) {
      for (const text of textsOf(markup)) {
        for (const words of sourceWords) {
          expect(text.content.startsWith(`${words}:`), label).toBe(false);
        }
      }
      expect(markup, label).not.toContain('rotate(');
      const coral = scanTags(markup).filter(
        (tag) => tag.attributes.get('fill') === CARD_COLORS[theme].highlight,
      );
      expect(coral.length, label).toBe(label.startsWith('estimate') ? 1 : 0);
    }
  });

  it('nothing on a tile turns on party', () => {
    // The candidate's tile is the same for every party, and says none.
    const { candidatePhoto } = CANDIDATE_THUMBNAIL_FIXTURES;
    const draws = ['Democratic', 'Republican', null].map((party) =>
      JSON.stringify(
        buildCandidateThumb(
          { ...candidatePhoto, candidacy: { ...candidatePhoto.candidacy, party } },
          tEn,
        ),
      ),
    );
    expect(new Set(draws).size).toBe(1);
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

    const pill = measureText('12 days · Nov 27', { face: 'medium', size: 72 }) + 78;
    // The paper, the picture's ground, the issue's tile, the date's pill and the level's mark.
    expect(elementsOf([root], Rect).map((rect) => rect.props)).toEqual([
      { x: 0, y: 0, width: 1080, height: 1350, fill: 'c-surface' },
      { x: 0, y: 0, width: 1080, height: 756, fill: 'c-tint-violet' },
      { x: 54, y: 54, width: 130, height: 130, fill: 'c-surface', rx: CANVAS.radius.gridIssue },
      {
        x: round1(1080 - 54 - pill),
        y: 54,
        width: round1(pill),
        height: 130,
        fill: 'c-surface',
        rx: 65,
      },
      {
        x: 65,
        y: round1(1011 - (CAP_HEIGHT * 72) / 2 - 46.5),
        width: 93,
        height: 93,
        fill: 'c-county-tint',
        rx: CANVAS.radius.gridLevel,
      },
    ]);

    // The drawing first, whole and centered, then the glyphs of the issue and of the level.
    const groups = placedGroups(root);
    expect(groups[0]?.props.transform).toBe('translate(270 194) scale(5.625)');
    expect(groups).toHaveLength(3);
    const [body] = elementsOf([root], 'linearGradient');
    expect(elementsOf(body?.children ?? [], 'stop').map((stop) => stop.props.stopColor)).toEqual([
      'c-art-start',
      'c-art-end',
    ]);

    const figure = lineWith([root], '$52,900');
    expect(placedLines(root).map(([text, , y]) => [text, y])).toEqual([
      ['12 days · Nov 27', round1(119 + (CAP_HEIGHT * 72) / 2)],
      ['County Treasurer', 756 + 141],
      ['Fixture Wren County, ZZ', 756 + 141 + 114],
      ['$52,900', 1285],
      ['a year', 1285],
    ]);
    expect(lineWith([root], 'County Treasurer').props).toMatchObject({
      ...LABEL,
      x: TILE_MARGIN,
      fontSize: 93,
      fill: 'c-text',
    });
    expect(figure.props).toMatchObject({ ...BOLD, fontSize: 134, fill: 'c-text' });
    for (const text of ['Fixture Wren County, ZZ', 'a year']) {
      expect(lineWith([root], text).props).toMatchObject({
        ...MEDIUM,
        fontSize: 72,
        fill: 'c-text-secondary',
      });
    }
  });

  it('the estimate word leads the figure and its unit follows', () => {
    const root = canvasOf(modelOf(THUMBNAIL_FIXTURES.estimate));
    const about = Number(lineWith([root], 'about').props.x);
    const figure = Number(lineWith([root], '2,100').props.x);
    const votes = Number(lineWith([root], 'votes to win').props.x);
    expect(about).toBe(TILE_MARGIN);
    expect(figure).toBeGreaterThan(about + measureText('about', { face: 'medium', size: 72 }));
    expect(votes + measureText('votes to win', { face: 'medium', size: 72 })).toBeLessThanOrEqual(
      1080 - TILE_MARGIN,
    );
    // Five days: the pill is the coral, with the ink made for it.
    expect(lineWith([root], '5 days · Nov 20').props.fill).toBe('c-on-highlight');
  });

  it('without an issue the drawing stands alone', () => {
    const rects = (model: OfficeThumbModel): number => elementsOf([canvasOf(model)], Rect).length;
    const known = modelOf(THUMBNAIL_FIXTURES.known);
    expect(rects(known)).toBe(5);
    expect(rects({ ...known, issueId: null })).toBe(4);
    // An issue the colors do not hold is no issue, and so is one this build does not know.
    expect(rects({ ...known, issueId: 'schools' })).toBe(4);
    expect(rects({ ...known, issueId: 'not-an-issue' })).toBe(4);
    // Nothing known: the paper, the picture's ground and the level's mark.
    expect(rects(modelOf(THUMBNAIL_FIXTURES.nothingKnown))).toBe(3);
  });

  it('a place in its state stands in for a drawing its type does not have', () => {
    const root = canvasOf(modelOf(THUMBNAIL_FIXTURES.farDeadline));
    const [state, district] = placedGroups(root).map((group) => elementsOf([group], 'path')[0]);
    expect(state?.props.fill).toBe('c-place-tint');
    expect(district?.props.fill).toBe('c-on-tint-blue');
  });

  it('a title cuts no word, and never leaves a number alone', () => {
    const lines = (title: string): string[] =>
      layoutTileTitle(title, 756).lines.map((line) => line.text);
    expect(lines('County Treasurer')).toEqual(['County Treasurer']);
    expect(lines('State House, District 41')).toEqual(['State House,', 'District 41']);
    const long = lines('Fixture Regional Water and Sanitation District Board Members');
    expect(long).toEqual(['Fixture Regional Water', 'and Sanitation District', 'Board Members']);
    expect(lines('State Representative, District 30')).toEqual([
      'State Representative,',
      'District 30',
    ]);
    expect(lines('U.S. Representative, District 4')).toEqual([
      'U.S. Representative,',
      'District 4',
    ]);
    expect(lines('U.S. Representative, Congressional District 12')).toEqual([
      'U.S. Representative,',
      'Congressional District 12',
    ]);
    // Two seats of one body are told apart: the cut falls before the last part, after a whole word.
    expect(
      lines(
        'Fixture Riverbend and Upper Valley Consolidated School District Board of Education, District 4',
      ),
    ).toEqual(['Fixture Riverbend and', 'Upper Valley…', 'District 4']);
    // One word too long for the line is cut and stays one line.
    expect(lines('W'.repeat(40))).toHaveLength(1);
    // Two lines and three leave the figure its air: the place ends over the figure's capitals.
    for (const title of [
      'State House, District 41',
      'Fixture Regional Water and Sanitation District Board Members',
    ]) {
      const { under } = layoutTileTitle(title, 756);
      expect(under, title).toBeLessThan(1285 - CAP_HEIGHT * CANVAS.type.gridTile.figure.max - 40);
    }
  });

  it('every word keeps to the margins', () => {
    for (const { label, markup } of tiles()) {
      for (const text of textsOf(markup)) {
        const of = (name: string): string =>
          new RegExp(`\\b${name}="([^"]*)"`).exec(text.attributes)?.[1] ?? '';
        const face = { '800': 'bold', '700': 'title', '500': 'medium' }[of('font-weight')];
        const size = Number(of('font-size'));
        const width = measureText(text.content, {
          face: face === 'bold' || face === 'title' ? face : 'medium',
          size,
        });
        const x = Number(of('x')) - (of('text-anchor') === 'middle' ? width / 2 : 0);
        // The figure is drawn a hair to the left, where its first digit stands on the margin.
        expect(x, `${label}: ${text.content}`).toBeGreaterThanOrEqual(54);
        expect(x + width, `${label}: ${text.content}`).toBeLessThanOrEqual(1080 - 54);
      }
    }
  });

  it('pure', () => {
    // Neither the builder nor the template reads a clock: the day comes from ctx.now alone.
    for (const file of [
      'model/thumbnail.ts',
      'model/thumbnail-candidate.ts',
      'model/thumbnail-kinds.ts',
      'templates/thumbnail.tsx',
      'templates/thumbnail-candidate.tsx',
      'templates/thumbnail-kinds.tsx',
    ]) {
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

type KindName = keyof typeof KIND_THUMBNAIL_FIXTURES;

const KIND_NAMES = Object.keys(KIND_THUMBNAIL_FIXTURES) as KindName[];

/** The thumbnail of a fixture of the other kinds, from its own builder; null where the builder draws none. */
function kindThumb(name: KindName, t: TFunction): ThumbModel | null {
  switch (name) {
    case 'poster':
      return buildPosterThumb(KIND_THUMBNAIL_FIXTURES.poster, t, FIXTURE_CTX);
    case 'deadline':
      return buildDeadlineThumb(KIND_THUMBNAIL_FIXTURES.deadline, t, FIXTURE_CTX);
    case 'titlePage':
      return buildTitleThumb(KIND_THUMBNAIL_FIXTURES.titlePage, t, FIXTURE_CTX);
    case 'statement':
      return buildStatementThumb(KIND_THUMBNAIL_FIXTURES.statement, t, FIXTURE_CTX);
    case 'storyStatement':
      return buildStoryThumb(KIND_THUMBNAIL_FIXTURES.storyStatement, t, FIXTURE_CTX);
    default:
      return assertNever(name);
  }
}

function kindModelOf(name: KindName): ThumbModel {
  const model = kindThumb(name, tEn);
  if (model === null) {
    throw new Error(`The ${name} fixture has no thumbnail.`);
  }
  return model;
}

function kindRenderOf(name: KindName): (colors: CanvasColors) => ReactElement {
  const model = kindModelOf(name);
  return function render(colors) {
    return <KindThumbnailCanvas model={model} colors={colors} width={SIZE.width} />;
  };
}

describe('the thumbnails of the other kinds match their golden images', () => {
  for (const name of KIND_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(`thumbnail.${name}`, kindRenderOf(name), SIZE);
    });
  }
});

type Kind<K extends ThumbModel['kind']> = Extract<ThumbModel, { kind: K }>;

/** A thumbnail of one kind; a builder that gives another kind, or none, fails the test. */
function ofKind<K extends ThumbModel['kind']>(model: ThumbModel | null, kind: K): Kind<K> {
  if (model?.kind !== kind) {
    throw new Error(`Expected a ${kind} thumbnail.`);
  }
  return model as Kind<K>;
}

/** The one issue the test colors hold, so a canvas drawn with them carries its tile. */
const TILE_ISSUE = 'property-taxes';
const RIGHT = CANVAS.width - CANVAS.margin;

/** The thumbnails the checks below read besides the golden fixtures: one per state a template has. */
function extraModels(): ThumbModel[] {
  const story = HEADLINE_FIXTURES.storyWithFacts;
  const filing = HEADLINE_FIXTURES.newFilingLongOffice;
  return [
    buildPosterThumb(POSTER_FIXTURES.results, tEn, FIXTURE_CTX),
    buildPosterThumb(POSTER_FIXTURES.noOutline, tEn, FIXTURE_CTX),
    buildPosterThumb(POSTER_FIXTURES.longOfficeAndDistrict, tEn, FIXTURE_CTX),
    ofKind(buildDeadlineThumb(DEADLINE_FIXTURES.fiveDaysFeeUnknown, tEn, FIXTURE_CTX), 'deadline'),
    ofKind(buildDeadlineThumb(DEADLINE_FIXTURES.twoLineOffice, tEn, FIXTURE_CTX), 'deadline'),
    ofKind(buildDeadlineThumb(DEADLINE_FIXTURES.hundredDays, tEn, FIXTURE_CTX), 'deadline'),
    ofKind(
      buildTitleThumb(
        { kind: 'paid_offices', data: HEADLINE_FIXTURES.paidTitle },
        tEn,
        FIXTURE_CTX,
      ),
      'titlePage',
    ),
    buildStatementThumb({ office: filing.office, candidacy: filing.candidacy }, tEn, FIXTURE_CTX),
    // A story with no office to lead it: no tile, the statement from the top.
    ofKind(buildStoryThumb({ ...story, offices: [] }, tEn, FIXTURE_CTX), 'statement'),
  ];
}

function allKindModels(): ThumbModel[] {
  return [...KIND_NAMES.map(kindModelOf), ...extraModels()];
}

function markupOfModel(model: ThumbModel, theme: CardTheme): string {
  return renderToStaticMarkup(
    <KindThumbnailCanvas model={model} colors={CARD_COLORS[theme]} width={SIZE.width} />,
  );
}

/** A label for a failing model: its kind and its words. */
function nameOf(model: ThumbModel): string {
  return `${model.kind} ${JSON.stringify(model).slice(0, 80)}`;
}

describe('checks of the other kinds', () => {
  it('nothing under 72 units', () => {
    let lines = 0;
    for (const model of allKindModels()) {
      for (const theme of THEMES) {
        for (const tag of scanTags(markupOfModel(model, theme))) {
          if (tag.name === 'text') {
            const size = Number(tag.attributes.get('font-size'));
            expect(size, `${nameOf(model)} ${theme}`).toBeGreaterThanOrEqual(
              CANVAS.thumbnailMinType,
            );
            lines += 1;
          }
        }
      }
    }
    expect(lines).toBeGreaterThan(0);
  });

  it('plain canvases, with no ruled line and nothing tilted', () => {
    for (const model of allKindModels()) {
      for (const theme of THEMES) {
        const markup = markupOfModel(model, theme);
        const label = `${nameOf(model)} ${theme}`;
        expect(plainCanvasProblems(markup, CARD_COLORS[theme], false), label).toEqual([]);
        expect(ruleProblems(markup), label).toEqual([]);
        expect(
          scanTags(markup).map((tag) => tag.name),
          label,
        ).not.toContain('image');
        for (const tag of scanTags(markup)) {
          const transform = tag.attributes.get('transform');
          if (transform !== undefined) {
            expect(transform, label).toMatch(/^translate\(-?[\d.]+ -?[\d.]+\) scale\([\d.]+\)$/);
          }
        }
        // Only a poster has a glow, and it has one.
        expect(gradientIds(markup).radial.length, label).toBe(model.kind === 'poster' ? 1 : 0);
      }
    }
  });

  it('no sticker, no source line and no flag', () => {
    const sources = createI18n().getResourceBundle('en', 'cards') as {
      source: Record<string, string>;
    };
    const sourceWords = Object.values(sources.source).map(
      (value) => value.split(/[:{]/)[0] ?? value,
    );
    for (const model of allKindModels()) {
      for (const theme of THEMES) {
        const colors = CARD_COLORS[theme];
        const markup = markupOfModel(model, theme);
        const label = `${nameOf(model)} ${theme}`;
        for (const text of textsOf(markup)) {
          for (const words of sourceWords) {
            expect(text.content.startsWith(`${words}:`), label).toBe(false);
          }
          // No line is set in capitals: a thumbnail has no kicker, no sticker and no flag.
          if (/[a-z]/i.test(text.content)) {
            expect(text.content, label).not.toBe(text.content.toLocaleUpperCase('en-US'));
          }
        }
        // The coral is the poster's glow and nothing else: no pill, no flag, no sticker.
        for (const tag of scanTags(markup)) {
          expect(tag.attributes.get('fill'), label).not.toBe(colors.highlight);
        }
      }
    }
    // Five days to file, where the card raises its coral pill: the thumbnail keeps to its words.
    const fiveDays = ofKind(
      buildDeadlineThumb(DEADLINE_FIXTURES.fiveDaysFeeUnknown, tEn, FIXTURE_CTX),
      'deadline',
    );
    expect(markupOfModel(fiveDays, 'light')).not.toContain(CARD_COLORS.light.highlight);
  });

  it('every shape keeps to the margin', () => {
    /** A poster's glow lies in the corner of the canvas, and its plate stands 12 units out round its tile. */
    const byDesign = (node: Drawn): boolean =>
      node.type === Rect &&
      ((node.props.x === 760 && node.props.y === 0) ||
        (node.props.x === 54 && node.props.fill === 'c-on-hero'));
    for (const model of allKindModels()) {
      const root = canvasOf(model);
      const shapes = root.children.filter((node) => !byDesign(node));
      expect(shapes.length, nameOf(model)).toBeGreaterThan(0);
      expect(marginProblems(shapes), nameOf(model)).toEqual([]);
    }
  });

  it('no line of a fixture is cut', () => {
    for (const model of allKindModels()) {
      const label = nameOf(model);
      switch (model.kind) {
        case 'poster': {
          const layout = layoutPosterThumb(model, true);
          expect(layout.statement.cut, label).toBe(false);
          expect(layout.statement.lines.map((line) => line.text).join(' '), label).toBe(
            model.statement,
          );
          expect(layout.office.cut, label).toBe(false);
          break;
        }
        case 'deadline': {
          const layout = layoutDeadlineThumb(model);
          expect(layout.caption.text, label).toBe(model.caption);
          expect(layout.closes?.text, label).toBe(model.closes);
          expect(layout.office.cut, label).toBe(false);
          break;
        }
        case 'titlePage': {
          const layout = layoutTitleThumb(model);
          expect(layout.cut, label).toBe(false);
          expect(layout.lines.map((line) => line.text).join(' '), label).toBe(model.sentence);
          break;
        }
        case 'statement': {
          for (const tiled of [true, false]) {
            const layout = layoutStatementThumb(model.statement, tiled);
            expect(layout.cut, label).toBe(false);
            expect(layout.lines.map((line) => line.text).join(' '), label).toBe(model.statement);
          }
          break;
        }
        case 'office':
        case 'candidate':
          break;
        default:
          assertNever(model);
      }
    }
  });

  it('every catalog statement of a poster fits its thumbnail, with the district whole under it', () => {
    const cards = createI18n().getResourceBundle('en', 'cards') as {
      sleeper: Record<string, string>;
      results: Record<string, string>;
    };
    const base = ofKind(kindModelOf('poster'), 'poster');
    const statements = [
      cards.sleeper.wonBy_other?.replace(/\{\{[^}]*\}\}/, '12,345'),
      cards.sleeper.decidedBy_other?.replace(/\{\{[^}]*\}\}/, '12,345'),
      cards.sleeper.wonBy_one?.replace(/\{\{[^}]*\}\}/, '1'),
      cards.results.noOpponent,
      cards.results.uncontested,
      cards.results.noneListed,
      cards.results.in,
    ];
    for (const statement of statements) {
      expect(statement).toBeDefined();
      for (const tiled of [true, false]) {
        const layout = layoutPosterThumb({ ...base, statement: statement ?? '' }, tiled);
        const label = `${statement ?? ''} ${String(tiled)}`;
        expect(layout.statement.cut, label).toBe(false);
        const foot = layout.statement.lines.at(-1)?.baseline ?? 0;
        // The district stands under the statement, never smaller than its least size.
        expect(layout.district.size, label).toBeGreaterThanOrEqual(240);
        expect(layout.district.size, label).toBeLessThanOrEqual(374);
        expect(layout.district.y, label).toBeGreaterThanOrEqual(foot + 44);
        expect(layout.district.x + layout.district.size, label).toBe(RIGHT);
        expect(layout.district.y + layout.district.size, label).toBe(1074);
        // The office's first capital starts under the district.
        const [office] = layout.office.lines;
        expect(
          (office?.baseline ?? 0) - CAP_HEIGHT * CANVAS.type.thumb.office,
          label,
        ).toBeGreaterThan(layout.district.y + layout.district.size);
      }
    }
  });

  it('a poster: the ground and its glow, the tile on a white plate, the statement, the picture, the office', () => {
    const model = { ...ofKind(kindModelOf('poster'), 'poster'), issueId: TILE_ISSUE };
    const root = canvasOf(model);
    const rects = elementsOf([root], Rect).map((rect) => rect.props);
    const [ground] = elementsOf([root], 'linearGradient');
    expect(rects[0]).toEqual({
      x: 0,
      y: 0,
      width: 1080,
      height: 1350,
      fill: `url(#${String(ground?.props.id)})`,
    });
    expect(elementsOf(ground?.children ?? [], 'stop').map((stop) => stop.props.stopColor)).toEqual([
      'c-poster-start',
      'c-poster-end',
    ]);
    expect(rects[1]).toMatchObject({ x: 760, y: 0, width: 320, height: 320 });
    expect(String(rects[1]?.fill)).toMatch(/^url\(#/);
    // The plate, then the tile with the light theme's pair in both themes; then the picture's plate,
    // 44 under the statement, standing on its foot against the right margin.
    const size = 374;
    expect(rects.slice(2)).toEqual([
      { x: 54, y: 54, width: 144, height: 144, fill: 'c-on-hero', rx: 46 },
      { x: 66, y: 66, width: 120, height: 120, fill: 'c-issue-tint-light', rx: 36 },
      {
        x: RIGHT - size,
        y: 1074 - size,
        width: size,
        height: size,
        fill: 'c-on-hero',
        rx: CANVAS.radius.plate,
      },
    ]);
    const [glow] = elementsOf([root], 'radialGradient');
    expect(glow?.props).toMatchObject({ cx: 1080, cy: 0, r: 320 });
    expect(elementsOf(glow?.children ?? [], 'stop').map((stop) => stop.props.stopColor)).toEqual([
      'c-highlight',
      'c-highlight',
    ]);

    // The statement from cap top 226 at 170, its lines 163 apart; then the office on its baseline.
    const first = round1(226 + CAP_HEIGHT * 170);
    expect(linesOf([root]).map((line) => [line.text, line.props.x, line.props.y])).toEqual([
      ['Nobody', 62, first],
      ['else ran.', 62, round1(first + 163)],
      ['County Treasurer', 66, 1180],
    ]);
    expect(lineWith([root], 'Nobody').props).toMatchObject({
      ...BOLD,
      fontSize: 170,
      fill: 'c-poster-text',
    });
    expect(lineWith([root], 'County Treasurer').props).toMatchObject({
      ...MEDIUM,
      fontSize: 80,
      fill: 'c-poster-text',
    });

    // Two lines leave room for the largest picture.
    expect(size).toBeLessThanOrEqual(Math.floor(1074 - round1(first + 163) - 44));
    // The tile's glyph in the issue's light color, then the drawing whole on its plate, 28 units in.
    expect(placedGroups(root).map((group) => group.props.transform)).toEqual([
      'translate(87.6 87.6) scale(3.2)',
      `translate(${String(RIGHT - size + 28)} ${String(1074 - size + 28)}) scale(${String(Math.round(((size - 56) / 96) * 1000) / 1000)})`,
    ]);
    // A poster's thumbnail draws its ground's gradient and its glow, and no other.
    expect(elementsOf([root], 'linearGradient')).toHaveLength(1);
  });

  it('a poster is the same in both themes', () => {
    for (const model of allKindModels().filter((each) => each.kind === 'poster')) {
      expect(markupOfModel(model, 'dark'), nameOf(model)).toBe(markupOfModel(model, 'light'));
    }
  });

  it('a poster with no tile starts its statement on the first line the glow leaves clear', () => {
    const model = { ...ofKind(kindModelOf('poster'), 'poster'), issueId: null };
    const root = canvasOf(model);
    // The ground, its glow and the picture's plate: no tile and no plate under one.
    expect(elementsOf([root], Rect).length).toBe(3);
    expect(lineWith([root], 'Nobody').props.y).toBe(round1(172 + CAP_HEIGHT * 170));
    expect(glowClear(RIGHT, 172)).toBe(true);
    expect(glowClear(RIGHT, 80)).toBe(false);
    // With a tile, the plate and the statement keep clear of the glow as well.
    expect(glowClear(54 + 144, 54)).toBe(true);
    expect(glowClear(RIGHT, 226)).toBe(true);
  });

  it('a poster with no outline stands the office’s drawing on a white plate', () => {
    const model = buildPosterThumb(POSTER_FIXTURES.noOutline, tEn, FIXTURE_CTX);
    expect(model.place).toBeNull();
    const root = canvasOf({ ...model, issueId: null });
    const plate = elementsOf([root], Rect).at(-1);
    // With no tile the statement starts higher, and the plate takes the district's largest square.
    expect(plate?.props).toEqual({
      x: 640,
      y: 700,
      width: 374,
      height: 374,
      fill: 'c-on-hero',
      rx: CANVAS.radius.plate,
    });
    // The drawing whole on the plate, 28 units in, its body flat in the poster's own blue.
    expect(placedGroups(root).map((group) => group.props.transform)).toEqual([
      `translate(668 728) scale(${String(Math.round(((374 - 56) / 96) * 1000) / 1000)})`,
    ]);
    // The ground's gradient alone: the drawing's body is flat.
    expect(elementsOf([root], 'linearGradient')).toHaveLength(1);
    const markup = markupOfModel(model, 'dark');
    for (const [stop] of CARD_COLORS.dark.posterStops) {
      expect(markup).toContain(`stop-color="${stop}"`);
    }
    expect(markup).not.toContain(CARD_COLORS.dark.surface);
  });

  it('a deadline: the count in its wash panel, what it counts, the closing date, the office', () => {
    const root = canvasOf(kindModelOf('deadline'));
    const rects = elementsOf([root], Rect).map((rect) => rect.props);
    expect(rects[0]).toEqual({ x: 0, y: 0, width: 1080, height: 1350, fill: 'c-surface' });
    expect(rects[1]).toMatchObject({
      x: 66,
      y: 66,
      width: 948,
      height: 600,
      rx: CANVAS.radius.thumbPanel,
    });
    expect(String(rects[1]?.fill)).toMatch(/^url\(#/);
    expect(rects).toHaveLength(2);
    const [wash] = elementsOf([root], 'linearGradient');
    expect(elementsOf(wash?.children ?? [], 'stop').map((stop) => stop.props.stopColor)).toEqual([
      'c-tint-blue',
      'c-tint-violet',
    ]);
    // The count is as tall as the room over its baseline allows: 44 under the panel's top.
    const size = Math.floor((430 - 66 - 44) / CAP_HEIGHT);
    expect(size).toBe(429);
    expect(linesOf([root]).map((line) => [line.text, line.props.x, line.props.y])).toEqual([
      ['12', 110, 430],
      ['days left to file', 122, 580],
      ['Closes Fri, Nov 27', 66, 800],
      ['County Treasurer', 66, 960],
    ]);
    expect(lineWith([root], '12').props).toMatchObject({ ...BOLD, fontSize: size, fill: 'c-text' });
    expect(lineWith([root], 'days left to file').props).toMatchObject({ ...MEDIUM, fontSize: 104 });
    expect(lineWith([root], 'Closes Fri, Nov 27').props).toMatchObject({ ...MEDIUM, fontSize: 88 });
    expect(lineWith([root], 'County Treasurer').props).toMatchObject({ ...MEDIUM, fontSize: 80 });
    // The count is the one heavy element.
    const heavy = textsOf(markupOfModel(kindModelOf('deadline'), 'light')).filter((text) =>
      text.attributes.includes('font-weight="800"'),
    );
    expect(heavy.map((text) => text.content)).toEqual(['12']);
    // The count and its caption stay inside the panel.
    expect(measureText('12', { face: 'bold', size })).toBeLessThanOrEqual(948 - 88);
    expect(measureText('days left to file', { face: 'medium', size: 104 })).toBeLessThanOrEqual(
      948 - 112,
    );
  });

  it('a deadline’s count always has its date under it', () => {
    for (const [name, data] of Object.entries(DEADLINE_FIXTURES)) {
      const model = ofKind(buildDeadlineThumb(data, tEn, FIXTURE_CTX), 'deadline');
      const lines = linesOf([canvasOf(model)]).map((line) => line.text ?? '');
      expect(lines[0]).toBe(String(model.days));
      // Nobody is told there is time left to file where filing is not known to be open.
      expect(lines[1], name).toMatch(
        name === 'fiveDaysOpeningUnknown' ? /^days? to go$/ : /^days? left to file$/,
      );
      expect(lines[2]).toMatch(/^Closes \w{3}, \w{3} \d{1,2}$/);
    }
  });

  it('a count of three digits is fitted to its panel, and a long office takes three lines', () => {
    const hundred = ofKind(
      buildDeadlineThumb(DEADLINE_FIXTURES.hundredDays, tEn, FIXTURE_CTX),
      'deadline',
    );
    const { count } = layoutDeadlineThumb(hundred);
    expect(count.text).toBe('100');
    expect(count.size).toBeGreaterThanOrEqual(CANVAS.type.thumb.deadlineCount.min);
    expect(count.size).toBeLessThanOrEqual(429);
    expect(measureText('100', { face: 'bold', size: count.size })).toBeLessThanOrEqual(948 - 88);

    const long = ofKind(
      buildDeadlineThumb(DEADLINE_FIXTURES.twoLineOffice, tEn, FIXTURE_CTX),
      'deadline',
    );
    const { office } = layoutDeadlineThumb(long);
    expect(office.cut).toBe(false);
    expect(office.lines.map((line) => line.baseline)).toEqual([960, 1048, 1136]);
    expect(office.lines.map((line) => line.text).join(' ')).toBe(long.office);
  });

  it('a title page: its sentence from the top, its tile whole at the foot, nothing in the heaviest face', () => {
    const model = { ...ofKind(kindModelOf('titlePage'), 'titlePage'), iconIssueId: TILE_ISSUE };
    const root = canvasOf(model);
    const first = round1(80 + CAP_HEIGHT * 104);
    expect(linesOf([root]).map((line) => [line.text, line.props.x, line.props.y])).toEqual([
      ['5 offices that can', 66, first],
      ['move Data', 66, round1(first + 110)],
      ['centers.', 66, round1(first + 220)],
    ]);
    expect(lineWith([root], 'centers.').props).toMatchObject({
      ...LABEL,
      fontSize: 104,
      fill: 'c-text',
    });
    // The issue's own tile, 460 units, against the right and the foot margins.
    expect(elementsOf([root], Rect).map((rect) => rect.props)).toEqual([
      { x: 0, y: 0, width: 1080, height: 1350, fill: 'c-surface' },
      { x: 554, y: 824, width: 460, height: 460, fill: 'c-issue-tint', rx: 138 },
    ]);
    expect(placedGroups(root).map((group) => group.props.transform)).toEqual([
      'translate(636.8 906.8) scale(12.267)',
    ]);
    expect(elementsOf([root], 'linearGradient')).toEqual([]);
    for (const theme of THEMES) {
      expect(markupOfModel(kindModelOf('titlePage'), theme)).not.toContain('font-weight="800"');
    }
    // The sentence ends well over the tile.
    expect(round1(first + 220)).toBeLessThan(824 - 40);
  });

  it('a title page with no issue takes the brand’s tile', () => {
    const paid = ofKind(
      buildTitleThumb(
        { kind: 'paid_offices', data: HEADLINE_FIXTURES.paidTitle },
        tEn,
        FIXTURE_CTX,
      ),
      'titlePage',
    );
    const root = canvasOf(paid);
    expect(elementsOf([root], Rect).map((rect) => rect.props)).toEqual([
      { x: 0, y: 0, width: 1080, height: 1350, fill: 'c-surface' },
      { x: 554, y: 824, width: 460, height: 460, fill: 'c-tint-blue', rx: 138 },
    ]);
    const [body] = elementsOf([root], 'linearGradient');
    expect(body?.props).toMatchObject({ x1: 554, y1: 824, x2: 1014, y2: 1284 });
    expect(elementsOf(body?.children ?? [], 'stop').map((stop) => stop.props.stopColor)).toEqual([
      'c-art-start',
      'c-art-end',
    ]);
    expect(
      linesOf([root])
        .map((line) => line.text)
        .join(' '),
    ).toBe('Offices that pay $40,000 or more a year.');
    // An icon this build does not know draws no tile, and the sentence still stands.
    const unknown = canvasOf({ ...paid, iconIssueId: 'not-an-issue' });
    expect(elementsOf([unknown], Rect)).toHaveLength(1);
    expect(linesOf([unknown]).length).toBeGreaterThan(0);
    // An issue the colors do not hold takes the brand's tile too.
    const spotlight = canvasOf(kindModelOf('titlePage'));
    expect(elementsOf([spotlight], Rect).at(-1)?.props.fill).toBe('c-tint-blue');
  });

  it('a statement: the tile, the statement in the title’s place, the drawing whole', () => {
    const model = { ...ofKind(kindModelOf('statement'), 'statement'), issueId: TILE_ISSUE };
    const root = canvasOf(model);
    expect(elementsOf([root], Rect).map((rect) => rect.props)).toEqual([
      { x: 0, y: 0, width: 1080, height: 1350, fill: 'c-surface' },
      { x: 66, y: 66, width: 120, height: 120, fill: 'c-issue-tint', rx: CANVAS.radius.thumbTile },
    ]);
    // The drawing as the office thumbnail places it; then the tile's glyph.
    expect(placedGroups(root).map((group) => group.props.transform)).toEqual([
      'translate(674 66) scale(3.542)',
      'translate(87.6 87.6) scale(3.2)',
    ]);
    expect(root.children[1]).toBe(placedGroups(root)[0]);
    // Two lines beside the drawing in the title's column; the third starts under the drawing and
    // takes the measure.
    const first = round1(226 + CAP_HEIGHT * 104);
    expect(linesOf([root]).map((line) => [line.text, line.props.x, line.props.y])).toEqual([
      ['Someone', 66, first],
      ['filed for', 66, round1(first + 110)],
      ['County Treasurer.', 66, round1(first + 220)],
    ]);
    expect(226 + 220).toBeGreaterThanOrEqual(66 + 340 + 33);
    expect(lineWith([root], 'Someone').props).toMatchObject({
      ...LABEL,
      fontSize: 104,
      fill: 'c-text',
    });
    for (const line of ['Someone', 'filed for']) {
      expect(measureText(line, { face: 'title', size: 104 })).toBeLessThanOrEqual(560);
    }
    expect(measureText('County Treasurer.', { face: 'title', size: 104 })).toBeGreaterThan(560);
    for (const theme of THEMES) {
      expect(markupOfModel(kindModelOf('statement'), theme)).not.toContain('font-weight="800"');
    }
  });

  it('a statement with no tile starts at the top', () => {
    const model = { ...ofKind(kindModelOf('statement'), 'statement'), issueId: null };
    const root = canvasOf(model);
    expect(elementsOf([root], Rect)).toHaveLength(1);
    const { size } = layoutStatementThumb(model.statement, false);
    expect(linesOf([root])[0]?.props.y).toBe(round1(80 + CAP_HEIGHT * size));
  });

  it('a statement keeps to its column beside the drawing at every step', () => {
    const statements = [
      ofKind(kindModelOf('statement'), 'statement').statement,
      ofKind(kindModelOf('storyStatement'), 'statement').statement,
      'Someone filed for Fixture Regional Water and Sanitation District Board Members.',
    ];
    for (const statement of statements) {
      for (const tiled of [true, false]) {
        const layout = layoutStatementThumb(statement, tiled);
        const label = `${statement} ${String(tiled)}`;
        expect(layout.cut, label).toBe(false);
        expect(layout.lines.map((line) => line.text).join(' '), label).toBe(statement);
        const [step] = CANVAS.type.thumb.headline.filter(([each]) => each === layout.size);
        expect(layout.lines.length, label).toBeLessThanOrEqual(step?.[1] ?? 0);
        for (const line of layout.lines) {
          const capTop = line.baseline - CAP_HEIGHT * layout.size;
          const width = measureText(line.text, { face: 'title', size: layout.size });
          // Beside the drawing a line stays in the column; under it, in the measure.
          expect(width, `${label}: ${line.text}`).toBeLessThanOrEqual(
            capTop < 66 + 340 ? 560 : CANVAS.measure,
          );
        }
        expect(layout.lines.at(-1)?.baseline ?? 0, label).toBeLessThanOrEqual(
          CANVAS.height - CANVAS.margin,
        );
      }
    }
    // A statement no step holds is cut in its column, at the smallest size.
    const endless = layoutStatementThumb('word '.repeat(60), true);
    expect(endless.cut).toBe(true);
    expect(endless.size).toBe(CANVAS.type.thumb.headline.at(-1)?.[0]);
    expect(endless.lines.at(-1)?.text.endsWith('…')).toBe(true);
  });

  it('pure', () => {
    for (const name of KIND_NAMES) {
      expect(kindThumb(name, tEn), name).toEqual(kindThumb(name, tEn));
      const model = kindModelOf(name);
      expect(markupOfModel(model, 'light'), name).toBe(markupOfModel(model, 'light'));
    }
  });
});

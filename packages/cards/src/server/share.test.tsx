import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { G, Image, Path, Rect, Svg } from '@citizenrun/cards/primitives';
import { MARK_SMALL } from '../brand/mark.ts';
import { WORDMARK } from '../brand/wordmark.ts';
import { FIXTURE_CTX, RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import { SHARE_FIXTURES } from '../__fixtures__/share.fixtures.ts';
import type { ShareFixture } from '../__fixtures__/share.fixtures.ts';
import { CANVAS } from '../canvas.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { altText } from '../model/run-against.ts';
import type { RunAgainstData } from '../model/run-against.ts';
import { buildShareModel } from '../model/share.ts';
import type { ShareModel } from '../model/share.ts';
import { COLORS, MEDIUM, REGULAR } from '../regions/testing/support.ts';
import { draw, elementsOf, linesOf, lineWith, marginProblems } from '../regions/testing/tree.ts';
import type { Drawn } from '../regions/testing/tree.ts';
import { RunAgainstCanvas } from '../templates/run-against.tsx';
import {
  printedShareLink,
  ShareCanvas,
  SHARE_LINK_ROOM,
  SHARE_LOCKUP_WIDTH,
  SHARE_WORDMARK_WIDTH,
} from '../templates/share.tsx';
import { renderCardPng } from './render-png.ts';
import {
  CARD_COLORS,
  cardT,
  expectAltGolden,
  expectCardGolden,
  FONT_DIR,
  goldenBytes,
  goldenText,
  pixelDiffRatio,
  plainCanvasProblems,
  ruleProblems,
} from './testing/golden.ts';

// TEST-card-render and TEST-share-image for the shared image (CARD-share-image).

/** The shared image is drawn at one pixel per unit. */
const SIZE = { width: 1080, height: 1350 };
const brand = { displayName: BRAND.displayName, slug: BRAND.slug };
const ctx = FIXTURE_CTX;

let tEn: TFunction;
let tPseudo: TFunction;

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
});

function modelOf(fixture: ShareFixture): ShareModel {
  return buildShareModel(fixture.data, tEn, ctx, {
    photoDataUri: null,
    link: fixture.link,
    brand,
  });
}

function renderOf(fixture: ShareFixture): (colors: CanvasColors) => ReactElement {
  const model = modelOf(fixture);
  return function render(colors) {
    return <ShareCanvas model={model} colors={colors} width={SIZE.width} />;
  };
}

describe('Share image renders to PNG', () => {
  it('share matches its golden files in both themes', async () => {
    await expectCardGolden('share.share', renderOf(SHARE_FIXTURES.share), SIZE);
  });

  it('share alt text matches its golden files', () => {
    const { data } = SHARE_FIXTURES.share;
    expectAltGolden('share.share', 'en', altText(data, tEn, ctx));
    expectAltGolden('share.share', 'pseudo', altText(data, tPseudo, ctx));
  });

  it('shareShortLink matches its golden files in the light theme', async () => {
    const render = renderOf(SHARE_FIXTURES.shareShortLink);
    const markup = renderToStaticMarkup(render(CARD_COLORS.light));
    expect(markup).toBe(goldenText('share.shareShortLink.light.svg', markup));
    const png = await renderCardPng(render(CARD_COLORS.light), { ...SIZE, fontDir: FONT_DIR });
    const golden = goldenBytes('share.shareShortLink.light.png', png);
    expect(await pixelDiffRatio(png, golden)).toBeLessThanOrEqual(0.01);
  });
});

const THEMES: readonly CardTheme[] = ['light', 'dark'];
const CAUTION = 'Check filing details with your election office.';
const RIGHT = CANVAS.width - CANVAS.margin;

function markupOf(fixture: ShareFixture, theme: CardTheme): string {
  return renderToStaticMarkup(renderOf(fixture)(CARD_COLORS[theme]));
}

/** The shared image of a model as primitives, drawn with colors that name their own role. */
function canvasOf(model: ShareModel, width = SIZE.width): Drawn {
  const [root] = draw(<ShareCanvas model={model} colors={COLORS} width={width} />);
  if (root === undefined) {
    throw new Error('The shared image drew nothing.');
  }
  return root;
}

/** The wordmark's group: the one the canvas places after the mark at the left of its foot. */
function wordmarkOf(root: Drawn): Drawn {
  const [group] = elementsOf([root], G).filter((each) =>
    String(each.props.transform).startsWith('translate(149.6 1258)'),
  );
  if (group === undefined) {
    throw new Error('The shared image has no wordmark.');
  }
  return group;
}

/** A portrait as the server hands one to a canvas. */
const PHOTO_DATA_URI =
  'data:image/jpeg;base64,' +
  readFileSync(new URL('../__fixtures__/photo.jpg', import.meta.url)).toString('base64');

describe('share image checks', () => {
  it('a link too long to print is left off, and one of 22 characters is printed', () => {
    for (const theme of THEMES) {
      expect(markupOf(SHARE_FIXTURES.share, theme), theme).not.toContain('/office/');
    }
    const markup = markupOf(SHARE_FIXTURES.shareShortLink, 'light');
    expect(markup).toContain('>x.test/office/abcdefgh</text>');
    expect(modelOf(SHARE_FIXTURES.share).link).toBeNull();
    // Without its link the image still carries the caution line and the wordmark.
    const root = canvasOf(modelOf(SHARE_FIXTURES.share));
    expect(lineWith([root], CAUTION).props.y).toBe(1228);
    expect(elementsOf([wordmarkOf(root)], Path)).toHaveLength(1);
  });

  it('the foot: the caution line, then the wordmark and the link on one baseline', () => {
    const root = canvasOf(modelOf(SHARE_FIXTURES.shareShortLink));
    expect(root.type).toBe(Svg);
    expect(root.props).toMatchObject({ width: 1080, height: 1350, viewBox: '0 0 1080 1350' });
    expect(canvasOf(modelOf(SHARE_FIXTURES.share), 540).props).toMatchObject({
      width: 540,
      height: 675,
    });

    expect(lineWith([root], CAUTION).props).toMatchObject({
      ...REGULAR,
      x: 66,
      y: 1228,
      fontSize: CANVAS.type.share.caution,
      fill: 'c-text-secondary',
    });
    expect(
      measureText(CAUTION, { face: 'regular', size: CANVAS.type.share.caution }),
    ).toBeLessThanOrEqual(CANVAS.measure);

    // The wordmark: one outline in the text color, its capitals 44 high over the baseline at 1302.
    const wordmark = wordmarkOf(root);
    expect(wordmark.props.transform).toBe('translate(149.6 1258) scale(0.05906)');
    const paths = elementsOf([wordmark], Path);
    expect(paths.map((path) => path.props)).toEqual([{ d: WORDMARK.d, fill: 'c-text' }]);
    expect(Math.abs(WORDMARK.height * 0.05906 - CANVAS.type.share.wordmarkCap)).toBeLessThan(0.01);
    expect(SHARE_WORDMARK_WIDTH).toBe(301.2);

    // The mark: one and a half cap heights at the left margin, centred on the capitals, in the
    // same color, with 0.4 of a cap height between it and the name.
    const [mark] = elementsOf([root], G).filter((each) =>
      String(each.props.transform).startsWith('translate(66 1247)'),
    );
    expect(mark?.props.transform).toBe('translate(66 1247) scale(1.03125)');
    expect(elementsOf(mark === undefined ? [] : [mark], Path).map((path) => path.props)).toEqual([
      { d: MARK_SMALL.d, fill: 'c-text', fillRule: 'evenodd' },
    ]);
    expect(1247 + 66 / 2).toBe(1258 + CANVAS.type.share.wordmarkCap / 2);
    expect(SHARE_LOCKUP_WIDTH).toBe(384.8);

    // The link: SemiBold, in its own casing and the brand's text color, right-aligned on the
    // wordmark's baseline.
    const link = lineWith([root], 'x.test/office/abcdefgh');
    expect(link.props).toMatchObject({
      ...MEDIUM,
      x: RIGHT,
      y: 1302,
      fontSize: CANVAS.type.share.link,
      fill: 'c-brand-text',
      textAnchor: 'end',
    });
    // It ends one cap height clear of the wordmark, or more.
    const width = measureText('x.test/office/abcdefgh', {
      face: 'medium',
      size: CANVAS.type.share.link,
    });
    expect(width).toBeLessThanOrEqual(SHARE_LINK_ROOM);
    expect(SHARE_LINK_ROOM).toBe(
      CANVAS.measure - SHARE_LOCKUP_WIDTH - CANVAS.type.share.wordmarkCap,
    );
    // The foot is the last thing drawn: the caution line, the mark, the wordmark, the link.
    expect(root.children.slice(-4).map((node) => node.text ?? node.tag)).toEqual([
      CAUTION,
      'g',
      'g',
      'x.test/office/abcdefgh',
    ]);
  });

  it('a link that would reach the wordmark, or that the face cannot draw, is left off', () => {
    // Twenty-two wide capitals pass the character rule and are still too wide to print.
    const wide = 'W'.repeat(22);
    expect(measureText(wide, { face: 'medium', size: CANVAS.type.share.link })).toBeGreaterThan(
      SHARE_LINK_ROOM,
    );
    expect(printedShareLink(wide)).toBeNull();
    expect(printedShareLink('x.test/office/abcdefgh')).toBe('x.test/office/abcdefgh');
    expect(printedShareLink('\u{1D400}.test/office/abcdefgh')).toBeNull();
    expect(printedShareLink(null)).toBeNull();
    const model: ShareModel = { ...modelOf(SHARE_FIXTURES.shareShortLink), link: wide };
    const lines = linesOf([canvasOf(model)]).map((line) => line.text);
    expect(lines).not.toContain(wide);
    expect(lines.at(-1)).toBe(CAUTION);
  });

  it('the canvas above the foot is the office’s own, without its source lines', () => {
    for (const fixture of Object.values(SHARE_FIXTURES)) {
      const model = modelOf(fixture);
      const share = canvasOf(model);
      const [card] = draw(<RunAgainstCanvas model={model.canvas} colors={COLORS} width={1080} />);
      const cardLines = linesOf(card === undefined ? [] : [card]).map((line) => [
        line.text,
        line.props.x,
        line.props.y,
        line.props.fontSize,
        line.props.fill,
      ]);
      expect(cardLines.length).toBeGreaterThan(5);
      const foot = model.link === null ? 1 : 2;
      expect(
        linesOf([share])
          .slice(0, -foot)
          .map((line) => [
            line.text,
            line.props.x,
            line.props.y,
            line.props.fontSize,
            line.props.fill,
          ]),
      ).toEqual(cardLines);
      expect(elementsOf([share], Rect).map((rect) => rect.props)).toEqual(
        elementsOf(card === undefined ? [] : [card], Rect).map((rect) => rect.props),
      );
      // Nothing of the canvas reaches under y 1200, where the foot stands.
      for (const line of linesOf([share]).slice(0, -foot)) {
        expect(Number(line.props.y), line.text ?? '').toBeLessThan(1200);
      }
      // The office's card prints its sources there; the shared image prints none of them.
      const sourced = renderToStaticMarkup(
        <RunAgainstCanvas
          model={{ ...model.canvas, sources: ['Pay: fixture.test, Nov 9.'] }}
          colors={CARD_COLORS.light}
          width={1080}
        />,
      );
      expect(sourced).toContain('Pay: fixture.test, Nov 9.');
      expect(renderToStaticMarkup(renderOf(fixture)(CARD_COLORS.light))).not.toMatch(
        />(Pay|Filing|Votes)[^<]*: /,
      );
    }
  });

  it('plain canvas in both themes, with no ruled line', () => {
    for (const [name, fixture] of Object.entries(SHARE_FIXTURES)) {
      for (const theme of THEMES) {
        const markup = markupOf(fixture, theme);
        expect(plainCanvasProblems(markup, CARD_COLORS[theme], false), `${name} ${theme}`).toEqual(
          [],
        );
        expect(ruleProblems(markup), `${name} ${theme}`).toEqual([]);
        expect(markup, `${name} ${theme}`).not.toContain('rotate(');
        // The ground is the theme's own paper.
        expect(markup, `${name} ${theme}`).toContain(
          `<rect x="0" y="0" width="1080" height="1350" fill="${CARD_COLORS[theme].surface}"></rect>`,
        );
      }
      expect(marginProblems(canvasOf(modelOf(fixture)).children), name).toEqual([]);
    }
  });

  it('the name keeps its casing and its one color', () => {
    const link = { host: `${BRAND.slug}.test`, path: '/o/x' };
    const printed = `${BRAND.displayName}.test/o/x`;
    const model = buildShareModel(SHARE_FIXTURES.share.data, tEn, ctx, {
      photoDataUri: null,
      link,
      brand,
    });
    expect(model.link).toBe(printed);
    for (const theme of THEMES) {
      const colors = CARD_COLORS[theme];
      const markup = renderToStaticMarkup(
        <ShareCanvas model={model} colors={colors} width={SIZE.width} />,
      );
      // As printed: never in capitals, never lowered.
      expect(markup, theme).toContain(`>${printed}</text>`);
      expect(markup, theme).not.toContain(printed.toLocaleUpperCase('en-US'));
      // The wordmark is one outline in the text color: no part of it is picked out in another.
      expect(markup, theme).toContain(`<path d="${WORDMARK.d}" fill="${colors.text}"></path>`);
      expect(markup.split(WORDMARK.d).length - 1, theme).toBe(1);
      expect(colors.text, theme).not.toBe(colors.accent);
      expect(colors.text, theme).not.toBe(colors.highlight);
    }
  });

  it('an office with a status wears its sticker', () => {
    const { known } = RUN_AGAINST_FIXTURES;
    const open: RunAgainstData = { ...known, office: { ...known.office, openSeat: 'vacant' } };
    const model = buildShareModel(open, tEn, ctx, {
      photoDataUri: null,
      link: SHARE_FIXTURES.share.link,
      brand,
    });
    expect(model.canvas.top.sticker).toBe('Open seat');
    const lines = linesOf([canvasOf(model)]).map((line) => line.text);
    expect(lines).toContain('OPEN SEAT');
    expect(lines).toContain(CAUTION);
  });

  it('a photo given as a JPEG data URI fills the slot, and the image still renders', async () => {
    const model = buildShareModel(SHARE_FIXTURES.share.data, tEn, ctx, {
      photoDataUri: PHOTO_DATA_URI,
      link: SHARE_FIXTURES.share.link,
      brand,
    });
    const root = canvasOf(model);
    const [photo] = elementsOf([root], Image);
    expect(photo?.props.href).toBe(PHOTO_DATA_URI);
    expect(lineWith([root], CAUTION).props.y).toBe(1228);
    const png = await renderCardPng(
      <ShareCanvas model={model} colors={CARD_COLORS.light} width={SIZE.width} />,
      { ...SIZE, fontDir: FONT_DIR },
    );
    const { width, height, format } = await sharp(png).metadata();
    expect({ width, height, format }).toEqual({ width: 1080, height: 1350, format: 'png' });
  });

  it('the golden images are 1080 by 1350', async () => {
    for (const fixture of Object.values(SHARE_FIXTURES)) {
      const png = await renderCardPng(renderOf(fixture)(CARD_COLORS.light), {
        ...SIZE,
        fontDir: FONT_DIR,
      });
      const { width, height } = await sharp(png).metadata();
      expect({ width, height }).toEqual(SIZE);
    }
  });

  it('pure', () => {
    for (const fixture of Object.values(SHARE_FIXTURES)) {
      expect(markupOf(fixture, 'light')).toBe(markupOf(fixture, 'light'));
    }
    // Nothing that draws the image reads a clock or an environment: the day comes from ctx.now.
    for (const file of [
      'model/share.ts',
      'templates/share.tsx',
      'preview/build-preview.tsx',
      'text/display-link.ts',
    ]) {
      const source = readFileSync(join(import.meta.dirname, '..', file), 'utf8');
      expect(source, file).not.toMatch(
        /Date\.now|new Date\(\s*\)|performance\.now|process\.env|import\.meta\.env/,
      );
    }
  });
});

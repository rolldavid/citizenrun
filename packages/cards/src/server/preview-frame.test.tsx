import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { PREVIEW_FIXTURE_NAMES, previewFixtures } from '../__fixtures__/preview.fixtures.ts';
import type { PreviewFixtureName } from '../__fixtures__/preview.fixtures.ts';
import { SHARE_FIXTURES } from '../__fixtures__/share.fixtures.ts';
import { MARK, MARK_SMALL } from '../brand/mark.ts';
import { WORDMARK } from '../brand/wordmark.ts';
import { CANVAS } from '../canvas.ts';
import type { CardTheme } from '../colors.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { buildPreviewElement } from '../preview/build-preview.tsx';
import type { PreviewInput } from '../preview/build-preview.tsx';
import { buildPreviewFrameModel, PREVIEW_LAYOUT } from '../preview/preview-model.ts';
import type { PreviewFrameModel } from '../preview/preview-model.ts';
import type { PreviewFrameInput } from '../preview/types.ts';
import { cornerPieces } from '../regions/office-top.tsx';
import { renderCardPng } from './render-png.ts';
import {
  CARD_COLORS,
  cardT,
  expectAltGolden,
  FONT_DIR,
  goldenBytes,
  goldenText,
  pixelDiffRatio,
  plainCanvasProblems,
  scanTags,
} from './testing/golden.ts';
import type { ScannedTag } from './testing/golden.ts';

// TEST-card-render and TEST-og-images for the link preview (CARD-preview-frame): the golden files
// of its seven fixtures, and what its markup may and may not hold.

const SIZE = { width: 1200, height: 630 };
const brand = { displayName: BRAND.displayName, slug: BRAND.slug };
const ctx = FIXTURE_CTX;
const light = CARD_COLORS.light;

/** The post's image as a server hands one to a canvas: the committed JPEG, as it is. */
const POST_IMAGE =
  'data:image/jpeg;base64,' +
  readFileSync(new URL('../__fixtures__/photo.jpg', import.meta.url)).toString('base64');
const FIXTURES = previewFixtures(POST_IMAGE);

let tEn: TFunction;
let tPseudo: TFunction;

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
});

function build(input: PreviewInput, t: TFunction = tEn): ReturnType<typeof buildPreviewElement> {
  return buildPreviewElement(input, CARD_COLORS, t, ctx, brand);
}

function markupOf(input: PreviewInput): string {
  return renderToStaticMarkup(build(input).element);
}

function modelOf(input: PreviewFrameInput): PreviewFrameModel {
  return buildPreviewFrameModel(input, tEn, ctx, brand);
}

function goldenName(fixture: PreviewFixtureName): string {
  return `preview-frame.${fixture}`;
}

/** The value of an attribute as a number; NaN when the tag has none. */
function numberOf(tag: ScannedTag, name: string): number {
  return Number(tag.attributes.get(name) ?? Number.NaN);
}

/** True when `tag` is a rectangle at (x, y) of the size given. */
function isRectAt(tag: ScannedTag, x: number, y: number, width: number, height: number): boolean {
  return (
    tag.name === 'rect' &&
    numberOf(tag, 'x') === x &&
    numberOf(tag, 'y') === y &&
    numberOf(tag, 'width') === width &&
    numberOf(tag, 'height') === height
  );
}

/** Every `text` element of `markup`: its attributes and the string it draws. */
function textsOf(markup: string): { attributes: Map<string, string>; text: string }[] {
  return [...markup.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)].map((match) => ({
    attributes: scanTags(`<text${match[1] ?? ''}>`)[0]?.attributes ?? new Map<string, string>(),
    text: match[2] ?? '',
  }));
}

function transformsOf(markup: string): string[] {
  return scanTags(markup)
    .filter((tag) => tag.name === 'g')
    .map((tag) => tag.attributes.get('transform') ?? '');
}

/** Where the right column opens: the group of the mark that stands beside the frame's wordmark. */
const COLUMN_OPENS = '<g transform="translate(560 48.5)';

/** What the frame draws after its own mark's group opens: the right column, and nothing of the left box. */
function rightColumnOf(markup: string): string {
  const parts = markup.split(COLUMN_OPENS);
  if (parts.length !== 2) {
    throw new Error('the frame has no mark of its own, or more than one');
  }
  return parts[1] ?? '';
}

const CANVAS_PLACE = `translate(36 36) scale(${String(446 / 1080)} ${String(558 / 1350)})`;
const CHAIR_PLACE = 'translate(59 115)';
/** What lies outside the round corners of the card, over whatever fills it. */
const CORNERS = cornerPieces({ x: 36, y: 36, width: 446, height: 558 }, 36);

describe('Preview frame renders to PNG', () => {
  for (const fixture of PREVIEW_FIXTURE_NAMES) {
    it(`preview ${fixture} matches its golden SVG`, () => {
      const markup = markupOf(FIXTURES[fixture]);
      const file = `${goldenName(fixture)}.light.svg`;
      expect(markup, file).toBe(goldenText(file, markup));
    });

    it(`preview ${fixture} matches its golden PNG`, async () => {
      const png = await renderCardPng(build(FIXTURES[fixture]).element, {
        ...SIZE,
        fontDir: FONT_DIR,
      });
      const { width, height, format } = await sharp(png).metadata();
      expect({ width, height, format }).toEqual({ ...SIZE, format: 'png' });
      const file = `${goldenName(fixture)}.light.png`;
      expect(await pixelDiffRatio(png, goldenBytes(file, png)), file).toBeLessThanOrEqual(0.01);
    });

    it(`preview ${fixture} alt text in two locales`, () => {
      const input = FIXTURES[fixture];
      const english = build(input, tEn).alt;
      expect(english.trim()).not.toBe('');
      expectAltGolden(goldenName(fixture), 'en', english);
      expectAltGolden(goldenName(fixture), 'pseudo', build(input, tPseudo).alt);
    });
  }
});

describe('preview frame checks', () => {
  it('a preview is 1200 by 630 and always light', () => {
    for (const fixture of PREVIEW_FIXTURE_NAMES) {
      const preview = build(FIXTURES[fixture]);
      expect({ width: preview.width, height: preview.height }, fixture).toEqual(SIZE);
      expect(markupOf(FIXTURES[fixture]), fixture).toMatch(
        /^<svg width="1200" height="630" viewBox="0 0 1200 630"/,
      );
    }
    const office = FIXTURES.office;
    if (office.type !== 'office') {
      throw new Error('the office fixture is not an office');
    }
    const dark = markupOf({ ...office, theme: 'dark' });
    expect(dark).toBe(markupOf(office));
    const golden = 'preview-frame.office.light.svg';
    expect(dark).toBe(goldenText(golden, dark));
    // No color of the dark theme that the light theme does not share reaches the image.
    expect(CARD_COLORS.dark.bg).not.toBe(light.bg);
    expect(dark).not.toContain(CARD_COLORS.dark.bg);
    expect(dark).not.toContain(`fill="${CARD_COLORS.dark.text}"`);
  });

  it('plain canvas in every preview', () => {
    const allowed = new Set([
      'svg',
      'g',
      'rect',
      'circle',
      'path',
      'text',
      'image',
      // A gradient of the drawing or the ground it paints, each in its own defs.
      'defs',
      'linearGradient',
      'radialGradient',
      'stop',
    ]);
    for (const fixture of PREVIEW_FIXTURE_NAMES) {
      const markup = markupOf(FIXTURES[fixture]);
      expect(plainCanvasProblems(markup, light, false), fixture).toEqual([]);
      const tags = scanTags(markup);
      for (const tag of tags) {
        expect(allowed.has(tag.name), `${fixture} <${tag.name}>`).toBe(true);
        for (const name of ['style', 'class', 'opacity', 'filter', 'clip-path', 'mask']) {
          expect(tag.attributes.has(name), `${fixture} <${tag.name}> ${name}`).toBe(false);
        }
      }
      // No line is left to the renderer to wrap, and nothing turns or moves.
      expect(markup, fixture).not.toContain('<tspan');
      expect(markup, fixture).not.toContain('rotate(');
      // Only the brand's ground has a glow; a canvas and the chair have none.
      expect(tags.filter((tag) => tag.name === 'radialGradient').length, `${fixture} glows`).toBe(
        fixture === 'default' ? 1 : 0,
      );
    }
  });

  it('the frame sits where its contract places it', () => {
    // The mark is one and a half cap heights, and the wordmark 0.4 of a cap height to its right.
    const mark = `translate(560 48.5) scale(${String(Math.round((45 / 64) * 100_000) / 100_000)})`;
    expect(mark).toBe('translate(560 48.5) scale(0.70313)');
    const wordmark = `translate(617 56) scale(${String(Math.round((30 / 745) * 100_000) / 100_000)})`;
    expect(wordmark).toBe('translate(617 56) scale(0.04027)');
    for (const fixture of PREVIEW_FIXTURE_NAMES) {
      const markup = markupOf(FIXTURES[fixture]);
      const tags = scanTags(markup);
      // The ground is the first thing drawn.
      const [, ground] = tags;
      expect(ground !== undefined && isRectAt(ground, 0, 0, 1200, 630), fixture).toBe(true);
      expect(ground?.attributes.get('fill'), fixture).toBe(light.bg);
      // The mark, centred on the capitals, then the wordmark: its capitals 30 high from y 56.
      expect(transformsOf(markup), fixture).toContain(mark);
      expect(transformsOf(markup), fixture).toContain(wordmark);
      const [markPath, namePath] = scanTags(rightColumnOf(markup)).filter(
        (tag) => tag.name === 'path',
      );
      expect(markPath?.attributes.get('d'), fixture).toBe(MARK_SMALL.d);
      expect(markPath?.attributes.get('fill-rule'), fixture).toBe('evenodd');
      expect(markPath?.attributes.get('fill'), fixture).toBe(light.text);
      expect(namePath?.attributes.get('d'), fixture).toBe(WORDMARK.d);
      expect(namePath?.attributes.get('fill'), fixture).toBe(light.text);
      // The card's corners are round: the frame's own ground lies over them.
      const corners = tags.filter((tag) => tag.attributes.get('d') === CORNERS);
      expect(
        corners.map((tag) => tag.attributes.get('fill')),
        fixture,
      ).toEqual([light.bg]);
      // The link in its pill: SemiBold on the blue tint, and no ruled line in the column.
      const model = modelOf(FIXTURES[fixture]);
      const plates = scanTags(rightColumnOf(markup)).filter((tag) => tag.name === 'rect');
      expect(plates, fixture).toHaveLength(1);
      const [pill] = plates;
      expect(
        pill !== undefined && isRectAt(pill, 560, 478, model.link.pillWidth, 56),
        fixture,
      ).toBe(true);
      expect(pill?.attributes.get('rx'), fixture).toBe('28');
      expect(pill?.attributes.get('fill'), fixture).toBe(light.tintBlue);
      const column = textsOf(rightColumnOf(markup));
      const links = column.filter((line) => line.attributes.get('y') === '516');
      expect(
        links.map((line) => [
          line.attributes.get('x'),
          line.attributes.get('font-weight'),
          line.attributes.get('font-size'),
          line.attributes.get('fill'),
        ]),
        fixture,
      ).toEqual([['588', '600', '28', light.onTintBlue]]);
      expect(model.link.baseline, fixture).toBe(516);
      // The right column is the model's lines, in order, each starting at x 560 and the link inside its pill.
      const lines = [
        ...model.title.lines,
        ...(model.second?.lines ?? []),
        ...model.third,
        model.link,
        ...model.caution,
      ];
      expect(
        column.map((text) => [text.text, text.attributes.get('x'), text.attributes.get('y')]),
        fixture,
      ).toEqual(
        lines.map((line) => [
          line.text,
          line === model.link ? '588' : '560',
          String(line.baseline),
        ]),
      );
      const scaled = transformsOf(markup).includes(CANVAS_PLACE);
      expect(scaled, fixture).toBe(
        fixture === 'office' || fixture === 'candidate' || fixture === 'default',
      );
    }
    // The canvas fills the card: 1080 by 1350 units become 446 by 558, its own shape to a thousandth.
    expect(CANVAS.width * (558 / 1350)).toBeCloseTo(PREVIEW_LAYOUT.card.width, 0);
  });

  it('the title is the loudest text of the right column', () => {
    for (const fixture of PREVIEW_FIXTURE_NAMES) {
      const model = modelOf(FIXTURES[fixture]);
      const column = textsOf(rightColumnOf(markupOf(FIXTURES[fixture])));
      const titles = column.slice(0, model.title.lines.length);
      expect(titles.length, fixture).toBeGreaterThan(0);
      for (const title of titles) {
        expect(title.attributes.get('font-weight'), fixture).toBe('700');
        expect(title.attributes.get('fill'), fixture).toBe(light.text);
        expect([64, 52], fixture).toContain(Number(title.attributes.get('font-size')));
      }
      // Every other line of the column is smaller and no heavier than SemiBold.
      for (const line of column.slice(titles.length)) {
        expect(Number(line.attributes.get('font-size')), `${fixture} ${line.text}`).toBeLessThan(
          model.title.size,
        );
        expect(['400', '600'], `${fixture} ${line.text}`).toContain(
          line.attributes.get('font-weight'),
        );
      }
    }
  });

  it('every preview line stays in its slot', () => {
    const { measure, thirdLastBaseline } = PREVIEW_LAYOUT;
    const sizes = CANVAS.type.preview;
    for (const fixture of PREVIEW_FIXTURE_NAMES) {
      const model = modelOf(FIXTURES[fixture]);
      const widths: [string, number][] = [
        ...model.title.lines.map((line): [string, number] => [
          line.text,
          measureText(line.text, { face: 'title', size: model.title.size }),
        ]),
        ...model.third.map((line): [string, number] => [
          line.text,
          measureText(line.text, { face: 'medium', size: sizes.deal }),
        ]),
        ...model.caution.map((line): [string, number] => [
          line.text,
          measureText(line.text, { face: 'regular', size: sizes.caution }),
        ]),
        [model.link.text, model.link.pillWidth],
      ];
      if (model.second !== null) {
        const { face, size, lines } = model.second;
        widths.push(
          ...lines.map((line): [string, number] => [
            line.text,
            measureText(line.text, { face, size }),
          ]),
        );
      }
      for (const [text, width] of widths) {
        expect(width, `${fixture} "${text}"`).toBeLessThanOrEqual(measure);
      }
      for (const line of model.third) {
        expect(line.baseline, `${fixture} "${line.text}"`).toBeLessThanOrEqual(thirdLastBaseline);
      }
      expect(model.caution.length > 0, fixture).toBe(
        fixture === 'office' || fixture === 'candidate',
      );
      // The whole frame is used and nothing is drawn under its foot.
      for (const line of model.caution) {
        expect(line.baseline, fixture).toBeLessThan(SIZE.height);
      }
    }
  });

  it('at most three numbers in a preview', () => {
    for (const fixture of PREVIEW_FIXTURE_NAMES) {
      const figures = textsOf(markupOf(FIXTURES[fixture])).filter(
        (line) => line.attributes.get('font-weight') === '800' && /\d/.test(line.text),
      );
      expect(figures.length, fixture).toBeLessThanOrEqual(3);
    }
    // The office canvas does draw its figures in that weight.
    expect(
      textsOf(markupOf(FIXTURES.office)).filter(
        (line) => line.attributes.get('font-weight') === '800',
      ).length,
    ).toBeGreaterThan(0);
  });

  it('user and post previews draw no avatar', () => {
    expect(markupOf(FIXTURES.user)).not.toContain('<image');
    expect(markupOf(FIXTURES.userNameNotDrawable)).not.toContain('<image');
    const images = scanTags(markupOf(FIXTURES.post)).filter((tag) => tag.name === 'image');
    expect(images.map((tag) => Object.fromEntries(tag.attributes))).toEqual([
      {
        x: '36',
        y: '36',
        width: '446',
        height: '558',
        href: POST_IMAGE,
        preserveAspectRatio: 'xMidYMid slice',
      },
    ]);
    // Nothing is drawn over the photo but the ground at its round corners: all that follows stands
    // in the right column.
    const [beforeColumn = ''] = markupOf(FIXTURES.post).split(COLUMN_OPENS);
    expect(scanTags(beforeColumn).map((tag) => tag.name)).toEqual(['svg', 'rect', 'image', 'path']);
    for (const tag of scanTags(rightColumnOf(markupOf(FIXTURES.post)))) {
      if (tag.name === 'rect' || tag.name === 'text') {
        expect(numberOf(tag, 'x'), tag.name).toBeGreaterThanOrEqual(PREVIEW_LAYOUT.x);
      }
    }
    // A post with no image stands on the empty chair.
    const post = FIXTURES.post;
    if (post.type !== 'post') {
      throw new Error('the post fixture is not a post');
    }
    const bare = markupOf({ ...post, imageDataUri: null });
    expect(bare).not.toContain('<image');
    expect(transformsOf(bare)).toContain(CHAIR_PLACE);
  });

  it("a candidate preview never draws the person's own photo", () => {
    expect(markupOf(FIXTURES.candidate)).not.toContain('<image');
    const noOffice = markupOf(FIXTURES.candidateNoOffice);
    expect(noOffice).not.toContain('<image');
    expect(transformsOf(noOffice)).toContain(CHAIR_PLACE);
    expect(transformsOf(noOffice)).not.toContain(CANVAS_PLACE);
    expect(transformsOf(markupOf(FIXTURES.candidate))).not.toContain(CHAIR_PLACE);
  });

  it('the empty chair stands whole on paper, centred in the card', () => {
    for (const fixture of ['candidateNoOffice', 'user', 'userNameNotDrawable'] as const) {
      const markup = markupOf(FIXTURES[fixture]);
      const tags = scanTags(markup);
      const boxes = tags.filter((tag) => isRectAt(tag, 36, 36, 446, 558));
      expect(
        boxes.map((tag) => tag.attributes.get('fill')),
        fixture,
      ).toEqual([light.surface]);
      const chairs = tags.filter(
        (tag) => tag.name === 'svg' && tag.attributes.get('viewBox') === '0 0 96 96',
      );
      expect(
        chairs.map((tag) => [tag.attributes.get('width'), tag.attributes.get('height')]),
        fixture,
      ).toEqual([['400', '400']]);
      // Its one spot is the accent, and nothing else in the frame is.
      expect(markup.split(`fill="${light.accent}"`).length - 1, fixture).toBe(1);
    }
  });

  it("the default preview stands on the brand's ground, with the mark over it", () => {
    const markup = markupOf(FIXTURES.default);
    const tags = scanTags(markup);
    expect(markup).not.toContain('<image');
    expect(transformsOf(markup)).not.toContain(CHAIR_PLACE);
    // The poster's ground, whole, at the card's scale, and the glow in its top right corner.
    const grounds = tags.filter((tag) => isRectAt(tag, 0, 0, 1080, 1350));
    const [gradient] = tags.filter((tag) => tag.name === 'linearGradient');
    expect(grounds.map((tag) => tag.attributes.get('fill'))).toEqual([
      `url(#${gradient?.attributes.get('id') ?? ''})`,
    ]);
    for (const [stop] of light.posterStops) {
      expect(markup).toContain(`stop-color="${stop}"`);
    }
    const [glow] = tags.filter((tag) => tag.name === 'radialGradient');
    expect(glow?.attributes.get('cx')).toBe('1080');
    expect(glow?.attributes.get('cy')).toBe('0');
    expect(glow?.attributes.get('r')).toBe(String(CANVAS.glow.radius));
    // The mark alone, white, its disc half the card's width and centred in it; then the
    // frame's own mark and wordmark in the text color.
    const { x, y, width, height } = PREVIEW_LAYOUT.card;
    const side = Math.round((width / 2 / MARK.disc) * MARK.size * 10) / 10;
    const places = transformsOf(markup).map((each) =>
      /^translate\((\S+) (\S+)\) scale\((\S+)\)$/.exec(each),
    );
    const [left, top, scale] = (places[1] ?? []).slice(1).map(Number);
    expect(scale).toBeCloseTo(side / MARK.size, 4);
    // Centred to the tenth its place is written with.
    expect(Math.abs((left ?? 0) + side / 2 - (x + width / 2))).toBeLessThan(0.1);
    expect(Math.abs((top ?? 0) + side / 2 - (y + height / 2))).toBeLessThan(0.1);
    const paths = tags.filter((tag) => tag.name === 'path');
    expect(paths.map((tag) => tag.attributes.get('fill'))).toEqual([
      light.onHero,
      light.bg,
      light.text,
      light.text,
    ]);
    expect(paths.map((tag) => tag.attributes.get('d'))).toEqual([
      MARK.d,
      CORNERS,
      MARK_SMALL.d,
      WORDMARK.d,
    ]);
    expect(light.onHero).not.toBe(light.accent);
    // The title and the link, and nothing else to read.
    expect(textsOf(markup).map((line) => line.text)).toEqual([
      'See the offices',
      'you could run for.',
      `${BRAND.displayName}.test/`,
    ]);
  });

  it('the product name keeps its casing', () => {
    for (const fixture of PREVIEW_FIXTURE_NAMES) {
      const markup = markupOf(FIXTURES[fixture]);
      expect(markup, fixture).toContain(`>${BRAND.displayName}.test/`);
      expect(markup, fixture).not.toContain(BRAND.displayName.toLocaleUpperCase('en-US'));
    }
    expect(build(FIXTURES.user).alt).toBe(`Wren Fixture on ${BRAND.displayName}.`);
    expect(build(FIXTURES.post).alt).toBe(`A post by Wren Fixture on ${BRAND.displayName}.`);
  });

  it('the share image is unchanged', () => {
    const goldenDir = join(import.meta.dirname, '../__golden__');
    const { data, link } = SHARE_FIXTURES.share;
    for (const theme of ['light', 'dark'] as const satisfies readonly CardTheme[]) {
      const share = build({
        type: 'office',
        format: 'share',
        theme,
        data,
        photoDataUri: null,
        link,
      });
      expect({ width: share.width, height: share.height }, theme).toEqual({
        width: 1080,
        height: 1350,
      });
      expect(renderToStaticMarkup(share.element), theme).toBe(
        readFileSync(join(goldenDir, `share.share.${theme}.svg`), 'utf8'),
      );
    }
  });

  it('pure', () => {
    for (const fixture of PREVIEW_FIXTURE_NAMES) {
      expect(markupOf(FIXTURES[fixture]), fixture).toBe(markupOf(FIXTURES[fixture]));
    }
    // Nothing that draws a preview reads a clock or an environment: the day comes from ctx.now.
    for (const file of [
      'preview/preview-model.ts',
      'preview/types.ts',
      'templates/preview-frame.tsx',
    ]) {
      const source = readFileSync(join(import.meta.dirname, '..', file), 'utf8');
      expect(source, file).not.toMatch(
        /Date\.now|new Date\(\s*\)|performance\.now|process\.env|import\.meta\.env/,
      );
    }
  });
});

import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertNever, BRAND, color, issue } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { createElement, Fragment } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEADLINE_FIXTURES } from '../__fixtures__/deadline.fixtures.ts';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import {
  FEED_RUN_AGAINST_FIXTURES,
  FIXTURE_CTX,
  NO_PHOTO_OPTIONS,
  RUN_AGAINST_FIXTURES,
} from '../__fixtures__/office.fixtures.ts';
import { POSTER_FIXTURES } from '../__fixtures__/poster.fixtures.ts';
import { SHARE_FIXTURES } from '../__fixtures__/share.fixtures.ts';
import { KIND_THUMBNAIL_FIXTURES } from '../__fixtures__/thumbnail.fixtures.ts';
import { canvasColorsFrom } from '../colors.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import type { CanvasPage } from '../feed.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { buildConfirmDistrictsModel } from '../model/confirm-districts.ts';
import { buildDeadlineModel } from '../model/deadline.ts';
import type { HeadlineModel } from '../model/headline-parts.ts';
import { buildSpotlightTitleModel } from '../model/issue-spotlight.ts';
import { buildStoryModel } from '../model/nationwide-story.ts';
import { buildNewFilingModel } from '../model/new-filing.ts';
import { buildPaidTitleModel } from '../model/paid-offices.ts';
import { buildResultsModel } from '../model/results.ts';
import { altText, buildRunAgainstModel } from '../model/run-against.ts';
import { buildSetLocationModel } from '../model/set-location.ts';
import { buildShareModel } from '../model/share.ts';
import { buildSleeperModel } from '../model/sleeper-win.ts';
import type { ThumbModel } from '../model/thumbnail.ts';
import {
  buildDeadlineThumb,
  buildPosterThumb,
  buildStatementThumb,
  buildStoryThumb,
  buildTitleThumb,
} from '../model/thumbnail-kinds.ts';
import { fontAttrs, Text } from '../primitives/dom.ts';
import { CardCanvas } from '../templates/card-canvas.tsx';
import { DeadlineCanvas } from '../templates/deadline.tsx';
import { HeadlineCanvas } from '../templates/headline.tsx';
import { HelloCard } from '../templates/hello-card.tsx';
import { PosterCanvas } from '../templates/poster.tsx';
import { ShareCanvas } from '../templates/share.tsx';
import { KindThumbnailCanvas } from '../templates/thumbnail-kinds.tsx';
import {
  assertFontFiles,
  CardMarkupError,
  CardRenderSizeError,
  renderCardPng,
} from './render-png.ts';
import {
  CARD_COLORS,
  cardT,
  FONT_DIR,
  goldenBytes,
  goldenText,
  gradientIds,
  pixelDiffRatio,
  plainCanvasProblems,
  ruleProblems,
  scanTags,
} from './testing/golden.ts';

const PHOTO_PATH = join(import.meta.dirname, '../__fixtures__/photo.jpg');

/** The fixture photograph as the JPEG data URI the server embeds (D-273). */
function photoDataUri(): string {
  return `data:image/jpeg;base64,${readFileSync(PHOTO_PATH).toString('base64')}`;
}

const LIGHT: CanvasColors = canvasColorsFrom('light', color.light, issue);

function helloElement(width?: number): ReactElement {
  return createElement(HelloCard, {
    colors: LIGHT,
    photoHref: photoDataUri(),
    ...(width === undefined ? {} : { width }),
  });
}

const FONT_FILES = [
  'PlusJakartaSans-Regular.ttf',
  'PlusJakartaSans-SemiBold.ttf',
  'PlusJakartaSans-Bold.ttf',
  'PlusJakartaSans-ExtraBold.ttf',
  'PlusJakartaSans-Regular.woff2',
  'PlusJakartaSans-SemiBold.woff2',
  'PlusJakartaSans-Bold.woff2',
  'PlusJakartaSans-ExtraBold.woff2',
];
/** The licence text, which SHA256SUMS lists beside the eight font files. */
const LICENCE = 'OFL-PlusJakartaSans.txt';
const OPTIONS = { width: 540, height: 675, fontDir: FONT_DIR };
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A 1 by 1 red JPEG, made for this test. */
const JPEG_1X1 =
  '/9j/4AAQSkZJRgABAQAASABIAAD/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwATExMTExMgExMgLSAgIC09LS0tLT1NPT09PT1NXU1NTU1NTV1dXV1dXV1dcHBwcHBwg4ODg4OTk5OTk5OTk5OT/9sAQwEXGBglIyVAIyNAmWhVaJmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZ/90ABAAB/9oADAMBAAIRAxEAPwDJooorgPrD/9k=';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return Buffer.from(a).equals(Buffer.from(b));
}

function ihdrSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function card(children: ReactNode[], props: Record<string, unknown> = {}): ReactElement {
  return createElement(
    'svg',
    { width: 540, height: 675, viewBox: '0 0 1080 1350', ...props },
    createElement('rect', { x: 0, y: 0, width: 1080, height: 1350, fill: '#f4f1ea' }),
    ...children,
  );
}

function fixtureText(fontWeight: number, fontFamily = 'Plus Jakarta Sans'): ReactElement {
  return createElement(
    'text',
    { key: 'text', x: 96, y: 400, fontFamily, fontWeight, fontSize: 160, fill: '#151515' },
    'Fixture',
  );
}

/** The column after the last one that holds ink: a pixel much darker than the paper. */
async function inkRight(png: Uint8Array): Promise<number> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let x = info.width - 1; x >= 0; x -= 1) {
    for (let y = 0; y < info.height; y += 1) {
      if ((data[(y * info.width + x) * info.channels] ?? 255) < 128) {
        return x + 1;
      }
    }
  }
  return 0;
}

/** The overlap flag of a simple glyph's first point and of a composite's component (OpenType `glyf`). */
const OVERLAP_SIMPLE = 0x40;
const OVERLAP_COMPOUND = 0x0400;

/**
 * The indices of the glyphs of a TrueType file that carry the overlap flag. Read from
 * the `head`, `maxp`, `loca` and `glyf` tables (D-846: no canvas face carries the flag).
 */
function glyphsWithOverlapFlag(font: Buffer): number[] {
  const tables = new Map<string, { offset: number; length: number }>();
  const tableCount = font.readUInt16BE(4);
  for (let index = 0; index < tableCount; index += 1) {
    const record = 12 + index * 16;
    tables.set(font.toString('latin1', record, record + 4), {
      offset: font.readUInt32BE(record + 8),
      length: font.readUInt32BE(record + 12),
    });
  }
  const table = (tag: string): { offset: number; length: number } => {
    const found = tables.get(tag);
    if (found === undefined) {
      throw new Error(`the font has no ${tag} table`);
    }
    return found;
  };
  const longOffsets = font.readInt16BE(table('head').offset + 50) === 1;
  const glyphCount = font.readUInt16BE(table('maxp').offset + 4);
  const loca = table('loca').offset;
  const glyf = table('glyf').offset;
  const glyphStart = (index: number): number =>
    longOffsets ? font.readUInt32BE(loca + index * 4) : font.readUInt16BE(loca + index * 2) * 2;
  const flagged: number[] = [];
  for (let index = 0; index < glyphCount; index += 1) {
    const start = glyphStart(index);
    if (glyphStart(index + 1) === start) {
      continue;
    }
    const at = glyf + start;
    const contours = font.readInt16BE(at);
    if (contours > 0) {
      const instructionLength = font.readUInt16BE(at + 10 + contours * 2);
      const firstFlag = font.readUInt8(at + 12 + contours * 2 + instructionLength);
      if ((firstFlag & OVERLAP_SIMPLE) !== 0) {
        flagged.push(index);
      }
      continue;
    }
    let component = at + 10;
    for (;;) {
      const flags = font.readUInt16BE(component);
      if ((flags & OVERLAP_COMPOUND) !== 0) {
        flagged.push(index);
        break;
      }
      component += 4 + ((flags & 0x0001) !== 0 ? 4 : 2);
      component +=
        (flags & 0x0008) !== 0 ? 2 : (flags & 0x0040) !== 0 ? 4 : (flags & 0x0080) !== 0 ? 8 : 0;
      if ((flags & 0x0020) === 0) {
        break;
      }
    }
  }
  return flagged;
}

const temporaryDirs: string[] = [];

function fontDirCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cards-fonts-'));
  temporaryDirs.push(dir);
  cpSync(FONT_DIR, dir, { recursive: true });
  return dir;
}

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A canvas of the feed, poster, deadline, headline, thumbnail or share templates, as its golden test builds and draws it, under its golden name. */
type FeedShareFixture = {
  /** The template, or for a thumbnail the kind it stands for. */
  template: string;
  name: string;
  themes: readonly CardTheme[];
  size: { width: number; height: number };
  element: (colors: CanvasColors) => ReactElement;
};

const BOTH_THEMES: readonly CardTheme[] = ['light', 'dark'];
const CARD_SIZE = { width: 540, height: 675 };
const SHARE_SIZE = { width: 1080, height: 1350 };
const GOLDEN_DIR = join(import.meta.dirname, '../__golden__');

// The two catalogs the feed and share fixtures are drawn with, loaded before any case.
let feedEn: TFunction | undefined;
let feedPseudo: TFunction | undefined;

beforeAll(async () => {
  feedEn = await cardT('en');
  feedPseudo = await cardT('pseudo');
});

function feedT(locale: 'en' | 'pseudo'): TFunction {
  const t = locale === 'en' ? feedEn : feedPseudo;
  if (t === undefined) {
    throw new Error('the catalog is not loaded');
  }
  return t;
}

function drawn<T>(value: T | null, name: string): T {
  if (value === null) {
    throw new Error(`${name} has no canvas`);
  }
  return value;
}

function namesOf<K extends string>(record: Readonly<Record<K, unknown>>): K[] {
  return Object.keys(record) as K[]; // the keys of a fixture record are its own names
}

function headlineModel(name: keyof typeof HEADLINE_FIXTURES): HeadlineModel | null {
  const F = HEADLINE_FIXTURES;
  const t = feedT('en');
  switch (name) {
    case 'spotlightTitle':
      return buildSpotlightTitleModel(F[name], t, FIXTURE_CTX);
    case 'paidTitle':
      return buildPaidTitleModel(F[name], t, FIXTURE_CTX);
    case 'newFiling':
    case 'newFilingLongOffice':
      return buildNewFilingModel(F[name], t, FIXTURE_CTX);
    case 'story':
    case 'storyWithFacts':
      return buildStoryModel(F[name], t, FIXTURE_CTX);
    case 'setLocation':
      return buildSetLocationModel(t);
    case 'confirmDistricts':
      return buildConfirmDistrictsModel(t);
    default:
      return assertNever(name);
  }
}

function kindThumbModel(name: keyof typeof KIND_THUMBNAIL_FIXTURES): ThumbModel | null {
  const K = KIND_THUMBNAIL_FIXTURES;
  const t = feedT('en');
  switch (name) {
    case 'poster':
      return buildPosterThumb(K.poster, t, FIXTURE_CTX);
    case 'deadline':
      return buildDeadlineThumb(K.deadline, t, FIXTURE_CTX);
    case 'titlePage':
      return buildTitleThumb(K.titlePage, t, FIXTURE_CTX);
    case 'statement':
      return buildStatementThumb(K.statement, t, FIXTURE_CTX);
    case 'storyStatement':
      return buildStoryThumb(K.storyStatement, t, FIXTURE_CTX);
    default:
      return assertNever(name);
  }
}

/** Every feed and share fixture: its models are built when it is drawn, once the catalogs are loaded. */
const FEED_AND_SHARE_FIXTURES: readonly FeedShareFixture[] = [
  ...namesOf(FEED_RUN_AGAINST_FIXTURES).map((name): FeedShareFixture => {
    const fixture = FEED_RUN_AGAINST_FIXTURES[name];
    return {
      template: 'run-against',
      name: `run-against.${name}`,
      themes: BOTH_THEMES,
      size: CARD_SIZE,
      element: (colors) => {
        const t = feedT(fixture.drawLocale);
        const page: CanvasPage = {
          key: fixture.data.office.id,
          officeId: fixture.data.office.id,
          template: 'run_against',
          model: buildRunAgainstModel(fixture.data, t, FIXTURE_CTX, {
            stickerAllowed: fixture.stickerAllowed,
            photoHrefFor: fixture.photo ? photoDataUri : () => null,
          }),
          alt: altText(fixture.data, t, FIXTURE_CTX),
        };
        return createElement(CardCanvas, { page, colors, width: CARD_SIZE.width });
      },
    };
  }),
  ...namesOf(POSTER_FIXTURES).map((name): FeedShareFixture => {
    const fixture = POSTER_FIXTURES[name];
    return {
      template: 'poster',
      name: `poster.${name}`,
      themes: BOTH_THEMES,
      size: CARD_SIZE,
      element: (colors) => {
        const model =
          fixture.kind === 'sleeper_win'
            ? buildSleeperModel(fixture.data, feedT('en'), FIXTURE_CTX)
            : buildResultsModel(fixture.data, feedT('en'), FIXTURE_CTX);
        return createElement(PosterCanvas, { model, colors, width: CARD_SIZE.width });
      },
    };
  }),
  ...namesOf(DEADLINE_FIXTURES).map((name): FeedShareFixture => ({
    template: 'deadline',
    name: `deadline.${name}`,
    themes: BOTH_THEMES,
    size: CARD_SIZE,
    element: (colors) =>
      createElement(DeadlineCanvas, {
        model: drawn(buildDeadlineModel(DEADLINE_FIXTURES[name], feedT('en'), FIXTURE_CTX), name),
        colors,
        width: CARD_SIZE.width,
      }),
  })),
  ...namesOf(HEADLINE_FIXTURES).map((name): FeedShareFixture => ({
    template: 'headline',
    name: `headline.${name}`,
    themes: BOTH_THEMES,
    size: CARD_SIZE,
    element: (colors) =>
      createElement(HeadlineCanvas, {
        model: drawn(headlineModel(name), name),
        colors,
        width: CARD_SIZE.width,
      }),
  })),
  ...namesOf(KIND_THUMBNAIL_FIXTURES).map((name): FeedShareFixture => ({
    template: `thumbnail.${name}`,
    name: `thumbnail.${name}`,
    themes: BOTH_THEMES,
    size: CARD_SIZE,
    element: (colors) =>
      createElement(KindThumbnailCanvas, {
        model: drawn(kindThumbModel(name), name),
        colors,
        width: CARD_SIZE.width,
      }),
  })),
  ...namesOf(SHARE_FIXTURES).map((name): FeedShareFixture => ({
    template: 'share',
    name: `share.${name}`,
    // The short-link fixture is drawn in the light theme only, as its golden is.
    themes: name === 'share' ? BOTH_THEMES : ['light'],
    size: SHARE_SIZE,
    element: (colors) =>
      createElement(ShareCanvas, {
        model: buildShareModel(SHARE_FIXTURES[name].data, feedT('en'), FIXTURE_CTX, {
          photoDataUri: null,
          link: SHARE_FIXTURES[name].link,
          brand: { displayName: BRAND.displayName, slug: BRAND.slug },
        }),
        colors,
        width: SHARE_SIZE.width,
      }),
  })),
];

describe('renderCardPng', () => {
  it('fonts are the committed files', () => {
    const lines = readFileSync(join(FONT_DIR, 'SHA256SUMS'), 'utf8').trim().split('\n');
    const present = new Set(readdirSync(FONT_DIR));
    const listed: string[] = [];
    for (const line of lines) {
      const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
      expect(match, line).not.toBeNull();
      const [, sum, name] = match ?? [];
      if (sum === undefined || name === undefined) {
        throw new Error(`unreadable line in SHA256SUMS: ${line}`);
      }
      expect(present.has(name), name).toBe(true);
      expect(sha256(readFileSync(join(FONT_DIR, name))), name).toBe(sum);
      listed.push(name);
    }
    expect([...listed].sort()).toEqual([...FONT_FILES, LICENCE].sort());
    // Nothing in the folder is a font that SHA256SUMS does not list.
    expect([...present].filter((name) => /\.(ttf|woff2|otf)$/.test(name)).sort()).toEqual(
      [...FONT_FILES].sort(),
    );

    expect(() => {
      assertFontFiles(FONT_DIR);
    }).not.toThrow();

    const changed = fontDirCopy();
    const medium = join(changed, 'PlusJakartaSans-SemiBold.ttf');
    const bytes = readFileSync(medium);
    bytes[bytes.length >> 1] = (bytes[bytes.length >> 1] ?? 0) ^ 0xff;
    writeFileSync(medium, bytes);
    expect(() => {
      assertFontFiles(changed);
    }).toThrow(/PlusJakartaSans-SemiBold\.ttf/);

    const missing = fontDirCopy();
    rmSync(join(missing, 'PlusJakartaSans-ExtraBold.ttf'));
    expect(() => {
      assertFontFiles(missing);
    }).toThrow(/PlusJakartaSans-ExtraBold\.ttf/);
  });

  it('no glyph of a canvas face carries the overlap flag', () => {
    const ttfFiles = FONT_FILES.filter((name) => name.endsWith('.ttf'));
    expect(ttfFiles).toHaveLength(4);
    for (const name of ttfFiles) {
      expect(glyphsWithOverlapFlag(readFileSync(join(FONT_DIR, name))), name).toEqual([]);
    }
  });

  it('renders an svg element to a PNG of the requested size', async () => {
    const png = await renderCardPng(card([fixtureText(600)]), OPTIONS);
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(ihdrSize(png)).toEqual({ width: 540, height: 675 });
  });

  it('adds the namespace resvg needs', async () => {
    const element = card([fixtureText(600)]);
    expect(element.props).not.toHaveProperty('xmlns');
    const withoutProp = await renderCardPng(element, OPTIONS);
    expect(ihdrSize(withoutProp)).toEqual({ width: 540, height: 675 });

    // A root that already names the namespace is not given a second xmlns attribute.
    const withProp = await renderCardPng(
      card([fixtureText(600)], { xmlns: 'http://www.w3.org/2000/svg' }),
      OPTIONS,
    );
    expect(sameBytes(withProp, withoutProp)).toBe(true);
  });

  it('draws the text with the committed faces', async () => {
    const medium = await renderCardPng(card([fixtureText(600)]), OPTIONS);
    const blank = await renderCardPng(card([]), OPTIONS);
    const regular = await renderCardPng(card([fixtureText(400)]), OPTIONS);
    const bold = await renderCardPng(card([fixtureText(700)]), OPTIONS);
    const extraBold = await renderCardPng(card([fixtureText(800)]), OPTIONS);
    expect(sameBytes(medium, blank)).toBe(false);
    expect(sameBytes(medium, regular)).toBe(false);
    expect(sameBytes(medium, bold)).toBe(false);
    expect(sameBytes(bold, extraBold)).toBe(false);
  });

  it('draws a line of the primitive without pair kerning, as wide as its advances', async () => {
    const line = {
      key: 'line',
      x: 66,
      y: 400,
      ...fontAttrs('medium'),
      fontSize: 92,
      fill: '#151515',
      children: 'Tax Year',
    };
    const unkerned = await inkRight(
      await renderCardPng(card([createElement(Text, line)]), OPTIONS),
    );
    const kerned = await inkRight(
      await renderCardPng(card([createElement('text', line)]), OPTIONS),
    );
    // The canvas is drawn at half size. The font kerns the pairs of these words by 160 units in all.
    const measured = (line.x + measureText(line.children, { face: 'medium', size: 92 })) / 2;
    expect(Math.abs(unkerned - measured)).toBeLessThanOrEqual(2);
    expect(unkerned - kerned).toBeGreaterThanOrEqual(5);
  });

  it('never draws with a font of the machine', async () => {
    // With system fonts off, a family that is not a committed face falls back to the committed
    // faces, so each of these renders the same bytes. A machine that has any of these families
    // installed draws it differently once system fonts are loaded.
    const systemFamilies = [
      'Helvetica',
      'Times',
      'Courier',
      'Arial',
      'Times New Roman',
      'DejaVu Sans',
      'Liberation Serif',
      'serif',
      'monospace',
    ];
    const renders = await Promise.all(
      systemFamilies.map((family) => renderCardPng(card([fixtureText(400, family)]), OPTIONS)),
    );
    const blank = await renderCardPng(card([]), OPTIONS);
    const [first] = renders;
    if (first === undefined) {
      throw new Error('nothing was rendered');
    }
    expect(sameBytes(first, blank)).toBe(false);
    for (const [index, render] of renders.entries()) {
      expect(sameBytes(render, first), systemFamilies[index]).toBe(true);
    }
  });

  it('refuses a size that does not match the view box', async () => {
    await expect(
      renderCardPng(card([fixtureText(600)]), { ...OPTIONS, height: 700 }),
    ).rejects.toBeInstanceOf(CardRenderSizeError);
  });

  describe('no external fetch, no WebP', () => {
    const image = (href: string): ReactElement =>
      createElement('image', { key: 'image', x: 0, y: 0, width: 1080, height: 1350, href });
    const hostile: { label: string; child: ReactElement; names: RegExp }[] = [
      { label: 'an https image', child: image('https://example.test/a.jpg'), names: /<image>/ },
      { label: 'a WebP image', child: image('data:image/webp;base64,AAAA'), names: /<image>/ },
      { label: 'an SVG image', child: image('data:image/svg+xml;base64,AAAA'), names: /<image>/ },
      { label: 'use', child: createElement('use', { key: 'use' }), names: /<use>/ },
      { label: 'style', child: createElement('style', { key: 'style' }), names: /<style>/ },
      { label: 'filter', child: createElement('filter', { key: 'filter' }), names: /<filter>/ },
      { label: 'mask', child: createElement('mask', { key: 'mask' }), names: /<mask>/ },
      {
        label: 'foreignObject',
        child: createElement('foreignObject', { key: 'foreignObject' }),
        names: /<foreignObject>/,
      },
      { label: 'pattern', child: createElement('pattern', { key: 'pattern' }), names: /<pattern>/ },
      { label: 'script', child: createElement('script', { key: 'script' }), names: /<script>/ },
      {
        label: 'a link',
        child: createElement('a', { key: 'a', href: 'https://example.test/' }),
        names: /<a>/,
      },
    ];

    for (const { label, child, names } of hostile) {
      it(`refuses ${label}`, async () => {
        const rendering = renderCardPng(card([child]), OPTIONS);
        await expect(rendering).rejects.toBeInstanceOf(CardMarkupError);
        await expect(rendering).rejects.toThrow(names);
      });
    }

    it('refuses an image given through xlink:href', async () => {
      const child = createElement('image', {
        key: 'image',
        width: 10,
        height: 10,
        xlinkHref: 'https://example.test/a.jpg',
      });
      await expect(renderCardPng(card([child]), OPTIONS)).rejects.toThrow(/xlink:href/);
    });

    it('draws a JPEG data URI', async () => {
      const png = await renderCardPng(card([image(`data:image/jpeg;base64,${JPEG_1X1}`)]), OPTIONS);
      expect(ihdrSize(png)).toEqual({ width: 540, height: 675 });
      const blank = await renderCardPng(card([]), OPTIONS);
      expect(sameBytes(png, blank)).toBe(false);
    });
  });

  it('refuses a root that is not svg', async () => {
    const root = createElement(
      'g',
      null,
      createElement('rect', { width: 1080, height: 1350, fill: '#f4f1ea' }),
    );
    const rendering = renderCardPng(root, OPTIONS);
    await expect(rendering).rejects.toBeInstanceOf(CardMarkupError);
    await expect(rendering).rejects.toThrow('the root element is not svg');
  });
});

function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('hello card', () => {
  it('hello card markup matches its golden SVG', () => {
    const markup = renderToStaticMarkup(helloElement());
    expect(markup).toBe(goldenText('hello.light.svg', markup));
  });

  it('hello card matches its golden image', async () => {
    const png = await renderCardPng(helloElement(), { width: 540, height: 675, fontDir: FONT_DIR });
    expect(ihdrSize(png)).toEqual({ width: 540, height: 675 });
    const golden = goldenBytes('hello.light.png', png);
    expect(await pixelDiffRatio(png, golden)).toBeLessThanOrEqual(0.01);
  });

  it('hello card renders the same bytes twice', async () => {
    const options = { width: 540, height: 675, fontDir: FONT_DIR };
    const first = await renderCardPng(helloElement(), options);
    const second = await renderCardPng(helloElement(), options);
    expect(sameBytes(first, second)).toBe(true);
  });

  it('hello card uses the four faces and nothing else', () => {
    const markup = renderToStaticMarkup(helloElement());
    const faces = new Set(
      scanTags(markup)
        .filter((tag) => tag.name === 'text')
        .map(
          (tag) =>
            `${tag.attributes.get('font-family') ?? ''} ${tag.attributes.get('font-weight') ?? ''}`,
        ),
    );
    expect([...faces].sort()).toEqual([
      'Plus Jakarta Sans 400',
      'Plus Jakarta Sans 600',
      'Plus Jakarta Sans 700',
      'Plus Jakarta Sans 800',
    ]);
    expect(markup).toContain('font-family="Plus Jakarta Sans" font-weight="400"');
    expect(markup).toContain('font-family="Plus Jakarta Sans" font-weight="600"');
    expect(markup).toContain('font-family="Plus Jakarta Sans" font-weight="700"');
    expect(markup).toContain('font-family="Plus Jakarta Sans" font-weight="800"');
    for (const forbidden of ['Inter', 'font-feature-settings', 'font-variant', 'tnum']) {
      expect(markup, forbidden).not.toContain(forbidden);
    }
  });

  it('hello card holds no sentinel color', () => {
    // The light surface is white, which is also the paper sentinel of the drawings, so the card is
    // drawn here with a surface no sentinel equals: then any sentinel in the markup is a leak.
    const colors: CanvasColors = { ...LIGHT, surface: '#FEFEFE' };
    const markup = renderToStaticMarkup(
      createElement(HelloCard, { colors, photoHref: photoDataUri() }),
    ).toUpperCase();
    for (const sentinel of ['#111111', '#FFFFFF', '#7A7A7A', '#D93A1E']) {
      expect(markup, sentinel).not.toContain(sentinel);
    }
  });

  it('hello card is level and untracked', () => {
    const markup = renderToStaticMarkup(helloElement());
    expect(markup).not.toContain('letter-spacing');
    expect(markup).not.toContain('rotate(');
  });

  it('hello card holds three linear gradients and one radial, each under an id of its own', () => {
    const markup = renderToStaticMarkup(helloElement());
    const { linear, radial } = gradientIds(markup);
    expect(linear).toHaveLength(3);
    expect(radial).toHaveLength(1);
    expect(new Set([...linear, ...radial]).size).toBe(4);
    for (const id of [...linear, ...radial]) {
      expect(countOf(markup, `url(#${id})`), id).toBeGreaterThanOrEqual(1);
    }
    // The glow fades from its peak to nothing in the one color.
    const stops = scanTags(markup).filter((tag) => tag.attributes.has('stop-opacity'));
    expect(stops.map((tag) => Object.fromEntries(tag.attributes))).toEqual([
      { offset: '0', 'stop-color': LIGHT.highlight, 'stop-opacity': '0.9' },
      { offset: '1', 'stop-color': LIGHT.highlight, 'stop-opacity': '0' },
    ]);
  });

  it("hello card's ring arc is a path with round ends, never a dash pattern", () => {
    const markup = renderToStaticMarkup(helloElement());
    expect(markup).not.toContain('stroke-dasharray');
    expect(markup).not.toContain('stroke-dashoffset');
    const arcs = scanTags(markup).filter((tag) => tag.attributes.has('stroke-linecap'));
    expect(arcs).toHaveLength(1);
    const [arc] = arcs;
    expect(arc?.name).toBe('path');
    expect(arc?.attributes.get('stroke-linecap')).toBe('round');
    expect(arc?.attributes.get('fill')).toBe('none');
    expect(arc?.attributes.get('stroke')).toMatch(/^url\(#cv[A-Za-z0-9]+r\)$/);
    expect(arc?.attributes.get('stroke-width')).toBe('34');
    // Twelve days of thirty, from twelve o'clock, clockwise: under half the circle.
    expect(arc?.attributes.get('d')).toMatch(/^M176 1081A93 93 0 0 1 [\d.]+ [\d.]+$/);
    // The track under it is a whole circle in the track color.
    const track = scanTags(markup).find(
      (tag) => tag.name === 'circle' && tag.attributes.get('stroke') === LIGHT.track,
    );
    expect(track?.attributes.get('stroke-width')).toBe('34');
  });
});

describe('plain canvas markup', () => {
  type CardFixture = {
    name: string;
    /** The fixture's markup, drawn once the glyph check is on and the catalog is loaded. */
    markup: () => string;
    colors: CanvasColors;
    /** The spike card: it alone is admitted a clip path. */
    spike: boolean;
  };

  let tEn: TFunction | undefined;

  beforeAll(async () => {
    setStrictGlyphs(true);
    tEn = await cardT('en');
  });

  function english(): TFunction {
    if (tEn === undefined) {
      throw new Error('the catalog is not loaded');
    }
    return tEn;
  }

  /** The run-against canvas of a fixture, drawn as its golden test draws it. */
  function runAgainstMarkup(name: keyof typeof RUN_AGAINST_FIXTURES): string {
    const data = RUN_AGAINST_FIXTURES[name];
    const t = english();
    const page = {
      key: data.office.id,
      officeId: data.office.id,
      template: 'run_against' as const,
      model: buildRunAgainstModel(data, t, FIXTURE_CTX, NO_PHOTO_OPTIONS),
      alt: altText(data, t, FIXTURE_CTX),
    };
    return renderToStaticMarkup(createElement(CardCanvas, { page, colors: LIGHT, width: 540 }));
  }

  const CARD_FIXTURES: CardFixture[] = [
    {
      name: 'hello',
      markup: () => renderToStaticMarkup(helloElement()),
      colors: LIGHT,
      spike: true,
    },
    ...(Object.keys(RUN_AGAINST_FIXTURES) as (keyof typeof RUN_AGAINST_FIXTURES)[]).map(
      (name): CardFixture => ({
        name: `run-against ${name}`,
        markup: () => runAgainstMarkup(name),
        colors: LIGHT,
        spike: false,
      }),
    ),
    ...FEED_AND_SHARE_FIXTURES.map((fixture): CardFixture => ({
      name: fixture.name,
      markup: () => renderToStaticMarkup(fixture.element(LIGHT)),
      colors: LIGHT,
      spike: false,
    })),
  ];

  /** The problems of one rule of the plain-canvas scan. */
  function problemsOf(
    fixture: CardFixture,
    rule: 'element' | 'attribute' | 'gradient' | 'paint',
  ): string[] {
    return plainCanvasProblems(fixture.markup(), fixture.colors, fixture.spike).filter((problem) =>
      problem.startsWith(`${rule}: `),
    );
  }

  it('covers the hello card, the twelve office fixtures and every feed and share fixture', () => {
    expect(CARD_FIXTURES.slice(0, 13).map((fixture) => fixture.name)).toEqual([
      'hello',
      'run-against known',
      'run-against allUnknown',
      'run-against datesNotKnown',
      'run-against lowConfidence',
      'run-against longTitle',
      'run-against titleNotDrawable',
      'run-against runForNoHolder',
      'run-against runForLongTitle',
      'run-against runForNoIssue',
      'run-against runForTitleNotDrawable',
      'run-against runForAmpersand',
      'run-against openSeatKeepsIssueKicker',
    ]);
    // Fourteen feed canvases, seven posters, five deadlines, eight headline cards, five thumbnails
    // of the other kinds and two share images.
    expect(CARD_FIXTURES.slice(13).map((fixture) => fixture.name)).toEqual(
      FEED_AND_SHARE_FIXTURES.map((fixture) => fixture.name),
    );
    expect(FEED_AND_SHARE_FIXTURES).toHaveLength(41);
  });

  for (const fixture of CARD_FIXTURES) {
    it(`the ${fixture.name} fixture uses only the plain canvas elements`, () => {
      expect(problemsOf(fixture, 'element')).toEqual([]);
    });

    it(`the ${fixture.name} fixture carries no forbidden attribute`, () => {
      expect(problemsOf(fixture, 'attribute')).toEqual([]);
    });

    it(`the ${fixture.name} fixture paints only with its canvas colors`, () => {
      expect(problemsOf(fixture, 'paint')).toEqual([]);
    });

    it(`the ${fixture.name} fixture declares each gradient in user space under its own id`, () => {
      expect(problemsOf(fixture, 'gradient')).toEqual([]);
    });

    it(`the ${fixture.name} fixture draws no line and no rule`, () => {
      expect(ruleProblems(fixture.markup())).toEqual([]);
    });

    it(`the ${fixture.name} fixture writes every line of text without pair kerning`, () => {
      const lines = scanTags(fixture.markup()).filter((tag) => tag.name === 'text');
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.map((line) => line.attributes.get('kerning'))).toEqual(lines.map(() => '0'));
    });
  }

  it('a canvas with a wash tile and a drawing declares two linear gradients with different ids', () => {
    for (const name of Object.keys(RUN_AGAINST_FIXTURES) as (keyof typeof RUN_AGAINST_FIXTURES)[]) {
      const { linear, radial } = gradientIds(runAgainstMarkup(name));
      expect(linear, name).toHaveLength(2);
      expect(new Set(linear).size, name).toBe(2);
      expect(radial, name).toEqual([]);
    }
  });

  it('the gradient ids of two canvases on one page differ', () => {
    const t = english();
    const pageOf = (name: keyof typeof RUN_AGAINST_FIXTURES) => {
      const data = RUN_AGAINST_FIXTURES[name];
      return {
        key: name,
        officeId: data.office.id,
        template: 'run_against' as const,
        model: buildRunAgainstModel(data, t, FIXTURE_CTX, NO_PHOTO_OPTIONS),
        alt: altText(data, t, FIXTURE_CTX),
      };
    };
    const page = renderToStaticMarkup(
      createElement(
        Fragment,
        null,
        createElement(CardCanvas, { page: pageOf('known'), colors: LIGHT, width: 540 }),
        createElement(CardCanvas, { page: pageOf('known'), colors: LIGHT, width: 540 }),
        createElement(HelloCard, { colors: LIGHT, photoHref: photoDataUri() }),
      ),
    );
    const { linear, radial } = gradientIds(page);
    expect(linear).toHaveLength(7);
    expect(radial).toHaveLength(1);
    expect(new Set([...linear, ...radial]).size).toBe(8);
    // Every reference names a gradient the page declares.
    const declared = new Set([...linear, ...radial]);
    const referenced = [...page.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1] ?? '');
    const clip = scanTags(page)
      .filter((tag) => tag.name === 'clipPath')
      .map((tag) => tag.attributes.get('id') ?? '');
    expect(clip).toHaveLength(1);
    for (const id of referenced) {
      expect(declared.has(id) || clip.includes(id), id).toBe(true);
    }
  });

  it('the scan names each break of the rules', () => {
    const markup =
      '<svg viewBox="0 0 10 10"><mask></mask><rect style="x" clip-path="url(#a)" fill="#123456"></rect></svg>';
    expect(plainCanvasProblems(markup, LIGHT, false)).toEqual([
      'element: <mask>',
      'attribute: <rect> style',
      'attribute: <rect> clip-path',
      'paint: <rect> fill=#123456',
    ]);
    expect(plainCanvasProblems('', LIGHT, false)).toEqual([
      'element: the markup has no element',
      'paint: the markup paints nothing',
    ]);
  });

  it('the scan names a gradient that is not a canvas gradient', () => {
    const stops = `<stop offset="0" stop-color="${LIGHT.artStart}"></stop>`;
    const canvas = (defs: string, fill: string): string =>
      `<svg viewBox="0 0 10 10"><defs>${defs}</defs><rect fill="${fill}"></rect></svg>`;
    const good = `<linearGradient id="a" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="1">${stops}</linearGradient>`;
    expect(plainCanvasProblems(canvas(good, 'url(#a)'), LIGHT, false)).toEqual([]);
    // A reference to a gradient the canvas does not declare.
    expect(plainCanvasProblems(canvas(good, 'url(#b)'), LIGHT, false)).toEqual([
      'paint: <rect> fill=url(#b)',
    ]);
    // Two gradients under one id, and a gradient in the units of its box.
    expect(plainCanvasProblems(canvas(good + good, 'url(#a)'), LIGHT, false)).toEqual([
      'gradient: <linearGradient> id "a" is missing or declared twice',
    ]);
    const boxed = good.replace(' gradientUnits="userSpaceOnUse"', '');
    expect(plainCanvasProblems(canvas(boxed, 'url(#a)'), LIGHT, false)).toEqual([
      'gradient: <linearGradient> a is not in user space',
    ]);
    // An alpha outside a glow, a second glow, a dash pattern and a line end that is not round.
    const faded = good.replace('<stop ', '<stop stop-opacity="0.5" ');
    expect(plainCanvasProblems(canvas(faded, 'url(#a)'), LIGHT, false)).toEqual([
      'attribute: <stop> stop-opacity outside a glow',
    ]);
    const glow = (id: string): string =>
      `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1"><stop offset="0" stop-color="${LIGHT.highlight}" stop-opacity="0.9"></stop></radialGradient>`;
    expect(plainCanvasProblems(canvas(glow('a'), 'url(#a)'), LIGHT, false)).toEqual([]);
    expect(plainCanvasProblems(canvas(glow('a') + glow('b'), 'url(#a)'), LIGHT, false)).toEqual([
      'gradient: 2 radial gradients; a canvas has one at most',
    ]);
    expect(
      plainCanvasProblems(
        `<svg viewBox="0 0 10 10"><path d="M0 0h1" fill="none" stroke="${LIGHT.text}" stroke-dasharray="1 2" stroke-linecap="butt"></path></svg>`,
        LIGHT,
        false,
      ),
    ).toEqual(['attribute: <path> stroke-dasharray', 'attribute: <path> stroke-linecap=butt']);
  });

  it('the rule scan names a line, and a rectangle thin enough to be a rule', () => {
    expect(
      ruleProblems(
        '<svg><line x1="0" y1="0" x2="1" y2="1"></line><rect x="66" y="946" width="948" height="4" fill="#111433"></rect><rect x="66" y="936" width="462" height="240" fill="#E6EBFF"></rect><rect x="1" y="1" width="3" height="300" fill="none"></rect></svg>',
      ),
    ).toEqual(['<line>', '<rect> 948 by 4']);
  });
});

describe('renderer guards', () => {
  const GUARD_OPTIONS = { width: 10, height: 10, fontDir: FONT_DIR };

  function root(child: ReactElement): ReactElement {
    return createElement('svg', { width: 10, height: 10, viewBox: '0 0 10 10' }, child);
  }

  function image(href: string): ReactElement {
    return createElement('image', { key: 'image', x: 0, y: 0, width: 10, height: 10, href });
  }

  const hostile: { label: string; child: ReactElement; names: RegExp }[] = [
    {
      label: 'an image from an https URL',
      child: image('https://media.example.test/a.jpg'),
      names: /<image>/,
    },
    {
      label: 'a WebP data URI image',
      child: image('data:image/webp;base64,AAAA'),
      names: /<image>/,
    },
    { label: 'a PNG data URI image', child: image('data:image/png;base64,AAAA'), names: /<image>/ },
    { label: 'use', child: createElement('use', { key: 'use' }), names: /<use>/ },
    { label: 'style', child: createElement('style', { key: 'style' }), names: /<style>/ },
    { label: 'filter', child: createElement('filter', { key: 'filter' }), names: /<filter>/ },
    { label: 'mask', child: createElement('mask', { key: 'mask' }), names: /<mask>/ },
    {
      label: 'foreignObject',
      child: createElement('foreignObject', { key: 'foreignObject' }),
      names: /<foreignObject>/,
    },
    { label: 'pattern', child: createElement('pattern', { key: 'pattern' }), names: /<pattern>/ },
    { label: 'script', child: createElement('script', { key: 'script' }), names: /<script>/ },
    {
      label: 'a link with an href',
      child: createElement('a', { key: 'a', href: 'https://media.example.test/' }),
      names: /<a> has a href/,
    },
    {
      label: 'a rect with an xlink:href',
      child: createElement('rect', {
        key: 'rect',
        width: 10,
        height: 10,
        fill: '#000000',
        xlinkHref: 'https://media.example.test/a.jpg',
      }),
      names: /<rect> has a xlink:href/,
    },
    {
      label: 'a namespace-prefixed style',
      child: createElement('svg:style', { key: 'svg:style' }),
      names: /<svg:style>/,
    },
    {
      label: 'a namespace-prefixed filter',
      child: createElement('svg:filter', { key: 'svg:filter' }),
      names: /<svg:filter>/,
    },
    {
      label: 'a namespace-prefixed foreignObject',
      child: createElement('svg:foreignObject', { key: 'svg:foreignObject' }),
      names: /<svg:foreignObject>/,
    },
  ];

  for (const { label, child, names } of hostile) {
    it(`refuses ${label} and names it`, async () => {
      const rendering = renderCardPng(root(child), GUARD_OPTIONS);
      await expect(rendering).rejects.toBeInstanceOf(CardMarkupError);
      await expect(rendering).rejects.toThrow(names);
    });
  }

  it('renders a rect and an image whose href is a JPEG data URI', async () => {
    const jpeg = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#000000' },
    })
      .jpeg()
      .toBuffer();
    const element = createElement(
      'svg',
      { width: 10, height: 10, viewBox: '0 0 10 10' },
      createElement('rect', { key: 'rect', x: 0, y: 0, width: 10, height: 10, fill: '#ffffff' }),
      image(`data:image/jpeg;base64,${jpeg.toString('base64')}`),
    );
    const png = await renderCardPng(element, GUARD_OPTIONS);
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(ihdrSize(png)).toEqual({ width: 10, height: 10 });
  });
});

describe('every card template renders', () => {
  /** The templates the feed and the share image draw: four canvases, the thumbnails of the five other kinds, and the share image. */
  const TEMPLATES = [
    'run-against',
    'poster',
    'deadline',
    'headline',
    'thumbnail.poster',
    'thumbnail.deadline',
    'thumbnail.titlePage',
    'thumbnail.statement',
    'thumbnail.storyStatement',
    'share',
  ];
  const RENDER_TIMEOUT_MS = 120_000;

  it('every template has a fixture', () => {
    for (const template of TEMPLATES) {
      expect(
        FEED_AND_SHARE_FIXTURES.filter((fixture) => fixture.template === template).length,
        template,
      ).toBeGreaterThan(0);
    }
    expect(new Set(FEED_AND_SHARE_FIXTURES.map((fixture) => fixture.template))).toEqual(
      new Set(TEMPLATES),
    );
  });

  for (const template of TEMPLATES) {
    it(
      `every ${template} fixture renders to its golden PNG`,
      async () => {
        const own = FEED_AND_SHARE_FIXTURES.filter((fixture) => fixture.template === template);
        expect(own.length).toBeGreaterThan(0);
        for (const fixture of own) {
          for (const theme of fixture.themes) {
            const png = await renderCardPng(fixture.element(CARD_COLORS[theme]), {
              ...fixture.size,
              fontDir: FONT_DIR,
            });
            expect(ihdrSize(png), `${fixture.name} ${theme}`).toEqual(fixture.size);
            // Read, never written: the golden tests own these files.
            const golden = new Uint8Array(
              readFileSync(join(GOLDEN_DIR, `${fixture.name}.${theme}.png`)),
            );
            expect(
              await pixelDiffRatio(png, golden),
              `${fixture.name} ${theme}`,
            ).toBeLessThanOrEqual(0.01);
          }
        }
      },
      RENDER_TIMEOUT_MS,
    );
  }
});

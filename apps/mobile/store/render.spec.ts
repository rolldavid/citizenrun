// DS-store-assets: renders the store art. Each piece is an HTML composition drawn in its own
// browser context at the store's exact size, checked, and written as a PNG with no alpha channel:
//
//   pnpm --filter @citizenrun/mobile exec playwright test -c playwright.store.config.ts
//
// Nothing is fetched: this file serves every page, font and capture from the repository.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { MARK } from '@citizenrun/cards';
import {
  FONT_CSS,
  FONT_FILES,
  SOURCE_CREDITS,
  brandVariant,
  color,
  gutter,
  rule,
  space,
  typeRoles,
} from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

import { storeText } from '../src/lib/view-models/__fixtures__/store-names.ts';

import { CAPTURE_SIZES, STORE_SHOTS, captureFileName } from './shots.ts';
import type { StoreShot, StoreTheme } from './shots.ts';
import { govSourceUrls, loadStoreCopy, renderStoreCopy } from './src/copy.ts';
import { storeCss } from './src/css.ts';
import {
  FEATURE_CARD,
  FEATURE_GLOW,
  FEATURE_MARGIN,
  FEATURE_MARK_GAP,
  FEATURE_MARK_SIZE,
  FEATURE_WORDMARK_CAP,
  featureGraphicHtml,
} from './src/feature-graphic.ts';
import { CAPTURE_TRIM, frameHtml } from './src/frame.ts';
import { ICON_MARK_SHARE, iconHtml } from './src/icon.ts';
import { decodePng, readPngSize, stripAlpha } from './src/png.ts';
import { SHOT_SETS, STORE_SIZES } from './src/sizes.ts';
import type { ShotSet, StoreArt } from './src/sizes.ts';
import { markSvg, wordmarkSvg } from './src/wordmark.ts';

const STORE = import.meta.dirname;
const REPOSITORY = path.join(STORE, '..', '..', '..');
const FONTS = path.join(REPOSITORY, 'packages', 'cards', 'assets', 'fonts');
const CAPTURES = path.join(STORE, 'captures');
const APP_ICON = path.join(STORE, '..', 'assets', 'images', 'icon.png');
const CANVAS_GOLDEN = path.join(
  REPOSITORY,
  'packages',
  'cards',
  'src',
  '__golden__',
  'run-against.known.light.svg',
);

/** The origin every page is served from, so its font and capture addresses resolve. */
const ORIGIN = 'http://store.local';
const FONT_PATH = '/fonts';
const CAPTURE_PATH = '/captures';
const FONT_FAMILY = FONT_CSS.bold.family;
const RGB = 2;
const THEMES = ['light', 'dark'] as const satisfies readonly StoreTheme[];

const CSS = storeCss(FONT_PATH);
const COPY = renderStoreCopy(loadStoreCopy('en'), {
  appName: brandVariant('production').displayName,
  govSources: govSourceUrls(SOURCE_CREDITS),
});

/** Every file this run wrote, as paths from the store folder. */
const written: string[] = [];
/** How each frame's title line measured, before its screenshot was taken. */
const titles: { file: string; scrollWidth: number; clientWidth: number; height: number }[] = [];

test.describe.configure({ mode: 'serial', timeout: 300_000 });

/** A page in a context of its own, at the artwork's viewport, scale and color scheme. */
async function openArt(
  browser: Browser,
  art: StoreArt,
  colorScheme: StoreTheme,
  html: string,
): Promise<Page> {
  const size = STORE_SIZES[art];
  const context = await browser.newContext({
    viewport: size.viewport,
    deviceScaleFactor: size.scale,
    colorScheme,
    reducedMotion: 'reduce',
    locale: 'en-US',
  });
  const page = await context.newPage();
  const fontFiles = new Set(Object.values(FONT_FILES).map((name) => `${name}.woff2`));
  const captureFiles = new Set(
    STORE_SHOTS.flatMap((shot) =>
      THEMES.flatMap((theme) =>
        (['ios', 'android'] as const).map((platform) => captureFileName(shot, platform, theme)),
      ),
    ),
  );
  await page.route(`${ORIGIN}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const name = path.posix.basename(pathname);
    if (pathname === '/art') {
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    } else if (pathname === `${FONT_PATH}/${name}` && fontFiles.has(name)) {
      await route.fulfill({
        contentType: 'font/woff2',
        body: readFileSync(path.join(FONTS, name)),
      });
    } else if (pathname === `${CAPTURE_PATH}/${name}` && captureFiles.has(name)) {
      await route.fulfill({
        contentType: 'image/png',
        body: readFileSync(path.join(CAPTURES, name)),
      });
    } else {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto(`${ORIGIN}/art`);
  return page;
}

/**
 * Loads the product's face at each weight and waits for the page's fonts. A face that did not
 * load would leave the fallback on the page, so each must report loaded.
 */
async function fontsLoaded(page: Page, weights: readonly number[]): Promise<void> {
  const statuses = await page.evaluate(
    async ({ family, wanted }) => {
      await Promise.all(
        wanted.map((weight) => document.fonts.load(`${String(weight)} 16px "${family}"`)),
      );
      await document.fonts.ready;
      return [...document.fonts]
        .filter((face) => face.family.replaceAll('"', '') === family)
        .map((face) => ({ weight: Number(face.weight), status: face.status }));
    },
    { family: FONT_FAMILY, wanted: [...weights] },
  );
  for (const weight of weights) {
    expect(statuses, `weight ${String(weight)}`).toContainEqual({ weight, status: 'loaded' });
  }
}

/** Takes the page's picture, removes its alpha channel, checks its size and writes it. */
async function writeArt(page: Page, art: StoreArt, file: string): Promise<Buffer> {
  const png = stripAlpha(await page.screenshot({ type: 'png', omitBackground: false }));
  const size = STORE_SIZES[art];
  expect(readPngSize(png), file).toEqual({
    width: size.width,
    height: size.height,
    colorType: RGB,
  });
  const target = path.join(STORE, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, png);
  written.push(file);
  await page.context().close();
  return png;
}

/** `<order>-<kebab id>.png`: the capture's own name without its platform and theme. */
function framedFileName(shot: StoreShot): string {
  return captureFileName(shot, 'ios', 'light').replace('.ios.light.png', '.png');
}

/** The themes a set's captures exist in: light always, dark when all six were taken. */
function capturedThemes(set: ShotSet): StoreTheme[] {
  return THEMES.filter((theme) => {
    const present = STORE_SHOTS.filter((shot) =>
      existsSync(path.join(CAPTURES, captureFileName(shot, set.platform, theme))),
    ).length;
    if (theme === 'light' || present > 0) {
      expect(present, `${set.platform} ${theme} captures`).toBe(STORE_SHOTS.length);
    }
    return present === STORE_SHOTS.length;
  });
}

/** Frames every capture of the set, in each theme it was captured in. */
async function frameSet(browser: Browser, set: ShotSet): Promise<void> {
  const size = STORE_SIZES[set.art];
  const themes = capturedThemes(set);
  expect(themes).toContain('light');
  for (const theme of themes) {
    const folder = theme === 'light' ? set.folder : `${set.folder}-dark`;
    for (const shot of STORE_SHOTS) {
      const capture = captureFileName(shot, set.platform, theme);
      const file = path.posix.join('screenshots', folder, framedFileName(shot));
      const html = frameHtml({
        css: CSS,
        platform: set.platform,
        theme,
        title: COPY.shots[shot.id],
        captureUrl: `${CAPTURE_PATH}/${capture}`,
      });
      const page = await openArt(browser, set.art, theme, html);
      await fontsLoaded(page, [FONT_CSS[typeRoles.title.face].weight]);

      // The capture is the one this frame names, whole and at its own size.
      const shotImage = page.getByTestId('shot');
      const natural = await shotImage.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight };
      });
      expect(natural, capture).toEqual({
        width: CAPTURE_SIZES[set.platform].width,
        height: CAPTURE_SIZES[set.platform].height,
      });

      // The title is one line of the title role, and the capture stands under it between the gutters.
      const title = await page.getByTestId('title').evaluate((line) => ({
        scrollWidth: line.scrollWidth,
        clientWidth: line.clientWidth,
        height: line.getBoundingClientRect().height,
        left: line.getBoundingClientRect().left,
        top: line.getBoundingClientRect().top,
      }));
      titles.push({ file, ...title });
      expect(title.scrollWidth, `${file} title`).toBeLessThanOrEqual(title.clientWidth);
      expect(title.height, `${file} title`).toBe(typeRoles.title.lineHeight);
      expect(title.left, file).toBe(gutter.regular);
      expect(title.top, file).toBe(space.x12);
      const box = await shotImage.evaluate((image) => {
        const rect = image.getBoundingClientRect();
        return { left: rect.left, top: rect.top, width: rect.width, bottom: rect.bottom };
      });
      expect(box.left, file).toBe(gutter.regular - rule.hairline);
      expect(box.width, file).toBe(size.viewport.width - 2 * gutter.regular + 2 * rule.hairline);
      expect(box.top, file).toBe(space.x12 + typeRoles.title.lineHeight + space.x6);
      // The screen reaches the frame's bottom edge or runs off it: no ground shows under it.
      expect(box.bottom, file).toBeGreaterThanOrEqual(size.viewport.height);

      const png = await writeArt(page, set.art, file);
      // The screen starts clean at its corner: the capture's corner pixels are left out of the frame.
      const { rgba, width } = decodePng(png);
      const cornerX = gutter.regular * size.scale;
      const cornerY = box.top * size.scale + rule.hairline * size.scale;
      for (let channel = 0; channel < 3; channel += 1) {
        const atCorner = rgba[(cornerY * width + cornerX) * 4 + channel] ?? 0;
        const beside = rgba[(cornerY * width + cornerX + CAPTURE_TRIM * 2) * 4 + channel] ?? 0;
        expect(Math.abs(atCorner - beside), `${file} corner`).toBeLessThanOrEqual(8);
      }
    }
  }
}

/** The files of a set this run wrote, by theme. */
function writtenFor(set: ShotSet, theme: StoreTheme): string[] {
  const folder = theme === 'light' ? set.folder : `${set.folder}-dark`;
  return written.filter((file) => path.posix.dirname(file) === `screenshots/${folder}`);
}

function decodeEntities(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&');
}

test('the store icon at 1024 has no alpha and matches the app icon', async ({ browser }) => {
  const side = STORE_SIZES.icon1024.width;
  const page = await openArt(browser, 'icon1024', 'light', iconHtml(side, CSS));
  // The mark's disc is two thirds of the icon's width, as on its tile, centred on the field.
  expect(ICON_MARK_SHARE).toBeCloseTo(2 / 3, 5);
  const mark = await page.locator('[data-testid=field] svg').boundingBox();
  expect(mark).not.toBeNull();
  expect((mark?.width ?? 0) / side).toBeCloseTo((ICON_MARK_SHARE * MARK.size) / MARK.disc, 3);
  expect(mark?.height).toBeCloseTo(mark?.width ?? 0, 3);
  expect((mark?.x ?? 0) * 2 + (mark?.width ?? 0)).toBeCloseTo(side, 0);
  expect((mark?.y ?? 0) * 2 + (mark?.height ?? 0)).toBeCloseTo(side, 0);
  const png = await writeArt(page, 'icon1024', 'icon-1024.png');

  const appIcon = readFileSync(APP_ICON);
  expect(readPngSize(appIcon)).toMatchObject({ width: side, height: side });
  const drawn = decodePng(png).rgba;
  const reference = decodePng(appIcon).rgba;
  let differing = 0;
  for (let at = 0; at < drawn.length; at += 4) {
    const apart = Math.max(
      Math.abs((drawn[at] ?? 0) - (reference[at] ?? 0)),
      Math.abs((drawn[at + 1] ?? 0) - (reference[at + 1] ?? 0)),
      Math.abs((drawn[at + 2] ?? 0) - (reference[at + 2] ?? 0)),
    );
    if (apart > 8) differing += 1;
  }
  // At most 1% of the pixels differ by more than 8 of 255 in any channel.
  expect(differing / (side * side)).toBeLessThanOrEqual(0.01);
});

test('the Play icon at 512', async ({ browser }) => {
  const side = STORE_SIZES.icon512.width;
  const page = await openArt(browser, 'icon512', 'light', iconHtml(side, CSS));
  const mark = await page.locator('[data-testid=field] svg').boundingBox();
  expect((mark?.width ?? 0) / side).toBeCloseTo((ICON_MARK_SHARE * MARK.size) / MARK.disc, 3);
  const png = await writeArt(page, 'icon512', 'icon-512.png');
  // The same drawing as the large icon: the field at two corners, and the mark's white at the top
  // and at the left of its disc.
  const large = decodePng(readFileSync(path.join(STORE, 'icon-1024.png')));
  const small = decodePng(png);
  for (const [x, y] of [
    [8, 8],
    [500, 500],
    [256, 110],
    [110, 256],
  ] as const) {
    for (let channel = 0; channel < 3; channel += 1) {
      const fromSmall = small.rgba[(y * small.width + x) * 4 + channel] ?? 0;
      const fromLarge = large.rgba[(y * 2 * large.width + x * 2) * 4 + channel] ?? 0;
      expect(Math.abs(fromSmall - fromLarge), `${String(x)}, ${String(y)}`).toBeLessThanOrEqual(8);
    }
  }
});

test('the feature graphic at 1024 by 500', async ({ browser }) => {
  const size = STORE_SIZES.featureGraphic;
  const canvasSvg = storeText(readFileSync(CANVAS_GOLDEN, 'utf8'));
  const html = featureGraphicHtml({
    css: CSS,
    canvasSvg,
    mark: markSvg({ size: FEATURE_MARK_SIZE, fill: color.light.onHero }),
    wordmark: wordmarkSvg({ capHeight: FEATURE_WORDMARK_CAP, fill: color.light.onHero }),
  });
  const page = await openArt(browser, 'featureGraphic', 'light', html);
  await fontsLoaded(
    page,
    Object.values(FONT_CSS).map((face) => face.weight),
  );

  const card = await page.getByTestId('canvas').boundingBox();
  const mark = await page.locator('[data-testid=mark] svg').boundingBox();
  const wordmark = await page.locator('[data-testid=wordmark] svg').boundingBox();
  if (card === null || mark === null || wordmark === null) {
    throw new Error('The feature graphic did not draw its card, its mark or its wordmark.');
  }
  // The card stands whole inside the graphic, by the canvas margin at its top, bottom and right.
  expect(card.x + card.width).toBeCloseTo(size.width - FEATURE_MARGIN, 1);
  expect(card.y).toBeCloseTo(FEATURE_MARGIN, 1);
  expect(card.y + card.height).toBeCloseTo(size.height - FEATURE_MARGIN, 1);
  expect(card.width).toBeCloseTo(FEATURE_CARD.width, 1);
  expect(card.x).toBeGreaterThan(0);
  // The mark starts at the margin, the wordmark follows it, both are centred on the graphic's
  // height, and the wordmark is clear of the card.
  expect(mark.x).toBeCloseTo(FEATURE_MARGIN, 1);
  expect(mark.width).toBeCloseTo(FEATURE_MARK_SIZE, 1);
  expect(mark.height).toBeCloseTo(FEATURE_MARK_SIZE, 1);
  expect(mark.y + mark.height / 2).toBeCloseTo(size.height / 2, 1);
  expect(wordmark.x).toBeCloseTo(FEATURE_MARGIN + FEATURE_MARK_SIZE + FEATURE_MARK_GAP, 1);
  expect(wordmark.y + wordmark.height / 2).toBeCloseTo(size.height / 2, 1);
  expect(wordmark.height).toBeCloseTo(FEATURE_WORDMARK_CAP, 1);
  expect(wordmark.x + wordmark.width).toBeLessThan(card.x);
  // The lockup keeps out of the part of the glow that is stronger than its text limit.
  const nearestX = Math.min(Math.max(FEATURE_GLOW.x, mark.x), wordmark.x + wordmark.width);
  const nearestY = Math.min(Math.max(FEATURE_GLOW.y, mark.y), mark.y + mark.height);
  expect(Math.hypot(FEATURE_GLOW.x - nearestX, FEATURE_GLOW.y - nearestY)).toBeGreaterThan(
    FEATURE_GLOW.textLimitRadius,
  );

  // Every text of the canvas is the committed drawing's, under the store's place names and in its own face.
  const goldenTexts = [...canvasSvg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) =>
    decodeEntities(match[1] ?? ''),
  );
  expect(goldenTexts.length).toBeGreaterThan(0);
  const texts = page.locator('[data-testid=canvas] svg text');
  expect(await texts.allTextContents()).toEqual(goldenTexts);
  const drawnFaces = await texts.evaluateAll((nodes) =>
    nodes.map((node) => ({
      family: getComputedStyle(node).fontFamily.replaceAll('"', ''),
      declared: node.getAttribute('font-family'),
      size: getComputedStyle(node).fontSize,
      declaredSize: node.getAttribute('font-size'),
    })),
  );
  for (const face of drawnFaces) {
    expect(face.family).toBe(face.declared);
    expect(face.size).toBe(`${face.declaredSize ?? ''}px`);
  }

  await writeArt(page, 'featureGraphic', 'feature-graphic.png');
});

test('every capture is framed for the App Store', async ({ browser }) => {
  const sets = SHOT_SETS.filter((set) => set.platform === 'ios');
  expect(sets.map((set) => set.art)).toEqual(['iosShot', 'iosShotMedium']);
  for (const set of sets) {
    await frameSet(browser, set);
    for (const theme of capturedThemes(set)) {
      expect(writtenFor(set, theme)).toHaveLength(STORE_SHOTS.length);
    }
  }
  expect(STORE_SIZES.iosShot).toMatchObject({
    width: CAPTURE_SIZES.ios.width,
    height: CAPTURE_SIZES.ios.height,
  });
});

test('every capture is framed for Google Play', async ({ browser }) => {
  const sets = SHOT_SETS.filter((set) => set.platform === 'android');
  expect(sets.map((set) => set.art)).toEqual(['androidShot']);
  for (const set of sets) {
    await frameSet(browser, set);
    for (const theme of capturedThemes(set)) {
      expect(writtenFor(set, theme)).toHaveLength(STORE_SHOTS.length);
    }
  }
  expect(STORE_SIZES.androidShot).toMatchObject({ width: 1080, height: 1920 });
});

test('a dark frame uses the dark ground', () => {
  const hex = (rgba: Uint8Array): string =>
    `#${[rgba[0], rgba[1], rgba[2]].map((channel) => (channel ?? 0).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  let dark = 0;
  for (const set of SHOT_SETS) {
    for (const theme of capturedThemes(set)) {
      for (const file of writtenFor(set, theme)) {
        const { rgba } = decodePng(readFileSync(path.join(STORE, file)));
        expect(hex(rgba), file).toBe(color[theme].bg.toUpperCase());
        if (theme === 'dark') dark += 1;
      }
    }
  }
  // Dark captures were taken for both stores, so the dark ground was checked on real frames.
  expect(dark).toBe(SHOT_SETS.length * STORE_SHOTS.length);
});

test('every title line fits on one line', () => {
  const frames = written.filter((file) => file.startsWith('screenshots/'));
  expect(titles.map((title) => title.file)).toEqual(frames);
  expect(frames.length).toBeGreaterThanOrEqual(SHOT_SETS.length * STORE_SHOTS.length);
  for (const title of titles) {
    expect(title.scrollWidth, title.file).toBeLessThanOrEqual(title.clientWidth);
    expect(title.height, title.file).toBe(typeRoles.title.lineHeight);
  }
});

test('no output has an alpha channel', () => {
  expect(written).toContain('icon-1024.png');
  expect(written).toContain('icon-512.png');
  expect(written).toContain('feature-graphic.png');
  expect(new Set(written).size).toBe(written.length);
  for (const file of written) {
    expect(readPngSize(readFileSync(path.join(STORE, file))).colorType, file).toBe(RGB);
  }
});

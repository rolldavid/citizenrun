import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { color, fixed, gradient, space } from '@citizenrun/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MARK, MARK_TILE, markSizeOnTile } from '../src/brand/mark.ts';
import { pixelDiffRatio } from '../src/server/testing/golden.ts';
import { renderIdentityImage } from './gen-identity.ts';
import {
  ADAPTIVE,
  adaptiveMarkSide,
  FAVICON,
  ICON_SIDE,
  identityImages,
  NOTIFICATION,
  SPLASH,
  SPLASH_SCALE,
} from './identity-images.tsx';
import type { IdentityImage } from './identity-images.tsx';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../..');
const IMAGES = 'apps/mobile/assets/images';

type Pixels = { data: Uint8Array; width: number; height: number };
type Rgba = readonly [number, number, number, number];

const IMAGE_LIST = identityImages();

function imageOf(file: string): IdentityImage {
  const image = IMAGE_LIST.find((each) => each.file === file);
  if (image === undefined) {
    throw new Error(`no identity image is written to ${file}`);
  }
  return image;
}

async function pixelsOf(png: Uint8Array): Promise<Pixels> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

async function drawn(file: string): Promise<Pixels> {
  return pixelsOf(await renderIdentityImage(imageOf(file)));
}

function at(pixels: Pixels, x: number, y: number): Rgba {
  const index = (Math.round(y) * pixels.width + Math.round(x)) * 4;
  return [
    pixels.data[index] ?? 0,
    pixels.data[index + 1] ?? 0,
    pixels.data[index + 2] ?? 0,
    pixels.data[index + 3] ?? 0,
  ];
}

function hex([r, g, b]: Rgba): string {
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/**
 * The mark goes from the first color at its top left to the last at its lower right. `left` is the
 * near side of its box on both axes, `unit` one unit of its 64 in pixels.
 */
function expectMarkGradient(
  pixels: Pixels,
  left: number,
  unit: number,
  stops: readonly (readonly [string, number])[],
): void {
  const colors = stops.map(([stop]) => stop);
  const channelOf = (stop: string | undefined, from: number): number =>
    Number.parseInt((stop ?? '').slice(from, from + 2), 16);
  for (const [x, y] of [
    [12, 12],
    [32, 4],
    [56, 48],
  ] as const) {
    const share = (x + y) / 128;
    const pixel = at(pixels, left + x * unit, left + y * unit);
    expect(pixel[3]).toBe(255);
    [1, 3, 5].forEach((from, index) => {
      const channel = channelOf(colors[0], from) * (1 - share) + channelOf(colors[1], from) * share;
      expect(Math.abs((pixel[index] ?? 0) - channel)).toBeLessThanOrEqual(3);
    });
  }
}

/** The box of every pixel that is not fully clear, and the farthest such pixel from the centre. */
function inked(pixels: Pixels): {
  left: number;
  right: number;
  top: number;
  bottom: number;
  reach: number;
} {
  const box = { left: pixels.width, right: -1, top: pixels.height, bottom: -1, reach: 0 };
  const centreX = (pixels.width - 1) / 2;
  const centreY = (pixels.height - 1) / 2;
  for (let y = 0; y < pixels.height; y += 1) {
    for (let x = 0; x < pixels.width; x += 1) {
      if ((pixels.data[(y * pixels.width + x) * 4 + 3] ?? 0) === 0) {
        continue;
      }
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
      box.reach = Math.max(box.reach, Math.hypot(x - centreX, y - centreY));
    }
  }
  return box;
}

describe('identity images', () => {
  it('are these files, at these sizes', () => {
    expect(IMAGE_LIST.map((image) => [image.file, image.width, image.height, image.alpha])).toEqual(
      [
        [`${IMAGES}/icon.png`, 1024, 1024, false],
        [`${IMAGES}/ios-icon-dark.png`, 1024, 1024, true],
        [`${IMAGES}/ios-icon-tinted.png`, 1024, 1024, false],
        [`${IMAGES}/icon-development.png`, 1024, 1024, false],
        [`${IMAGES}/icon-staging.png`, 1024, 1024, false],
        [`${IMAGES}/adaptive-icon.png`, 1024, 1024, true],
        [`${IMAGES}/adaptive-icon-staging.png`, 1024, 1024, true],
        [`${IMAGES}/adaptive-icon-monochrome.png`, 1024, 1024, true],
        [`${IMAGES}/adaptive-icon-background.png`, 1024, 1024, false],
        [`${IMAGES}/notification-icon.png`, 96, 96, true],
        [`${IMAGES}/favicon.png`, 48, 48, true],
        [`${IMAGES}/splash-icon.png`, 700, 120, true],
        [`${IMAGES}/splash-icon-dark.png`, 700, 120, true],
        ['apps/mobile/public/apple-touch-icon.png', 180, 180, false],
        ['apps/mobile/public/icon-192.png', 192, 192, true],
        ['apps/mobile/public/icon-512.png', 512, 512, true],
        ['apps/mobile/public/icon-maskable-512.png', 512, 512, false],
      ],
    );
  });

  it('each committed file is its drawing', async () => {
    for (const image of IMAGE_LIST) {
      const committed = new Uint8Array(readFileSync(join(REPOSITORY_ROOT, image.file)));
      const meta = await sharp(committed).metadata();
      expect([meta.width, meta.height], image.file).toEqual([image.width, image.height]);
      // An image a store or a system refuses with an alpha channel has none.
      expect(meta.hasAlpha, image.file).toBe(image.alpha);
      const fresh = await renderIdentityImage(image);
      expect(await pixelDiffRatio(fresh, committed), image.file).toBeLessThanOrEqual(0.01);
    }
  }, 60_000);

  it('the app icon is the mark in white, centred on the field, with no clear pixel', async () => {
    const icon = await drawn(`${IMAGES}/icon.png`);
    const centre = ICON_SIDE / 2;
    const unit = ICON_SIDE / MARK_TILE.size;
    // The corners are the field's first and last stops; the system's mask cuts them.
    expect(hex(at(icon, 0, 0))).not.toBe(fixed.appIconMark.toUpperCase());
    expect(at(icon, 0, 0)[3]).toBe(255);
    // Across the middle: field, the disc's edge 30 units out, and the disc itself.
    expect(hex(at(icon, centre - 34 * unit, centre))).not.toBe('#FFFFFF');
    expect(hex(at(icon, centre - 26 * unit, centre))).toBe('#FFFFFF');
    expect(hex(at(icon, centre + 26 * unit, centre))).toBe('#FFFFFF');
    expect(hex(at(icon, centre, centre - 26 * unit))).toBe('#FFFFFF');
    // The rings are open: the field shows through them, under the first disc's centre.
    expect(hex(at(icon, centre, centre + (6 - 20.5) * unit))).not.toBe('#FFFFFF');
    expect(hex(at(icon, centre, centre + (12 - 9.5) * unit))).not.toBe('#FFFFFF');
    // The smallest disc is filled.
    expect(hex(at(icon, centre, centre + 12 * unit))).toBe('#FFFFFF');
    // As on its tile: the disc is two thirds of the icon's width.
    expect((MARK.disc / MARK_TILE.size) * ICON_SIDE).toBeCloseTo((ICON_SIDE * 2) / 3, 5);
  });

  it('the iOS dark icon is the mark alone in its gradient on clear pixels, and the tinted icon is gray all over', async () => {
    const dark = await drawn(`${IMAGES}/ios-icon-dark.png`);
    const box = inked(dark);
    const disc = (MARK.disc / MARK_TILE.size) * ICON_SIDE;
    expect(Math.abs(box.left - (ICON_SIDE - 1 - box.right))).toBeLessThanOrEqual(1);
    expect(Math.abs(box.top - (ICON_SIDE - 1 - box.bottom))).toBeLessThanOrEqual(1);
    expect(box.right - box.left + 1).toBeCloseTo(disc, -1);
    expect(at(dark, 0, 0)[3]).toBe(0);
    const markSide = markSizeOnTile(ICON_SIDE);
    expectMarkGradient(
      dark,
      (ICON_SIDE - markSide) / 2,
      markSide / MARK.size,
      gradient.dark.art.stops,
    );

    // The build fills a tinted icon's clear pixels with white, so it has none; and iOS reads its
    // brightness alone, so every pixel is a gray.
    const tinted = await drawn(`${IMAGES}/ios-icon-tinted.png`);
    for (let index = 0; index < tinted.data.length; index += 4) {
      const [r, g, b, a] = tinted.data.subarray(index, index + 4);
      if (r !== g || g !== b || a !== 255) {
        throw new Error(
          `the tinted icon holds a pixel that is not an opaque gray, at ${String(index / 4)}`,
        );
      }
    }
    const [top, bottom] = fixed.appIconTintedField;
    expect(hex(at(tinted, ICON_SIDE / 2, 0))).toBe(top.toUpperCase());
    expect(hex(at(tinted, ICON_SIDE / 2, ICON_SIDE - 1))).toBe(bottom.toUpperCase());
    expect(hex(at(tinted, ICON_SIDE / 2, ICON_SIDE / 2 - (26 * ICON_SIDE) / MARK_TILE.size))).toBe(
      '#FFFFFF',
    );
  });

  it("the Android foreground keeps the mark centred and inside every launcher's safe zone", async () => {
    const layer = await drawn(`${IMAGES}/adaptive-icon.png`);
    const box = inked(layer);
    const disc = (adaptiveMarkSide(ICON_SIDE) * MARK.disc) / MARK.size;
    // Centred both ways, to a pixel.
    expect(Math.abs(box.left - (ICON_SIDE - 1 - box.right))).toBeLessThanOrEqual(1);
    expect(Math.abs(box.top - (ICON_SIDE - 1 - box.bottom))).toBeLessThanOrEqual(1);
    expect(box.right - box.left + 1).toBeCloseTo(disc, -1);
    // The disc is 48 of the layer's 108 dp: two thirds of what a launcher shows.
    expect((disc / ICON_SIDE) * ADAPTIVE.layer).toBeCloseTo(48, 5);
    // Nothing reaches the edge of the 66 dp circle a round, squircle or teardrop mask keeps.
    const safeRadius = ((ADAPTIVE.safe / ADAPTIVE.layer) * ICON_SIDE) / 2;
    expect(box.reach).toBeLessThan(safeRadius * 0.8);
    // The monochrome layer a themed icon tints is the same drawing.
    const mono = await drawn(`${IMAGES}/adaptive-icon-monochrome.png`);
    expect(Buffer.from(mono.data).equals(Buffer.from(layer.data))).toBe(true);
  });

  it('the Android layers under each other are the app icon scaled to what a launcher shows', async () => {
    const background = await drawn(`${IMAGES}/adaptive-icon-background.png`);
    const icon = await drawn(`${IMAGES}/icon.png`);
    // The same field, corner to corner.
    for (const [x, y] of [
      [0, 0],
      [ICON_SIDE - 1, 0],
      [0, ICON_SIDE - 1],
      [ICON_SIDE - 1, ICON_SIDE - 1],
      [ICON_SIDE / 2, ICON_SIDE / 2],
    ] as const) {
      const [r, g, b, a] = at(background, x, y);
      expect(a).toBe(255);
      if (x !== ICON_SIDE / 2) {
        const [ir, ig, ib] = at(icon, x, y);
        expect(Math.abs(r - ir) + Math.abs(g - ig) + Math.abs(b - ib)).toBeLessThanOrEqual(3);
      }
    }
  });

  it('the notification icon is a white shape on nothing, 1 dp clear on every side', async () => {
    const icon = await drawn(`${IMAGES}/notification-icon.png`);
    const box = inked(icon);
    expect([box.left, box.top]).toEqual([NOTIFICATION.clear, NOTIFICATION.clear]);
    expect([box.right, box.bottom]).toEqual([
      NOTIFICATION.side - 1 - NOTIFICATION.clear,
      NOTIFICATION.side - 1 - NOTIFICATION.clear,
    ]);
    let clear = 0;
    for (let index = 0; index < icon.data.length; index += 4) {
      const alpha = icon.data[index + 3] ?? 0;
      if (alpha === 0) {
        clear += 1;
        continue;
      }
      // Android reads the alpha channel alone; every pixel that shows is white.
      expect([icon.data[index], icon.data[index + 1], icon.data[index + 2]]).toEqual([
        255, 255, 255,
      ]);
    }
    // The rings and the corners are clear, and most of the disc is not.
    const share = clear / (NOTIFICATION.side * NOTIFICATION.side);
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.7);
    // The two rings are open at 24 dp: at least a pixel and a half of the 96 for each dp.
    const centre = NOTIFICATION.side / 2;
    const unit = (NOTIFICATION.side - 2 * NOTIFICATION.clear) / 64;
    expect(at(icon, centre, centre + (5 - 23) * unit)[3]).toBe(0);
    expect(at(icon, centre, centre + (10 - 12) * unit)[3]).toBe(0);
    expect(at(icon, centre, centre + 10 * unit)[3]).toBe(255);
    expect(4 * unit * (24 / NOTIFICATION.side)).toBeGreaterThanOrEqual(1.3);
  });

  it('the browser icon is the mark in white on a flat cobalt tile with clear corners', async () => {
    const icon = await drawn(`${IMAGES}/favicon.png`);
    expect(at(icon, 0, 0)[3]).toBe(0);
    expect(at(icon, FAVICON.side - 1, FAVICON.side - 1)[3]).toBe(0);
    expect(hex(at(icon, FAVICON.side / 2, 1))).toBe(fixed.cobalt.toUpperCase());
    expect(hex(at(icon, 1, FAVICON.side / 2))).toBe(fixed.cobalt.toUpperCase());
    // At 16, 32 and 48 pixels the disc's edges fall on whole pixels.
    for (const side of [16, 32, 48]) {
      expect(Number.isInteger((side * (1 - FAVICON.markShare)) / 2), String(side)).toBe(true);
    }
    // The smallest disc, under the centre.
    const unit = (FAVICON.side * FAVICON.markShare) / 64;
    expect(hex(at(icon, FAVICON.side / 2, FAVICON.side / 2 + 10 * unit))).toBe('#FFFFFF');
  });

  it('the development and staging icons are the same drawing in two flat pairs of colors', async () => {
    const side = ICON_SIDE;
    const pairs = [
      ['development', fixed.ink, fixed.white],
      ['staging', fixed.white, fixed.cobalt],
    ] as const;
    for (const [variant, field, mark] of pairs) {
      const icon = await drawn(`${IMAGES}/icon-${variant}.png`);
      expect(hex(at(icon, 0, 0)), variant).toBe(field.toUpperCase());
      expect(hex(at(icon, side - 1, side - 1)), variant).toBe(field.toUpperCase());
      expect(hex(at(icon, side / 2, side / 2 + (12 * side) / MARK_TILE.size)), variant).toBe(
        mark.toUpperCase(),
      );
    }
    // The staging foreground is the store build's, in the other color.
    const staging = await drawn(`${IMAGES}/adaptive-icon-staging.png`);
    const store = await drawn(`${IMAGES}/adaptive-icon.png`);
    expect(inked(staging)).toEqual(inked(store));
    expect(hex(at(staging, side / 2, side / 2 + (12 * side * 48) / (108 * MARK.disc)))).toBe(
      fixed.cobalt.toUpperCase(),
    );
  });

  it("the web manifest's icons: a tile with clear corners, and a full field every mask can cut", async () => {
    for (const side of [192, 512]) {
      const tile = await drawn(`apps/mobile/public/icon-${String(side)}.png`);
      expect(at(tile, 0, 0)[3], String(side)).toBe(0);
      expect(at(tile, side - 1, side - 1)[3], String(side)).toBe(0);
      expect(at(tile, side / 2, 1)[3], String(side)).toBe(255);
    }
    const maskable = await drawn('apps/mobile/public/icon-maskable-512.png');
    expect(at(maskable, 0, 0)[3]).toBe(255);
    // A mask keeps a circle four fifths of the side across; the disc is inside it.
    expect(MARK.disc / MARK_TILE.size).toBeLessThan(0.8);
  });

  it('the splash images are the lockup: the mark in its gradient, then the name in the text color', async () => {
    expect(SPLASH).toMatchObject({ mark: 30, gap: space.x2, cap: 20, width: 175, height: 30 });
    for (const theme of ['light', 'dark'] as const) {
      const file = `${IMAGES}/${theme === 'light' ? 'splash-icon' : 'splash-icon-dark'}.png`;
      const splash = await drawn(file);
      const s = SPLASH_SCALE;
      // Nothing behind the circles: the corner of their box, the first ring and the gap are clear.
      const unit = (SPLASH.mark * s) / 64;
      expect(at(splash, 0, 0)[3], theme).toBe(0);
      expect(at(splash, 32 * unit, 14 * unit)[3], theme).toBe(0);
      expect(at(splash, (SPLASH.mark + SPLASH.gap / 2) * s, 15 * s)[3], theme).toBe(0);
      expectMarkGradient(splash, 0, unit, gradient[theme].mark.stops);
      // The stem of the first capital, in the theme's text color.
      const box = inked(splash);
      expect(box.right, theme).toBeGreaterThan((SPLASH.width - 2) * s);
      let name: Rgba | null = null;
      for (let x = (SPLASH.mark + SPLASH.gap) * s; x < splash.width && name === null; x += 1) {
        const pixel = at(splash, x, 15 * s);
        if (pixel[3] === 255) name = pixel;
      }
      expect(name === null ? null : hex(name), theme).toBe(color[theme].text.toUpperCase());
    }
  });
});

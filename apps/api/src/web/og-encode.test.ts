import sharp from 'sharp';
import type { OverlayOptions } from 'sharp';
import { describe, expect, it } from 'vitest';
import { encodeOgImage, OG_CONTENT_TYPES } from './og-encode.ts';

// E-WEB-14: the served encodings of a rendered card, each lossless.

const SIZE = { width: 48, height: 60 };

/** A PNG of four bands on a transparent ground; `alpha` is the opacity of the last band. */
async function bandsPng(alpha: number): Promise<Uint8Array> {
  const band = (top: number, rgba: [number, number, number, number]): OverlayOptions => ({
    input: {
      create: {
        width: SIZE.width,
        height: SIZE.height / 4,
        channels: 4,
        background: { r: rgba[0], g: rgba[1], b: rgba[2], alpha: rgba[3] / 255 },
      },
    },
    top,
    left: 0,
  });
  const png = await sharp({
    create: { ...SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([
      band(0, [39, 71, 245, 255]),
      band(15, [217, 45, 58, 255]),
      band(30, [17, 20, 51, 255]),
      band(45, [107, 61, 242, alpha]),
    ])
    .png()
    .toBuffer();
  return new Uint8Array(png);
}

function rgba(bytes: Uint8Array): Promise<Buffer> {
  return sharp(bytes).ensureAlpha().raw().toBuffer();
}

describe('encodeOgImage', () => {
  it('an opaque image is a PNG without alpha, pixel for pixel', async () => {
    const source = await bandsPng(255);
    const png = await encodeOgImage(source, 'png');
    expect(await sharp(png).metadata()).toMatchObject({ format: 'png', ...SIZE, channels: 3 });
    expect((await rgba(png)).equals(await rgba(source))).toBe(true);
  });

  it('an opaque image is a lossless WebP, pixel for pixel', async () => {
    const source = await bandsPng(255);
    const webp = await encodeOgImage(source, 'webp');
    expect(await sharp(webp).metadata()).toMatchObject({ format: 'webp', ...SIZE });
    expect((await rgba(webp)).equals(await rgba(source))).toBe(true);
  });

  it('an image with a transparent pixel keeps its alpha', async () => {
    const source = await bandsPng(0);
    for (const encoding of ['png', 'webp'] as const) {
      const encoded = await encodeOgImage(source, encoding);
      expect(await sharp(encoded).metadata(), encoding).toMatchObject({ channels: 4 });
      expect((await rgba(encoded)).equals(await rgba(source)), encoding).toBe(true);
    }
  });

  it('each encoding has its type', () => {
    expect(OG_CONTENT_TYPES).toEqual({ png: 'image/png', webp: 'image/webp' });
  });
});

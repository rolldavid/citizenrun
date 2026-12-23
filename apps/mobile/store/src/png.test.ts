import { crc32, deflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { decodePng, encodePngRgb, readPngSize, stripAlpha } from './png.ts';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function paeth(left: number, above: number, upperLeft: number): number {
  const estimate = left + above - upperLeft;
  const distances = [
    Math.abs(estimate - left),
    Math.abs(estimate - above),
    Math.abs(estimate - upperLeft),
  ] as const;
  if (distances[0] <= distances[1] && distances[0] <= distances[2]) return left;
  return distances[1] <= distances[2] ? above : upperLeft;
}

/**
 * Writes an RGBA PNG whose row `y` is stored with filter `filters[y]`, by the PNG rule for each
 * filter: what is stored is the byte less its prediction.
 */
function pngWithFilters(
  width: number,
  rgba: readonly number[],
  filters: readonly number[],
): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc(filters.length * (stride + 1));
  const at = (y: number, i: number): number => (y < 0 || i < 0 ? 0 : (rgba[y * stride + i] ?? 0));
  filters.forEach((filter, y) => {
    raw[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i += 1) {
      const left = at(y, i - 4);
      const above = at(y - 1, i);
      const upperLeft = at(y - 1, i - 4);
      const predicted = [
        0,
        left,
        above,
        Math.floor((left + above) / 2),
        paeth(left, above, upperLeft),
      ][filter];
      raw[y * (stride + 1) + 1 + i] = (at(y, i) - (predicted ?? 0)) & 0xff;
    }
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(filters.length, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(6, 9);
  const data = deflateSync(raw);
  // The image data in two chunks, as a writer may split it.
  const half = Math.floor(data.length / 2);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', data.subarray(0, half)),
    chunk('IDAT', data.subarray(half)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** `count` opaque pixels whose channels all differ, from a fixed rule. */
function opaquePixels(count: number): number[] {
  const out: number[] = [];
  for (let pixel = 0; pixel < count; pixel += 1) {
    out.push((pixel * 37 + 11) % 256, (pixel * 91 + 200) % 256, (pixel * 53 + 7) % 256, 255);
  }
  return out;
}

function rgbOf(rgba: ArrayLike<number>): number[] {
  return Array.from(rgba).filter((_, index) => index % 4 !== 3);
}

describe('the store PNG writer', () => {
  it('round trip keeps the pixels', () => {
    const pixels = opaquePixels(6);
    const decoded = decodePng(encodePngRgb(3, 2, Uint8Array.from(pixels)));
    expect(decoded.width).toBe(3);
    expect(decoded.height).toBe(2);
    expect(rgbOf(decoded.rgba)).toEqual(rgbOf(pixels));
    expect(Array.from(decoded.rgba)).toEqual(pixels);
  });

  it('decodes every filter', () => {
    const width = 4;
    const filters = [0, 1, 2, 3, 4, 4, 3, 1];
    const pixels = opaquePixels(width * filters.length);
    const decoded = decodePng(pngWithFilters(width, pixels, filters));
    expect(decoded.width).toBe(width);
    expect(decoded.height).toBe(filters.length);
    expect(Array.from(decoded.rgba)).toEqual(pixels);
  });

  it('the output has no alpha channel', () => {
    const png = encodePngRgb(3, 2, Uint8Array.from(opaquePixels(6)));
    expect(readPngSize(png)).toEqual({ width: 3, height: 2, colorType: 2 });
    const stripped = stripAlpha(pngWithFilters(2, opaquePixels(4), [1, 4]));
    expect(readPngSize(stripped)).toEqual({ width: 2, height: 2, colorType: 2 });
    expect(rgbOf(decodePng(stripped).rgba)).toEqual(rgbOf(opaquePixels(4)));
  });

  it('writes the same bytes for the same pixels', () => {
    const pixels = Uint8Array.from(opaquePixels(12));
    expect(encodePngRgb(4, 3, pixels).equals(encodePngRgb(4, 3, pixels))).toBe(true);
  });

  it('refuses a transparent pixel', () => {
    const pixels = opaquePixels(4);
    pixels[11] = 254;
    expect(() => stripAlpha(pngWithFilters(2, pixels, [0, 0]))).toThrow(/not opaque at 0, 1/);
  });

  it('refuses what is not a PNG it can read', () => {
    expect(() => readPngSize(Buffer.from('not a png at all'))).toThrow(/signature/);
    expect(() => encodePngRgb(2, 2, new Uint8Array(4))).toThrow(/does not match/);
    const interlaced = pngWithFilters(1, opaquePixels(1), [0]);
    // Byte 28 is the header's interlace method; the header's check sum is not read.
    interlaced[28] = 1;
    expect(() => decodePng(interlaced)).toThrow(/non-interlaced/);
  });
});

// DS-store-assets: PNG reading and writing for the store art, with node:zlib alone. A browser
// screenshot is RGBA even when every pixel is opaque, and the stores take images with no alpha
// channel, so every output is written again as RGB.
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOR_RGB = 2;
const COLOR_RGBA = 6;
const OPAQUE = 255;

type Chunk = { type: string; data: Buffer };

function chunksOf(png: Buffer): Chunk[] {
  if (png.length < SIGNATURE.length || !png.subarray(0, SIGNATURE.length).equals(SIGNATURE)) {
    throw new Error('Not a PNG: the signature is wrong.');
  }
  const chunks: Chunk[] = [];
  let at = SIGNATURE.length;
  while (at + 12 <= png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const end = at + 8 + length;
    if (end + 4 > png.length) {
      throw new Error(`Not a PNG: the ${type} chunk runs past the end.`);
    }
    chunks.push({ type, data: png.subarray(at + 8, end) });
    at = end + 4;
    if (type === 'IEND') break;
  }
  return chunks;
}

type Header = {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
};

function headerOf(chunks: readonly Chunk[]): Header {
  const first = chunks[0];
  if (first?.type !== 'IHDR' || first.data.length !== 13) {
    throw new Error('Not a PNG: the first chunk is not a header.');
  }
  return {
    width: first.data.readUInt32BE(0),
    height: first.data.readUInt32BE(4),
    bitDepth: first.data.readUInt8(8),
    colorType: first.data.readUInt8(9),
    interlace: first.data.readUInt8(12),
  };
}

export function readPngSize(png: Buffer): { width: number; height: number; colorType: number } {
  const { width, height, colorType } = headerOf(chunksOf(png));
  return { width, height, colorType };
}

/** The Paeth predictor: whichever of left, above and upper left is nearest to left + above - upper left. */
function paeth(left: number, above: number, upperLeft: number): number {
  const estimate = left + above - upperLeft;
  const toLeft = Math.abs(estimate - left);
  const toAbove = Math.abs(estimate - above);
  const toUpperLeft = Math.abs(estimate - upperLeft);
  if (toLeft <= toAbove && toLeft <= toUpperLeft) return left;
  return toAbove <= toUpperLeft ? above : upperLeft;
}

/** Undoes one row's filter in place; `previous` is the row above, already unfiltered, or null. */
function unfilterRow(
  filter: number,
  row: Buffer,
  previous: Buffer | null,
  bytesPerPixel: number,
): void {
  for (let i = 0; i < row.length; i += 1) {
    const left = i >= bytesPerPixel ? (row[i - bytesPerPixel] ?? 0) : 0;
    const above = previous?.[i] ?? 0;
    const upperLeft = i >= bytesPerPixel ? (previous?.[i - bytesPerPixel] ?? 0) : 0;
    const value = row[i] ?? 0;
    let predicted: number;
    switch (filter) {
      case 0:
        predicted = 0;
        break;
      case 1:
        predicted = left;
        break;
      case 2:
        predicted = above;
        break;
      case 3:
        predicted = Math.floor((left + above) / 2);
        break;
      case 4:
        predicted = paeth(left, above, upperLeft);
        break;
      default:
        throw new Error(`Unknown PNG filter ${String(filter)}.`);
    }
    row[i] = (value + predicted) & 0xff;
  }
}

/**
 * Decodes an 8-bit, non-interlaced PNG of colour type 2 or 6, which is what a browser writes:
 * inflates the image data and undoes each row's filter.
 */
export function decodePng(png: Buffer): { width: number; height: number; rgba: Uint8Array } {
  const chunks = chunksOf(png);
  const { width, height, bitDepth, colorType, interlace } = headerOf(chunks);
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== COLOR_RGB && colorType !== COLOR_RGBA)) {
    throw new Error('Only 8-bit, non-interlaced RGB and RGBA PNGs are read.');
  }
  const bytesPerPixel = colorType === COLOR_RGBA ? 4 : 3;
  const stride = width * bytesPerPixel;
  const data = inflateSync(
    Buffer.concat(chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data)),
  );
  if (data.length !== height * (stride + 1)) {
    throw new Error('Not a PNG: the image data has the wrong length.');
  }
  const rgba = new Uint8Array(width * height * 4);
  let previous: Buffer | null = null;
  for (let y = 0; y < height; y += 1) {
    const start = y * (stride + 1);
    const row = data.subarray(start + 1, start + 1 + stride);
    unfilterRow(data[start] ?? 0, row, previous, bytesPerPixel);
    for (let x = 0; x < width; x += 1) {
      const from = x * bytesPerPixel;
      const to = (y * width + x) * 4;
      rgba[to] = row[from] ?? 0;
      rgba[to + 1] = row[from + 1] ?? 0;
      rgba[to + 2] = row[from + 2] ?? 0;
      rgba[to + 3] = bytesPerPixel === 4 ? (row[from + 3] ?? 0) : OPAQUE;
    }
    previous = row;
  }
  return { width, height, rgba };
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** Encodes the pixels as RGB: colour type 2, filter 0 on every row, the strongest compression. */
export function encodePngRgb(width: number, height: number, rgba: Uint8Array): Buffer {
  if (rgba.length !== width * height * 4) {
    throw new Error('The pixel data does not match the size.');
  }
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const start = y * (stride + 1);
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = start + 1 + x * 3;
      raw[to] = rgba[from] ?? 0;
      raw[to + 1] = rgba[from + 1] ?? 0;
      raw[to + 2] = rgba[from + 2] ?? 0;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(COLOR_RGB, 9);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The same picture with no alpha channel. Throws when any pixel is not fully opaque. */
export function stripAlpha(png: Buffer): Buffer {
  const { width, height, rgba } = decodePng(png);
  for (let at = 3; at < rgba.length; at += 4) {
    if (rgba[at] !== OPAQUE) {
      const pixel = (at - 3) / 4;
      throw new Error(
        `The picture is not opaque at ${String(pixel % width)}, ${String(Math.floor(pixel / width))}.`,
      );
    }
  }
  return encodePngRgb(width, height, rgba);
}

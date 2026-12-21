import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { encode } from 'blurhash';
import sharp from 'sharp';

// The worker's photo encoding and BlurHash, which the seed copies because it cannot import the
// worker (D-250).
const JPEG = { quality: 82, mozjpeg: true } as const; // D-250
const BLURHASH_WIDTH = 32; // D-250: a 32-pixel-wide RGBA copy
const BLURHASH_X_COMPONENTS = 4;
const BLURHASH_Y_COMPONENTS = 3;
// D-353: the worker's difference hash, 9 by 8 greyscale pixels.
const DHASH_COLUMNS = 9;
const DHASH_ROWS = 8;
// A post image: 1080 by 1350 with a circle 540 pixels across at its centre, and its 320-wide copy.
const IMAGE_WIDTH = 1080;
const IMAGE_HEIGHT = 1350;
const THUMB_WIDTH = 320;
const CIRCLE_RADIUS = 270;
// The committed clip's facts (its sidecar holds the bytes and the hash).
const VIDEO_WIDTH = 1280;
const VIDEO_HEIGHT = 720;
const VIDEO_DURATION_MS = 6000;
const VIDEO_FILE = new URL('./media/seed-video-720p-6s.mp4', import.meta.url);
const POSTER_FILE = new URL('./media/seed-video-poster.jpg', import.meta.url);
// A color as the token module and the issues table write it; nothing else reaches the drawing.
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export type SeedImage = {
  w1080: Buffer;
  w320: Buffer;
  width: 1080;
  height: 1350;
  blurhash: string;
  sha256: string;
};

export type SeedVideo = {
  mp4: Buffer;
  poster: Buffer;
  w320: Buffer;
  width: 1280;
  height: 720;
  durationMs: 6000;
  blurhash: string;
  sha256: string;
};

function hexColor(value: string, name: string): string {
  if (!HEX_COLOR.test(value)) {
    throw new RangeError(`${name} must be a #rrggbb color`);
  }
  return value;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function thumbOf(large: Buffer): Promise<Buffer> {
  return sharp(large).resize(THUMB_WIDTH).jpeg(JPEG).toBuffer();
}

async function blurhashOf(large: Buffer): Promise<string> {
  const { data, info } = await sharp(large)
    .resize(BLURHASH_WIDTH)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return encode(
    new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    info.width,
    info.height,
    BLURHASH_X_COMPONENTS,
    BLURHASH_Y_COMPONENTS,
  );
}

/** A 1080 by 1350 placeholder: a flat issue-color field with a centred bg-colored circle, its 320-wide copy and its BlurHash. */
export async function seedPostImage(input: {
  issueColorLight: string;
  bgLight: string;
}): Promise<SeedImage> {
  const field = hexColor(input.issueColorLight, 'issueColorLight');
  const circleFill = hexColor(input.bgLight, 'bgLight');
  const circle = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(IMAGE_WIDTH)}" height="${String(IMAGE_HEIGHT)}">` +
      `<circle cx="${String(IMAGE_WIDTH / 2)}" cy="${String(IMAGE_HEIGHT / 2)}" r="${String(CIRCLE_RADIUS)}" fill="${circleFill}"/></svg>`,
  );
  // No withMetadata call, so nothing is carried over (D-250).
  const w1080 = await sharp({
    create: { width: IMAGE_WIDTH, height: IMAGE_HEIGHT, channels: 3, background: field },
  })
    .composite([{ input: circle }])
    .jpeg(JPEG)
    .toBuffer();
  const [w320, blurhash] = await Promise.all([thumbOf(w1080), blurhashOf(w1080)]);
  return {
    w1080,
    w320,
    width: IMAGE_WIDTH,
    height: IMAGE_HEIGHT,
    blurhash,
    sha256: sha256Hex(w1080),
  };
}

/** The committed clip and the poster.jpg and 320.jpg made from its committed poster frame. */
export async function seedVideoObjects(): Promise<SeedVideo> {
  const [mp4, frame] = await Promise.all([readFile(VIDEO_FILE), readFile(POSTER_FILE)]);
  const poster = await sharp(frame)
    .resize(IMAGE_WIDTH, null, { withoutEnlargement: true })
    .jpeg(JPEG)
    .toBuffer();
  const [w320, blurhash] = await Promise.all([thumbOf(poster), blurhashOf(poster)]);
  return {
    mp4,
    poster,
    w320,
    width: VIDEO_WIDTH,
    height: VIDEO_HEIGHT,
    durationMs: VIDEO_DURATION_MS,
    blurhash,
    sha256: sha256Hex(mp4),
  };
}

/**
 * The worker's difference hash of a photo (D-353), as the signed 64-bit decimal string a message's
 * `media.dhash` stores: bit (8 × row + col) is 1 when pixel col of a 9 by 8 greyscale copy is
 * brighter than pixel col + 1.
 */
export async function seedPhotoDhash(image: Buffer): Promise<string> {
  const { data, info } = await sharp(image)
    .autoOrient()
    .greyscale()
    .resize(DHASH_COLUMNS, DHASH_ROWS, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sum = 0n;
  for (let row = 0; row < DHASH_ROWS; row += 1) {
    for (let col = 0; col < DHASH_COLUMNS - 1; col += 1) {
      const left = data[(row * DHASH_COLUMNS + col) * info.channels] ?? 0;
      const right = data[(row * DHASH_COLUMNS + col + 1) * info.channels] ?? 0;
      if (left > right) {
        sum += 1n << BigInt(8 * row + col);
      }
    }
  }
  return BigInt.asIntN(64, sum).toString();
}

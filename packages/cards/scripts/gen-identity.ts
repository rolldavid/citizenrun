import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { renderCardPng } from '../src/server/render-png.ts';
import { identityImages } from './identity-images.tsx';
import type { IdentityImage } from './identity-images.tsx';

// DS-identity-assets: writes the identity images from their drawings:
//
//   pnpm --filter @citizenrun/cards exec tsx scripts/gen-identity.ts
//
// The files are committed. A test draws each again and compares it with the committed file.

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPOSITORY_ROOT = resolve(PACKAGE_ROOT, '../..');
const FONT_DIR = join(PACKAGE_ROOT, 'assets/fonts');

/** The PNG bytes of one image: with its alpha channel, or flattened where none is allowed. */
export async function renderIdentityImage(image: IdentityImage): Promise<Uint8Array> {
  const png = await renderCardPng(image.element, {
    width: image.width,
    height: image.height,
    fontDir: FONT_DIR,
  });
  const encoder = image.alpha ? sharp(png) : sharp(png).removeAlpha();
  return new Uint8Array(await encoder.png({ compressionLevel: 9 }).toBuffer());
}

/** Writes every identity image under `root` and returns the paths written. */
export async function writeIdentityImages(root: string = REPOSITORY_ROOT): Promise<string[]> {
  const written: string[] = [];
  for (const image of identityImages()) {
    const path = join(root, image.file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, await renderIdentityImage(image));
    written.push(image.file);
  }
  return written;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  for (const file of await writeIdentityImages()) {
    process.stdout.write(`${file}\n`);
  }
}

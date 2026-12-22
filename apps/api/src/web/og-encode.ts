import sharp from 'sharp';

// E-WEB-14: the bytes the image route serves, made from the card renderer's PNG. Both encodings
// are lossless, so every pixel is the renderer's.

/** The encodings of an image: PNG for link previews and shares, WebP for a public page's hero. */
export type OgEncoding = 'png' | 'webp';

/** The Content-Type of each encoding. */
export const OG_CONTENT_TYPES: Readonly<Record<OgEncoding, string>> = {
  png: 'image/png',
  webp: 'image/webp',
};

/** The deflate level of a served PNG: the smallest file the format allows without a palette. */
const PNG_COMPRESSION_LEVEL = 9;
/** The WebP encoder's effort, from 0 to 6: the smallest lossless file. */
const WEBP_EFFORT = 6;

/**
 * The renderer's PNG in the asked encoding. A fully opaque image loses its alpha channel, which
 * holds nothing then; one with any transparent pixel keeps it.
 */
export async function encodeOgImage(png: Uint8Array, encoding: OgEncoding): Promise<Uint8Array> {
  const { isOpaque } = await sharp(png).stats();
  const pixels = isOpaque ? sharp(png).removeAlpha() : sharp(png);
  const encoded =
    encoding === 'webp'
      ? await pixels.webp({ lossless: true, effort: WEBP_EFFORT }).toBuffer()
      : await pixels.png({ compressionLevel: PNG_COMPRESSION_LEVEL }).toBuffer();
  return new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
}

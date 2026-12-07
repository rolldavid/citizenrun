// The flat color a photo's box shows while the photo loads (C-MediaCarousel, D-038): the average
// color its BlurHash carries, read from the string itself. The color comes from the photo, so it is
// worked out and never written down.

/** The 83 characters a BlurHash is written in, in the order of their values. */
const ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

/** The value of each character. */
const VALUES: ReadonlyMap<string, number> = new Map(
  Array.from(ALPHABET, (character, value) => [character, value]),
);

/** Where the average color is written: four characters after the size flag and the largest value. */
const COLOR_START = 2;
const COLOR_END = 6;

/** The whole number a run of characters holds, or null where one of them is no BlurHash character. */
function decode(characters: string): number | null {
  let value = 0;
  for (const character of characters) {
    const digit = VALUES.get(character);
    if (digit === undefined) {
      return null;
    }
    value = value * ALPHABET.length + digit;
  }
  return value;
}

/** The average color of a BlurHash (its DC component) as '#rrggbb', or null when the string is not a valid BlurHash. */
export function averageColor(blurhash: string | null): string | null {
  if (blurhash === null || blurhash.length < COLOR_END) {
    return null;
  }
  // Every character counts, not the four that hold the color alone: a damaged string has no color.
  if (decode(blurhash) === null) {
    return null;
  }
  const flag = decode(blurhash.slice(0, 1));
  if (flag === null) {
    return null;
  }
  const numX = (flag % 9) + 1;
  const numY = Math.floor(flag / 9) + 1;
  if (blurhash.length !== 4 + 2 * numX * numY) {
    return null;
  }
  // The four characters hold the color as it is shown: red, green and blue, eight bits each.
  const rgb = decode(blurhash.slice(COLOR_START, COLOR_END));
  if (rgb === null || rgb > 0xffffff) {
    return null;
  }
  return `#${rgb.toString(16).padStart(6, '0')}`;
}

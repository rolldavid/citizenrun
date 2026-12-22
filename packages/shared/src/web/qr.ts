// L-qr-encode: a pure QR Code encoder (ISO/IEC 18004) for the "Get the app" popover. Byte mode,
// error correction level M, versions 1 to 10, the standard's mask choice, no quiet zone (D-534).
// Constant tables and function declarations only, so a bundler can drop the file where it is unused.

/** L-qr-encode: the bytes a level M symbol holds in byte mode, for versions 1 to 10 (index 0 unused). */
const CAPACITY_M: readonly number[] = [0, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213];

/** L-qr-encode: level M blocks per version: [error codewords per block, group 1 blocks, group 1 data
 *  codewords, group 2 blocks, group 2 data codewords] (index 0 unused). */
const BLOCKS_M: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 0, 0, 0],
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
];

/** L-qr-encode: the alignment pattern centres per version (index 0 unused; version 1 has none). */
const ALIGNMENT_CENTERS: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

/** L-qr-encode: the light bits after the interleaved codewords, per version (index 0 unused). */
const REMAINDER_BITS: readonly number[] = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

const MAX_VERSION = 10;
const GF_POLYNOMIAL = 0x11d;
const FORMAT_GENERATOR = 0x537;
const FORMAT_MASK = 0x5412;
const VERSION_GENERATOR = 0x1f25;
const LEVEL_M_INDICATOR = 0b00;
const PAD_CODEWORDS: readonly number[] = [0xec, 0x11];
const REPLACEMENT_CHARACTER = [0xef, 0xbf, 0xbd];

type Grid = boolean[][];

/** The UTF-8 bytes of a text; a lone surrogate becomes U+FFFD. */
function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0xd800 && cp <= 0xdfff) {
      bytes.push(...REPLACEMENT_CHARACTER);
    } else if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return bytes;
}

function at<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) {
    throw new RangeError('encodeQr: index out of range');
  }
  return value;
}

function chooseVersion(byteCount: number): number {
  for (let v = 1; v <= MAX_VERSION; v += 1) {
    if (byteCount <= at(CAPACITY_M, v)) {
      return v;
    }
  }
  throw new RangeError('encodeQr: text does not fit version 10');
}

function dataCodewordCount(version: number): number {
  const [, g1, d1, g2, d2] = at(BLOCKS_M, version);
  return g1 * d1 + g2 * d2;
}

function pushBits(bits: number[], value: number, length: number): void {
  for (let i = length - 1; i >= 0; i -= 1) {
    bits.push((value >>> i) & 1);
  }
}

/** The data codewords: mode, count, bytes, terminator, padding to a byte, then the pad codewords. */
function dataCodewords(bytes: readonly number[], version: number): number[] {
  const capacityBits = dataCodewordCount(version) * 8;
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) {
    pushBits(bits, byte, 8);
  }
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i += 1) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | at(bits, i + b);
    }
    codewords.push(byte);
  }
  for (let pad = 0; codewords.length < capacityBits / 8; pad += 1) {
    codewords.push(at(PAD_CODEWORDS, pad % 2));
  }
  return codewords;
}

/** Multiplication in GF(256) over the primitive polynomial 0x11D. */
function gfMultiply(a: number, b: number): number {
  let product = 0;
  let x = a;
  let y = b;
  while (y !== 0) {
    if ((y & 1) !== 0) {
      product ^= x;
    }
    x <<= 1;
    if ((x & 0x100) !== 0) {
      x ^= GF_POLYNOMIAL;
    }
    y >>>= 1;
  }
  return product;
}

/** The generator polynomial for `degree` error codewords, highest power first: the product of (x - α^i). */
function generatorPolynomial(degree: number): number[] {
  let poly = [1];
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    const next: number[] = [];
    for (let j = 0; j <= poly.length; j += 1) {
      const shifted = j < poly.length ? at(poly, j) : 0;
      const scaled = j > 0 ? gfMultiply(at(poly, j - 1), root) : 0;
      next.push(shifted ^ scaled);
    }
    poly = next;
    root = gfMultiply(root, 2);
  }
  return poly;
}

/** The remainder of data(x) · x^n divided by the generator: the block's error codewords. */
function errorCodewords(data: readonly number[], generator: readonly number[]): number[] {
  const degree = generator.length - 1;
  const remainder: number[] = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ at(remainder, 0);
    remainder.shift();
    remainder.push(0);
    for (let i = 0; i < degree; i += 1) {
      remainder[i] = at(remainder, i) ^ gfMultiply(at(generator, i + 1), factor);
    }
  }
  return remainder;
}

/** Splits the data into blocks, adds each block's error codewords and interleaves both. */
function finalCodewords(data: readonly number[], version: number): number[] {
  const [ecPerBlock, g1, d1, g2, d2] = at(BLOCKS_M, version);
  const generator = generatorPolynomial(ecPerBlock);
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  const sizes = [...new Array<number>(g1).fill(d1), ...new Array<number>(g2).fill(d2)];
  for (const size of sizes) {
    const block = data.slice(offset, offset + size);
    offset += size;
    dataBlocks.push(block);
    ecBlocks.push(errorCodewords(block, generator));
  }
  const result: number[] = [];
  const longest = Math.max(d1, d2);
  for (let column = 0; column < longest; column += 1) {
    for (const block of dataBlocks) {
      if (column < block.length) {
        result.push(at(block, column));
      }
    }
  }
  for (let column = 0; column < ecPerBlock; column += 1) {
    for (const block of ecBlocks) {
      result.push(at(block, column));
    }
  }
  return result;
}

function emptyGrid(size: number): Grid {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
}

function setModule(grid: Grid, row: number, column: number, dark: boolean): void {
  const line = at(grid, row);
  if (column < 0 || column >= line.length) {
    throw new RangeError('encodeQr: index out of range');
  }
  line[column] = dark;
}

function getModule(grid: Grid, row: number, column: number): boolean {
  return at(at(grid, row), column);
}

/** Draws the finder patterns, separators, timing patterns, alignment patterns and the dark module,
 *  and reserves the format and version areas. */
function drawFunctionPatterns(modules: Grid, isFunction: Grid, version: number): void {
  const size = modules.length;
  const mark = (row: number, column: number, dark: boolean): void => {
    setModule(modules, row, column, dark);
    setModule(isFunction, row, column, true);
  };
  for (let i = 0; i < size; i += 1) {
    mark(6, i, i % 2 === 0);
    mark(i, 6, i % 2 === 0);
  }
  for (const [top, left] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const) {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const row = top + dy;
        const column = left + dx;
        if (row < 0 || row >= size || column < 0 || column >= size) {
          continue;
        }
        const inside = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const ring = dy === 0 || dy === 6 || dx === 0 || dx === 6;
        const core = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
        mark(row, column, inside && (ring || core));
      }
    }
  }
  const centers = at(ALIGNMENT_CENTERS, version);
  const last = centers.length - 1;
  centers.forEach((row, i) => {
    centers.forEach((column, j) => {
      const onFinder = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
      if (onFinder) {
        return;
      }
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          mark(row + dy, column + dx, Math.max(Math.abs(dy), Math.abs(dx)) !== 1);
        }
      }
    });
  });
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      mark(8, i, false);
      mark(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    mark(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i += 1) {
    mark(size - 1 - i, 8, false);
  }
  // The dark module at (4v + 9, 8) stays light until drawFormatBits writes it, as the reference reads the
  // symbol while choosing the mask.
  mark(4 * version + 9, 8, false);
  if (version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      mark(b, a, false);
      mark(a, b, false);
    }
  }
}

/** Places the codeword bits in the standard zigzag, skipping column 6 and every function module; the
 *  REMAINDER_BITS modules left over stay light. */
function placeCodewords(
  modules: Grid,
  isFunction: Grid,
  codewords: readonly number[],
  version: number,
): void {
  const size = modules.length;
  const bitCount = codewords.length * 8;
  let index = 0;
  let free = 0;
  let right = size - 1;
  while (right >= 1) {
    if (right === 6) {
      right = 5;
    }
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let k = 0; k < 2; k += 1) {
        const column = right - k;
        if (getModule(isFunction, row, column)) {
          continue;
        }
        free += 1;
        if (index < bitCount) {
          const byte = at(codewords, index >>> 3);
          setModule(modules, row, column, ((byte >>> (7 - (index & 7))) & 1) === 1);
          index += 1;
        }
      }
    }
    right -= 2;
  }
  if (free !== bitCount + at(REMAINDER_BITS, version)) {
    throw new RangeError('encodeQr: the data modules do not match the version');
  }
}

function maskApplies(mask: number, i: number, j: number): boolean {
  switch (mask) {
    case 0:
      return (i + j) % 2 === 0;
    case 1:
      return i % 2 === 0;
    case 2:
      return j % 3 === 0;
    case 3:
      return (i + j) % 3 === 0;
    case 4:
      return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
    case 5:
      return ((i * j) % 2) + ((i * j) % 3) === 0;
    case 6:
      return (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
    default:
      return (((i + j) % 2) + ((i * j) % 3)) % 2 === 0;
  }
}

function applyMask(modules: Grid, isFunction: Grid, mask: number): void {
  const size = modules.length;
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j < size; j += 1) {
      if (!getModule(isFunction, i, j) && maskApplies(mask, i, j)) {
        setModule(modules, i, j, !getModule(modules, i, j));
      }
    }
  }
}

function formatBits(mask: number): number {
  const data = (LEVEL_M_INDICATOR << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i += 1) {
    remainder = (remainder << 1) ^ ((remainder >>> 9) * FORMAT_GENERATOR);
  }
  return ((data << 10) | remainder) ^ FORMAT_MASK;
}

function drawFormatBits(modules: Grid, mask: number): void {
  const size = modules.length;
  const bits = formatBits(mask);
  const bit = (i: number): boolean => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i += 1) {
    setModule(modules, i, 8, bit(i));
  }
  setModule(modules, 7, 8, bit(6));
  setModule(modules, 8, 8, bit(7));
  setModule(modules, 8, 7, bit(8));
  for (let i = 9; i < 15; i += 1) {
    setModule(modules, 8, 14 - i, bit(i));
  }
  for (let i = 0; i < 8; i += 1) {
    setModule(modules, 8, size - 1 - i, bit(i));
  }
  for (let i = 8; i < 15; i += 1) {
    setModule(modules, size - 15 + i, 8, bit(i));
  }
  setModule(modules, size - 8, 8, true);
}

function drawVersionBits(modules: Grid, version: number): void {
  if (version < 7) {
    return;
  }
  const size = modules.length;
  let remainder = version;
  for (let i = 0; i < 12; i += 1) {
    remainder = (remainder << 1) ^ ((remainder >>> 11) * VERSION_GENERATOR);
  }
  const bits = (version << 12) | remainder;
  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setModule(modules, b, a, dark);
    setModule(modules, a, b, dark);
  }
}

/** The modules of one row or column, read as a line. */
function lines(modules: Grid): boolean[][] {
  const size = modules.length;
  const result: boolean[][] = modules.map((row) => [...row]);
  for (let j = 0; j < size; j += 1) {
    result.push(modules.map((row) => at(row, j)));
  }
  return result;
}

const FINDER_LIKE: readonly boolean[] = [true, false, true, true, true, false, true];

/** True when the modules from `start` up to `end` are light; a module outside the symbol counts as light. */
function lightBetween(line: readonly boolean[], start: number, end: number): boolean {
  for (let k = Math.max(start, 0); k < Math.min(end, line.length); k += 1) {
    if (at(line, k)) {
      return false;
    }
  }
  return true;
}

function finderLikeAt(line: readonly boolean[], start: number): boolean {
  return FINDER_LIKE.every((dark, n) => at(line, start + n) === dark);
}

/** Rule 3: 40 for each 1011101 with four light modules before or after it. After a counted occurrence the
 *  search resumes past it, as the reference encoder reads the rule. */
function finderLikeScore(line: readonly boolean[]): number {
  const width = FINDER_LIKE.length;
  let score = 0;
  let k = 0;
  while (k + width <= line.length) {
    if (!finderLikeAt(line, k)) {
      k += 1;
      continue;
    }
    if (lightBetween(line, k - 4, k) || lightBetween(line, k + width, k + width + 4)) {
      score += 40;
      k += width;
    } else {
      k += 4;
    }
  }
  return score;
}

/** The standard's four penalty rules, summed. */
function penalty(modules: Grid): number {
  const size = modules.length;
  let score = 0;
  for (const line of lines(modules)) {
    // rule 1: runs of five or more of one color
    let run = 1;
    for (let k = 1; k <= size; k += 1) {
      if (k < size && at(line, k) === at(line, k - 1)) {
        run += 1;
        continue;
      }
      if (run >= 5) {
        score += 3 + (run - 5);
      }
      run = 1;
    }
    score += finderLikeScore(line);
  }
  // rule 2: 2×2 blocks of one color
  for (let i = 0; i + 1 < size; i += 1) {
    for (let j = 0; j + 1 < size; j += 1) {
      const c = getModule(modules, i, j);
      if (
        c === getModule(modules, i, j + 1) &&
        c === getModule(modules, i + 1, j) &&
        c === getModule(modules, i + 1, j + 1)
      ) {
        score += 3;
      }
    }
  }
  // rule 4: the share of dark modules away from half
  let dark = 0;
  for (const row of modules) {
    for (const module of row) {
      if (module) {
        dark += 1;
      }
    }
  }
  const share = dark / (size * size);
  score += 10 * Math.trunc(Math.abs(share * 100 - 50) / 5);
  return score;
}

function copyGrid(grid: Grid): Grid {
  return grid.map((row) => [...row]);
}

/** The QR Code symbol of `text` as a square matrix: true is a dark module. No quiet zone. Throws RangeError when the text does not fit version 10. */
export function encodeQr(text: string): boolean[][] {
  const bytes = utf8Bytes(text);
  const version = chooseVersion(bytes.length);
  const codewords = finalCodewords(dataCodewords(bytes, version), version);
  const size = 17 + 4 * version;
  const base = emptyGrid(size);
  const isFunction = emptyGrid(size);
  drawFunctionPatterns(base, isFunction, version);
  placeCodewords(base, isFunction, codewords, version);
  // The mask is chosen with the format and version areas and the dark module still light, then they are
  // written: the reference encoder's reading of the evaluation (L-qr-encode).
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = copyGrid(base);
    applyMask(candidate, isFunction, mask);
    const score = penalty(candidate);
    if (score < bestScore) {
      bestMask = mask;
      bestScore = score;
    }
  }
  const best = copyGrid(base);
  applyMask(best, isFunction, bestMask);
  drawFormatBits(best, bestMask);
  drawVersionBits(best, version);
  return best;
}

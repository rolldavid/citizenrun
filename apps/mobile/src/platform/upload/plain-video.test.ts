import { describe, expect, it } from 'vitest';

import { plainVideo } from './plain-video';

// Small files made here, with a place, a day or a maker's name in every spot where phones, cameras and
// browsers write them. None of them may be found afterwards, and nothing else may have changed.

const PLACE = '+40.7128-074.0060/';
const DAY = 'day-of-the-video';
const MAKER = 'maker-of-the-camera';
const TOLD = [PLACE, DAY, MAKER];

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const join = (...parts: Uint8Array[]): Uint8Array => {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
};
const u32 = (...values: number[]): Uint8Array => {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  for (const [index, value] of values.entries()) view.setUint32(index * 4, value);
  return bytes;
};
const find = (all: Uint8Array, part: Uint8Array): number => {
  for (let at = 0; at + part.length <= all.length; at += 1) {
    if (part.every((byte, index) => all[at + index] === byte)) return at;
  }
  return -1;
};
const holds = (all: Uint8Array, value: string): boolean => find(all, text(value)) >= 0;

async function cleaned(file: Uint8Array): Promise<Uint8Array | null> {
  const patches = await plainVideo({
    size: file.length,
    read: (at, length) => Promise.resolve(file.slice(at, at + length)),
  });
  if (patches === null) return null;
  const after = file.slice();
  for (const { at, bytes } of patches) after.set(bytes, at);
  return after;
}

// ---- MP4 and MOV

const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const body = join(...parts);
  return join(u32(body.length + 8), text(type), body);
};
const TIMES = u32(0xe1234567, 0xe1234568);
const handler = (kind: string) => box('hdlr', u32(0, 0), text(kind), u32(0, 0, 0), text(MAKER));

type Track = { kind: string; sizes: number[]; at: number };
const track = ({ kind, sizes, at }: Track): Uint8Array =>
  box(
    'trak',
    box('tkhd', u32(0), TIMES, u32(1, 0, 90_000)),
    box('udta', box('\u00a9xyz'.slice(1).padStart(4, 'x'), text(PLACE))),
    box('meta', text(DAY)),
    box(
      'mdia',
      box('mdhd', u32(0), TIMES, u32(90_000, 90_000)),
      handler(kind),
      box(
        'minf',
        box('vmhd', u32(1, 0, 0)),
        handler('dhlr'),
        box(
          'stbl',
          box(
            'stsd',
            u32(0, 1),
            kind === 'vide'
              ? box(
                  'avc1',
                  new Uint8Array(12),
                  text('acme'),
                  new Uint8Array(26),
                  text(MAKER.padEnd(32, ' ')),
                  u32(0x0018ffff),
                )
              : box('mp4a', new Uint8Array(28)),
          ),
          box('stsc', u32(0, 1, 1, sizes.length, 1)),
          box('stsz', u32(0, 0, sizes.length, ...sizes)),
          box('stco', u32(0, 1, at)),
        ),
      ),
    ),
  );

const PICTURE = text('the-picture-itself');
const SOUND = text('the-sound');
const TIMED = [text(`gps ${PLACE}`), text(`at ${DAY}`)];

function movie({
  brand = 'isom',
  isTableFirst = false,
  extra = [] as Uint8Array[],
} = {}): Uint8Array {
  const head = box('ftyp', text(brand), u32(0));
  const data = box('mdat', PICTURE, ...TIMED, SOUND);
  const table = (from: number): Uint8Array =>
    box(
      'moov',
      box('mvhd', u32(0), TIMES, u32(1_000, 5_000)),
      track({ kind: 'vide', sizes: [PICTURE.length], at: from }),
      track({
        kind: 'meta',
        sizes: TIMED.map(({ length }) => length),
        at: from + PICTURE.length,
      }),
      track({
        kind: 'soun',
        sizes: [SOUND.length],
        at: from + PICTURE.length + join(...TIMED).length,
      }),
      box('udta', box('loci', text(PLACE)), box('XMP_', text(DAY)), u32(0)),
      box(
        'meta',
        box('keys', text('com.apple.quicktime.location.ISO6709')),
        box('ilst', text(PLACE)),
      ),
      box('uuid', new Uint8Array(16), text(MAKER)),
    );
  const before = head.length + (isTableFirst ? table(0).length : 0);
  const parts = isTableFirst ? [table(before + 8), data] : [data, table(before + 8)];
  return join(head, ...parts, ...extra);
}

describe('an MP4 or a MOV', () => {
  it.each([
    ['from a phone', movie()],
    ['with its table first', movie({ isTableFirst: true })],
    [
      'with more behind it',
      movie({ brand: 'qt  ', extra: [box('uuid', text(PLACE)), box('free', text(DAY))] }),
    ],
  ])(
    '%s keeps its picture and its sound in their place, and tells nothing',
    async (_name, file) => {
      for (const told of [PLACE, DAY, MAKER, 'com.apple.quicktime.location']) {
        expect(holds(file, told)).toBe(true);
      }
      const after = await cleaned(file);
      if (after === null) throw new Error('the file was not read');
      for (const told of [...TOLD, 'com.apple.quicktime.location', 'gps ', 'acme']) {
        expect(holds(after, told)).toBe(false);
      }
      expect(find(after, TIMES)).toBe(-1);
      expect(after).toHaveLength(file.length);
      for (const part of [PICTURE, SOUND]) expect(find(after, part)).toBe(find(file, part));
      // Whoever plays it finds the same boxes in the same places.
      expect(await cleaned(after)).toEqual(after);
    },
  );

  it('reads the parts that say something, and never the picture', async () => {
    const large = new Uint8Array(5_000_000);
    const file = join(movie({ isTableFirst: true }), box('mdat', large));
    let most = 0;
    await plainVideo({
      size: file.length,
      read: (at, length) => {
        most = Math.max(most, length);
        return Promise.resolve(file.slice(at, at + length));
      },
    });
    expect(most).toBeLessThan(10_000);
  });

  it.each([
    ['cut off', movie().slice(0, -5)],
    ['without a table', join(box('ftyp', text('isom')), box('mdat', PICTURE))],
    ['with a packed table', join(box('ftyp', text('isom')), box('moov', box('cmov', text('x'))))],
    ['with a table of nothing', join(box('ftyp', text('isom')), box('moov', box('trak')))],
    [
      'in pieces, with a track that is neither picture nor sound',
      join(
        box('ftyp', text('isom')),
        box('moov', box('mvex'), track({ kind: 'meta', sizes: [], at: 0 })),
      ),
    ],
    [
      'whose track lies outside of it',
      join(box('ftyp', text('isom')), box('moov', track({ kind: 'gpmd', sizes: [9], at: 99_999 }))),
    ],
    ['that is none', text('something else entirely')],
    ['that is empty', new Uint8Array(0)],
  ])('one %s is not taken for clean', async (_name, file) => {
    expect(await cleaned(file)).toBeNull();
  });
});

// ---- WebM

const bytesOf = (id: number): Uint8Array => {
  const all = [24, 16, 8, 0].map((shift) => Math.floor(id / 2 ** shift) % 256);
  return new Uint8Array(all.slice(all.findIndex((byte) => byte !== 0)));
};
const OPEN = new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
const element = (id: number, ...parts: Uint8Array[]): Uint8Array => {
  const body = join(...parts);
  const length =
    body.length < 127
      ? new Uint8Array([0x80 + body.length])
      : join(new Uint8Array([0x10]), u32(body.length).slice(1));
  return join(bytesOf(id), length, body);
};
const openElement = (id: number, ...parts: Uint8Array[]): Uint8Array =>
  join(bytesOf(id), OPEN, ...parts);
const DATE = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);

function webm({ isOpen = false, trackType = 1 } = {}): Uint8Array {
  const make = isOpen ? openElement : element;
  const cluster = (part: Uint8Array): Uint8Array =>
    make(0x1f43b675, element(0xe7, new Uint8Array([0])), element(0xa3, part));
  return join(
    element(0x1a45dfa3, element(0x4282, text('webm'))),
    make(
      0x18538067,
      element(
        0x1549a966,
        element(0x2ad7b1, new Uint8Array([15, 66, 64])),
        element(0x4461, DATE),
        element(0x7ba9, text(DAY)),
        element(0x4d80, text(MAKER)),
        element(0x5741, text(MAKER)),
      ),
      element(
        0x1654ae6b,
        element(
          0xae,
          element(0xd7, new Uint8Array([1])),
          element(0x83, new Uint8Array([trackType])),
          element(0x536e, text(MAKER)),
          element(0x86, text('V_VP9')),
        ),
      ),
      cluster(PICTURE),
      cluster(SOUND),
      element(0x1254c367, element(0x7373, text(`LOCATION ${PLACE.padEnd(200, ' ')}`))),
      element(0x1941a469, text(PLACE)),
    ),
  );
}

describe('a WebM', () => {
  it.each([
    ['with its lengths', webm()],
    ['as a browser records it, without them', webm({ isOpen: true })],
  ])(
    '%s keeps its picture and its sound in their place, and tells nothing',
    async (_name, file) => {
      for (const told of TOLD) expect(holds(file, told)).toBe(true);
      const after = await cleaned(file);
      if (after === null) throw new Error('the file was not read');
      for (const told of [...TOLD, 'LOCATION']) expect(holds(after, told)).toBe(false);
      expect(find(after, DATE)).toBe(-1);
      expect(after).toHaveLength(file.length);
      for (const part of [PICTURE, SOUND, text('V_VP9')]) {
        expect(find(after, part)).toBe(find(file, part));
      }
      expect(await cleaned(after)).toEqual(after);
    },
  );

  it.each([
    ['cut off', webm().slice(0, -5)],
    ['with a track of words', webm({ trackType: 17 })],
    ['without tracks', join(element(0x1a45dfa3), element(0x18538067, element(0x1f43b675)))],
  ])('one %s is not taken for clean', async (_name, file) => {
    expect(await cleaned(file)).toBeNull();
  });
});

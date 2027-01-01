import { Unreadable, blankAt, viewOf } from './plain-bytes';
import type { Patch, VideoBytes } from './plain-bytes';

// The MP4 and MOV half of plain-video.ts: a file of boxes, each with its length and its kind. All of what
// is not known to belong to the picture or the sound becomes free space of the same length.

type Box = { type: string; start: number; body: number; end: number };

const HEADER = 8;
const LONG_HEADER = 16;
const TYPE_AT = 4;
const TIMES_AT = 4;
/** The table of a video is some hundred kilobytes; one of this size is none that a phone has made. */
const TABLE_MOST = 64 * 1024 * 1024;
const TOP: ReadonlySet<string> = new Set(
  'ftyp styp moov mdat moof mfra sidx free skip wide'.split(' '),
);
/** What stays in each part. */
const KEPT: Readonly<Record<string, ReadonlySet<string>>> = {
  moov: new Set('mvhd trak mvex iods'.split(' ')),
  trak: new Set('tkhd mdia edts tref tapt load'.split(' ')),
  mdia: new Set('mdhd hdlr minf elng'.split(' ')),
  minf: new Set('vmhd smhd gmhd hdlr dinf stbl'.split(' ')),
};
const TIMED: ReadonlySet<string> = new Set(['mvhd', 'tkhd', 'mdhd']);
const DRAWN: ReadonlySet<string> = new Set(['vide', 'soun']);
/** From the start of a description: four letters of the maker, and of a picture what encoded it. */
const MAKER = { at: 20, length: 4 } as const;
const ENCODER = { at: 50, length: 32 } as const;

function typeAt(view: DataView, at: number): string {
  return String.fromCharCode(...[0, 1, 2, 3].map((index) => view.getUint8(at + index)));
}

/** The box whose header begins at `at` in the bytes; its places are counted from `base`. */
function boxAt(view: DataView, at: number, base: number, end: number): Box {
  const short = view.getUint32(at);
  const isLong = short === 1;
  const header = isLong ? LONG_HEADER : HEADER;
  const start = base + at;
  if (start + header > end) throw new Unreadable();
  const size = isLong ? Number(view.getBigUint64(at + HEADER)) : short === 0 ? end - start : short;
  if (size < header || start + size > end) throw new Unreadable();
  return { type: typeAt(view, at + TYPE_AT), start, body: start + header, end: start + size };
}

function childrenOf(view: DataView, from: number, to: number): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at < to) {
    // QuickTime may close a list with a zero of four bytes.
    if (to - at < HEADER) {
      if (to - at === 4 && view.getUint32(at) === 0) break;
      throw new Unreadable();
    }
    const box = boxAt(view, at, 0, to);
    found.push(box);
    at = box.end;
  }
  return found;
}

/** An empty place of the same length: whoever plays the file passes over it. */
function blank(bytes: Uint8Array, box: Box): void {
  bytes.fill(0, box.body, box.end);
  bytes.set([0x66, 0x72, 0x65, 0x65], box.start + TYPE_AT); // free
}

/** Where the parts of a track lie that is neither picture nor sound. */
function placesOf(view: DataView, table: readonly Box[]): { at: number; length: number }[] {
  const one = (type: string): Box | undefined => table.find((box) => box.type === type);
  const [sizes, groups] = [one('stsz'), one('stsc')];
  const places = one('stco') ?? one('co64');
  if (sizes === undefined || groups === undefined || places === undefined) throw new Unreadable();
  const same = view.getUint32(sizes.body + 4);
  const samples = view.getUint32(sizes.body + 8);
  const groupCount = view.getUint32(groups.body + 4);
  const placeCount = view.getUint32(places.body + 4);
  const width = places.type === 'co64' ? 8 : 4;
  if (
    (same === 0 && sizes.body + 12 + samples * 4 > sizes.end) ||
    groups.body + 8 + groupCount * 12 > groups.end ||
    places.body + 8 + placeCount * width > places.end
  ) {
    throw new Unreadable();
  }
  const found: { at: number; length: number }[] = [];
  let sample = 0;
  let group = 0;
  for (let place = 0; place < placeCount; place += 1) {
    const nextFirst = groups.body + 8 + (group + 1) * 12;
    if (group + 1 < groupCount && view.getUint32(nextFirst) === place + 1) group += 1;
    if (groupCount === 0) throw new Unreadable();
    const held = view.getUint32(groups.body + 8 + group * 12 + 4);
    let length = 0;
    for (let index = 0; index < held && sample < samples; index += 1, sample += 1) {
      length += same === 0 ? view.getUint32(sizes.body + 12 + sample * 4) : same;
    }
    const entry = places.body + 8 + place * width;
    const at = width === 8 ? Number(view.getBigUint64(entry)) : view.getUint32(entry);
    if (length > 0) found.push({ at, length });
  }
  if (sample !== samples) throw new Unreadable();
  return found;
}

/** Empties what tells something in the table of a video, and answers what goes from the rest of the file. */
function clean(bytes: Uint8Array, moov: Box): { at: number; length: number }[] {
  const view = viewOf(bytes);
  const gone: { at: number; length: number }[] = [];
  const parts = childrenOf(view, moov.body, moov.end);
  const isInPieces = parts.some(({ type }) => type === 'mvex');
  const inner = (box: Box, path: string): void => {
    for (const child of childrenOf(view, box.body, box.end)) visit(child, path);
  };
  const visit = (box: Box, parent: string): void => {
    // A table that is packed cannot be read here.
    if (box.type === 'cmov') throw new Unreadable();
    if (KEPT[parent]?.has(box.type) !== true) {
      blank(bytes, box);
      return;
    }
    if (TIMED.has(box.type)) {
      const length = view.getUint8(box.body) === 1 ? 16 : 8;
      bytes.fill(0, box.body + TIMES_AT, box.body + TIMES_AT + length);
    } else if (box.type === 'hdlr') {
      // Its name is often that of the camera's maker.
      bytes.fill(0, Math.min(box.body + 24, box.end), box.end);
    } else if (box.type === 'trak') {
      track(box);
    } else if (KEPT[box.type] !== undefined) {
      inner(box, box.type);
    }
  };
  const track = (box: Box): void => {
    const within = (parent: Box | undefined, type: string): Box | undefined =>
      parent === undefined
        ? undefined
        : childrenOf(view, parent.body, parent.end).find((child) => child.type === type);
    const media = within(box, 'mdia');
    const handler = within(media, 'hdlr');
    const table = within(within(media, 'minf'), 'stbl');
    if (handler === undefined || table === undefined) throw new Unreadable();
    const kind = typeAt(view, handler.body + 8);
    const lists = childrenOf(view, table.body, table.end);
    if (!DRAWN.has(kind)) {
      // Where its parts lie in a file of pieces is said elsewhere.
      if (isInPieces) throw new Unreadable();
      gone.push(...placesOf(view, lists));
      blank(bytes, box);
      return;
    }
    const described = lists.find(({ type }) => type === 'stsd');
    if (described === undefined) throw new Unreadable();
    for (const entry of childrenOf(view, described.body + 8, described.end)) {
      const told = kind === 'vide' ? [MAKER, ENCODER] : [MAKER];
      for (const { at, length } of told) {
        const from = entry.start + at;
        if (from + length <= entry.end) bytes.fill(0, from, from + length);
      }
    }
    inner(box, 'trak');
  };
  for (const part of parts) visit(part, 'moov');
  return gone;
}

/** What to overwrite in an MP4 or a MOV. Throws where the file cannot be read well enough to know. */
export async function mp4Patches({ size, read }: VideoBytes): Promise<Patch[]> {
  const patches: Patch[] = [];
  const put = ({ at, length }: { at: number; length: number }): void => {
    if (at + length > size) throw new Unreadable();
    patches.push(...blankAt(at, length));
  };
  let hasTable = false;
  let at = 0;
  while (at < size) {
    const head = await read(at, Math.min(LONG_HEADER, size - at));
    if (head.length < HEADER) throw new Unreadable();
    const box = boxAt(viewOf(head), 0, at, size);
    if (!TOP.has(box.type) || box.type === 'free' || box.type === 'skip') {
      patches.push({ at: at + TYPE_AT, bytes: new Uint8Array([0x66, 0x72, 0x65, 0x65]) });
      put({ at: box.body, length: box.end - box.body });
    } else if (box.type === 'moov') {
      const length = box.end - box.start;
      if (length > TABLE_MOST) throw new Unreadable();
      const bytes = new Uint8Array(length);
      const held = await read(box.start, length);
      if (held.length !== length) throw new Unreadable();
      bytes.set(held);
      const table = { ...box, start: 0, body: box.body - box.start, end: length };
      for (const place of clean(bytes, table)) put(place);
      patches.push({ at: box.start, bytes });
      hasTable = true;
    }
    at = box.end;
  }
  if (!hasTable) throw new Unreadable();
  return patches;
}

import { Unreadable, blankAt } from './plain-bytes';
import type { Patch, VideoBytes } from './plain-bytes';

// The WebM half of plain-video.ts: a file of elements, each with its kind and its length. What tells
// something becomes an empty element of the same length, which every player passes over.

type Element = { id: number; start: number; body: number; end: number; isOpen: boolean };

const ID = {
  head: 0x1a45dfa3,
  segment: 0x18538067,
  info: 0x1549a966,
  tracks: 0x1654ae6b,
  track: 0xae,
  trackType: 0x83,
  cluster: 0x1f43b675,
  empty: 0xec,
} as const;
/** What stays in the segment, besides Info and Tracks: places to jump to, and the picture and sound. */
const KEPT: ReadonlySet<number> = new Set([0x114d9b74, ID.cluster, 0x1c53bb6b]);
/** Of Info: the scale of time and the length. */
const KEPT_INFO: ReadonlySet<number> = new Set([0x2ad7b1, 0x4489]);
/** Of a track: a name, and the name and the addresses of what encoded it. */
const TOLD_OF_TRACK: ReadonlySet<number> = new Set([0x536e, 0x258688, 0x3b4040, 0x26b240, 0xbf]);
const CHECKSUM = 0xbf;
const [PICTURE, SOUND] = [1, 2];
/** The kinds that end a cluster of unknown length: the next one, and what may stand beside it. */
const BESIDE: ReadonlySet<number> = new Set([
  ID.cluster,
  ID.info,
  ID.tracks,
  0x114d9b74,
  0x1c53bb6b,
  0x1254c367,
  0x1941a469,
  0x1043a770,
]);
const HEADER_MOST = 12;
const ID_MOST = 4;
const LENGTH_MOST = 8;

/** How many bytes a number of the format takes, which its first byte says. */
function widthOf(first: number, most: number): number {
  const width = Math.clz32(first) - 23;
  if (first === 0 || width > most) throw new Unreadable();
  return width;
}

/** An empty element over a place: its own length says how much it covers. */
function emptyAt(start: number, end: number): Patch[] {
  const length = end - start;
  if (length < 2) throw new Unreadable();
  const width = Math.min(length - 1, LENGTH_MOST);
  const covers = length - 1 - width;
  const header = new Uint8Array(1 + width);
  header[0] = ID.empty;
  let rest = covers;
  for (let index = width; index > 0; index -= 1) {
    header[index] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  header[1] = (header[1] ?? 0) | (1 << (8 - width));
  return [{ at: start, bytes: header }, ...blankAt(start + 1 + width, covers)];
}

/** What to overwrite in a WebM. Throws where the file cannot be read well enough to know. */
export async function webmPatches({ size, read }: VideoBytes): Promise<Patch[]> {
  const patches: Patch[] = [];

  const elementAt = async (at: number, end: number): Promise<Element> => {
    const head = await read(at, Math.min(HEADER_MOST, end - at));
    const idWidth = widthOf(head[0] ?? 0, ID_MOST);
    const width = widthOf(head[idWidth] ?? 0, LENGTH_MOST);
    const body = at + idWidth + width;
    if (head.length < idWidth + width) throw new Unreadable();
    let id = 0;
    for (const byte of head.subarray(0, idWidth)) id = id * 256 + byte;
    let length = (head[idWidth] ?? 0) & (0xff >> width);
    let isOpen = length === 0xff >> width;
    for (const byte of head.subarray(idWidth + 1, idWidth + width)) {
      length = length * 256 + byte;
      isOpen &&= byte === 0xff;
    }
    if (!isOpen && body + length > end) throw new Unreadable();
    return { id, start: at, body, end: isOpen ? end : body + length, isOpen };
  };
  const childrenOf = async ({ body, end }: Element): Promise<Element[]> => {
    const found: Element[] = [];
    let at = body;
    while (at < end) {
      const element = await elementAt(at, end);
      if (element.isOpen) throw new Unreadable();
      found.push(element);
      at = element.end;
    }
    return found;
  };
  /** A recording as it runs does not know the length of its parts: the next one ends them. */
  const endOfCluster = async (cluster: Element): Promise<number> => {
    let at = cluster.body;
    while (at < cluster.end) {
      const element = await elementAt(at, cluster.end);
      if (BESIDE.has(element.id)) return at;
      if (element.isOpen) throw new Unreadable();
      at = element.end;
    }
    return cluster.end;
  };

  const [head, segment, ...more] = await (async (): Promise<Element[]> => {
    const found: Element[] = [];
    let at = 0;
    while (at < size) {
      const element = await elementAt(at, size);
      found.push(element);
      at = element.end;
    }
    return found;
  })();
  if (head?.id !== ID.head || segment?.id !== ID.segment) throw new Unreadable();
  for (const element of more) patches.push(...emptyAt(element.start, element.end));

  let hasTracks = false;
  let at = segment.body;
  while (at < segment.end) {
    const element = await elementAt(at, segment.end);
    if (element.id === ID.cluster) {
      at = element.isOpen ? await endOfCluster(element) : element.end;
      continue;
    }
    if (element.isOpen) throw new Unreadable();
    at = element.end;
    if (element.id === ID.info) {
      for (const one of await childrenOf(element)) {
        if (!KEPT_INFO.has(one.id)) patches.push(...emptyAt(one.start, one.end));
      }
    } else if (element.id === ID.tracks) {
      hasTracks = true;
      for (const track of await childrenOf(element)) {
        if (track.id === CHECKSUM || track.id === ID.empty) {
          patches.push(...emptyAt(track.start, track.end));
          continue;
        }
        if (track.id !== ID.track) throw new Unreadable();
        const parts = await childrenOf(track);
        const type = parts.find(({ id }) => id === ID.trackType);
        const kind = type === undefined ? undefined : (await read(type.end - 1, 1))[0];
        // The parts of a track of words lie among those of the picture.
        if (kind !== PICTURE && kind !== SOUND) throw new Unreadable();
        for (const part of parts) {
          if (TOLD_OF_TRACK.has(part.id)) patches.push(...emptyAt(part.start, part.end));
        }
      }
    } else if (!KEPT.has(element.id)) {
      patches.push(...emptyAt(element.start, element.end));
    }
  }
  if (!hasTracks) throw new Unreadable();
  return patches;
}

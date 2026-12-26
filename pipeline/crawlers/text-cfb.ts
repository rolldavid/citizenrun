// Pure TypeScript reader for OLE2 / Compound File Binary Format (CFBF) containers used by
// legacy `.xls` and `.doc` government files. Supports v3 (512-byte sectors) and v4 (4096-byte
// sectors), DIFAT chains, FAT, MiniFAT, and directory streams with strict bounds and cycle guards.

const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;
const MAX_REGULAR_SECT = 0xfffffffa;

const HEADER_SIZE = 512;
const DIR_ENTRY_SIZE = 128;
const MAX_STREAM_BYTES = 32_000_000;
const MAX_DIFAT_SECTORS = 2_048;

export class CfbUnreadable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CfbUnreadable';
  }
}

export type CfbEntry = {
  readonly name: string;
  readonly objectType: number;
  readonly startSector: number;
  readonly size: number;
};

export type CfbArchive = {
  readonly majorVersion: number;
  readonly sectorSize: number;
  readonly miniSectorSize: number;
  readonly entries: readonly CfbEntry[];
  readonly getStream: (name: string) => Uint8Array | null;
};

/** True when `bytes` begins with the 8-byte OLE2 / CFBF magic signature. */
export function isCfbBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < CFB_MAGIC.length) return false;
  for (let i = 0; i < CFB_MAGIC.length; i += 1) {
    if (bytes[i] !== CFB_MAGIC[i]) return false;
  }
  return true;
}

function readU16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function isSpecialSector(sid: number): boolean {
  return (
    sid === FREESECT ||
    sid === ENDOFCHAIN ||
    sid === FATSECT ||
    sid === DIFSECT ||
    sid > MAX_REGULAR_SECT
  );
}

function sectorOffset(sid: number, sectorSize: number): number {
  return (sid + 1) * sectorSize;
}

function readSectorChain(
  bytes: Uint8Array,
  fat: readonly number[],
  startSector: number,
  sectorSize: number,
  expectedSize: number | null,
): Uint8Array {
  if (expectedSize === 0 || startSector === ENDOFCHAIN || startSector === FREESECT) {
    return new Uint8Array(0);
  }
  if (expectedSize !== null && expectedSize > MAX_STREAM_BYTES) {
    throw new CfbUnreadable('cfb stream exceeds size limit');
  }
  const chunks: Uint8Array[] = [];
  const visited = new Set<number>();
  let sid = startSector;
  let total = 0;

  while (!isSpecialSector(sid)) {
    if (visited.has(sid)) {
      throw new CfbUnreadable('cycle detected in cfb sector chain');
    }
    visited.add(sid);
    const offset = sectorOffset(sid, sectorSize);
    if (offset < 0 || offset + sectorSize > bytes.byteLength) {
      throw new CfbUnreadable('cfb sector offset out of bounds');
    }
    chunks.push(bytes.subarray(offset, offset + sectorSize));
    total += sectorSize;
    if (total > MAX_STREAM_BYTES + sectorSize) {
      throw new CfbUnreadable('cfb stream chain exceeds size limit');
    }
    if (expectedSize !== null && total >= expectedSize) {
      break;
    }
    const next = fat[sid];
    if (next === undefined) {
      throw new CfbUnreadable('cfb fat chain truncated');
    }
    sid = next;
  }

  const outLen = expectedSize === null ? total : Math.min(expectedSize, total);
  const out = new Uint8Array(outLen);
  let pos = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.byteLength, outLen - pos);
    if (take <= 0) break;
    out.set(chunk.subarray(0, take), pos);
    pos += take;
  }
  return out;
}

function readMiniChain(
  miniStream: Uint8Array,
  miniFat: readonly number[],
  startSector: number,
  miniSectorSize: number,
  expectedSize: number,
): Uint8Array {
  if (expectedSize === 0 || startSector === ENDOFCHAIN || startSector === FREESECT) {
    return new Uint8Array(0);
  }
  if (expectedSize > MAX_STREAM_BYTES) {
    throw new CfbUnreadable('cfb mini stream exceeds size limit');
  }
  const out = new Uint8Array(expectedSize);
  const visited = new Set<number>();
  let sid = startSector;
  let pos = 0;

  while (!isSpecialSector(sid) && pos < expectedSize) {
    if (visited.has(sid)) {
      throw new CfbUnreadable('cycle detected in cfb minifat chain');
    }
    visited.add(sid);
    const offset = sid * miniSectorSize;
    if (offset < 0 || offset + miniSectorSize > miniStream.byteLength) {
      throw new CfbUnreadable('cfb mini sector out of bounds');
    }
    const take = Math.min(miniSectorSize, expectedSize - pos);
    out.set(miniStream.subarray(offset, offset + take), pos);
    pos += take;
    if (pos >= expectedSize) break;
    const next = miniFat[sid];
    if (next === undefined) {
      throw new CfbUnreadable('cfb minifat chain truncated');
    }
    sid = next;
  }

  return out.subarray(0, pos);
}

function decodeEntryName(bytes: Uint8Array, entryOffset: number, nameBytes: number): string {
  const clamped = Math.min(Math.max(0, nameBytes), 64);
  if (clamped < 2) return '';
  // Drop trailing UTF-16LE NUL terminator if present.
  const end =
    bytes[entryOffset + clamped - 2] === 0 && bytes[entryOffset + clamped - 1] === 0
      ? clamped - 2
      : clamped;
  if (end <= 0) return '';
  return new TextDecoder('utf-16le').decode(bytes.subarray(entryOffset, entryOffset + end));
}

/** Parses an OLE2 / CFBF binary buffer into a readable stream archive. */
export function parseCfb(bytes: Uint8Array): CfbArchive {
  if (bytes.byteLength < HEADER_SIZE || !isCfbBuffer(bytes)) {
    throw new CfbUnreadable('invalid cfb header');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const majorVersion = readU16(view, 0x1a);
  const byteOrder = readU16(view, 0x1c);
  if (byteOrder !== 0xfffe) {
    throw new CfbUnreadable('unsupported cfb byte order');
  }
  const sectorShift = readU16(view, 0x1e);
  const miniSectorShift = readU16(view, 0x20);
  if ((majorVersion === 3 && sectorShift !== 9) || (majorVersion === 4 && sectorShift !== 12)) {
    throw new CfbUnreadable(`unexpected cfb sector shift ${String(sectorShift)}`);
  }
  if (miniSectorShift < 4 || miniSectorShift > sectorShift) {
    throw new CfbUnreadable(`unexpected cfb mini sector shift ${String(miniSectorShift)}`);
  }

  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const firstDirSector = readU32(view, 0x30);
  const miniStreamCutoff = readU32(view, 0x38);
  const firstMiniFatSector = readU32(view, 0x3c);
  const firstDifatSector = readU32(view, 0x44);
  const numDifatSectors = readU32(view, 0x48);

  if (bytes.byteLength < sectorSize) {
    throw new CfbUnreadable('cfb buffer shorter than one sector');
  }

  // Collect FAT sector IDs from header DIFAT (109 entries) + optional DIFAT chain.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i += 1) {
    const sid = readU32(view, 0x4c + i * 4);
    if (!isSpecialSector(sid)) {
      fatSectors.push(sid);
    }
  }

  if (numDifatSectors > MAX_DIFAT_SECTORS) {
    throw new CfbUnreadable('too many cfb difat sectors');
  }
  const difatVisited = new Set<number>();
  let difatSid = firstDifatSector;
  let difatCount = 0;
  const entriesPerDifatSector = sectorSize / 4 - 1;
  while (!isSpecialSector(difatSid) && difatCount < numDifatSectors) {
    if (difatVisited.has(difatSid)) {
      throw new CfbUnreadable('cycle detected in cfb difat chain');
    }
    difatVisited.add(difatSid);
    const offset = sectorOffset(difatSid, sectorSize);
    if (offset + sectorSize > bytes.byteLength) {
      throw new CfbUnreadable('cfb difat sector out of bounds');
    }
    for (let i = 0; i < entriesPerDifatSector; i += 1) {
      const sid = readU32(view, offset + i * 4);
      if (!isSpecialSector(sid)) {
        fatSectors.push(sid);
      }
    }
    difatSid = readU32(view, offset + entriesPerDifatSector * 4);
    difatCount += 1;
  }

  // Assemble the FAT array.
  const entriesPerSector = sectorSize / 4;
  const fat: number[] = [];
  for (const fatSid of fatSectors) {
    const offset = sectorOffset(fatSid, sectorSize);
    if (offset + sectorSize > bytes.byteLength) {
      throw new CfbUnreadable('cfb fat sector out of bounds');
    }
    for (let i = 0; i < entriesPerSector; i += 1) {
      fat.push(readU32(view, offset + i * 4));
    }
  }

  // Read directory stream and parse 128-byte entries.
  const dirBytes = readSectorChain(bytes, fat, firstDirSector, sectorSize, null);
  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  const entries: CfbEntry[] = [];
  for (let off = 0; off + DIR_ENTRY_SIZE <= dirBytes.byteLength; off += DIR_ENTRY_SIZE) {
    const objectType = dirBytes[off + 0x42] ?? 0;
    if (objectType === 0) continue;
    const nameBytes = readU16(dirView, off + 0x40);
    const name = decodeEntryName(dirBytes, off, nameBytes);
    const startSector = readU32(dirView, off + 0x74);
    const lowSize = readU32(dirView, off + 0x78);
    const highSize = majorVersion >= 4 ? readU32(dirView, off + 0x7c) : 0;
    if (highSize > 0) {
      throw new CfbUnreadable('cfb stream size exceeds 32-bit bound');
    }
    entries.push({ name, objectType, startSector, size: lowSize });
  }

  // Read MiniFAT + Root MiniStream lazily if present.
  const rootEntry = entries.find((e) => e.objectType === 5) ?? null;
  let miniStreamCache: Uint8Array | null = null;
  let miniFatCache: number[] | null = null;

  const ensureMini = (): {
    readonly miniStream: Uint8Array;
    readonly miniFat: readonly number[];
  } => {
    if (miniStreamCache === null || miniFatCache === null) {
      if (rootEntry === null || rootEntry.size === 0 || isSpecialSector(rootEntry.startSector)) {
        miniStreamCache = new Uint8Array(0);
        miniFatCache = [];
      } else {
        miniStreamCache = readSectorChain(
          bytes,
          fat,
          rootEntry.startSector,
          sectorSize,
          rootEntry.size,
        );
        const miniFatBytes = isSpecialSector(firstMiniFatSector)
          ? new Uint8Array(0)
          : readSectorChain(bytes, fat, firstMiniFatSector, sectorSize, null);
        const mfView = new DataView(
          miniFatBytes.buffer,
          miniFatBytes.byteOffset,
          miniFatBytes.byteLength,
        );
        const mf: number[] = [];
        for (let off = 0; off + 4 <= miniFatBytes.byteLength; off += 4) {
          mf.push(readU32(mfView, off));
        }
        miniFatCache = mf;
      }
    }
    return { miniStream: miniStreamCache, miniFat: miniFatCache };
  };

  const byLowerName = new Map<string, CfbEntry>();
  for (const entry of entries) {
    if (entry.objectType === 2 && !byLowerName.has(entry.name.toLowerCase())) {
      byLowerName.set(entry.name.toLowerCase(), entry);
    }
  }

  const getStream = (name: string): Uint8Array | null => {
    const entry = byLowerName.get(name.toLowerCase());
    if (entry === undefined) return null;
    if (entry.size === 0) return new Uint8Array(0);
    if (entry.size < miniStreamCutoff) {
      const { miniStream, miniFat } = ensureMini();
      return readMiniChain(miniStream, miniFat, entry.startSector, miniSectorSize, entry.size);
    }
    return readSectorChain(bytes, fat, entry.startSector, sectorSize, entry.size);
  };

  return {
    majorVersion,
    sectorSize,
    miniSectorSize,
    entries,
    getStream,
  };
}

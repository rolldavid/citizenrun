import { inflateRawSync } from 'node:zlib';

// What a file sent in a chat really is, told from its bytes. Nothing here opens a file to show it: a
// document is unpacked only as far as its own description and its links, each within a fixed size. What
// can run, carries another file or loads something from outside is refused.

export type ChatFileRefusal =
  'bad_type' | 'broken' | 'encrypted' | 'macros' | 'embedded' | 'outside_link' | 'too_large';

type Entry = { name: string; method: number; packed: number; size: number; at: number };

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const EOCD_BYTES = 22;
const COMMENT_MAX = 0xffff;
const ENTRIES_MAX = 10_000;
/** All parts together, as the document states them. */
const UNPACKED_MAX = 500 * 1024 * 1024;
/** One part that is read here, and all of them. */
const PART_MAX = 2 * 1024 * 1024;
const PARTS_MAX = 16 * 1024 * 1024;

const OFFICE = 'application/vnd.openxmlformats-officedocument.';
/** The main part of each kind of document, and the type its own description must give it. */
const MAIN_PARTS: Readonly<Record<string, { part: string; type: string }>> = {
  [`${OFFICE}wordprocessingml.document`]: {
    part: 'word/document.xml',
    type: `${OFFICE}wordprocessingml.document.main+xml`,
  },
  [`${OFFICE}spreadsheetml.sheet`]: {
    part: 'xl/workbook.xml',
    type: `${OFFICE}spreadsheetml.sheet.main+xml`,
  },
  [`${OFFICE}presentationml.presentation`]: {
    part: 'ppt/presentation.xml',
    type: `${OFFICE}presentationml.presentation.main+xml`,
  },
};

class Refused extends Error {
  readonly reason: ChatFileRefusal;

  constructor(reason: ChatFileRefusal) {
    super(reason);
    this.reason = reason;
  }
}

function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The entries of a zip by its central directory, each with a local header that agrees. */
function readEntries(file: Buffer): Entry[] {
  if (file.length < EOCD_BYTES || file.readUInt32LE(0) !== LOCAL) {
    throw new Refused('bad_type');
  }
  let end = file.length - EOCD_BYTES;
  const lowest = Math.max(0, end - COMMENT_MAX);
  while (end >= lowest && file.readUInt32LE(end) !== EOCD) {
    end -= 1;
  }
  if (end < lowest) {
    throw new Refused('broken');
  }
  const count = file.readUInt16LE(end + 10);
  const start = file.readUInt32LE(end + 16);
  // One volume, a plain number of entries, and nothing after the end but its comment. A larger format
  // states its numbers elsewhere and is never needed at the sizes taken here.
  if (
    file.readUInt32LE(end + 4) !== 0 ||
    file.readUInt16LE(end + 8) !== count ||
    end + EOCD_BYTES + file.readUInt16LE(end + 20) !== file.length ||
    count === 0 ||
    start + file.readUInt32LE(end + 12) !== end
  ) {
    throw new Refused('broken');
  }
  if (count > ENTRIES_MAX) {
    throw new Refused('too_large');
  }
  const entries: Entry[] = [];
  const names = new Set<string>();
  let unpacked = 0;
  let at = start;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > end || file.readUInt32LE(at) !== CENTRAL) {
      throw new Refused('broken');
    }
    const nameLength = file.readUInt16LE(at + 28);
    const name = utf8(file.subarray(at + 46, at + 46 + nameLength));
    const entry = {
      name: name ?? '',
      method: file.readUInt16LE(at + 10),
      packed: file.readUInt32LE(at + 20),
      size: file.readUInt32LE(at + 24),
      at: file.readUInt32LE(at + 42),
    };
    if ((file.readUInt16LE(at + 8) & 1) === 1) {
      throw new Refused('encrypted');
    }
    // Names are compared without regard to case, as the programs that open the document do.
    const key = entry.name.toLowerCase();
    if (
      name === null ||
      name === '' ||
      name.startsWith('/') ||
      name.includes('\\') ||
      name.split('/').includes('..') ||
      names.has(key) ||
      (entry.method !== 0 && entry.method !== 8) ||
      !localAgrees(file, entry, start)
    ) {
      throw new Refused('broken');
    }
    names.add(key);
    unpacked += entry.size;
    entries.push(entry);
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  if (at !== end) {
    throw new Refused('broken');
  }
  if (unpacked > UNPACKED_MAX) {
    throw new Refused('too_large');
  }
  return entries;
}

function localAgrees(file: Buffer, entry: Entry, limit: number): boolean {
  if (entry.at + 30 > limit || file.readUInt32LE(entry.at) !== LOCAL) {
    return false;
  }
  const from = entry.at + 30;
  const nameLength = file.readUInt16LE(entry.at + 26);
  return (
    file.readUInt16LE(entry.at + 8) === entry.method &&
    utf8(file.subarray(from, from + nameLength)) === entry.name &&
    from + nameLength + file.readUInt16LE(entry.at + 28) + entry.packed <= limit
  );
}

/** One part as text, unpacked within its limit. */
function readPart(file: Buffer, entry: Entry, limit: number): string {
  const from = entry.at + 30 + file.readUInt16LE(entry.at + 26) + file.readUInt16LE(entry.at + 28);
  const packed = file.subarray(from, from + entry.packed);
  let bytes: Uint8Array;
  try {
    bytes = entry.method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: limit });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    throw new Refused(code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'broken');
  }
  if (bytes.byteLength > limit) {
    throw new Refused('too_large');
  }
  // Another encoding, or a document type with entities of its own, could say one thing here and
  // another to the program that opens the file.
  const text = utf8(bytes);
  if (text === null || text.includes('\0') || /<!(?:DOCTYPE|ENTITY)/iu.test(text)) {
    throw new Refused('broken');
  }
  return text;
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function plain(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/giu, (whole, hex, dec, name) => {
    if (typeof name === 'string') {
      return NAMED[name] ?? whole;
    }
    const code = typeof hex === 'string' ? parseInt(hex, 16) : Number(dec);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

/**
 * The attributes of every element of one name, with or without a prefix. A value holds no `<` in XML,
 * so each search ends at the next element, and a long name is not looked at twice.
 */
function elements(xml: string, name: string): Map<string, string>[] {
  const found: Map<string, string>[] = [];
  for (const [, inside = ''] of xml.matchAll(
    new RegExp(`<(?:[\\w.-]+:)?${name}(?=[\\s/>])((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>`, 'gu'),
  )) {
    const attributes = new Map<string, string>();
    for (const [, key = '', double, single] of inside.matchAll(
      /(?<![\w.:-])([\w.:-]{1,64})\s{0,8}=\s{0,8}(?:"([^"]*)"|'([^']*)')/gu,
    )) {
      attributes.set(key, plain(double ?? single ?? ''));
    }
    found.push(attributes);
  }
  return found;
}

const MACRO_PART = /vbaproject|vbadata|macrosheets\/|\/activex\//iu;
const EMBEDDED_PART = /\/embeddings\/|oleobject/iu;

function checkOffice(file: Buffer, main: { part: string; type: string }): void {
  const entries = readEntries(file);
  if (entries.some(({ name }) => MACRO_PART.test(name))) {
    throw new Refused('macros');
  }
  if (entries.some(({ name }) => EMBEDDED_PART.test(name))) {
    throw new Refused('embedded');
  }
  let left = PARTS_MAX;
  const read = (entry: Entry): string => {
    const text = readPart(file, entry, Math.min(PART_MAX, left));
    left -= text.length;
    return text;
  };
  const description = entries.find(({ name }) => name === '[Content_Types].xml');
  if (description === undefined || !entries.some(({ name }) => name === main.part)) {
    throw new Refused('bad_type');
  }
  const types = read(description);
  const overrides = elements(types, 'Override');
  const declared = [...elements(types, 'Default'), ...overrides].map(
    (one) => one.get('ContentType') ?? '',
  );
  if (declared.some((type) => /macroenabled|vbaproject|activex/iu.test(type))) {
    throw new Refused('macros');
  }
  if (declared.some((type) => /oleobject|\.package$/iu.test(type))) {
    throw new Refused('embedded');
  }
  const own = overrides.filter((one) => one.get('PartName') === `/${main.part}`);
  if (own.length !== 1 || own[0]?.get('ContentType') !== main.type) {
    throw new Refused('bad_type');
  }
  for (const entry of entries) {
    if (!entry.name.toLowerCase().endsWith('.rels')) {
      continue;
    }
    for (const link of elements(read(entry), 'Relationship')) {
      const type = link.get('Type') ?? '';
      if (/\/(?:vbaproject|activexcontrol)/iu.test(type)) {
        throw new Refused('macros');
      }
      if (/\/(?:oleobject|package|control)$/iu.test(type)) {
        throw new Refused('embedded');
      }
      const mode = link.get('TargetMode');
      const inside = mode === undefined || mode === 'Internal';
      // A link a reader presses is text; everything else from outside loads by itself.
      if (!inside && !(mode === 'External' && type.endsWith('/hyperlink'))) {
        throw new Refused('outside_link');
      }
    }
  }
}

/** Null when the bytes are what the type says and nothing more; else why they are refused. */
export function refusalOfChatFile(bytes: Uint8Array, contentType: string): ChatFileRefusal | null {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (contentType === 'application/pdf') {
    return file.subarray(0, 5).toString('latin1') === '%PDF-' ? null : 'bad_type';
  }
  if (contentType === 'text/plain' || contentType === 'text/csv') {
    return file.includes(0) || utf8(file) === null ? 'bad_type' : null;
  }
  const main = MAIN_PARTS[contentType];
  if (main === undefined) {
    return 'bad_type';
  }
  try {
    checkOffice(file, main);
    return null;
  } catch (error) {
    if (error instanceof Refused) {
      return error.reason;
    }
    throw error;
  }
}

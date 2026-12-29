import { inflateSync } from 'node:zlib';

// What a PDF sent in a chat must not hold: a script, a program it starts, another file or a player. All
// of these are called by a name, which stands in the file itself or in an object stream, a compressed
// part that holds objects. Every name is read wherever it stands, also where a viewer that follows the
// table of the file would find an object and one that reads from the front would not. An object stream
// that cannot be unpacked here is refused, and so is a file with a password.

export type PdfRefusal = 'bad_type' | 'broken' | 'encrypted' | 'macros' | 'embedded' | 'too_large';

/** The names that alone say what is refused. */
const REFUSED: ReadonlyMap<string, PdfRefusal> = new Map([
  ['JavaScript', 'macros'],
  ['Launch', 'macros'],
  ['RichMedia', 'macros'],
  ['EmbeddedFile', 'embedded'],
  ['EmbeddedFiles', 'embedded'],
  ['FileAttachment', 'embedded'],
  ['Encrypt', 'encrypted'],
]);
/** Names so short that the bytes of a picture spell them now and then. */
const SHORT: ReadonlyMap<string, PdfRefusal> = new Map([
  ['JS', 'macros'],
  ['EF', 'embedded'],
]);
/** What must stand somewhere for a script that is not called by its name. */
const RENDITION = 'Rendition';

/** One object stream unpacked, all of them, and how many. */
const STREAM_MAX = 32 * 1024 * 1024;
const STREAMS_MAX = 128 * 1024 * 1024;
const STREAM_COUNT_MAX = 20_000;
/** One dictionary with the space before it, and all that is read of them: one may lie in another. */
const DICTIONARY_MAX = 8 * 1024 * 1024;
const DICTIONARIES_MAX = 128 * 1024 * 1024;
const DEPTH_MAX = 64;
/** A name read here is shorter, each of its characters written with three. */
const NAME_MAX = 16 * 3;
/** So far back a web address is looked for. */
const ADDRESS_MAX = 200;
const BEFORE = 16;
const AFTER = 8;

const SLASH = 0x2f;
const HASH = 0x23;

class Refused extends Error {
  readonly reason: PdfRefusal;

  constructor(reason: PdfRefusal) {
    super(reason);
    this.reason = reason;
  }
}

function isSpace(byte: number): boolean {
  return (
    byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 || byte === 0 || byte === 0x0c
  );
}

/** `( ) < > [ ] { } / %` */
function isDelimiter(byte: number): boolean {
  switch (byte) {
    case 0x28:
    case 0x29:
    case 0x3c:
    case 0x3e:
    case 0x5b:
    case 0x5d:
    case 0x7b:
    case 0x7d:
    case SLASH:
    case 0x25:
      return true;
    default:
      return false;
  }
}

function isRegular(byte: number): boolean {
  return !isSpace(byte) && !isDelimiter(byte);
}

function hex(byte: number | undefined): number {
  const value = byte === undefined ? Number.NaN : parseInt(String.fromCharCode(byte), 16);
  return Number.isNaN(value) ? -1 : value;
}

/** The name that begins after the slash at `at`; null for one longer than any that matters. */
function nameAt(bytes: Buffer, at: number): string | null {
  let name = '';
  for (let i = at + 1; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    if (!isRegular(byte)) {
      return name;
    }
    if (i - at > NAME_MAX) {
      return null;
    }
    const [high, low] = byte === HASH ? [hex(bytes[i + 1]), hex(bytes[i + 2])] : [-1, -1];
    if (high >= 0 && low >= 0) {
      name += String.fromCharCode(high * 16 + low);
      i += 2;
    } else {
      name += String.fromCharCode(byte);
    }
  }
  return name;
}

/** Whether the slash at `at` belongs to a web address, which stands in brackets without a space. */
function inAddress(bytes: Buffer, at: number): boolean {
  let from = at;
  while (from > 0 && at - from < ADDRESS_MAX) {
    const byte = bytes[from - 1] ?? 0;
    if (byte !== SLASH && !isRegular(byte)) {
      break;
    }
    from -= 1;
  }
  return bytes[from - 1] === 0x28 && /^https?:\/\//u.test(bytes.toString('latin1', from, at + 1));
}

function isText(bytes: Buffer, at: number): boolean {
  const end = Math.min(bytes.length, at + AFTER);
  for (let i = Math.max(0, at - BEFORE); i < end; i += 1) {
    const byte = bytes[i] ?? 0;
    if (byte > 0x7e || (byte < 0x20 && (!isSpace(byte) || byte === 0))) {
      return false;
    }
  }
  return true;
}

/** Refuses these bytes for a name in them, and notes what alone does not say enough. */
function readNames(bytes: Buffer, seen: { rendition: boolean; doubtful: boolean }): void {
  for (let at = bytes.indexOf(SLASH); at >= 0; at = bytes.indexOf(SLASH, at + 1)) {
    const name = nameAt(bytes, at);
    if (name === null) {
      continue;
    }
    if (name === RENDITION) {
      seen.rendition = true;
      continue;
    }
    const short = SHORT.get(name);
    const reason = REFUSED.get(name) ?? short;
    if (reason === undefined || inAddress(bytes, at)) {
      continue;
    }
    if (short === undefined || isText(bytes, at)) {
      throw new Refused(reason);
    }
    seen.doubtful ||= name === 'JS';
  }
}

type Value =
  | { is: 'name'; name: string }
  | { is: 'word'; text: string }
  | { is: 'string' }
  | { is: 'list'; items: Value[] }
  | { is: 'dictionary'; entries: Map<string, Value>; twice: boolean };

/** Reads one dictionary by its brackets. */
class Reader {
  at: number;
  private readonly bytes: Buffer;
  private readonly end: number;

  constructor(bytes: Buffer, at: number) {
    this.bytes = bytes;
    this.at = at;
    this.end = Math.min(bytes.length, at + DICTIONARY_MAX);
  }

  private peek(offset = 0): number {
    const at = this.at + offset;
    return at < this.end ? (this.bytes[at] ?? -1) : -1;
  }

  /** Over spaces and comments. */
  skip(): void {
    for (;;) {
      const byte = this.peek();
      if (byte === 0x25) {
        while (this.peek() !== -1 && this.peek() !== 0x0a && this.peek() !== 0x0d) {
          this.at += 1;
        }
      } else if (byte !== -1 && isSpace(byte)) {
        this.at += 1;
      } else {
        return;
      }
    }
  }

  /** Whether it stopped at its limit and not at the end of the file. */
  isCut(): boolean {
    return this.at >= this.end && this.end < this.bytes.length;
  }

  isDictionary(): boolean {
    return this.peek() === 0x3c && this.peek(1) === 0x3c;
  }

  startsWith(word: string): boolean {
    return this.bytes.toString('latin1', this.at, this.at + word.length) === word;
  }

  /** Null where it is not one. */
  dictionary(depth = 0): Extract<Value, { is: 'dictionary' }> | null {
    this.at += 2;
    const entries = new Map<string, Value>();
    let twice = false;
    for (;;) {
      this.skip();
      if (this.peek() === 0x3e && this.peek(1) === 0x3e) {
        this.at += 2;
        return { is: 'dictionary', entries, twice };
      }
      const key = this.peek() === SLASH ? this.value(depth) : null;
      this.skip();
      const value = key === null ? null : this.value(depth);
      if (key?.is !== 'name' || value === null) {
        return null;
      }
      this.reference();
      twice ||= entries.has(key.name);
      entries.set(key.name, value);
    }
  }

  /** `0 R` after a number: what the value points at is not looked up. */
  private reference(): void {
    const rest = this.bytes.toString('latin1', this.at, Math.min(this.end, this.at + 32));
    this.at += /^\s+\d+\s+R(?![A-Za-z0-9])/u.exec(rest)?.[0].length ?? 0;
  }

  private value(depth: number): Value | null {
    const byte = this.peek();
    if (byte === -1 || depth > DEPTH_MAX) {
      return null;
    }
    if (byte === SLASH) {
      const name = nameAt(this.bytes, this.at) ?? '';
      this.at += 1;
      this.word();
      return { is: 'name', name };
    }
    if (byte === 0x28) {
      return this.string();
    }
    if (byte === 0x5b) {
      return this.list(depth);
    }
    if (this.isDictionary()) {
      return this.dictionary(depth + 1);
    }
    if (byte === 0x3c) {
      const close = this.bytes.indexOf(0x3e, this.at);
      if (close < 0 || close >= this.end) {
        return null;
      }
      this.at = close + 1;
      return { is: 'string' };
    }
    if (isDelimiter(byte)) {
      return null;
    }
    return { is: 'word', text: this.word() };
  }

  private word(): string {
    const from = this.at;
    while (this.peek() !== -1 && isRegular(this.peek())) {
      this.at += 1;
    }
    return this.bytes.toString('latin1', from, Math.min(this.at, from + BEFORE));
  }

  private string(): Value | null {
    let open = 0;
    for (; this.peek() !== -1; this.at += 1) {
      const byte = this.peek();
      if (byte === 0x5c) {
        this.at += 1;
      } else if (byte === 0x28) {
        open += 1;
      } else if (byte === 0x29) {
        open -= 1;
        if (open === 0) {
          this.at += 1;
          return { is: 'string' };
        }
      }
    }
    return null;
  }

  private list(depth: number): Value | null {
    this.at += 1;
    const items: Value[] = [];
    for (;;) {
      this.skip();
      if (this.peek() === 0x5d) {
        this.at += 1;
        return { is: 'list', items };
      }
      const item = this.value(depth + 1);
      if (item === null) {
        return null;
      }
      items.push(item);
    }
  }
}

/** The one thing in a list of one, or what is no list. */
function single(value: Value | undefined): Value | undefined {
  return value?.is === 'list' && value.items.length === 1 ? value.items[0] : value;
}

/** Whether bytes that could not be read as a dictionary name what an object stream has. */
function looksLikeObjects(bytes: Buffer): boolean {
  const names = new Set<string>();
  for (let at = bytes.indexOf(SLASH); at >= 0; at = bytes.indexOf(SLASH, at + 1)) {
    names.add(nameAt(bytes, at) ?? '');
  }
  return names.has('ObjStm') || (names.has('First') && names.has('N'));
}

/** The objects in a stream whose dictionary has been read; `at` is behind the word `stream`. */
function unpack(file: Buffer, at: number, keys: ReadonlyMap<string, Value>, limit: number): Buffer {
  const filter = single(keys.get('Filter'));
  const settings = single(keys.get('DecodeParms') ?? keys.get('DP'));
  const plain =
    settings === undefined ||
    (settings.is === 'word' && settings.text === 'null') ||
    (settings.is === 'dictionary' && !settings.entries.has('Predictor'));
  if (
    filter?.is !== 'name' ||
    (filter.name !== 'FlateDecode' && filter.name !== 'Fl') ||
    !plain ||
    keys.has('F')
  ) {
    throw new Refused('broken');
  }
  let from = at;
  while (file[from] === 0x20 || file[from] === 0x09) {
    from += 1;
  }
  from += file[from] === 0x0d ? 1 : 0;
  from += file[from] === 0x0a ? 1 : 0;
  try {
    // It ends where it says it does itself: what the file says of its length is not needed.
    return inflateSync(file.subarray(from), { maxOutputLength: limit });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    throw new Refused(code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'broken');
  }
}

/** Every object stream, found by the head of an object wherever one stands. */
function* objectStreams(file: Buffer): Generator<Buffer> {
  let read = 0;
  let unpacked = 0;
  let count = 0;
  const note = (length: number): void => {
    read += length;
    if (read > DICTIONARIES_MAX) {
      throw new Refused('too_large');
    }
  };
  for (let at = file.indexOf('obj'); at >= 0; at = file.indexOf('obj', at + 3)) {
    const reader = new Reader(file, at + 3);
    reader.skip();
    const start = reader.at;
    const dictionary = reader.isDictionary() ? reader.dictionary() : undefined;
    reader.skip();
    note(reader.at - at);
    if (reader.isCut()) {
      throw new Refused('too_large');
    }
    if (dictionary === undefined) {
      continue;
    }
    if (dictionary === null) {
      const stream = file.indexOf('stream', start);
      const unread = file.subarray(start, stream < 0 ? file.length : stream);
      note(unread.length);
      if (looksLikeObjects(unread)) {
        throw new Refused('broken');
      }
      continue;
    }
    const { entries: keys, twice } = dictionary;
    const type = keys.get('Type');
    const objects =
      (type?.is === 'name' && type.name === 'ObjStm') || (keys.has('First') && keys.has('N'));
    if (!objects || !reader.startsWith('stream')) {
      continue;
    }
    count += 1;
    if (twice) {
      throw new Refused('broken');
    }
    if (count > STREAM_COUNT_MAX) {
      throw new Refused('too_large');
    }
    const limit = Math.min(STREAM_MAX, STREAMS_MAX - unpacked);
    const inside = unpack(file, reader.at + 'stream'.length, keys, Math.max(1, limit));
    unpacked += inside.length;
    yield inside;
  }
}

/** Null when a PDF is one and holds nothing of what is refused, as far as it can be read here. */
export function refusalOfPdf(file: Buffer): PdfRefusal | null {
  if (file.subarray(0, 5).toString('latin1') !== '%PDF-') {
    return 'bad_type';
  }
  const seen = { rendition: false, doubtful: false };
  try {
    readNames(file, seen);
    for (const inside of objectStreams(file)) {
      readNames(inside, seen);
    }
  } catch (error) {
    if (error instanceof Refused) {
      return error.reason;
    }
    throw error;
  }
  return seen.rendition && seen.doubtful ? 'macros' : null;
}

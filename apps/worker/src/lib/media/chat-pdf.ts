import { inflateSync } from 'node:zlib';

// What a PDF sent in a chat must not hold: a script, a program it starts, another file, a player, a
// form that sends itself or an address it opens. Most of these are called by a name, which stands in the
// file itself or in an object stream, a compressed part that holds objects. Every name is read wherever
// it stands, also where a viewer that follows the table of the file would find an object and one that
// reads from the front would not. An object stream that cannot be found or unpacked here is refused, and
// so is a file with a password.

export type PdfRefusal =
  'bad_type' | 'broken' | 'encrypted' | 'macros' | 'embedded' | 'outside_link' | 'too_large';

/** The names that alone say what is refused. */
const REFUSED: ReadonlyMap<string, PdfRefusal> = new Map([
  ['JavaScript', 'macros'],
  ['Launch', 'macros'],
  ['RichMedia', 'macros'],
  ['OnInstantiate', 'macros'],
  // A form of the older kind keeps its scripts in streams that are not read here.
  ['XFA', 'macros'],
  ['GoToR', 'outside_link'],
  ['GoToE', 'outside_link'],
  ['SubmitForm', 'outside_link'],
  ['ImportData', 'outside_link'],
  ['EmbeddedFile', 'embedded'],
  ['EmbeddedFiles', 'embedded'],
  ['FileAttachment', 'embedded'],
  ['Encrypt', 'encrypted'],
]);
/** A name so short that the bytes of a picture spell it now and then. */
const SCRIPT = 'JS';
/** What leads to a file that is carried along. */
const CARRIED = 'EF';
/** What says of a file that it lies at an address. */
const [FILE_SYSTEM, ADDRESS] = ['FS', 'URL'];
/** What must stand somewhere for a script that is not called by its name. */
const RENDITION = 'Rendition';
/** What every object stream has, and what leads to something a viewer does by itself. */
const OBJECT_STREAM = 'ObjStm';
const FIRST = 'First';
const OPENS: ReadonlySet<string> = new Set(['OpenAction', 'AA']);
/** The occasions of `AA`. */
const OCCASIONS = 'E X D U Fo Bl PO PC PV PI O C K F V WC WS DS WP DP'.split(' ');
/** The keys that are looked at here; of any other only that it is there matters. */
const KEPT: ReadonlySet<string> = new Set([
  ...['Type', FIRST, 'N', 'Filter', 'DecodeParms', 'Predictor', 'S', 'Next'],
  ...OPENS,
  ...OCCASIONS,
]);

/** One object stream unpacked, all of them, and how many. */
const STREAM_MAX = 32 * 1024 * 1024;
const STREAMS_MAX = 128 * 1024 * 1024;
const STREAM_COUNT_MAX = 20_000;
/** One dictionary with the space before it, and all that is read of them: one may lie in another. */
const DICTIONARY_MAX = 8 * 1024 * 1024;
const DICTIONARIES_MAX = 64 * 1024 * 1024;
const DEPTH_MAX = 64;
/** So many things of a list are kept, and so many objects one stream may hold. */
const ITEMS_MAX = 64;
const OBJECTS_MAX = 100_000;
/** A name read here is shorter, each of its characters written with three. */
const NAME_MAX = 16 * 3;
/** Far more odd names than the bytes of pictures spell. */
const ODD_NAMES_MAX = 200_000;
const BEFORE = 16;
/** So much of a number or a word is kept; a longer one is none. */
const WORD_MAX = 64;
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

/** Two bytes that some viewers take for a space and others for a letter. */
function isDoubtful(byte: number): boolean {
  return byte === 0x80 || byte === 0xff;
}

/**
 * A name as it is written, up to the first byte that ends it for any viewer. It is odd when viewers do
 * not agree what it says: a `#` without two digits of base 16 behind it, or one that makes a zero.
 */
type Name = { text: string; odd: boolean; end: number };

/** The name after the slash at `at`; null for one longer than any that matters. */
function nameAt(bytes: Buffer, at: number): Name | null {
  let text = '';
  let odd = false;
  for (let i = at + 1; i <= bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    if (!isRegular(byte) || isDoubtful(byte)) {
      return { text, odd, end: i };
    }
    if (i - at > NAME_MAX) {
      return odd ? { text, odd, end: i } : null;
    }
    if (byte !== HASH) {
      text += String.fromCharCode(byte);
      continue;
    }
    const code = codeAt(bytes, i);
    odd ||= code <= 0;
    text += code < 0 ? '#' : String.fromCharCode(code);
    i += code < 0 ? 0 : 2;
  }
  return null;
}

/** What the two digits behind the `#` at `at` say; -1 without them. */
function codeAt(bytes: Buffer, at: number): number {
  const [high, low] = [hex(bytes[at + 1]), hex(bytes[at + 2])];
  return high < 0 || low < 0 ? -1 : high * 16 + low;
}

/** The names an odd one is compared with, each with the places of its characters as bits. */
const LISTED = [
  ...REFUSED.keys(),
  ...OPENS,
  ...[SCRIPT, CARRIED, FILE_SYSTEM, ADDRESS, RENDITION, OBJECT_STREAM, FIRST],
].map((name) => {
  const places = new Map<number, number>();
  for (let n = 0; n < name.length; n += 1) {
    places.set(name.charCodeAt(n), (places.get(name.charCodeAt(n)) ?? 0) | (1 << n));
  }
  return { name, places, all: (1 << name.length) - 1, whole: 1 << name.length };
});

/**
 * The names of the lists that some viewer may read in an odd one. A `#` without its digits stands for any
 * character or for none, and takes up to two bytes behind it with it. A zero is passed over, or ends the
 * name.
 */
function readingsOf(bytes: Buffer, at: number, { end }: Name): string[] {
  const from = at + 1;
  // For each byte, how much of the name may have been read before it: bit n for n characters.
  const read = new Int32Array(end - from + 4);
  return LISTED.filter(({ places, all, whole }) => {
    read.fill(0);
    read[0] = 1;
    for (let i = 0; from + i < end; i += 1) {
      const before = read[i] ?? 0;
      if (before === 0) {
        continue;
      }
      const byte = bytes[from + i] ?? 0;
      const code = byte === HASH ? codeAt(bytes, from + i) : byte;
      if (code > 0) {
        const next = i + (byte === HASH ? 3 : 1);
        read[next] = (read[next] ?? 0) | ((before & (places.get(code) ?? 0)) << 1);
      } else if (code === 0) {
        if ((before & whole) !== 0) {
          return true;
        }
        read[i + 3] = (read[i + 3] ?? 0) | before;
      } else {
        for (const next of [i + 1, i + 2, i + 3]) {
          read[next] = (read[next] ?? 0) | before | ((before & all) << 1);
        }
      }
    }
    return ((read[end - from] ?? 0) & whole) !== 0;
  }).map(({ name }) => name);
}

/** What the name at `at` says, or may say to some viewer. */
function wordsAt(bytes: Buffer, at: number): string[] {
  const name = nameAt(bytes, at);
  return name === null ? [] : name.odd ? readingsOf(bytes, at, name) : [name.text];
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

/** What was seen in some bytes: names that do not say enough alone, and where others stand. */
type Seen = { rendition: boolean; doubtful: boolean };
type Marks = {
  objectStreams: number[];
  firsts: number[];
  /** Whether a name of `OPENS` is there at all, and where one leads on. */
  mayOpen: boolean;
  opens: number[];
};

function behindSpaces(bytes: Buffer, at: number): number {
  let next = at;
  while (next < bytes.length && (isSpace(bytes[next] ?? 0) || isDoubtful(bytes[next] ?? 0))) {
    next += 1;
  }
  return next;
}

/** Behind the sign, digits and point of a number. */
function behindNumber(bytes: Buffer, at: number): number {
  let next = at;
  while (next < bytes.length && '+-.0123456789'.includes(String.fromCharCode(bytes[next] ?? 0))) {
    next += 1;
  }
  return next;
}

/** Looks at what follows a name. The last answers are kept: many names can stand in one comment. */
class Ahead {
  private readonly bytes: Buffer;
  private from = 0;
  private to = 0;
  private asked = -1;
  private leads = false;

  constructor(bytes: Buffer) {
    this.bytes = bytes;
  }

  /** Behind the name at `at`, and the spaces and comments after it. */
  behindName(at: number): number {
    const { bytes } = this;
    let next = at + 1;
    while (next < bytes.length && isRegular(bytes[next] ?? 0) && !isDoubtful(bytes[next] ?? 0)) {
      next += 1;
    }
    next = behindSpaces(bytes, next);
    if (bytes[next] !== 0x25 || (next >= this.from && next < this.to)) {
      return bytes[next] === 0x25 ? this.to : next;
    }
    this.from = next;
    while (bytes[next] === 0x25) {
      while (next < bytes.length && bytes[next] !== 0x0a && bytes[next] !== 0x0d) {
        next += 1;
      }
      next = behindSpaces(bytes, next);
    }
    this.to = next;
    return next;
  }

  /** Whether a dictionary stands at `at`, or a reference to something, or what may hide one. */
  leadsOn(at: number): boolean {
    if (at !== this.asked) {
      this.asked = at;
      this.leads = this.isDictionary(at) || this.isReference(at);
    }
    return this.leads;
  }

  private isDictionary(at: number): boolean {
    return this.bytes[at] === 0x3c && this.bytes[at + 1] === 0x3c;
  }

  private isReference(at: number): boolean {
    let next = at;
    for (let numbers = 0; numbers < 2; numbers += 1) {
      const end = behindNumber(this.bytes, next);
      if (end === next) {
        return this.bytes[next] === 0x25;
      }
      next = behindSpaces(this.bytes, end);
    }
    return this.bytes[next] === 0x25 || this.bytes[next] === 0x52;
  }
}

/** The bytes a name that matters here can begin with, one of them written with `#`. */
const BEGINS = new Uint8Array(256);
for (const name of [
  ...[...REFUSED.keys(), ...OPENS, SCRIPT, CARRIED, FILE_SYSTEM],
  ...[RENDITION, OBJECT_STREAM, FIRST, '#'],
]) {
  BEGINS[name.charCodeAt(0)] = 1;
}

/** One name of some bytes: refuses them for it, or notes it. */
function noteName(
  name: string,
  at: number,
  { bytes, seen, marks, ahead }: { bytes: Buffer; seen: Seen; marks: Marks; ahead: Ahead },
): void {
  const reason = REFUSED.get(name);
  if (reason !== undefined) {
    // Wherever it stands: an object can begin in the middle of a text or of an address.
    throw new Refused(reason);
  }
  if (name === SCRIPT) {
    if (isText(bytes, at)) {
      throw new Refused('macros');
    }
    seen.doubtful = true;
  } else if (name === CARRIED) {
    if (isText(bytes, at) || ahead.leadsOn(ahead.behindName(at))) {
      throw new Refused('embedded');
    }
  } else if (name === FILE_SYSTEM) {
    const next = ahead.behindName(at);
    const isAddress = bytes[next] === SLASH && wordsAt(bytes, next).includes(ADDRESS);
    if (isAddress || (bytes[next] !== 0x3c && ahead.leadsOn(next))) {
      throw new Refused('outside_link');
    }
  } else if (name === RENDITION) {
    seen.rendition = true;
  } else if (name === OBJECT_STREAM) {
    marks.objectStreams.push(at);
  } else if (name === FIRST) {
    marks.firsts.push(at);
  } else if (OPENS.has(name)) {
    marks.mayOpen = true;
    if (ahead.leadsOn(ahead.behindName(at))) {
      marks.opens.push(at);
    }
  }
}

/** Refuses these bytes for a name in them, and notes where those stand that alone do not say enough. */
function readNames(bytes: Buffer, seen: Seen): Marks {
  const marks: Marks = { objectStreams: [], firsts: [], mayOpen: false, opens: [] };
  const ahead = new Ahead(bytes);
  let odd = 0;
  // Byte by byte: a search from each slash to the next costs far more where there is nothing else.
  for (let at = 0; at < bytes.length; at += 1) {
    if (bytes[at] !== SLASH || BEGINS[bytes[at + 1] ?? 0] !== 1) {
      continue;
    }
    const name = nameAt(bytes, at);
    if (name === null) {
      continue;
    }
    if (!name.odd) {
      noteName(name.text, at, { bytes, seen, marks, ahead });
      continue;
    }
    odd += 1;
    if (odd > ODD_NAMES_MAX) {
      throw new Refused('too_large');
    }
    for (const reading of readingsOf(bytes, at, name)) {
      noteName(reading, at, { bytes, seen, marks, ahead });
    }
  }
  return marks;
}

type Dictionary = {
  is: 'dictionary';
  /** Of the keys that are looked at here. */
  entries: ReadonlyMap<string, Value>;
  /** Whether one of them stands twice, and whether there are others. */
  twice: boolean;
  others: boolean;
  odd: boolean;
};
type Value =
  | { is: 'name'; name: string; odd: boolean }
  | { is: 'word'; text: string }
  | { is: 'reference'; number: number }
  | { is: 'string' }
  /** Its first things, and how many there are. */
  | { is: 'list'; items: readonly Value[]; count: number; odd: boolean }
  | Dictionary
  /** What is no value. Viewers pass over it, or take it for one. */
  | { is: 'stray' };

const NOTHING: ReadonlyMap<string, Value> = new Map();
const STRING: Value = { is: 'string' };
const STRAY: Value = { is: 'stray' };
const NUMBER = /^[-+.\d]+$/u;
const INTEGER = /^\d+$/u;

function isOdd(value: Value): boolean {
  return value.is === 'stray' || ('odd' in value && value.odd);
}

/** The bytes that are read, with what was found on the way. */
class Source {
  readonly bytes: Buffer;
  /** What the keys of `OPENS` lead to, each with its key. */
  readonly opens: { key: string; value: Value }[] = [];
  private from = 0;
  private closing = -1;

  constructor(bytes: Buffer) {
    this.bytes = bytes;
  }

  /** The next `>`. It is remembered, so that many that ask from one stretch cost one reading. */
  closeAfter(at: number): number {
    if (at < this.from || at > this.closing) {
      const found = this.bytes.indexOf(0x3e, at);
      this.from = at;
      this.closing = found < 0 ? this.bytes.length : found;
    }
    return this.closing;
  }
}

/** Reads one dictionary by its brackets. */
class Reader {
  at: number;
  private readonly source: Source;
  private readonly bytes: Buffer;
  private readonly end: number;

  constructor(source: Source, at: number) {
    this.source = source;
    this.bytes = source.bytes;
    this.at = at;
    this.end = Math.min(source.bytes.length, at + DICTIONARY_MAX);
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

  isList(): boolean {
    return this.peek() === 0x5b;
  }

  private closes(): boolean {
    return this.peek() === 0x3e && this.peek(1) === 0x3e;
  }

  startsWith(word: string): boolean {
    return this.bytes.toString('latin1', this.at, this.at + word.length) === word;
  }

  /**
   * Null where its end is not found. One with something in it that is no key or no value is read on, as
   * viewers do, and is odd.
   */
  dictionary(depth = 0): Dictionary | null {
    this.at += 2;
    let entries: Map<string, Value> | null = null;
    const found = { twice: false, others: false, odd: false };
    for (;;) {
      this.skip();
      if (this.closes()) {
        this.at += 2;
        return { is: 'dictionary', entries: entries ?? NOTHING, ...found };
      }
      const from = this.at;
      const key = this.value(depth);
      if (key === null) {
        return null;
      }
      if (key.is !== 'name') {
        found.odd = true;
        continue;
      }
      this.skip();
      if (this.closes()) {
        found.odd = true;
        continue;
      }
      const value = this.value(depth);
      if (value === null) {
        return null;
      }
      found.odd ||= key.odd || isOdd(value);
      for (const name of key.odd ? wordsAt(this.bytes, from) : [key.name]) {
        if (OPENS.has(name)) {
          this.source.opens.push({ key: name, value });
        }
      }
      if (KEPT.has(key.name)) {
        entries ??= new Map();
        found.twice ||= entries.has(key.name);
        entries.set(key.name, value);
      } else {
        found.others = true;
      }
    }
  }

  /** The next thing, or null where there is none. */
  value(depth: number): Value | null {
    const byte = this.peek();
    if (byte === -1 || depth > DEPTH_MAX) {
      return null;
    }
    if (byte === SLASH) {
      const { text = '', odd = false } = nameAt(this.bytes, this.at) ?? {};
      this.at += 1;
      this.word();
      return { is: 'name', name: text, odd };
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
      const close = this.source.closeAfter(this.at);
      if (close >= this.end) {
        return null;
      }
      this.at = close + 1;
      return STRING;
    }
    if (isDelimiter(byte)) {
      this.at += 1;
      return STRAY;
    }
    return this.numberOrWord();
  }

  private numberOrWord(): Value | null {
    const text = this.word();
    if (text.length === WORD_MAX) {
      return STRAY;
    }
    if (INTEGER.test(text)) {
      const from = this.at;
      if (this.isReference()) {
        return { is: 'reference', number: Number(text) };
      }
      this.at = from;
    }
    if (text === 'endobj') {
      return null;
    }
    const isValue = NUMBER.test(text) || text === 'null' || text === 'true' || text === 'false';
    return isValue ? { is: 'word', text } : STRAY;
  }

  /** `0 R` after a number. */
  private isReference(): boolean {
    this.skip();
    const first = this.peek();
    if (first < 0x30 || first > 0x39 || !INTEGER.test(this.word())) {
      return false;
    }
    this.skip();
    return this.peek() === 0x52 && this.word() === 'R';
  }

  private word(): string {
    const from = this.at;
    while (this.peek() !== -1 && isRegular(this.peek())) {
      this.at += 1;
    }
    return this.bytes.toString('latin1', from, Math.min(this.at, from + WORD_MAX));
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
          return STRING;
        }
      }
    }
    return null;
  }

  private list(depth: number): Value | null {
    this.at += 1;
    const items: Value[] = [];
    let count = 0;
    let odd = false;
    for (;;) {
      this.skip();
      if (this.peek() === 0x5d) {
        this.at += 1;
        return { is: 'list', items, count, odd };
      }
      if (this.closes()) {
        return null;
      }
      const item = this.value(depth + 1);
      if (item === null) {
        return null;
      }
      odd ||= isOdd(item);
      count += 1;
      if (items.length < ITEMS_MAX) {
        items.push(item);
      }
    }
  }
}

/** The one thing in a list of one, or what is no list. */
function single(value: Value | undefined): Value | undefined {
  return value?.is === 'list' && value.count === 1 ? value.items[0] : value;
}

/** The objects in a stream whose dictionary has been read; `at` is behind the word `stream`. */
function unpack(
  file: Buffer,
  at: number,
  { entries: keys, twice }: Dictionary,
  limit: number,
): Buffer {
  const filter = single(keys.get('Filter'));
  const settings = single(keys.get('DecodeParms'));
  const plain =
    settings === undefined ||
    (settings.is === 'word' && settings.text === 'null') ||
    (settings.is === 'dictionary' && !settings.entries.has('Predictor'));
  if (
    twice ||
    filter?.is !== 'name' ||
    (filter.name !== 'FlateDecode' && filter.name !== 'Fl') ||
    !plain ||
    // The short names of `Filter` and `DecodeParms`, which some viewers read first; or another file.
    keys.has('F') ||
    keys.has('DP')
  ) {
    throw new Refused('broken');
  }
  let from = at;
  while (file[from] === 0x20 || file[from] === 0x09) {
    from += 1;
  }
  // A viewer goes on to the next line, whatever is on this one.
  const line = from;
  from += file[from] === 0x0d ? 1 : 0;
  from += file[from] === 0x0a ? 1 : 0;
  if (from === line) {
    throw new Refused('broken');
  }
  try {
    // It ends where it says it does itself: what the file says of its length is not needed. Some programs
    // state a smaller window than they use, and viewers do not mind.
    return inflateSync(file.subarray(from), { maxOutputLength: limit, windowBits: 15 });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    throw new Refused(code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'broken');
  }
}

type Span = { from: number; to: number };
type Place = { source: Source; at: number };
/** An object stream unpacked, with what its dictionary says of the objects in it. */
type Packed = { bytes: Buffer; keys: ReadonlyMap<string, Value> };

/** Whether each of these places lies in one of the spans, both in their order. */
function areCovered(places: readonly number[], spans: readonly Span[]): boolean {
  let next = 0;
  let to = 0;
  return places.every((place) => {
    for (; next < spans.length && (spans[next]?.from ?? 0) <= place; next += 1) {
      to = Math.max(to, spans[next]?.to ?? 0);
    }
    return place < to;
  });
}

/** The number of the object whose word `obj` stands at `at`; -1 when it cannot be told. */
function numberBefore(file: Buffer, at: number): number {
  const before = file.toString('latin1', Math.max(0, at - 40), at);
  return Number(/(?<![\d.])0*(\d{1,15})[\s\0]+\d+[\s\0]*$/u.exec(before)?.[1] ?? -1);
}

/** Reads the objects of a file, and counts what that costs. */
class Objects {
  private readonly places = new Map<number, Place[]>();
  private readonly source: Source;
  private readonly inside: Source[] = [];
  private read = 0;

  constructor(file: Buffer) {
    this.source = new Source(file);
  }

  private note(length: number): void {
    this.read += length;
    if (this.read > DICTIONARIES_MAX) {
      throw new Refused('too_large');
    }
  }

  private put(number: number, place: Place): void {
    const known = this.places.get(number);
    if (known === undefined) {
      this.places.set(number, [place]);
    } else {
      known.push(place);
    }
  }

  /**
   * Every object stream, found by the head of an object wherever one stands. A name that only such a
   * stream has, where none was found, is one that a viewer may read and this did not.
   */
  streams(marks: Marks): Packed[] {
    const { bytes: file } = this.source;
    const packed: Packed[] = [];
    const streams: Span[] = [];
    const plain: Span[] = [];
    const all: Span[] = [];
    let unpacked = 0;
    for (let at = file.indexOf('obj'); at >= 0; at = file.indexOf('obj', at + 3)) {
      const reader = new Reader(this.source, at + 3);
      reader.skip();
      const from = reader.at;
      const isDictionary = reader.isDictionary();
      const number = numberBefore(file, at);
      if (number >= 0 || isDictionary || reader.isList()) {
        this.put(number, { source: this.source, at: from });
      }
      const dictionary = isDictionary ? reader.dictionary() : null;
      const span = { from, to: reader.at };
      reader.skip();
      this.note(reader.at - at);
      if (reader.isCut()) {
        throw new Refused('too_large');
      }
      if (dictionary === null) {
        continue;
      }
      all.push(span);
      if (dictionary.odd) {
        continue;
      }
      plain.push(span);
      const { entries: keys } = dictionary;
      const type = keys.get('Type');
      const objects =
        (type?.is === 'name' && type.name === OBJECT_STREAM) || (keys.has(FIRST) && keys.has('N'));
      if (!objects || !reader.startsWith('stream')) {
        continue;
      }
      if (packed.length >= STREAM_COUNT_MAX) {
        throw new Refused('too_large');
      }
      const limit = Math.min(STREAM_MAX, STREAMS_MAX - unpacked);
      const bytes = unpack(file, reader.at + 'stream'.length, dictionary, Math.max(1, limit));
      unpacked += bytes.length;
      streams.push(span);
      packed.push({ bytes, keys });
    }
    if (
      !areCovered(marks.objectStreams, streams) ||
      !areCovered(marks.firsts, plain) ||
      !areCovered(marks.opens, all)
    ) {
      throw new Refused('broken');
    }
    return packed;
  }

  /** The objects of an object stream; with `marks` where they stand that lead to something done. */
  unpacked({ bytes, keys }: Packed, marks: Marks): void {
    const [count, first] = ['N', FIRST].map((name) => {
      const value = keys.get(name);
      return value?.is === 'word' && INTEGER.test(value.text) ? Number(value.text) : -1;
    });
    if (count === undefined || first === undefined || count < 0 || first < 0) {
      throw new Refused('broken');
    }
    if (count > OBJECTS_MAX) {
      throw new Refused('too_large');
    }
    const head = bytes.toString('latin1', 0, first).split(/[ \t\r\n\f\0]+/u, count * 2 + 2);
    const numbers = head
      .filter((text) => text !== '')
      .map((text) => (INTEGER.test(text) ? Number(text) : NaN));
    const source = new Source(bytes);
    this.inside.push(source);
    const spans: Span[] = [];
    for (let n = 0; n < count; n += 1) {
      const [number, offset] = [numbers[n * 2], numbers[n * 2 + 1]];
      if (number === undefined || offset === undefined || !Number.isInteger(number + offset)) {
        throw new Refused('broken');
      }
      const reader = new Reader(source, first + offset);
      reader.skip();
      const from = reader.at;
      this.put(number, { source, at: from });
      if (marks.mayOpen && reader.isDictionary()) {
        reader.dictionary();
        this.note(reader.at - from);
        spans.push({ from, to: reader.at });
      }
    }
    spans.sort((a, b) => a.from - b.from);
    if (!areCovered(marks.opens, spans)) {
      throw new Refused('broken');
    }
  }

  /** Whether a viewer opens an address by itself: with the file, or on another occasion. */
  opensAddress(): boolean {
    type Step = { value: Value; by: 'OpenAction' | 'AA' | 'action' };
    const steps = [this.source, ...this.inside].flatMap(({ opens }) =>
      opens.map(({ key, value }): Step => ({ value, by: key === 'AA' ? 'AA' : 'OpenAction' })),
    );
    const seen = new Set<string>();
    for (let step = steps.pop(); step !== undefined; step = steps.pop()) {
      const { value, by } = step;
      if (value.is === 'stray' || (value.is === 'word' && value.text !== 'null')) {
        // Perhaps a reference, written as only some viewers read it.
        return true;
      }
      if (value.is === 'reference') {
        const known = `${by} ${String(value.number)}`;
        if (!seen.has(known)) {
          seen.add(known);
          for (const found of this.valuesOf(value.number)) {
            steps.push({ value: found, by });
          }
        }
      } else if (value.is === 'list') {
        if (value.count > value.items.length) {
          return true;
        }
        // What `OpenAction` lists is a place in the file.
        const items = value.items.filter((item) => by !== 'OpenAction' || item.is === 'dictionary');
        steps.push(...items.map((item) => ({ value: item, by })));
      } else if (value.is === 'dictionary') {
        const kind = value.entries.get('S');
        const isNamed = kind === undefined || (kind.is === 'name' && kind.name !== 'URI');
        if (!isNamed || value.twice || value.odd) {
          return true;
        }
        const next = kind === undefined && by === 'AA' ? OCCASIONS : ['Next'];
        for (const key of next) {
          const found = value.entries.get(key);
          if (found !== undefined) {
            steps.push({ value: found, by: 'action' });
          }
        }
      }
    }
    return false;
  }

  private valuesOf(number: number): Value[] {
    const values: Value[] = [];
    const places = [this.places.get(number) ?? [], this.places.get(-1) ?? []].flat();
    for (const { source, at } of places) {
      const reader = new Reader(source, at);
      const value = reader.value(0);
      this.note(reader.at - at);
      if (value === null) {
        throw new Refused('broken');
      }
      values.push(value);
    }
    if (values.length === 0) {
      throw new Refused('broken');
    }
    return values;
  }
}

/** Null when a PDF is one and holds nothing of what is refused, as far as it can be read here. */
export function refusalOfPdf(file: Buffer): PdfRefusal | null {
  if (file.subarray(0, 5).toString('latin1') !== '%PDF-') {
    return 'bad_type';
  }
  const seen = { rendition: false, doubtful: false };
  try {
    const marks = readNames(file, seen);
    const objects = new Objects(file);
    const packed = objects
      .streams(marks)
      .map((one) => ({ one, marks: readNames(one.bytes, seen) }));
    if (seen.rendition && seen.doubtful) {
      return 'macros';
    }
    if ([marks, ...packed.map((each) => each.marks)].some(({ mayOpen }) => mayOpen)) {
      for (const { one, marks: inside } of packed) {
        objects.unpacked(one, inside);
      }
      if (objects.opensAddress()) {
        return 'outside_link';
      }
    }
    return null;
  } catch (error) {
    if (error instanceof Refused) {
      return error.reason;
    }
    throw error;
  }
}

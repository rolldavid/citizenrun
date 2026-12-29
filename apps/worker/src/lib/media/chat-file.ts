import { constants, inflateRawSync } from 'node:zlib';
import { refusalOfFormula, refusalOfLines } from './chat-formula.ts';
import type { FormulaRefusal } from './chat-formula.ts';
import { refusalOfPdf } from './chat-pdf.ts';
import { XmlError, attributeOf, isPlainXml, xmlElements } from './chat-xml.ts';
import type { XmlElement } from './chat-xml.ts';

// What a file sent in a chat really is, told from its bytes. Nothing here opens a file to show it: a
// document is unpacked only as far as its own words, its description and its links, each within a fixed
// size. What can run, carries another file or loads something from outside is refused, as far as it can
// be told from here, and so is what cannot be read here. None of this says that a file is safe to open.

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
/** The same for the parts that hold the words and numbers of a document. */
const WORDS_MAX = 64 * 1024 * 1024;
const WORDS_ALL_MAX = 128 * 1024 * 1024;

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
  if (at !== end || overlap(file, entries)) {
    throw new Refused('broken');
  }
  if (unpacked > UNPACKED_MAX) {
    throw new Refused('too_large');
  }
  return entries;
}

/** Where the packed bytes of a part begin. */
function dataAt(file: Buffer, { at }: Entry): number {
  return at + 30 + file.readUInt16LE(at + 26) + file.readUInt16LE(at + 28);
}

/** Whether two parts share bytes: one packed block could then be read again for each of many. */
function overlap(file: Buffer, entries: readonly Entry[]): boolean {
  let end = 0;
  return entries
    .toSorted((a, b) => a.at - b.at)
    .some((entry) => {
      const shares = entry.at < end;
      end = dataAt(file, entry) + entry.packed;
      return shares;
    });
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

function packedOf(file: Buffer, entry: Entry): Buffer {
  const from = dataAt(file, entry);
  return file.subarray(from, from + entry.packed);
}

/** So much of a part that nothing calls XML is unpacked to see how it begins. */
const LOOK_BYTES = 1024;
/** `<?xm` as the letters of old mainframes. */
const OTHER_LETTERS = Buffer.from('4c6fa794', 'hex');

/** Whether bytes begin like XML, in any encoding a program may take; null while they say nothing. */
function beginsLikeXml(bytes: Buffer): boolean | null {
  if (bytes.subarray(0, 4).equals(OTHER_LETTERS)) {
    return true;
  }
  const mark = [
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from([0xff, 0xfe]),
    Buffer.from([0xfe, 0xff]),
  ];
  let at = 0;
  for (const sign of mark) {
    at = at === 0 && bytes.subarray(0, sign.length).equals(sign) ? sign.length : at;
  }
  // The zeros of an encoding with two or four bytes for a letter.
  while (at < bytes.length && [0x20, 0x09, 0x0a, 0x0d, 0].includes(bytes[at] ?? 0)) {
    at += 1;
  }
  return at < bytes.length ? bytes[at] === 0x3c : null;
}

/** The same of a part, from its first bytes; null too when they cannot be unpacked by themselves. */
function startsLikeXml(file: Buffer, entry: Entry): boolean | null {
  const start = packedOf(file, entry).subarray(0, LOOK_BYTES);
  if (entry.method === 0) {
    return beginsLikeXml(start);
  }
  try {
    const options = { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: PART_MAX };
    return beginsLikeXml(inflateRawSync(start, options));
  } catch {
    return null;
  }
}

/** One part, unpacked within its limit. */
function unpackPart(file: Buffer, entry: Entry, limit: number): Buffer {
  const packed = packedOf(file, entry);
  let bytes: Buffer;
  try {
    bytes = entry.method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: limit });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    throw new Refused(code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'broken');
  }
  if (bytes.byteLength > limit) {
    throw new Refused('too_large');
  }
  return bytes;
}

/** One part of XML. */
function readPart(file: Buffer, entry: Entry, limit: number): Buffer {
  const bytes = unpackPart(file, entry, limit);
  if (!isPlainXml(bytes)) {
    throw new Refused('broken');
  }
  return bytes;
}

type Contents = FormulaRefusal | null;

/** What a link may lead to by its kind of address; others hand a text to a program on the computer. */
const ADDRESSES = new Set([
  'http',
  'https',
  'mailto',
  'tel',
  'sms',
  'ftp',
  'ftps',
  'sip',
  'news',
  'file',
  'about',
]);
const PROGRAM_FILE =
  /\.(?:exe|scr|pif|bat|cmd|cpl|dll|lnk|msi|msix|appx|appinstaller|application|appref-ms|hta|js|jse|vbs|vbe|wsf|wsh|ps1|psm1|reg|inf|scf|url|chm|msc|jar)(?=$|[\s?#"'/\\])/iu;

/** Whether a link starts a program when it is pressed: by its own kind of address, or as a file. */
function startsProgram(target: string): boolean {
  // Spaces and signs without a picture are passed over in front of an address.
  const address = decoded(target).replace(/^[\s\p{Cc}\p{Cf}]+/u, '');
  const [, written = '', port] = /^([a-z][a-z0-9+.-]+):(\d)?/iu.exec(address) ?? [];
  // A name of a computer with a port looks like one.
  const isHost = written === '' || (port !== undefined && written.includes('.'));
  const scheme = isHost ? undefined : written.toLowerCase();
  if (scheme !== undefined && !ADDRESSES.has(scheme)) {
    return true;
  }
  return (scheme === undefined || scheme === 'file') && PROGRAM_FILE.test(address);
}

function decoded(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

const STARTS_DDE = /^[\s"\\]*DDE(?:AUTO)?(?![\p{L}\p{N}_])/iu;
/** Fields that put something from elsewhere into the text, by their names of today and of before. */
const LOADS =
  /^[\s"\\]*(?:INCLUDETEXT|INCLUDEPICTURE|INCLUDE|IMPORT|LINK|DATABASE|RD)(?![\p{L}\p{N}_])/iu;
/** The name of another computer, or an address but that of a picture in the same mail or in itself. */
const ELSEWHERE = /\/\/|(?:^|[\s"])\\{2}|(?<![\p{L}\p{N}])(?!cid:|data:)[a-z][a-z0-9+.-]{1,20}:/iu;
const FIELD_TEXT = new Set(['instrText']);
const FIELD_PARTS = new Set(['fldChar', 'fldSimple', 'instrText']);
/** So many fields in one another no real text has. */
const FIELDS_DEEP = 100;

/** The name of a field to its end, or the sign that begins a sum. */
const NAMED = /^\s*(?:=|[\p{L}\p{N}_]+[\s"\\])/u;
/** A field that is a link, and where it leads. */
const LINKS_TO = /^[\s"\\]*HYPERLINK\s+(?:"([^"]*)|([^\s"]+))/iu;

/** What the instruction of a field does. `cut` when a part of it is another field. */
function refusalOfField(said: string, cut: boolean): Contents {
  if (STARTS_DDE.test(said)) {
    return 'macros';
  }
  const [, quoted, plain] = LINKS_TO.exec(said) ?? [];
  if (startsProgram(quoted ?? plain ?? '')) {
    return 'outside_link';
  }
  const loads = LOADS.exec(said);
  return loads !== null && (cut || ELSEWHERE.test(said.slice(loads[0].length)))
    ? 'outside_link'
    : null;
}

type Field = { said: string; cut: boolean; done: boolean };

/**
 * Whether a field of a text asks another program for its value, or loads it from an address. Its
 * instruction may be cut into many pieces; one whose name is made by a field in it is put together only
 * when it is opened.
 */
function refusalOfFields(xml: string): Contents {
  const open: Field[] = [];
  let loose = '';
  for (const element of xmlElements(xml, FIELD_PARTS, FIELD_TEXT)) {
    const field = open.at(-1);
    let refusal: Contents = null;
    if (element.name === 'fldSimple') {
      refusal = refusalOfField(attributeOf(element, 'instr'), false);
    } else if (element.name === 'instrText') {
      if (field?.done === false) {
        field.said += element.words;
      } else {
        loose += element.words;
      }
    } else if (attributeOf(element, 'fldCharType') === 'begin') {
      if (field?.done === false) {
        if (!NAMED.test(field.said)) {
          return 'macros';
        }
        field.cut = true;
      }
      if (open.length >= FIELDS_DEEP) {
        throw new Refused('broken');
      }
      open.push({ said: '', cut: false, done: false });
    } else if (field !== undefined) {
      refusal = field.done ? null : refusalOfField(field.said, field.cut);
      field.done = true;
      if (attributeOf(element, 'fldCharType') === 'end') {
        open.pop();
      }
    }
    if (refusal !== null) {
      return refusal;
    }
  }
  for (const { said, cut } of [{ said: loose, cut: false }, ...open]) {
    const refusal = refusalOfField(said, cut);
    if (refusal !== null) {
      return refusal;
    }
  }
  return null;
}

const FORMULAS = new Set([
  'f',
  'formula',
  'formula1',
  'formula2',
  'definedName',
  'calculatedColumnFormula',
  'totalsRowFormula',
]);
const PICTURES = new Set(['blip', 'svgBlip']);
/** What older documents draw with a picture, and the attributes that say where it lies. */
const DRAWN = new Set(['imagedata', 'image', 'fill', 'stroke']);
const DRAWN_FROM = ['src', 'href', 'althref'];
/** The elements a reader presses. The one for a pointer that only passes over is none of them. */
const PRESSED = new Set(['hyperlink', 'hlinkClick']);
const ACTIONS = new Set(['hlinkClick', 'hlinkHover', 'hlinkMouseOver', 'cmd']);
const MERGES = new Set(['connectString', 'query', 'dataSource', 'udl']);
const SOURCES = new Set(['connection', 'queryTable', 'pivotCacheDefinition', 'cacheSource']);

function isOn(element: XmlElement, attribute: string): boolean {
  return !['', '0', 'false'].includes(attributeOf(element, attribute).trim());
}

/** Whether a table asks for data from outside as soon as it is opened, or every few minutes. */
function refreshesItself(xml: string): boolean {
  let pivot = false;
  for (const element of xmlElements(xml, SOURCES)) {
    const refreshes = isOn(element, 'refreshOnLoad');
    if (element.name === 'pivotCacheDefinition') {
      pivot = refreshes;
    } else if (element.name === 'cacheSource') {
      // One over a sheet of the same table only counts again.
      if (pivot && attributeOf(element, 'type').trim() !== 'worksheet') {
        return true;
      }
    } else if (refreshes || isOn(element, 'interval')) {
      return true;
    }
  }
  return false;
}

/** The names and signs without which no formula is refused; also those that could hide one. */
const FORMULA_SIGNS = /[|]|&#|<!|webservice|image|rtd|call|register/iu;

function refusalOfTable(bytes: Buffer): Contents {
  if (bytes.includes('ddeLink')) {
    return 'macros';
  }
  const xml = bytes.toString('utf8');
  if ((bytes.includes('refreshOnLoad') || bytes.includes('interval')) && refreshesItself(xml)) {
    return 'outside_link';
  }
  if (FORMULA_SIGNS.test(xml)) {
    for (const { words } of xmlElements(xml, FORMULAS, FORMULAS)) {
      const refusal = refusalOfFormula(words);
      if (refusal !== null) {
        return refusal;
      }
    }
  }
  return null;
}

/** Whether a part loads something from outside, or runs it, by something else than its words. */
function refusalOfParts(bytes: Buffer, links: ReadonlySet<string>): Contents {
  const xml = bytes.toString('utf8');
  if (bytes.includes('blip') || bytes.includes('svgBlip')) {
    // A picture that is linked and not carried, whatever its link says it is.
    for (const picture of xmlElements(xml, PICTURES)) {
      if (attributeOf(picture, 'link') !== '') {
        return 'outside_link';
      }
    }
  }
  if (bytes.includes('src') || bytes.includes('href')) {
    for (const { name, attributes } of xmlElements(xml, DRAWN)) {
      for (const [key, value] of attributes) {
        const from = DRAWN_FROM.includes(key.slice(key.indexOf(':') + 1));
        // On a drawn image too `href` alone is a link; with its prefix it is where the image lies.
        if (from && ELSEWHERE.test(value) && !(name === 'image' && key === 'href')) {
          return 'outside_link';
        }
      }
    }
  }
  if (bytes.includes('hlink') || bytes.includes('cmd')) {
    for (const element of xmlElements(xml, ACTIONS)) {
      const action = attributeOf(element, element.name === 'cmd' ? 'type' : 'action');
      if (/^\s*(?:verb|ppaction:\/\/(?:program|macro|ole))/iu.test(action)) {
        return 'macros';
      }
    }
  }
  if (bytes.includes('mailMerge')) {
    // The people a letter goes to, asked from a database when it is opened.
    for (const element of xmlElements(xml, MERGES)) {
      if (attributeOf(element, 'val') !== '' || element.name === 'dataSource') {
        return 'outside_link';
      }
    }
  }
  if (links.size > 0) {
    // An address outside is for a reader to press. Whatever else names it loads it.
    for (const { name, attributes } of xmlElements(xml, null)) {
      for (const [key, value] of PRESSED.has(name) ? [] : attributes) {
        if (links.has(value) && key.includes(':') && !key.startsWith('xmlns:')) {
          return 'outside_link';
        }
      }
    }
  }
  return null;
}

/** Whether some words of a document start a program or load something when it is opened. */
function refusalOfWords(bytes: Buffer, isTable: boolean): Contents {
  if (isTable) {
    return refusalOfTable(bytes);
  }
  if (bytes.includes('instrText') || bytes.includes('fldSimple')) {
    return refusalOfFields(bytes.toString('utf8'));
  }
  return null;
}

/** The attributes of every element of one name. */
function elements(xml: string, name: string): ReadonlyMap<string, string>[] {
  return Array.from(xmlElements(xml, new Set([name])), ({ attributes }) => attributes);
}

/** A type without the spaces around it and what may follow it, which programs pass over. */
function typeOf(attributes: ReadonlyMap<string, string>, name: string): string {
  return (attributes.get(name) ?? '').split(';', 1)[0]?.trim() ?? '';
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
    const bytes = readPart(file, entry, Math.min(PART_MAX, left));
    left -= bytes.length;
    return bytes.toString('utf8');
  };
  const description = entries.find(({ name }) => name === '[Content_Types].xml');
  if (description === undefined || !entries.some(({ name }) => name === main.part)) {
    throw new Refused('bad_type');
  }
  const types = read(description);
  const overrides = elements(types, 'Override');
  const defaults = elements(types, 'Default');
  const declared = [...defaults, ...overrides].map((one) => typeOf(one, 'ContentType'));
  if (declared.some((type) => /macroenabled|macrosheet|vbaproject|activex/iu.test(type))) {
    throw new Refused('macros');
  }
  if (declared.some((type) => /oleobject|\.package$/iu.test(type))) {
    throw new Refused('embedded');
  }
  if (declared.some((type) => /\.externallink\+xml$/iu.test(type))) {
    throw new Refused('outside_link');
  }
  // The main part has a type of its own, or the one of every part with its ending.
  const own = overrides.filter((one) => one.get('PartName') === `/${main.part}`);
  const said = own.length > 0 ? own : defaults.filter((one) => one.get('Extension') === 'xml');
  if (said.length !== 1 || said[0]?.get('ContentType') !== main.type) {
    throw new Refused('bad_type');
  }
  const links = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!isRelations(entry)) {
      continue;
    }
    const outside = new Set<string>();
    // `word/_rels/document.xml.rels` holds those of `word/document.xml`.
    links.set(entry.name.toLowerCase().replace(/_rels\/([^/]*)\.rels$/u, '$1'), outside);
    for (const link of elements(read(entry), 'Relationship')) {
      const type = typeOf(link, 'Type');
      if (/\/(?:vbaproject|activexcontrol|xl(?:intl)?macrosheet)/iu.test(type)) {
        throw new Refused('macros');
      }
      if (/\/(?:oleobject|package|control|afchunk|subdocument)$/iu.test(type)) {
        throw new Refused('embedded');
      }
      const mode = link.get('TargetMode');
      const inside = mode === undefined || mode === 'Internal';
      // A link a reader presses is text; everything else from outside loads by itself.
      if (
        (!inside && !(mode === 'External' && type.endsWith('/hyperlink'))) ||
        /\/externallink$/iu.test(type)
      ) {
        throw new Refused('outside_link');
      }
      const target = link.get('Target') ?? '';
      if (inside && (ELSEWHERE.test(target) || /^\s*[\\/]{2}/u.test(target))) {
        // Some programs go by the address and not by what is said of it.
        throw new Refused('outside_link');
      }
      if (!inside) {
        if (startsProgram(target)) {
          throw new Refused('outside_link');
        }
        outside.add(link.get('Id') ?? '');
      }
    }
  }
  checkWords(file, main, entries, { defaults, overrides, links });
}

function isRelations({ name }: Entry): boolean {
  return name.toLowerCase().endsWith('.rels');
}

/** Every other part of XML, by its ending, by what the description calls it or by how it begins. */
function checkWords(
  file: Buffer,
  main: { part: string },
  entries: readonly Entry[],
  {
    defaults,
    overrides,
    links,
  }: Record<'defaults' | 'overrides', ReadonlyMap<string, string>[]> & {
    /** The ids of what lies outside, for each part that names some. */
    links: ReadonlyMap<string, ReadonlySet<string>>;
  },
): void {
  const named = (list: ReadonlyMap<string, string>[], key: string) =>
    new Set(
      list
        .filter((one) => /xml\s*(?:;|$)/iu.test(one.get('ContentType') ?? ''))
        .map((one) => (one.get(key) ?? '').toLowerCase()),
    );
  const [endings, parts] = [named(defaults, 'Extension'), named(overrides, 'PartName')];
  let left = WORDS_ALL_MAX;
  for (const entry of entries) {
    const name = entry.name.toLowerCase();
    const ending = name.slice(name.lastIndexOf('.') + 1);
    const isXml = ending === 'xml' || ending === 'vml' || endings.has(ending);
    if (isRelations(entry)) {
      continue;
    }
    // Some programs go by how a part begins, so one that nothing calls XML is looked at too.
    const isCalled = isXml || parts.has(`/${name}`);
    const starts = isCalled || startsLikeXml(file, entry);
    if (starts === false) {
      continue;
    }
    const bytes = unpackPart(file, entry, Math.min(WORDS_MAX, left));
    left -= bytes.length;
    if (starts === null && beginsLikeXml(bytes) !== true) {
      continue;
    }
    if (!isPlainXml(bytes)) {
      throw new Refused('broken');
    }
    const refusal =
      refusalOfParts(bytes, links.get(name) ?? new Set()) ??
      refusalOfWords(bytes, main.part.startsWith('xl/'));
    if (refusal !== null) {
      throw new Refused(refusal);
    }
  }
}

/** Null when the bytes are what the type says and nothing more; else why they are refused. */
export function refusalOfChatFile(bytes: Uint8Array, contentType: string): ChatFileRefusal | null {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (contentType === 'application/pdf') {
    return refusalOfPdf(file);
  }
  if (contentType === 'text/plain' || contentType === 'text/csv') {
    const text = file.includes(0) ? null : utf8(file);
    if (text === null) {
      return 'bad_type';
    }
    return contentType === 'text/csv' ? refusalOfLines(text) : null;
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
    if (error instanceof XmlError) {
      return 'broken';
    }
    throw error;
  }
}

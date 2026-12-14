// A synchronous reader of one worksheet of an .xlsx workbook, for parsers that cannot await (a
// filing adapter's `combineParts` and `parse`). It reads the zip's central directory itself,
// inflates each part it needs with `inflateRawSync`, and reads the workbook's XML with
// fast-xml-parser. Sizes are bounded; a workbook it cannot read throws XlsxFormatError.
import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import { XlsxFormatError } from './xlsx.ts';

/** The largest workbook file read. */
export const XLSX_SYNC_MAX_BYTES = 50_000_000;
/** The largest inflated part. */
export const XLSX_SYNC_MAX_PART_BYTES = 100_000_000;
/** The most entries a workbook's zip may list. */
const MAX_ENTRIES = 2_000;
/** The most rows and columns read from a sheet. */
const MAX_ROWS = 1_000_000;
const MAX_COLUMNS = 16_384;

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

type ZipEntry = {
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
};

/** The zip's entries by name, from its central directory. */
function zipEntries(bytes: Buffer): Map<string, ZipEntry> {
  const min = Math.max(0, bytes.length - 65_557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= min; i -= 1) {
    if (bytes.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new XlsxFormatError('the workbook is not a zip file');
  }
  const count = bytes.readUInt16LE(eocd + 10);
  const offset = bytes.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES || offset >= bytes.length) {
    throw new XlsxFormatError('the workbook zip directory is not readable');
  }
  const entries = new Map<string, ZipEntry>();
  let at = offset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== CENTRAL_SIGNATURE) {
      throw new XlsxFormatError('the workbook zip directory is not readable');
    }
    const method = bytes.readUInt16LE(at + 10);
    const compressedSize = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const localOffset = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    entries.set(name, { method, compressedSize, size, localOffset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** The inflated bytes of one entry, or null when the zip has no entry of the name. */
function entryText(bytes: Buffer, entries: Map<string, ZipEntry>, name: string): string | null {
  const entry = entries.get(name);
  if (entry === undefined) {
    return null;
  }
  const at = entry.localOffset;
  if (at + 30 > bytes.length || bytes.readUInt32LE(at) !== LOCAL_SIGNATURE) {
    throw new XlsxFormatError('a workbook part is not readable');
  }
  const start = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
  const end = start + entry.compressedSize;
  if (end > bytes.length || entry.size > XLSX_SYNC_MAX_PART_BYTES) {
    throw new XlsxFormatError('a workbook part is not readable');
  }
  const raw = bytes.subarray(start, end);
  let out: Buffer;
  if (entry.method === 0) {
    out = Buffer.from(raw);
  } else if (entry.method === 8) {
    try {
      out = inflateRawSync(raw, { maxOutputLength: XLSX_SYNC_MAX_PART_BYTES });
    } catch {
      throw new XlsxFormatError('a workbook part does not inflate');
    }
  } else {
    throw new XlsxFormatError('a workbook part uses an unknown compression');
  }
  return out.toString('utf8');
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: false,
  isArray: (name) => ['si', 'r', 'row', 'c', 'sheet', 'Relationship'].includes(name),
});

type XmlNode = Record<string, unknown>;

function asNode(value: unknown): XmlNode | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as XmlNode)
    : null;
}

function asList(value: unknown): XmlNode[] {
  return Array.isArray(value) ? value.map(asNode).filter((n): n is XmlNode => n !== null) : [];
}

/** The text of a `<t>` element: a plain string, or an element whose text is under `#text`. */
function textOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  const node = asNode(value);
  const text = node?.['#text'];
  return typeof text === 'string' ? text : '';
}

/** The text of a string item (`<si>` or `<is>`): its `<t>`, or its runs' `<t>` joined. */
function itemText(node: XmlNode | null): string {
  if (node === null) {
    return '';
  }
  if (node['t'] !== undefined) {
    return textOf(node['t']);
  }
  return asList(node['r'])
    .map((run) => textOf(run['t']))
    .join('');
}

function parse(text: string): XmlNode {
  const doc = asNode(parser.parse(text));
  if (doc === null) {
    throw new XlsxFormatError('a workbook part is not XML');
  }
  return doc;
}

/** The workbook's sheets in workbook order, each with its name and path, through the workbook's relationships. */
function sheetPaths(
  bytes: Buffer,
  entries: Map<string, ZipEntry>,
): readonly { name: string; path: string }[] {
  const workbook = entryText(bytes, entries, 'xl/workbook.xml');
  const rels = entryText(bytes, entries, 'xl/_rels/workbook.xml.rels');
  if (workbook === null || rels === null) {
    throw new XlsxFormatError('the workbook has no sheet list');
  }
  const sheets = asList(asNode(asNode(parse(workbook)['workbook'])?.['sheets'])?.['sheet']);
  const relations = asList(asNode(parse(rels)['Relationships'])?.['Relationship']);
  const out = sheets.map((sheet) => {
    const id = sheet['@_r:id'];
    const name = sheet['@_name'];
    const target = relations.find((relation) => relation['@_Id'] === id)?.['@_Target'];
    if (typeof id !== 'string' || typeof target !== 'string') {
      throw new XlsxFormatError('a sheet of the workbook has no part');
    }
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    if (path.includes('..') || !entries.has(path)) {
      throw new XlsxFormatError('a sheet of the workbook has no part');
    }
    return { name: typeof name === 'string' ? name : '', path };
  });
  if (out.length === 0) {
    throw new XlsxFormatError('the workbook has no first sheet');
  }
  return out;
}

/** `A` is 0, `Z` 25, `AA` 26; -1 for a reference with no letters. */
function columnIndex(ref: string): number {
  const letters = /^([A-Z]{1,3})\d+$/u.exec(ref)?.[1];
  if (letters === undefined) {
    return -1;
  }
  let index = 0;
  for (const letter of letters) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return index - 1;
}

/**
 * The first sheet's rows in sheet order, each cell's value as the file writes it (a shared or
 * inline string, a number's text, `TRUE`/`FALSE` for a boolean) or null for an empty cell; each
 * row as wide as its last written cell. Empty rows are left out.
 */
export function readFirstSheetSync(workbook: Uint8Array): (string | null)[][] {
  const [first] = readSheetsSync(workbook, 1);
  return first?.rows ?? [];
}

/**
 * Every sheet of the workbook (at most `limit`), in workbook order, with its name and its rows as
 * `readFirstSheetSync` gives them.
 */
export function readSheetsSync(
  workbook: Uint8Array,
  limit = 50,
): readonly { name: string; rows: (string | null)[][] }[] {
  if (workbook.byteLength > XLSX_SYNC_MAX_BYTES) {
    throw new XlsxFormatError('the workbook is too large');
  }
  const bytes = Buffer.from(workbook.buffer, workbook.byteOffset, workbook.byteLength);
  const entries = zipEntries(bytes);
  const sharedText = entryText(bytes, entries, 'xl/sharedStrings.xml');
  const shared =
    sharedText === null
      ? []
      : asList(asNode(parse(sharedText)['sst'])?.['si']).map((item) => itemText(item));
  return sheetPaths(bytes, entries)
    .slice(0, limit)
    .map((sheet) => {
      const sheetText = entryText(bytes, entries, sheet.path);
      if (sheetText === null) {
        throw new XlsxFormatError('the workbook has no first sheet');
      }
      return { name: sheet.name, rows: sheetRows(sheetText, shared) };
    });
}

/** One sheet's rows from its XML and the shared strings. */
function sheetRows(sheetText: string, shared: readonly string[]): (string | null)[][] {
  const rows = asList(asNode(asNode(parse(sheetText)['worksheet'])?.['sheetData'])?.['row']);
  if (rows.length > MAX_ROWS) {
    throw new XlsxFormatError('the sheet has too many rows');
  }
  const out: (string | null)[][] = [];
  for (const row of rows) {
    const cells: (string | null)[] = [];
    let next = 0;
    for (const cell of asList(row['c'])) {
      const ref = cell['@_r'];
      const index = typeof ref === 'string' ? columnIndex(ref) : next;
      if (index < 0 || index >= MAX_COLUMNS) {
        throw new XlsxFormatError('a cell reference is not readable');
      }
      const type = cell['@_t'];
      const raw = cell['v'] === undefined ? null : textOf(cell['v']);
      let value: string | null;
      if (type === 's' && raw === null) {
        // A shared-string cell may leave out its value (ECMA-376 Part 1, 18.3.1.4): it is empty.
        value = null;
      } else if (type === 's') {
        const at = raw === null || raw.trim() === '' ? Number.NaN : Number(raw);
        if (!Number.isInteger(at) || at < 0 || at >= shared.length) {
          throw new XlsxFormatError('a shared string index is not readable');
        }
        value = shared[at] ?? null;
      } else if (type === 'inlineStr') {
        value = itemText(asNode(cell['is']));
      } else if (type === 'b') {
        value = raw === null ? null : raw === '1' ? 'TRUE' : 'FALSE';
      } else {
        value = raw;
      }
      while (cells.length < index) {
        cells.push(null);
      }
      cells[index] = value === '' ? null : value;
      next = index + 1;
    }
    if (cells.some((value) => value !== null)) {
      out.push(cells);
    }
  }
  return out;
}

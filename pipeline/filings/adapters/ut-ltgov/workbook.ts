// A synchronous reader of the first worksheet of an .xlsx workbook, for the adapter's `parse`, which
// cannot await (the reader of pipeline/lib/xlsx.ts streams). It reads the zip's central directory,
// inflates each part it needs with `inflateRawSync` and reads the parts' XML with fast-xml-parser.
// Sizes are bounded; a body it cannot read throws XlsxFormatError, whose messages quote no cell.
import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import { XlsxFormatError } from '../../../lib/xlsx.ts';

/** The largest workbook read. */
export const WORKBOOK_MAX_BYTES = 50_000_000;
/** The largest inflated part. */
const MAX_PART_BYTES = 100_000_000;
const MAX_ENTRIES = 2_000;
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
    throw new XlsxFormatError('the body is not a zip file');
  }
  const count = bytes.readUInt16LE(eocd + 10);
  const offset = bytes.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES || offset >= bytes.length) {
    throw new XlsxFormatError('the zip directory is not readable');
  }
  const entries = new Map<string, ZipEntry>();
  let at = offset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== CENTRAL_SIGNATURE) {
      throw new XlsxFormatError('the zip directory is not readable');
    }
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    entries.set(bytes.toString('utf8', at + 46, at + 46 + nameLength), {
      method: bytes.readUInt16LE(at + 10),
      compressedSize: bytes.readUInt32LE(at + 20),
      size: bytes.readUInt32LE(at + 24),
      localOffset: bytes.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** The inflated text of one entry, or null when the zip has no entry of the name. */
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
  if (end > bytes.length || entry.size > MAX_PART_BYTES) {
    throw new XlsxFormatError('a workbook part is not readable');
  }
  const raw = bytes.subarray(start, end);
  if (entry.method === 0) {
    return Buffer.from(raw).toString('utf8');
  }
  if (entry.method !== 8) {
    throw new XlsxFormatError('a workbook part uses an unknown compression');
  }
  try {
    return inflateRawSync(raw, { maxOutputLength: MAX_PART_BYTES }).toString('utf8');
  } catch {
    throw new XlsxFormatError('a workbook part does not inflate');
  }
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
  return Array.isArray(value)
    ? value.map(asNode).filter((node): node is XmlNode => node !== null)
    : [];
}

/** The text of a `<t>` or `<v>` element: a plain string, or an element whose text is `#text`. */
function textOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  const text = asNode(value)?.['#text'];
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

function parseXml(text: string): XmlNode {
  let doc: unknown;
  try {
    doc = parser.parse(text);
  } catch {
    throw new XlsxFormatError('a workbook part is not XML');
  }
  const node = asNode(doc);
  if (node === null) {
    throw new XlsxFormatError('a workbook part is not XML');
  }
  return node;
}

/** The zip path of the workbook's first sheet, through the workbook's relationships. */
function firstSheetPath(bytes: Buffer, entries: Map<string, ZipEntry>): string {
  const workbook = entryText(bytes, entries, 'xl/workbook.xml');
  const rels = entryText(bytes, entries, 'xl/_rels/workbook.xml.rels');
  if (workbook === null || rels === null) {
    throw new XlsxFormatError('the workbook has no sheet list');
  }
  const sheets = asList(asNode(asNode(parseXml(workbook)['workbook'])?.['sheets'])?.['sheet']);
  const id = sheets[0]?.['@_r:id'];
  const relations = asList(asNode(parseXml(rels)['Relationships'])?.['Relationship']);
  const target = relations.find((relation) => relation['@_Id'] === id)?.['@_Target'];
  if (typeof id !== 'string' || typeof target !== 'string') {
    throw new XlsxFormatError('the workbook has no first sheet');
  }
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  if (path.includes('..') || !entries.has(path)) {
    throw new XlsxFormatError('the workbook has no first sheet');
  }
  return path;
}

/** `A1` is 0, `Z1` 25, `AA1` 26; -1 for a reference with no column letters. */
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
 * The first sheet's rows in sheet order: each cell's value as the file writes it (a shared or
 * inline string, a number's text, `TRUE`/`FALSE` for a boolean), null for an empty cell, each row
 * as wide as its last written cell. Rows with no value are left out.
 */
export function readFirstSheet(workbook: Uint8Array): (string | null)[][] {
  if (workbook.byteLength > WORKBOOK_MAX_BYTES) {
    throw new XlsxFormatError('the workbook is too large');
  }
  const bytes = Buffer.from(workbook.buffer, workbook.byteOffset, workbook.byteLength);
  const entries = zipEntries(bytes);
  const sharedText = entryText(bytes, entries, 'xl/sharedStrings.xml');
  const shared =
    sharedText === null
      ? []
      : asList(asNode(parseXml(sharedText)['sst'])?.['si']).map((item) => itemText(item));
  const sheetText = entryText(bytes, entries, firstSheetPath(bytes, entries));
  if (sheetText === null) {
    throw new XlsxFormatError('the workbook has no first sheet');
  }
  const rows = asList(asNode(asNode(parseXml(sheetText)['worksheet'])?.['sheetData'])?.['row']);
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
      if (type === 's') {
        const at = raw === null ? Number.NaN : Number(raw);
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
      cells[index] = value === null || value.trim() === '' ? null : value;
      next = index + 1;
    }
    if (cells.some((value) => value !== null)) {
      out.push(cells);
    }
  }
  return out;
}

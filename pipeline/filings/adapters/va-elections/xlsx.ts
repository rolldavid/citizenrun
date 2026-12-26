// Synchronous `.xlsx` spreadsheet reader for Virginia candidate list workbooks.
// Reads OOXML ZIP archives using Node's built-in deflate inflater and fast-xml-parser,
// maps Virginia's candidate spreadsheet header layouts onto canonical VA_COLUMNS, and drops
// contact columns so email, phone, and mailing address cells never leave the reader.
import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import { FilingFormatError } from '../../types.ts';

const ZIP_LOCAL_SIG = 0x04034b50;
const ZIP_CENTRAL_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;

const SHARED_STRINGS_PATH = 'xl/sharedStrings.xml';
const WORKSHEET_PATH = /^xl\/worksheets\/sheet(\d+)\.xml$/i;

/** True when `bytes` begins with the ZIP local file header (`PK\x03\x04`). */
export function isXlsxBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

/** Extracts all entries from a ZIP buffer synchronously (stored or deflated). */
function readZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate End of Central Directory (EOCD) scanning backwards from the end (max 65KB comment).
  const minPos = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let pos = buf.length - 22; pos >= minPos; pos -= 1) {
    if (buf.readUInt32LE(pos) === ZIP_EOCD_SIG) {
      eocd = pos;
      break;
    }
  }
  if (eocd === -1) {
    throw new FilingFormatError('spreadsheet is not a valid zip archive');
  }
  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset >= buf.length) {
    throw new FilingFormatError('spreadsheet central directory is out of bounds');
  }

  const out = new Map<string, Uint8Array>();
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== ZIP_CENTRAL_SIG) {
      throw new FilingFormatError('spreadsheet central directory entry is malformed');
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== ZIP_LOCAL_SIG) {
      throw new FilingFormatError('spreadsheet local header is malformed');
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      throw new FilingFormatError('spreadsheet entry data is truncated');
    }
    const slice = buf.subarray(dataStart, dataEnd);
    if (method === 0) {
      out.set(name, new Uint8Array(slice));
    } else if (method === 8) {
      try {
        out.set(name, new Uint8Array(inflateRawSync(slice)));
      } catch {
        throw new FilingFormatError('spreadsheet entry failed to inflate');
      }
    } else {
      throw new FilingFormatError('spreadsheet uses an unsupported compression method');
    }
  }
  return out;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
});

function asArray<T>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]) as readonly T[];
}

function textFromNode(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    return String(node);
  }
  if (node !== null && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if ('#text' in obj) return textFromNode(obj['#text']);
  }
  return '';
}

function parseSharedStrings(xmlBytes: Uint8Array | undefined): string[] {
  if (xmlBytes === undefined) return [];
  const doc = xmlParser.parse(Buffer.from(xmlBytes).toString('utf8')) as {
    sst?: { si?: unknown };
  };
  const items = asArray(doc.sst?.si);
  return items.map((item) => {
    if (item === null || typeof item !== 'object') return textFromNode(item);
    const si = item as { t?: unknown; r?: unknown };
    if (si.t !== undefined) return textFromNode(si.t);
    if (si.r !== undefined) {
      return asArray(si.r)
        .map((run) => {
          if (run !== null && typeof run === 'object' && 't' in run) {
            return textFromNode((run as { t?: unknown }).t);
          }
          return '';
        })
        .join('');
    }
    return '';
  });
}

/** Converts an Excel column ref prefix (`A`, `B`, ..., `AA`) to a 0-based column index. */
function columnIndexOf(ref: string): number {
  const letters = /^([A-Z]+)/i.exec(ref)?.[1]?.toUpperCase();
  if (letters === undefined) return -1;
  let index = 0;
  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

function cellTextValue(cell: Record<string, unknown>, sharedStrings: readonly string[]): string {
  const type = typeof cell['@_t'] === 'string' ? cell['@_t'] : '';
  if (type === 's') {
    const idx = Number(textFromNode(cell['v']));
    return Number.isInteger(idx) && idx >= 0 ? (sharedStrings[idx] ?? '') : '';
  }
  if (type === 'inlineStr') {
    const isNode = cell['is'] as { t?: unknown; r?: unknown } | undefined;
    if (isNode?.t !== undefined) return textFromNode(isNode.t);
    if (isNode?.r !== undefined) {
      return asArray(isNode.r)
        .map((run) =>
          run !== null && typeof run === 'object' && 't' in run
            ? textFromNode((run as { t?: unknown }).t)
            : '',
        )
        .join('');
    }
    return '';
  }
  if (type === 'b') {
    return textFromNode(cell['v']) === '1' ? 'TRUE' : 'FALSE';
  }
  if (type === 'e') {
    return '';
  }
  return textFromNode(cell['v']);
}

function normalizeCell(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** Reads every worksheet's rows as trimmed string arrays from a `.xlsx` buffer. */
export function readXlsxSheetsRows(bytes: Uint8Array): string[][][] {
  const entries = readZipEntries(bytes);
  const sharedStrings = parseSharedStrings(entries.get(SHARED_STRINGS_PATH));
  const sheetEntries = [...entries.entries()]
    .map(([path, data]) => {
      const match = WORKSHEET_PATH.exec(path);
      return match === null ? null : { order: Number(match[1]), data };
    })
    .filter((entry): entry is { order: number; data: Uint8Array } => entry !== null)
    .sort((a, b) => a.order - b.order);
  if (sheetEntries.length === 0) {
    throw new FilingFormatError('spreadsheet has no worksheets');
  }
  return sheetEntries.map(({ data }) => {
    const doc = xmlParser.parse(Buffer.from(data).toString('utf8')) as {
      worksheet?: { sheetData?: { row?: unknown } };
    };
    const rows = asArray(doc.worksheet?.sheetData?.row);
    const out: string[][] = [];
    for (const rawRow of rows) {
      if (rawRow === null || typeof rawRow !== 'object') continue;
      const cells = asArray((rawRow as { c?: unknown }).c);
      const values: string[] = [];
      let fallbackCol = 0;
      for (const rawCell of cells) {
        if (rawCell === null || typeof rawCell !== 'object') continue;
        const cell = rawCell as Record<string, unknown>;
        const ref = typeof cell['@_r'] === 'string' ? cell['@_r'] : '';
        const col = ref === '' ? fallbackCol : columnIndexOf(ref);
        if (col < 0) continue;
        while (values.length <= col) values.push('');
        values[col] = normalizeCell(cellTextValue(cell, sharedStrings));
        fallbackCol = col + 1;
      }
      if (values.some((v) => v !== '')) {
        out.push(values);
      }
    }
    return out;
  });
}

function normalizeHeader(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Maps normalized Virginia spreadsheet header aliases onto canonical VA_COLUMNS names.
 * Contact columns (email, phone, mailing/campaign address, city, state, zip) are intentionally
 * omitted so they are never projected into the combined CSV.
 */
const HEADER_ALIASES: ReadonlyMap<string, string> = new Map([
  ['locality', 'Locality'],
  ['locality name', 'Locality'],
  ['county city', 'Locality'],
  ['county or city', 'Locality'],
  ['jurisdiction', 'Locality'],
  ['office ballot order', 'Office Ballot Order'],
  ['party ballot order', 'Party Ballot Order'],
  ['office title', 'Office Title'],
  ['office', 'Office Title'],
  ['office name', 'Office Title'],
  ['office sought', 'Office Title'],
  ['contest', 'Office Title'],
  ['district', 'District'],
  ['district name', 'District'],
  ['number of seats', 'Number of Seats'],
  ['seats', 'Number of Seats'],
  ['vote for', 'Number of Seats'],
  ['seats to elect', 'Number of Seats'],
  ['office term', 'Office Term'],
  ['term', 'Office Term'],
  ['term length', 'Office Term'],
  ['special office unexpired term end date', 'Special Office Unexpired Term End Date'],
  ['unexpired term end date', 'Special Office Unexpired Term End Date'],
  ['candidate party', 'Candidate Party'],
  ['party', 'Candidate Party'],
  ['political party', 'Candidate Party'],
  ['ballot party', 'Candidate Party'],
  ['party affiliation', 'Candidate Party'],
  ['candidate name', 'Candidate Name'],
  ['candidate', 'Candidate Name'],
  ['ballot name', 'Candidate Name'],
  ['name on ballot', 'Candidate Name'],
  ['candidate ballot name', 'Candidate Name'],
  ['name', 'Candidate Name'],
  ['incumbent', 'Incumbent'],
  ['is incumbent', 'Incumbent'],
  ['campaign website', 'Campaign Website'],
  ['website', 'Campaign Website'],
  ['campaign web site', 'Campaign Website'],
  ['web site', 'Campaign Website'],
]);

/**
 * True for the header of a candidate table in columns this source has not used before. Such a table is
 * kept as one empty row, which the parser counts as unreadable.
 */
export function looksLikeListHeader(cells: readonly string[]): boolean {
  return (
    cells.filter((cell) => cell.trim() !== '').length >= 3 &&
    cells.some((cell) => /\bcandidate|\bballot name\b|\bname on ballot\b/iu.test(cell))
  );
}

/**
 * Extracts candidate rows from a Virginia `.xlsx` workbook and projects each row onto
 * `targetColumns` (canonical `VA_COLUMNS`), dropping contact columns. Supports multiple
 * spreadsheet header layouts (full, federal, special, primary, and compact layouts) and skips
 * title/banner rows above the header. Throws FilingFormatError if no candidate table is found.
 */
export function extractVaXlsxRows(
  bytes: Uint8Array,
  targetColumns: readonly string[],
): { rows: string[][]; heading: string } {
  const sheets = readXlsxSheetsRows(bytes);
  const rows: string[][] = [];
  let tables = 0;
  let heading = '';

  for (const sheetRows of sheets) {
    let headerIndex = -1;
    let columnMap: { source: number; target: number }[] = [];

    for (let i = 0; i < Math.min(sheetRows.length, 10); i += 1) {
      const candidate = sheetRows[i] ?? [];
      const mapped: { source: number; target: number }[] = [];
      const seenTargets = new Set<string>();
      for (let col = 0; col < candidate.length; col += 1) {
        const canonical = HEADER_ALIASES.get(normalizeHeader(candidate[col] ?? ''));
        if (canonical === undefined || seenTargets.has(canonical)) continue;
        const target = targetColumns.indexOf(canonical);
        if (target !== -1) {
          seenTargets.add(canonical);
          mapped.push({ source: col, target });
        }
      }
      if (seenTargets.has('Office Title') && seenTargets.has('Candidate Name')) {
        headerIndex = i;
        columnMap = mapped;
        if (heading === '' && i > 0) {
          const banner = (sheetRows[0] ?? []).filter((v) => v !== '').join(' ');
          if (banner !== '') heading = banner;
        }
        break;
      }
    }

    if (headerIndex === -1) {
      if (sheetRows.slice(0, 10).some(looksLikeListHeader)) {
        rows.push(targetColumns.map(() => ''));
      }
      continue;
    }
    tables += 1;
    for (let r = headerIndex + 1; r < sheetRows.length; r += 1) {
      const sourceRow = sheetRows[r] ?? [];
      const projected = targetColumns.map(() => '');
      for (const { source, target } of columnMap) {
        projected[target] = sourceRow[source] ?? '';
      }
      if (projected.some((v) => v !== '')) {
        rows.push(projected);
      }
    }
  }

  if (tables === 0) {
    throw new FilingFormatError(
      'a spreadsheet part has no candidate table with a recognized header',
    );
  }
  return { rows, heading };
}

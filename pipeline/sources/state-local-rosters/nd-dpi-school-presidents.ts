// Sitting public school district Board Presidents across North Dakota from the North Dakota
// Department of Public Instruction (NDDPI) Fall Directory workbook (`FallDirectory.xlsx`, sheet
// `Board Presidents`).
//
// Streams the workbook strictly in memory (`transientStream: true`) so private email addresses,
// phone numbers, and street/mailing addresses on the sheet never reach disk, bucket storage, logs,
// or rows. Reads strictly the district name (and optional county) plus the president's name, emits
// strictly 1 member per school board with role `President` and `partial: true` (`bodySize: null`),
// ensuring a single president name can NEVER close or size an unsized North Dakota school board.
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nd-dpi-school-presidents'] as const;

export const ND_DPI_FALL_DIRECTORY_URL =
  'https://www.nd.gov/dpi/sites/default/files/documents/Data/FallDirectory.xlsx';

export const ND_DPI_BOARD_PRESIDENTS_SHEET = 'Board Presidents';

export const ND_DPI_SCHOOL_PRESIDENTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ND',
  name: 'North Dakota Department of Public Instruction — School Board Presidents',
  publisher: 'North Dakota Department of Public Instruction',
  url: ND_DPI_FALL_DIRECTORY_URL,
  hosts: ['www.nd.gov'],
  form: 'xlsx',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.nd.gov/privacy-policy',
    sentence:
      'Public North Dakota school directory published by the Department of Public Instruction.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'partial'],
  notes:
    'Streams the North Dakota DPI Fall Directory workbook strictly in memory (`transientStream: true`), reads only the `Board Presidents` sheet, strips all private email addresses, phone numbers, and mailing addresses while reading, and emits strictly 1 partial president row (`partial: true`, `bodySize: null`) per school board so an unsized board is never closed.',
};

const MAX_XLSX_BYTES = 10_000_000;
const IsoDateSchema = z.iso.date();

const EMAIL_OR_CONTACT_RE =
  /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b|\bP\.?\s*O\.?\s*Box\b)/iu;

const BLOCKED_PRESIDENT_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|n\/a|superintendent|business\s+manager|principal)\b/iu;

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return words(String(value));
  }
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return words(value.text);
    if ('richText' in value && Array.isArray(value.richText)) {
      return words(value.richText.map((part) => part.text).join(''));
    }
    if (
      'result' in value &&
      (typeof value.result === 'string' || typeof value.result === 'number')
    ) {
      return words(String(value.result));
    }
  }
  return '';
}

function normalizeNdCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[A-Za-z][A-Za-z.' -]{1,30}$/u.test(cleaned)) return null;
  return titleCasePlace(cleaned);
}

function normalizeNdDistrictName(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || cleaned.length > 100 || !/[A-Za-z]/u.test(cleaned)) return null;
  if (EMAIL_OR_CONTACT_RE.test(cleaned)) return null;
  const titled = titleCasePlace(cleaned)
    .replace(/\bPsd\b/gu, 'Public School District')
    .replace(/\bSd\b/gu, 'School District')
    .replace(/\bNo\.?\s*(\d+)\b/giu, '$1');
  if (/\b(?:school\s+district|public\s+schools?|schools?)\b/iu.test(titled)) {
    return titled;
  }
  return `${titled} Public School District`;
}

function districtDedupeKey(districtName: string, county: string | null): string {
  const normDistrict = districtName
    .toLowerCase()
    .replace(/\b(?:public\s+)?school\s+district\b/gu, '')
    .replace(/\bpublic\s+schools?\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${(county ?? '').toLowerCase()}|${normDistrict}`;
}

function findColumn(headers: ReadonlyMap<string, number>, patterns: readonly RegExp[]): number {
  for (const pattern of patterns) {
    for (const [label, col] of headers) {
      if (pattern.test(label)) return col;
    }
  }
  return -1;
}

/**
 * Parses strictly the `Board Presidents` sheet of the North Dakota DPI `FallDirectory.xlsx`
 * workbook into partial `DirectoryRow` records (strictly 1 President per school board, `partial:
 * true`, `bodySize: null`). Never reads or retains email, phone, or mailing address columns.
 */
export async function parseNdDpiSchoolPresidentsWorkbook(
  bytes: Uint8Array,
  source: { readonly sourceUrl: string; readonly readOn: string },
): Promise<DirectoryRead> {
  const directory = ND_DPI_SCHOOL_PRESIDENTS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const ws = wb.worksheets.find(
    (sheet) => words(sheet.name).toLowerCase() === ND_DPI_BOARD_PRESIDENTS_SHEET.toLowerCase(),
  );
  if (!ws) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  let headerRowNum = -1;
  let districtCol = -1;
  let countyCol = -1;
  let fullNameCol = -1;
  let firstNameCol = -1;
  let lastNameCol = -1;

  for (let r = 1; r <= Math.min(15, ws.rowCount); r += 1) {
    const row = ws.getRow(r);
    const headers = new Map<string, number>();
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const label = cellText(cell.value).toLowerCase();
      if (label !== '') headers.set(label, col);
    });

    // Strict allowlist of non-contact column headers only (never read email/phone/address columns).
    const dCol = findColumn(headers, [
      /^district\s*name$/u,
      /^school\s*district(?:\s*name)?$/u,
      /^district$/u,
      /^lea\s*name$/u,
    ]);
    const cCol = findColumn(headers, [/^county(?:\s*name)?$/u]);
    const pCol = findColumn(headers, [
      /^(?:school\s*)?board\s*president(?:\s*name)?$/u,
      /^president(?:\s*name)?$/u,
      /^full\s*name$/u,
      /^name$/u,
    ]);
    const fCol = findColumn(headers, [
      /^(?:board\s*president\s*|president\s*)?first\s*name$/u,
      /^first$/u,
    ]);
    const lCol = findColumn(headers, [
      /^(?:board\s*president\s*|president\s*)?last\s*name$/u,
      /^last$/u,
    ]);

    if (dCol > 0 && (pCol > 0 || (fCol > 0 && lCol > 0))) {
      headerRowNum = r;
      districtCol = dCol;
      countyCol = cCol;
      fullNameCol = pCol;
      firstNameCol = fCol;
      lastNameCol = lCol;
      break;
    }
  }

  if (headerRowNum < 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  // Track candidate president per district; enforce strictly 1 President per board (if a district
  // lists two distinct president names, hold both rather than guessing or emitting >1 member).
  const byDistrict = new Map<string, DirectoryRow | 'ambiguous'>();
  const unread: string[] = [];

  for (let r = headerRowNum + 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const districtName = normalizeNdDistrictName(cellText(row.getCell(districtCol).value));
    if (districtName === null) continue;

    const county = countyCol > 0 ? normalizeNdCounty(cellText(row.getCell(countyCol).value)) : null;
    const rawName =
      fullNameCol > 0
        ? cellText(row.getCell(fullNameCol).value)
        : words(
            `${cellText(row.getCell(firstNameCol).value)} ${cellText(row.getCell(lastNameCol).value)}`,
          );

    if (rawName === '') continue;
    if (EMAIL_OR_CONTACT_RE.test(rawName) || BLOCKED_PRESIDENT_RE.test(rawName)) {
      unread.push(districtName);
      continue;
    }

    // Handle "Last, First" format safely when no generational suffix follows the comma.
    const normalizedRaw = /^([^,]+),\s*([^,]+)$/u.exec(rawName);
    const orderedName =
      normalizedRaw?.[1] &&
      normalizedRaw[2] &&
      !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(normalizedRaw[2].trim())
        ? `${normalizedRaw[2].trim()} ${normalizedRaw[1].trim()}`
        : rawName;

    const holder = parseRosterPerson(orderedName);
    if (holder === null) {
      unread.push(districtName);
      continue;
    }

    const key = districtDedupeKey(districtName, county);
    const existing = byDistrict.get(key);
    if (existing === 'ambiguous') continue;
    if (existing !== undefined) {
      if (existing.holder?.full.toLowerCase() !== holder.full.toLowerCase()) {
        byDistrict.set(key, 'ambiguous');
      }
      continue;
    }

    byDistrict.set(
      key,
      directoryRow({
        directory,
        unit: {
          state: 'ND',
          name: districtName,
          kind: 'school_district',
          county,
        },
        officeTitle: 'School Board',
        bodyName: 'School Board',
        holder,
        role: 'President',
        bodySize: null,
        selection: 'elected',
        partial: true,
        sourceUrl: source.sourceUrl,
        quote: words(`${districtName} | President | ${holder.full}`),
        readOn: source.readOn,
      }),
    );
  }

  const rawRows: DirectoryRow[] = [];
  for (const value of byDistrict.values()) {
    if (value !== 'ambiguous') rawRows.push(value);
  }

  if (rawRows.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const clean = cleanRows(rawRows);
  const safeUnread = withoutContact(unread);

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/** Streams and parses the North Dakota DPI Fall Directory `Board Presidents` sheet in memory. */
export async function readNdDpiSchoolPresidents(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ND_DPI_SCHOOL_PRESIDENTS.key;
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url: ND_DPI_FALL_DIRECTORY_URL,
      class: 'adapter',
      maxBytes: MAX_XLSX_BYTES,
      state: 'ND',
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return readFailure(directory, failureOf(ND_DPI_FALL_DIRECTORY_URL, streamed));
  }
  if (streamed.aborted || streamed.status !== 200) {
    return { kind: 'fetch_error', directory, url: streamed.finalUrl };
  }
  return parseNdDpiSchoolPresidentsWorkbook(Buffer.concat(chunks), {
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  });
}

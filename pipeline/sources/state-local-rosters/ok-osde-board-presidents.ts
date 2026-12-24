// Sitting public school district Board Presidents across Oklahoma from the Oklahoma State
// Department of Education (OSDE) Public School District Directory Excel workbook
// (`FY26EOYOnlineDirectoryDistrictList.xlsx`).
//
// Streams the workbook in memory (`transientStream: true`) so street addresses, mailing
// addresses, phone numbers, fax numbers, and staff email columns are never cached. Reads only
// `County Name`, `District Name`, and `Board President`, and filters every row through `cleanRows`.
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ok-osde-board-presidents'] as const;

export const OK_OSDE_BOARD_PRESIDENTS_URL =
  'https://oklahoma.gov/content/dam/ok/en/osde/documents/resources/state-directory/FY26EOYOnlineDirectoryDistrictList.xlsx';

export const OK_OSDE_BOARD_PRESIDENTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OK',
  name: 'Oklahoma State Department of Education — School District Board Presidents',
  publisher: 'Oklahoma State Department of Education',
  url: OK_OSDE_BOARD_PRESIDENTS_URL,
  hosts: ['oklahoma.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://oklahoma.gov/about/privacy-policy.html',
    sentence:
      'Official Oklahoma state portal with robots.txt allowing all paths and no restriction on automated reading or public reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Streams the Oklahoma Public School District Directory Excel workbook in memory to extract sitting school board presidents across Oklahoma public school districts while discarding all addresses, phones, faxes, and emails.',
};

const MAX_XLSX_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const CREDENTIAL_RE = /,?\s+(?:Ed\.?D\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|D\.?O\.?|Esq\.?|CPA|RN)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|n\/a|board|district|president|superintendent|position|seat)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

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

function titleCaseWord(word: string): string {
  if (/^(?:OK|ISD|CSD|PS|K12)$/iu.test(word)) return word.toUpperCase();
  if (/^[A-Za-z]'[A-Za-z]+$/u.test(word)) {
    const [a = '', b = ''] = word.split("'");
    return `${a.toUpperCase()}'${b.charAt(0).toUpperCase()}${b.slice(1).toLowerCase()}`;
  }
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function toTitleCase(raw: string): string {
  return words(raw)
    .split(' ')
    .map((token) =>
      token
        .split('-')
        .map((part) => titleCaseWord(part))
        .join('-'),
    )
    .join(' ');
}

function normalizeOkCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[A-Za-z][A-Za-z.' -]{1,30}$/u.test(cleaned)) return null;
  return toTitleCase(cleaned).replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
}

function normalizeOkDistrictName(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || cleaned.length > 80 || !/[A-Za-z]/u.test(cleaned)) return null;
  if (/^\(ilc\)/iu.test(cleaned) || /\binterlocal\b/iu.test(cleaned)) return null;
  const titled = toTitleCase(cleaned).replace(
    /\bMc([a-z])/gu,
    (_, ch: string) => `Mc${ch.toUpperCase()}`,
  );
  if (/\b(?:public\s+schools?|school\s+district|charter|academy)\b/iu.test(titled)) {
    return titled;
  }
  return `${titled} Public Schools`;
}

function cleanPersonName(raw: string): string {
  let cleaned = words(
    raw.replace(/[\u200B-\u200D\uFEFF]/gu, '').replace(/([A-Za-z.])(["“])/gu, '$1 $2'),
  );
  cleaned = cleaned.replace(HONORIFIC_RE, '').trim();
  for (let i = 0; i < 3 && CREDENTIAL_RE.test(cleaned); i += 1) {
    cleaned = cleaned.replace(CREDENTIAL_RE, '').trim();
  }
  if (/^[A-Z][A-Z .'-]+$/u.test(cleaned) && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = cleaned
      .split(' ')
      .map((part) => {
        if (/^(?:II|III|IV|V|VI)$/u.test(part)) return part;
        if (/^[A-Z]\.?$/u.test(part)) return part;
        return titleCaseWord(part);
      })
      .join(' ')
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
}

/**
 * Parses the OSDE `OnlineDirectoryDistrictList` Excel workbook into sitting Oklahoma
 * school district Board President `DirectoryRow` entries.
 */
export async function parseOkOsdeBoardPresidentsWorkbook(
  bytes: Uint8Array,
  source: { readonly sourceUrl: string; readonly readOn: string },
): Promise<DirectoryRead> {
  const directory = OK_OSDE_BOARD_PRESIDENTS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    return { kind: 'format', directory, url: source.sourceUrl };
  }
  const ws = wb.worksheets[0];
  if (!ws) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  let headerRowNum = -1;
  let countyCol = -1;
  let districtCol = -1;
  let presidentCol = -1;

  for (let r = 1; r <= Math.min(15, ws.rowCount); r += 1) {
    const row = ws.getRow(r);
    const headers = new Map<string, number>();
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      headers.set(cellText(cell.value).toLowerCase(), col);
    });
    const cCol = headers.get('county name');
    const dCol = headers.get('district name');
    const pCol = headers.get('board president');
    if (cCol !== undefined && dCol !== undefined && pCol !== undefined) {
      headerRowNum = r;
      countyCol = cCol;
      districtCol = dCol;
      presidentCol = pCol;
      break;
    }
  }

  if (headerRowNum < 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (let r = headerRowNum + 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const county = normalizeOkCounty(cellText(row.getCell(countyCol).value));
    const districtName = normalizeOkDistrictName(cellText(row.getCell(districtCol).value));
    const rawPresident = cellText(row.getCell(presidentCol).value);
    if (districtName === null || rawPresident === '') continue;

    const cleanedName = cleanPersonName(rawPresident);
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${districtName} | ${rawPresident}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${districtName} | ${rawPresident}`);
      continue;
    }

    const dedupeKey = `${county ?? ''}|${districtName.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rawRows.push(
      directoryRow({
        directory,
        unit: {
          state: 'OK',
          name: districtName,
          kind: 'school_district',
          county,
        },
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        holder,
        role: 'Board President',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `${county ?? 'Oklahoma'} | ${districtName} | Board President | ${holder.full}`,
        ),
        readOn: source.readOn,
      }),
    );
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

/** Streams and parses the Oklahoma State Department of Education Board Presidents workbook. */
export async function readOkOsdeBoardPresidents(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OK_OSDE_BOARD_PRESIDENTS.key;
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url: OK_OSDE_BOARD_PRESIDENTS_URL,
      class: 'adapter',
      maxBytes: MAX_XLSX_BYTES,
      state: 'OK',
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
    return readFailure(directory, failureOf(OK_OSDE_BOARD_PRESIDENTS_URL, streamed));
  }
  if (streamed.aborted || streamed.status !== 200) {
    return { kind: 'fetch_error', directory, url: streamed.finalUrl };
  }
  return parseOkOsdeBoardPresidentsWorkbook(Buffer.concat(chunks), {
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  });
}

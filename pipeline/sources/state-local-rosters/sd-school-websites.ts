// South Dakota public school district official websites from the South Dakota
// Department of Education Educational Directory workbook
// (`https://doe.sd.gov/ofm/edudir.aspx`, linking `documents/*-SupsAdmin.xlsx`).
//
// Streams the workbook in memory (`transientStream: true`) so mailing/physical
// addresses and administrator contact details are never written to the cache
// bucket. Only `District Name`, `District Type` (`Public School District`), and
// validated `District Website` URLs are read, and every emitted row passes
// `cleanRows`.
import { load } from 'cheerio';
import ExcelJS from 'exceljs';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['sd-doe-school-websites'] as const;

export const SD_EDUDIR_URL = 'https://doe.sd.gov/ofm/edudir.aspx';

export const SD_SCHOOL_WEBSITES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SD',
  name: 'South Dakota Department of Education Public School District Websites',
  publisher: 'South Dakota Department of Education',
  url: SD_EDUDIR_URL,
  hosts: ['doe.sd.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://doe.sd.gov/Disclaimer.aspx',
    sentence:
      'Information provided by the South Dakota Department of Education is made available as a public service with no restriction on automated reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Discovers the current Superintendents and Administrators workbook on doe.sd.gov/ofm/edudir.aspx and streams it in memory to extract official websites for all South Dakota public school districts while discarding addresses and staff contact columns.',
};

const MAX_PAGE_BYTES = 1_000_000;
const MAX_XLSX_BYTES = 5_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'doe.sd.gov',
  'sd.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'google.com',
]);

function hostBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return words(String(value));
  }
  if (typeof value === 'object') {
    if ('hyperlink' in value && typeof value.hyperlink === 'string') return words(value.hyperlink);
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

/** Finds the current `*-SupsAdmin.xlsx` link on the SD DOE Educational Directory page. */
export function findSdEduDirWorkbookUrl(html: string, base: string = SD_EDUDIR_URL): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = words($(el).attr('href') ?? '');
    if (!/SupsAdmin\.xlsx$/iu.test(href)) continue;
    try {
      const resolved = new URL(href, base);
      if (resolved.protocol === 'https:' && resolved.hostname.toLowerCase() === 'doe.sd.gov') {
        return resolved.href;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function normalizeSdDistrictName(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || cleaned.length > 80 || !/[A-Za-z]/u.test(cleaned)) return null;
  if (/\bschool\s+district\b/iu.test(cleaned)) return cleaned;
  return `${cleaned} School District`;
}

/** Validates an official South Dakota school district website URL and normalizes to its root origin. */
export function officialSdSchoolUrl(raw: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostBlocked(host)) return null;
  return `${parsed.origin}/`;
}

/** Parses the SD DOE `*-SupsAdmin.xlsx` workbook into public school district website rows. */
export async function parseSdSchoolWebsitesWorkbook(
  bytes: Uint8Array,
  sourceUrl: string,
  readOn: string,
): Promise<DirectoryRead> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    return { kind: 'format', directory: SD_SCHOOL_WEBSITES.key, url: sourceUrl };
  }
  const ws = wb.worksheets[0];
  if (!ws) {
    return { kind: 'format', directory: SD_SCHOOL_WEBSITES.key, url: sourceUrl };
  }

  let headerRowNum = -1;
  let nameCol = -1;
  let typeCol = -1;
  let websiteCol = -1;

  for (let r = 1; r <= Math.min(15, ws.rowCount); r += 1) {
    const row = ws.getRow(r);
    const headers = new Map<string, number>();
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      headers.set(cellText(cell.value).toLowerCase(), col);
    });
    const nCol = headers.get('district name');
    const tCol = headers.get('district type');
    const wCol = headers.get('district website');
    if (nCol !== undefined && tCol !== undefined && wCol !== undefined) {
      headerRowNum = r;
      nameCol = nCol;
      typeCol = tCol;
      websiteCol = wCol;
      break;
    }
  }

  if (headerRowNum < 0) {
    return { kind: 'format', directory: SD_SCHOOL_WEBSITES.key, url: sourceUrl };
  }

  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (let r = headerRowNum + 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const districtType = cellText(row.getCell(typeCol).value);
    if (districtType.toLowerCase() !== 'public school district') continue;

    const districtName = normalizeSdDistrictName(cellText(row.getCell(nameCol).value));
    if (districtName === null) {
      unread += 1;
      continue;
    }
    const key = districtName.toLowerCase();
    if (seen.has(key)) continue;

    const site = officialSdSchoolUrl(cellText(row.getCell(websiteCol).value));
    if (site === null) {
      unread += 1;
      continue;
    }

    seen.add(key);
    rawRows.push(
      directoryRow({
        directory: SD_SCHOOL_WEBSITES.key,
        unit: { state: 'SD', name: districtName, kind: 'school_district', county: null },
        unitSite: site,
        sourceUrl,
        quote: `${districtName} — ${site}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: SD_SCHOOL_WEBSITES.key, url: sourceUrl };
  }

  return {
    kind: 'ok',
    directory: SD_SCHOOL_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the SD DOE directory page, streams the current Excel workbook in memory, and parses it. */
export async function readSdSchoolWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const index = await fetchBody(ctx, SD_EDUDIR_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'SD',
  });
  if (index.kind !== 'ok') return readFailure(SD_SCHOOL_WEBSITES.key, index);

  const workbookUrl = findSdEduDirWorkbookUrl(
    Buffer.from(index.bytes).toString('utf8'),
    index.finalUrl,
  );
  if (workbookUrl === null) {
    return { kind: 'not_found', directory: SD_SCHOOL_WEBSITES.key, url: index.finalUrl };
  }

  const chunks: Uint8Array[] = [];
  const stream = await ctx.fetcher.stream(
    {
      url: workbookUrl,
      class: 'adapter',
      state: 'SD',
      maxBytes: MAX_XLSX_BYTES,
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
  if (stream.kind !== 'streamed') {
    return readFailure(SD_SCHOOL_WEBSITES.key, failureOf(workbookUrl, stream));
  }
  if (stream.aborted || stream.status !== 200) {
    return { kind: 'fetch_error', directory: SD_SCHOOL_WEBSITES.key, url: workbookUrl };
  }
  return parseSdSchoolWebsitesWorkbook(Buffer.concat(chunks), workbookUrl, ctx.today);
}

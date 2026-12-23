// Oklahoma public school district official websites from the Oklahoma State
// Department of Education State School Directory
// (`https://oklahoma.gov/education/resources/state-school-directory.html`,
// linking `FY*OnlineDirectoryDistrictList.xlsx`).
//
// Streams the Excel workbook in memory (`transientStream: true`) so street
// addresses, mailing addresses, phone numbers, fax numbers, and staff columns
// are never cached. Only `County Name`, `District Name`, and validated
// `Web Site URL` values are read, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['ok-osde-school-websites'] as const;

export const OK_SCHOOL_DIR_URL =
  'https://oklahoma.gov/education/resources/state-school-directory.html';

export const OK_SCHOOL_WEBSITES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OK',
  name: 'Oklahoma State Department of Education Public School District Websites',
  publisher: 'Oklahoma State Department of Education',
  url: OK_SCHOOL_DIR_URL,
  hosts: ['oklahoma.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://oklahoma.gov/about/privacy-policy.html',
    sentence:
      'Official Oklahoma state portal with robots.txt allowing all paths and no restriction on automated reading or public reuse.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Discovers the current Oklahoma Public School District Directory Excel workbook on oklahoma.gov and streams it in memory to extract district names, counties, and official district websites across all ~509 Oklahoma school districts while discarding all addresses, phones, and faxes.',
};

const MAX_PAGE_BYTES = 1_500_000;
const MAX_XLSX_BYTES = 5_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'oklahoma.gov',
  'sde.ok.gov',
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
  const titled = toTitleCase(cleaned).replace(
    /\bMc([a-z])/gu,
    (_, ch: string) => `Mc${ch.toUpperCase()}`,
  );
  return `${titled} County`;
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

/** Finds the latest `FY*OnlineDirectoryDistrictList.xlsx` workbook link on the OSDE directory page. */
export function findOkDistrictWorkbookUrl(
  html: string,
  base: string = OK_SCHOOL_DIR_URL,
): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly year: number; readonly eoy: number }[] = [];
  for (const el of $('a[href]').toArray()) {
    const href = words($(el).attr('href') ?? '');
    const match = /FY(\d{2})(EOY)?OnlineDirectoryDistrictList\.xlsx$/iu.exec(href);
    if (!match) continue;
    try {
      const resolved = new URL(href, base);
      if (resolved.protocol === 'https:' && resolved.hostname.toLowerCase() === 'oklahoma.gov') {
        candidates.push({
          url: resolved.href,
          year: Number(match[1]),
          eoy: match[2] ? 1 : 0,
        });
      }
    } catch {
      continue;
    }
  }
  candidates.sort((a, b) => b.year - a.year || b.eoy - a.eoy || byteOrder(a.url, b.url));
  return candidates[0]?.url ?? null;
}

/** Validates an official Oklahoma school district website URL and normalizes to its root origin. */
export function officialOkSchoolUrl(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || /^n\/?a$/iu.test(cleaned) || /^none$/iu.test(cleaned)) return null;
  const url = officialUrl(cleaned);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostBlocked(host)) return null;
  return `${parsed.origin}/`;
}

/** Parses the OSDE `OnlineDirectoryDistrictList` Excel workbook into district website rows. */
export async function parseOkSchoolWebsitesWorkbook(
  bytes: Uint8Array,
  sourceUrl: string,
  readOn: string,
): Promise<DirectoryRead> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    return { kind: 'format', directory: OK_SCHOOL_WEBSITES.key, url: sourceUrl };
  }
  const ws = wb.worksheets[0];
  if (!ws) {
    return { kind: 'format', directory: OK_SCHOOL_WEBSITES.key, url: sourceUrl };
  }

  let headerRowNum = -1;
  let countyCol = -1;
  let districtCol = -1;
  let websiteCol = -1;

  for (let r = 1; r <= Math.min(15, ws.rowCount); r += 1) {
    const row = ws.getRow(r);
    const headers = new Map<string, number>();
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      headers.set(cellText(cell.value).toLowerCase(), col);
    });
    const cCol = headers.get('county name');
    const dCol = headers.get('district name');
    const wCol =
      headers.get('web site url') ?? headers.get('website url') ?? headers.get('website');
    if (cCol !== undefined && dCol !== undefined && wCol !== undefined) {
      headerRowNum = r;
      countyCol = cCol;
      districtCol = dCol;
      websiteCol = wCol;
      break;
    }
  }

  if (headerRowNum < 0) {
    return { kind: 'format', directory: OK_SCHOOL_WEBSITES.key, url: sourceUrl };
  }

  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (let r = headerRowNum + 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const county = normalizeOkCounty(cellText(row.getCell(countyCol).value));
    const districtName = normalizeOkDistrictName(cellText(row.getCell(districtCol).value));
    if (districtName === null) continue;

    const dedup = `${(county ?? '').toLowerCase()}|${districtName.toLowerCase()}`;
    if (seen.has(dedup)) continue;

    const site = officialOkSchoolUrl(cellText(row.getCell(websiteCol).value));
    if (site === null) {
      unread += 1;
      continue;
    }

    seen.add(dedup);
    rawRows.push(
      directoryRow({
        directory: OK_SCHOOL_WEBSITES.key,
        unit: { state: 'OK', name: districtName, kind: 'school_district', county },
        unitSite: site,
        sourceUrl,
        quote: county ? `${districtName} (${county}) — ${site}` : `${districtName} — ${site}`,
        readOn,
      }),
    );
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.unit.county ?? '', b.unit.county ?? ''),
  );
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: OK_SCHOOL_WEBSITES.key, url: sourceUrl };
  }

  return {
    kind: 'ok',
    directory: OK_SCHOOL_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the OSDE directory page, streams the latest Excel workbook in memory, and parses it. */
export async function readOkSchoolWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const index = await fetchBody(ctx, OK_SCHOOL_DIR_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'OK',
  });
  if (index.kind !== 'ok') return readFailure(OK_SCHOOL_WEBSITES.key, index);

  const workbookUrl = findOkDistrictWorkbookUrl(
    Buffer.from(index.bytes).toString('utf8'),
    index.finalUrl,
  );
  if (workbookUrl === null) {
    return { kind: 'not_found', directory: OK_SCHOOL_WEBSITES.key, url: index.finalUrl };
  }

  const chunks: Uint8Array[] = [];
  const stream = await ctx.fetcher.stream(
    {
      url: workbookUrl,
      class: 'adapter',
      state: 'OK',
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
    return readFailure(OK_SCHOOL_WEBSITES.key, failureOf(workbookUrl, stream));
  }
  if (stream.aborted || stream.status !== 200) {
    return { kind: 'fetch_error', directory: OK_SCHOOL_WEBSITES.key, url: workbookUrl };
  }
  return parseOkSchoolWebsitesWorkbook(Buffer.concat(chunks), workbookUrl, ctx.today);
}

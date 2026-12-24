// Texas sitting elected Constables from the Texas Commission on Law Enforcement (TCOLE)
// annual racial profiling reports XLSX (`www.tcole.texas.gov/content/racial-profiling-reports`).
// Under Tex. Code Crim. Proc. art. 2B.0055, each law-enforcement agency—including each county
// constable's office—files a yearly report naming its Chief Administrator.
//
// Scope:
// - Finds the header row containing `Chief Administrator` and keeps only agencies containing
//   `CONST` (case-insensitive).
// - Skips Mills, Reagan, and Roberts counties where the office of constable was abolished.
// - Never parses or retains email, phone, fax, or street-address columns.
import { load } from 'cheerio';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['tx-tcole-constables'] as const;

export const TX_TCOLE_REPORTS_URL = 'https://www.tcole.texas.gov/content/racial-profiling-reports';
export const TX_TCOLE_HOST = 'www.tcole.texas.gov';

export const TX_CONSTABLES: DirectorySource = {
  key: 'tx-tcole-constables',
  state: 'TX',
  name: 'Texas Commission on Law Enforcement Racial Profiling Reports (Constables)',
  publisher: 'Texas Commission on Law Enforcement',
  url: TX_TCOLE_REPORTS_URL,
  hosts: [TX_TCOLE_HOST],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.tcole.texas.gov/content/site-policies',
    sentence:
      'Public Texas state agency reports with no restriction on automated reading or reuse.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection'],
  notes:
    'Reads sitting Texas Constables from the newest TCOLE annual racial profiling XLSX workbook (agencies containing CONST, column Chief Administrator). Excludes Mills, Reagan, and Roberts counties (abolished) and never retains any contact columns.',
};

/** Texas counties that have abolished the office of Constable under Tex. Const. art. V, § 18. */
export const TX_ABOLISHED_CONSTABLE_COUNTIES: ReadonlySet<string> = new Set([
  'mills',
  'reagan',
  'roberts',
]);

const MAX_HTML_BYTES = 500_000;
const MAX_XLSX_BYTES = 15_000_000;
const MIN_EXPECTED_CONSTABLES = 400;
const IsoDateSchema = z.iso.date();

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|constable|county|department|agency|appointed)\b/iu;

const HONORIFIC_PREFIX =
  /^(?:(?:chief\s+)?constable|chief|hon(?:orable)?\.?|mr\.?|mrs\.?|ms\.?|dr\.?|capt(?:ain)?\.?|lt\.?|sgt\.?|dep(?:uty)?\.?)\s+/iu;

const MULTI_WORD_TX_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  'deaf smith': 'Deaf Smith',
  dewitt: 'DeWitt',
  'de witt': 'DeWitt',
  'el paso': 'El Paso',
  'fort bend': 'Fort Bend',
  'ft bend': 'Fort Bend',
  'jeff davis': 'Jeff Davis',
  'jim hogg': 'Jim Hogg',
  'jim wells': 'Jim Wells',
  'la salle': 'La Salle',
  lasalle: 'La Salle',
  'live oak': 'Live Oak',
  mcculloch: 'McCulloch',
  mclennan: 'McLennan',
  mcmullen: 'McMullen',
  'palo pinto': 'Palo Pinto',
  'red river': 'Red River',
  'san augustine': 'San Augustine',
  'san jacinto': 'San Jacinto',
  'san patricio': 'San Patricio',
  'san saba': 'San Saba',
  'tom green': 'Tom Green',
  'val verde': 'Val Verde',
  'van zandt': 'Van Zandt',
});

function titleCaseCounty(raw: string): string {
  const cleaned = words(raw.replace(/\./g, ' '));
  const lower = cleaned.toLowerCase();
  const special = MULTI_WORD_TX_COUNTIES[lower];
  if (special !== undefined) return special;
  return lower
    .split(' ')
    .filter(Boolean)
    .map((part) => (part[0] ?? '').toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Discovers the newest `.xlsx` racial profiling report link on the TCOLE reports page.
 * Prefers the highest 4-digit year found in link text or URL path.
 */
export function findNewestTcoleXlsxUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly year: number; readonly order: number }[] = [];
  let order = 0;

  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/\.xlsx(?:$|\?)/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:') continue;
    const host = resolved.hostname.toLowerCase();
    if (host !== TX_TCOLE_HOST && !host.endsWith('.tcole.texas.gov')) continue;

    const text = words($(el).text());
    const combined = `${text} ${resolved.pathname}`;
    const years = [...combined.matchAll(/\b(20\d{2})\b/g)].map((m) =>
      Number.parseInt(m[1] ?? '0', 10),
    );
    const year = years.length > 0 ? Math.max(...years) : 0;
    candidates.push({ url: resolved.href, year, order });
    order += 1;
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.year - a.year || a.order - b.order);
  return candidates[0]?.url ?? null;
}

/**
 * Parses a TCOLE agency name containing `CONST` into `{ county, seat }`.
 * Returns null if the agency is not a county constable office or belongs to an abolished county.
 */
export function parseTxConstableAgency(
  rawAgency: string,
): { readonly county: string; readonly seat: string } | null {
  const text = words(rawAgency);
  if (!/const/iu.test(text)) return null;
  // Exclude non-constable words accidentally containing "const" (e.g., construction, constitutional).
  if (/\bconst(?:ruction|itutional)\b/iu.test(text) && !/\bconst(?:able|s?\.?)\b/iu.test(text)) {
    return null;
  }

  // Extract county name before `CO` / `COUNTY` / `CONST`.
  const countyMatch =
    /^([A-Za-z][A-Za-z .'-]{1,40}?)\s+(?:county|co\.?)\s+(?:office\s+of\s+)?const/iu.exec(text) ??
    /^([A-Za-z][A-Za-z .'-]{1,40}?)\s+const(?:able|\.)/iu.exec(text);
  if (!countyMatch?.[1]) return null;

  const countyBase = titleCaseCounty(countyMatch[1]);
  if (!/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(countyBase)) return null;
  if (TX_ABOLISHED_CONSTABLE_COUNTIES.has(countyBase.toLowerCase())) return null;

  const afterConst = text.slice(text.search(/const/iu));
  // Joint precincts, e.g. "PCT 1 & 2", "PRECINCTS 1 AND 2", "PCT 1/2"
  const jointMatch =
    /\b(?:precincts?|pcts?\.?)\s*#?\s*([1-9]\d?(?:\s*(?:,|&|and|\/|-)\s*[1-9]\d?)+)/iu.exec(
      afterConst,
    );
  let seat = 'Countywide';
  if (jointMatch?.[1] !== undefined) {
    const nums = jointMatch[1].match(/[1-9]\d?/gu) ?? [];
    if (nums.length >= 2) {
      seat =
        nums.length === 2
          ? `Precincts ${nums[0]} & ${nums[1] ?? ''}`
          : `Precincts ${nums.slice(0, -1).join(', ')} & ${nums[nums.length - 1] ?? ''}`;
    }
  } else {
    const singleMatch =
      /\b(?:precinct|pct\.?)\s*#?\s*([1-9]\d?)\b/iu.exec(afterConst) ??
      /\bconst(?:able|\.)?(?:\s+office)?\s+#?([1-9]\d?)\b/iu.exec(afterConst);
    if (singleMatch?.[1] !== undefined) {
      seat = `Precinct ${singleMatch[1]}`;
    }
  }

  return { county: `${countyBase} County`, seat };
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return words(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return words(value.text);
    if ('richText' in value && Array.isArray(value.richText)) {
      return words(value.richText.map((part) => part.text).join(''));
    }
    if ('result' in value) {
      const res = value.result;
      if (typeof res === 'string') return words(res);
      if (typeof res === 'number' || typeof res === 'boolean') return String(res);
    }
  }
  return '';
}

function parseConstableHolder(raw: string) {
  let cleaned = words(raw);
  if (cleaned === '') return null;
  cleaned = words(cleaned.replace(HONORIFIC_PREFIX, ''));
  if (cleaned === '' || BLOCKED_NAME.test(cleaned)) return null;
  // Handle "Last, First" order if present without a generational suffix comma.
  if (cleaned.includes(',') && !/^[^,]+,\s*(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(cleaned)) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[0]?.trim() && parts[1]?.trim()) {
      cleaned = words(`${parts[1]} ${parts[0]}`);
    }
  }
  const parsed = holderName(cleaned);
  if (parsed === null || hasUnsafeComma(cleaned, parsed)) return null;
  return parsed;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses a TCOLE racial profiling XLSX workbook buffer into sitting Constable `DirectoryRow` entries.
 * Locates the header row containing `Chief Administrator` and an agency column, filters to `CONST`
 * agencies, skips abolished counties (Mills, Reagan, Roberts), and never reads contact columns.
 */
export async function parseTxConstablesWorkbook(
  bytes: Uint8Array,
  source: { readonly sourceUrl: string; readonly readOn: string },
): Promise<{ readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null> {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    return null;
  }

  let foundHeader = false;
  const bySeat = new Map<string, DirectoryRow | null>();
  const unread: string[] = [];

  for (const sheet of workbook.worksheets) {
    let headerRowIndex = -1;
    let chiefCol = -1;
    let agencyCol = -1;

    sheet.eachRow((row, rowNumber) => {
      if (headerRowIndex !== -1) return;
      let localChief = -1;
      let localAgency = -1;
      row.eachCell((cell, colNumber) => {
        const label = cellToString(cell.value).toLowerCase();
        if (label === 'chief administrator' || label.includes('chief administrator')) {
          localChief = colNumber;
        } else if (
          localAgency === -1 &&
          (label === 'agency' ||
            label === 'agency name' ||
            label === 'department' ||
            label === 'department name' ||
            label.includes('agency name') ||
            label.includes('law enforcement agency'))
        ) {
          localAgency = colNumber;
        }
      });
      if (localChief !== -1 && localAgency !== -1) {
        headerRowIndex = rowNumber;
        chiefCol = localChief;
        agencyCol = localAgency;
      }
    });

    if (headerRowIndex === -1) continue;
    foundHeader = true;

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber <= headerRowIndex) return;
      const agencyRaw = cellToString(row.getCell(agencyCol).value);
      if (!/const/iu.test(agencyRaw)) return;

      const parsedAgency = parseTxConstableAgency(agencyRaw);
      if (parsedAgency === null) return;

      const chiefRaw = cellToString(row.getCell(chiefCol).value);
      const holder = parseConstableHolder(chiefRaw);
      if (holder === null) {
        if (chiefRaw !== '') {
          unread.push(`${parsedAgency.county} | ${parsedAgency.seat} | ${chiefRaw}`);
        }
        return;
      }

      const seatKey = `${parsedAgency.county.toLowerCase()}|${parsedAgency.seat.toLowerCase()}`;
      if (bySeat.has(seatKey)) {
        const existing = bySeat.get(seatKey);
        if (existing !== null && existing !== undefined && existing.holder?.full === holder.full) {
          return;
        }
        // Conflicting names for the same constable seat fail closed.
        bySeat.set(seatKey, null);
        return;
      }

      bySeat.set(
        seatKey,
        directoryRow({
          directory: TX_CONSTABLES.key,
          unit: { state: 'TX', kind: 'county', name: parsedAgency.county, county: null },
          officeTitle: 'Constable',
          seat: parsedAgency.seat,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${agencyRaw} | Chief Administrator: ${chiefRaw}`),
          readOn: source.readOn,
        }),
      );
    });
  }

  if (!foundHeader) return null;

  const rows = [...bySeat.values()]
    .filter((row): row is DirectoryRow => row !== null)
    .sort((a, b) =>
      byteOrder(
        `${a.unit.name.toLowerCase()}|${a.seat ?? ''}`,
        `${b.unit.name.toLowerCase()}|${b.seat ?? ''}`,
      ),
    );

  return { rows, unread };
}

/** Reads the newest TCOLE racial profiling XLSX workbook and extracts sitting Texas Constables. */
export async function readTexasConstables(
  ctx: RunContext,
  minRows = MIN_EXPECTED_CONSTABLES,
): Promise<DirectoryRead> {
  const directory = TX_CONSTABLES.key;
  const indexFile = await fetchBody(ctx, TX_TCOLE_REPORTS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'TX',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const indexHtml = new TextDecoder('utf-8').decode(indexFile.bytes);
  const xlsxUrl = findNewestTcoleXlsxUrl(indexHtml, indexFile.finalUrl);
  if (xlsxUrl === null) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  const xlsxFile = await fetchBody(ctx, xlsxUrl, {
    class: 'adapter',
    maxBytes: MAX_XLSX_BYTES,
    state: 'TX',
  });
  if (xlsxFile.kind !== 'ok') return readFailure(directory, xlsxFile);

  const parsed = await parseTxConstablesWorkbook(xlsxFile.bytes, {
    sourceUrl: xlsxFile.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < minRows) {
    return { kind: 'format', directory, url: xlsxFile.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length === 0) return { kind: 'format', directory, url: xlsxFile.finalUrl };

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    unreadLines: [...parsed.unread],
    failed: [],
    refused: [],
  };
}

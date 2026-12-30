// Idaho and Oregon county election-office district directory readers
// (`shape: 'id_or_local_directory'`).
//
// Covers six county election-office rosters:
// - Clatsop County, OR: Special Districts current-holders PDF (position, holder, CURRENT state,
//   appointed flag, term start and term end).
// - Hood River County, OR: Current Elected Officials rotated OCVR PDF (90-degree rotated
//   landscape table reconstructed via PDF viewport/transform coordinates).
// - Bingham County, ID: 8 special-district index pages discovering 38 uniform 1-page district
//   PDFs (joins kerning-split election years like "202 9" and excludes District Election Official
//   contact headers and school-board-appointed non-elected seats).
// - Cassia County, ID: 8 taxing-district HTML tables (strips Contact Name/Phone/Email rows and
//   enforces per-row re-election year freshness).
// - Idaho County, ID: Taxing District Clerk & Board PDF (drops Address/City/Phone/Email columns
//   by x-coordinate at read time, excludes hired district clerks on block headers, and filters
//   expired 2025/2026 terms).
// - Power County, ID: Taxing District Officers PDF (excludes county officers, hired district
//   clerks, fire chiefs, and library directors, strips phone suffixes, and filters expired terms).
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  filterRowsForStaleDirectoryEdition,
  isDirectoryEditionCurrent,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';
import type { PdfItem } from './va.ts';

export type IdOrStateCode = 'ID' | 'OR';

export type IdOrParseContext = {
  readonly directory: string;
  readonly state: IdOrStateCode;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionDate?: string | null;
  readonly lastElectionDate?: string | null;
};

function applyIdOrStaleEditionGuard(
  rows: readonly DirectoryRow[],
  editionDate: string | null | undefined,
  lastElectionDate: string | null | undefined,
): readonly DirectoryRow[] {
  const ed = editionDate ?? null;
  const lastEl = lastElectionDate ?? null;
  if (ed === null || lastEl === null || isDirectoryEditionCurrent(ed, lastEl)) {
    return rows;
  }
  return filterRowsForStaleDirectoryEdition(rows, ed, lastEl);
}

/** Visual row extracted from a rotated or standard PDF page. */
export type VisualPdfItem = {
  readonly col: number;
  readonly str: string;
};

export type VisualPdfRow = {
  readonly row: number;
  readonly items: readonly VisualPdfItem[];
};

const VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat|\s+position)?|none|n\/a|tbd|tba|unfilled|pending)\b/iu;

const HIRED_STAFF_TITLE_RE =
  /\b(?:district\s+clerk|city\s+clerk|town\s+clerk|village\s+clerk|county\s+clerk|chief\s*\/\s*district\s+clerk|fire\s+chief|police\s+chief|clerk\s+of\s+the\s+district\s+court|district\s+election\s+official|superintendent|general\s+manager|business\s+manager|city\s+manager|county\s+administrator|attorney|engineer)\b|^clerk$/iu;

const STREET_OR_CONTACT_RE =
  /(?:\b\d{2,5}\s+[A-Za-z]|\bp\.?\s*o\.?\s*box\b|\bpost\s+office\s+box\b|\(\d{3}\)\s*\d{3}|\d{3}[-.]\d{3}[-.]\d{4}|@)/iu;

const MONTH_INDEX: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

/** Bingham County special-district index pages hosting per-district PDF rosters. */
export const BINGHAM_INDEX_PATHS: readonly string[] = [
  '/departments/elections/CemeteryDistricts',
  '/departments/elections/CityDistricts',
  '/departments/elections/FireDistricts',
  '/departments/elections/LibraryDistricts',
  '/departments/elections/RecreationDistrict',
  '/departments/elections/SchoolDistricts',
  '/departments/elections/SoilDistricts',
  '/departments/elections/WaterandSewerDistricts',
];

/** Cassia County taxing-district HTML roster pages. */
export const CASSIA_PAGE_PATHS: readonly string[] = [
  '/CemeteryTaxingDistricts',
  '/EducationTaxingDistricts',
  '/FireProtectionTaxingDistricts',
  '/HighwayTaxingDistricts',
  '/LibraryTaxingDistricts',
  '/MunicipalTaxingDistricts',
  '/RecreationTaxingDistricts',
  '/SoilandWaterConservationTaxingDistricts',
];

/** Removes zero-width characters, NBSPs, and collapses whitespace. */
function cleanText(raw: string): string {
  return words(
    raw.replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, '').replace(/(?:\u00a0|\u2002|\u2003)/gu, ' '),
  );
}

/** Joins PDF items on one horizontal line while preserving tight kerning inside tokens. */
function joinPdfItems(items: readonly PdfItem[]): string {
  if (items.length === 0) return '';
  let out = items[0]?.str ?? '';
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const curr = items[i];
    if (!prev || !curr) continue;
    const gap = curr.x - (prev.x + prev.width);
    const joinTight =
      gap <= 1.8 &&
      !/[:;,.]$/u.test(prev.str) &&
      !/^[-–—(]$/u.test(curr.str) &&
      !/^[-–—)]$/u.test(prev.str);
    out += joinTight ? curr.str : ` ${curr.str}`;
  }
  return cleanText(out);
}

/** Parses a US `M/D/YYYY` date string into ISO `YYYY-MM-DD`. */
export function parseUsDateIso(raw: string): string | null {
  const match = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;
  const year = Number(match[3]);
  const month = Number(match[1]);
  const day = Number(match[2]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${match[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * True when an explicit term-end ISO date is still current and not inside a post-November
 * election lame-duck window (November–December of the term-end year, or early January handover).
 */
export function isIdOrTermCurrent(termEndIso: string, readOn: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(termEndIso)) return false;
  if (termEndIso < readOn) return false;
  const readYear = Number(readOn.slice(0, 4));
  const readMonth = Number(readOn.slice(5, 7));
  const endYear = Number(termEndIso.slice(0, 4));
  const endMonth = Number(termEndIso.slice(5, 7));
  const endDay = Number(termEndIso.slice(8, 10));
  if (endYear === readYear && readMonth >= 11 && endMonth <= 12) return false;
  if (endYear === readYear + 1 && readMonth >= 11 && endMonth === 1 && endDay <= 15) return false;
  return true;
}

/**
 * Resolves an Idaho election month and year (e.g., `November 2027` or `May 2029`) to its statutory
 * term-end ISO date (`YYYY-12-31` for November elections, `YYYY-06-30` for May elections).
 */
export function resolveIdahoElectionTermEnd(
  year: number,
  month: number | null,
  unitKind: DirectoryUnitKind,
  bodyName: string,
): string {
  const effectiveMonth =
    month ??
    (!/\bsoil\b/iu.test(bodyName) &&
    /\b(?:highway|hwy|library|water|sewer|hospital)\b/iu.test(bodyName) &&
    unitKind === 'special_district'
      ? 5
      : 11);
  if (effectiveMonth <= 6) {
    return `${String(year)}-06-30`;
  }
  return `${String(year)}-12-31`;
}

/**
 * Parses a Month + Year string (rejoining kerning-broken years such as `November 202 9` or
 * `May 20 31`) and returns `{ month, year }`.
 */
export function parseBrokenMonthYear(
  raw: string,
): { readonly month: number; readonly year: number } | null {
  const rejoined = cleanText(raw).replace(/(\d)\s+(?=\d)/gu, '$1');
  const match =
    /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\b[.,\s]+(20\d{2})\b/iu.exec(
      rejoined,
    );
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const month = MONTH_INDEX[match[1].toLowerCase()];
  const year = Number(match[2]);
  if (month === undefined || !Number.isInteger(year)) return null;
  return { month, year };
}

/**
 * Cleans an officeholder name, stripping nicknames in quotes/parentheses, appointment markers,
 * county qualifiers, and inline role tags while refusing vacancies, phone numbers, and addresses.
 */
export function cleanIdOrName(raw: string, lastFirst = false): HolderName | null {
  let text = cleanText(raw);
  if (text === '' || VACANT_RE.test(text) || STREET_OR_CONTACT_RE.test(text)) return null;

  // Strip phone suffixes or appointment/term annotations.
  text = text
    .replace(/\(\s*Phone\b[^)]*\)/giu, '')
    .replace(/\(\s*Appointed\s*\)/giu, '')
    .replace(/[-–—]\s*(?:appointed|appoint|appt\.?|appoi)(?:\s+\d{4})?\b/giu, '')
    .replace(/[-–—]\s*(?:lewis|nezperce|nez\s+perce|idaho|bingham|bonneville)\s+co\.?\b/giu, '')
    .replace(/\b(?:idaho|lewis|adams)\s+co\.?\b/giu, '')
    .replace(
      /\s+(?:vice\s+chair(?:man)?|chair(?:man)?|treas\.?|president|vice\s+president)\b$/iu,
      '',
    )
    .replace(/\s+\d\s*yr\.?$/iu, '')
    .replace(/-\?$/u, '')
    .replace(/\*+$/u, '')
    .trim();

  // Strip quoted or parenthesized nicknames (e.g. `Maria "Gabby" Gonzalez`, `James (Jim)`).
  text = text
    .replace(/\s*["'“‘][^"'”’]{1,24}["'”’]\s*/gu, ' ')
    .replace(/\s*\([^)]{1,24}\)\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

  if (text === '' || VACANT_RE.test(text) || STREET_OR_CONTACT_RE.test(text)) return null;

  if (lastFirst) {
    const commaIdx = text.indexOf(',');
    if (commaIdx > 0) {
      const last = text.slice(0, commaIdx).trim();
      const first = text.slice(commaIdx + 1).trim();
      if (first !== '' && last !== '') {
        text = `${first} ${last}`;
      }
    }
  }

  const cleaned = cleanHolder(text);
  if (cleaned !== null) return cleaned;
  // Recover legitimate first names that coincide with month names (e.g. "April Christensen")
  // without admitting date strings.
  if (/^(?:April|June|August)\s+[A-Z][a-z]/u.test(text) && !/\d/u.test(text)) {
    const fallback = holderName(text);
    if (fallback !== null && fallback.first !== null && fallback.last !== null) return fallback;
  }
  return null;
}

/** Validates and builds a zero-PII `DirectoryRow` with mandatory contact check. */
function buildCleanRow(
  ctx: IdOrParseContext,
  input: {
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly bodyName?: string;
    readonly officeTitle: string;
    readonly seat?: string | null;
    readonly holder: HolderName;
    readonly party?: string | null;
    readonly termStart?: string | null;
    readonly termEnd?: string | null;
    readonly sourceUrl?: string;
  },
): DirectoryRow | null {
  const unitName = cleanText(input.unitName);
  const bodyName = cleanText(input.bodyName ?? unitName);
  const officeTitle = cleanText(input.officeTitle);
  const seat = input.seat !== undefined && input.seat !== null ? cleanText(input.seat) : null;
  if (unitName === '' || officeTitle === '') return null;
  if (HIRED_STAFF_TITLE_RE.test(officeTitle)) return null;
  if (STREET_OR_CONTACT_RE.test(unitName) || STREET_OR_CONTACT_RE.test(officeTitle)) return null;

  const seatText = seat === '' ? null : seat;
  const quoteParts = [
    unitName,
    officeTitle,
    seatText,
    input.holder.full,
    input.termEnd !== undefined && input.termEnd !== null ? `termEnd:${input.termEnd}` : null,
  ].filter((part): part is string => part !== null && part !== '');

  const row = directoryRow({
    directory: ctx.directory,
    unit: {
      state: ctx.state,
      name: unitName,
      kind: input.unitKind,
      county: ctx.county,
    },
    bodyName,
    officeTitle,
    seat: seatText,
    holder: input.holder,
    party: input.party ?? null,
    termStart: input.termStart ?? null,
    termEnd: input.termEnd ?? null,
    sourceUrl: input.sourceUrl ?? ctx.sourceUrl,
    quote: quoteParts.join(' | '),
    readOn: ctx.readOn,
  });
  if (rowCarriesContact(row)) return null;
  return row;
}

/** Deduplicates rows by `(unit.name, officeTitle, seat, holder)`. */
function dedupeRows(rows: readonly DirectoryRow[]): readonly DirectoryRow[] {
  const seen = new Set<string>();
  const out: DirectoryRow[] = [];
  for (const row of rows) {
    const key = [
      row.unit.name.toLowerCase(),
      (row.officeTitle ?? '').toLowerCase(),
      (row.seat ?? '').toLowerCase(),
      (row.holder?.full ?? '').toLowerCase(),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

// ============================================================================
// 1. Clatsop County, OR — Special Districts current-holders PDF
// ============================================================================

function classifyClatsopUnitKind(bodyName: string): DirectoryUnitKind {
  if (/\bschool\s+district\b/iu.test(bodyName)) return 'school_district';
  return 'special_district';
}

/**
 * Parses Clatsop County's Special Districts PDF (`POSITION NAME`, `FIRSTNAME`, `LASTNAME`,
 * `RESULT STATE`, `APPOINTED`, `START DATE`, `END DATE`). Keeps only `CURRENT` rows whose
 * printed `END DATE` is still active on `ctx.readOn`.
 */
export function parseClatsopSpecialDistrictsPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: IdOrParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    for (const line of page) {
      const fullLine = cleanText(line.map((it) => it.str).join(' '));
      if (
        fullLine === '' ||
        /\bPOSITION\s+NAME\b/iu.test(fullLine) ||
        /\bRESULT\s+STATE\b/iu.test(fullLine)
      ) {
        continue;
      }

      const posCol = cleanText(
        line
          .filter((it) => it.x < 320)
          .map((it) => it.str)
          .join(' '),
      );
      const firstCol = cleanText(
        line
          .filter((it) => it.x >= 320 && it.x < 440)
          .map((it) => it.str)
          .join(' '),
      );
      const lastCol = cleanText(
        line
          .filter((it) => it.x >= 440 && it.x < 550)
          .map((it) => it.str)
          .join(' '),
      );
      const stateCol = cleanText(
        line
          .filter((it) => it.x >= 550 && it.x < 600)
          .map((it) => it.str)
          .join(' '),
      );
      const startCol = cleanText(
        line
          .filter((it) => it.x >= 650 && it.x < 698)
          .map((it) => it.str)
          .join(' '),
      );
      const endCol = cleanText(
        line
          .filter((it) => it.x >= 698)
          .map((it) => it.str)
          .join(' '),
      );

      if (stateCol.toUpperCase() !== 'CURRENT') continue;
      if (posCol === '' || firstCol === '' || lastCol === '') continue;

      const termEnd = parseUsDateIso(endCol);
      if (termEnd === null || !isIdOrTermCurrent(termEnd, ctx.readOn)) continue;
      const termStart = parseUsDateIso(startCol);

      const parts = posCol
        .split(',')
        .map((p) => cleanText(p))
        .filter((p) => p !== '');
      const bodyRaw = parts[0] ?? '';
      if (bodyRaw === '') continue;

      const officeTitle = parts[1] ?? 'Board Member';
      const seatRaw = parts.slice(2).join(', ');
      const seat = seatRaw !== '' ? seatRaw.replace(/\bPos\.\s*/giu, 'Position ') : null;

      const holder = cleanIdOrName(`${firstCol} ${lastCol}`);
      if (holder === null) continue;

      const row = buildCleanRow(ctx, {
        unitName: bodyRaw,
        unitKind: classifyClatsopUnitKind(bodyRaw),
        officeTitle,
        seat,
        holder,
        termStart,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeRows(rows);
}

// ============================================================================
// 2. Hood River County, OR — Rotated OCVR "Current Elected Officials" PDF
// ============================================================================

const HOOD_RIVER_SKIP_DISTRICT_RE =
  /^(?:federal|us\s+representative|statewide\b|senate\s+district|house\s+district|circuit\s+court|hood\s+river$|hood\s+river\s+county,\s*commissioner|district\s+attorney|justice\s+court|911\s+communication|proposed\s+windmaster|northern\s+oregon\s+corrections|reserved)/iu;

/**
 * Extracts visual rows from a PDF while honoring 90-degree page rotation (such as Hood River
 * County's rotated OCVR export where `transform[4]` increases down rows and `transform[5]`
 * increases across columns).
 */
export async function extractVisualPdfRows(
  bytes: Uint8Array,
): Promise<readonly (readonly VisualPdfRow[])[]> {
  const doc = await getDocumentProxy(bytes);
  const pages: VisualPdfRow[][] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const rotated90 = page.rotate === 90 || page.rotate === 270;
    const content = await page.getTextContent();
    const rawItems: { row: number; col: number; str: string }[] = [];
    for (const item of content.items) {
      if (!('str' in item) || !('transform' in item)) {
        continue;
      }
      const str = item.str.trim();
      if (str === '') continue;
      const t = item.transform as readonly number[];
      const x = t[4] ?? 0;
      const y = t[5] ?? 0;
      if (rotated90) {
        rawItems.push({ row: x, col: y, str });
      } else {
        rawItems.push({ row: -y, col: x, str });
      }
    }
    rawItems.sort((a, b) => (Math.abs(a.row - b.row) <= 4 ? a.col - b.col : a.row - b.row));
    const pageRows: { row: number; items: VisualPdfItem[] }[] = [];
    for (const it of rawItems) {
      const last = pageRows[pageRows.length - 1];
      if (last !== undefined && Math.abs(last.row - it.row) <= 4) {
        last.items.push({ col: it.col, str: it.str });
      } else {
        pageRows.push({ row: it.row, items: [{ col: it.col, str: it.str }] });
      }
    }
    for (const r of pageRows) {
      r.items.sort((a, b) => a.col - b.col);
    }
    pages.push(pageRows);
  }
  return pages;
}

/**
 * Computes the statutory Oregon term-end date from the OCVR election type (`General` vs `Special`),
 * term length in years, base cycle start year (`Start Year`), and incumbent `Start Date`.
 * Accurately resolves mid-term appointments to the underlying seat cycle end date.
 */
export function computeOregonOcvrTermEnd(
  electionType: string,
  termYears: number,
  cycleStartYear: number,
  termStartIso: string,
): string | null {
  if (!Number.isInteger(termYears) || termYears < 2 || termYears > 8) return null;
  if (!Number.isInteger(cycleStartYear) || cycleStartYear < 1980 || cycleStartYear > 2040) {
    return null;
  }
  const startYear = Number(termStartIso.slice(0, 4));
  const isSpecial = /^special$/iu.test(electionType);
  if (isSpecial) {
    // Special-district terms run July 1 of odd election year E through June 30 of E + termYears.
    let endYear = cycleStartYear;
    while (endYear <= startYear) endYear += termYears;
    return `${String(endYear)}-06-30`;
  }
  // General-election terms begin Jan 1 of E+1 and end Dec 31 of E + termYears (an even year).
  let electionEndYear = cycleStartYear;
  while (electionEndYear < startYear) electionEndYear += termYears;
  return `${String(electionEndYear)}-12-31`;
}

function normalizeHoodRiverBody(
  districtRaw: string,
  positionRaw: string,
): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly seat: string | null;
} | null {
  const district = cleanText(districtRaw);
  const position = cleanText(positionRaw);
  if (district === '' || HOOD_RIVER_SKIP_DISTRICT_RE.test(district)) return null;

  if (/^city\s+of\s+/iu.test(district)) {
    const isMayor = /\bmayor\b/iu.test(position);
    return {
      unitName: district,
      unitKind: 'city',
      officeTitle: isMayor ? 'Mayor' : 'City Councilor',
      seat: null,
    };
  }

  if (/^(?:board\s+member\s+at\s+large|school\s+board\s+position\s+\d+)$/iu.test(district)) {
    const posMatch = /position\s+(\d+)/iu.exec(district) ?? /\bpos\.?\s+(\d+)/iu.exec(position);
    const seat = posMatch?.[1] !== undefined ? `Position ${posMatch[1]}` : 'At Large';
    return {
      unitName: 'Hood River County School District',
      unitKind: 'school_district',
      officeTitle: 'School Board Director',
      seat,
    };
  }

  if (/^soil\s+and\s+water\b/iu.test(district)) {
    const zoneMatch = /\bzone\s+(\d+)\b/iu.exec(position);
    const atLargeMatch = /\bat\s+large\s+(\d+)\b/iu.exec(position);
    const seat =
      zoneMatch?.[1] !== undefined
        ? `Zone ${zoneMatch[1]}`
        : atLargeMatch?.[1] !== undefined
          ? `At Large ${atLargeMatch[1]}`
          : null;
    return {
      unitName: 'Hood River County Soil and Water Conservation District',
      unitKind: 'special_district',
      officeTitle: 'Director',
      seat,
    };
  }

  if (/^columbia\s+gorge\s+community\s+college\b/iu.test(district)) {
    const posMatch = /\bposition\s+(\d+)\b/iu.exec(position);
    return {
      unitName: 'Columbia Gorge Community College',
      unitKind: 'special_district',
      officeTitle: 'Director',
      seat: posMatch?.[1] !== undefined ? `Position ${posMatch[1]}` : null,
    };
  }

  if (/^mt\.?\s+hood\s+community\s+college\b/iu.test(district)) {
    const zoneMatch = /\bzone\s+(\d+)\b/iu.exec(position) ?? /\bzone\s+(\d+)\b/iu.exec(district);
    const posMatch = /\bposition\s+(\d+)\b/iu.exec(position);
    const seat =
      zoneMatch?.[1] !== undefined
        ? `Zone ${zoneMatch[1]}`
        : posMatch?.[1] !== undefined
          ? `Position ${posMatch[1]} At-Large`
          : null;
    return {
      unitName: 'Mt. Hood Community College',
      unitKind: 'special_district',
      officeTitle: 'Director',
      seat,
    };
  }

  if (/^columbia\s+gorge\s+(?:esd|education\s+service)/iu.test(district)) {
    const zoneMatch = /\bzone\s+#?(\d+(?:\s*-\s*at\s+large)?)\b/iu.exec(position);
    return {
      unitName: 'Columbia Gorge Education Service District',
      unitKind: 'special_district',
      officeTitle: 'Director',
      seat: zoneMatch?.[1] !== undefined ? `Zone ${cleanText(zoneMatch[1])}` : null,
    };
  }

  const posMatch = /\bposition\s+(\d+)\b/iu.exec(position);
  const title = /\bcommissioner/iu.test(position)
    ? 'Commissioner'
    : /\bdirector/iu.test(position)
      ? 'Director'
      : 'Board Member';
  return {
    unitName: district,
    unitKind: 'special_district',
    officeTitle: title,
    seat: posMatch?.[1] !== undefined ? `Position ${posMatch[1]}` : null,
  };
}

/**
 * Parses Hood River County's rotated OCVR "Current Elected Officials" PDF pages.
 * Reconstructs wrapped district and position lines, skips federal/state/judicial/county sections,
 * computes statutory term-end dates, and filters out expired/lame-duck terms.
 */
export function parseHoodRiverVisualPages(
  pages: readonly (readonly VisualPdfRow[])[],
  ctx: IdOrParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentDistrict = '';

  for (const page of pages) {
    type PendingEntry = {
      district: string;
      position: string;
      electionType: string;
      termYears: number;
      cycleStartYear: number;
      holderRaw: string;
      partyRaw: string;
      startDateRaw: string;
    };
    const entries: PendingEntry[] = [];
    let active: PendingEntry | null = null;

    for (const r of page) {
      const fullLine = cleanText(r.items.map((it) => it.str).join(' '));
      if (
        fullLine === '' ||
        /^county:/iu.test(fullLine) ||
        /^date\s*:/iu.test(fullLine) ||
        /^user\s+name\s*:/iu.test(fullLine) ||
        /^oregon\s+centralized\s+voter/iu.test(fullLine) ||
        /^grand\s+total:/iu.test(fullLine) ||
        /^district\s+name\b/iu.test(fullLine) ||
        /^no\s+of\b/iu.test(fullLine)
      ) {
        continue;
      }

      if (/^total\s+positions:/iu.test(fullLine)) {
        active = null;
        continue;
      }

      const distCol = cleanText(
        r.items
          .filter((it) => it.col < 145)
          .map((it) => it.str)
          .join(' '),
      );
      const sharedCol = cleanText(
        r.items
          .filter((it) => it.col >= 145 && it.col < 180)
          .map((it) => it.str)
          .join(' '),
      );
      const posCol = cleanText(
        r.items
          .filter((it) => it.col >= 180 && it.col < 312)
          .map((it) => it.str)
          .join(' '),
      );
      const electionType = cleanText(
        r.items
          .filter((it) => it.col >= 400 && it.col < 448)
          .map((it) => it.str)
          .join(' '),
      );
      const termYearsRaw = cleanText(
        r.items
          .filter((it) => it.col >= 490 && it.col < 520)
          .map((it) => it.str)
          .join(' '),
      );
      const startYearRaw = cleanText(
        r.items
          .filter((it) => it.col >= 520 && it.col < 548)
          .map((it) => it.str)
          .join(' '),
      );
      const holderCol = cleanText(
        r.items
          .filter((it) => it.col >= 548 && it.col < 668)
          .map((it) => it.str)
          .join(' '),
      );
      const partyCol = cleanText(
        r.items
          .filter((it) => it.col >= 668 && it.col < 696)
          .map((it) => it.str)
          .join(' '),
      );
      const startDateCol = cleanText(
        r.items
          .filter((it) => it.col >= 696)
          .map((it) => it.str)
          .join(' '),
      );

      // New district block starts when Shared column is Yes/No.
      if (/^(?:yes|no)$/iu.test(sharedCol) && distCol !== '') {
        currentDistrict = distCol;
      } else if (distCol !== '' && holderCol === '' && startDateCol === '' && sharedCol === '') {
        // Continuation line of wrapped District Name.
        currentDistrict = cleanText(`${currentDistrict} ${distCol}`);
        if (active !== null) {
          active.district = currentDistrict;
        }
      }

      if (holderCol !== '' && startDateCol !== '') {
        active = {
          district: currentDistrict,
          position: posCol,
          electionType,
          termYears: Number(termYearsRaw),
          cycleStartYear: Number(startYearRaw),
          holderRaw: holderCol,
          partyRaw: partyCol,
          startDateRaw: startDateCol,
        };
        entries.push(active);
      } else if (posCol !== '' && holderCol === '' && active !== null) {
        // Continuation line of wrapped Position Name.
        active.position = cleanText(`${active.position} ${posCol}`);
      }
    }

    for (const item of entries) {
      const norm = normalizeHoodRiverBody(item.district, item.position);
      if (norm === null) continue;

      const termStart = parseUsDateIso(item.startDateRaw);
      if (termStart === null) continue;
      const termEnd = computeOregonOcvrTermEnd(
        item.electionType,
        item.termYears,
        item.cycleStartYear,
        termStart,
      );
      if (termEnd === null || !isIdOrTermCurrent(termEnd, ctx.readOn)) continue;

      const holder = cleanIdOrName(item.holderRaw, true);
      if (holder === null) continue;

      const row = buildCleanRow(ctx, {
        unitName: norm.unitName,
        unitKind: norm.unitKind,
        officeTitle: norm.officeTitle,
        seat: norm.seat,
        holder,
        party: normalizeParty(item.partyRaw),
        termStart,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeRows(rows);
}

// ============================================================================
// 3. Idaho County, ID — Taxing Districts' Contacts PDF (July 2025)
// ============================================================================

const IDAHO_COUNTY_SCHOOL_NAMES: Readonly<Record<string, string>> = {
  '242': 'Cottonwood Joint School District 242',
  '243': 'Salmon River Joint School District 243',
  '244': 'Mountain View School District 244',
  '245': 'Salmon River School District 245',
  '246': 'Mountain View School District 246',
  '302': 'Nezperce Joint School District 302',
  '304': 'Kamiah Joint School District 304',
  '305': 'Highland Joint School District 305',
};

function expandIdahoCountyDistrict(
  raw: string,
): { readonly unitName: string; readonly unitKind: DirectoryUnitKind } | null {
  const text = cleanText(raw);
  if (text === '') return null;

  const cityMatch = /^(.+?)\s+City$/iu.exec(text);
  if (cityMatch?.[1] !== undefined) {
    return { unitName: `City of ${cityMatch[1].trim()}`, unitKind: 'city' };
  }

  const schoolMatch = /^School\s*#?\s*(\d+)$/iu.exec(text);
  if (schoolMatch?.[1] !== undefined) {
    const known = IDAHO_COUNTY_SCHOOL_NAMES[schoolMatch[1]];
    return {
      unitName: known ?? `Idaho County School District ${schoolMatch[1]}`,
      unitKind: 'school_district',
    };
  }

  if (/\bHwy\b/iu.test(text)) {
    return {
      unitName: text
        .replace(/\bHwy\b\.?/iu, 'Highway District')
        .replace(/\bInd\.\s*/iu, 'Independent '),
      unitKind: 'special_district',
    };
  }
  if (/\bCem\.?$/iu.test(text)) {
    return {
      unitName: text.replace(/\bCem\.?$/iu, 'Cemetery District'),
      unitKind: 'special_district',
    };
  }
  if (/\bFire$/iu.test(text)) {
    return {
      unitName: text.replace(/\bFire$/iu, 'Fire Protection District'),
      unitKind: 'special_district',
    };
  }
  if (/^Syringa\s+Hospital$/iu.test(text)) {
    return { unitName: 'Syringa General Hospital District', unitKind: 'special_district' };
  }
  if (/^Prairie-River\s+Library$/iu.test(text)) {
    return { unitName: 'Prairie River Library District', unitKind: 'special_district' };
  }
  if (/\bW\s*&\s*S$/iu.test(text)) {
    return {
      unitName: text.replace(/\bW\s*&\s*S$/iu, 'Water and Sewer District'),
      unitKind: 'special_district',
    };
  }
  if (/^Clearwater\s+Water\s+Dist$/iu.test(text)) {
    return { unitName: 'Clearwater Water District', unitKind: 'special_district' };
  }
  if (/^Idaho\s+Soil\s*&\s*Water\s+Conserv\s+District$/iu.test(text)) {
    return {
      unitName: 'Idaho Soil and Water Conservation District',
      unitKind: 'special_district',
    };
  }
  if (/^White\s+Bird\s+Rec\s+Dist$/iu.test(text)) {
    return { unitName: 'White Bird Recreation District', unitKind: 'special_district' };
  }
  if (/^Sal\.?\s*Riv\.?\s*Ambulance$/iu.test(text)) {
    return { unitName: 'Salmon River Ambulance District', unitKind: 'special_district' };
  }
  if (/^Flood\s+Dist/iu.test(text)) {
    return { unitName: text.replace(/\bDist\.?/iu, 'District'), unitKind: 'special_district' };
  }
  return null;
}

const IDAHO_BOARD_ROLE_RE =
  /^(?:mayor|council|trustee\b|commissioner\b|sub-?dist(?:rict)?\b|district\s*-\s*\d|president\b|vice\s+pres\b|director\b)/iu;

function parseIdahoCountyRoleAndSeat(
  roleRaw: string,
  unitKind: DirectoryUnitKind,
): { readonly officeTitle: string; readonly seat: string | null } {
  const role = cleanText(roleRaw);
  if (/^mayor$/iu.test(role)) return { officeTitle: 'Mayor', seat: null };
  if (/^council$/iu.test(role)) return { officeTitle: 'City Councilor', seat: null };
  const zoneMatch = /\bzone\s*(\d+)\b/iu.exec(role);
  if (zoneMatch?.[1] !== undefined) {
    return { officeTitle: 'School Board Trustee', seat: `Zone ${zoneMatch[1]}` };
  }
  const subDistMatch = /\b(?:sub-?dist(?:rict)?|district)\s*[-.]?\s*(\d+)\b/iu.exec(role);
  if (subDistMatch?.[1] !== undefined) {
    const title = /\bdirector\b/iu.test(role)
      ? 'Director'
      : /\bpresident|vice\s+pres/iu.test(role)
        ? 'Director'
        : 'Commissioner';
    return { officeTitle: title, seat: `Sub-District ${subDistMatch[1]}` };
  }
  if (/^trustee\b/iu.test(role)) {
    return {
      officeTitle: unitKind === 'school_district' ? 'School Board Trustee' : 'Trustee',
      seat: null,
    };
  }
  if (/^commissioner\b/iu.test(role)) {
    return { officeTitle: 'Commissioner', seat: null };
  }
  return {
    officeTitle:
      unitKind === 'city'
        ? 'City Councilor'
        : unitKind === 'school_district'
          ? 'School Board Trustee'
          : 'Commissioner',
    seat: null,
  };
}

/**
 * Parses Idaho County's Taxing Districts' Contacts PDF.
 * Drops Address, City/Zip, Phone/Fax, and E-Mail columns strictly by x-coordinate at read time,
 * excludes every district header row's hired `Clerk` column, and keeps only elected board members
 * whose expiration year is still current on `ctx.readOn`.
 */
export function parseIdahoCountyDistrictsPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: IdOrParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    // Detect column boundaries dynamically from the page's table header row.
    // On all 6 pages, District/Role starts at x=15..50 and Name starts at x=72..97.
    const nameColX = 66;
    let expColX = 160;
    let addrColX = 185;

    for (const line of page) {
      const joined = cleanText(line.map((it) => it.str).join(' '));
      if (/\bDistrict\b/u.test(joined) && /\bAddress\b/u.test(joined)) {
        const expItem = line.find((it) =>
          /^(?:EXPIRATION|Expires|Present|Term\s+End)$/iu.test(it.str.trim()),
        );
        const addrItem = line.find((it) => /^Address$/iu.test(it.str.trim()));
        if (expItem !== undefined) expColX = expItem.x - 15;
        if (addrItem !== undefined) addrColX = addrItem.x - 11;
        break;
      }
    }

    // Refine x cutoffs per page based on actual column geometry of pages 1..6.
    // On page 1: District ~15, Name ~97, Exp ~279, Addr ~304.
    // On page 2: District ~20, Name ~83, Exp ~174, Addr ~195.
    // On page 3: District ~20, Name ~81, Exp ~170, Addr ~188.
    // On page 4: District ~20, Name ~72, Exp ~162, Addr ~179.
    // On page 5: District ~20, Name ~79, Exp ~187, Addr ~205.
    // On page 6: District ~20, Name ~83, Exp ~184, Addr ~199.
    let currentUnit: { readonly unitName: string; readonly unitKind: DirectoryUnitKind } | null =
      null;

    for (const line of page) {
      const fullHeaderCheck = cleanText(line.map((it) => it.str).join(' '));
      if (
        fullHeaderCheck === '' ||
        /Idaho\s+County\s+Taxing\s+Districts/iu.test(fullHeaderCheck) ||
        /\bDistrict\b.*\bAddress\b/iu.test(fullHeaderCheck) ||
        /^OF\s+OFFICE$/iu.test(fullHeaderCheck) ||
        /^Year\s+elected\b/iu.test(fullHeaderCheck) ||
        /^term\s+is\s+\d+\s+years$/iu.test(fullHeaderCheck)
      ) {
        continue;
      }

      // Strictly discard everything at or right of Address column (zero PII at read time).
      const safeItems = line.filter((it) => it.x < addrColX);
      if (safeItems.length === 0) continue;

      const leftCol = cleanText(
        safeItems
          .filter((it) => it.x < nameColX)
          .map((it) => it.str)
          .join(' '),
      );
      const midCol = cleanText(
        safeItems
          .filter((it) => it.x >= nameColX && it.x < expColX)
          .map((it) => it.str)
          .join(' '),
      );
      const expCol = cleanText(
        safeItems
          .filter((it) => it.x >= expColX)
          .map((it) => it.str)
          .join(' '),
      );

      // Check if this line starts a new taxing district block (whose midCol is the hired Clerk!).
      const expanded =
        leftCol !== '' && !IDAHO_BOARD_ROLE_RE.test(leftCol)
          ? expandIdahoCountyDistrict(leftCol)
          : null;
      if (expanded !== null) {
        currentUnit = expanded;
        // NEVER emit the district header row — its name column holds the hired District Clerk!
        continue;
      }

      if (currentUnit === null) continue;
      if (midCol === '' || expCol === '') continue;

      // Require an explicit 4-digit expiration year (rejects clerk/note rows without term end).
      const yearMatch = /\b(202\d|203\d)\b/u.exec(expCol);
      if (yearMatch?.[1] === undefined) continue;
      const expYear = Number(yearMatch[1]);
      const termEnd = resolveIdahoElectionTermEnd(
        expYear,
        null,
        currentUnit.unitKind,
        currentUnit.unitName,
      );
      if (!isIdOrTermCurrent(termEnd, ctx.readOn)) continue;

      // Also require an elected board role (or blank role under Winona Cemetery where col1 is empty).
      if (leftCol !== '' && !IDAHO_BOARD_ROLE_RE.test(leftCol)) continue;

      const holder = cleanIdOrName(midCol);
      if (holder === null) continue;

      const { officeTitle, seat } = parseIdahoCountyRoleAndSeat(leftCol, currentUnit.unitKind);
      const row = buildCleanRow(ctx, {
        unitName: currentUnit.unitName,
        unitKind: currentUnit.unitKind,
        officeTitle,
        seat,
        holder,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  return applyIdOrStaleEditionGuard(dedupeRows(rows), ctx.editionDate, ctx.lastElectionDate);
}

// ============================================================================
// 4. Power County, ID — Taxing District Officers PDF
// ============================================================================

const POWER_SKIP_SECTION_RE = /^Power\s+County\s*\(/iu;

const POWER_HIRED_LINE_RE =
  /^(?:clerk|district\s+clerk|chief\s*\/\s*district\s+clerk|director)\s*[-–—]/iu;

function classifyPowerUnitKind(bodyName: string): DirectoryUnitKind {
  if (/^city\s+of\s+/iu.test(bodyName)) return 'city';
  if (/\bschool\s+district\b/iu.test(bodyName)) return 'school_district';
  return 'special_district';
}

function defaultPowerOfficeTitle(bodyName: string, unitKind: DirectoryUnitKind): string {
  if (unitKind === 'school_district') return 'School Board Trustee';
  if (unitKind === 'city') return 'City Councilor';
  if (/\blibrary\b/iu.test(bodyName)) return 'Library Trustee';
  if (/\bhospital\b/iu.test(bodyName)) return 'Hospital Trustee';
  if (/\bsoil\b/iu.test(bodyName)) return 'Supervisor';
  return 'Commissioner';
}

/**
 * Parses Power County's Taxing District Officers PDF (`DISTRICT CANDIDATE ELECTION SCHEDULE`).
 * Excludes county officers, hired city/district clerks, fire chiefs, and library directors,
 * strips inline phone suffixes, and keeps only rows whose next-election term end is current.
 */
export function parsePowerCountyOfficersPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: IdOrParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentBody: string | null = null;
  let currentKind: DirectoryUnitKind = 'special_district';
  let skipSection = false;

  for (const page of pages) {
    for (const line of page) {
      const leftText = cleanText(
        line
          .filter((it) => it.x < 430)
          .map((it) => it.str)
          .join(' '),
      );
      const rightText = cleanText(
        line
          .filter((it) => it.x >= 430)
          .map((it) => it.str)
          .join(' '),
      );
      const fullText = cleanText(`${leftText} ${rightText}`);
      if (
        fullText === '' ||
        /^DISTRICT\s+CANDIDATE\s+ELECTION\s+SCHEDULE$/iu.test(fullText) ||
        /^Revised\s+\d/iu.test(fullText) ||
        /^\(Commissioner\s+terms/iu.test(leftText)
      ) {
        continue;
      }

      // Section heading has `(N Year Terms)` on the right.
      if (/\(\s*\d+\s+Year\s+Terms?\s*\)/iu.test(rightText) && leftText !== '') {
        if (POWER_SKIP_SECTION_RE.test(leftText)) {
          skipSection = true;
          currentBody = null;
        } else {
          skipSection = false;
          currentBody = leftText;
          currentKind = classifyPowerUnitKind(leftText);
        }
        continue;
      }

      if (skipSection || currentBody === null) continue;
      if (leftText === '' || rightText === '') continue;

      // Strictly refuse hired clerks, fire chiefs, and library directors.
      if (POWER_HIRED_LINE_RE.test(leftText) || /\(Phone\b/iu.test(leftText)) continue;

      // Require an explicit next-election `Month, YYYY` date on the right.
      const dateInfo = parseBrokenMonthYear(rightText);
      if (dateInfo === null) continue;
      const termEnd = resolveIdahoElectionTermEnd(
        dateInfo.year,
        dateInfo.month,
        currentKind,
        currentBody,
      );
      if (!isIdOrTermCurrent(termEnd, ctx.readOn)) continue;

      let officeTitle = defaultPowerOfficeTitle(currentBody, currentKind);
      let seat: string | null = null;
      let nameRaw = leftText;

      const dashIdx = leftText.indexOf(' - ');
      if (dashIdx > 0) {
        const prefix = leftText.slice(0, dashIdx).trim();
        nameRaw = leftText.slice(dashIdx + 3).trim();

        if (/^mayor$/iu.test(prefix)) {
          officeTitle = 'Mayor';
        } else if (/^council$/iu.test(prefix)) {
          officeTitle = 'City Councilor';
        } else if (/^trustee\s+zone\s+(\d+)$/iu.test(prefix)) {
          const m = /^trustee\s+zone\s+(\d+)$/iu.exec(prefix);
          officeTitle = 'School Board Trustee';
          seat = m?.[1] !== undefined ? `Zone ${m[1]}` : null;
        } else if (/^sub-?district\s+(\d+)$/iu.test(prefix)) {
          const m = /^sub-?district\s+(\d+)$/iu.exec(prefix);
          officeTitle = 'Commissioner';
          seat = m?.[1] !== undefined ? `Sub-District ${m[1]}` : null;
        } else {
          // Unknown prefix — refuse any staff/clerk role.
          if (HIRED_STAFF_TITLE_RE.test(prefix)) continue;
          officeTitle = prefix;
        }
      }

      const holder = cleanIdOrName(nameRaw);
      if (holder === null) continue;

      const row = buildCleanRow(ctx, {
        unitName: currentBody,
        unitKind: currentKind,
        officeTitle,
        seat,
        holder,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  return applyIdOrStaleEditionGuard(dedupeRows(rows), ctx.editionDate, ctx.lastElectionDate);
}

// ============================================================================
// 5. Bingham County, ID — 38 Per-District PDFs across 8 Index Pages
// ============================================================================

/** Discovers all `/SpecialDistricts/...pdf` links on a Bingham County category index page. */
export function discoverBinghamPdfLinks(html: string, baseUrl: string): readonly string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const urls: string[] = [];
  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || !/SpecialDistricts.*\.pdf$/iu.test(href)) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;
    seen.add(safe);
    urls.push(safe);
  });
  return urls;
}

function classifyBinghamUnitKind(bodyName: string): DirectoryUnitKind {
  if (/^city\s+of\s+/iu.test(bodyName)) return 'city';
  if (/\bschool\s+district\b/iu.test(bodyName)) return 'school_district';
  return 'special_district';
}

function parseBinghamPositionCell(
  posRaw: string,
  colHeader: string,
  unitKind: DirectoryUnitKind,
  bodyName: string,
): { readonly officeTitle: string; readonly seat: string | null } {
  const text = cleanText(posRaw);
  if (/^mayor$/iu.test(text)) return { officeTitle: 'Mayor', seat: null };
  if (/^city\s+council$/iu.test(text)) return { officeTitle: 'City Councilor', seat: null };
  const cmMatch = /^councilmember\s+(\d+)$/iu.exec(text);
  if (cmMatch?.[1] !== undefined) {
    return { officeTitle: 'City Councilor', seat: `Seat ${cmMatch[1]}` };
  }

  // City of Shelley prints "Seat 1".."Seat 4" for councilmembers.
  if (unitKind === 'city') {
    const seatMatch = /\bseat\s+(\d+)\b/iu.exec(text);
    return {
      officeTitle: 'City Councilor',
      seat: seatMatch?.[1] !== undefined ? `Seat ${seatMatch[1]}` : null,
    };
  }

  if (unitKind === 'school_district') {
    const zoneMatch = /\bzone\s+(\d+)\b/iu.exec(text) ?? /^(\d+)\b/u.exec(text);
    return {
      officeTitle: 'School Board Trustee',
      seat: zoneMatch?.[1] !== undefined ? `Zone ${zoneMatch[1]}` : null,
    };
  }

  // Special districts: extract Zone / Seat / District number if present.
  const distMatch = /\bdis(?:t)?\.?\s*(\d+)\b/iu.exec(text);
  if (distMatch?.[1] !== undefined) {
    return { officeTitle: 'Commissioner', seat: `District ${distMatch[1]}` };
  }
  const seatMatch = /\bseat\s+(\d+)\b/iu.exec(text);
  if (seatMatch?.[1] !== undefined) {
    const title = /\blibrary\b/iu.test(bodyName)
      ? 'Library Trustee'
      : /\bsoil\b/iu.test(bodyName)
        ? 'Supervisor'
        : /\bwater|sewer\b/iu.test(bodyName)
          ? 'Director'
          : 'Commissioner';
    return { officeTitle: title, seat: `Seat ${seatMatch[1]}` };
  }
  const bareNum = /^(\d+)\b/u.exec(text);
  if (bareNum?.[1] !== undefined) {
    const label = /zone/iu.test(colHeader) ? `Zone ${bareNum[1]}` : `Seat ${bareNum[1]}`;
    const title = /\blibrary\b/iu.test(bodyName)
      ? 'Library Trustee'
      : /\bwater|sewer\b/iu.test(bodyName)
        ? 'Director'
        : 'Commissioner';
    return { officeTitle: title, seat: label };
  }
  // Fire district "Chairman - 3", "Secretary-2", "Treasurer-1"
  const suffixNum = /[-–—]\s*(\d+)$/u.exec(text);
  if (suffixNum?.[1] !== undefined) {
    return { officeTitle: 'Commissioner', seat: `District ${suffixNum[1]}` };
  }

  const defaultTitle = /\blibrary\b/iu.test(bodyName)
    ? 'Library Trustee'
    : /\bsoil\b/iu.test(bodyName)
      ? 'Supervisor'
      : /\bwater|sewer\b/iu.test(bodyName)
        ? 'Director'
        : 'Commissioner';
  const namedSub = /^(?:chairman\/)?(basalt|firth|goshen)$/iu.exec(text);
  return {
    officeTitle: defaultTitle,
    seat: namedSub?.[1] !== undefined ? normalizeCase(namedSub[1]) : null,
  };
}

/**
 * Parses one Bingham County single-district PDF page.
 * Ignores the entire upper contact/District Election Official block (zero PII, zero hired clerks),
 * locates the `Current Office Holders` / `Next Election` table header, rejoins kerning-split years
 * (such as `November 202 9`), handles multi-line name rows (Eastern Idaho Regional Sewer District),
 * skips vacant and school-board-appointed seats without elections, and enforces term freshness.
 */
export function parseBinghamDistrictPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: IdOrParseContext,
  pdfUrl: string,
): readonly DirectoryRow[] {
  const allLines = pages.flat();
  if (allLines.length === 0) return [];

  // Title sits on the very first line of the PDF.
  const firstLine = allLines[0];
  if (firstLine === undefined) return [];
  const bodyName = cleanText(joinPdfItems(firstLine)).replace(/\s*\/\s*/gu, '-');
  if (bodyName === '') return [];
  const unitKind = classifyBinghamUnitKind(bodyName);

  // Locate the table header row containing `Next Election` in the right column (not "Date of Next Election:").
  let headerIdx = -1;
  let posColX = 215;
  let termColX = 340;
  let nextColX = 420;
  let posHeaderText = 'Position';

  for (let i = 0; i < allLines.length; i += 1) {
    const line = allLines[i];
    if (line === undefined) continue;
    const nextItem = line.find((it) => it.x >= 350 && /\bNext\s+Election\b/iu.test(it.str));
    if (nextItem !== undefined) {
      headerIdx = i;
      const posItem = line.find((it) => it.x >= 180 && /\b(?:Zone|Position|Seat)\b/iu.test(it.str));
      if (posItem !== undefined) {
        posHeaderText = cleanText(posItem.str);
        posColX = Math.min(215, posItem.x - 35);
      }
      nextColX = nextItem.x - 20;
      termColX = Math.max(posColX + 60, nextColX - 85);
      break;
    }
  }
  if (headerIdx === -1) return [];

  const rows: DirectoryRow[] = [];
  let pendingName: string | null = null;

  for (let i = headerIdx + 1; i < allLines.length; i += 1) {
    const line = allLines[i];
    if (line === undefined) continue;
    const joined = cleanText(line.map((it) => it.str).join(' '));
    if (
      joined === '' ||
      /^Office$/iu.test(joined) ||
      /^Holders\b/iu.test(joined) ||
      /^\*/u.test(joined) ||
      /^Seat\s+\d+\s+is\s+always\s+appointed/iu.test(joined) ||
      /^(?:Bingham|Bonneville)\s+County$/iu.test(joined)
    ) {
      continue;
    }

    const nameItems = line.filter((it) => it.x < posColX);
    const posItems = line.filter((it) => it.x >= posColX && it.x < termColX);
    const nextItems = line.filter((it) => it.x >= nextColX);

    const nameText = cleanText(joinPdfItems(nameItems));
    const posText = cleanText(joinPdfItems(posItems));
    const nextText = cleanText(joinPdfItems(nextItems));

    // Multi-line row: name appears alone on the line directly above seat + term + next election.
    if (nameText !== '' && posText === '' && nextText === '') {
      pendingName = nameText;
      continue;
    }

    const effectiveName = nameText !== '' ? nameText : (pendingName ?? '');
    pendingName = null;
    if (effectiveName === '' || VACANT_RE.test(effectiveName)) continue;

    // Require an explicit Next Election month/year (excludes non-elected appointed seats).
    const dateInfo = parseBrokenMonthYear(nextText);
    if (dateInfo === null) continue;
    const termEnd = resolveIdahoElectionTermEnd(dateInfo.year, dateInfo.month, unitKind, bodyName);
    if (!isIdOrTermCurrent(termEnd, ctx.readOn)) continue;

    const holder = cleanIdOrName(effectiveName);
    if (holder === null) continue;

    const { officeTitle, seat } = parseBinghamPositionCell(
      posText,
      posHeaderText,
      unitKind,
      bodyName,
    );
    const row = buildCleanRow(ctx, {
      unitName: bodyName,
      unitKind,
      officeTitle,
      seat,
      holder,
      termEnd,
      sourceUrl: pdfUrl,
    });
    if (row !== null) rows.push(row);
  }

  return dedupeRows(rows);
}

// ============================================================================
// 6. Cassia County, ID — 8 Taxing District HTML Pages
// ============================================================================

function normalizeCassiaDistrictName(
  raw: string,
  pagePath: string,
): { readonly unitName: string; readonly unitKind: DirectoryUnitKind } {
  const name = cleanText(raw);
  if (/MunicipalTaxingDistricts/iu.test(pagePath) || /^City\s+of\s+/iu.test(name)) {
    return {
      unitName: /^City\s+of\s+/iu.test(name) ? name : `City of ${name}`,
      unitKind: 'city',
    };
  }
  if (/EducationTaxingDistricts/iu.test(pagePath) || /\bSchool\s+District\b/iu.test(name)) {
    return { unitName: name, unitKind: 'school_district' };
  }
  if (/SoilandWaterConservation/iu.test(pagePath) && !/\bConservation\b/iu.test(name)) {
    return {
      unitName: `${name} Soil and Water Conservation District`,
      unitKind: 'special_district',
    };
  }
  if (/CemeteryTaxingDistricts/iu.test(pagePath) && !/\bDistrict\b/iu.test(name)) {
    return { unitName: `${name} District`, unitKind: 'special_district' };
  }
  return { unitName: name, unitKind: 'special_district' };
}

function cassiaOfficeAndSeat(
  positionCell: string,
  colHeader: string,
  unitKind: DirectoryUnitKind,
  pagePath: string,
): { readonly officeTitle: string; readonly seat: string | null } {
  const pos = cleanText(positionCell);
  if (unitKind === 'city') {
    if (/^mayor$/iu.test(pos)) return { officeTitle: 'Mayor', seat: null };
    return { officeTitle: 'City Councilor', seat: null };
  }
  if (unitKind === 'school_district') {
    return {
      officeTitle: 'School Board Trustee',
      seat: /^\d+$/u.test(pos) ? `Zone ${pos}` : pos !== '' ? pos : null,
    };
  }
  if (/SoilandWaterConservation/iu.test(pagePath)) {
    return { officeTitle: 'Supervisor', seat: null };
  }
  const title = /LibraryTaxingDistricts/iu.test(pagePath)
    ? 'Library Trustee'
    : /RecreationTaxingDistricts/iu.test(pagePath)
      ? 'Director'
      : 'Commissioner';
  let seat: string | null = null;
  if (/^\d+$/u.test(pos)) {
    if (/zone/iu.test(colHeader)) seat = `Zone ${pos}`;
    else if (/subdistrict/iu.test(colHeader)) seat = `Sub-District ${pos}`;
    else seat = `Seat ${pos}`;
  } else if (pos !== '') {
    seat = pos;
  }
  return { officeTitle: title, seat };
}

/**
 * Parses one Cassia County taxing-district HTML page.
 * Strictly ignores `Contact Name:`, `Contact Phone Number:`, and `Email:` rows (zero PII, zero
 * hired district clerks) and filters out expired 2023/2025/2026 re-election rows.
 */
export function parseCassiaTaxingDistrictHtml(
  html: string,
  ctx: IdOrParseContext,
  pageUrl: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const pagePath = (() => {
    try {
      return new URL(pageUrl).pathname;
    } catch {
      return pageUrl;
    }
  })();

  // Determine statutory election month from page intro text (Highway & Library are May; others Nov).
  const bodyText = cleanText($('body').text());
  const defaultMonth =
    /\bheld\s+in\s+may\b/iu.test(bodyText) || /(?:Highway|Library)TaxingDistricts/iu.test(pagePath)
      ? 5
      : 11;

  $('table').each((_ti, table) => {
    let currentUnit: { readonly unitName: string; readonly unitKind: DirectoryUnitKind } | null =
      null;
    let inOfficialsSection = false;
    let twoColMode = false;
    let secondColHeader = 'Seat';

    $(table)
      .find('tr')
      .each((_ri, tr) => {
        const rawCells = $(tr)
          .find('th,td')
          .map((_ci, td) => cleanText($(td).text()))
          .get();
        // Trim trailing empty cells (Library page has a blank 4th column).
        while (rawCells.length > 0 && rawCells[rawCells.length - 1] === '') {
          rawCells.pop();
        }
        if (rawCells.length === 0) return;
        const first = rawCells[0] ?? '';

        // Skip contact / PII / footer metadata rows strictly.
        if (
          /^contact\s+(?:name|phone)/iu.test(first) ||
          /^e-?mail\b/iu.test(first) ||
          /^updated\s+per\s+district\b/iu.test(first)
        ) {
          if (/^updated\s+per\s+district\b/iu.test(first)) {
            inOfficialsSection = false;
          }
          return;
        }

        // Elected Officials table header starts the roster block for the current district.
        if (/^elected\s+officials$/iu.test(first)) {
          inOfficialsSection = true;
          twoColMode = rawCells.length === 2;
          secondColHeader = rawCells[1] ?? 'Seat';
          return;
        }

        // A single-cell row outside/between blocks is a new district heading.
        if (rawCells.length === 1 && !/^\d{4}$/u.test(first)) {
          currentUnit = normalizeCassiaDistrictName(first, pagePath);
          inOfficialsSection = false;
          return;
        }

        if (!inOfficialsSection || currentUnit === null) return;

        const nameRaw = first;
        const posRaw = twoColMode ? '' : (rawCells[1] ?? '');
        const yearRaw = twoColMode ? (rawCells[1] ?? '') : (rawCells[2] ?? '');

        const yearMatch = /\b(202\d|203\d)\b/u.exec(yearRaw);
        if (yearMatch?.[1] === undefined) return;
        const year = Number(yearMatch[1]);
        const termEnd = resolveIdahoElectionTermEnd(
          year,
          defaultMonth,
          currentUnit.unitKind,
          currentUnit.unitName,
        );
        if (!isIdOrTermCurrent(termEnd, ctx.readOn)) return;

        const holder = cleanIdOrName(nameRaw);
        if (holder === null) return;

        const { officeTitle, seat } = cassiaOfficeAndSeat(
          posRaw,
          secondColHeader,
          currentUnit.unitKind,
          pagePath,
        );
        const row = buildCleanRow(ctx, {
          unitName: currentUnit.unitName,
          unitKind: currentUnit.unitKind,
          officeTitle,
          seat,
          holder,
          termEnd,
          sourceUrl: pageUrl,
        });
        if (row !== null) rows.push(row);
      });
  });

  return dedupeRows(rows);
}

// ============================================================================
// Dispatcher for `shape: 'id_or_local_directory'`
// ============================================================================

/** Discovers the newest matching PDF link on a county elections landing page (e.g. Hood River). */
function resolveNewestLink(
  html: string,
  baseUrl: string,
  hrefPattern: string | null,
): string | null {
  if (hrefPattern === null) return null;
  const re = new RegExp(hrefPattern, 'iu');
  const $ = load(html);
  const candidates: string[] = [];
  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let abs: string;
    try {
      abs = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(abs);
    if (safe !== null && re.test(safe)) candidates.push(safe);
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.localeCompare(a));
  return candidates[0] ?? null;
}

/** Reads any registered Idaho or Oregon county district directory (`shape: 'id_or_local_directory'`). */
export async function readIdOrLocalDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const maxBytes = entry.max_bytes ?? (entry.format === 'pdf' ? 12_000_000 : 5_000_000);

  // Multi-index PDF directory: Bingham County, ID (8 index pages -> 38 PDFs).
  if (entry.directory === 'id-bingham-local-directory') {
    const origin = new URL(entry.landing_url).origin;
    const pdfUrls: string[] = [];
    const seenPdfs = new Set<string>();
    const failed: string[] = [];
    const refused: string[] = [];
    let documents = 0;

    for (const path of BINGHAM_INDEX_PATHS) {
      const indexUrl = `${origin}${path}`;
      const res = await streamTransient(ctx, indexUrl, entry.state, 3_000_000);
      if (res.kind !== 'ok') {
        if (res.kind === 'refused') refused.push(indexUrl);
        else failed.push(indexUrl);
        continue;
      }
      documents += 1;
      for (const link of discoverBinghamPdfLinks(res.bytes.toString('utf8'), res.finalUrl)) {
        if (!seenPdfs.has(link)) {
          seenPdfs.add(link);
          pdfUrls.push(link);
        }
      }
    }

    if (pdfUrls.length === 0) {
      return { kind: 'not_found', directory: entry.directory, url: entry.landing_url };
    }

    const allRows: DirectoryRow[] = [];
    for (const pdfUrl of pdfUrls) {
      const fetched = await streamTransient(ctx, pdfUrl, entry.state, maxBytes);
      if (fetched.kind !== 'ok') {
        if (fetched.kind === 'refused') refused.push(pdfUrl);
        else failed.push(pdfUrl);
        continue;
      }
      if (!isPdfBytes(fetched.bytes)) {
        failed.push(pdfUrl);
        continue;
      }
      documents += 1;
      const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
      const parseCtx: IdOrParseContext = {
        directory: entry.directory,
        state: 'ID',
        county: entry.county,
        sourceUrl: fetched.finalUrl,
        readOn: ctx.today,
      };
      allRows.push(...parseBinghamDistrictPdf(pages, parseCtx, fetched.finalUrl));
    }

    const deduped = dedupeRows(allRows);
    if (deduped.length === 0) {
      return { kind: 'format', directory: entry.directory, url: entry.landing_url };
    }
    return finalizeDirectoryRead(entry.directory, entry.landing_url, deduped, documents, [], {
      failed,
      refused,
    });
  }

  // Multi-page HTML directory: Cassia County, ID (8 taxing-district HTML pages).
  if (entry.directory === 'id-cassia-local-directory') {
    const origin = new URL(entry.landing_url).origin;
    const allRows: DirectoryRow[] = [];
    const failed: string[] = [];
    const refused: string[] = [];
    let documents = 0;

    for (const path of CASSIA_PAGE_PATHS) {
      const pageUrl = `${origin}${path}`;
      const fetched = await streamTransient(ctx, pageUrl, entry.state, maxBytes);
      if (fetched.kind !== 'ok') {
        if (fetched.kind === 'refused') refused.push(pageUrl);
        else failed.push(pageUrl);
        continue;
      }
      documents += 1;
      const parseCtx: IdOrParseContext = {
        directory: entry.directory,
        state: 'ID',
        county: entry.county,
        sourceUrl: fetched.finalUrl,
        readOn: ctx.today,
      };
      allRows.push(
        ...parseCassiaTaxingDistrictHtml(
          fetched.bytes.toString('utf8'),
          parseCtx,
          fetched.finalUrl,
        ),
      );
    }

    const deduped = dedupeRows(allRows);
    if (deduped.length === 0) {
      return { kind: 'format', directory: entry.directory, url: entry.landing_url };
    }
    return finalizeDirectoryRead(entry.directory, entry.landing_url, deduped, documents, [], {
      failed,
      refused,
    });
  }

  // Single-PDF directories: Clatsop OR, Hood River OR, Idaho County ID, Power County ID.
  let targetUrl = entry.edition_link.direct_url;
  let documents = 0;

  if (entry.edition_link.pick === 'newest_year') {
    const landing = await streamTransient(ctx, entry.landing_url, entry.state, 3_000_000);
    if (landing.kind === 'ok') {
      documents += 1;
      const resolved = resolveNewestLink(
        landing.bytes.toString('utf8'),
        landing.finalUrl,
        entry.edition_link.href_pattern,
      );
      if (resolved !== null) targetUrl = resolved;
    }
  }

  const fetched = await streamTransient(ctx, targetUrl, entry.state, maxBytes);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  documents += 1;

  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  const parseCtx: IdOrParseContext = {
    directory: entry.directory,
    state: entry.state as IdOrStateCode,
    county: entry.county,
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    editionDate: entry.edition_date,
    lastElectionDate: entry.last_election_date,
  };

  let rows: readonly DirectoryRow[];
  switch (entry.directory) {
    case 'or-clatsop-local-directory': {
      const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
      rows = parseClatsopSpecialDistrictsPdf(pages, parseCtx);
      break;
    }
    case 'or-hood-river-local-directory': {
      const visualPages = await extractVisualPdfRows(new Uint8Array(fetched.bytes));
      rows = parseHoodRiverVisualPages(visualPages, parseCtx);
      break;
    }
    case 'id-idaho-county-local-directory': {
      const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
      rows = parseIdahoCountyDistrictsPdf(pages, parseCtx);
      break;
    }
    case 'id-power-county-local-directory': {
      const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
      rows = parsePowerCountyOfficersPdf(pages, parseCtx);
      break;
    }
    default:
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  const staleEdition =
    entry.edition_date !== null &&
    entry.last_election_date !== null &&
    !isDirectoryEditionCurrent(entry.edition_date, entry.last_election_date);
  const filteredRows = applyIdOrStaleEditionGuard(
    rows,
    entry.edition_date,
    entry.last_election_date,
  );

  if (filteredRows.length === 0) {
    if (staleEdition) {
      return finalizeDirectoryRead(entry.directory, fetched.finalUrl, [], documents);
    }
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, filteredRows, documents);
}

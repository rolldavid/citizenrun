// Wisconsin Public Service Commission (PSC) municipal utility annual reports reader
// (`wi-psc-utility-reports`).
//
// Extracts municipal mayors and village presidents from PSC WEGS utility reports under
// "President, chairman, or head of utility commission" when the utility reports directly to the
// city or village council.
//
// Strict guards enforced here:
// - Title guard: accepts ONLY exact normalized titles `Mayor`, `Village President`, or
//   `Village Board President`. Rejects ambiguous `President`, `Chairman`, `Chairperson`,
//   `Commission President`, `Utilities Committee Chairperson`, `Clerk`, `Manager`, `Superintendent`.
// - Print-date guard: rejects any report whose print/filing date is missing or earlier than
//   `WI_SPRING_CHANGEOVER_FLOOR` (`2026-04-21`) so pre-election executives are never seated.
// - Place + kind + county join guard: distinguishes look-alike places (`Genoa` vs `Genoa City`,
//   village vs city vs town), excludes sanitary districts and non-municipal utilities, and
//   requires a verified Wisconsin county.
// - Strips ALL mailing addresses, PO boxes, phones, and emails immediately in memory.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { extractPdfText, isPdfUrl } from '../../crawlers/text-pdf.ts';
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
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wi-psc-utility-reports'] as const;

export const WI_PSC_QUERY_URL = 'https://apps.psc.wi.gov/ARS/WEGSqueries/default.aspx';

/** Spring election changeover floor: reports printed before this date are rejected. */
export const WI_SPRING_CHANGEOVER_FLOOR = '2026-04-21';

export const WI_PSC_UTILITY_REPORTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WI',
  name: 'Wisconsin PSC Municipal Utility Annual Reports (Mayors & Village Presidents)',
  publisher: 'Public Service Commission of Wisconsin',
  url: WI_PSC_QUERY_URL,
  hosts: ['apps.psc.wi.gov'],
  form: 'html',
  cadence: 'monthly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://apps.psc.wi.gov/',
    sentence:
      'Public municipal utility annual reports filed with the Public Service Commission of Wisconsin; reader accepts only exact Mayor/Village President titles printed on or after the spring changeover floor.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    'Extracts Mayor, Village President, and Village Board President entries from Wisconsin PSC municipal utility reports printed on or after 2026-04-21, excluding sanitary districts, ambiguous commission titles, look-alike place collisions, and all contact PII.',
};

const MAX_HTML_BYTES = 5_000_000;
const MAX_REPORT_BYTES = 12_000_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** All 72 Wisconsin counties for strict county verification. */
const WI_COUNTIES: ReadonlySet<string> = new Set([
  'Adams',
  'Ashland',
  'Barron',
  'Bayfield',
  'Brown',
  'Buffalo',
  'Burnett',
  'Calumet',
  'Chippewa',
  'Clark',
  'Columbia',
  'Crawford',
  'Dane',
  'Dodge',
  'Door',
  'Douglas',
  'Dunn',
  'Eau Claire',
  'Florence',
  'Fond du Lac',
  'Forest',
  'Grant',
  'Green',
  'Green Lake',
  'Iowa',
  'Iron',
  'Jackson',
  'Jefferson',
  'Juneau',
  'Kenosha',
  'Kewaunee',
  'La Crosse',
  'Lafayette',
  'Langlade',
  'Lincoln',
  'Manitowoc',
  'Marathon',
  'Marinette',
  'Marquette',
  'Menominee',
  'Milwaukee',
  'Monroe',
  'Oconto',
  'Oneida',
  'Outagamie',
  'Ozaukee',
  'Pepin',
  'Pierce',
  'Polk',
  'Portage',
  'Price',
  'Racine',
  'Richland',
  'Rock',
  'Rusk',
  'Sauk',
  'Sawyer',
  'Shawano',
  'Sheboygan',
  'St. Croix',
  'Taylor',
  'Trempealeau',
  'Vernon',
  'Vilas',
  'Walworth',
  'Washburn',
  'Washington',
  'Waukesha',
  'Waupaca',
  'Waushara',
  'Winnebago',
  'Wood',
]);

const WI_COUNTY_BY_LOWER: ReadonlyMap<string, string> = new Map([
  ...[...WI_COUNTIES].map((c): readonly [string, string] => [c.toLowerCase(), c]),
  ['saint croix', 'St. Croix'],
  ['st croix', 'St. Croix'],
]);

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

// Inline PII patterns stripped immediately in memory before creating rows or quotes.
const INLINE_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const INLINE_PHONE_RE =
  /(?:\(\s*(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\s*\)|(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\b)/gu;
const INLINE_PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+[A-Za-z0-9-]*/giu;
const INLINE_STREET_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[A-Za-z0-9'.-]+\s+){0,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?/giu;

/** Strips all mailing addresses, PO boxes, phones, and emails in memory. */
export function stripWiPscInlinePii(text: string): string {
  return text
    .replace(INLINE_EMAIL_RE, ' ')
    .replace(INLINE_PHONE_RE, ' ')
    .replace(INLINE_PO_BOX_RE, ' ')
    .replace(INLINE_STREET_RE, ' ');
}

// --- Exact Place + Kind + County Join Guard ------------------------------------------------------

export type WiPlaceMatch = {
  readonly name: string;
  readonly kind: 'city' | 'village';
  readonly county: string;
  readonly canonicalKey: string;
};

const EXCLUDED_UTILITY_RE =
  /\b(?:sanitary\s+dist(?:rict)?|utility\s+dist(?:rict)?|sewerage\s+dist(?:rict)?|water\s+trust|town\s+of|township|cooperative|co-?op|corporation|corp\.?|inc\.?|llc|company|investor|private|joint\s+sewer|metropolitan\s+sewerage|county\s+water)\b/iu;

const UTILITY_SUFFIX_RE =
  /\s+(?:municipal\s+)?(?:(?:water|electric|sewer|wastewater|light)(?:\s*(?:and|&|\/)\s*(?:water|electric|sewer|wastewater|light))*\s+(?:utility|utilities|works|dept\.?|department|commission|system)|waterworks|municipal\s+utilit(?:y|ies)|public\s+utilit(?:y|ies)|utilit(?:y|ies))\s*$/iu;

function normalizeWiCounty(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '') return null;
  return WI_COUNTY_BY_LOWER.get(cleaned.toLowerCase()) ?? null;
}

function titleCaseWiPlace(raw: string): string {
  return words(raw)
    .split(' ')
    .filter((w) => w !== '')
    .map((word) => {
      if (/^st\.?$/iu.test(word)) return 'St.';
      const lower = word.toLowerCase();
      if (lower === 'du' || lower === 'de' || lower === 'la' || lower === 'of') return lower;
      return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
    })
    .join(' ');
}

/**
 * Normalizes a Wisconsin PSC utility name + county into an exact `(name, kind, county)` municipal
 * join key.
 *
 * - Distinguishes look-alike places (for example `Genoa` vs `Genoa City` — never strips `City`
 *   when `City` is part of the place name itself).
 * - Distinguishes `city` vs `village`, rejects `town` and sanitary districts, and requires a
 *   verified Wisconsin county.
 */
export function normalizeWiPlaceMatch(
  utilityName: string,
  county: string | null,
  hintKind?: 'city' | 'village' | null,
): WiPlaceMatch | null {
  const verifiedCounty = normalizeWiCounty(county);
  if (verifiedCounty === null) return null;

  const raw = words(utilityName);
  if (raw === '' || EXCLUDED_UTILITY_RE.test(raw)) return null;

  // Strip trailing utility descriptors iteratively (e.g. "Village of Genoa City Municipal Water Utility" -> "Village of Genoa City")
  let stripped = raw;
  for (let i = 0; i < 3; i += 1) {
    const next = stripped.replace(UTILITY_SUFFIX_RE, '').trim();
    if (next === stripped) break;
    stripped = next;
  }

  let kind: 'city' | 'village' | null = null;
  let placePart = stripped;

  const prefixMatch = /^(City|Village)\s+of\s+(.+)$/iu.exec(stripped);
  if (prefixMatch?.[1] !== undefined && prefixMatch[2] !== undefined) {
    kind = prefixMatch[1].toLowerCase() === 'city' ? 'city' : 'village';
    placePart = words(prefixMatch[2]);
  } else {
    const parenMatch = /^(.+?)\s*\((City|Village)\)$/iu.exec(stripped);
    if (parenMatch?.[1] !== undefined && parenMatch[2] !== undefined) {
      kind = parenMatch[2].toLowerCase() === 'city' ? 'city' : 'village';
      placePart = words(parenMatch[1]);
    } else if (hintKind === 'city' || hintKind === 'village') {
      kind = hintKind;
    }
  }

  // Require an unambiguous municipal kind (`city` or `village`) so a town or look-alike never misjoins.
  if (kind === null) return null;
  if (placePart === '' || /^(?:city|village|town|municipal|public)$/iu.test(placePart)) return null;

  const name = titleCaseWiPlace(placePart);
  const canonicalKey = `wi|${verifiedCounty.toLowerCase()}|${kind}|${name.toLowerCase()}`;
  return { name, kind, county: verifiedCounty, canonicalKey };
}

// --- Index Parser (HTML or CSV) ------------------------------------------------------------------

export type WiPscUtilityIndexEntry = {
  readonly utilityId: string | null;
  readonly utilityName: string;
  readonly county: string | null;
  readonly reportYear: number | null;
  readonly printedDate: string | null;
  readonly reportUrl: string;
};

function parseIsoOrUsDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(raw);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const mdy = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(raw);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const named = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/u.exec(raw);
  if (named?.[1] !== undefined && named[2] !== undefined && named[3] !== undefined) {
    const m = MONTHS[named[1].toLowerCase()];
    if (m !== undefined) {
      return `${named[3]}-${m}-${named[2].padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Parses a Wisconsin PSC WEGS utility index response (either HTML table or CSV export) into
 * municipal utility entries, excluding sanitary districts and private utilities.
 */
export function parseWiPscUtilityIndex(
  htmlOrCsv: string,
  baseUrl = WI_PSC_QUERY_URL,
): readonly WiPscUtilityIndexEntry[] {
  const trimmed = htmlOrCsv.trim();
  if (trimmed === '') return [];

  const entries: WiPscUtilityIndexEntry[] = [];
  const seenUrls = new Set<string>();

  if (/<(?:html|table|tr|a)\b/iu.test(trimmed)) {
    const $ = load(trimmed);
    $('tr').each((_, tr) => {
      const link = $(tr).find('a[href]').first();
      const href = link.attr('href')?.trim();
      if (!href || /^(?:javascript|mailto):/iu.test(href)) return;
      let resolved: string;
      try {
        resolved = new URL(href, baseUrl).toString();
      } catch {
        return;
      }
      if (seenUrls.has(resolved)) return;

      const cells = $(tr)
        .children('td')
        .toArray()
        .map((c) => words($(c).text()));
      if (cells.length === 0) return;

      const utilityName =
        words(link.text()) ||
        cells.find((c) => /\b(?:utility|water|electric|city\s+of|village\s+of)\b/iu.test(c)) ||
        '';
      if (utilityName === '' || EXCLUDED_UTILITY_RE.test(utilityName)) return;

      const county =
        cells.map((c) => normalizeWiCounty(c)).find((c): c is string => c !== null) ?? null;
      const printedDate =
        cells.map((c) => parseIsoOrUsDate(c)).find((d): d is string => d !== null) ?? null;
      const yearCell = cells.find((c) => /^20\d{2}$/u.test(c));
      const idCell = cells.find((c) => /^\d{3,6}$/u.test(c)) ?? null;

      seenUrls.add(resolved);
      entries.push({
        utilityId: idCell,
        utilityName,
        county,
        reportYear: yearCell !== undefined ? Number(yearCell) : null,
        printedDate,
        reportUrl: resolved,
      });
    });
    return entries;
  }

  // CSV format
  let records: string[][];
  try {
    records = parseCsv(trimmed, {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
    });
  } catch {
    return [];
  }
  const [headerRow, ...dataRows] = records;
  if (!headerRow || headerRow.length < 2) return [];
  const headers = headerRow.map((h) => words(h).toLowerCase());
  const idxName = headers.findIndex((h) => /(?:utility\s*name|^name$|municipality)/u.test(h));
  const idxCounty = headers.findIndex((h) => /county/u.test(h));
  const idxUrl = headers.findIndex((h) => /url|link|report/u.test(h));
  const idxDate = headers.findIndex((h) => /print|filed|date/u.test(h));
  const idxYear = headers.findIndex((h) => /year/u.test(h));
  const idxId = headers.findIndex((h) => /^(?:psc\s*)?id$|utility\s*id/u.test(h));

  if (idxName < 0 || idxUrl < 0) return [];

  for (const row of dataRows) {
    const utilityName = words(row[idxName] ?? '');
    const rawUrl = words(row[idxUrl] ?? '');
    if (utilityName === '' || rawUrl === '' || EXCLUDED_UTILITY_RE.test(utilityName)) continue;

    let resolved: string;
    try {
      resolved = new URL(rawUrl, baseUrl).toString();
    } catch {
      continue;
    }
    if (seenUrls.has(resolved)) continue;
    seenUrls.add(resolved);

    const county = idxCounty >= 0 ? normalizeWiCounty(row[idxCounty]) : null;
    const printedDate = idxDate >= 0 ? parseIsoOrUsDate(row[idxDate]) : null;
    const rawYear = idxYear >= 0 ? words(row[idxYear] ?? '') : '';
    const utilityId = idxId >= 0 ? words(row[idxId] ?? '') || null : null;

    entries.push({
      utilityId,
      utilityName,
      county,
      reportYear: /^20\d{2}$/u.test(rawYear) ? Number(rawYear) : null,
      printedDate,
      reportUrl: resolved,
    });
  }

  return entries;
}

// --- Report Parser (Strict Title Guard & Print-Date Guard) ---------------------------------------

export type WiPscExactExecutiveTitle = 'Mayor' | 'Village President' | 'Village Board President';

const REJECTED_TITLE_CUE_RE =
  /\b(?:commission\s+president|utility\s+president|utilities\s+committee|committee\s+chair|chairman|chairperson|chair|clerk|treasurer|manager|superintendent|director|administrator|engineer|attorney|secretary|alder(?:man|woman|person)|trustee|commissioner|deputy|assistant|interim|acting)\b/iu;

/**
 * Strict Wisconsin PSC title guard:
 * Accepts ONLY exact normalized titles `Mayor`, `Village President`, or `Village Board President`.
 * Rejects ambiguous `President`, `Chairman`, `Chairperson`, `Commission President`,
 * `Utilities Committee Chairperson`, `Clerk`, `Manager`, `Superintendent`, etc.
 */
export function normalizeWiPscExecutiveTitle(rawTitle: string): WiPscExactExecutiveTitle | null {
  const cleaned = words(rawTitle)
    .replace(/^[:\-–—.,\s]+|[:\-–—.,\s]+$/gu, '')
    .trim();
  if (cleaned === '' || REJECTED_TITLE_CUE_RE.test(cleaned)) return null;

  if (/^(?:city\s+)?mayor$/iu.test(cleaned)) {
    return 'Mayor';
  }
  if (/^village\s+board\s+president$/iu.test(cleaned)) {
    return 'Village Board President';
  }
  if (
    /^(?:village\s+president|president\s+of\s+(?:the\s+)?village|village\s+pres\.?)$/iu.test(
      cleaned,
    )
  ) {
    return 'Village President';
  }
  return null;
}

export type WiPscReportMeta = {
  readonly utilityName: string;
  readonly county: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly printedDate?: string | null;
  readonly changeoverFloor?: string;
};

export type ParseWiPscReportResult = {
  readonly row: DirectoryRow | null;
  readonly printedDate: string | null;
  readonly rejectedReason: string | null;
};

function extractReportText(textOrHtml: string): string {
  if (/<(?:html|body|table|tr|td|div|p)\b/iu.test(textOrHtml)) {
    const spaced = textOrHtml.replace(/(<br\s*\/?>|<\/(?:tr|p|div|li|h[1-6])>)/giu, '$1\n');
    const $ = load(spaced);
    $('script, style, noscript').remove();
    return $.root().text();
  }
  return textOrHtml;
}

function extractPrintedDateFromReport(text: string, fallback?: string | null): string | null {
  const dateLabelMatch =
    /\b(?:date\s+printed|printed(?:\s+on|\s+date)?|report\s+(?:printed|filed|submitted)(?:\s+date)?|filing\s+date|filed\s+on)\s*[:–—-]?\s*([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2})\b/iu.exec(
      text,
    );
  const parsed = parseIsoOrUsDate(dateLabelMatch?.[1]);
  if (parsed !== null) return parsed;
  return parseIsoOrUsDate(fallback);
}

function extractHeadOfCommissionFields(
  rawText: string,
): { readonly name: string; readonly title: string } | null {
  const anchorRe = /president,\s*chairman,\s*or\s+head\s+of\s+utility\s+commission/iu;
  const anchor = anchorRe.exec(rawText);
  if (anchor === null) return null;

  // Read strictly within the section block following the heading (up to the next numbered section or 550 chars).
  const afterAnchor = rawText.slice(
    anchor.index + anchor[0].length,
    anchor.index + anchor[0].length + 600,
  );
  const sectionSlice =
    afterAnchor.split(
      /\b(?:utility\s+manager|superintendent\s+or\s+general\s+manager|person\s+to\s+contact|clerk\s+or\s+secretary|verification|oath|schedule\s+[a-z0-9-]+)\b/iu,
    )[0] ?? afterAnchor;

  const cleanLines = sectionSlice
    .split(/\r?\n/u)
    .map((l) => words(stripWiPscInlinePii(l)))
    .filter((l) => l !== '');

  let name: string | null = null;
  let title: string | null = null;

  for (const line of cleanLines) {
    const nameMatch = /^(?:full\s+)?name\s*[:–—-]\s*(.+)$/iu.exec(line);
    if (nameMatch?.[1] !== undefined && name === null) {
      // If "Name: Jane Doe   Title: Mayor" sits on the same line, split cleanly.
      const splitTitle = /^(.+?)\s+title\s*[:–—-]\s*(.+)$/iu.exec(nameMatch[1]);
      if (splitTitle?.[1] !== undefined && splitTitle[2] !== undefined) {
        name = words(splitTitle[1]);
        title = words(splitTitle[2]);
        break;
      }
      name = words(nameMatch[1]);
      continue;
    }

    const titleMatch = /^(?:official\s+)?title\s*[:–—-]\s*(.+)$/iu.exec(line);
    if (titleMatch?.[1] !== undefined && title === null) {
      title = words(titleMatch[1]);
      continue;
    }
  }

  // Fallback for tabular single-line format: "<Name> | <Title>" right under the section header.
  if (name === null || title === null) {
    const pipeMatch =
      /^([A-Z][A-Za-z'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’-]+){1,2})\s*[|–—-]\s*([A-Za-z][A-Za-z\s-]{2,45})$/u.exec(
        cleanLines[0] ?? '',
      );
    if (pipeMatch?.[1] !== undefined && pipeMatch[2] !== undefined) {
      name = words(pipeMatch[1]);
      title = words(pipeMatch[2]);
    }
  }

  if (name === null || title === null) return null;
  return { name, title };
}

/**
 * Parses one Wisconsin PSC municipal utility annual report (HTML or extracted PDF text).
 * Enforces:
 * - Print/filing date on or after `changeoverFloor` (`2026-04-21` default)
 * - Exact title guard (`Mayor`, `Village President`, `Village Board President`)
 * - Exact place + kind + county join guard (with title/kind agreement)
 * - Immediate in-memory PII stripping
 */
export function parseWiPscUtilityReport(
  textOrHtml: string,
  meta: WiPscReportMeta,
): ParseWiPscReportResult {
  const floor = meta.changeoverFloor ?? WI_SPRING_CHANGEOVER_FLOOR;
  const plainText = extractReportText(textOrHtml);

  const printedDate = extractPrintedDateFromReport(plainText, meta.printedDate);
  if (printedDate === null || !ISO_DATE_RE.test(printedDate) || printedDate < floor) {
    return { row: null, printedDate, rejectedReason: 'before_changeover_floor_or_undated' };
  }

  // Strip PII immediately before any name extraction or quote creation.
  const fields = extractHeadOfCommissionFields(plainText);
  if (fields === null) {
    return { row: null, printedDate, rejectedReason: 'missing_commission_head_section' };
  }

  const officeTitle = normalizeWiPscExecutiveTitle(fields.title);
  if (officeTitle === null) {
    return { row: null, printedDate, rejectedReason: 'rejected_title' };
  }

  const expectedKind: 'city' | 'village' = officeTitle === 'Mayor' ? 'city' : 'village';

  // Detect county from meta or from report text if meta.county is null.
  let county = meta.county;
  if (county === null) {
    const countyInReport = /\bCounty\s*[:–—-]\s*([A-Za-z.]+(?:\s+[A-Za-z]+){0,2})\b/iu.exec(
      plainText,
    );
    county = normalizeWiCounty(countyInReport?.[1]);
  }

  const place = normalizeWiPlaceMatch(meta.utilityName, county, expectedKind);
  if (place === null) {
    return { row: null, printedDate, rejectedReason: 'invalid_or_excluded_place' };
  }

  // Title/kind consistency check: never seat a Mayor on a Village or a Village President on a City.
  if (place.kind !== expectedKind) {
    return { row: null, printedDate, rejectedReason: 'title_kind_mismatch' };
  }

  const sanitizedName = words(stripWiPscInlinePii(fields.name))
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/^[,;:\-–—\s]+|[,;:\-–—\s]+$/gu, '')
    .trim();
  const holder = holderName(sanitizedName);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(sanitizedName, holder)
  ) {
    return { row: null, printedDate, rejectedReason: 'invalid_person_name' };
  }

  const row = directoryRow({
    directory: WI_PSC_UTILITY_REPORTS.key,
    unit: {
      state: 'WI',
      name: place.name,
      kind: place.kind,
      county: place.county,
    },
    officeTitle,
    holder,
    selection: 'elected',
    sourceUrl: meta.sourceUrl,
    quote: `${place.name} (${place.kind}, ${place.county} County) | ${officeTitle} | ${holder.full} | PSC report printed ${printedDate}`,
    readOn: meta.readOn,
    asOf: printedDate,
  });

  const cleaned = cleanRows([row]);
  const kept = cleaned.rows[0] ?? null;
  return {
    row: kept,
    printedDate,
    rejectedReason: kept === null ? 'contact_data_detected' : null,
  };
}

export type ReadWiPscUtilityReportsOptions = {
  readonly indexUrl?: string;
  readonly entries?: readonly WiPscUtilityIndexEntry[];
  readonly changeoverFloor?: string;
  readonly maxReports?: number;
};

/**
 * Fetches Wisconsin PSC utility report index and individual municipal utility reports, returning
 * verified `Mayor`, `Village President`, and `Village Board President` rows printed on or after
 * `WI_SPRING_CHANGEOVER_FLOOR`.
 */
export async function readWiPscUtilityReports(
  ctx: RunContext,
  opts: ReadWiPscUtilityReportsOptions = {},
): Promise<DirectoryRead> {
  const directory = WI_PSC_UTILITY_REPORTS.key;
  const changeoverFloor = opts.changeoverFloor ?? WI_SPRING_CHANGEOVER_FLOOR;
  const maxReports = Math.max(1, opts.maxReports ?? 500);

  let entries = opts.entries;
  let documents = 0;

  if (entries === undefined) {
    const indexUrl = opts.indexUrl ?? WI_PSC_QUERY_URL;
    const indexRes = await fetchBody(ctx, indexUrl, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'WI',
    });
    if (indexRes.kind !== 'ok') {
      return readFailure(directory, indexRes);
    }
    documents += 1;
    const indexBody = Buffer.from(indexRes.bytes).toString('utf8');
    entries = parseWiPscUtilityIndex(indexBody, indexRes.finalUrl);
  }

  const deduped = new Map<string, DirectoryRow>();
  const refused: string[] = [];
  const failed: string[] = [];
  let droppedContact = 0;
  let unread = 0;

  for (const entry of entries.slice(0, maxReports)) {
    // Skip pre-changeover entries early if the index already states an older print date.
    if (entry.printedDate !== null && entry.printedDate < changeoverFloor) {
      unread += 1;
      continue;
    }

    const reportRes = await fetchBody(ctx, entry.reportUrl, {
      class: 'adapter',
      maxBytes: MAX_REPORT_BYTES,
      state: 'WI',
    });
    if (reportRes.kind !== 'ok') {
      if (reportRes.kind === 'deferred' && documents === 0)
        return readFailure(directory, reportRes);
      if (reportRes.kind === 'refused') refused.push(entry.reportUrl);
      else failed.push(entry.reportUrl);
      continue;
    }
    documents += 1;

    let reportContent: string;
    const head = Buffer.from(reportRes.bytes.subarray(0, 8)).toString('ascii');
    if (isPdfUrl(reportRes.finalUrl) || head.startsWith('%PDF-')) {
      try {
        const extracted = await extractPdfText(reportRes.bytes, reportRes.finalUrl);
        reportContent = extracted.text;
      } catch {
        unread += 1;
        continue;
      }
    } else {
      reportContent = Buffer.from(reportRes.bytes).toString('utf8');
    }

    const parsed = parseWiPscUtilityReport(reportContent, {
      utilityName: entry.utilityName,
      county: entry.county,
      sourceUrl: reportRes.finalUrl,
      readOn: ctx.today,
      printedDate: entry.printedDate,
      changeoverFloor,
    });

    if (parsed.row === null) {
      if (parsed.rejectedReason === 'contact_data_detected') droppedContact += 1;
      else unread += 1;
      continue;
    }

    const key = [
      parsed.row.unit.kind ?? '',
      parsed.row.unit.name.toLowerCase(),
      (parsed.row.unit.county ?? '').toLowerCase(),
      (parsed.row.officeTitle ?? '').toLowerCase(),
    ].join('|');
    const prev = deduped.get(key);
    if (prev === undefined || (parsed.row.asOf ?? '') > (prev.asOf ?? '')) {
      deduped.set(key, parsed.row);
    }
  }

  if (documents === 0 && entries.length > 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: refused[0] ?? WI_PSC_QUERY_URL, status: null };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? WI_PSC_QUERY_URL };
  }

  const cleaned = cleanRows([...deduped.values()]);
  droppedContact += cleaned.droppedContact;

  const sorted = [...cleaned.rows].sort(
    (a, b) =>
      (a.unit.county ?? '').localeCompare(b.unit.county ?? '') ||
      a.unit.name.localeCompare(b.unit.name) ||
      (a.officeTitle ?? '').localeCompare(b.officeTitle ?? ''),
  );

  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}

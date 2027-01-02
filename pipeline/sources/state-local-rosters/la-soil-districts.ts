// Elected supervisors of Louisiana's 44 Soil and Water Conservation Districts from the
// meeting minutes of the Louisiana State Soil and Water Conservation Commission
// (`wwwcfprd.doa.louisiana.gov/boardsAndCommissions/viewMeetingMinutes.cfm?board=529`).
//
// Statutory model (La. R.S. 3:1205–3:1207):
// - Each of the 44 districts has five supervisors: THREE elected (R.S. 3:1206) and TWO
//   appointed by the State Commission (R.S. 3:1205). Appointed-seat supervisors must NEVER
//   stand as elected.
// - One of the three elected seats comes up on July 1 each year for a 3-year term ending
//   June 30 three years later. When unopposed, the State Commission declares the nominee
//   elected in one yearly June table.
// - Trap: the yearly June commission table prints the OLD expiring end year (e.g. 2024 in the
//   June 2024 minutes), so add 3 years to obtain the new term end (`(oldYear + 3)-06-30`).
// - Later resignations and appointments to fill an unexpired elected seat are replayed in strict
//   chronological meeting-date order so replacements hold the elected seat's remaining term.
import { load } from 'cheerio';
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['la-soil-districts'] as const;

export const LA_SOIL_MINUTES_URL =
  'https://wwwcfprd.doa.louisiana.gov/boardsAndCommissions/viewMeetingMinutes.cfm?board=529';

export const LA_SOIL_DISTRICTS_SOURCE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'LA',
  name: 'Louisiana State Soil and Water Conservation Commission Minutes',
  publisher: 'Louisiana Division of Administration / State Soil and Water Conservation Commission',
  url: LA_SOIL_MINUTES_URL,
  hosts: ['wwwcfprd.doa.louisiana.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-28',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'termEnd', 'selection'],
  notes:
    'Reads the yearly June 2024, 2025, and 2026 elected-supervisor tables from State Soil and Water Conservation Commission minutes and replays later resignations and appointments to elected seats in chronological order. Excludes all commission-appointed seats (R.S. 3:1205).',
};

export type LaSoilDistrictMeta = {
  readonly canonicalName: string;
  readonly shortName: string;
  readonly primaryParish: string;
  readonly fipsCounty: string;
};

/** All 44 statutory Louisiana Soil and Water Conservation Districts. */
export const LA_SOIL_DISTRICTS: readonly LaSoilDistrictMeta[] = Object.freeze([
  {
    canonicalName: 'Acadia Soil and Water Conservation District',
    shortName: 'Acadia',
    primaryParish: 'Acadia',
    fipsCounty: '001',
  },
  {
    canonicalName: 'Allen Soil and Water Conservation District',
    shortName: 'Allen',
    primaryParish: 'Allen',
    fipsCounty: '003',
  },
  {
    canonicalName: 'Avoyelles Soil and Water Conservation District',
    shortName: 'Avoyelles',
    primaryParish: 'Avoyelles',
    fipsCounty: '009',
  },
  {
    canonicalName: 'Bodcau Soil and Water Conservation District',
    shortName: 'Bodcau',
    primaryParish: 'Bossier',
    fipsCounty: '015',
  },
  {
    canonicalName: 'Boeuf River Soil and Water Conservation District',
    shortName: 'Boeuf River',
    primaryParish: 'Richland',
    fipsCounty: '083',
  },
  {
    canonicalName: 'Bogue Chitto-Pearl River Soil and Water Conservation District',
    shortName: 'Bogue Chitto-Pearl River',
    primaryParish: 'Washington',
    fipsCounty: '117',
  },
  {
    canonicalName: 'Caddo Soil and Water Conservation District',
    shortName: 'Caddo',
    primaryParish: 'Caddo',
    fipsCounty: '017',
  },
  {
    canonicalName: 'Calcasieu Soil and Water Conservation District',
    shortName: 'Calcasieu',
    primaryParish: 'Beauregard',
    fipsCounty: '011',
  },
  {
    canonicalName: 'Capital Soil and Water Conservation District',
    shortName: 'Capital',
    primaryParish: 'East Baton Rouge',
    fipsCounty: '033',
  },
  {
    canonicalName: 'Catahoula Soil and Water Conservation District',
    shortName: 'Catahoula',
    primaryParish: 'Catahoula',
    fipsCounty: '025',
  },
  {
    canonicalName: 'Crescent Soil and Water Conservation District',
    shortName: 'Crescent',
    primaryParish: 'St. Charles',
    fipsCounty: '089',
  },
  {
    canonicalName: "D'Arbonne Soil and Water Conservation District",
    shortName: "D'Arbonne",
    primaryParish: 'Union',
    fipsCounty: '111',
  },
  {
    canonicalName: 'De Soto Soil and Water Conservation District',
    shortName: 'De Soto',
    primaryParish: 'De Soto',
    fipsCounty: '031',
  },
  {
    canonicalName: 'Dorcheat Soil and Water Conservation District',
    shortName: 'Dorcheat',
    primaryParish: 'Webster',
    fipsCounty: '119',
  },
  {
    canonicalName: 'Dugdemona Soil and Water Conservation District',
    shortName: 'Dugdemona',
    primaryParish: 'Winn',
    fipsCounty: '127',
  },
  {
    canonicalName: 'East Carroll Soil and Water Conservation District',
    shortName: 'East Carroll',
    primaryParish: 'East Carroll',
    fipsCounty: '035',
  },
  {
    canonicalName: 'Evangeline Soil and Water Conservation District',
    shortName: 'Evangeline',
    primaryParish: 'Evangeline',
    fipsCounty: '039',
  },
  {
    canonicalName: 'Feliciana Soil and Water Conservation District',
    shortName: 'Feliciana',
    primaryParish: 'East Feliciana',
    fipsCounty: '037',
  },
  {
    canonicalName: 'Grant Soil and Water Conservation District',
    shortName: 'Grant',
    primaryParish: 'Grant',
    fipsCounty: '043',
  },
  {
    canonicalName: 'Gulf Coast Soil and Water Conservation District',
    shortName: 'Gulf Coast',
    primaryParish: 'Calcasieu',
    fipsCounty: '019',
  },
  {
    canonicalName: 'Iberia Soil and Water Conservation District',
    shortName: 'Iberia',
    primaryParish: 'Iberia',
    fipsCounty: '045',
  },
  {
    canonicalName: 'Jefferson Davis Soil and Water Conservation District',
    shortName: 'Jefferson Davis',
    primaryParish: 'Jefferson Davis',
    fipsCounty: '053',
  },
  {
    canonicalName: 'Lafayette Soil and Water Conservation District',
    shortName: 'Lafayette',
    primaryParish: 'Lafayette',
    fipsCounty: '055',
  },
  {
    canonicalName: 'Lafourche-Terrebonne Soil and Water Conservation District',
    shortName: 'Lafourche-Terrebonne',
    primaryParish: 'Lafourche',
    fipsCounty: '057',
  },
  {
    canonicalName: 'La Salle Soil and Water Conservation District',
    shortName: 'La Salle',
    primaryParish: 'La Salle',
    fipsCounty: '059',
  },
  {
    canonicalName: 'Lower Delta Soil and Water Conservation District',
    shortName: 'Lower Delta',
    primaryParish: 'Iberville',
    fipsCounty: '047',
  },
  {
    canonicalName: 'Madison Soil and Water Conservation District',
    shortName: 'Madison',
    primaryParish: 'Madison',
    fipsCounty: '065',
  },
  {
    canonicalName: 'Morehouse Soil and Water Conservation District',
    shortName: 'Morehouse',
    primaryParish: 'Morehouse',
    fipsCounty: '067',
  },
  {
    canonicalName: 'Natchitoches Soil and Water Conservation District',
    shortName: 'Natchitoches',
    primaryParish: 'Natchitoches',
    fipsCounty: '069',
  },
  {
    canonicalName: 'New River Soil and Water Conservation District',
    shortName: 'New River',
    primaryParish: 'Ascension',
    fipsCounty: '005',
  },
  {
    canonicalName: 'Northeast Soil and Water Conservation District',
    shortName: 'Northeast',
    primaryParish: 'Franklin',
    fipsCounty: '041',
  },
  {
    canonicalName: 'Plaquemines Soil and Water Conservation District',
    shortName: 'Plaquemines',
    primaryParish: 'Plaquemines',
    fipsCounty: '075',
  },
  {
    canonicalName: 'Rapides Soil and Water Conservation District',
    shortName: 'Rapides',
    primaryParish: 'Rapides',
    fipsCounty: '079',
  },
  {
    canonicalName: 'Red River Soil and Water Conservation District',
    shortName: 'Red River',
    primaryParish: 'Red River',
    fipsCounty: '081',
  },
  {
    canonicalName: 'Sabine Soil and Water Conservation District',
    shortName: 'Sabine',
    primaryParish: 'Sabine',
    fipsCounty: '085',
  },
  {
    canonicalName: 'Saline Soil and Water Conservation District',
    shortName: 'Saline',
    primaryParish: 'Bienville',
    fipsCounty: '013',
  },
  {
    canonicalName: 'St. Landry Soil and Water Conservation District',
    shortName: 'St. Landry',
    primaryParish: 'St. Landry',
    fipsCounty: '097',
  },
  {
    canonicalName: 'St. Martin Soil and Water Conservation District',
    shortName: 'St. Martin',
    primaryParish: 'St. Martin',
    fipsCounty: '099',
  },
  {
    canonicalName: 'St. Mary Soil and Water Conservation District',
    shortName: 'St. Mary',
    primaryParish: 'St. Mary',
    fipsCounty: '101',
  },
  {
    canonicalName: 'Tangipahoa-St. Helena Soil and Water Conservation District',
    shortName: 'Tangipahoa-St. Helena',
    primaryParish: 'Tangipahoa',
    fipsCounty: '105',
  },
  {
    canonicalName: 'Tensas-Concordia Soil and Water Conservation District',
    shortName: 'Tensas-Concordia',
    primaryParish: 'Tensas',
    fipsCounty: '107',
  },
  {
    canonicalName: 'Upper Delta Soil and Water Conservation District',
    shortName: 'Upper Delta',
    primaryParish: 'Pointe Coupee',
    fipsCounty: '077',
  },
  {
    canonicalName: 'Vermilion Soil and Water Conservation District',
    shortName: 'Vermilion',
    primaryParish: 'Vermilion',
    fipsCounty: '113',
  },
  {
    canonicalName: 'West Carroll Soil and Water Conservation District',
    shortName: 'West Carroll',
    primaryParish: 'West Carroll',
    fipsCounty: '123',
  },
]);

const MAX_HTML_BYTES = 1_500_000;
const MAX_PDF_BYTES = 10_000_000;
const ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'wwwcfprd.doa.louisiana.gov',
  'doa.louisiana.gov',
]);
const IsoDateSchema = z.iso.date();

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unfilled|open|tbd|unknown|none|pending|interim|acting|deceased|resigned|expired|supervisor|district|commission|board|no\s+nominee|no\s+candidate)\b/iu;

function normalizeDistrictKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’`]/gu, '')
    .replace(/\bsoil\s*(?:and|&)\s*water\s+conservation\s+district\b/gu, '')
    .replace(/\bs\.?\s*&?\s*w\.?\s*c\.?\s*d\.?\b/gu, '')
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bst\./gu, 'st')
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

const DISTRICT_BY_KEY = new Map<string, LaSoilDistrictMeta>();
for (const d of LA_SOIL_DISTRICTS) {
  DISTRICT_BY_KEY.set(normalizeDistrictKey(d.shortName), d);
  DISTRICT_BY_KEY.set(normalizeDistrictKey(d.canonicalName), d);
  // Common spacing/hyphenation variants printed in LSWCC minutes.
  DISTRICT_BY_KEY.set(normalizeDistrictKey(d.shortName.replaceAll(' ', '')), d);
  DISTRICT_BY_KEY.set(normalizeDistrictKey(d.shortName.replaceAll('-', ' ')), d);
}

/** Resolves a printed district label (e.g. `DeSoto SWCD`, `D'Arbonne`) to its canonical metadata. */
export function resolveLaSoilDistrict(raw: string): LaSoilDistrictMeta | null {
  const key = normalizeDistrictKey(raw);
  if (key === '') return null;
  return DISTRICT_BY_KEY.get(key) ?? null;
}

export type LaSoilMinutesLink = {
  readonly meetingDate: string;
  readonly url: string;
  readonly label: string;
};

const MONTH_MAP: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

function parseDateFromText(raw: string): string | null {
  const cleaned = words(raw);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(cleaned);
  if (iso?.[1] && iso[2] && iso[3]) {
    const d = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return IsoDateSchema.safeParse(d).success ? d : null;
  }
  const us = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(cleaned);
  if (us?.[1] && us[2] && us[3]) {
    const d = `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(d).success ? d : null;
  }
  const named =
    /\b(January|Jan\.?|February|Feb\.?|March|Mar\.?|April|Apr\.?|May|June|Jun\.?|July|Jul\.?|August|Aug\.?|September|Sept?\.?|October|Oct\.?|November|Nov\.?|December|Dec\.?)\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (named?.[1] && named[2] && named[3]) {
    const mm = MONTH_MAP[named[1].replace(/\.$/u, '').toLowerCase()];
    if (mm !== undefined) {
      const d = `${named[3]}-${mm}-${named[2].padStart(2, '0')}`;
      return IsoDateSchema.safeParse(d).success ? d : null;
    }
  }
  return null;
}

/**
 * Discovers commission meeting minutes links on the Louisiana Boards & Commissions page
 * (`viewMeetingMinutes.cfm?board=529`) from `minDate` (default `2024-06-01`) forward, sorted in
 * ascending chronological order.
 */
export function findLaSoilMinutesLinks(
  html: string,
  pageUrl: string = LA_SOIL_MINUTES_URL,
  minDate = '2024-06-01',
): LaSoilMinutesLink[] {
  const $ = load(html);
  const found: LaSoilMinutesLink[] = [];
  const seenUrls = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '') return;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    if (!ALLOWED_HOSTS.has(resolved.hostname.toLowerCase())) return;
    const url = resolved.toString().replace(/^http:/u, 'https:');
    const linkText = words($(el).text());
    const rowText = words($(el).closest('tr').text());
    const isMinutesDoc =
      /\.pdf(?:$|[?#])/iu.test(resolved.pathname) ||
      /minutes|viewDocument|getDocument/iu.test(
        `${resolved.pathname} ${resolved.search} ${linkText}`,
      );
    if (!isMinutesDoc) return;
    const meetingDate =
      parseDateFromText(linkText) ??
      parseDateFromText(rowText) ??
      parseDateFromText(resolved.pathname);
    if (meetingDate === null || meetingDate < minDate) return;
    if (seenUrls.has(url)) return;
    seenUrls.add(url);
    found.push({ meetingDate, url, label: linkText || rowText || meetingDate });
  });

  found.sort((a, b) =>
    a.meetingDate < b.meetingDate
      ? -1
      : a.meetingDate > b.meetingDate
        ? 1
        : a.url < b.url
          ? -1
          : a.url > b.url
            ? 1
            : 0,
  );
  return found;
}

export type LaSoilMinutesEvent =
  | {
      readonly kind: 'elected';
      readonly meetingDate: string;
      readonly district: LaSoilDistrictMeta;
      readonly name: string;
      readonly termStart: string;
      readonly termEnd: string;
      readonly sourceUrl: string;
      readonly quote: string;
    }
  | {
      readonly kind: 'resignation';
      readonly meetingDate: string;
      readonly district: LaSoilDistrictMeta;
      readonly name: string;
      readonly sourceUrl: string;
      readonly quote: string;
    }
  | {
      readonly kind: 'appointed_to_elected';
      readonly meetingDate: string;
      readonly district: LaSoilDistrictMeta;
      readonly name: string;
      readonly replacingName: string | null;
      readonly termEnd: string | null;
      readonly sourceUrl: string;
      readonly quote: string;
    };

/**
 * Computes the new 3-year elected term end (`YYYY-06-30`) from a June commission table row.
 * The State Commission table prints the OLD expiring end year (e.g. `2024` in June 2024 minutes),
 * so whenever `printedEndYear <= meetingYear`, add 3 years (`printedEndYear + 3`).
 */
export function resolveLaSoilElectedTermEnd(meetingYear: number, printedEndYear: number): string {
  const endYear = printedEndYear <= meetingYear ? printedEndYear + 3 : printedEndYear;
  return `${String(endYear)}-06-30`;
}

function cleanSupervisorName(raw: string): string {
  return words(raw)
    .replace(/^(?:(?:Mr|Mrs|Ms|Miss|Dr|Hon)\.?\s+)+/iu, '')
    .replace(/^\*\s*/u, '')
    .replace(/^(?:(?:Mr|Mrs|Ms|Miss|Dr|Hon)\.?\s+)+/iu, '')
    .trim();
}

function isValidSupervisorName(raw: string): boolean {
  const cleaned = cleanSupervisorName(raw);
  if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) return false;
  const h = holderName(cleaned);
  if (h === null || h.first === null || h.last === null || hasUnsafeComma(cleaned, h)) {
    return false;
  }
  return true;
}

const DISTRICT_PREFIX_PATTERNS: readonly {
  readonly district: LaSoilDistrictMeta;
  readonly regex: RegExp;
}[] = (() => {
  const items: {
    readonly district: LaSoilDistrictMeta;
    readonly text: string;
    readonly regex: RegExp;
  }[] = [];
  const seen = new Set<string>();
  const add = (district: LaSoilDistrictMeta, label: string) => {
    const key = `${district.canonicalName}|${label.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    const escaped = label
      .replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
      .replace(/['’]/gu, "['’]?")
      .replace(/\s+/gu, '\\s+')
      .replace(/\\-/gu, '\\s*-\\s*');
    items.push({
      district,
      text: label,
      regex: new RegExp(
        `^${escaped}(?:\\s+(?:SWCD|S&WCD|Soil\\s*(?:and|&)\\s*Water\\s+Conservation\\s+District))?(?=\\s|$)`,
        'iu',
      ),
    });
  };
  for (const d of LA_SOIL_DISTRICTS) {
    add(d, d.canonicalName);
    add(d, d.shortName);
    add(d, d.shortName.replaceAll(' ', ''));
    add(d, d.shortName.replaceAll('-', ' '));
    if (d.shortName.startsWith('St. ')) {
      add(d, d.shortName.replace(/^St\.\s+/u, 'St '));
      add(d, d.shortName.replace(/^St\.\s+/u, 'Saint '));
    }
    if (d.primaryParish.toLowerCase() !== d.shortName.toLowerCase()) {
      add(d, d.primaryParish);
    }
  }
  return items.sort((a, b) => b.text.length - a.text.length);
})();

function matchLeadingDistrict(
  line: string,
): { readonly district: LaSoilDistrictMeta; readonly rest: string } | null {
  for (const item of DISTRICT_PREFIX_PATTERNS) {
    const m = item.regex.exec(line);
    if (m !== null) {
      return { district: item.district, rest: line.slice(m[0].length).trim() };
    }
  }
  return null;
}

const TRAILING_DATE_RE =
  /^(.*?)\s+((?:0?6\/30\/|June\s+30,?\s*)?20\d{2}|20\d{2}-06-30)(?:\s+(Elected|Appointed))?$/iu;

function parseEndYear(raw: string): number | null {
  const full = /\b(?:0?6\/30\/|June\s+30,?\s*)(20\d{2})\b/iu.exec(raw);
  if (full?.[1]) return Number(full[1]);
  const iso = /\b(20\d{2})-06-30\b/u.exec(raw);
  if (iso?.[1]) return Number(iso[1]);
  const bare = /\b(20\d{2})\b/u.exec(raw);
  return bare?.[1] ? Number(bare[1]) : null;
}

/**
 * Parses one LSWCC meeting minutes document (`meetingDate` + plain text) into chronological
 * supervisor events:
 * 1. Yearly June elected-supervisor tables (ignoring any appointed-seat section or rows).
 * 2. Resignations / deaths / removals of elected supervisors.
 * 3. Appointments explicitly filling an unexpired ELECTED supervisor seat (ignoring appointments
 *    to the two R.S. 3:1205 appointed seats).
 */
export function parseLaSoilMinutesEvents(
  meetingDate: string,
  text: string,
  sourceUrl: string = LA_SOIL_MINUTES_URL,
): LaSoilMinutesEvent[] {
  if (!IsoDateSchema.safeParse(meetingDate).success) return [];
  const meetingYear = Number(meetingDate.slice(0, 4));
  const meetingMonth = Number(meetingDate.slice(5, 7));
  const usesStarConvention = /(?:^|\s)\*[A-Za-z]/u.test(text);
  const events: LaSoilMinutesEvent[] = [];

  let section: 'none' | 'elected_table' | 'appointed_table' | 'resignations' = 'none';

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = words(rawLine);
    if (line === '') continue;

    // Track section headers so R.S. 3:1205 appointed supervisor tables are strictly excluded.
    if (
      /\bappointed\s+supervisors?\b/iu.test(line) &&
      !/\belected\s+(?:seat|position|supervisor|term)\b/iu.test(line) &&
      !/\bunexpired\s+elected\b/iu.test(line)
    ) {
      section = 'appointed_table';
      continue;
    }
    if (
      /\b(?:elected\s+supervisors?|unopposed\s+(?:nominees?|candidates?)|supervisor\s+elections?)\b/iu.test(
        line,
      ) &&
      !/\bappointed\s+supervisors?\b/iu.test(line)
    ) {
      section = 'elected_table';
      continue;
    }
    if (/\b(?:resignations?|vacancies|appointments?\s+to\s+fill)\b/iu.test(line)) {
      section = 'resignations';
    }

    // 1. Resignation / death / removal of an elected supervisor.
    const resignMatch =
      /^(.+?)\s+(?:SWCD|S&WCD|Soil\s*(?:and|&)\s*Water\s+Conservation\s+District)\s*[-:|–—]?\s*(?:resignation|death|removal)\s+of\s+(?:elected\s+supervisor\s+)?([A-Z][A-Za-z'. -]+?)(?:\s*\((?:elected|term[^)]*)\))?\s*$/iu.exec(
        line,
      ) ??
      /^(?:resignation|death|removal)\s+of\s+elected\s+supervisor\s+([A-Z][A-Za-z'. -]+?)\s*[,–—-]\s*(.+?)\s+(?:SWCD|S&WCD|Soil\s*(?:and|&)\s*Water\s+Conservation\s+District)/iu.exec(
        line,
      );
    if (resignMatch !== null) {
      const isNameFirst = /^(?:resignation|death|removal)/iu.test(line);
      const rawDistrict = isNameFirst ? (resignMatch[2] ?? '') : (resignMatch[1] ?? '');
      const rawName = isNameFirst ? (resignMatch[1] ?? '') : (resignMatch[2] ?? '');
      const district = resolveLaSoilDistrict(rawDistrict);
      if (
        district !== null &&
        !/\bappointed\s+(?:seat|position|supervisor)\b/iu.test(line) &&
        isValidSupervisorName(rawName)
      ) {
        events.push({
          kind: 'resignation',
          meetingDate,
          district,
          name: words(rawName),
          sourceUrl,
          quote: `LSWCC Minutes ${meetingDate} | ${line}`,
        });
        continue;
      }
    }

    // 2. Appointment explicitly filling an unexpired ELECTED supervisor seat.
    if (
      /\bappointed\b/iu.test(line) &&
      /\b(?:unexpired\s+elected|elected\s+(?:seat|position|term|supervisor))\b/iu.test(line)
    ) {
      const apptMatch =
        /^(.+?)\s+(?:SWCD|S&WCD|Soil\s*(?:and|&)\s*Water\s+Conservation\s+District)\s*[-:|–—]\s*([A-Z][A-Za-z'. -]+?)\s+appointed\s+to\s+(?:fill\s+(?:the\s+)?)?(?:unexpired\s+)?elected\s+(?:seat|term|position)(?:\s+of\s+([A-Z][A-Za-z'. -]+?))?(?:\s*(?:\(|through|ending|,)\s*([^)]+)\)?)?$/iu.exec(
          line,
        );
      if (apptMatch !== null) {
        const district = resolveLaSoilDistrict(apptMatch[1] ?? '');
        const appointee = words(apptMatch[2] ?? '');
        const replacingRaw = apptMatch[3] ? words(apptMatch[3]) : null;
        const endYear = apptMatch[4] ? parseEndYear(apptMatch[4]) : null;
        if (district !== null && isValidSupervisorName(appointee)) {
          events.push({
            kind: 'appointed_to_elected',
            meetingDate,
            district,
            name: appointee,
            replacingName:
              replacingRaw !== null && isValidSupervisorName(replacingRaw) ? replacingRaw : null,
            termEnd: endYear !== null ? `${String(endYear)}-06-30` : null,
            sourceUrl,
            quote: `LSWCC Minutes ${meetingDate} | ${line}`,
          });
          continue;
        }
      }
    }

    // Never read appointed-seat table rows as elected supervisors.
    if (section === 'appointed_table') continue;
    if (/\bappointed\b/iu.test(line) && !/\belected\b/iu.test(line)) continue;

    // 3. Yearly June elected-supervisor table rows:
    //    (a) Delimited rows: `<District> | <Name> | <Term End Date / Year> [| Elected]`
    //    (b) Pipeless live PDF rows: `<District/Parish> [Mr./Mrs./Ms.] *<Name> <06/30/YYYY>`
    if (section === 'elected_table' || meetingMonth === 6) {
      let matchedDistrict: LaSoilDistrictMeta | null = null;
      let matchedName: string | null = null;
      let printedEndYear: number | null = null;

      // (a) Live pipeless format with explicit star marker before elected supervisor name
      //     (e.g. `Acadia  Mr. *Jane Doe  06/30/2026` or `Acadia Mr. *Jane Doe 06/30/2026`).
      const leading = matchLeadingDistrict(line);
      if (leading !== null && !rawLine.includes('|')) {
        const trailing = TRAILING_DATE_RE.exec(leading.rest);
        if (trailing?.[1] !== undefined && trailing[2] !== undefined) {
          const mid = trailing[1].trim();
          const endToken = trailing[2];
          const statusToken = trailing[3] ?? '';
          const hasElectedStar = /(?:^|\s)\*[A-Za-z]/u.test(mid);
          if (
            !/\bappointed\b/iu.test(statusToken) &&
            (hasElectedStar ||
              /\belected\b/iu.test(statusToken) ||
              (!usesStarConvention && section === 'elected_table'))
          ) {
            const candidateName = cleanSupervisorName(mid);
            const yr = parseEndYear(endToken);
            if (yr !== null && isValidSupervisorName(candidateName)) {
              matchedDistrict = leading.district;
              matchedName = candidateName;
              printedEndYear = yr;
            }
          }
        }
      }

      // (b) Pipe-, tab-, or multi-space-delimited table rows.
      if (matchedDistrict === null) {
        const parts = rawLine
          .split(/\s*\|\s*|\t+|\s{2,}/u)
          .map((p) => words(p))
          .filter((p) => p !== '');
        if (parts.length >= 3) {
          const district = resolveLaSoilDistrict(parts[0] ?? '');
          const rawNamePart = parts[1] ?? '';
          const tail = parts.slice(2).join(' ');
          const yr = parseEndYear(tail);
          const candidateName = cleanSupervisorName(rawNamePart);
          if (
            district !== null &&
            yr !== null &&
            !/\bappointed\b/iu.test(tail) &&
            isValidSupervisorName(candidateName)
          ) {
            matchedDistrict = district;
            matchedName = candidateName;
            printedEndYear = yr;
          }
        }
      }

      if (matchedDistrict !== null && matchedName !== null && printedEndYear !== null) {
        const termEnd = resolveLaSoilElectedTermEnd(meetingYear, printedEndYear);
        const endYearNum = Number(termEnd.slice(0, 4));
        const termStart = `${String(endYearNum - 3)}-07-01`;
        events.push({
          kind: 'elected',
          meetingDate,
          district: matchedDistrict,
          name: matchedName,
          termStart,
          termEnd,
          sourceUrl,
          quote: `LSWCC Minutes ${meetingDate} | ${matchedDistrict.canonicalName} | ${matchedName} | term ${termStart} to ${termEnd}`,
        });
      }
    }
  }

  return events;
}

type SeatedSlot = {
  readonly district: LaSoilDistrictMeta;
  readonly name: string;
  readonly termStart: string | null;
  readonly termEnd: string;
  readonly selection: 'elected' | 'appointed';
  readonly sourceUrl: string;
  readonly quote: string;
  readonly updatedOn: string;
};

function nameNorm(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z]+/gu, ' ')
    .trim();
}

/**
 * Replays LSWCC minutes events in strict chronological order, maintaining at most 3 active
 * elected seats per district (one expiring June 30 each year across the 3-year cycle), and
 * emits schema-ready `DirectoryRow` records for all unexpired elected seats as of `readOn`.
 */
export function replayLaSoilDistrictEvents(
  events: readonly LaSoilMinutesEvent[],
  options: { readonly readOn: string },
): DirectoryRow[] {
  if (!IsoDateSchema.safeParse(options.readOn).success) return [];

  const sorted = [...events].sort((a, b) =>
    a.meetingDate < b.meetingDate ? -1 : a.meetingDate > b.meetingDate ? 1 : 0,
  );

  // Per district: map of termEnd -> seated slot (plus a vacated-slot queue for appointments).
  const byDistrict = new Map<string, Map<string, SeatedSlot>>();
  const vacatedByDistrict = new Map<
    string,
    { readonly name: string; readonly termEnd: string; readonly termStart: string | null }[]
  >();

  for (const ev of sorted) {
    const dKey = ev.district.canonicalName;
    let slots = byDistrict.get(dKey);
    if (slots === undefined) {
      slots = new Map<string, SeatedSlot>();
      byDistrict.set(dKey, slots);
    }

    if (ev.kind === 'elected') {
      // Retire any prior slot whose term ended before this new term starts, then seat the winner.
      for (const [endKey] of slots) {
        if (endKey < ev.termStart) slots.delete(endKey);
      }
      slots.set(ev.termEnd, {
        district: ev.district,
        name: ev.name,
        termStart: ev.termStart,
        termEnd: ev.termEnd,
        selection: 'elected',
        sourceUrl: ev.sourceUrl,
        quote: ev.quote,
        updatedOn: ev.meetingDate,
      });
    } else if (ev.kind === 'resignation') {
      const targetNorm = nameNorm(ev.name);
      for (const [endKey, slot] of slots) {
        if (nameNorm(slot.name) === targetNorm) {
          slots.delete(endKey);
          const vacated = vacatedByDistrict.get(dKey) ?? [];
          vacated.push({ name: slot.name, termEnd: slot.termEnd, termStart: slot.termStart });
          vacatedByDistrict.set(dKey, vacated);
          break;
        }
      }
    } else {
      // Appointment explicitly filling an unexpired elected seat.
      let targetEnd = ev.termEnd;
      let targetStart: string | null = null;
      const vacated = vacatedByDistrict.get(dKey) ?? [];
      if (ev.replacingName !== null) {
        const repNorm = nameNorm(ev.replacingName);
        // Check vacated slots first, then active slots (in case resignation & appointment occurred in same meeting).
        const vIdx = vacated.findIndex((v) => nameNorm(v.name) === repNorm);
        if (vIdx >= 0) {
          const hit = vacated[vIdx];
          if (hit !== undefined) {
            targetEnd ??= hit.termEnd;
            targetStart = hit.termStart;
            vacated.splice(vIdx, 1);
          }
        } else {
          for (const [endKey, slot] of slots) {
            if (nameNorm(slot.name) === repNorm) {
              targetEnd ??= slot.termEnd;
              targetStart = slot.termStart;
              slots.delete(endKey);
              break;
            }
          }
        }
      } else if (targetEnd !== null) {
        const vIdx = vacated.findIndex((v) => v.termEnd === targetEnd);
        if (vIdx >= 0) {
          targetStart = vacated[vIdx]?.termStart ?? null;
          vacated.splice(vIdx, 1);
        }
      } else if (vacated.length === 1) {
        const only = vacated.pop();
        if (only !== undefined) {
          targetEnd = only.termEnd;
          targetStart = only.termStart;
        }
      }

      if (targetEnd !== null) {
        slots.set(targetEnd, {
          district: ev.district,
          name: ev.name,
          termStart: targetStart ?? ev.meetingDate,
          termEnd: targetEnd,
          // Still an elected seat (filled by interim appointment until term end).
          selection: 'elected',
          sourceUrl: ev.sourceUrl,
          quote: ev.quote,
          updatedOn: ev.meetingDate,
        });
      }
    }
  }

  const rows: DirectoryRow[] = [];
  for (const slots of byDistrict.values()) {
    const active = [...slots.values()]
      .filter((slot) => !isTermEndBeyondReaderFloor(slot.termEnd, options.readOn))
      .sort((a, b) => (a.termEnd < b.termEnd ? -1 : a.termEnd > b.termEnd ? 1 : 0));
    // Never emit more than the 3 statutory elected seats for a district.
    if (active.length === 0 || active.length > 3) continue;
    for (const slot of active) {
      const holder = holderName(slot.name);
      if (holder === null || holder.first === null || holder.last === null) continue;
      rows.push(
        directoryRow({
          directory: LA_SOIL_DISTRICTS_SOURCE.key,
          unit: {
            state: 'LA',
            name: slot.district.canonicalName,
            kind: 'special_district',
            county: `${slot.district.primaryParish} Parish`,
          },
          officeTitle: `${slot.district.canonicalName} Supervisor`,
          bodyName: 'Board of Supervisors',
          holder,
          termStart: slot.termStart,
          termEnd: slot.termEnd,
          selection: slot.selection,
          sourceUrl: slot.sourceUrl,
          quote: slot.quote,
          readOn: options.readOn,
        }),
      );
    }
  }

  return rows;
}

/** Reads LSWCC meeting minutes from June 2024 onward and replays elected supervisor seats. */
export async function readLaSoilDistricts(
  ctx: RunContext,
  deps?: { readonly extractText?: (bytes: Uint8Array) => Promise<string> },
): Promise<DirectoryRead> {
  const directory = LA_SOIL_DISTRICTS_SOURCE.key;
  const index = await fetchBody(ctx, LA_SOIL_MINUTES_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'LA',
  });
  if (index.kind !== 'ok') return readFailure(directory, index);

  const html = new TextDecoder('utf-8').decode(index.bytes);
  const links = findLaSoilMinutesLinks(html, index.finalUrl);
  if (links.length === 0) {
    return { kind: 'not_found', directory, url: index.finalUrl };
  }

  const allEvents: LaSoilMinutesEvent[] = [];
  let docsRead = 0;
  for (const link of links) {
    const doc = await fetchBody(ctx, link.url, {
      class: 'adapter',
      maxBytes: MAX_PDF_BYTES,
      state: 'LA',
    });
    if (doc.kind !== 'ok') continue;
    let text: string;
    try {
      const isPdf =
        doc.bytes.length >= 5 &&
        doc.bytes[0] === 0x25 &&
        doc.bytes[1] === 0x50 &&
        doc.bytes[2] === 0x44 &&
        doc.bytes[3] === 0x46;
      const defaultExtract = async (bytes: Uint8Array): Promise<string> =>
        (await extractPdfText(bytes)).text;
      text = isPdf
        ? await (deps?.extractText ?? defaultExtract)(doc.bytes)
        : new TextDecoder('utf-8').decode(doc.bytes);
    } catch {
      continue;
    }
    docsRead += 1;
    allEvents.push(...parseLaSoilMinutesEvents(link.meetingDate, text, doc.finalUrl));
  }

  const replayed = replayLaSoilDistrictEvents(allEvents, { readOn: ctx.today });
  if (replayed.length === 0) {
    return { kind: 'format', directory, url: index.finalUrl };
  }
  const clean = cleanRows(replayed);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, docsRead, clean.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// Florida Division of Elections Official Notices of General Election seat register parser
// (`fl-special-district-notices`).
//
// Reads Florida's official county-by-county "Notice of General Election" PDFs published for
// even-year general elections:
// - Index page (links numbered 2026 PDFs and 2024 sub-page):
//   `https://dos.fl.gov/elections/for-voters/notices-of-general-election/`
// - 2024 fixed county URLs:
//   `https://electionfiles.floridados.gov/noticeofgeneralelection/2024_NGE_<CODE>_English.pdf`
//
// Each notice officially certifies which special district seats (Community Development Districts,
// Fire Control/Protection, Mosquito Control, Soil & Water Conservation, Stewardship, Special
// Dependent, Hospital, Port, Recreation, etc.) are filled by qualified electors rather than
// landowners, together with their seat/group/district numbers and election cycle.
//
// Combining 2024 and 2026 notices by `(county, district)` resolves voter-chosen seats across
// ~830 Florida special districts (~3,667 gross seats), deduplicating repeated seat numbers from
// unexpired-term elections and preferring "Amended" county notices over earlier editions.
// Emits seat-plan `DirectoryRow` records (`holder: null`, `selection: 'elected'`) with zero PII.
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractText } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-special-district-notices'] as const;

export const FL_NOTICES_INDEX_URL =
  'https://dos.fl.gov/elections/for-voters/notices-of-general-election/';
export const FL_NOTICES_2024_BASE_URL =
  'https://electionfiles.floridados.gov/noticeofgeneralelection/';

export const FL_SPECIAL_DISTRICT_NOTICES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Division of Elections — Special District Notices of General Election',
  publisher: 'Florida Department of State, Division of Elections',
  url: FL_NOTICES_INDEX_URL,
  hosts: ['dos.fl.gov', 'electionfiles.floridados.gov', 'files.floridados.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://dos.fl.gov/about-the-department/privacy-policy/',
    sentence:
      'Official public Notices of General Election published by the Florida Department of State Division of Elections under Florida public records law.',
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'selection',
    'electionMonth',
    'electionYears',
    'seatsByYear',
    'bodySize',
    'asOf',
  ],
  notes:
    'Parses Florida 2024 and 2026 county Notices of General Election English PDFs into voter-chosen special district seat registers, joining seat numbers across both cycles without double-counting unexpired terms and preferring Amended notices.',
};

/** Official Florida Division of Elections 3-letter county codes for all 67 counties. */
export const FL_COUNTY_CODE_TO_NAME: Readonly<Record<string, string>> = Object.freeze({
  ALA: 'Alachua',
  BAK: 'Baker',
  BAY: 'Bay',
  BRA: 'Bradford',
  BRE: 'Brevard',
  BRO: 'Broward',
  CAL: 'Calhoun',
  CHA: 'Charlotte',
  CIT: 'Citrus',
  CLA: 'Clay',
  CLL: 'Collier',
  CLM: 'Columbia',
  DAD: 'Miami-Dade',
  DES: 'DeSoto',
  DIX: 'Dixie',
  DUV: 'Duval',
  ESC: 'Escambia',
  FLA: 'Flagler',
  FRA: 'Franklin',
  GAD: 'Gadsden',
  GIL: 'Gilchrist',
  GLA: 'Glades',
  GUL: 'Gulf',
  HAM: 'Hamilton',
  HAR: 'Hardee',
  HEN: 'Hendry',
  HER: 'Hernando',
  HIG: 'Highlands',
  HIL: 'Hillsborough',
  HOL: 'Holmes',
  IND: 'Indian River',
  JAC: 'Jackson',
  JEF: 'Jefferson',
  LAF: 'Lafayette',
  LAK: 'Lake',
  LEE: 'Lee',
  LEO: 'Leon',
  LEV: 'Levy',
  LIB: 'Liberty',
  MAD: 'Madison',
  MAN: 'Manatee',
  MRN: 'Marion',
  MRT: 'Martin',
  MON: 'Monroe',
  NAS: 'Nassau',
  OKA: 'Okaloosa',
  OKE: 'Okeechobee',
  ORA: 'Orange',
  OSC: 'Osceola',
  PAL: 'Palm Beach',
  PAS: 'Pasco',
  PIN: 'Pinellas',
  POL: 'Polk',
  PUT: 'Putnam',
  SAN: 'Santa Rosa',
  SAR: 'Sarasota',
  SEM: 'Seminole',
  STJ: 'St. Johns',
  STL: 'St. Lucie',
  SUM: 'Sumter',
  SUW: 'Suwannee',
  TAY: 'Taylor',
  UNI: 'Union',
  VOL: 'Volusia',
  WAK: 'Wakulla',
  WAL: 'Walton',
  WAS: 'Washington',
});

export type FlDistrictFamily =
  'cdd' | 'fire' | 'mosquito' | 'soil' | 'stewardship' | 'special_dependent' | 'other_district';

const MAX_PDF_BYTES = 10_000_000;
const MAX_HTML_BYTES = 2_000_000;

const BOILERPLATE_LINE_RE =
  /^(?:=== page|\*\*OFF|.*NOTICE OF GEN|I,\s*Cord\b|Page\s+\d|ELECTION\s+will|NOVEMBER,\s*20\d\d|OFFICE\s+TO\s+BE\s+FILLED|SPECIAL\s+DISTRICTS?:?$)/iu;

const SPECIAL_DISTRICT_INCLUDE_RE = /\b(?:District|Authority|Board|Commission)\b/iu;
const NON_SPECIAL_DISTRICT_EXCLUDE_RE =
  /^(?:School\s+Board|County\b|Circuit\b|State\b|Representative\b|United\s+States\b|U\.?S\.?\b|President\b|Governor\b|Justice\b|Judge\b|Property\s+Appraiser|Supervisor\s+of\s+Elections|Tax\s+Collector|Sheriff|Clerk\s+of|Public\s+Defender|Board\s+of\s+County\s+Commissioners)/iu;

const MEMBER_COUNT_RE = /\b(\d{1,2})\s+Members?\b/iu;
const SEAT_PREFIX_RE = /\b(Seats?|Groups?|Districts?|Divisions?|Subdistricts?|Zones?)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Builds the canonical 2024 English Notice of General Election PDF URL for a 3-letter FL county code. */
export function flNotice2024Url(countyCode: string): string {
  const upper = words(countyCode).toUpperCase();
  if (!(upper in FL_COUNTY_CODE_TO_NAME)) {
    throw new Error(`Unknown Florida county code: ${countyCode}`);
  }
  return `${FL_NOTICES_2024_BASE_URL}2024_NGE_${upper}_English.pdf`;
}

export type FlNoticeLink = {
  readonly year: number;
  readonly countyCode: string;
  readonly countyName: string;
  readonly url: string;
  readonly amended: boolean;
};

/**
 * Extracts English county Notice of General Election PDF links from the Florida Division of
 * Elections index HTML page, preferring "Amended" notices over earlier editions for the same
 * `(year, countyCode)`.
 */
export function parseFlNoticeIndexHtml(
  html: string,
  baseUrl = FL_NOTICES_INDEX_URL,
): FlNoticeLink[] {
  const $ = load(html);
  const byKey = new Map<string, FlNoticeLink>();

  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim();
    if (!href) continue;
    const resolved = URL.parse(href, baseUrl)?.href;
    if (!resolved || !/\.pdf(?:$|\?)/iu.test(resolved)) continue;

    const text = words($(el).text());
    const combined = `${resolved} ${text}`;
    if (/\bspanish\b|\bespanol\b|_sp\.pdf/iu.test(combined)) continue;

    const codeMatch = /(20\d\d)[_-]nge[_-]([a-z]{3})[_-]/iu.exec(resolved);
    if (codeMatch === null) continue;
    const year = Number(codeMatch[1]);
    const countyCode = (codeMatch[2] ?? '').toUpperCase();
    const countyName = FL_COUNTY_CODE_TO_NAME[countyCode];
    if (countyName === undefined) continue;

    const amended = /\bamended\b/iu.test(combined);
    const key = `${String(year)}|${countyCode}`;
    const existing = byKey.get(key);
    if (existing === undefined || (amended && !existing.amended)) {
      byKey.set(key, { year, countyCode, countyName, url: resolved, amended });
    }
  }

  return [...byKey.values()].sort(
    (a, b) => a.year - b.year || byteOrder(a.countyCode, b.countyCode),
  );
}

/** Classifies a Florida special district name into its operational family. */
export function classifyFlDistrictFamily(name: string): FlDistrictFamily {
  const lower = name.toLowerCase();
  if (/\bcommunity\s+development\s+district\b|\bcdd\b/u.test(lower)) return 'cdd';
  if (/\bfire\b/u.test(lower)) return 'fire';
  if (/\bmosquito\b/u.test(lower)) return 'mosquito';
  if (/\bsoil\b.*\bwater\b|\bconservation\s+district\b/u.test(lower)) return 'soil';
  if (/\bstewardship\b/u.test(lower)) return 'stewardship';
  if (
    /\bspecial\s+dependent\b|\brecreation\s+district\b|\bindependent\s+special\s+district\b/u.test(
      lower,
    )
  ) {
    return 'special_dependent';
  }
  return 'other_district';
}

function normalizeDistrictKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/&/gu, 'and')
    .replace(/[^a-z0-9 ]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

export type FlNoticeLineEntry = {
  readonly districtName: string;
  readonly family: FlDistrictFamily;
  readonly countyCode: string;
  readonly countyName: string;
  readonly electionYear: number;
  readonly seatKind: string;
  /** Distinct seat numbers listed on the notice; empty when only a count ("4 Members") is given. */
  readonly seatNumbers: readonly number[];
  /** Present when the notice specifies a count without seat numbers (e.g. "4 Members"). */
  readonly memberCountOnly: number | null;
  readonly rawSeatSpec: string;
  readonly sourceUrl: string;
};

/**
 * Parses extracted text from one Florida "Notice of General Election" PDF into special district
 * voter-seat entries. Strips signature blocks, boilerplate headers, and wraps multi-line seat lists.
 */
export function parseFlNoticeText(
  text: string,
  opts: {
    readonly countyCode: string;
    readonly electionYear: number;
    readonly sourceUrl: string;
  },
): FlNoticeLineEntry[] {
  const upperCode = words(opts.countyCode).toUpperCase();
  const countyName = FL_COUNTY_CODE_TO_NAME[upperCode] ?? words(opts.countyCode);

  // Strip the Secretary of State signature block from each page.
  const withoutSignatures = text.replace(
    /GIVEN\s+under\s+my\s+hand[\s\S]*?(?=\n=== page|$)/giu,
    '',
  );

  const joinedLines: string[] = [];
  for (const rawLine of withoutSignatures.split(/\r?\n/u)) {
    const line = words(rawLine);
    if (line === '' || BOILERPLATE_LINE_RE.test(line)) continue;
    if (joinedLines.length > 0 && !line.includes(':')) {
      joinedLines[joinedLines.length - 1] = `${joinedLines[joinedLines.length - 1] ?? ''} ${line}`;
    } else {
      joinedLines.push(line);
    }
  }

  const entries: FlNoticeLineEntry[] = [];
  for (const line of joinedLines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawDistrict = words(line.slice(0, colonIdx));
    const rawSpec = words(line.slice(colonIdx + 1));
    if (rawDistrict === '' || rawSpec === '') continue;
    if (looksPersonal(rawDistrict) || looksPersonal(rawSpec)) continue;
    if (!SPECIAL_DISTRICT_INCLUDE_RE.test(rawDistrict)) continue;
    if (NON_SPECIAL_DISTRICT_EXCLUDE_RE.test(rawDistrict)) continue;

    const countMatch = MEMBER_COUNT_RE.exec(rawSpec);
    let seatNumbers: number[] = [];
    let memberCountOnly: number | null = null;
    let seatKind = 'Seat';

    if (countMatch?.[1] !== undefined) {
      const n = Number(countMatch[1]);
      if (n > 0 && n <= 25) memberCountOnly = n;
      seatKind = 'Member';
    } else {
      const prefixMatch = SEAT_PREFIX_RE.exec(rawSpec);
      if (prefixMatch?.[1] !== undefined) {
        seatKind = prefixMatch[1].replace(/s$/iu, '');
        seatKind = seatKind.charAt(0).toUpperCase() + seatKind.slice(1).toLowerCase();
      }
      // Strip parenthetical term notes like "(2-year term)" or "(4 year)" before extracting seat numbers.
      const withoutTermYears = rawSpec.replace(/\(\s*\d+\s*[- ]?year[^)]*\)/giu, '');
      const nums = [...withoutTermYears.matchAll(/\b(\d{1,2})\b/gu)]
        .map((m) => Number(m[1]))
        .filter((n) => Number.isSafeInteger(n) && n >= 1 && n <= 25);
      seatNumbers = [...new Set(nums)].sort((a, b) => a - b);
    }

    if (seatNumbers.length === 0 && memberCountOnly === null) continue;

    entries.push({
      districtName: rawDistrict,
      family: classifyFlDistrictFamily(rawDistrict),
      countyCode: upperCode,
      countyName,
      electionYear: opts.electionYear,
      seatKind,
      seatNumbers,
      memberCountOnly,
      rawSeatSpec: rawSpec,
      sourceUrl: opts.sourceUrl,
    });
  }

  return entries;
}

export type FlSpecialDistrictSeatPlan = {
  readonly districtName: string;
  readonly family: FlDistrictFamily;
  readonly countyCode: string;
  readonly countyName: string;
  readonly seatKind: string;
  /** Distinct voter-elected seat numbers across all notices, mapped to most recent election year. */
  readonly seatElectionYear: Readonly<Record<string, number>>;
  /** Count-only districts (no seat numbers printed), mapped by notice year -> member count. */
  readonly countByYear: Readonly<Record<string, number>>;
  readonly totalDistinctVoterSeats: number;
  readonly sourceUrls: readonly string[];
};

export type FlSpecialDistrictNoticesResult = {
  readonly plans: readonly FlSpecialDistrictSeatPlan[];
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly totalVoterSeats: number;
  readonly unread: readonly string[];
};

/**
 * Joins parsed Florida special district notice entries across multiple cycles (typically 2024
 * and 2026) by `(countyCode, normalizedDistrictName)`. Deduplicates repeated seat numbers from
 * unfinished-term elections (keeping the later cycle's election year -> next election +4 years),
 * and emits PII-free seat-plan `DirectoryRow` entries.
 */
export function buildFlSpecialDistrictSeatPlan(
  entries: readonly FlNoticeLineEntry[],
  opts: { readonly readOn: string },
): FlSpecialDistrictNoticesResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;

  type Acc = {
    districtName: string;
    family: FlDistrictFamily;
    countyCode: string;
    countyName: string;
    seatKind: string;
    years: Set<number>;
    seatYear: Map<number, number>;
    countByYear: Map<number, number>;
    sourceUrls: Set<string>;
    quotes: string[];
  };

  // Join by (countyCode, normalizedDistrictName) so identically named districts in different counties stay separate.
  const byDistrict = new Map<string, Acc>();

  for (const entry of entries) {
    const key = `${entry.countyCode}|${normalizeDistrictKey(entry.districtName)}`;
    let acc = byDistrict.get(key);
    if (acc === undefined) {
      acc = {
        districtName: entry.districtName,
        family: entry.family,
        countyCode: entry.countyCode,
        countyName: entry.countyName,
        seatKind: entry.seatKind,
        years: new Set<number>(),
        seatYear: new Map<number, number>(),
        countByYear: new Map<number, number>(),
        sourceUrls: new Set<string>(),
        quotes: [],
      };
      byDistrict.set(key, acc);
    }

    // Prefer the newer cycle's capitalization if notices differ slightly.
    if (entry.seatNumbers.length > 0) {
      for (const n of entry.seatNumbers) {
        const prev = acc.seatYear.get(n);
        if (prev === undefined || entry.electionYear > prev) {
          acc.seatYear.set(n, entry.electionYear);
        }
      }
      if (acc.seatKind === 'Member' && entry.seatKind !== 'Member') {
        acc.seatKind = entry.seatKind;
      }
    } else if (entry.memberCountOnly !== null) {
      const prev = acc.countByYear.get(entry.electionYear);
      if (prev === undefined || entry.memberCountOnly > prev) {
        acc.countByYear.set(entry.electionYear, entry.memberCountOnly);
      }
    }

    acc.years.add(entry.electionYear);
    acc.sourceUrls.add(entry.sourceUrl);
    acc.quotes.push(`${String(entry.electionYear)}: ${entry.districtName}: ${entry.rawSeatSpec}`);
  }

  const plans: FlSpecialDistrictSeatPlan[] = [];
  const rawRows: DirectoryRow[] = [];
  let totalVoterSeats = 0;

  for (const acc of byDistrict.values()) {
    const seatNumbers = [...acc.seatYear.keys()].sort((a, b) => a - b);
    const seatElectionYear: Record<string, number> = {};
    for (const n of seatNumbers) {
      const yr = acc.seatYear.get(n);
      if (yr !== undefined) seatElectionYear[String(n)] = yr;
    }

    const countByYear: Record<string, number> = {};
    let countSum = 0;
    for (const [y, c] of [...acc.countByYear.entries()].sort((a, b) => a[0] - b[0])) {
      countByYear[String(y)] = c;
      countSum += c;
    }

    const totalDistinct = seatNumbers.length > 0 ? seatNumbers.length : countSum;
    if (totalDistinct === 0) continue;

    totalVoterSeats += totalDistinct;
    const sourceUrls = [...acc.sourceUrls].sort(byteOrder);
    const primaryUrl = sourceUrls[sourceUrls.length - 1] ?? FL_NOTICES_INDEX_URL;

    plans.push({
      districtName: acc.districtName,
      family: acc.family,
      countyCode: acc.countyCode,
      countyName: acc.countyName,
      seatKind: acc.seatKind,
      seatElectionYear,
      countByYear,
      totalDistinctVoterSeats: totalDistinct,
      sourceUrls,
    });

    const countyLabel = `${acc.countyName} County`;
    const officeTitle = acc.family === 'cdd' ? 'Board of Supervisors' : 'Governing Board';

    if (seatNumbers.length > 0) {
      // Compute seatsByYear across cycles for the district.
      const seatsByYear: Record<string, number> = {};
      for (const year of acc.seatYear.values()) {
        const key = String(year);
        seatsByYear[key] = (seatsByYear[key] ?? 0) + 1;
      }

      for (const n of seatNumbers) {
        const lastYear = acc.seatYear.get(n);
        if (lastYear === undefined) continue;
        const nextYear = lastYear + 4;
        const seatLabel = `${acc.seatKind} ${String(n)}`;
        rawRows.push(
          directoryRow({
            directory: FL_SPECIAL_DISTRICT_NOTICES.key,
            unit: {
              state: 'FL',
              name: acc.districtName,
              kind: 'special_district',
              county: countyLabel,
            },
            officeTitle,
            bodyName: `${acc.districtName} ${officeTitle}`,
            seat: seatLabel,
            selection: 'elected',
            electionMonth: 11,
            electionYears: [lastYear, nextYear],
            seatsByYear: { [String(lastYear)]: 1, [String(nextYear)]: 1 },
            bodySize: acc.years.size >= 2 && seatNumbers.length >= 3 ? seatNumbers.length : null,
            sourceUrl: primaryUrl,
            quote: words(
              `${countyLabel} | ${acc.districtName} | ${seatLabel} | voter-elected (${String(lastYear)}, next ${String(nextYear)})`,
            ),
            readOn: opts.readOn,
            asOf: `${String(lastYear)}-11`,
          }),
        );
      }
    } else {
      const years = [...acc.countByYear.keys()].sort((a, b) => a - b);
      const nextYears = years.map((y) => y + 4);
      const allYears = [...new Set([...years, ...nextYears])].sort((a, b) => a - b);
      const seatsByYear: Record<string, number> = {};
      for (const y of years) {
        const c = acc.countByYear.get(y);
        if (c === undefined) continue;
        seatsByYear[String(y)] = c;
        seatsByYear[String(y + 4)] = c;
      }
      const latestYear = years[years.length - 1] ?? 2026;

      rawRows.push(
        directoryRow({
          directory: FL_SPECIAL_DISTRICT_NOTICES.key,
          unit: {
            state: 'FL',
            name: acc.districtName,
            kind: 'special_district',
            county: countyLabel,
          },
          officeTitle,
          bodyName: `${acc.districtName} ${officeTitle}`,
          selection: 'elected',
          electionMonth: 11,
          electionYears: allYears,
          seatsByYear,
          bodySize: acc.years.size >= 2 && countSum >= 3 ? countSum : null,
          sourceUrl: primaryUrl,
          quote: words(`${countyLabel} | ${acc.districtName} | ${acc.quotes.join(' ; ')}`),
          readOn: opts.readOn,
          asOf: `${String(latestYear)}-11`,
        }),
      );
    }
  }

  plans.sort(
    (a, b) => byteOrder(a.countyCode, b.countyCode) || byteOrder(a.districtName, b.districtName),
  );
  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? ''),
  );

  const clean = cleanRows(rawRows);
  return {
    plans,
    rows: clean.rows,
    droppedContact: clean.droppedContact,
    totalVoterSeats,
    unread: withoutContact([]),
  };
}

/** Extracts page-delimited text from a Florida Notice of General Election PDF buffer. */
export async function extractFlNoticePdfText(pdfBytes: Uint8Array): Promise<string | null> {
  try {
    const { text } = await extractText(new Uint8Array(pdfBytes), { mergePages: false });
    if (!Array.isArray(text) || text.length === 0) return null;
    return text.map((page, i) => `=== page ${String(i + 1)} ===\n${page}`).join('\n');
  } catch {
    return null;
  }
}

/**
 * Live reader for Florida's official Notices of General Election PDFs.
 * Fetches the DOS index page (or a caller-supplied list of `FlNoticeLink`s), reads each English
 * PDF, joins 2024 + 2026 notices by `(county, district)`, and returns PII-free seat-plan rows.
 */
export async function readFlSpecialDistrictNotices(
  ctx: RunContext,
  opts: { readonly links?: readonly FlNoticeLink[] } = {},
): Promise<DirectoryRead> {
  const directory = FL_SPECIAL_DISTRICT_NOTICES.key;
  let links = opts.links;

  if (links === undefined) {
    const indexRes = await fetchBody(ctx, FL_NOTICES_INDEX_URL, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'FL',
    });
    if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);
    const html = Buffer.from(indexRes.bytes).toString('utf8');
    links = parseFlNoticeIndexHtml(html, indexRes.finalUrl);
    if (links.length === 0) {
      return { kind: 'not_found', directory, url: indexRes.finalUrl };
    }
  }

  const allEntries: FlNoticeLineEntry[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const link of links) {
    const pdfRes = await fetchBody(ctx, link.url, {
      class: 'adapter',
      maxBytes: MAX_PDF_BYTES,
      state: 'FL',
    });
    if (pdfRes.kind === 'ok') {
      const text = await extractFlNoticePdfText(pdfRes.bytes);
      if (text === null) {
        failed.push(pdfRes.finalUrl);
        continue;
      }
      documents += 1;
      allEntries.push(
        ...parseFlNoticeText(text, {
          countyCode: link.countyCode,
          electionYear: link.year,
          sourceUrl: pdfRes.finalUrl,
        }),
      );
    } else if (pdfRes.kind === 'refused') {
      refused.push(pdfRes.url);
    } else if (pdfRes.kind === 'deferred') {
      break;
    } else {
      failed.push(pdfRes.url);
    }
  }

  if (allEntries.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return { kind: 'refused', directory, url: FL_NOTICES_INDEX_URL, status: null };
    }
    return { kind: 'format', directory, url: FL_NOTICES_INDEX_URL };
  }

  const built = buildFlSpecialDistrictSeatPlan(allEntries, { readOn: ctx.today });
  if (built === null || built.rows.length === 0) {
    return { kind: 'format', directory, url: FL_NOTICES_INDEX_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: built.rows,
    counts: countsOf(built.rows, documents, built.droppedContact, built.unread.length),
    refused,
    failed,
    unreadLines: built.unread,
  };
}

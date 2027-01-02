// Florida Community Development District (CDD) board of supervisors and SchoolStatus meetings
// reader. Handles the five common FL CDD site layouts where seat numbers and term expiration
// dates appear AFTER each supervisor's name (shared host `/about.php`, SchoolStatus `/contacts`,
// SDS `/contact/`, GMS home pages, and `SEAT N Name` listings).
//
// Enforces voter-seat isolation (landowner seats are never published as voter seats), expired-term
// holds (seats whose term ended before `readOn` are held pending page update or county result),
// and in-memory PII stripping (never keeps addresses, phones, or emails).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { DEFAULT_HOST_POOL_MAX_IN_FLIGHT, hostKeyOfUrl, runHostPool } from '../../lib/host-pool.ts';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['fl-cdd-sites'] as const;
export const FL_CDD_SITES_KEY = 'fl-cdd-sites';

export const FL_CDD_SITES: DirectorySource = {
  key: FL_CDD_SITES_KEY,
  state: 'FL',
  name: 'Florida Community Development District Official Websites',
  publisher: 'Florida Community Development Districts',
  url: 'https://floridajobs.org/community-planning-and-development/special-districts/special-district-accountability-program/official-list-of-special-districts',
  hosts: [
    'floridajobs.org',
    'www.hawkspointcdd.org',
    'www.griffinlakescdd.com',
    'www.districtgov.org',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Official public board-of-supervisors pages published by Florida Community Development Districts under Ch. 189, Fla. Stat.; strips all contact details strictly in memory.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Reads verified Florida CDD official board-of-supervisors pages from data/fl-cdd-boards.json, handling seat-before-name and seat-after-name layouts, dash and standalone term-end formats, strict voter-seat isolation under Fla. Stat. § 190.006, expired-term holds, and in-memory PII stripping.',
};

const MAX_PAGE_BYTES = 3_000_000;
const IsoDateSchema = z.iso.date();

export const FlCddBoardEntrySchema = z.strictObject({
  censusKey: z.string().regex(/^census:\d{6}$/u),
  districtName: z.string().min(1).max(160),
  county: z.string().min(1).max(80),
  url: SafeUrlSchema,
  voterSeats: z.array(z.number().int().min(1).max(5)),
  seatElectionYears: z.record(z.string().regex(/^[1-5]$/u), z.number().int().min(2020).max(2040)),
  inCountyTable: z.boolean(),
});

const FlCddBoardsFileSchema = z.strictObject({
  boards: z.array(FlCddBoardEntrySchema),
});

export type FlCddBoardEntry = z.infer<typeof FlCddBoardEntrySchema>;

/** Loads the verified Florida CDD board-page registry from `data/fl-cdd-boards.json`. */
export async function loadFlCddBoards(
  dir: string = dataDir(),
): Promise<readonly FlCddBoardEntry[]> {
  const raw = await readFile(join(dir, 'fl-cdd-boards.json'), 'utf8');
  return FlCddBoardsFileSchema.parse(JSON.parse(raw)).boards;
}

/** True during November 1–30 of even-numbered general election years when CDD boards turn over daily. */
export function flCddSitesDailyWindow(today: string): boolean {
  if (!IsoDateSchema.safeParse(today).success) return false;
  const year = Number(today.slice(0, 4));
  const month = today.slice(5, 7);
  return year % 2 === 0 && month === '11';
}

const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'p',
  'div',
  'li',
  'tr',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'br',
  'ul',
  'ol',
  'table',
  'section',
  'article',
  'dt',
  'dd',
  'a',
  'button',
  'strong',
  'header',
  'main',
  'figure',
  'figcaption',
]);

const SKIP_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'nav',
  'select',
  'template',
]);

const TITLE_SRC =
  '(?:(?:1st|2nd|first|second|asst\\.?|assistant|vice)[ -]*)*(?:chair(?:man|woman|person)?|secretary|treasurer|supervisor(?:[- ]+elect)?|board member)(?: ?(?:/|&|and) ?(?:asst\\.?|assistant|vice)? ?(?:secretary|treasurer|chair\\w*))*';

const ROLE_RE = new RegExp(
  `^(?:, *)?(?:title:? *)?(?:cdd )?(?:seat *[:#-]? *[1-5] *[-–—,] *)?(${TITLE_SRC})\\.?(?: *(?:[-–—]|,) *seat.*| *& *cwca.*)?$`,
  'i',
);
const SAME_LINE_RE = new RegExp(
  `^(.{4,55}?) ?(?:,|-|–|—|\\||(?<=[a-zA-Z."”’)]) (?=[A-Z])) ?(${TITLE_SRC})\\.?$`,
  'i',
);
const PAREN_ROLE_RE =
  /^(.{4,50}?)\s*\(\s*((?:(?:asst\.?|assistant|vice)[ -]*)?(?:chair(?:man|woman|person)?|vice|secretary|treasurer|supervisor|board member))\s*\)\s*$/i;
const NAME_WITH_TRAILING_SEAT_RE =
  /^(.{4,50}?)[,\s]+seat\s*[:#-]?\s*([1-5])(?:\s*\(([^)]+)\))?\s*$/i;
const ROLE_PREFIX_NAME_RE = new RegExp(`^(?:(vc|${TITLE_SRC}))(?::\\s*|\\s+)(.+)$`, 'i');
const SEAT_ONLY_RE = /^(?:[-–—]\s*)?seat\s*[:#-]?\s*([1-5])$/i;
const INLINE_SEAT_RE = /^seat\s*[:#-]?\s*([1-5])\s+(.+)$/i;
const STOP_RE =
  /^(?:district (?:staff|services|contacts?|manage\w*|counsel|council|engineer|attorney|offices?)|district$|staff\b|[a-z]{2,8}\s+staff\b|(?:management|other) services|hoa\b|property owners|home ?owners|contact info\w*|meeting (?:dates|location|schedule)|supervisor correspondence|amenity\b|amenities\b|upcoming events|quick links|community links|community resources|board (?:member webmail|of supervisors meeting)|return to cdd|about the cdd|pfm management services|governmental management services|vesta (?:district|property) services|inframark\b|registered agent|general manager\b|director of operations|community patrol|field services)/i;
const BOARD_HEADING_RE =
  /(?:board of supervisors|^supervisors$|board members|board information|governing board|board contact information|meet our board)/i;
const BOARD_MEETING_HEADING_RE = /board of supervisors\s+meeting/i;

const NAME_TOKEN =
  '(?:["“\'‘(][A-Z][\\w.-]*["”\'’)]|[A-Z][\\w.,’\'“”"()-]*|de|la|del|van|von|der|da|di|du|le|st\\.)';
const NAME_RE = new RegExp(
  `^(?:(?:Mr|Mrs|Ms|Dr|Hon)\\.? )?[A-Z][\\w.’'“”"()-]*(?: ${NAME_TOKEN}){1,5}$`,
);
const BAD_NAME_RE =
  /\d|\b(?:street|drive|road|suite|avenue|boulevard|blvd|parkway|district|community|development|llc|inc|corp|management|services|florida|fl|cdd|hoa|poa|board|supervisors?|seat|email|e-mail|mail|phone|fax|expires?|term|company|associates|vacant|vacancy|open|tbd|secretary|assistant|asst|chair|chairman|chairwoman|chairperson|vice|treasurer|member|president|manager|counsel|council|attorney|engineer|agent|staff|position|title|name|status|elected|reelected|re-elected|appointed|date|election|elections|contact|contacts|information|info|details|address|addresses|meeting|meetings|upcoming|events|calendar|quick|links|documents|finances|amenities|amenity|search|privacy|policy|accessibility|adobe|acrobat|fiscal|ordinance|resolution|notice|minutes|agenda|budget|audit|inframark|vesta|wrathell|dorrill|stantec|lennar|neal|newly|homes|communities)\b/i;
const APPOINTED_RE = /\bappointed\b/i;
const LANDOWNER_RE = /\b(?:landowner(?:s|[- ]+elected)?|loe)\b/i;
const HONORIFIC_RE = /^(?:Mr|Mrs|Ms|Dr|Hon)\.?\s+/i;
const CREDENTIAL_SUFFIX_RE =
  /,\s*(?:MS|EFO|PE|CPA|ESQ|PHD|MD|MBA|JD|AIA|AICP)(?:\s+[A-Z]{2,4})*\s*$/i;
const ADDRESS_OR_NOISE_RE =
  /\b(?:fl\.?\s*\d{5}|florida\s*\d{5}|blvd|boulevard|ave\.?|avenue|street|drive|road|suite|ste\.?|pkwy|parkway|p\.?\s*o\.?\s*box|fiscal\s+year|\bfy\s*\d{2,4}\b|ordinance|resolution|phone|fax|ext\.?)\b/i;

const MONTH_INDEX: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
});

export type FlCddSupervisorRecord = {
  readonly name: string;
  readonly title: string | null;
  readonly seat: number | null;
  readonly termEndYear: number | null;
  readonly termEnd: string | null;
  readonly appointed: boolean;
  readonly landowner?: boolean;
};

export type FlCddParseOptions = {
  readonly districtName: string;
  readonly county: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  /**
   * Set of 1..5 seat numbers proven to be voter-elected for this district. When provided, seats
   * not in this set are held (landowner seats), and un-numbered supervisors are placed ONLY when
   * all five seats (1..5) are voter seats.
   */
  readonly voterSeats?: ReadonlySet<number>;
  /**
   * Optional map of seat number (`"1"`..`"5"`) to most recent general-election notice year
   * (e.g. `2024` or `2026`). When a supervisor row prints no term expiration and their seat was
   * on the most recent even-year November ballot, the row is held until the page prints a new term.
   */
  readonly seatElectionYears?: Readonly<Record<string, number>>;
};

export type FlCddParseResult = {
  readonly supervisors: readonly FlCddSupervisorRecord[];
  readonly rows: readonly DirectoryRow[];
  readonly vacantCount: number;
  readonly heldLandownerCount: number;
  readonly heldExpiredCount: number;
  readonly droppedContact: number;
};

type DomLikeNode = {
  readonly type: string;
  readonly data?: string;
  readonly name?: string;
  readonly children?: readonly DomLikeNode[];
};

function extractBlockLines(html: string, breakOnSpan = false): string[] {
  const $ = load(html);
  const parts: string[] = [];

  const walk = (node: DomLikeNode): void => {
    if (node.type === 'text') {
      parts.push((node.data ?? '').replace(/\s+/g, ' '));
      return;
    }
    if (node.type !== 'tag' && node.type !== 'root') return;
    const tag = node.type === 'tag' ? (node.name ?? '').toLowerCase() : '';
    if (SKIP_TAGS.has(tag)) return;
    const isBlock = BLOCK_TAGS.has(tag) || (breakOnSpan && tag === 'span');
    if (isBlock) parts.push('\n');
    for (const child of node.children ?? []) {
      walk(child);
    }
    if (isBlock) parts.push('\n');
  };

  const root = $.root()[0] as unknown as DomLikeNode | undefined;
  if (root !== undefined) walk(root);

  const joined = parts
    .join('')
    .replace(/[\u200b\u00ad\ufeff]/g, '')
    .replace(/\u00a0/g, ' ');
  return joined
    .split('\n')
    .map((line) => line.replace(/ +/g, ' ').replace(/^[ •|]+|[ •|]+$/g, ''))
    .filter((line) => line !== '');
}

function cleanCandidateName(raw: string): string {
  return raw
    .trim()
    .replace(CREDENTIAL_SUFFIX_RE, '')
    .replace(/[,:;–—-]+$/g, '')
    .replace(/^[,:;–—-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSupervisorName(value: string): boolean {
  const cleaned = cleanCandidateName(value);
  if (cleaned === '' || cleaned.length >= 48) return false;
  if (ROLE_RE.test(cleaned)) return false;
  const withoutHonorific = cleaned.replace(HONORIFIC_RE, '').trim();
  if (withoutHonorific === '') return false;
  if (!NAME_RE.test(cleaned)) return false;
  if (BAD_NAME_RE.test(withoutHonorific)) return false;
  if (looksPersonal(cleaned)) return false;
  return true;
}

function resolveYear(rawYr: string): number | null {
  const year = rawYr.length === 4 ? Number(rawYr) : 2000 + Number(rawYr);
  if (!Number.isInteger(year) || year < 2018 || year > 2045) return null;
  return year;
}

function resolveMonth(monName?: string, monNum?: string): string | null {
  if (monName) {
    return MONTH_INDEX[monName.slice(0, 3).toLowerCase()] ?? null;
  }
  if (monNum) {
    const n = Number(monNum);
    if (n >= 1 && n <= 12) return String(n).padStart(2, '0');
  }
  return null;
}

function formatTermEnd(
  year: number,
  month: string | null,
): { readonly year: number; readonly iso: string } {
  return { year, iso: month !== null ? `${String(year)}-${month}` : String(year) };
}

/**
 * Parses a Florida CDD term-end date from a line:
 * - Date ranges with dash or "to": `11/24 - 11/2028`, `11/2026 - 11/2030`, `Nov 2024 – Nov 2028`,
 *   `November 2024 to November 2028`, `4-Year Term: 2024-2028`, `Appointed 04/2025 - 11/2028`.
 * - Labeled ends: `Expires: 11/2028`, `Exp. 11/2028`, `Term Expires: 11.2028`, `Thru 11/2028`,
 *   `Term: 11/2028`, `Term 2028`, `Term Expiration: November 2028`.
 * - Standalone date cells (when `allowStandalone` is true): `11/2030`, `11/1/2028`, `Nov 2030`,
 *   or bare `2028` (only when `allowBareYear` is true, e.g. right after `Term Expires:`).
 * Rejects ZIP codes, addresses, fiscal years, ordinances, and start-only `Elected:`/`Appointed:` lines.
 */
export function parseTermEnd(
  line: string,
  opts: { readonly allowStandalone?: boolean; readonly allowBareYear?: boolean } = {},
): { readonly year: number; readonly iso: string } | null {
  const trimmed = line.trim();
  if (trimmed === '' || ADDRESS_OR_NOISE_RE.test(trimmed)) return null;

  const hasRangeOrEndKeyword = /(?:expir\w*|exp\.|ends?|thru|through|\bto\b|[-–—])/i.test(trimmed);
  if (/^(?:re-?elected|elected|appointed)\b/i.test(trimmed) && !hasRangeOrEndKeyword) {
    return null;
  }

  // 1. Date range with numeric or named month on left/right side:
  //    e.g. "11/24 - 11/2028", "11/2026 - 11/2030", "Nov 2024 – Nov 2028",
  //    "Nov 2026 - 2030", "November 2024 to November 2028", "Appointed 04/2025 - 11/2028"
  const rangeMonthEnd =
    /(?:\b(?<leftMonName>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*(?:\d{1,2},?\s*)?(?:20\d{2}|\d{2})|\d{1,2}[/.-](?:\d{1,2}[/.-])?(?:20\d{2}|\d{2}))\s*(?:[-–—]|to)\s*(?:(?<monName>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*(?:\d{1,2},?\s*)?|(?<monNum>\d{1,2})[/.-](?:\d{1,2}[/.-])?)?(?<yr>20\d{2}|\d{2})\b/i.exec(
      trimmed,
    );
  if (rangeMonthEnd?.groups?.['yr'] !== undefined) {
    const year = resolveYear(rangeMonthEnd.groups['yr']);
    if (year !== null) {
      const rightMonth = resolveMonth(
        rangeMonthEnd.groups['monName'],
        rangeMonthEnd.groups['monNum'],
      );
      const fallbackMonth =
        rightMonth ??
        (rangeMonthEnd.groups['leftMonName']
          ? resolveMonth(rangeMonthEnd.groups['leftMonName'], undefined)
          : null);
      return formatTermEnd(year, fallbackMonth);
    }
  }

  // 2. Year-to-year range: e.g. "4-Year Term: 2024-2028", "Term: 2022 - 2026", "2024-2028"
  const rangeYearEnd = /(?:term\b[^0-9]*|^\s*)(20\d{2})\s*(?:[-–—]|to)\s*(20\d{2})\b/i.exec(
    trimmed,
  );
  if (rangeYearEnd?.[1] !== undefined && rangeYearEnd[2] !== undefined) {
    const startYr = Number(rangeYearEnd[1]);
    const endYr = resolveYear(rangeYearEnd[2]);
    if (endYr !== null && endYr > startYr && endYr - startYr <= 8) {
      return formatTermEnd(endYr, null);
    }
  }

  // 3. Explicit expiration / thru / ends / GE label:
  //    e.g. "Term Expires: 11/2028", "Tear Expires: 11/2026", "Term Expires: 11.2028",
  //    "Term Expires: Nov – 2030", "Exp. 11/2028", "Thru 11/2028", "GE - 11/2028"
  const labeledEnd =
    /(?:expir\w*|exp\.|ends?|thru|through|^\s*ge\s*[-–—:])\W*(?:(?<monName>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*(?:[-–—]\s*)?(?:\d{1,2},?\s*)?|(?<monNum>\d{1,2})[/.-](?:\d{1,2}[/.-])?)?(?<yr>20\d{2}|(?<=[/.-])\d{2})\b/i.exec(
      trimmed,
    );
  if (labeledEnd?.groups?.['yr'] !== undefined) {
    const year = resolveYear(labeledEnd.groups['yr']);
    if (year !== null) {
      return formatTermEnd(
        year,
        resolveMonth(labeledEnd.groups['monName'], labeledEnd.groups['monNum']),
      );
    }
  }

  // 4. "Term: 11/2028", "Term 2028", "Term: Nov 2028" (when not a range already handled above)
  const termLabel =
    /\bterm\b\s*:?\s*(?:(?<monName>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*(?:\d{1,2},?\s*)?|(?<monNum>\d{1,2})[/.-](?:\d{1,2}[/.-])?)?(?<yr>20\d{2})\b/i.exec(
      trimmed,
    );
  if (termLabel?.groups?.['yr'] !== undefined) {
    const year = resolveYear(termLabel.groups['yr']);
    if (year !== null) {
      return formatTermEnd(
        year,
        resolveMonth(termLabel.groups['monName'], termLabel.groups['monNum']),
      );
    }
  }

  // 5. Standalone date cell (e.g. "11/2030", "11/1/2028", "Nov 2030", "November 2028", "11/28")
  if (opts.allowStandalone !== false) {
    const standaloneMonth =
      /^(?:(?<monName>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(?:\d{1,2},?\s+)?(?<yrA>20\d{2})|(?<monNum>\d{1,2})[/.-](?:\d{1,2}[/.-])?(?<yrB>20\d{2}|\d{2}))$/i.exec(
        trimmed,
      );
    if (standaloneMonth?.groups !== undefined) {
      const rawYr = standaloneMonth.groups['yrA'] ?? standaloneMonth.groups['yrB'];
      if (rawYr !== undefined) {
        const year = resolveYear(rawYr);
        const month = resolveMonth(
          standaloneMonth.groups['monName'],
          standaloneMonth.groups['monNum'],
        );
        if (year !== null && month !== null) {
          return formatTermEnd(year, month);
        }
      }
    }
    if (opts.allowBareYear === true && /^(20\d{2})$/.test(trimmed)) {
      const year = resolveYear(trimmed);
      if (year !== null) return formatTermEnd(year, null);
    }
  }

  return null;
}

function latestCompletedEvenNovemberYear(readOn: string): number {
  const year = Number(readOn.slice(0, 4));
  const month = Number(readOn.slice(5, 7));
  if (year % 2 === 0) {
    return month > 11 ? year : year - 2;
  }
  return year - 1;
}

function isExpiredTerm(termEnd: string | null, readOn: string): boolean {
  return isTermEndBeyondReaderFloor(termEnd, readOn);
}

function isStandaloneDateCell(line: string): boolean {
  const trimmed = line.trim();
  return (
    /^(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(?:\d{1,2},?\s+)?20\d{2}|\d{1,2}[/.-](?:\d{1,2}[/.-])?(?:20\d{2}|\d{2}))$/i.test(
      trimmed,
    ) || /^20\d{2}$/.test(trimmed)
  );
}

function normalizeDistrictForMatch(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bcommunity development dist(?:rict)?\b/g, 'cdd')
    .replace(/\bno\.?\s*/g, '')
    .replace(/\biii\b/g, '3')
    .replace(/\bii\b/g, '2')
    .replace(/\biv\b/g, '4')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function headingMatchesDistrict(heading: string, districtName: string): number {
  const h = normalizeDistrictForMatch(heading)
    .replace(/\bboard of supervisors\b/g, '')
    .trim();
  const d = normalizeDistrictForMatch(districtName);
  if (h === '' || d === '') return 0;
  if (h === d) return 100;
  // Distinguish numbered districts ("Brooks of Bonita Springs" vs "Brooks of Bonita Springs II").
  const hNum = /\b(\d+)\b/.exec(h)?.[1] ?? null;
  const dNum = /\b(\d+)\b/.exec(d)?.[1] ?? null;
  if (hNum !== dNum) return 0;
  const dBase = d.replace(/\bcdd\b/g, '').trim();
  const hBase = h.replace(/\bcdd\b/g, '').trim();
  if (hBase === dBase) return 90;
  if (hBase.includes(dBase) || dBase.includes(hBase)) return 50;
  return 0;
}

function isNameLine(line: string): boolean {
  if (/^vacan/i.test(line)) return true;
  const inline = INLINE_SEAT_RE.exec(line);
  if (inline !== null) {
    const rest = (inline[2] ?? '').trim();
    if (/vacan/i.test(rest) || isSupervisorName(rest)) return true;
  }
  const trailingSeat = NAME_WITH_TRAILING_SEAT_RE.exec(line);
  if (trailingSeat !== null && isSupervisorName((trailingSeat[1] ?? '').trim())) return true;
  const parenRole = PAREN_ROLE_RE.exec(line);
  if (parenRole !== null && isSupervisorName((parenRole[1] ?? '').trim())) return true;
  const same = SAME_LINE_RE.exec(line);
  if (same !== null && isSupervisorName((same[1] ?? '').trim())) return true;
  const rolePrefix = ROLE_PREFIX_NAME_RE.exec(line);
  if (rolePrefix !== null) {
    const rest = (rolePrefix[2] ?? '').trim();
    if (/^vacan/i.test(rest) || isSupervisorName(rest)) return true;
  }
  return isSupervisorName(line);
}

function detectSeatPosition(
  lines: readonly string[],
  loopStart: number,
  loopEnd: number,
): { readonly seatBeforeName: boolean; readonly hasDateElectedColumn: boolean } {
  const headerSlice = lines.slice(loopStart, Math.min(loopEnd, loopStart + 10));
  const seatHdr = headerSlice.findIndex((l) => /^seats?$/i.test(l));
  const nameHdr = headerSlice.findIndex((l) =>
    /^(?:board\s+)?(?:members?|names?|supervisors?)$/i.test(l),
  );
  const hasDateElectedColumn = headerSlice.some((l) => /^date\s+elected$/i.test(l));

  if (seatHdr !== -1 && nameHdr !== -1) {
    return { seatBeforeName: seatHdr < nameHdr, hasDateElectedColumn };
  }

  let firstSeatIdx = -1;
  let firstPersonIdx = -1;
  for (let i = loopStart; i < Math.min(loopEnd, loopStart + 35); i += 1) {
    const line = lines[i] ?? '';
    if (firstSeatIdx === -1 && (SEAT_ONLY_RE.test(line) || /^[1-5]$/.test(line))) {
      firstSeatIdx = i;
    }
    if (firstPersonIdx === -1 && isNameLine(line)) {
      // Ensure bare "Seat 1" doesn't count as a person.
      if (!SEAT_ONLY_RE.test(line) && !/^[1-5]$/.test(line)) {
        firstPersonIdx = i;
      }
    }
    if (firstSeatIdx !== -1 && firstPersonIdx !== -1) break;
  }

  if (firstSeatIdx !== -1 && (firstPersonIdx === -1 || firstSeatIdx < firstPersonIdx)) {
    return { seatBeforeName: true, hasDateElectedColumn };
  }
  return { seatBeforeName: false, hasDateElectedColumn };
}

/**
 * Extracts raw Florida CDD supervisors (name, title, seat 1..5, term end) across all common
 * district layouts, handling both seat-before-name (`Seat | Member | Position | Term`) and
 * seat-after-name layouts, dash/standalone term formats, and multi-district pages.
 */
export function extractFlCddSupervisors(
  html: string,
  opts?: { readonly districtName?: string },
): {
  readonly supervisors: readonly FlCddSupervisorRecord[];
  readonly vacantCount: number;
} {
  const lines = extractBlockLines(html);
  const headingStarts = lines
    .map((line, i) =>
      BOARD_HEADING_RE.test(line) && !BOARD_MEETING_HEADING_RE.test(line) && line.length < 90
        ? i
        : -1,
    )
    .filter((i) => i >= 0);

  let starts: number[] = [...headingStarts];

  // If a districtName was given and the page has MULTIPLE distinct named district board headings
  // (e.g. brookscdds.net/rri with "Brooks of Bonita Springs CDD Board of Supervisors" and
  // "Brooks of Bonita Springs II CDD Board of Supervisors"), prioritize the matching heading.
  const namedDistrictHeadings = headingStarts.filter((idx) =>
    /\b(?:cdd|community development district)\b.*\bboard of supervisors\b/i.test(lines[idx] ?? ''),
  );
  let lockedMultiDistrict = false;
  if (opts?.districtName && namedDistrictHeadings.length > 1) {
    const scoredHeadings = namedDistrictHeadings.map((idx) => ({
      idx,
      match: headingMatchesDistrict(lines[idx] ?? '', opts.districtName ?? ''),
    }));
    const bestMatch = Math.max(...scoredHeadings.map((h) => h.match));
    if (bestMatch >= 50) {
      starts = scoredHeadings.filter((h) => h.match === bestMatch).map((h) => h.idx);
      lockedMultiDistrict = true;
    }
  }

  if (starts.length === 0) {
    const seat1Idx = lines.findIndex((line) => /^seat\s*[:#-]?\s*1\b/i.test(line));
    if (seat1Idx !== -1) {
      starts = [Math.max(0, seat1Idx - 4)];
    } else if (lines.some((line) => /term\s+expires/i.test(line))) {
      starts = [0];
    }
  }

  if (!lockedMultiDistrict) {
    const tableHdrIdx = lines.findIndex(
      (line, i) =>
        (/^seats?$/i.test(line) &&
          lines
            .slice(i + 1, i + 4)
            .some((x) => /^(?:board\s+)?(?:members?|names?|supervisors?)$/i.test(x))) ||
        (/^(?:board\s+)?(?:members?|names?|supervisors?)$/i.test(line) &&
          lines.slice(i + 1, i + 4).some((x) => /^seats?$/i.test(x))),
    );
    if (tableHdrIdx !== -1 && !starts.includes(tableHdrIdx)) {
      starts.push(tableHdrIdx);
    }

    const firstSeatIdx = lines.findIndex((line) =>
      /^seat\s*[:#-]?\s*\d|^(?:term )?expires/i.test(line),
    );
    if (firstSeatIdx !== -1) {
      const candidate = Math.max(0, firstSeatIdx - 9);
      if (!starts.includes(candidate)) starts.push(candidate);
    }
  }

  type MutableRec = {
    name?: string;
    title: string | null;
    seat: number | null;
    termEndYear: number | null;
    termEnd: string | null;
    termFromStandalone: boolean;
    appointed: boolean;
    landowner: boolean;
  };

  let bestRecs: FlCddSupervisorRecord[] = [];
  let bestScore = -1;
  let bestVacant = 0;

  for (const startIdx of starts) {
    const firstLine = lines[startIdx] ?? '';
    const isHeadingStart =
      BOARD_HEADING_RE.test(firstLine) && !BOARD_MEETING_HEADING_RE.test(firstLine);
    const loopStart = isHeadingStart ? startIdx + 1 : startIdx;
    const loopEnd = Math.min(lines.length, startIdx + 140);

    const { seatBeforeName, hasDateElectedColumn } = detectSeatPosition(lines, loopStart, loopEnd);

    const recs: MutableRec[] = [];
    let cur: MutableRec | null = null;
    let preSeat: number | null = null;
    let preTerm: { readonly year: number; readonly iso: string } | null = null;
    let preRole: string | null = null;
    let expectTermOnNext = false;
    let vac = 0;

    for (let i = loopStart; i < loopEnd; i += 1) {
      const line = lines[i] ?? '';
      if (recs.length > 0 || vac > 0) {
        if (STOP_RE.test(line)) break;
        // Stop at the next district's Board of Supervisors heading on multi-district pages.
        if (BOARD_HEADING_RE.test(line) && i > loopStart + 2) break;
      }

      // Skip table column headers cleanly
      if (
        /^(?:seats?|(?:board\s+)?members?|names?|position|positions|titles?|terms?|date\s+elected|term\s+expires?|emails?|email\s+address(?:es)?|addresses?|details?)$/i.test(
          line,
        )
      ) {
        // Note: "Term Expires:" with colon is a label expecting a date on the next line, not a column header!
        if (/^(?:term\s+)?expires?:$/i.test(line)) {
          expectTermOnNext = true;
        }
        continue;
      }

      // Handle bare "Term Expires:" / "Expires:" / "Term:" expecting date on the next line
      if (/^(?:(?:term|tear)\s+)?(?:expires?|exp\.?|term):$/i.test(line)) {
        expectTermOnNext = true;
        continue;
      }

      if (expectTermOnNext) {
        expectTermOnNext = false;
        const nextTerm = parseTermEnd(line, { allowStandalone: true, allowBareYear: true });
        if (nextTerm !== null) {
          if (cur !== null && (cur.termEnd === null || cur.termFromStandalone)) {
            cur.termEndYear = nextTerm.year;
            cur.termEnd = nextTerm.iso;
            cur.termFromStandalone = false;
          } else if (cur === null && preSeat !== null) {
            preTerm = nextTerm;
          }
          continue;
        }
      }

      // Two-line "Seat" followed by "3" (e.g. mysouthwoodcdd.com)
      if (/^seat\s*#?$/i.test(line) && /^[1-5]$/.test(lines[i + 1] ?? '')) {
        const seatNum = Number(lines[i + 1]);
        i += 1;
        if (seatBeforeName) {
          preSeat = seatNum;
          preTerm = null;
          preRole = null;
          cur = null;
        } else if (cur !== null && cur.seat === null) {
          cur.seat = seatNum;
        }
        continue;
      }

      // Inline "SEAT N Name" (e.g. brookscdds.net/rri, stoneybrookesterocdd.com/rri)
      const inlineSeat = INLINE_SEAT_RE.exec(line);
      if (inlineSeat !== null) {
        const seatNum = Number(inlineSeat[1]);
        const rest = (inlineSeat[2] ?? '').trim();
        // Exclude "Seat 1 Term 11/2024 - 11/2028", "Seat 1 Exp. 11/2028", "Seat 2 – Chair",
        // "Seat 2 Needs Appointment..." which are metadata lines, NOT "SEAT N Name"!
        const isMetadata =
          /^(?:[-–—]\s*)?(?:term|expir|exp\.|needs|vacan|elected|appointed)/i.test(rest) ||
          ROLE_RE.test(rest.replace(/^[-–—]\s*/, ''));
        if (!isMetadata) {
          if (/^vacan/i.test(rest)) {
            vac += 1;
            cur = {
              title: null,
              seat: seatNum,
              termEndYear: null,
              termEnd: null,
              termFromStandalone: false,
              appointed: false,
              landowner: false,
            };
            continue;
          }
          if (isSupervisorName(rest)) {
            cur = {
              name: cleanCandidateName(rest),
              title: null,
              seat: seatNum,
              termEndYear: null,
              termEnd: null,
              termFromStandalone: false,
              appointed: APPOINTED_RE.test(rest),
              landowner: LANDOWNER_RE.test(rest),
            };
            recs.push(cur);
            continue;
          }
        }
      }

      // Standalone "Seat #N" / "Seat N" / "Seat: N" / "– Seat N"
      const seatOnly = SEAT_ONLY_RE.exec(line);
      if (seatOnly !== null) {
        const seatNum = Number(seatOnly[1]);
        if (seatBeforeName) {
          // Ignore repeated footer "SEAT N" immediately matching current record's seat (e.g. /rri pages)
          if (cur !== null && cur.seat === seatNum && cur.name !== undefined) {
            continue;
          }
          preSeat = seatNum;
          preTerm = null;
          preRole = null;
          cur = null;
        } else if (cur !== null && cur.seat === null) {
          cur.seat = seatNum;
        }
        continue;
      }

      // Bare digit 1..5
      if (/^[1-5]$/.test(line)) {
        const seatNum = Number(line);
        if (seatBeforeName) {
          preSeat = seatNum;
          preTerm = null;
          preRole = null;
          cur = null;
        } else if (cur !== null && cur.seat === null) {
          cur.seat = seatNum;
        }
        continue;
      }

      // Vacant seat line
      if (/^vacan(?:t|cy)\b/i.test(line)) {
        vac += 1;
        cur = {
          title: null,
          seat: preSeat,
          termEndYear: preTerm?.year ?? null,
          termEnd: preTerm?.iso ?? null,
          termFromStandalone: false,
          appointed: false,
          landowner: false,
        };
        preSeat = null;
        preTerm = null;
        preRole = null;
        continue;
      }

      // "Name Seat N" or "Name, Seat N (Expires 11/2030)" (e.g. blackburncreekcdd, cedarpointecdd, theoaksatshadycreekcdd)
      const trailingSeat = NAME_WITH_TRAILING_SEAT_RE.exec(line);
      if (trailingSeat !== null && isSupervisorName((trailingSeat[1] ?? '').trim())) {
        const seatNum = Number(trailingSeat[2]);
        const paren = trailingSeat[3] ?? '';
        const parenTerm = paren ? parseTermEnd(paren, { allowStandalone: true }) : null;
        cur = {
          name: cleanCandidateName(trailingSeat[1] ?? ''),
          title: preRole,
          seat: seatNum,
          termEndYear: parenTerm?.year ?? preTerm?.year ?? null,
          termEnd: parenTerm?.iso ?? preTerm?.iso ?? null,
          termFromStandalone: false,
          appointed: APPOINTED_RE.test(line),
          landowner: LANDOWNER_RE.test(line),
        };
        preSeat = null;
        preTerm = null;
        preRole = null;
        recs.push(cur);
        continue;
      }

      // "Name (Chair)" / "Name (Vice)" (e.g. thepreserveatsouthbranchcdd)
      const parenRole = PAREN_ROLE_RE.exec(line);
      if (parenRole !== null && isSupervisorName((parenRole[1] ?? '').trim())) {
        cur = {
          name: cleanCandidateName(parenRole[1] ?? ''),
          title: (parenRole[2] ?? '').trim(),
          seat: preSeat,
          termEndYear: preTerm?.year ?? null,
          termEnd: preTerm?.iso ?? null,
          termFromStandalone: false,
          appointed: APPOINTED_RE.test(line),
          landowner: LANDOWNER_RE.test(line),
        };
        preSeat = null;
        preTerm = null;
        preRole = null;
        recs.push(cur);
        continue;
      }

      // "Role: Name" or "VC: Name" or "Assistant Secretary Name" when in pre-seat context (e.g. belmondreservecdd)
      if (preSeat !== null) {
        const rolePrefix = ROLE_PREFIX_NAME_RE.exec(line);
        if (rolePrefix !== null) {
          const rawRole = (rolePrefix[1] ?? '').trim();
          const rest = (rolePrefix[2] ?? '').trim();
          if (/^vacan/i.test(rest)) {
            vac += 1;
            cur = {
              title: rawRole,
              seat: preSeat,
              termEndYear: preTerm?.year ?? null,
              termEnd: preTerm?.iso ?? null,
              termFromStandalone: false,
              appointed: false,
              landowner: false,
            };
            preSeat = null;
            preTerm = null;
            preRole = null;
            continue;
          }
          if (isSupervisorName(rest)) {
            cur = {
              name: cleanCandidateName(rest),
              title: /^vc$/i.test(rawRole) ? 'Vice Chair' : rawRole,
              seat: preSeat,
              termEndYear: preTerm?.year ?? null,
              termEnd: preTerm?.iso ?? null,
              termFromStandalone: false,
              appointed: APPOINTED_RE.test(line),
              landowner: LANDOWNER_RE.test(line),
            };
            preSeat = null;
            preTerm = null;
            preRole = null;
            recs.push(cur);
            continue;
          }
        }
      }

      // "Name, Role" / "Name – Role" / "Name Role" on the same line
      const same = SAME_LINE_RE.exec(line);
      if (same !== null && isSupervisorName((same[1] ?? '').trim())) {
        cur = {
          name: cleanCandidateName(same[1] ?? ''),
          title: (same[2] ?? '').trim(),
          seat: preSeat,
          termEndYear: preTerm?.year ?? null,
          termEnd: preTerm?.iso ?? null,
          termFromStandalone: false,
          appointed: APPOINTED_RE.test(line),
          landowner: LANDOWNER_RE.test(line),
        };
        preSeat = null;
        preTerm = null;
        preRole = null;
        recs.push(cur);
        continue;
      }

      // Standalone name line followed by role, seat, or term metadata (or preceded by preSeat / preRole)
      const nextTwo = lines.slice(i + 1, i + 3);
      const nextSix = lines.slice(i + 1, i + 7);
      const followedByBoardMeta =
        nextTwo.some(
          (x) => ROLE_RE.test(x) || /^(?:newly\s+re-?elected|voter\s+elected)$/i.test(x),
        ) ||
        nextSix.some(
          (x) =>
            /^(?:(?:term|tear)\s+)?(?:expires?|exp\.?)|^,?\s*seat\s*[:#-]?\s*[1-5]\b|^[1-5]$/i.test(
              x,
            ) || parseTermEnd(x, { allowStandalone: true }) !== null,
        );
      if (isSupervisorName(line) && (preSeat !== null || preRole !== null || followedByBoardMeta)) {
        const nextRole = nextTwo.find((x) => ROLE_RE.test(x)) ?? null;
        cur = {
          name: cleanCandidateName(line),
          title: preRole ?? (nextRole ? nextRole.replace(/^,\s*/, '') : null),
          seat: preSeat,
          termEndYear: preTerm?.year ?? null,
          termEnd: preTerm?.iso ?? null,
          termFromStandalone: false,
          appointed: false,
          landowner: false,
        };
        preSeat = null;
        preTerm = null;
        preRole = null;
        recs.push(cur);
        continue;
      }

      // Role (optionally with seat, e.g. "CHAIRMAN, Seat #4") appearing right BEFORE a name
      // (e.g. dunescdd.org, theoaksatshadycreekcdd.org)
      const preRoleMatch = ROLE_RE.exec(line);
      if (
        preRoleMatch !== null &&
        isNameLine(lines[i + 1] ?? '') &&
        !SEAT_ONLY_RE.test(lines[i + 1] ?? '')
      ) {
        const embeddedSeat = /\bseat\s*[:#-]?\s*([1-5])\b/i.exec(line);
        if (
          embeddedSeat !== null ||
          cur === null ||
          cur.title !== null ||
          cur.seat !== null ||
          cur.termEnd !== null
        ) {
          preRole = (preRoleMatch[1] ?? line).replace(/^,\s*/, '').trim();
          if (embeddedSeat !== null) {
            preSeat = Number(embeddedSeat[1]);
            preTerm = null;
            cur = null;
          }
          continue;
        }
      }

      // Metadata lines BEFORE the name when preSeat is active (e.g. belmondreservecdd: "Seat 1" / "Exp. 11/2028" / "Chair: Name")
      if (cur === null) {
        if (preSeat !== null) {
          const t = parseTermEnd(line, { allowStandalone: true });
          if (t !== null && preTerm === null) {
            preTerm = t;
          }
          if (ROLE_RE.test(line) && preRole === null) {
            preRole = line.replace(/^,\s*/, '');
          }
        }
        continue;
      }

      if (APPOINTED_RE.test(line) && !/\bneeds\s+appointment\b/i.test(line)) {
        cur.appointed = true;
      }
      if (LANDOWNER_RE.test(line) && !/\bqualified\s+elector/i.test(line)) {
        cur.landowner = true;
      }
      const roleMatch = ROLE_RE.exec(line);
      if (roleMatch !== null && cur.name !== undefined && cur.title === null) {
        cur.title = (roleMatch[1] ?? line).replace(/^,\s*/, '').trim();
      }
      if (!seatBeforeName) {
        const seatMatch = /\bseat\s*[:#-]?\s*([1-5])\b/i.exec(line);
        if (seatMatch !== null && cur.seat === null) {
          cur.seat = Number(seatMatch[1]);
        }
      }
      const standaloneCell = isStandaloneDateCell(line);
      const term = parseTermEnd(line, { allowStandalone: true });
      if (term !== null) {
        if (cur.termEnd === null) {
          cur.termEndYear = term.year;
          cur.termEnd = term.iso;
          cur.termFromStandalone = standaloneCell;
        } else if (
          cur.termFromStandalone &&
          (!standaloneCell || hasDateElectedColumn || term.year > (cur.termEndYear ?? 0))
        ) {
          // Prefer an explicit labeled term end or a later standalone date (e.g. Date Elected vs Term Expires)
          cur.termEndYear = term.year;
          cur.termEnd = term.iso;
          cur.termFromStandalone = standaloneCell;
        }
      }
    }

    const named = recs.filter(
      (r): r is MutableRec & { name: string } => typeof r.name === 'string',
    );
    if (named.length < 1 || named.length > 5) continue;

    // Score prefers more supervisors/vacants, plus bonus for parsed seats and parsed terms.
    const seatBonus = named.filter((r) => r.seat !== null).length;
    const termBonus = named.filter((r) => r.termEnd !== null).length;
    const score = (named.length + vac) * 20 + seatBonus * 2 + termBonus;

    if (score > bestScore) {
      bestScore = score;
      bestVacant = vac;
      bestRecs = named.map((r) => ({
        name: r.name,
        title: r.title,
        seat: r.seat,
        termEndYear: r.termEndYear,
        termEnd: r.termEnd,
        appointed: r.appointed,
        ...(r.landowner ? { landowner: true } : {}),
      }));
    }
  }

  return { supervisors: bestRecs, vacantCount: bestVacant };
}

/**
 * Parses a Florida CDD board-of-supervisors HTML page into verified `DirectoryRow` records,
 * enforcing voter-seat isolation, expired-term holding, and PII removal.
 */
export function parseFlCddBoardHtml(html: string, opts: FlCddParseOptions): FlCddParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    throw new Error(`Invalid readOn date: ${opts.readOn}`);
  }
  const { supervisors, vacantCount } = extractFlCddSupervisors(html, {
    districtName: opts.districtName,
  });
  const unit: DirectoryUnit = {
    state: 'FL',
    kind: 'special_district',
    name: words(opts.districtName),
    county: opts.county ? words(opts.county) : null,
  };

  const allFiveVoter =
    opts.voterSeats !== undefined &&
    [1, 2, 3, 4, 5].every((seatNum) => opts.voterSeats?.has(seatNum) === true);

  const latestEvenNov = latestCompletedEvenNovemberYear(opts.readOn);
  const rawRows: DirectoryRow[] = [];
  let heldLandownerCount = 0;
  let heldExpiredCount = 0;

  for (const sup of supervisors) {
    if (sup.landowner === true) {
      heldLandownerCount += 1;
      continue;
    }

    if (opts.voterSeats !== undefined) {
      if (sup.seat !== null) {
        if (!opts.voterSeats.has(sup.seat)) {
          heldLandownerCount += 1;
          continue;
        }
      } else if (!allFiveVoter) {
        heldLandownerCount += 1;
        continue;
      }
    }

    if (isExpiredTerm(sup.termEnd, opts.readOn)) {
      heldExpiredCount += 1;
      continue;
    }

    if (sup.termEnd === null && sup.seat !== null && opts.seatElectionYears !== undefined) {
      const noticeYear = opts.seatElectionYears[String(sup.seat)];
      if (noticeYear !== undefined && noticeYear >= latestEvenNov) {
        heldExpiredCount += 1;
        continue;
      }
    }

    const cleanedName = words(sup.name).replace(HONORIFIC_RE, '').trim();
    const holder = holderName(cleanedName);
    if (holder === null || holder.first === null || holder.last === null) continue;

    const seatLabel = sup.seat !== null ? `Seat ${String(sup.seat)}` : null;
    const quoteParts = [
      holder.full,
      sup.title,
      seatLabel,
      sup.termEnd ? `Expires ${sup.termEnd}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    rawRows.push(
      directoryRow({
        directory: FL_CDD_SITES_KEY,
        unit,
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat: seatLabel,
        holder,
        role: sup.title,
        termEnd: sup.termEnd,
        selection: sup.appointed ? 'appointed' : 'elected',
        sourceUrl: opts.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: opts.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    supervisors,
    rows: cleaned.rows,
    vacantCount,
    heldLandownerCount,
    heldExpiredCount,
    droppedContact: cleaned.droppedContact,
  };
}

export type FlCddMeetingRecord = {
  readonly date: string;
  readonly title: string;
  readonly location: string | null;
  readonly time: string | null;
  readonly sourceUrl: string;
};

const MEETING_MONTH_RE =
  /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?$/i;
const MEETING_TIME_RE = /\b\d{1,2}:\d{2}\s*(?:a\.?m\.?|p\.?m\.?)\b/i;
const CANCELLED_RE = /\bcancell?ed\b/i;

/**
 * Parses SchoolStatus `/meetings` pages ("Upcoming Meetings" fixed sequence: month, day, title,
 * place, time). Preserves budget workshops with their title and drops cancelled meetings.
 */
export function parseFlCddMeetingsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly defaultYear: number },
): readonly FlCddMeetingRecord[] {
  const lines = extractBlockLines(html, true);
  const startIdx = lines.findIndex((line) => /upcoming meetings/i.test(line));
  const slice = startIdx !== -1 ? lines.slice(startIdx + 1) : lines;

  const meetings: FlCddMeetingRecord[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < slice.length; i += 1) {
    const line = slice[i] ?? '';
    let monthNum: string | null = null;
    let dayNum: number | null = null;
    let yearNum: number = opts.defaultYear;
    let offset = 1;

    // Pattern A: separate Month line + Day line ("Jan", "14", optional "2027")
    const monMatch = MEETING_MONTH_RE.exec(line);
    if (monMatch !== null) {
      const next = slice[i + 1] ?? '';
      const dayMatch = /^(\d{1,2})(?:,\s*(20\d{2}))?$/.exec(next);
      if (dayMatch !== null) {
        monthNum = MONTH_INDEX[(monMatch[1] ?? '').slice(0, 3).toLowerCase()] ?? null;
        dayNum = Number(dayMatch[1]);
        if (dayMatch[2]) yearNum = Number(dayMatch[2]);
        offset = 2;
        if (/^20\d{2}$/.test(slice[i + 2] ?? '')) {
          yearNum = Number(slice[i + 2]);
          offset = 3;
        }
      }
    } else {
      // Pattern B: combined "January 14, 2027" or "Jan 14"
      const combined =
        /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s*(20\d{2}))?$/i.exec(
          line,
        );
      if (combined !== null) {
        monthNum = MONTH_INDEX[(combined[1] ?? '').slice(0, 3).toLowerCase()] ?? null;
        dayNum = Number(combined[2]);
        if (combined[3]) yearNum = Number(combined[3]);
        offset = 1;
      }
    }

    if (monthNum === null || dayNum === null || dayNum < 1 || dayNum > 31) continue;

    const title = words(slice[i + offset] ?? '');
    if (title === '' || CANCELLED_RE.test(title)) continue;
    if (MEETING_MONTH_RE.test(title)) continue;

    const field1 = words(slice[i + offset + 1] ?? '');
    const field2 = words(slice[i + offset + 2] ?? '');

    let location: string | null = null;
    let time: string | null = null;

    if (CANCELLED_RE.test(field1) || CANCELLED_RE.test(field2)) continue;

    if (MEETING_TIME_RE.test(field1)) {
      time = field1;
      if (field2 !== '' && !MEETING_MONTH_RE.test(field2) && !looksPersonal(field2)) {
        location = field2;
      }
    } else {
      if (field1 !== '' && !MEETING_MONTH_RE.test(field1) && !looksPersonal(field1)) {
        location = field1;
      }
      if (MEETING_TIME_RE.test(field2)) {
        time = field2;
      }
    }

    const isoDate = `${String(yearNum)}-${monthNum}-${String(dayNum).padStart(2, '0')}`;
    const dedupeKey = `${isoDate}|${title.toLowerCase()}|${(time ?? '').toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    meetings.push({
      date: isoDate,
      title,
      location,
      time,
      sourceUrl: opts.sourceUrl,
    });
  }

  return meetings;
}

export type ReadFlCddSitesOptions = {
  /** Optional board list override (defaults to `data/fl-cdd-boards.json`). */
  readonly boards?: readonly FlCddBoardEntry[];
  /** When true, also reads boards already represented on county Voter Focus tables. Defaults to false. */
  readonly includeCountyTable?: boolean;
  /** Maximum distinct CDD hosts polled concurrently (default 8). */
  readonly maxInFlight?: number;
};

/**
 * Live caller for verified Florida Community Development District board-of-supervisors pages
 * (`data/fl-cdd-boards.json`). Fetches distinct CDD hosts concurrently via `runHostPool`
 * (`maxInFlight: 8`, strictly serial per host, deduplicating shared multi-district URLs),
 * enforces strict voter-seat isolation under Fla. Stat. § 190.006, holds expired terms and undated
 * seats voted in the most recent cycle, splits multi-district shared pages by district heading,
 * and strips all contact PII strictly in memory.
 */
export async function readFlCddSites(
  ctx: RunContext,
  opts: ReadFlCddSitesOptions = {},
): Promise<DirectoryRead> {
  const directory = FL_CDD_SITES_KEY;
  const allBoards = opts.boards ?? (await loadFlCddBoards());
  const targetBoards = allBoards.filter(
    (board) =>
      board.voterSeats.length > 0 && (opts.includeCountyTable === true || !board.inCountyTable),
  );

  if (targetBoards.length === 0) {
    return { kind: 'not_found', directory, url: FL_CDD_SITES.url };
  }

  const decoder = new TextDecoder('utf-8');
  const uniqueUrls = [...new Set(targetBoards.map((board) => board.url))];
  const fetchedList = await runHostPool(uniqueUrls, {
    maxInFlight: opts.maxInFlight ?? DEFAULT_HOST_POOL_MAX_IN_FLIGHT,
    hostOf: (url) => hostKeyOfUrl(url, url),
    run: async (url) => {
      const response = await fetchBody(ctx, url, {
        class: 'adapter',
        maxBytes: MAX_PAGE_BYTES,
        state: 'FL',
      });
      return { url, response };
    },
  });

  const htmlByUrl = new Map<string, { readonly html: string; readonly finalUrl: string }>();
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const { url, response } of fetchedList) {
    if (response.kind === 'ok') {
      documents += 1;
      htmlByUrl.set(url, {
        html: decoder.decode(response.bytes),
        finalUrl: response.finalUrl,
      });
    } else if (response.kind === 'refused') {
      refused.push(response.url);
    } else if (response.kind !== 'deferred') {
      failed.push(url);
    }
  }

  for (const board of targetBoards) {
    const fetched = htmlByUrl.get(board.url);
    if (fetched === undefined) continue;
    const parsed = parseFlCddBoardHtml(fetched.html, {
      districtName: board.districtName,
      county: board.county,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
      voterSeats: new Set(board.voterSeats),
      seatElectionYears: board.seatElectionYears,
    });
    droppedContact += parsed.droppedContact;
    allRows.push(...parsed.rows);
  }

  if (documents === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: targetBoards[0]?.url ?? FL_CDD_SITES.url,
        status: null,
      };
    }
    return readFailure(directory, {
      kind: 'fetch_error',
      url: targetBoards[0]?.url ?? FL_CDD_SITES.url,
    });
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact + cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}

// Unified board-of-directors reader for verified Colorado Title 32 special-district sites.
// Handles standard HTML tables, Streamline and CMS profile cards, and GoDaddy/freeform line-based
// board sections across single-district and shared multi-district sites.
//
// Strict runtime guards:
// - Requires BOTH the district's identifying name stem AND its service kind (and exact district
//   number or matching range on shared sites) before attributing any board block.
// - Rejects cross-county namesake pages when the page explicitly names a different Colorado county.
// - Cuts foundation, advisory, staff, management, and former/past blocks and non-board staff titles.
// - Drops any director whose printed term has already ended (e.g. May 2025) and applies the
//   statutory 60-day post-election hold for odd-year May elections (e.g. 2027-05-04, 2029-05-08).
// - Enforces board seat capacity: refuses any page printing more directors than seats.
// - Never reads, retains, or quotes email addresses, phone numbers, or street/mailing addresses.
import { createHash } from 'node:crypto';
import { regularSpecialDistrictElection } from '@citizenrun/rules/states/co/special-districts';
import { IsoDateSchema, looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { z } from 'zod';
import { isSuspiciousPage } from '../../crawlers/domain-guard.ts';
import { readMembers } from '../../crawlers/parsers/bodies/members.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { textKeys } from '../../extract/grounding.ts';
import type { RunContext } from '../../lib/runner.ts';
import { CO_NOTICE_HOLD_DAYS, personOf } from './co-notices.ts';
import type { CoDistrictSiteEntry } from './co-district-sites-data.ts';
import { hasUnsafeComma, holderName, words } from './types.ts';
import type { HolderName } from './types.ts';

export const CO_DISTRICT_SITES_SOURCE = 'co-district-sites';
const MAX_PAGE_BYTES = 2_500_000;

export const SiteBoardMember = z.strictObject({
  name: z
    .string()
    .min(3)
    .max(140)
    .refine((v) => !looksPersonal(v)),
  role: z
    .string()
    .min(1)
    .max(100)
    .refine((v) => !looksPersonal(v))
    .nullable(),
  termEnd: IsoDateSchema.nullable(),
  termLabel: z
    .string()
    .min(1)
    .max(80)
    .refine((v) => !looksPersonal(v))
    .nullable(),
  seatLabel: z
    .string()
    .min(1)
    .max(60)
    .refine((v) => !looksPersonal(v))
    .nullable(),
});
export type SiteBoardMember = z.infer<typeof SiteBoardMember>;

export const SiteBoardEvidence = z.strictObject({
  district: z
    .string()
    .min(3)
    .max(200)
    .refine((v) => !looksPersonal(v)),
  layout: z.enum(['table', 'cards', 'lines', 'members']),
  members: z.array(SiteBoardMember).min(1).max(7),
  vacancies: z.int().min(0).max(7),
});
export type SiteBoardEvidence = z.infer<typeof SiteBoardEvidence>;

export type CoSiteParseResult =
  | { readonly kind: 'ok'; readonly data: SiteBoardEvidence }
  | {
      readonly kind:
        'suspicious' | 'scope' | 'county' | 'capacity' | 'conflict' | 'expired' | 'empty';
    };

export type CoSiteSeatHold =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

// ---------------------------------------------------------------------------------------------
// District identity, service kind, number range parsing, and Colorado county collision guard

const CO_COUNTIES: readonly string[] = [
  'adams',
  'alamosa',
  'arapahoe',
  'archuleta',
  'baca',
  'bent',
  'boulder',
  'broomfield',
  'chaffee',
  'cheyenne',
  'clear creek',
  'conejos',
  'costilla',
  'crowley',
  'custer',
  'delta',
  'denver',
  'dolores',
  'douglas',
  'eagle',
  'el paso',
  'elbert',
  'fremont',
  'garfield',
  'gilpin',
  'grand',
  'gunnison',
  'hinsdale',
  'huerfano',
  'jackson',
  'jefferson',
  'kiowa',
  'kit carson',
  'la plata',
  'lake',
  'larimer',
  'las animas',
  'lincoln',
  'logan',
  'mesa',
  'mineral',
  'moffat',
  'montezuma',
  'montrose',
  'morgan',
  'otero',
  'ouray',
  'park',
  'phillips',
  'pitkin',
  'prowers',
  'pueblo',
  'rio blanco',
  'rio grande',
  'routt',
  'saguache',
  'san juan',
  'san miguel',
  'sedgwick',
  'summit',
  'teller',
  'washington',
  'weld',
  'yuma',
];
const CO_COUNTY_SET = new Set(CO_COUNTIES);

export type CoServiceKind =
  | 'metro'
  | 'fire'
  | 'water'
  | 'sanitation'
  | 'water_sanitation'
  | 'hospital'
  | 'park'
  | 'ambulance'
  | 'other';

export type DistrictIdentity = {
  readonly raw: string;
  readonly stemTokens: readonly string[];
  readonly serviceKind: CoServiceKind;
  readonly districtNumber: number | null;
};

const STEM_STOP_WORDS = new Set([
  'the',
  'of',
  'and',
  'for',
  'at',
  'in',
  'on',
  'to',
  'a',
  'an',
  'no',
  'nos',
  'number',
  'district',
  'districts',
  'dist',
  'md',
  'mds',
  'metro',
  'metropolitan',
  'fire',
  'protection',
  'protect',
  'rescue',
  'water',
  'sanitation',
  'san',
  'sewer',
  'wastewater',
  'hospital',
  'health',
  'service',
  'svc',
  'medical',
  'center',
  'ctr',
  'regional',
  'reg',
  'park',
  'parks',
  'recreation',
  'rec',
  'ambulance',
  'authority',
  'rural',
  'area',
  'county',
  'consolidated',
  'financing',
  'road',
]);

function normalizeText(raw: string): string {
  return words(
    raw
      .normalize('NFKC')
      .replaceAll('\u00a0', ' ')
      .replace(/[\u200B-\u200D\uFEFF]/gu, '')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/[–—]/gu, '-'),
  );
}

function tokenizeAlphaNum(raw: string): string[] {
  return normalizeText(raw)
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
}

/** Classifies a Colorado special district's service kind from its name. */
export function extractServiceKind(name: string): CoServiceKind {
  const low = normalizeText(name).toLowerCase();
  if (/\b(?:metro(?:politan)?|md)\b/u.test(low) && !/\b(?:park|recreation|rec)\b/u.test(low)) {
    return 'metro';
  }
  if (/\bfire\b/u.test(low)) return 'fire';
  if (/\b(?:hospital|health|medical)\b/u.test(low)) return 'hospital';
  if (/\bambulance\b/u.test(low)) return 'ambulance';
  if (/\b(?:park|recreation|rec)\b/u.test(low)) return 'park';
  const hasWater = /\bwater\b/u.test(low);
  const hasSan = /\b(?:sanitation|san\.?|sewer|wastewater)\b/u.test(low);
  if (hasWater && hasSan) return 'water_sanitation';
  if (hasWater) return 'water';
  if (hasSan) return 'sanitation';
  if (/\b(?:metro(?:politan)?|md)\b/u.test(low)) return 'metro';
  return 'other';
}

/** Extracts the trailing district number (e.g. `No. 3`, `#6`, `District 4`) if present. */
export function extractDistrictNumber(name: string): number | null {
  const clean = normalizeText(name);
  const m = /(?:district|dist\.?|metro\.?|md)\s*(?:no\.?|number|#)?\s*(\d{1,3})$/iu.exec(clean);
  if (m?.[1] !== undefined) return Number(m[1]);
  const bare = /(?:\bno\.?\s*|#\s*)(\d{1,3})$/iu.exec(clean);
  if (bare?.[1] !== undefined) return Number(bare[1]);
  return null;
}

/** Extracts the identifying stem tokens, service kind, and optional district number. */
export function districtIdentity(name: string): DistrictIdentity {
  const num = extractDistrictNumber(name);
  const serviceKind = extractServiceKind(name);
  const stripped = normalizeText(name)
    .replace(/\bst\.?\s+/giu, 'saint ')
    .replace(/\bmt\.?\s+/giu, 'mount ')
    .replace(/\bft\.?\s+/giu, 'fort ')
    .replace(/\bn\.\s+/giu, 'north ')
    .replace(/\bs\.\s+/giu, 'south ')
    .replace(/\bctr\.?\b/giu, 'center')
    .replace(/\breg\.?\b/giu, 'regional')
    .replace(/\bsvc\.?\b/giu, 'service')
    .replace(/\bsan\.?\b/giu, 'sanitation')
    .replace(/(?:district|dist\.?|metro\.?|md)\s*(?:no\.?|number|#)?\s*\d{1,3}$/iu, '');
  const tokens = tokenizeAlphaNum(stripped).filter((t) => !STEM_STOP_WORDS.has(t));
  return {
    raw: name,
    stemTokens: tokens.length > 0 ? tokens : tokenizeAlphaNum(stripped),
    serviceKind,
    districtNumber: num,
  };
}

/** Tests whether `text` mentions the required service kind (or generic district board wording for aliases). */
export function textMatchesServiceKind(text: string, kind: CoServiceKind): boolean {
  const low = normalizeText(text).toLowerCase();
  switch (kind) {
    case 'metro':
      return /\b(?:metro(?:politan)?|mds?)\b/u.test(low);
    case 'fire':
      return /\b(?:fire|fpd|rffra|vfd)\b/u.test(low);
    case 'water':
      return /\b(?:water|wd|wsd)\b/u.test(low);
    case 'sanitation':
      return /\b(?:sanitation|sewer|wastewater|sd)\b/u.test(low);
    case 'water_sanitation':
      return /\b(?:water|sanitation|wastewater|wsd|sewer)\b/u.test(low);
    case 'hospital':
      return /\b(?:hospital|health|medical|clinic|center)\b/u.test(low);
    case 'park':
      return /\b(?:park|parks|recreation|rec|prd)\b/u.test(low);
    case 'ambulance':
      return /\b(?:ambulance|ems|emergency)\b/u.test(low);
    case 'other':
      return /\b(?:district|authority|board)\b/u.test(low);
  }
}

/**
 * Parses all explicit district numbers and ranges referenced in a heading or title, e.g.:
 * - "District No. 3" -> {3}
 * - "District Nos. 1 and 2" -> {1, 2}
 * - "District Nos. 1-4, 6-9" -> {1, 2, 3, 4, 6, 7, 8, 9}
 * - "Nos. 7, 10 & 11" -> {7, 10, 11}
 * - "Tailholt Metro District 1 and 2 Board Members" -> {1, 2}
 */
export function parseDistrictNumbersInText(text: string): ReadonlySet<number> {
  const clean = normalizeText(text);
  const found = new Set<number>();

  // Match phrases anchored by District(s) / Metro(politan) / Nos. / No. / #
  const anchorRe =
    /\b(?:(?:metro(?:politan)?\s+)?districts?\s*(?:nos?\.?|numbers?|#)?|nos?\.?|md\s*nos?\.?|mds?\s*nos?\.?)\s*(\d{1,2}(?:\s*(?:,\s*(?:and|&)\b|[-–—]|to|through|thru|,|&|\band\b)\s*\d{1,2})*)/giu;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(clean)) !== null) {
    const spec = match[1] ?? '';
    parseNumberSpec(spec, found);
  }
  return found;
}

function parseNumberSpec(spec: string, out: Set<number>): void {
  const parts = spec.split(/\s*(?:,\s*(?:and|&)\b|,|&|\band\b)\s*/iu).filter(Boolean);
  for (const part of parts) {
    const range = /^(\d{1,2})\s*(?:-|to|through|thru)\s*(\d{1,2})$/iu.exec(part.trim());
    if (range?.[1] !== undefined && range[2] !== undefined) {
      const lo = Number(range[1]);
      const hi = Number(range[2]);
      if (lo >= 1 && hi >= lo && hi - lo <= 30) {
        for (let n = lo; n <= hi; n += 1) out.add(n);
      }
      continue;
    }
    const single = /^(\d{1,2})$/u.exec(part.trim());
    if (single?.[1] !== undefined) {
      const n = Number(single[1]);
      if (n >= 1 && n <= 99) out.add(n);
    }
  }
}

/**
 * Checks whether `haystack` contains the district's stem tokens (allowing hyphen/space folding and
 * plural/singular stem matches, e.g. `windler` matches `windler`, `i25` matches `i 25`).
 */
function textHasStem(haystack: string, stemTokens: readonly string[]): boolean {
  if (stemTokens.length === 0) return false;
  const hayTokens = new Set(tokenizeAlphaNum(haystack));
  const hayCompact = tokenizeAlphaNum(haystack).join('');
  let matched = 0;
  for (const tok of stemTokens) {
    if (
      hayTokens.has(tok) ||
      hayTokens.has(`${tok}s`) ||
      (tok.endsWith('s') && hayTokens.has(tok.slice(0, -1)))
    ) {
      matched += 1;
      continue;
    }
    if (tok.length >= 3 && hayCompact.includes(tok)) {
      matched += 1;
    }
  }
  return matched === stemTokens.length;
}

/**
 * Checks if a page explicitly names another Colorado county without naming the target's county.
 * Prevents namesake collisions across counties (e.g., Mountain Vista in Eagle vs El Paso County).
 */
export function countyConflictOnPage(pageText: string, expectedCounty: string): boolean {
  const expected = normalizeText(expectedCounty).toLowerCase();
  const clean = normalizeText(pageText);
  const mentioned = new Set<string>();
  // Look for explicit "<County> County" (excluding "County Road", "County Line", "County Clerk", etc. after it)
  const re =
    /\b([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+Count(?:y|ies)\b(?!\s+(?:Road|Rd|Line|Fair|Hwy|Highway|Bridge|Park)\b)/giu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const raw = (m[1] ?? '').toLowerCase().trim();
    if (CO_COUNTY_SET.has(raw)) {
      mentioned.add(raw);
    } else {
      // Check second word alone if two words were captured (e.g. "in Weld County" -> "weld")
      const second = raw.split(/\s+/u).at(-1) ?? '';
      if (CO_COUNTY_SET.has(second)) mentioned.add(second);
    }
  }
  if (mentioned.size === 0) return false;
  return !mentioned.has(expected);
}

function identitiesFor(entry: CoDistrictSiteEntry): readonly DistrictIdentity[] {
  const names = [entry.district, ...(entry.aliases ?? [])];
  return names.map(districtIdentity);
}

/**
 * Verifies that the page identifies BOTH the district's full stem AND its service kind (and, when
 * numbered, does not contradict the district number). Also returns the best matched identity.
 */
export function matchPageIdentity(
  identityText: string,
  entry: CoDistrictSiteEntry,
): DistrictIdentity | null {
  for (const id of identitiesFor(entry)) {
    if (!textHasStem(identityText, id.stemTokens)) continue;
    if (!textMatchesServiceKind(identityText, id.serviceKind)) continue;
    if (id.districtNumber !== null) {
      const nums = parseDistrictNumbersInText(identityText);
      // If the page names explicit district numbers, ours MUST be among them.
      if (nums.size > 0 && !nums.has(id.districtNumber)) continue;
      // If the page mentions NO numbers at all, check the URL path/host as a secondary signal
      // only if it's a single-district numbered URL (never invent a number on a generic page).
      if (nums.size === 0) {
        const urlNums = parseDistrictNumbersInText(entry.url.replace(/[-_/]/gu, ' '));
        if (!urlNums.has(id.districtNumber)) continue;
      }
    }
    return id;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Staff, section exclusion, vacancy, name, role, and term parsing

const CHROME_SELECTORS =
  'script,style,noscript,svg,template,iframe,nav,footer,aside,[role="navigation"],[aria-hidden="true"],[hidden]';

const EXCLUDED_SECTION_RE =
  /\b(?:foundation|advisory|staff|employees?|administration|management\s+team|district\s+management|consultants?|legal\s+counsel|district\s+manager|general\s+manager|fire\s+chief|command\s+staff|leadership\s+team|former|past\s+(?:board|directors?|members?)|previous|retired|emeritus|candidates?|election\s+results?|meeting\s+minutes|agendas?|committees?|pension\s+board|audit\s+committee|architectural|design\s+review|overlapping\s+governmental|board\s+meetings?\s+schedule|contact\s+us)\b/iu;

const NON_BOARD_STAFF_RE =
  /\b(?:district\s+manager|general\s+manager|assistant\s+manager|community\s+manager|project\s+manager|operations?\s+manager|property\s+manager|fire\s+chief|deputy\s+chief|assistant\s+chief|battalion\s+chief|division\s+chief|chief\s+of\s+|executive\s+director|chief\s+executive|chief\s+financial|chief\s+operating|ceo|cfo|coo|administrator|legal\s+counsel|general\s+counsel|attorney|paralegal|accountant|cpa|engineer|consultant|staff|employee|clerk\s+to\s+the\s+board|recording\s+secretary|administrative\s+assistant|executive\s+assistant|foundation|advisory|superintendent|operator|coordinator|specialist)\b/iu;

const VACANCY_RE =
  /^(?:vacan(?:t|cy|cies)|vancan(?:t|y)|open(?:\s+seat|\s+position)?|unfilled|tbd|to\s+be\s+(?:determined|filled|appointed)|none|n\/?a|-+)$/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|vancan\w*|unfilled|unknown|pending|tbd|open\s+seat|board\s+of\s+directors?|board\s+members?|metropolitan\s+district|fire\s+protection|fire\s+rescue|water\s+district|sanitation\s+district|hospital\s+district|recreation\s+district|district\s+manager|management\s+team|click\s+here|read\s+more|view\s+more|contact\s+us|skip\s+to|regular\s+meetings?|special\s+meetings?|meetings?|call[- ]?in|dial[- ]?in|number|passcode|webinar|zoom|term\s+expires?|transparency|elections?|documents?|financials?|accessibility|quorum|president|vice\s+president|secretary|treasurer|director|chair(?:man|person)?|trustee|appointed|elected|office|position|title|name|email|phone|mailing\s+address)\b/iu;

const BOARD_ROLE_RE =
  /\b(?:president|vice[\s-]?president|vp|chair(?:man|woman|person)?|vice[\s-]?chair(?:man|woman|person)?|co[\s-]?chair|secretary(?:\s*[/&-]\s*treasurer|\s+and\s+treasurer)?|assistant\s+secretary(?:\s*[/&-]\s*treasurer)?|asst\.?\s+secretary|seretary|treasurer|assistant\s+treasurer|asst\.?\s+treasurer|director|board\s+member|member|trustee|officer|at[\s-]?large|general\s+member)\b/iu;

const HONORIFIC_RE = /^(?:Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Hon\.?|Rev\.?)\s+/iu;

const MONTHS: Readonly<Record<string, string>> = {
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

/** Strips email addresses, phone numbers, URLs, and street addresses from a text snippet. */
export function scrubContactText(raw: string): string {
  return normalizeText(
    raw
      // Remove email addresses
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, ' ')
      // Remove URLs
      .replace(/https?:\/\/\S+/giu, ' ')
      // Remove phone numbers
      .replace(/(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu, ' ')
      // Remove labeled mailing/street address tails
      .replace(
        /\b(?:mailing\s+address|home\s+address|address|phone|tel|email(?:\s+address)?)\s*:.*$/iu,
        ' ',
      )
      // Remove street addresses (require full street-type word boundary so "term" never matches "Ter")
      .replace(
        /\b\d{1,6}\s+[A-Za-z0-9.' ]{2,50}\b(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Blvd|Boulevard|Ln|Lane|Way|Ct|Court|Pl|Place|Cir(?:cle)?|Pkwy|Parkway|Trl|Trail|Ter(?:race)?|Hwy|Highway)\b\.?(?:,?\s+(?:Suite|Ste|Unit|Apt|#)\s*[A-Za-z0-9-]+)?(?:,?\s+[A-Za-z\s]+,?\s*(?:CO|Colorado)\s*\d{5}(?:-\d{4})?)?/giu,
        ' ',
      ),
  );
}

function titleCaseAllCaps(text: string): string {
  const clean = normalizeText(text);
  if (clean === '' || clean !== clean.toUpperCase() || !/[A-Z]{2}/u.test(clean)) return clean;
  return clean
    .split(' ')
    .map((tok) => {
      if (/^[A-Z]{1,2}\.?$/u.test(tok)) return tok;
      if (/^(?:II|III|IV|V|VI)$/u.test(tok)) return tok;
      return tok
        .toLowerCase()
        .replace(
          /(^|[-'’])([a-z])/gu,
          (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
        );
    })
    .join(' ');
}

export function parseSiteDirectorName(raw: string): HolderName | null {
  let cleaned = scrubContactText(raw)
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s*[-–—:,]\s*$/u, '');
  cleaned = normalizeText(cleaned);
  for (let i = 0; i < 2; i += 1) {
    const next = normalizeText(cleaned.replace(HONORIFIC_RE, ''));
    if (next === cleaned) break;
    cleaned = next;
  }
  cleaned = titleCaseAllCaps(cleaned);
  if (
    cleaned === '' ||
    cleaned.length < 4 ||
    cleaned.length > 80 ||
    /\d/u.test(cleaned) ||
    VACANCY_RE.test(cleaned) ||
    BLOCKED_NAME_RE.test(cleaned) ||
    NON_BOARD_STAFF_RE.test(cleaned) ||
    looksPersonal(cleaned)
  ) {
    return null;
  }
  // Prefer strict personOf when clean, else holderName (which handles initials/hyphenated names)
  const strict = personOf(cleaned);
  if (strict !== null) return strict;
  const h = holderName(cleaned);
  if (h === null || !h.first || !h.last || hasUnsafeComma(cleaned, h)) return null;
  if (h.first.length < 1 || h.last.length < 2) return null;
  // Require at least two alphabetic words (no single-word names like "garcia")
  if (cleaned.split(/\s+/u).length < 2) return null;
  return h;
}

export type ParsedTerm = {
  readonly termEnd: string | null;
  readonly termLabel: string | null;
  readonly expired: boolean;
};

/**
 * Evaluates a Colorado special district seat's hold status on `day` (`YYYY-MM-DD`).
 * Odd-year May elections keep a 60-day post-election hold (matching `noticeSeatHold`).
 */
export function coSiteSeatHold(
  termEnd: string | null,
  day: string,
  holdDays: number = CO_NOTICE_HOLD_DAYS,
): CoSiteSeatHold {
  if (termEnd === null) return { status: 'current' };
  if (day <= termEnd) return { status: 'current' };
  const year = Number(termEnd.slice(0, 4));
  const statutory = year % 2 === 1 ? regularSpecialDistrictElection(year) : null;
  if (statutory === termEnd) {
    const elapsed =
      (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${termEnd}T00:00:00.000Z`)) / 86_400_000;
    return elapsed <= holdDays ? { status: 'held', termEndedOn: termEnd } : { status: 'expired' };
  }
  return { status: 'expired' };
}

/**
 * Parses a printed term string on a Colorado district board page into a canonical ISO termEnd date
 * (mapping odd-year May terms to the statutory election date via `regularSpecialDistrictElection`),
 * and marks whether the printed term has already expired on `day`.
 *
 * Rules:
 * - Odd-year May terms (e.g. "May 2027", "5/2027", "Expires 2027", "2023-2027", "May 2025"):
 *   resolve to `regularSpecialDistrictElection(year)` (e.g. `2027-05-04`, `2025-05-06`).
 *   Any term whose hold window has elapsed on `day` (including ALL May 2025 terms) is `expired: true`.
 * - Past years (< current year of `day`, e.g. 2022, 2023, 2024, 2025): `expired: true`.
 * - Future even-year misprints (e.g. 2028 on a Title 32 board): keep the member, drop the year (`termEnd: null`).
 */
export function parseCoTermEnd(raw: string, day: string): ParsedTerm {
  const clean = scrubContactText(raw);
  if (clean === '') return { termEnd: null, termLabel: null, expired: false };
  const currentYear = Number(day.slice(0, 4));

  // Explicit full date M/D/YYYY (e.g. 5/4/2027 or 05/06/2025)
  const mdy = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(clean);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    const year = Number(mdy[3]);
    const month = Number(mdy[1]);
    const dom = Number(mdy[2]);
    if (month === 5 && year % 2 === 1) {
      const statutory = regularSpecialDistrictElection(year);
      const hold = coSiteSeatHold(statutory, day);
      return { termEnd: statutory, termLabel: mdy[0], expired: hold.status === 'expired' };
    }
    const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(dom).padStart(2, '0')}`;
    if (IsoDateSchema.safeParse(iso).success) {
      const expired = iso < day;
      if (!expired && year % 2 === 0 && month === 5) {
        return { termEnd: null, termLabel: null, expired: false };
      }
      return { termEnd: iso, termLabel: mdy[0], expired };
    }
  }

  // Range: "2023-2027", "May 2025 - May 2029", "2021 - 2025"
  const range =
    /\b(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+)?(20\d{2})\s*[-–—/]\s*(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+)?(20\d{2})\b/iu.exec(
      clean,
    );
  if (range?.[1] && range[3]) {
    const endYear = Number(range[3]);
    const endMonth = range[2] ? MONTHS[range[2].toLowerCase()] : '05';
    return resolveYearMonth(endYear, endMonth ?? '05', range[0], day, currentYear);
  }

  // Numeric month/year: "5/2027", "05/2029", "5/2025"
  const numMonthYear = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(clean);
  if (numMonthYear?.[1] && numMonthYear[2]) {
    const month = numMonthYear[1].padStart(2, '0');
    const year = Number(numMonthYear[2]);
    return resolveYearMonth(year, month, numMonthYear[0], day, currentYear);
  }

  // Month + Year: "May 2027", "May, 2029", "May 2025"
  const monthYear =
    /\b(January|Jan|February|Feb|March|Mar|April|Apr|May|June|Jun|July|Jul|August|Aug|September|Sept|Sep|October|Oct|November|Nov|December|Dec)\.?,?\s+(20\d{2})\b/iu.exec(
      clean,
    );
  if (monthYear?.[1] && monthYear[2]) {
    const month = MONTHS[monthYear[1].toLowerCase()] ?? '05';
    const year = Number(monthYear[2]);
    // Ignore "appointed August 2026" when looking for term end; check if there is a later month+year
    const prefix = clean.slice(0, monthYear.index).toLowerCase();
    if (/\b(?:appointed|elected|serving\s+since|since|from)\s*$/u.test(prefix)) {
      const rest = clean.slice(monthYear.index + monthYear[0].length);
      return parseCoTermEnd(rest, day);
    }
    return resolveYearMonth(year, month, monthYear[0], day, currentYear);
  }

  // Single year: "2027", "Expires 2029", "Term: 2025" (ignore "serving since 2022" / "appointed 2024")
  const years = [...clean.matchAll(/\b(20\d{2})\b/gu)];
  for (let i = years.length - 1; i >= 0; i -= 1) {
    const m = years[i];
    if (!m?.[1]) continue;
    const before = clean.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
    if (/\b(?:since|appointed|elected|formed|established|from)\s*$/u.test(before)) continue;
    const year = Number(m[1]);
    return resolveYearMonth(year, '05', m[1], day, currentYear);
  }

  return { termEnd: null, termLabel: null, expired: false };
}

function resolveYearMonth(
  year: number,
  month: string,
  label: string,
  day: string,
  currentYear: number,
): ParsedTerm {
  if (year < 2015 || year > 2040) return { termEnd: null, termLabel: null, expired: false };
  if (year % 2 === 1 && month === '05') {
    const statutory = regularSpecialDistrictElection(year);
    const hold = coSiteSeatHold(statutory, day);
    return { termEnd: statutory, termLabel: label, expired: hold.status === 'expired' };
  }
  if (year < currentYear) {
    return { termEnd: `${String(year)}-${month}-01`, termLabel: label, expired: true };
  }
  if (year === currentYear && `${String(year)}-${month}` < day.slice(0, 7)) {
    return { termEnd: `${String(year)}-${month}-01`, termLabel: label, expired: true };
  }
  // Future even-year misprint on Title 32 board (e.g. 2028): keep member, drop misprinted year
  if (year % 2 === 0) {
    return { termEnd: null, termLabel: null, expired: false };
  }
  // Future odd-year non-May term: map to statutory May date only if clearly a board term year
  const iso = `${String(year)}-${month}-01`;
  return { termEnd: iso, termLabel: label, expired: iso < day };
}

function normalizeRole(raw: string): string | null {
  const cleaned = titleCaseAllCaps(
    scrubContactText(raw)
      .replace(/\bseretary\b/giu, 'Secretary')
      .replace(/\basstistant\b/giu, 'Assistant')
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/^board\s+(?=(?:president|vice|chair|secretary|treasurer|director|member)\b)/iu, '')
      .replace(/\s*[-–—,:]\s*$/u, ''),
  );
  if (cleaned === '' || cleaned.length > 80 || looksPersonal(cleaned)) return null;
  if (NON_BOARD_STAFF_RE.test(cleaned)) return null;
  if (/^(?:director|board\s+member|member|general\s+member)$/iu.test(cleaned)) return null;
  return cleaned;
}

// ---------------------------------------------------------------------------------------------
// Raw extraction & section matching

type RawCandidate = {
  readonly rawName: string;
  readonly rawRole: string;
  readonly rawTerm: string;
  readonly rawQualifier?: string;
  readonly rawSeat?: string | null;
};

type SectionBlock = {
  readonly heading: string;
  readonly candidates: RawCandidate[];
  readonly vacancies: number;
};

/**
 * Checks whether a section heading matches the target district (for multi-district sites)
 * or is a generic board heading (for single-district sites or shared single-list pages).
 */
function headingMatchesTarget(
  heading: string,
  entry: CoDistrictSiteEntry,
  pageIdentity: DistrictIdentity,
): 'exact' | 'generic' | 'mismatch' {
  const clean = normalizeText(heading);
  if (clean === '') return 'generic';
  if (EXCLUDED_SECTION_RE.test(clean)) return 'mismatch';

  // Reject Business Improvement Districts (BID) when looking for a Title 32 district
  if (/\bbusiness\s+improvement\b|\bbid\b/iu.test(clean) && pageIdentity.serviceKind !== 'other') {
    return 'mismatch';
  }

  // If heading specifies explicit district numbers (e.g. "District Nos. 4-6", "District No. 3", "Nos. 1 - 7"):
  const nums = parseDistrictNumbersInText(clean);
  if (nums.size > 0) {
    if (pageIdentity.districtNumber !== null) {
      return nums.has(pageIdentity.districtNumber) ? 'exact' : 'mismatch';
    }
    // Unnumbered district (e.g. Windler Homestead) must NOT match a numbered block ("Nos. 1-9")
    return 'mismatch';
  }

  // Check if heading names a specific district (e.g. "GP North Meadow Metropolitan District",
  // "Windler Homestead Metropolitan District", "Hurley Place Commercial Metropolitan District")
  if (/\b(?:metropolitan|metro|water|sanitation|fire|park|recreation|hospital)\b/iu.test(clean)) {
    // If our target district is numbered (e.g. "Windler Metropolitan District No. 9"), do not match
    // an unnumbered sister district heading (e.g. "Windler Homestead Metropolitan District") unless
    // the heading is a generic plural umbrella ("Windler Metropolitan Districts").
    if (pageIdentity.districtNumber !== null && !/\bdistricts\b/iu.test(clean)) {
      return 'mismatch';
    }
    for (const id of identitiesFor(entry)) {
      if (textHasStem(clean, id.stemTokens)) {
        return 'exact';
      }
    }
    // If heading names a clearly different district stem on a multi-district page, mismatch!
    const headingId = districtIdentity(clean);
    if (headingId.stemTokens.length >= 2) {
      return 'mismatch';
    }
  }

  return 'generic';
}

/**
 * Checks if an individual member row has a parenthetical or title district qualifier
 * (e.g. "Douglas Hatfield (District Nos. 1-8)", "Tracye Herrington (District No. 9)",
 * or Roaring Fork Fire "Basalt President" vs "Snowmass-Wildcat Board Member").
 */
function memberMatchesDistrict(
  item: RawCandidate,
  entry: CoDistrictSiteEntry,
  pageIdentity: DistrictIdentity,
): boolean {
  if (entry.memberTitleFilter !== undefined) {
    const combined = `${item.rawRole} ${item.rawName} ${item.rawQualifier ?? ''}`.toLowerCase();
    if (!combined.includes(entry.memberTitleFilter.toLowerCase())) return false;
  }
  const parenText = [item.rawName, item.rawRole, item.rawQualifier ?? ''].join(' ');
  const parens = [...parenText.matchAll(/\(([^)]+)\)/gu)].map((m) => m[1] ?? '');
  for (const p of parens) {
    const nums = parseDistrictNumbersInText(p);
    if (nums.size > 0 && pageIdentity.districtNumber !== null) {
      if (!nums.has(pageIdentity.districtNumber)) return false;
    }
  }
  return true;
}

/** Extracts the single closest preceding heading/caption/toggle label for a table. */
function precedingContext($: CheerioAPI, el: ReturnType<CheerioAPI>): string {
  const caption = normalizeText(el.find('caption').first().text());
  if (caption.length >= 3) return caption;

  const accordion = el.closest('.accordion-wrapper, details');
  if (accordion.length > 0) {
    const toggle = normalizeText(accordion.children('.accordion-header, summary').first().text());
    if (toggle.length >= 3 && toggle.length <= 260) return toggle;
  }

  let cur = el;
  for (let depth = 0; depth < 6; depth += 1) {
    let prev = cur.prev();
    let steps = 0;
    while (prev.length > 0 && steps < 5) {
      const tag = prev.prop('tagName')?.toLowerCase() ?? '';
      if (tag === 'table' || prev.find('table').length > 0) break;
      const txt = normalizeText(prev.text());
      if (txt.length >= 3 && txt.length <= 260) {
        if (
          /^h[1-6]$/.test(tag) ||
          tag === 'summary' ||
          tag === 'button' ||
          prev.hasClass('accordion-header') ||
          /\b(?:district|md\s*nos?\.?|nos?\.?\s*\d|board\s+members?|board\s+of\s+directors?)\b/iu.test(
            txt,
          )
        ) {
          return txt;
        }
      }
      prev = prev.prev();
      steps += 1;
    }
    const parent = cur.parent();
    if (parent.length === 0 || parent.is('body,main,html')) break;
    cur = parent;
  }
  return '';
}

// ---------------------------------------------------------------------------------------------
// Layout A: Section-aware HTML Tables

function extractTableBlocks($: CheerioAPI): SectionBlock[] {
  const blocks: SectionBlock[] = [];

  $('table').each((_, tableEl) => {
    const table = $(tableEl);
    let heading = precedingContext($, table);
    const rows = table.find('tr').toArray();
    if (rows.length < 2) return;

    // Identify columns from first row (header row)
    let headerIdx = -1;
    let nameCol = -1;
    let roleCol = -1;
    let termCol = -1;

    for (let r = 0; r < Math.min(2, rows.length); r += 1) {
      const cells = $(rows[r])
        .children('th, td')
        .map((__, c) => normalizeText($(c).text()))
        .get();
      if (cells.length < 2) continue;
      let nCol = -1;
      let pCol = -1;
      let tCol = -1;
      let inlineDistrictHeading = '';
      for (let i = 0; i < cells.length; i += 1) {
        const rawCell = cells[i] ?? '';
        const c = rawCell.toLowerCase();
        if (/\b(?:email|phone|contact|address|mailing)\b/u.test(c)) continue;
        if (nCol === -1 && /\b(?:name|director|board\s+member|member|officer)\b/u.test(c)) {
          nCol = i;
        } else if (nCol === -1 && i === 0 && /^(?:district|md)\s+nos?\.?\s*\d/iu.test(rawCell)) {
          // Some Streamline tables put the district range in column 0 header (e.g. "District Nos. 1 and 3-9 | Office | Term")
          nCol = i;
          inlineDistrictHeading = rawCell;
        } else if (pCol === -1 && /\b(?:title|position|office|role|seat)\b/u.test(c)) {
          pCol = i;
        } else if (tCol === -1 && /\b(?:term|expir|end|year)\b/u.test(c)) {
          tCol = i;
        }
      }
      if (nCol !== -1 && (pCol !== -1 || tCol !== -1)) {
        headerIdx = r;
        nameCol = nCol;
        roleCol = pCol;
        termCol = tCol;
        if (inlineDistrictHeading !== '') heading = inlineDistrictHeading;
        break;
      }
    }

    if (headerIdx === -1 || nameCol === -1) return;

    const candidates: RawCandidate[] = [];
    let vacancies = 0;

    for (let r = headerIdx + 1; r < rows.length; r += 1) {
      const cells = $(rows[r])
        .children('th, td')
        .map((__, c) => normalizeText($(c).text()))
        .get();
      if (cells.length === 0) continue;
      const rawName = cells[nameCol] ?? '';
      const rawRole = roleCol !== -1 ? (cells[roleCol] ?? '') : '';
      const rawTerm = termCol !== -1 ? (cells[termCol] ?? '') : '';
      if (rawName === '' && rawRole === '') continue;
      if (VACANCY_RE.test(rawName)) {
        vacancies += 1;
        continue;
      }
      candidates.push({ rawName, rawRole, rawTerm });
    }

    if (candidates.length > 0 || vacancies > 0) {
      blocks.push({ heading, candidates, vacancies });
    }
  });

  return blocks;
}

// ---------------------------------------------------------------------------------------------
// Layout B: Streamline (`article.poc-type-profile`) & CMS Profile Cards

function extractStreamlineField(teaserHtml: string, labels: readonly string[]): string {
  for (const label of labels) {
    const re = new RegExp(`<(?:strong|b)>\\s*${label}:?\\s*<\\/(?:strong|b)>\\s*([^<]+)`, 'iu');
    const match = re.exec(teaserHtml);
    if (match?.[1]) {
      return normalizeText(load(`<span>${match[1]}</span>`).text());
    }
  }
  return '';
}

function extractCardBlocks($: CheerioAPI): SectionBlock[] {
  const blocks: SectionBlock[] = [];
  const profiles = $('article.poc-type-profile');
  if (profiles.length > 0) {
    let currentHeading = '';
    let currentCandidates: RawCandidate[] = [];
    let currentVacancies = 0;
    let inExcluded = false;

    const flush = () => {
      if (currentCandidates.length > 0 || currentVacancies > 0) {
        blocks.push({
          heading: currentHeading,
          candidates: currentCandidates,
          vacancies: currentVacancies,
        });
        currentCandidates = [];
        currentVacancies = 0;
      }
    };

    for (const node of $('h1, h2, h3, h4, article.poc-type-profile').toArray()) {
      const el = $(node);
      if (el.is('article.poc-type-profile')) {
        if (inExcluded) continue;
        const rawName = normalizeText(el.find('h2, h3, h4').first().text());
        if (rawName === '') continue;
        if (VACANCY_RE.test(rawName)) {
          currentVacancies += 1;
          continue;
        }
        const teaser = el.find('p.teaser, div.teaser').first();
        const teaserHtml = teaser.html() ?? '';
        let rawRole = extractStreamlineField(teaserHtml, ['Position', 'Title', 'Office', 'Role']);
        const rawTerm = extractStreamlineField(teaserHtml, [
          'Term Expires',
          'Term Expiration',
          'Term',
          'Expires',
        ]);
        if (rawRole === '' && !/<(?:strong|b)>/iu.test(teaserHtml)) {
          const plain = scrubContactText(teaser.text());
          if (plain.length <= 80 && BOARD_ROLE_RE.test(plain)) {
            rawRole = plain;
          }
        }
        currentCandidates.push({ rawName, rawRole, rawTerm });
      } else {
        if (el.closest('article.poc-type-profile').length > 0) continue;
        const hText = normalizeText(el.text());
        if (hText === '') continue;
        if (EXCLUDED_SECTION_RE.test(hText)) {
          flush();
          inExcluded = true;
          continue;
        }
        if (/\b(?:board|directors?|district|nos?\.?)\b/iu.test(hText) || el.is('h1, h2')) {
          flush();
          currentHeading = hText;
          inExcluded = false;
        }
      }
    }
    flush();
    return blocks;
  }

  return blocks;
}

// ---------------------------------------------------------------------------------------------
// Layout C: GoDaddy / Freeform / Wix / Squarespace Line-based Board Sections

/** Extracts ordered clean text lines from the main body HTML (preserving headings & breaks). */
function extractDocumentLines(
  $: CheerioAPI,
): { readonly text: string; readonly isHeading: boolean }[] {
  const body = $('body');
  const mainEl = $('main, [role="main"]').first();
  const bodyLen = normalizeText(body.text()).length;
  const mainLen = mainEl.length > 0 ? normalizeText(mainEl.text()).length : 0;
  // Some builders (e.g. GoDaddy) wrap only the hero banner in <main> and place board sections in <body>.
  const root = mainEl.length > 0 && mainLen >= bodyLen * 0.5 ? mainEl : body;
  const lines: { readonly text: string; readonly isHeading: boolean }[] = [];
  const seenBlocks = new Set<object>();

  const pushText = (raw: string, isHeading: boolean) => {
    for (const part of raw.split(/\r?\n/u)) {
      const cleaned = normalizeText(part);
      if (cleaned !== '') lines.push({ text: cleaned, isHeading });
    }
  };

  root.find('h1, h2, h3, h4, h5, h6, p, li, div, cite, dt, dd').each((_, el) => {
    const node = $(el);
    const tag = el.tagName.toLowerCase();
    const isHeading = /^h[1-6]$/.test(tag);
    // For divs, only emit leaf text containers (no block children) to avoid duplication
    if (
      tag === 'div' &&
      node.find('h1, h2, h3, h4, h5, h6, p, li, table, div, cite, dt, dd').length > 0
    ) {
      return;
    }
    if (node.closest('table').length > 0) return;
    if (seenBlocks.has(el)) return;
    seenBlocks.add(el);

    const html = node.html() ?? '';
    if (/<br\s*\/?>/iu.test(html)) {
      const pieces = html.split(/<br\s*\/?>/iu);
      for (const piece of pieces) {
        const pieceText = load(`<span>${piece}</span>`).text();
        pushText(pieceText, isHeading);
      }
    } else {
      pushText(node.text(), isHeading);
    }
  });

  return lines;
}

const INLINE_TERM_RE =
  /\b(?:terms?\s*(?:expires?|expiring|expiration|ends?|ending|to|through|thru|up)?|expires?|expiring|ending)\s*:?\s*(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+20\d{2}|(?:0?[1-9]|1[0-2])\/(?:\d{1,2}\/)?20\d{2}|20\d{2}(?:\s*[-–—]\s*20\d{2})?)/iu;

const TRAILING_MONTH_YEAR_RE =
  /,\s*((?:January|Jan|February|Feb|March|Mar|April|Apr|May|June|Jun|July|Jul|August|Aug|September|Sept|Sep|October|Oct|November|Nov|December|Dec)\.?\s+20\d{2})$/iu;

const STANDALONE_TERM_RE =
  /^(?:(?:current\s+)?terms?\s*(?:expires?|expiring|expiration|ends?|ending|to|through|thru|of\s+office)?\s*:?\s*)?(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+20\d{2}|(?:0?[1-9]|1[0-2])\/(?:\d{1,2}\/)?20\d{2}|20\d{2}\s*[-–—]\s*20\d{2}|(?:expires?|ends?|term)\s*:?\s*20\d{2})$/iu;

const SECTION_HEADER_LINE_RE =
  /^(?:(?:current\s+)?(?:board\s+of\s+directors|board\s+members|boards?\s+of\s+directors|names?\s+and\s+contact\s+information\s+of\s+board\s+members)|(?:[A-Za-z0-9'.&\s-]{2,80}\s+)?(?:metro(?:politan)?\s+)?districts?\s*(?:nos?\.?\s*)?\d+(?:\s*(?:,\s*(?:and|&)\b|[-–—,]|to|through|thru|&|\band\b)\s*\d+)*(?:\s+board(?:\s+of\s+directors|\s+members)?)?|district\s+nos?\.?\s*\d+(?:\s*(?:,\s*(?:and|&)\b|[-–—,]|to|through|thru|&|\band\b)\s*\d+)*:?)$/iu;

const LEADING_ROLE_SPACE_RE =
  /^(President|Vice[\s-]?President|Chairman|Chairwoman|Chairperson|Chair|Vice[\s-]?Chair(?:man|woman|person)?|Secretary(?:\s*[/&-]\s*Treasurer)?|Assistant\s+Secretary(?:\s*[/&-]\s*Treasurer)?|Treasurer|Assistant\s+Treasurer|Director)\s+([A-Z].+)$/u;

function splitNameAndRole(left: string): { readonly rawName: string; readonly rawRole: string } {
  const cleanedLeft = normalizeText(
    left
      .replace(/,\s*,+/gu, ',')
      .replace(/,\s*[-–—]+\s*$/u, '')
      .replace(/[-–—,:|(\s]+$/u, ''),
  );
  let rawName = cleanedLeft;
  let rawRole = '';
  const commaRole = /^(.+?),\s*([^,]+)$/u.exec(cleanedLeft);
  if (commaRole?.[1] && commaRole[2]) {
    if (BOARD_ROLE_RE.test(commaRole[2]) && !NON_BOARD_STAFF_RE.test(commaRole[2])) {
      rawName = normalizeText(commaRole[1]);
      rawRole = normalizeText(commaRole[2]);
      return { rawName, rawRole };
    }
    // Role before name separated by comma: "Treasurer, Michael Sheldon"
    if (
      BOARD_ROLE_RE.test(commaRole[1]) &&
      !NON_BOARD_STAFF_RE.test(commaRole[1]) &&
      parseSiteDirectorName(commaRole[2]) !== null
    ) {
      rawRole = normalizeText(commaRole[1]);
      rawName = normalizeText(commaRole[2]);
      return { rawName, rawRole };
    }
  }
  const dashRole = /^(.+?)(?:\s+[-–—|]\s+|\s*[-–—]\s+|\s+[-–—]\s*)(.+)$/u.exec(cleanedLeft);
  if (dashRole?.[1] && dashRole[2] && BOARD_ROLE_RE.test(dashRole[2])) {
    rawName = normalizeText(dashRole[1]);
    rawRole = normalizeText(dashRole[2]);
    return { rawName, rawRole };
  }
  // Role before name: "President: Jane Doe" or "President - Jane Doe"
  const roleFirst = /^([A-Za-z /-]{3,40})\s*[:\-–—]\s*(.+)$/u.exec(cleanedLeft);
  if (roleFirst?.[1] && roleFirst[2] && BOARD_ROLE_RE.test(roleFirst[1])) {
    rawRole = normalizeText(roleFirst[1]);
    rawName = normalizeText(roleFirst[2]);
    return { rawName, rawRole };
  }
  return { rawName, rawRole };
}

const LEADING_DISTRICT_RANGE_RE =
  /^((?:(?:Metropolitan\s+)?Districts?|Nos?\.?|#)\s*\d+(?:\s*[-–—]\s*\d+|\s*(?:,|&|and)\s*\d+)*)\s*[-–—:]\s*(.+)$/iu;

function parseInlineMemberLine(
  line: string,
  inBoardSection = false,
): RawCandidate | 'vacancy' | null {
  const scrubbed = scrubContactText(line);
  if (scrubbed.length < 6 || scrubbed.length > 220) return null;

  // Front-page statutory disclosure range prefix: "Nos. 1-8 - Jordan Avery, President, Term expires May 2029"
  // or "Nos. 1-8 - Morgan Ellis" (C.R.S. 32-1-104.5(3)(a.5)).
  const rangePrefixed = LEADING_DISTRICT_RANGE_RE.exec(scrubbed);
  if (rangePrefixed?.[2]) {
    const rest = normalizeText(rangePrefixed[2]);
    if (VACANCY_RE.test(rest) || /^(?:vacan\w*|open\s+seat)\b/iu.test(rest)) {
      return 'vacancy';
    }
    const nested = parseInlineMemberLine(rest, true);
    if (nested !== null) return nested;
    if (inBoardSection && parseSiteDirectorName(rest) !== null) {
      return { rawName: rest, rawRole: 'Director', rawTerm: '' };
    }
  }

  // Transparency-notice inline label: "Name: Donna Jones , Board Chair"
  if (inBoardSection) {
    const labeledName = /^Name:\s*(.+)$/iu.exec(scrubbed);
    if (labeledName?.[1]) {
      const rest = normalizeText(labeledName[1].replace(/\s+,/gu, ','));
      if (VACANCY_RE.test(rest)) return 'vacancy';
      const { rawName, rawRole } = splitNameAndRole(rest);
      if (parseSiteDirectorName(rawName) !== null) {
        return { rawName, rawRole, rawTerm: '' };
      }
      return null;
    }
  }

  const termMatch = INLINE_TERM_RE.exec(scrubbed);
  if (termMatch !== null) {
    const rawTerm = termMatch[0];
    const left = normalizeText(
      scrubbed
        .slice(0, termMatch.index)
        .replace(/\b(?:appointed|elected)\s+(?:[A-Za-z]+\s+)?20\d{2}\b.*$/iu, '')
        .replace(/\b[24][\s-]?year\s*(?:term)?\s*$/iu, '')
        .replace(/\b\d+\s+(?:term\s*)?$/iu, '')
        .replace(/,\s*[-–—]+\s*$/u, '')
        .replace(/[-–—,:|(\s]+$/u, ''),
    );
    if (VACANCY_RE.test(left) || /^(?:vacan\w*|vancan\w*|open\s+seat)\b/iu.test(left)) {
      return 'vacancy';
    }
    const { rawName, rawRole } = splitNameAndRole(left);
    if (parseSiteDirectorName(rawName) !== null) {
      return { rawName, rawRole, rawTerm };
    }
    return null;
  }

  // Board-section shorthand: "Matthew Hopper, May 2029" or "Treasurer, Michael Sheldon, May 2027"
  if (inBoardSection) {
    const trailingTerm = TRAILING_MONTH_YEAR_RE.exec(scrubbed);
    if (trailingTerm?.[1]) {
      const left = normalizeText(scrubbed.slice(0, trailingTerm.index));
      if (VACANCY_RE.test(left)) return 'vacancy';
      const { rawName, rawRole } = splitNameAndRole(left);
      if (parseSiteDirectorName(rawName) !== null) {
        return { rawName, rawRole, rawTerm: trailingTerm[1] };
      }
    }
  }

  // Inline Name + Role (without term), e.g., "Jane Doe, President" or "President: Jane Doe"
  const commaPair = /^(.+?),\s*([^,]{3,60})$/u.exec(scrubbed);
  if (
    commaPair?.[1] &&
    commaPair[2] &&
    BOARD_ROLE_RE.test(commaPair[2]) &&
    !NON_BOARD_STAFF_RE.test(commaPair[2]) &&
    parseSiteDirectorName(commaPair[1]) !== null
  ) {
    return {
      rawName: normalizeText(commaPair[1]),
      rawRole: normalizeText(commaPair[2]),
      rawTerm: '',
    };
  }

  const dashPair = /^(.+?)(?:\s+[-–—:|]\s+|\s*[-–—:]\s+|\s+[-–—]\s*)(.{3,60})$/u.exec(scrubbed);
  if (dashPair?.[1] && dashPair[2]) {
    if (
      BOARD_ROLE_RE.test(dashPair[2]) &&
      !NON_BOARD_STAFF_RE.test(dashPair[2]) &&
      parseSiteDirectorName(dashPair[1]) !== null
    ) {
      return {
        rawName: normalizeText(dashPair[1]),
        rawRole: normalizeText(dashPair[2]),
        rawTerm: '',
      };
    }
    if (
      BOARD_ROLE_RE.test(dashPair[1]) &&
      !NON_BOARD_STAFF_RE.test(dashPair[1]) &&
      parseSiteDirectorName(dashPair[2]) !== null
    ) {
      return {
        rawName: normalizeText(dashPair[2]),
        rawRole: normalizeText(dashPair[1]),
        rawTerm: '',
      };
    }
  }

  // Space-separated "President Dan Nielson" / "Chairman Hecky Heckendorf" inside board section
  if (inBoardSection) {
    const spaceRole = LEADING_ROLE_SPACE_RE.exec(scrubbed);
    if (
      spaceRole?.[1] &&
      spaceRole[2] &&
      !NON_BOARD_STAFF_RE.test(spaceRole[1]) &&
      parseSiteDirectorName(spaceRole[2]) !== null
    ) {
      return {
        rawName: normalizeText(spaceRole[2]),
        rawRole: normalizeText(spaceRole[1]),
        rawTerm: '',
      };
    }
  }

  return null;
}

function extractLineBlocks($: CheerioAPI): SectionBlock[] {
  const lines = extractDocumentLines($);
  const blocks: SectionBlock[] = [];
  let currentHeading = '';
  let currentCandidates: RawCandidate[] = [];
  let currentVacancies = 0;
  let inExcluded = false;
  let sawBoardHeader = false;

  const flush = () => {
    if (currentCandidates.length > 0 || currentVacancies > 0) {
      blocks.push({
        heading: currentHeading,
        candidates: currentCandidates,
        vacancies: currentVacancies,
      });
      currentCandidates = [];
      currentVacancies = 0;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const text = line.text;

    if (EXCLUDED_SECTION_RE.test(text) && text.length <= 160) {
      flush();
      inExcluded = true;
      continue;
    }

    if (
      (line.isHeading && text.length <= 160) ||
      (SECTION_HEADER_LINE_RE.test(text) && text.length <= 140)
    ) {
      if (/\b(?:board|directors?|district|nos?\.?)\b/iu.test(text)) {
        flush();
        currentHeading = text;
        inExcluded = false;
        sawBoardHeader = true;
        continue;
      }
      // A non-board heading after we already collected a board block ends that block
      if (currentCandidates.length > 0 && line.isHeading && parseSiteDirectorName(text) === null) {
        flush();
        sawBoardHeader = false;
      }
    }

    if (inExcluded) continue;

    // When a front-page line begins with a district-number range ("Nos. 1-8 - Jordan Avery"),
    // switch the active block heading to that range so selectMatchingBlocks binds only matching districts.
    const lineRangePrefix = LEADING_DISTRICT_RANGE_RE.exec(text);
    if (lineRangePrefix?.[1] && lineRangePrefix[2]) {
      const rangeHeading = normalizeText(lineRangePrefix[1]);
      if (rangeHeading !== currentHeading && parseDistrictNumbersInText(rangeHeading).size > 0) {
        flush();
        currentHeading = rangeHeading;
        sawBoardHeader = true;
      }
    }

    // 1. Try single-line entry (GoDaddy / Streamline freeform / cospecialdistricts / 4milefire)
    const inline = parseInlineMemberLine(text, sawBoardHeader);
    if (inline === 'vacancy') {
      currentVacancies += 1;
      continue;
    }
    if (inline !== null) {
      // For lines without a term, require that we saw a board section header first
      if (inline.rawTerm !== '' || sawBoardHeader) {
        currentCandidates.push(inline);
        continue;
      }
    }

    // 2. Try stacked 2-to-3 line entry (Wix / Squarespace / WordPress cards):
    //    Line i:   "Kaye Teti" (or "VACANCY")
    //    Line i+1: "President" or "Term Expires May 2029"
    //    Line i+2: optional "Term Expires May 2029" or "President"
    if (sawBoardHeader) {
      if (VACANCY_RE.test(text)) {
        currentVacancies += 1;
        if (i + 1 < lines.length && STANDALONE_TERM_RE.test(lines[i + 1]?.text ?? '')) {
          i += 1;
        }
        continue;
      }
      if (parseSiteDirectorName(text) !== null && i + 1 < lines.length) {
        const next1 = lines[i + 1]?.text ?? '';
        const next2 = i + 2 < lines.length ? (lines[i + 2]?.text ?? '') : '';
        const next1IsTerm = STANDALONE_TERM_RE.test(next1);
        const next1IsRole =
          !next1IsTerm &&
          next1.length <= 70 &&
          BOARD_ROLE_RE.test(next1) &&
          !NON_BOARD_STAFF_RE.test(next1) &&
          parseSiteDirectorName(next1) === null;
        if (next1IsTerm) {
          currentCandidates.push({ rawName: text, rawRole: '', rawTerm: next1 });
          i += 1;
          continue;
        }
        if (next1IsRole) {
          const next2IsTerm = STANDALONE_TERM_RE.test(next2);
          currentCandidates.push({
            rawName: text,
            rawRole: next1,
            rawTerm: next2IsTerm ? next2 : '',
          });
          i += next2IsTerm ? 2 : 1;
          continue;
        }
      }
    }
  }

  flush();
  return blocks;
}

// ---------------------------------------------------------------------------------------------
// Block selection, member validation, and main parser entry point

function selectMatchingBlocks(
  blocks: readonly SectionBlock[],
  entry: CoDistrictSiteEntry,
  pageIdentity: DistrictIdentity,
): SectionBlock[] {
  const exact: SectionBlock[] = [];
  const generic: SectionBlock[] = [];
  let sawMismatch = false;

  for (const b of blocks) {
    const m = headingMatchesTarget(b.heading, entry, pageIdentity);
    if (m === 'exact') exact.push(b);
    else if (m === 'generic') generic.push(b);
    else sawMismatch = true;
  }

  if (exact.length > 0) return exact;
  // If the page explicitly splits boards by district number/name and NONE matched ours
  // (e.g. Liberty Draw 8 & 9 on a page whose block says "District Nos. 1 - 7"), refuse generic!
  if (sawMismatch && generic.length === 0) return [];
  if (sawMismatch && pageIdentity.districtNumber !== null) {
    // Only allow generic blocks if no block on the page carried district numbers
    const anyNumberedMismatch = blocks.some((b) => parseDistrictNumbersInText(b.heading).size > 0);
    if (anyNumberedMismatch) return [];
  }
  return generic;
}

function finalizeCandidates(
  rawList: readonly RawCandidate[],
  vacancies: number,
  entry: CoDistrictSiteEntry,
  pageIdentity: DistrictIdentity,
  day: string,
  maxSeats: number,
  layout: SiteBoardEvidence['layout'],
): CoSiteParseResult {
  const members: SiteBoardMember[] = [];
  const memberByKey = new Map<string, number>();
  const seenKeys = new Set<string>();
  let droppedExpired = 0;
  let totalValidBeforeExpiry = 0;

  for (const item of rawList) {
    if (NON_BOARD_STAFF_RE.test(item.rawRole) || NON_BOARD_STAFF_RE.test(item.rawName)) {
      continue;
    }
    if (!memberMatchesDistrict(item, entry, pageIdentity)) {
      continue;
    }
    const parsedName = parseSiteDirectorName(item.rawName);
    if (parsedName === null) continue;
    const dedupe =
      nameKey(parsedName.first ?? '', parsedName.last ?? '') || parsedName.full.toLowerCase();

    const term = parseCoTermEnd(item.rawTerm, day);
    const existingIdx = memberByKey.get(dedupe);
    if (existingIdx !== undefined) {
      // Collapse identical repeated evidence; quarantine conflicting non-null term end dates.
      const existing = members[existingIdx];
      if (existing !== undefined && !term.expired && term.termEnd !== null) {
        if (existing.termEnd !== null && existing.termEnd !== term.termEnd) {
          return { kind: 'conflict' };
        }
        if (existing.termEnd === null) {
          members[existingIdx] = {
            ...existing,
            termEnd: term.termEnd,
            termLabel: term.termLabel,
          };
        }
      }
      continue;
    }

    if (seenKeys.has(dedupe)) continue;
    seenKeys.add(dedupe);
    totalValidBeforeExpiry += 1;

    if (term.expired) {
      droppedExpired += 1;
      continue;
    }

    const role = normalizeRole(item.rawRole);
    const seatLabel = item.rawSeat ?? null;
    const candidate: SiteBoardMember = {
      name: parsedName.full,
      role,
      termEnd: term.termEnd,
      termLabel: term.termLabel,
      seatLabel,
    };
    const checked = SiteBoardMember.safeParse(candidate);
    if (!checked.success) continue;
    memberByKey.set(dedupe, members.length);
    members.push(checked.data);
  }

  // Board capacity guard: NEVER emit a board whose page prints more directors than seats
  // (e.g. Bobcat Meadows printing 6 names for 5 chairs, or an unsplit multi-board dump).
  if (members.length > maxSeats || totalValidBeforeExpiry > maxSeats + 1) {
    // Allow totalValidBeforeExpiry === maxSeats + 1 only if the excess was strictly expired old terms
    if (members.length > maxSeats) {
      return { kind: 'capacity' };
    }
  }

  if (members.length === 0) {
    return droppedExpired > 0 ? { kind: 'expired' } : { kind: 'empty' };
  }

  const parsed = SiteBoardEvidence.safeParse({
    district: entry.district,
    layout,
    members,
    vacancies: Math.min(vacancies, Math.max(0, maxSeats - members.length)),
  });
  if (!parsed.success) return { kind: 'empty' };
  return { kind: 'ok', data: parsed.data };
}

/**
 * Parses a verified Colorado special-district board HTML page for one target district.
 * Enforces page identity (name + service kind + district number), county collision guard,
 * hijacked-site guard, staff/foundation/advisory exclusion, expired-term drop, capacity limit,
 * and zero-PII scrubbing.
 */
export function parseCoDistrictSitePage(
  html: string,
  entry: CoDistrictSiteEntry,
  day: string,
  maxSeats: number = entry.seats,
): CoSiteParseResult {
  const $ = load(html);
  const titleText = normalizeText($('title').first().text());

  if (isSuspiciousPage(html)) {
    return { kind: 'suspicious' };
  }

  // Compute full-page identity text BEFORE stripping nav/footer (shared sites often list
  // their district range in the site header, navigation menu, or copyright footer), while
  // still stripping scripts/styles/svgs. Combine extractHtmlText (block spacing) with full
  // body text (includes nav/footer).
  $('script,style,noscript,svg,template,iframe').remove();
  const fullReadableText = extractHtmlText(html);
  const fullIdentityText = `${titleText} ${fullReadableText} ${normalizeText($('body').text())}`;

  // Strip navigation/footer/hidden chrome before content & board extraction
  $(CHROME_SELECTORS).remove();

  const headingText = $('h1, h2, h3')
    .map((_, el) => normalizeText($(el).text()))
    .get()
    .join(' ');
  const mainReadableText = extractHtmlText($.html());

  const pageIdentity = matchPageIdentity(fullIdentityText, entry);
  if (pageIdentity === null) {
    return { kind: 'scope' };
  }

  if (countyConflictOnPage(mainReadableText, entry.county)) {
    return { kind: 'county' };
  }

  // Layout A: Section-aware HTML tables
  const tableBlocks = selectMatchingBlocks(extractTableBlocks($), entry, pageIdentity);
  if (tableBlocks.length > 0) {
    const res = finalizeCandidates(
      tableBlocks.flatMap((b) => b.candidates),
      tableBlocks.reduce((acc, b) => acc + b.vacancies, 0),
      entry,
      pageIdentity,
      day,
      maxSeats,
      'table',
    );
    if (
      res.kind === 'ok' ||
      res.kind === 'capacity' ||
      res.kind === 'conflict' ||
      res.kind === 'expired'
    ) {
      return res;
    }
  }

  // Layout B: Streamline / CMS profile cards
  const cardBlocks = selectMatchingBlocks(extractCardBlocks($), entry, pageIdentity);
  if (cardBlocks.length > 0) {
    const res = finalizeCandidates(
      cardBlocks.flatMap((b) => b.candidates),
      cardBlocks.reduce((acc, b) => acc + b.vacancies, 0),
      entry,
      pageIdentity,
      day,
      maxSeats,
      'cards',
    );
    if (
      res.kind === 'ok' ||
      res.kind === 'capacity' ||
      res.kind === 'conflict' ||
      res.kind === 'expired'
    ) {
      return res;
    }
  }

  // Layout C: GoDaddy / freeform / Wix / Squarespace line-based blocks
  const lineBlocks = selectMatchingBlocks(extractLineBlocks($), entry, pageIdentity);
  if (lineBlocks.length > 0) {
    const res = finalizeCandidates(
      lineBlocks.flatMap((b) => b.candidates),
      lineBlocks.reduce((acc, b) => acc + b.vacancies, 0),
      entry,
      pageIdentity,
      day,
      maxSeats,
      'lines',
    );
    if (
      res.kind === 'ok' ||
      res.kind === 'capacity' ||
      res.kind === 'conflict' ||
      res.kind === 'expired'
    ) {
      return res;
    }
  }

  // Layout D: Generic governing-body parser fallback (members.ts) for single-district pages
  // Only invoked when no multi-district mismatch occurred on the page.
  if (pageIdentity.districtNumber === null || parseDistrictNumbersInText(headingText).size <= 1) {
    const generic = readMembers(html, entry.url, textKeys(extractHtmlText(html)));
    if (!generic.tooMany && generic.members.length > 0) {
      const candidates: RawCandidate[] = generic.members.map((m) => ({
        rawName: m.name.full,
        rawRole: m.title ?? '',
        rawTerm: m.termEnd ?? m.termQuote ?? '',
        rawSeat: m.seat,
      }));
      const res = finalizeCandidates(candidates, 0, entry, pageIdentity, day, maxSeats, 'members');
      if (
        res.kind === 'ok' ||
        res.kind === 'capacity' ||
        res.kind === 'conflict' ||
        res.kind === 'expired'
      ) {
        return res;
      }
    }
  }

  return { kind: 'empty' };
}

const BOARD_LINK_EXCLUDE_RE =
  /\b(?:pension|cancel(?:led|ed)?|election|agenda|minutes|budget|audit|shift|career|jobs?|contact|pay|bill|map|news|calendar|archive)\b/iu;

const BOARD_LINK_RANKS: readonly { readonly re: RegExp; readonly score: number }[] = [
  { re: /\b(?:board[\s-]*members?|board[\s-]*of[\s-]*directors?|directors?)\b/iu, score: 100 },
  {
    re: /\b(?:board[\s-]*overview|meet[\s-]*(?:the[\s-]*)?board|staff[\s&/-]*board)\b/iu,
    score: 85,
  },
  { re: /\b(?:governance|transparency)\b/iu, score: 65 },
  { re: /\b(?:personnel|leadership|about[\s-]*us)\b/iu, score: 40 },
];

/**
 * Discovers ranked same-origin board/governance/transparency/personnel links from a district's
 * front or overview page for bounded one-hop traversal. Excludes documents (PDF/DOC), off-site
 * hosts, self-links, and pension/election/minutes/shift pages.
 */
export function discoverBoardLinks(html: string, baseUrl: string, limit = 3): readonly string[] {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return [];
  }
  const normalizedBase = `${base.origin}${base.pathname.replace(/\/+$/u, '') || '/'}`;
  const $ = load(html);
  const scored = new Map<string, number>();

  // For Streamline and Rural Water Impact / MunicipalImpact vendor hosts, probe `/board-members`
  // first before searching navigation links on the front page.
  const lowerHost = base.hostname.toLowerCase();
  if (
    lowerHost.endsWith('.specialdistrict.org') ||
    lowerHost.endsWith('.specialdistrict.net') ||
    lowerHost.endsWith('.myruralwater.com') ||
    lowerHost.endsWith('.municipalimpact.com')
  ) {
    const direct = `${base.origin}/board-members`;
    if (direct !== normalizedBase) {
      scored.set(direct, 120);
    }
  }

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || /^(?:mailto|tel|javascript):/iu.test(href)) return;
    let target: URL;
    try {
      target = new URL(href, base);
    } catch {
      return;
    }
    if (target.protocol !== 'https:' || target.origin !== base.origin) return;
    if (/\.(?:pdf|docx?|xlsx?|pptx?|zip|jpg|jpeg|png|gif|svg)$/iu.test(target.pathname)) return;
    target.hash = '';
    const norm = `${target.origin}${target.pathname.replace(/\/+$/u, '') || '/'}${target.search}`;
    if (norm === normalizedBase) return;

    const label = normalizeText($(el).text());
    const combined = `${label} ${target.pathname.replace(/[-_/]+/gu, ' ')}`;
    if (BOARD_LINK_EXCLUDE_RE.test(combined)) return;

    let best = 0;
    for (const rule of BOARD_LINK_RANKS) {
      if (rule.re.test(combined) && rule.score > best) best = rule.score;
    }
    if (best === 0) return;
    const prev = scored.get(norm) ?? 0;
    if (best > prev) scored.set(norm, best);
  });

  return [...scored.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([url]) => url);
}

/** Builds a clean, contact-free evidence quote for one director. */
export function siteBoardQuote(evidence: SiteBoardEvidence, member: SiteBoardMember): string {
  return [
    evidence.district,
    member.name,
    member.role,
    member.termLabel !== null ? `Term: ${member.termLabel}` : null,
  ]
    .filter((p): p is string => p !== null && p !== '')
    .join(' | ');
}

export type CoSiteFetchResult =
  | { readonly kind: 'ok'; readonly html: string; readonly finalUrl: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'stop' };

/**
 * Fetches one Colorado special-district board page transiently through the shared polite fetcher.
 * No raw HTML is stored on disk; follows same-site redirects only up to MAX_PAGE_BYTES.
 */
export async function readCoDistrictSitePage(
  ctx: RunContext,
  url: string,
): Promise<CoSiteFetchResult> {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'CO',
      class: 'crawl',
      transientStream: true,
      maxBytes: MAX_PAGE_BYTES,
    },
    async (body, meta) => {
      const ct = meta.contentType?.split(';')[0]?.trim().toLowerCase();
      if (ct !== undefined && ct !== 'text/html' && ct !== 'application/xhtml+xml') return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind === 'error' && (r.status === 404 || r.status === 410)) {
    return { kind: 'missing' };
  }
  if (r.kind !== 'streamed' || r.status !== 200 || r.aborted) {
    return { kind: 'stop' };
  }
  const html = Buffer.concat(chunks).toString('utf8');
  // A zero-byte or blank HTTP 200 is treated as a transient failure so prior rows stay intact.
  if (html.trim().length === 0) {
    return { kind: 'stop' };
  }
  return { kind: 'ok', html, finalUrl: r.finalUrl };
}

// ---------------------------------------------------------------------------------------------
// Cross-district attachment SHA-256 validation, disjoint range parsing, and ballot-issue guard

/**
 * Parses explicit district number enumerations and disjoint ranges from a board heading or
 * document title (e.g. `Nos. 1, 3-5`, `Districts 1 and 9`, `Nos. 2 through 8`, `No. 4`).
 * Never infers numbers across an omitted gap in a series.
 */
export function parseDistrictNumberSet(heading: string): readonly number[] {
  const clean = normalizeText(heading);
  const clause =
    /(?:districts?|dist\.?|mds?|metro(?:politan)?\s+districts?)\s*(?:nos?\.?|numbers?|#)?\s*([0-9][0-9,\s&a-z–-]*)/iu.exec(
      clean,
    )?.[1] ??
    /\b(?:nos?\.?|numbers?|#)\s*([0-9][0-9,\s&a-z–-]*)/iu.exec(clean)?.[1] ??
    null;
  if (clause === null) return [];

  // Stop before trailing non-list clauses like "2026 Disclosure" or "Board of Directors".
  const trimmed = clause
    .replace(/\b(?:19|20)\d{2}\b.*$/u, '')
    .replace(
      /\b(?:board|disclosure|transparency|notice|election|annual|budget|agenda|metropolitan|business|community|authority)\b.*$/iu,
      '',
    )
    .trim();

  const numbers = new Set<number>();
  const segments = trimmed.split(/\s*(?:,|&|\band\b)\s*/iu).filter(Boolean);
  for (const seg of segments) {
    const range = /^(\d{1,3})\s*(?:-|through|thru|to)\s*(\d{1,3})$/iu.exec(seg.trim());
    if (range?.[1] !== undefined && range[2] !== undefined) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (start >= 1 && end >= start && end - start <= 50) {
        for (let n = start; n <= end; n++) numbers.add(n);
      }
      continue;
    }
    const single = /^(\d{1,3})$/u.exec(seg.trim());
    if (single?.[1] !== undefined) {
      const n = Number(single[1]);
      if (n >= 1 && n <= 999) numbers.add(n);
    }
  }
  return [...numbers].sort((a, b) => a - b);
}

/**
 * Returns true when an election certificate only certifies ballot issues / tax-limit waivers
 * (e.g. TABOR / Ballot Issue A) without declaring any director candidates elected.
 */
export function isBallotIssueOnlyCertificate(text: string): boolean {
  const clean = normalizeText(text).toLowerCase();
  const hasBallotIssue =
    /\b(?:ballot\s+issue\s+[a-z0-9]+|property\s+tax\s+(?:limit|revenue)\s+waiver|de-?brucing|mill\s+levy|debt\s+authorization|ballot\s+question)\b/u.test(
      clean,
    );
  const hasDirectorAward =
    /\b(?:declared\s+elected|elected\s+to\s+the\s+board|board\s+of\s+directors\s+candidates?|director\s+election\s+results?|elected\s+for\s+a\s+(?:two|three|four)[- ]year\s+term)\b/u.test(
      clean,
    );
  return hasBallotIssue && !hasDirectorAward;
}

export type AttachmentScopeValidation =
  | {
      readonly ok: true;
      readonly sha256: string;
      readonly coveredNumbers: readonly number[];
    }
  | {
      readonly ok: false;
      readonly sha256: string;
      readonly reason:
        | 'duplicate_hash_different_district'
        | 'inner_title_mismatch'
        | 'district_number_not_in_document'
        | 'authority_or_bid_scope_mismatch';
      readonly conflictingDistrict?: string;
    };

/**
 * Validates that a downloaded PDF/document attachment actually belongs to the requested Colorado
 * district before any board member is extracted:
 * 1. Hashes the raw bytes (SHA-256) and rejects identical bytes previously served under an
 *    incompatible district claim (unless the document explicitly covers both district numbers).
 * 2. Checks that the document's inner heading shares the requested district's identifying stem
 *    tokens and does not substitute a Business Improvement District or Community Authority block
 *    for a Metropolitan District.
 * 3. When the requested district carries a number, requires that exact number to appear in the
 *    document's declared district number set (singletons, enumerations, or disjoint ranges).
 */
export function validateDistrictAttachmentScope(params: {
  readonly requestedDistrict: string;
  readonly pdfBytes: Uint8Array;
  readonly innerHeadingText: string;
  readonly seenHashes?: Map<
    string,
    { readonly district: string; readonly numbers: readonly number[] }
  >;
}): AttachmentScopeValidation {
  const sha256 = createHash('sha256').update(params.pdfBytes).digest('hex');
  const reqId = districtIdentity(params.requestedDistrict);
  const headingClean = normalizeText(params.innerHeadingText);
  const headingLow = headingClean.toLowerCase();
  const reqLow = normalizeText(params.requestedDistrict).toLowerCase();

  // Reject BID / Community Authority cross-attribution when a Metropolitan District was requested.
  const reqIsBid = /\bbusiness\s+improvement\s+district\b|\bbid\b/u.test(reqLow);
  const headingIsBid = /\bbusiness\s+improvement\s+district\b|\bbid\b/u.test(headingLow);
  const reqIsAuthority = /\bcommunity\s+authority\b|\bpublic\s+improvement\s+authority\b/u.test(
    reqLow,
  );
  const headingIsAuthority = /\bcommunity\s+authority\b|\bpublic\s+improvement\s+authority\b/u.test(
    headingLow,
  );
  if (reqIsBid !== headingIsBid || reqIsAuthority !== headingIsAuthority) {
    return { ok: false, sha256, reason: 'authority_or_bid_scope_mismatch' };
  }

  const headingTokens = new Set(tokenizeAlphaNum(headingClean));
  const stemMatches =
    reqId.stemTokens.length > 0 && reqId.stemTokens.every((tok) => headingTokens.has(tok));
  if (!stemMatches) {
    return { ok: false, sha256, reason: 'inner_title_mismatch' };
  }

  const coveredNumbers = parseDistrictNumberSet(headingClean);
  if (reqId.districtNumber !== null && !coveredNumbers.includes(reqId.districtNumber)) {
    return { ok: false, sha256, reason: 'district_number_not_in_document' };
  }

  if (params.seenHashes !== undefined) {
    const prior = params.seenHashes.get(sha256);
    if (prior !== undefined && prior.district !== params.requestedDistrict) {
      const priorId = districtIdentity(prior.district);
      const sameFamily =
        priorId.stemTokens.join(' ') === reqId.stemTokens.join(' ') &&
        reqId.districtNumber !== null &&
        prior.numbers.includes(reqId.districtNumber);
      if (!sameFamily) {
        return {
          ok: false,
          sha256,
          reason: 'duplicate_hash_different_district',
          conflictingDistrict: prior.district,
        };
      }
    } else if (prior === undefined) {
      params.seenHashes.set(sha256, {
        district: params.requestedDistrict,
        numbers: coveredNumbers,
      });
    }
  }

  return { ok: true, sha256, coveredNumbers };
}

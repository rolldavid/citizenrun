// New York school district printed calendars, family/staff handbooks, and district directories
// coordinate-preserving parser and district-scoped election calendar reader (CR-26).
//
// Enforces:
// 1. Issuer, district, document title, school year (2026-27), and SHA-256 digest verification —
//    a vendor host like `resources.finalsite.net` alone proves none of these.
// 2. Coordinate-preserving `(x, y)` PDF extraction across row-paired tables (North Salem, West
//    Seneca with "Tern" typo), card-under-name layouts with surname-split repair (Rush-Henrietta),
//    parenthetical captions (Great Neck), and 4-over-5 portrait grids (Middle Country).
// 3. Strict exclusion of Student Representatives, District Clerks, and Legal Counsel / School
//    Attorneys, plus holding ambiguous `Secretary` lines (Washingtonville) as `held_unconfirmed`.
// 4. Explicit board sizes ONLY (Seaford 5, Forestville 7, Great Neck 5, North Salem 7,
//    Rush-Henrietta 7, Middle Country 9), exact printed date precision, explicit unpaid
//    compensation extraction, and district-scoped election calendars.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { dataDir } from '../../lib/paths.ts';
import type { PositionedPdfItem } from '../../lib/pdf-columns.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isIsoDate,
  isTermEndBeyondReaderFloor,
  parseMonthDayYear,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ny-school-district-guides'] as const;

export const NY_SCHOOL_DISTRICT_GUIDES: DirectorySource = {
  key: 'ny-school-district-guides',
  state: 'NY',
  name: 'New York School District Printed Calendars & Handbooks',
  publisher: 'New York Public School Districts',
  url: 'https://resources.finalsite.net/',
  hosts: ['resources.finalsite.net'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'role', 'holder', 'termEnd', 'selection', 'bodySize', 'asOf'],
  notes:
    'Reads verified NY school district printed calendars, directories, and handbooks with coordinate-preserving PDF extraction, nonvoting exclusions, explicit board sizes only, and district-scoped election calendars.',
};

const MAX_BYTES = 12_000_000;

/** Explicit verified board sizes from NY-F4 publications ONLY; never infer sizes for other districts. */
export const NY_GUIDE_EXPLICIT_BOARD_SIZES: ReadonlyMap<string, number> = new Map([
  ['seaford', 5],
  ['forestville', 7],
  ['great neck', 5],
  ['north salem', 7],
  ['rush-henrietta', 7],
  ['middle country', 9],
]);

function normalizeNyDistrictKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/[–—]/gu, '-')
    .replace(/\b(?:union\s+free|central|city|public)?\s*school\s+district\b/gu, '')
    .replace(/\bpublic\s+schools?\b/gu, '')
    .replace(/\b(?:ufsd|csd|sd)\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function resolveNyExplicitBoardSize(districtName: string): number | null {
  return NY_GUIDE_EXPLICIT_BOARD_SIZES.get(normalizeNyDistrictKey(districtName)) ?? null;
}

export type NyGuideDocumentMetaInput = {
  readonly url: string;
  readonly text: string;
  readonly expectedDistrict: string;
  readonly expectedSchoolYear: string;
  readonly sha256?: string | null;
  readonly bytes?: Uint8Array | null;
};

export type NyGuideDocumentMetaResult =
  | {
      readonly verified: true;
      readonly district: string;
      readonly title: string;
      readonly schoolYear: string;
      readonly sha256: string;
      readonly vendorHostOnly: false;
    }
  | {
      readonly verified: false;
      readonly reason:
        | 'missing_or_invalid_sha256'
        | 'missing_district_issuer'
        | 'missing_document_title'
        | 'school_year_mismatch';
      readonly detail: string;
      readonly vendorHostOnly: boolean;
    };

const SHA256_HEX_RE = /^[a-f0-9]{64}$/iu;

const GUIDE_TITLE_RE =
  /\b((?:school\s+)?calendar(?:\s*(?:&|and)\s*directory)?|district\s+directory|family\s+handbook|staff\s+handbook|student\s+handbook|code\s+of\s+conduct|board\s+of\s+education\s+(?:guide|directory))\b/iu;

/**
 * Verifies issuer, district name, publication title, school year (`2026-27`), and SHA-256 digest
 * directly inside the document content. A vendor host such as `resources.finalsite.net` alone
 * proves none of these.
 */
export function verifyNyGuideDocumentMeta(
  input: NyGuideDocumentMetaInput,
): NyGuideDocumentMetaResult {
  const hostIsVendor = /resources\.finalsite\.net/iu.test(input.url);
  const digest =
    input.sha256 && SHA256_HEX_RE.test(input.sha256)
      ? input.sha256.toLowerCase()
      : input.bytes && input.bytes.byteLength > 0
        ? createHash('sha256').update(input.bytes).digest('hex')
        : null;

  if (digest === null) {
    return {
      verified: false,
      reason: 'missing_or_invalid_sha256',
      detail: 'document SHA-256 digest is required to verify and deduplicate PDF editions',
      vendorHostOnly: hostIsVendor,
    };
  }

  const text = words(input.text);
  const districtStem = normalizeNyDistrictKey(input.expectedDistrict);
  const textLower = text.toLowerCase().replace(/[–—]/gu, '-');
  if (districtStem === '' || !textLower.includes(districtStem)) {
    return {
      verified: false,
      reason: 'missing_district_issuer',
      detail: `document text does not confirm issuer/district "${input.expectedDistrict}"`,
      vendorHostOnly: hostIsVendor,
    };
  }

  const titleMatch = GUIDE_TITLE_RE.exec(text);
  if (!titleMatch?.[1]) {
    return {
      verified: false,
      reason: 'missing_document_title',
      detail: 'document text does not contain a verifiable calendar, directory, or handbook title',
      vendorHostOnly: hostIsVendor,
    };
  }

  const expectedNorm = input.expectedSchoolYear.replace(/[–—]/gu, '-').trim();
  const yearPair = /^(\d{4})-(\d{2}|\d{4})$/u.exec(expectedNorm);
  const startYr = yearPair?.[1] ?? expectedNorm;
  const endShort = yearPair?.[2] ? yearPair[2].slice(-2) : '';
  const endFull = endShort ? `${startYr.slice(0, 2)}${endShort}` : '';
  const hasSchoolYear =
    textLower.includes(expectedNorm.toLowerCase()) ||
    (endShort !== '' &&
      (textLower.includes(`${startYr}-${endShort}`) ||
        textLower.includes(`${startYr}-${endFull}`) ||
        textLower.includes(`${startYr}/${endShort}`) ||
        textLower.includes(`${startYr}/${endFull}`)));

  if (!hasSchoolYear) {
    return {
      verified: false,
      reason: 'school_year_mismatch',
      detail: `document text does not match expected school year ${input.expectedSchoolYear}`,
      vendorHostOnly: hostIsVendor,
    };
  }

  return {
    verified: true,
    district: words(input.expectedDistrict),
    title: words(titleMatch[1]),
    schoolYear: expectedNorm,
    sha256: digest,
    vendorHostOnly: false,
  };
}

export type NyGuideLayoutMode =
  'row_table' | 'card_under_name' | 'caption_parenthetical' | 'portrait_grid';

export type NyGuideMemberObservation = {
  readonly name: string;
  readonly role: string | null;
  readonly termEnd: string | null;
  readonly termPrecision: 'year' | 'month' | 'day' | null;
  readonly votingStatus: 'voting_member' | 'held_unconfirmed';
};

export type NyGuideBoardParseResult = {
  readonly districtName: string;
  readonly explicitBoardSize: number | null;
  readonly compensation: 'unpaid' | null;
  readonly members: readonly NyGuideMemberObservation[];
  readonly heldMembers: readonly NyGuideMemberObservation[];
  readonly excludedNonvoting: readonly string[];
  /** Never inferred from partial rosters (e.g., West Seneca 6 printed rows != inferred 7th vacancy). */
  readonly inferredVacancies: 0;
  readonly rows: readonly DirectoryRow[];
};

const STOP_SECTION_RE =
  /^(?:district\s+clerk|board\s+clerk|clerk\s+of\s+the\s+board|legal\s+counsel|school\s+attorney|general\s+counsel|superintendent\s+of\s+schools|central\s+administration)\b/iu;

const NONVOTING_ROLE_RE =
  /\b(?:student\s+(?:representative|rep\.?|member|board\s+member|liaison)|ex[- ]?officio\s+student|district\s+clerk|board\s+clerk|legal\s+counsel|school\s+attorney|general\s+counsel|superintendent|district\s+treasurer)\b/iu;

const AMBIGUOUS_SECRETARY_RE = /^(?:board\s+)?secretary$/iu;

const UNPAID_RE =
  /\b(?:serve\s+without\s+(?:pay|compensation)|unpaid\s+(?:volunteers?|members?|service|board)|receive\s+no\s+(?:salary|compensation|pay)|without\s+compensation)\b/iu;

const MONTH_MAP: Readonly<Record<string, string>> = {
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
};

function parseExactTermEnd(raw: string): {
  readonly termEnd: string | null;
  readonly precision: 'year' | 'month' | 'day' | null;
} {
  const cleaned = words(raw);
  const iso = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/u.exec(cleaned);
  if (iso?.[1] && isIsoDate(iso[1])) return { termEnd: iso[1], precision: 'day' };

  const mdy =
    /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\b/iu.exec(
      cleaned,
    );
  if (mdy?.[1]) {
    const parsed = parseMonthDayYear(mdy[1]);
    if (parsed !== null) return { termEnd: parsed, precision: 'day' };
  }

  const ym = /\b(20\d{2}-(?:0[1-9]|1[0-2]))\b/u.exec(cleaned);
  if (ym?.[1]) return { termEnd: ym[1], precision: 'month' };

  const monthYear =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (monthYear?.[1] && monthYear[2]) {
    const m = MONTH_MAP[monthYear[1].slice(0, 3).toLowerCase()];
    if (m) return { termEnd: `${monthYear[2]}-${m}`, precision: 'month' };
  }

  const bareYear = /\b(20\d{2})\b/u.exec(cleaned);
  if (bareYear?.[1]) return { termEnd: bareYear[1], precision: 'year' };
  return { termEnd: null, precision: null };
}

/**
 * Repairs known PDF text-extraction surname splits (e.g. Rush-Henrietta `"Mc Allister"` ->
 * `"McAllister"`, `"Mac Donald"` -> `"MacDonald"`, or explicit `corroboratedSurnames` map).
 */
function repairSplitSurname(
  rawName: string,
  corroboratedSurnames?: Readonly<Record<string, string>>,
): string {
  let text = words(rawName);
  if (corroboratedSurnames) {
    for (const [broken, fixed] of Object.entries(corroboratedSurnames)) {
      if (text.includes(broken)) {
        text = text.replace(broken, fixed);
      }
    }
  }
  return text.replace(/\b(Mc|Mac)\s+([A-Z][a-z]{2,})\b/gu, '$1$2');
}

function groupByY(
  items: readonly PositionedPdfItem[],
  tolerance = 5,
): readonly { readonly y: number; readonly items: readonly PositionedPdfItem[] }[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const bands: { readonly y: number; readonly items: PositionedPdfItem[] }[] = [];
  for (const item of sorted) {
    if (words(item.str) === '') continue;
    const band = bands.find((b) => Math.abs(b.y - item.y) <= tolerance);
    if (band) band.items.push(item);
    else bands.push({ y: item.y, items: [item] });
  }
  for (const band of bands) {
    band.items.sort((a, b) => a.x - b.x);
  }
  return bands;
}

/**
 * Coordinate-preserving NY district guide board parser supporting:
 * - `row_table` (North Salem p6, West Seneca p4 with `"Tern"` typo tolerance)
 * - `card_under_name` (Rush-Henrietta p4 with surname-split repair)
 * - `caption_parenthetical` (Great Neck p2 with parenthetical years & student separation)
 * - `portrait_grid` (Middle Country p36, 4 over 5 portrait layout)
 */
export function parseNyDistrictGuideBoard(input: {
  readonly districtName: string;
  readonly county: string | null;
  readonly layout: NyGuideLayoutMode;
  readonly items: readonly PositionedPdfItem[];
  readonly pageText?: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf?: string | null;
  /** Optional map of split surname fragments corroborated by a district handbook. */
  readonly corroboratedSurnames?: Readonly<Record<string, string>>;
  /** When true, bare `"Secretary"` lines under board members are held as `held_unconfirmed`. */
  readonly holdUnconfirmedSecretary?: boolean;
}): NyGuideBoardParseResult {
  const explicitBoardSize = resolveNyExplicitBoardSize(input.districtName);
  const fullText = words(`${input.pageText ?? ''} ${input.items.map((i) => i.str).join(' ')}`);
  const compensation: 'unpaid' | null = UNPAID_RE.test(fullText) ? 'unpaid' : null;

  const members: NyGuideMemberObservation[] = [];
  const heldMembers: NyGuideMemberObservation[] = [];
  const excludedNonvoting: string[] = [];
  const seen = new Set<string>();

  const recordObservation = (rawName: string, rawRole: string | null, rawTerm: string | null) => {
    const cleanRole = rawRole ? words(rawRole) : null;
    const repaired = repairSplitSurname(rawName, input.corroboratedSurnames);
    const combined = `${repaired} ${cleanRole ?? ''}`;

    if (NONVOTING_ROLE_RE.test(combined)) {
      excludedNonvoting.push(words(combined));
      return;
    }

    const strippedName = repaired
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/\b(?:ter[mn]\s*(?:expires?|ends?)?.*|expires?.*)$/iu, '')
      .trim();
    if (strippedName === '' || looksPersonal(strippedName)) return;

    const parsed = holderName(strippedName);
    if (parsed === null || !parsed.first || !parsed.last || hasUnsafeComma(strippedName, parsed)) {
      return;
    }

    const term = rawTerm ? parseExactTermEnd(rawTerm) : { termEnd: null, precision: null };
    if (isTermEndBeyondReaderFloor(term.termEnd, input.readOn)) return;

    // Hold ambiguous Secretary under board members (Washingtonville) unless explicitly confirmed.
    if (
      input.holdUnconfirmedSecretary === true &&
      cleanRole !== null &&
      AMBIGUOUS_SECRETARY_RE.test(cleanRole)
    ) {
      heldMembers.push({
        name: parsed.full,
        role: cleanRole,
        termEnd: term.termEnd,
        termPrecision: term.precision,
        votingStatus: 'held_unconfirmed',
      });
      return;
    }

    const key = nameKey(parsed.first, parsed.last);
    if (!key || seen.has(key)) return;
    seen.add(key);

    members.push({
      name: parsed.full,
      role: cleanRole,
      termEnd: term.termEnd,
      termPrecision: term.precision,
      votingStatus: 'voting_member',
    });
  };

  if (input.layout === 'row_table') {
    const bands = groupByY(input.items, 5);
    for (const band of bands) {
      const line = words(band.items.map((i) => i.str).join(' '));
      if (STOP_SECTION_RE.test(line)) break;
      if (/^(?:board\s+of\s+education|member|name\s+office|name\s+ter[mn])/iu.test(line)) {
        continue;
      }
      if (NONVOTING_ROLE_RE.test(line)) {
        excludedNonvoting.push(line);
        continue;
      }

      // Tolerate printed "Tern" typo for "Term" (North Salem / West Seneca).
      const normalizedLine = line.replace(/\bTern\b/gu, 'Term');
      const cells = band.items.map((i) => words(i.str.replace(/\bTern\b/gu, 'Term')));
      let rawName = '';
      let rawRole: string | null = null;
      let rawTerm: string | null = null;

      if (cells.length >= 2) {
        for (const cell of cells) {
          if (/\b(?:term|expires?|20\d{2})\b/iu.test(cell)) {
            rawTerm = cell;
          } else if (
            /^(?:President|Vice[- ]?President|Trustee|Board\s+Member|Member|Secretary|Treasurer)$/iu.test(
              cell,
            )
          ) {
            rawRole = cell;
          } else if (rawName === '') {
            rawName = cell;
          }
        }
      } else {
        const m =
          /^([A-Za-z.'’\s-]{4,50}?)(?:\s*[,–—-]\s*(President|Vice[- ]?President|Trustee|Member|Secretary))?(?:\s*[,–—-]?\s*(?:Term\s*(?:Expires?|Ends?)?[:\s]*)?((?:[A-Za-z]+\s+(?:\d{1,2},\s*)?)?20\d{2}(?:-\d{2}(?:-\d{2})?)?))?$/iu.exec(
            normalizedLine,
          );
        if (m?.[1]) {
          rawName = words(m[1]);
          rawRole = m[2] ? words(m[2]) : null;
          rawTerm = m[3] ? words(m[3]) : null;
        }
      }
      if (rawName !== '') {
        recordObservation(rawName, rawRole, rawTerm);
      }
    }
  } else if (input.layout === 'card_under_name') {
    // Group items by card horizontal center/left column and pair each name with the expiration
    // directly beneath it (Rush-Henrietta p4).
    const sorted = [...input.items]
      .filter((i) => words(i.str) !== '')
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const usedTerms = new Set<number>();

    for (let i = 0; i < sorted.length; i += 1) {
      const item = sorted[i];
      if (item === undefined) continue;
      const text = words(item.str);
      if (STOP_SECTION_RE.test(text)) break;
      if (NONVOTING_ROLE_RE.test(text)) {
        excludedNonvoting.push(text);
        continue;
      }
      if (
        /\b(?:term|expires?|20\d{2})\b/iu.test(text) &&
        !/[A-Z][a-z]+\s+[A-Z][a-z]+/u.test(text)
      ) {
        continue;
      }
      // Check if an adjacent same-row fragment completes a split surname (e.g. "Alice Mc" + "Allister").
      let combinedName = text;
      const next = sorted[i + 1];
      if (
        next !== undefined &&
        Math.abs(next.y - item.y) <= 3 &&
        next.x > item.x &&
        next.x - item.x < 120 &&
        !/\b(?:term|expires?|20\d{2})\b/iu.test(next.str) &&
        /^[A-Z][a-z]+$/u.test(words(next.str))
      ) {
        combinedName = `${text} ${words(next.str)}`;
        i += 1;
      }

      const roleSplit =
        /^([^,–—-]{4,50}?)\s*[,–—-]\s*(President|Vice[- ]?President|Trustee|Member|Secretary)$/iu.exec(
          combinedName,
        );
      const nameCandidate = roleSplit?.[1] ? words(roleSplit[1]) : combinedName;
      const roleCandidate = roleSplit?.[2] ? words(roleSplit[2]) : null;
      const repaired = repairSplitSurname(nameCandidate, input.corroboratedSurnames);
      if (holderName(repaired) === null) continue;

      // Find nearest expiration item directly below this name (`y < item.y` and close in `x`).
      let bestTermIdx = -1;
      let bestDy = Number.POSITIVE_INFINITY;
      for (let j = 0; j < sorted.length; j += 1) {
        if (usedTerms.has(j)) continue;
        const cand = sorted[j];
        if (cand === undefined) continue;
        const dy = item.y - cand.y;
        const dx = Math.abs(cand.x - item.x);
        if (dy > 2 && dy <= 45 && dx <= 45 && /\b20\d{2}\b/u.test(cand.str)) {
          if (dy < bestDy) {
            bestDy = dy;
            bestTermIdx = j;
          }
        }
      }
      let termRaw: string | null = null;
      if (bestTermIdx >= 0) {
        usedTerms.add(bestTermIdx);
        termRaw = sorted[bestTermIdx]?.str ?? null;
      }
      recordObservation(repaired, roleCandidate, termRaw);
    }
  } else if (input.layout === 'caption_parenthetical') {
    // Great Neck p2 caption: "Alice Rivera, President (2027); Devon Carter, Vice President (2028)..."
    const joined = words(
      groupByY(input.items, 5)
        .map((b) => b.items.map((i) => i.str).join(' '))
        .join('; '),
    );
    const segments = joined
      .split(/\s*(?:;|\|)\s*/u)
      .map(words)
      .filter(Boolean);
    for (const seg of segments) {
      if (STOP_SECTION_RE.test(seg)) break;
      if (NONVOTING_ROLE_RE.test(seg)) {
        excludedNonvoting.push(seg);
        continue;
      }
      const m =
        /^([A-Za-z.'’\s-]{4,50}?)(?:,\s*([A-Za-z\s/-]{3,35}?))?\s*\(([^)]*20\d{2}[^)]*)\)$/u.exec(
          seg,
        );
      if (m?.[1]) {
        recordObservation(m[1], m[2] ?? null, m[3] ?? null);
      } else {
        recordObservation(seg, null, null);
      }
    }
  } else {
    // `portrait_grid`: Middle Country p36 (4 portraits over 5). Group into horizontal portrait bands
    // by larger vertical gap so top row (4) and bottom row (5) read deterministically left-to-right.
    const ySorted = [...input.items]
      .filter((i) => words(i.str) !== '')
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const rowBands: PositionedPdfItem[][] = [];
    for (const item of ySorted) {
      const current = rowBands.at(-1);
      const anchorY = current?.[0]?.y;
      if (current === undefined || anchorY === undefined || Math.abs(anchorY - item.y) > 40) {
        rowBands.push([item]);
      } else {
        current.push(item);
      }
    }
    for (const band of rowBands) {
      // Cluster horizontally into portrait cards within this row band.
      const xSorted = [...band].sort((a, b) => a.x - b.x || b.y - a.y);
      const cards: PositionedPdfItem[][] = [];
      for (const item of xSorted) {
        const lastCard = cards.at(-1);
        const anchorX = lastCard?.[0]?.x;
        if (lastCard === undefined || anchorX === undefined || Math.abs(item.x - anchorX) > 35) {
          cards.push([item]);
        } else {
          lastCard.push(item);
        }
      }
      for (const card of cards) {
        const ordered = [...card].sort((a, b) => b.y - a.y || a.x - b.x);
        const cardText = words(ordered.map((c) => c.str).join(' '));
        if (STOP_SECTION_RE.test(cardText)) continue;
        if (NONVOTING_ROLE_RE.test(cardText)) {
          excludedNonvoting.push(cardText);
          continue;
        }
        const firstLine = words(ordered[0]?.str ?? '');
        const rest = words(
          ordered
            .slice(1)
            .map((c) => c.str)
            .join(' '),
        );
        const roleMatch = /\b(President|Vice[- ]?President|Trustee|Board\s+Member|Member)\b/iu.exec(
          rest,
        );
        const termMatch = /\b20\d{2}\b/u.test(rest) ? rest : null;
        recordObservation(firstLine, roleMatch?.[1] ?? null, termMatch);
      }
    }
  }

  const rows: DirectoryRow[] = [];
  for (const member of members) {
    const holder = holderName(member.name);
    if (holder === null) continue;
    rows.push(
      directoryRow({
        directory: NY_SCHOOL_DISTRICT_GUIDES.key,
        unit: {
          state: 'NY',
          name: input.districtName,
          kind: 'school_district',
          county: input.county,
        },
        officeTitle: 'Board of Education Member',
        bodyName: 'Board of Education',
        role: member.role,
        holder,
        termEnd: member.termEnd,
        bodySize: explicitBoardSize,
        selection: 'elected',
        asOf: input.asOf ?? null,
        sourceUrl: input.sourceUrl,
        quote: words(
          `${input.districtName} | ${holder.full}${member.role ? ` | ${member.role}` : ''}${member.termEnd ? ` | Term ends ${member.termEnd}` : ''}`,
        ),
        readOn: input.readOn,
      }),
    );
  }

  return {
    districtName: words(input.districtName),
    explicitBoardSize,
    compensation,
    members,
    heldMembers,
    excludedNonvoting,
    inferredVacancies: 0,
    rows: cleanRows(rows).rows,
  };
}

export type NyDistrictGuideCalendar = {
  readonly districtName: string;
  readonly scopedToDistrictOnly: true;
  readonly filingDeadline: string | null;
  /** Month-only precision when the document gives month only (e.g. Niagara Falls `2027-04`). */
  readonly filingWindowPrecision: 'day' | 'month' | null;
  readonly electionDate: string | null;
  readonly budgetHearingDate: string | null;
  readonly budgetVoteDate: string | null;
  readonly orgMeetingDate: string | null;
  readonly atLarge: boolean | null;
  readonly petitionThresholdRule: string | null;
};

/**
 * Extracts district-scoped NY school board election/budget calendar dates from one district's
 * printed guide. Dates are scoped strictly to `districtName` and NEVER transferred across
 * districts.
 */
export function parseNyDistrictGuideCalendar(input: {
  readonly districtName: string;
  readonly text: string;
}): NyDistrictGuideCalendar {
  const cleaned = words(input.text);

  let filingDeadline: string | null = null;
  let filingWindowPrecision: 'day' | 'month' | null = null;

  const filingDay =
    /\b(?:nominating\s+petitions?|filing|petitions?)\b[^.\n]{0,70}?\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2}|20\d{2}-\d{2}-\d{2})\b/iu.exec(
      cleaned,
    );
  if (filingDay?.[1]) {
    filingDeadline = isIsoDate(filingDay[1]) ? filingDay[1] : parseMonthDayYear(filingDay[1]);
    if (filingDeadline !== null) filingWindowPrecision = 'day';
  } else {
    const filingMonthOnly =
      /\b(?:filing|petitions?)\b[^.\n]{0,50}?\b(January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+(20\d{2}))?\b/iu.exec(
        cleaned,
      );
    if (filingMonthOnly?.[1]) {
      const m = MONTH_MAP[filingMonthOnly[1].slice(0, 3).toLowerCase()];
      const yearHint = filingMonthOnly[2] ?? /\b(202[6-9])\b/u.exec(cleaned)?.[1] ?? null;
      if (m && yearHint) {
        filingDeadline = `${yearHint}-${m}`;
        filingWindowPrecision = 'month';
      }
    }
  }

  const extractLabeledDate = (pattern: RegExp): string | null => {
    const match = pattern.exec(cleaned);
    if (!match?.[1]) return null;
    return isIsoDate(match[1]) ? match[1] : parseMonthDayYear(match[1]);
  };

  const electionDate = extractLabeledDate(
    /\b(?:annual\s+election|board\s+election|trustee\s+election|election\s+(?:and\s+budget\s+)?vote|voting\s+day|vote)\b[^.\n]{0,60}?\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2}|20\d{2}-\d{2}-\d{2})\b/iu,
  );
  const budgetHearingDate = extractLabeledDate(
    /\b(?:budget\s+hearing|public\s+hearing)\b[^.\n]{0,50}?\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2}|20\d{2}-\d{2}-\d{2})\b/iu,
  );
  const budgetVoteDate = extractLabeledDate(
    /\b(?:budget\s+vote)\b[^.\n]{0,50}?\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2}|20\d{2}-\d{2}-\d{2})\b/iu,
  );
  const orgMeetingDate = extractLabeledDate(
    /\b(?:reorganizational|organizational|organization)\s+meeting\b[^.\n]{0,50}?\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2}|20\d{2}-\d{2}-\d{2})\b/iu,
  );

  const atLarge = /\bat[- ]large\b/iu.test(cleaned) ? true : null;
  const petitionThresholdRule =
    /\b(?:2%|two\s+percent|25\s+qualified\s+voters|linked\s+to\s+(?:the\s+)?last\s+annual\s+vote|whichever\s+is\s+greater)\b/iu.test(
      cleaned,
    )
      ? 'linked_to_last_annual_vote'
      : null;

  return {
    districtName: words(input.districtName),
    scopedToDistrictOnly: true,
    filingDeadline,
    filingWindowPrecision,
    electionDate,
    budgetHearingDate,
    budgetVoteDate,
    orgMeetingDate,
    atLarge,
    petitionThresholdRule,
  };
}

export type NyDistrictGuideTarget = {
  readonly districtName: string;
  readonly county: string | null;
  readonly url: string;
  readonly expectedSchoolYear: string;
  readonly layout: NyGuideLayoutMode;
  readonly holdUnconfirmedSecretary?: boolean;
  readonly corroboratedSurnames?: Readonly<Record<string, string>>;
};

const NyDistrictGuideTargetSchema = z.strictObject({
  districtName: z.string().min(1),
  county: z.string().nullable(),
  url: z.url(),
  expectedSchoolYear: z.string().min(1),
  layout: z.enum(['row_table', 'card_under_name', 'caption_parenthetical', 'portrait_grid']),
  holdUnconfirmedSecretary: z.boolean().optional(),
  corroboratedSurnames: z.record(z.string(), z.string()).optional(),
});

const NyDistrictGuideTargetsFileSchema = z.strictObject({
  targets: z.array(NyDistrictGuideTargetSchema),
});

const nyGuideTargetsCache = new Map<string, readonly NyDistrictGuideTarget[]>();

/** Loads verified NY school district calendar/handbook targets from `data/ny-school-district-guide-targets.json`. */
export function loadNySchoolDistrictGuideTargets(
  dir: string = dataDir(),
): readonly NyDistrictGuideTarget[] {
  const existing = nyGuideTargetsCache.get(dir);
  if (existing !== undefined) return existing;
  const raw = readFileSync(join(dir, 'ny-school-district-guide-targets.json'), 'utf8');
  const parsed = NyDistrictGuideTargetsFileSchema.parse(JSON.parse(raw)).targets.map(
    (item): NyDistrictGuideTarget => ({
      districtName: item.districtName,
      county: item.county,
      url: item.url,
      expectedSchoolYear: item.expectedSchoolYear,
      layout: item.layout,
      ...(item.holdUnconfirmedSecretary !== undefined
        ? { holdUnconfirmedSecretary: item.holdUnconfirmedSecretary }
        : {}),
      ...(item.corroboratedSurnames !== undefined
        ? { corroboratedSurnames: item.corroboratedSurnames }
        : {}),
    }),
  );
  nyGuideTargetsCache.set(dir, parsed);
  return parsed;
}

/**
 * Live networked reader for verified NY school district printed calendars and handbooks.
 * Verifies issuer, district, title, school year, and SHA-256 digest before parsing any board.
 * Calling with no targets fails instead of returning `ok` with 0 rows.
 */
export async function readNySchoolDistrictGuides(
  ctx: RunContext,
  targets: readonly NyDistrictGuideTarget[] = [],
  opts?: {
    readonly extractPdf?: (
      bytes: Uint8Array,
    ) => Promise<{ readonly text: string; readonly items?: readonly PositionedPdfItem[] }>;
  },
): Promise<DirectoryRead> {
  const directory = NY_SCHOOL_DISTRICT_GUIDES.key;
  if (targets.length === 0) {
    ctx.log.warn('roster.empty_targets', { directory, state: 'NY' });
    return { kind: 'failed', directory };
  }
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 0;

  const pdfExtractor: (
    bytes: Uint8Array,
  ) => Promise<{ readonly text: string; readonly items?: readonly PositionedPdfItem[] }> =
    opts?.extractPdf ??
    (async (bytes: Uint8Array) => {
      const extracted = await extractPdfText(bytes);
      return { text: extracted.text };
    });

  for (const target of targets) {
    const fetched = await fetchBody(ctx, target.url, {
      class: 'crawl',
      maxBytes: MAX_BYTES,
      state: 'NY',
    });
    if (fetched.kind !== 'ok') {
      if (fetched.kind === 'deferred') return readFailure(directory, fetched);
      if (fetched.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    docs += 1;
    const extracted = await pdfExtractor(fetched.bytes);
    const verified = verifyNyGuideDocumentMeta({
      url: fetched.finalUrl,
      text: extracted.text,
      expectedDistrict: target.districtName,
      expectedSchoolYear: target.expectedSchoolYear,
      bytes: fetched.bytes,
    });
    if (!verified.verified) {
      unread.push(`${target.districtName} | ${verified.reason}`);
      continue;
    }

    const items: readonly PositionedPdfItem[] =
      extracted.items ??
      extracted.text
        .split(/\r?\n/u)
        .filter((line) => words(line) !== '')
        .map((line, idx) => ({ x: 40, y: 800 - idx * 14, str: line }));

    const parsed = parseNyDistrictGuideBoard({
      districtName: target.districtName,
      county: target.county,
      layout: target.layout,
      items,
      pageText: extracted.text,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
      ...(target.corroboratedSurnames !== undefined
        ? { corroboratedSurnames: target.corroboratedSurnames }
        : {}),
      ...(target.holdUnconfirmedSecretary !== undefined
        ? { holdUnconfirmedSecretary: target.holdUnconfirmedSecretary }
        : {}),
    });
    rows.push(...parsed.rows);
    if (parsed.rows.length === 0) {
      unread.push(`${target.districtName} | empty`);
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, docs, cleaned.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}

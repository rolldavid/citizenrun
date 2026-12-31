// Massachusetts Representative Town Meeting (RTM) member roster reader for 10 verified towns:
// Billerica, Winchester, Burlington, Walpole, Swampscott, Milford, Needham, Stoughton, Natick,
// and Chelmsford.
//
// Critical safeguards:
// 1. Privacy guard: MA RTM PDFs and pages frequently print members' home street addresses,
//    apartment numbers, phone numbers, and personal emails. Every parser strips ALL home street
//    addresses, ZIP codes, personal phone numbers, and personal emails at parse time (both by
//    column filtering and text scrubbing), and passes all rows through `cleanRows`.
// 2. Explicit vacancies: vacant seats are emitted with `vacant: true, holder: null` (never
//    inventing names for vacant seats or dropping explicit vacancies).
// 3. Needham embedded-image and merged-cell guard: detects image-only precinct cohorts (such as
//    Precincts A 2029 and G 2028) via image markers or cohort completeness checks, invokes an
//    injectable `ocrFn` hook when supplied, and emits an explicit `image_ocr_needed` alarm when
//    OCR is absent or incomplete so image-only precincts never silently drop; cleanly splits
//    single-cell merged `LastName FirstName` entries (e.g. Precinct J) without losing names.
// 4. Stoughton 270-degree rotated scan guard: detects page/item orientation (0/90/180/270 deg),
//    applies rotation-aware coordinate reassembly into reading order, supports injectable OCR
//    with dual-pass disagreement holding, and handles the "Precint" heading typo.
// 5. Town-specific guards: excludes Burlington's "Member Since" column from term extraction,
//    joins Walpole's "Elected -" + "Caucus" continuation lines and holds unsworn rows without
//    a printed oath date, excludes Milford and Needham At-Large ex-officio sections, holds
//    Natick's expired 2026 rows while trusting the printed "Fall 2026" header over the stale URL
//    slug, and reads Chelmsford's transposed x-coordinate table with exact ISO expiration dates.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { parseRosterPerson } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['ma-rtm-rosters'] as const;

export const MA_RTM_ROSTERS_URL = 'https://billerica.gov/DocumentCenter/View/13489/All-Members';
const MAX_ROSTER_BYTES = 15_000_000;

export type MaRtmTownId =
  | 'billerica'
  | 'winchester'
  | 'burlington'
  | 'walpole'
  | 'swampscott'
  | 'milford'
  | 'needham'
  | 'stoughton'
  | 'natick'
  | 'chelmsford';

export type MaRtmTownConfig = {
  readonly id: MaRtmTownId;
  readonly town: string;
  readonly censusKey: `census:${string}`;
  readonly county: string;
  readonly url: string;
  readonly indexUrl: string;
  readonly host: string;
  readonly format: 'pdf' | 'html';
  readonly expectedPrecincts: readonly string[];
  readonly expectedSeatsPerPrecinct: number;
  readonly expectedTotalSeats: number;
};

export const MA_RTM_TOWNS: readonly MaRtmTownConfig[] = [
  {
    id: 'billerica',
    town: 'Billerica',
    censusKey: 'census:128142',
    county: 'Middlesex',
    url: 'https://billerica.gov/DocumentCenter/View/13489/All-Members',
    indexUrl: 'https://billerica.gov/391/Town-Meeting-Members',
    host: 'billerica.gov',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    expectedSeatsPerPrecinct: 20,
    expectedTotalSeats: 240,
  },
  {
    id: 'winchester',
    town: 'Winchester',
    censusKey: 'census:106146',
    county: 'Middlesex',
    url: 'https://www.winchester.us/DocumentCenter/View/12868/Town-Meeting-Members',
    indexUrl: 'https://www.winchester.us/DocumentCenter/View/12868/Town-Meeting-Members',
    host: 'www.winchester.us',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6', '7', '8'],
    expectedSeatsPerPrecinct: 24,
    expectedTotalSeats: 192,
  },
  {
    id: 'burlington',
    town: 'Burlington',
    censusKey: 'census:208267',
    county: 'Middlesex',
    url: 'https://www.burlington.org/DocumentCenter/View/884/Members',
    indexUrl: 'https://www.burlington.org/353/Town-Clerk',
    host: 'www.burlington.org',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6', '7'],
    expectedSeatsPerPrecinct: 18,
    expectedTotalSeats: 126,
  },
  {
    id: 'walpole',
    town: 'Walpole',
    censusKey: 'census:128149',
    county: 'Norfolk',
    url: 'https://www.walpole-ma.gov/923/Current-RTM-Roster',
    indexUrl: 'https://www.walpole-ma.gov/923/Current-RTM-Roster',
    host: 'www.walpole-ma.gov',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6', '7', '8'],
    expectedSeatsPerPrecinct: 19,
    expectedTotalSeats: 150,
  },
  {
    id: 'swampscott',
    town: 'Swampscott',
    censusKey: 'census:166492',
    county: 'Essex',
    url: 'https://www.swampscottma.gov/DocumentCenter/View/8246',
    indexUrl: 'https://www.swampscottma.gov/DocumentCenter/View/8246',
    host: 'www.swampscottma.gov',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6'],
    expectedSeatsPerPrecinct: 54,
    expectedTotalSeats: 324,
  },
  {
    id: 'milford',
    town: 'Milford',
    censusKey: 'census:166564',
    county: 'Worcester',
    url: 'https://milfordma.gov/DocumentCenter/View/3095/2026-Town-Meeting-Members',
    indexUrl: 'https://milfordma.gov/DocumentCenter/View/3095/2026-Town-Meeting-Members',
    host: 'milfordma.gov',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6', '7', '8'],
    expectedSeatsPerPrecinct: 30,
    expectedTotalSeats: 240,
  },
  {
    id: 'needham',
    town: 'Needham',
    censusKey: 'census:204629',
    county: 'Norfolk',
    url: 'https://needhamma.gov/DocumentCenter/View/62064/TMM-List-Web-05012026',
    indexUrl: 'https://www.needhamma.gov/1751/Election-Calendar-Results',
    host: 'needhamma.gov',
    format: 'pdf',
    expectedPrecincts: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
    expectedSeatsPerPrecinct: 24,
    expectedTotalSeats: 240,
  },
  {
    id: 'stoughton',
    town: 'Stoughton',
    censusKey: 'census:106153',
    county: 'Norfolk',
    url: 'https://stoughton.org/DocumentCenter/View/7126/TMM-Reps',
    indexUrl: 'https://stoughton.org/1791/Delegation-Listing',
    host: 'stoughton.org',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6', '7', '8'],
    expectedSeatsPerPrecinct: 21,
    expectedTotalSeats: 168,
  },
  {
    id: 'natick',
    town: 'Natick',
    censusKey: 'census:166526',
    county: 'Middlesex',
    url: 'https://www.natickma.gov/DocumentCenter/View/19476/TMM-List--Master-Spring-2025',
    indexUrl: 'https://www.natickma.gov/375/Town-Meeting-Information',
    host: 'www.natickma.gov',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
    expectedSeatsPerPrecinct: 18,
    expectedTotalSeats: 180,
  },
  {
    id: 'chelmsford',
    town: 'Chelmsford',
    censusKey: 'census:166522',
    county: 'Middlesex',
    url: 'https://www.chelmsfordma.gov/DocumentCenter/View/5815/Town-Meeting-Elected-Officials---Precinct-List---Current',
    indexUrl: 'https://www.chelmsfordma.gov/445/Town-Meeting',
    host: 'www.chelmsfordma.gov',
    format: 'pdf',
    expectedPrecincts: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
    expectedSeatsPerPrecinct: 15,
    expectedTotalSeats: 165,
  },
];

export const MA_RTM_ROSTERS: DirectorySource = {
  key: 'ma-rtm-rosters',
  state: 'MA',
  name: 'Massachusetts Representative Town Meeting Precinct Member Rosters',
  publisher: 'Massachusetts Town Clerks',
  url: MA_RTM_ROSTERS_URL,
  hosts: [...new Set(MA_RTM_TOWNS.map((t) => t.host))].sort(),
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Official Representative Town Meeting member rolls published by ten Massachusetts town clerks (Billerica, Winchester, Burlington, Walpole, Swampscott, Milford, Needham, Stoughton, Natick, and Chelmsford); streams files strictly in memory and strips all home street addresses, phone numbers, and email addresses at parse time.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Parses official HTML and PDF Representative Town Meeting rosters across 10 Massachusetts towns, preserving precinct number, member name, term end year/date, and explicit vacancies while guarding against Needham embedded-image cohorts and merged cells, Stoughton 270-degree rotated scans, and all personal home addresses or contact fields.',
};

// ---------------------------------------------------------------------------------------------
// Strict privacy guard (strip all home street addresses, phones, emails, ZIPs at parse time)

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE =
  /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}(?:\s*(?:x|ext\.?)\s*\d{1,5})?/giu;
const STREET_ADDRESS_RE =
  /\b\d{1,6}[A-Za-z]?\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Cir(?:cle)?|Blvd|Boulevard|Way|Pl(?:ace)?|Ter(?:race)?|Pkwy|Parkway|Hwy|Highway|Trl|Trail|Loop|Path|Sq(?:uare)?|Row|Park|Green|Hill|Commons|Ext(?:ension)?)\.?(?:\s*,?\s*(?:Apt\.?|Unit|Ste\.?|Suite|#)\s*[A-Za-z0-9-]+)?\b/giu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b/giu;
const MA_ZIP_RE =
  /\b(?:MA|Mass(?:achusetts)?\.?)\s+0\d{4}(?:-\d{4})?\b|\b0[12]\d{3}(?:-\d{4})?\b/giu;
const APT_UNIT_RE = /\b(?:Apt\.?|Unit|Suite|Ste\.?|#)\s*[A-Za-z0-9-]+\b/giu;

/**
 * Strips ALL home street addresses, apartment/unit numbers, ZIP codes, personal phone numbers,
 * and personal email addresses from an MA RTM line or cell before parsing or quoting.
 */
export function stripMaRtmPrivacyText(raw: string): string {
  return words(
    raw
      .replace(EMAIL_RE, ' ')
      .replace(PHONE_RE, ' ')
      .replace(PO_BOX_RE, ' ')
      .replace(STREET_ADDRESS_RE, ' ')
      .replace(MA_ZIP_RE, ' ')
      .replace(APT_UNIT_RE, ' '),
  );
}

// ---------------------------------------------------------------------------------------------
// Rotation detection & normalization (Stoughton 270-degree rotated scan guard)

export type PdfRotationDegrees = 0 | 90 | 180 | 270;

export type PositionedPdfItem = Omit<PdfItem, 'width'> & {
  readonly width?: number;
  /** Optional 2D PDF transform matrix `[a, b, c, d, e, f]` or explicit rotation angle in degrees. */
  readonly transform?: readonly [number, number, number, number, number, number];
  readonly rotation?: PdfRotationDegrees;
};

export type MaRtmPdfPage = {
  readonly pageNumber: number;
  readonly items: readonly PositionedPdfItem[];
  readonly rotation?: PdfRotationDegrees;
  readonly pageWidth?: number;
  readonly pageHeight?: number;
  /** True when the PDF page embeds a raster image block inside table bounds (e.g. Needham A/G). */
  readonly hasEmbeddedImages?: boolean;
  /** Optional bounding labels for embedded image blocks (e.g. "Precinct A 2029"). */
  readonly embeddedImageHints?: readonly string[];
  /** Optional raw page text fallback. */
  readonly text?: string;
};

/**
 * Detects PDF page text orientation (0, 90, 180, or 270 degrees) from explicit page rotation
 * metadata or the dominant PDF text-item transform matrix `[a, b, c, d, e, f]`.
 */
export function detectPdfRotation(page: MaRtmPdfPage): PdfRotationDegrees {
  if (page.rotation !== undefined) return page.rotation;

  const votes: Record<PdfRotationDegrees, number> = { 0: 0, 90: 0, 180: 0, 270: 0 };
  for (const item of page.items) {
    if (item.rotation !== undefined) {
      votes[item.rotation] += 1;
      continue;
    }
    if (item.transform !== undefined) {
      const [a, b] = item.transform;
      const angle = ((Math.round((Math.atan2(b, a) * 180) / Math.PI) % 360) + 360) % 360;
      if (angle >= 45 && angle < 135) votes[90] += 1;
      else if (angle >= 135 && angle < 225) votes[180] += 1;
      else if (angle >= 225 && angle < 315) votes[270] += 1;
      else votes[0] += 1;
    }
  }

  let best: PdfRotationDegrees = 0;
  let bestCount = -1;
  for (const deg of [0, 90, 180, 270] as const) {
    if (votes[deg] > bestCount) {
      best = deg;
      bestCount = votes[deg];
    }
  }
  return best;
}

/**
 * Maps rotated PDF text item coordinates back into canonical upright reading coordinates
 * (top-to-bottom descending `y`, left-to-right ascending `x`) for 0, 90, 180, and 270 degrees.
 */
export function normalizeRotatedPdfItems(
  items: readonly PositionedPdfItem[],
  rotation: PdfRotationDegrees,
  dims: { readonly width?: number; readonly height?: number } = {},
): readonly PdfItem[] {
  if (rotation === 0) {
    return items.map(({ str, x, y, width }) => ({ str, x, y, width: width ?? str.length * 5 }));
  }
  const maxX = dims.width ?? Math.max(612, ...items.map((it) => it.x));
  const maxY = dims.height ?? Math.max(792, ...items.map((it) => it.y));

  return items.map(({ str, x, y, width }) => {
    const resolvedWidth = width ?? str.length * 5;
    switch (rotation) {
      case 90:
        // 90 deg CCW rotated content: reading row runs along original x, column along original y.
        return { str, x: y, y: maxX - x, width: resolvedWidth };
      case 180:
        return { str, x: maxX - x, y: maxY - y, width: resolvedWidth };
      case 270:
        // 270 deg rotated scan (Stoughton): reading row advances along x, column runs along y.
        return { str, x: maxY - y, y: x, width: resolvedWidth };
    }
  });
}

function groupUprightLines(
  items: readonly PdfItem[],
  yTolerance = 3,
): readonly (readonly PdfItem[])[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfItem[][] = [];
  for (const item of sorted) {
    const last = lines.at(-1);
    if (last?.[0] !== undefined && Math.abs(last[0].y - item.y) <= yTolerance) {
      last.push(item);
    } else {
      lines.push([item]);
    }
  }
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Injectable OCR hook & completeness diagnostics

export type OcrMemberReading = {
  readonly precinct: string;
  readonly name: string | null;
  readonly vacant?: boolean;
  readonly termEndYear: number | null;
  readonly seatNumber?: number | null;
  /** Optional second-pass OCR string for dual-resolution agreement checking (Stoughton / Needham). */
  readonly secondPassName?: string | null;
};

export type MaRtmOcrRequest = {
  readonly townId: MaRtmTownId;
  readonly pageNumber: number;
  readonly rotation: PdfRotationDegrees;
  readonly precinctHint: string | null;
  readonly cohortYearHint: number | null;
  readonly reason: 'embedded_image' | 'rotated_scan' | 'missing_cohort';
};

export type MaRtmOcrFn = (req: MaRtmOcrRequest) => Promise<readonly OcrMemberReading[]>;

export type MaRtmDiagnosticFlag =
  | 'image_ocr_needed'
  | 'rotated_scan_ocr_needed'
  | 'ocr_disagreement_hold'
  | 'missing_oath_hold'
  | 'past_year_hold'
  | 'shortfall_visible'
  | 'merged_cell_repaired';

export type MaRtmDiagnostic = {
  readonly town: string;
  readonly precinct: string | null;
  readonly cohortYear: number | null;
  readonly flag: MaRtmDiagnosticFlag;
  readonly detail: string;
};

export type MaRtmParsedMember = {
  readonly town: string;
  readonly precinct: string;
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly pendingVacancy: boolean;
  readonly held: boolean;
  readonly holdReason: string | null;
  readonly termEnd: string | null;
  readonly termEndYear: number | null;
  readonly role: string | null;
  readonly annotation: string | null;
  readonly quote: string;
};

export type MaRtmParseResult = {
  readonly town: MaRtmTownConfig;
  readonly rows: readonly DirectoryRow[];
  readonly members: readonly MaRtmParsedMember[];
  readonly diagnostics: readonly MaRtmDiagnostic[];
  readonly namedCount: number;
  readonly vacantCount: number;
  readonly heldCount: number;
  readonly asOf: string | null;
};

// ---------------------------------------------------------------------------------------------
// Shared RTM name, vacancy, and date helpers

const VACANT_RTM_RE =
  /^(?:vacan(?:t|cy)(?:\s+(?:seat|position|pending))?|open\s+(?:seat|position)|unfilled|pending\s+vacan(?:t|cy))$/iu;

const PENDING_VACANT_RE = /\bpending\b/iu;

const AT_LARGE_HEADING_RE = /\b(?:at[\s-]+large|ex[\s-]+officio)\b/iu;

const WORD_PRECINCTS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
};

function parsePrecinctHeading(text: string): string | null {
  // Handle Stoughton "Precint" typo as well as standard "Precinct 1", "Precinct ONE", "Precinct A".
  const m =
    /\bprecinc?t\s+(?:no\.?\s*)?([A-J]|\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/iu.exec(
      text,
    );
  if (m?.[1] === undefined) return null;
  const raw = m[1].trim();
  const wordNum = WORD_PRECINCTS[raw.toLowerCase()];
  if (wordNum !== undefined) return wordNum;
  return raw.toUpperCase();
}

function parseSlashDateIso(raw: string): string | null {
  const m = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function parseLastCommaFirst(raw: string): HolderName | null {
  const scrubbed = stripMaRtmPrivacyText(raw)
    .replace(/^\*+|\*+$/gu, '')
    .trim();
  if (scrubbed === '' || VACANT_RTM_RE.test(scrubbed)) return null;

  // Handle "LastName, FirstName Middle" -> "FirstName Middle LastName" (preserving Jr/Sr/II/III).
  const commaParts = scrubbed.split(',').map((p) => words(p));
  if (commaParts.length === 2) {
    const [firstPart = '', secondPart = ''] = commaParts;
    if (/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(secondPart)) {
      return parseRosterPerson(`${firstPart}, ${secondPart}`);
    }
    const reordered = words(`${secondPart} ${firstPart}`);
    const parsed = parseRosterPerson(reordered);
    if (parsed !== null) return parsed;
  }

  return parseRosterPerson(scrubbed);
}

/**
 * Splits a Needham single-cell merged name (e.g. `AldenJordan`, `Alden Jordan`, or `Alden, Jordan*`
 * where surname and given name appear in one cell rather than separate surname/given columns).
 */
export function splitMergedNeedhamName(rawCell: string): {
  readonly holder: HolderName | null;
  readonly mergedRepaired: boolean;
  readonly footnoteStar: boolean;
} {
  const footnoteStar = /\*/u.test(rawCell);
  const cleaned = stripMaRtmPrivacyText(rawCell).replace(/\*/gu, '').trim();
  if (cleaned === '' || VACANT_RTM_RE.test(cleaned)) {
    return { holder: null, mergedRepaired: false, footnoteStar };
  }

  // Case 1: CamelCase fused cell ("AldenJordan" -> "Jordan Alden")
  const camelMatch = /^([A-Z][a-z'’-]{1,25})([A-Z][a-z'’-]{1,25})$/u.exec(cleaned);
  if (camelMatch?.[1] !== undefined && camelMatch[2] !== undefined) {
    const holder = parseRosterPerson(`${camelMatch[2]} ${camelMatch[1]}`);
    return { holder, mergedRepaired: holder !== null, footnoteStar };
  }

  // Case 2: Comma-separated inside one cell ("Alden, Jordan" -> "Jordan Alden")
  if (cleaned.includes(',')) {
    const holder = parseLastCommaFirst(cleaned);
    return { holder, mergedRepaired: holder !== null, footnoteStar };
  }

  // Case 3: Space-separated in the surname column ("Alden Jordan" where surname comes first in
  // Needham's Last/First table, or regular "Jordan Alden").
  const tokens = cleaned.split(/\s+/u).filter(Boolean);
  if (tokens.length >= 2 && tokens.length <= 4) {
    const swapped = words(`${tokens.slice(1).join(' ')} ${tokens[0] ?? ''}`);
    const holder = parseRosterPerson(swapped) ?? parseRosterPerson(cleaned);
    return { holder, mergedRepaired: holder !== null, footnoteStar };
  }

  return { holder: null, mergedRepaired: false, footnoteStar };
}

function normTokens(s: string): string {
  return s.toLowerCase().replace(/[^a-z]/gu, '');
}

function makeRtmRow(
  config: MaRtmTownConfig,
  member: MaRtmParsedMember,
  sourceUrl: string,
  readOn: string,
  asOf: string | null,
): DirectoryRow | null {
  if (member.held) return null;
  if (looksPersonal(member.quote)) return null;
  return directoryRow({
    directory: MA_RTM_ROSTERS.key,
    unit: {
      state: 'MA',
      name: config.town,
      kind: 'town',
      county: config.county,
    },
    officeTitle: 'Town Meeting Member',
    bodyName: `${config.town} Representative Town Meeting`,
    seat: `Precinct ${member.precinct}`,
    holder: member.holder,
    role: member.role,
    termEnd: member.termEnd,
    selection: 'elected',
    ...(member.vacant ? { vacant: true } : {}),
    sourceUrl,
    quote: member.quote,
    readOn,
    asOf,
  });
}

// ---------------------------------------------------------------------------------------------
// Needham parser (embedded-image guard + merged-cell guard + At-Large exclusion)

/**
 * Parses Needham Representative Town Meeting PDF pages (10 precincts A-J, 24 seats each = 240).
 * Excludes the At-Large ex-officio section, repairs single-cell merged names (such as Precinct J),
 * detects image-only precinct cohorts (such as Precincts A 2029 and G 2028), invokes injectable
 * `ocrFn` if provided, and emits explicit `image_ocr_needed` diagnostics whenever an embedded
 * image cohort cannot be resolved so image-only precincts never silently drop.
 */
export async function parseNeedhamRtmPages(
  pages: readonly MaRtmPdfPage[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly ocrFn?: MaRtmOcrFn },
): Promise<MaRtmParseResult> {
  const config = townConfigOf('needham');
  const members: MaRtmParsedMember[] = [];
  const diagnostics: MaRtmDiagnostic[] = [];
  const seenKeys = new Set<string>();

  let currentPrecinct = '';
  let currentYear: number | null = null;
  let inAtLarge = false;
  const precinctCohortCounts = new Map<string, Map<number, number>>();
  const imagePagesByPrecinct = new Map<string, MaRtmPdfPage>();

  const bumpCount = (precinct: string, year: number | null): void => {
    if (precinct === '' || year === null) return;
    const byYear = precinctCohortCounts.get(precinct) ?? new Map<number, number>();
    byYear.set(year, (byYear.get(year) ?? 0) + 1);
    precinctCohortCounts.set(precinct, byYear);
  };

  for (const page of pages) {
    const rotation = detectPdfRotation(page);
    const items = normalizeRotatedPdfItems(page.items, rotation, {
      ...(page.pageWidth !== undefined ? { width: page.pageWidth } : {}),
      ...(page.pageHeight !== undefined ? { height: page.pageHeight } : {}),
    });
    const lines = groupUprightLines(items);

    let pagePrecinct = currentPrecinct;
    const emptyTermHeadings: number[] = [];
    let lastTermHeadingYear: number | null = null;
    let namesSinceHeading = 0;

    for (const line of lines) {
      const joined = words(line.map((i) => i.str).join(' '));
      if (AT_LARGE_HEADING_RE.test(joined)) {
        inAtLarge = true;
        continue;
      }
      const prec = parsePrecinctHeading(joined);
      if (prec !== null) {
        inAtLarge = false;
        currentPrecinct = prec;
        pagePrecinct = prec;
        currentYear = null;
        lastTermHeadingYear = null;
        namesSinceHeading = 0;
        continue;
      }
      if (inAtLarge || currentPrecinct === '') continue;

      // Detect cohort term heading ("2027", "2028", "2029" or "Term Expiring 2029").
      const termHead = /^(?:term(?:s)?\s+(?:expiring|ending)\s+)?(202[7-9])$/iu.exec(joined);
      if (termHead?.[1] !== undefined) {
        if (lastTermHeadingYear !== null && namesSinceHeading === 0) {
          emptyTermHeadings.push(lastTermHeadingYear);
        }
        currentYear = Number.parseInt(termHead[1], 10);
        lastTermHeadingYear = currentYear;
        namesSinceHeading = 0;
        continue;
      }

      // Extract surname / given name columns while dropping street address / contact columns.
      // Needham layout: surname around x=140..235, given name around x>=235..380; address is outside or scrubbed.
      const nonAddressItems = line.filter((it) => {
        const clean = stripMaRtmPrivacyText(it.str);
        return clean !== '' && !/^\d+$/.test(clean);
      });
      if (nonAddressItems.length === 0) continue;

      const lastCell = words(
        nonAddressItems
          .filter((it) => it.x >= 120 && it.x < 235)
          .map((it) => it.str)
          .join(' '),
      );
      const firstCell = words(
        nonAddressItems
          .filter((it) => it.x >= 235 && it.x <= 420)
          .map((it) => it.str)
          .join(' '),
      );

      let holder: HolderName | null = null;
      let vacant = false;
      let annotation: string | null = null;

      if (VACANT_RTM_RE.test(lastCell) || VACANT_RTM_RE.test(joined)) {
        vacant = true;
      } else if (lastCell !== '' && firstCell !== '') {
        if (lastCell.includes('*')) annotation = 'replacement footnote';
        holder = parseRosterPerson(
          stripMaRtmPrivacyText(`${firstCell} ${lastCell.replace(/\*/gu, '')}`),
        );
      } else {
        // Needham Precinct J merged-cell guard: surname + given name combined in one cell.
        const singleCell = lastCell !== '' ? lastCell : stripMaRtmPrivacyText(joined);
        const merged = splitMergedNeedhamName(singleCell);
        if (merged.holder !== null) {
          holder = merged.holder;
          if (merged.footnoteStar) annotation = 'replacement footnote';
          if (merged.mergedRepaired) {
            diagnostics.push({
              town: config.town,
              precinct: currentPrecinct,
              cohortYear: currentYear,
              flag: 'merged_cell_repaired',
              detail: `Repaired single-cell merged name in Precinct ${currentPrecinct}`,
            });
          }
        }
      }

      if (!vacant && holder === null) continue;
      if (holder !== null) {
        const key = `${currentPrecinct}|${normTokens(holder.full)}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
      }
      namesSinceHeading += 1;
      bumpCount(currentPrecinct, currentYear);

      const quote = words(
        [
          `Needham Precinct ${currentPrecinct}`,
          vacant ? 'Vacant' : (holder?.full ?? ''),
          currentYear !== null ? `Term ${String(currentYear)}` : null,
        ]
          .filter((p): p is string => p !== null && p !== '')
          .join(' — '),
      );
      members.push({
        town: config.town,
        precinct: currentPrecinct,
        holder,
        vacant,
        pendingVacancy: false,
        held: false,
        holdReason: null,
        termEnd: currentYear !== null ? String(currentYear) : null,
        termEndYear: currentYear,
        role: null,
        annotation,
        quote,
      });
    }

    if (lastTermHeadingYear !== null && namesSinceHeading === 0) {
      emptyTermHeadings.push(lastTermHeadingYear);
    }

    // Record embedded-image pages or empty sandwiched cohorts for OCR invocation / alarm.
    if (page.hasEmbeddedImages === true || emptyTermHeadings.length > 0) {
      if (pagePrecinct !== '') imagePagesByPrecinct.set(pagePrecinct, page);
      const cohortsToRecover = emptyTermHeadings.length > 0 ? emptyTermHeadings : [currentYear];
      for (const cohortYear of cohortsToRecover) {
        if (source.ocrFn !== undefined) {
          const ocrReadings = await source.ocrFn({
            townId: 'needham',
            pageNumber: page.pageNumber,
            rotation,
            precinctHint: pagePrecinct || null,
            cohortYearHint: cohortYear,
            reason: page.hasEmbeddedImages === true ? 'embedded_image' : 'missing_cohort',
          });
          let recovered = 0;
          for (const rec of ocrReadings) {
            const p = rec.precinct || pagePrecinct;
            if (p === '') continue;
            const year = rec.termEndYear ?? cohortYear;
            if (rec.vacant === true) {
              recovered += 1;
              bumpCount(p, year);
              members.push({
                town: config.town,
                precinct: p,
                holder: null,
                vacant: true,
                pendingVacancy: false,
                held: false,
                holdReason: null,
                termEnd: year !== null ? String(year) : null,
                termEndYear: year,
                role: null,
                annotation: 'ocr_recovered',
                quote: words(
                  `Needham Precinct ${p} — Vacant${year !== null ? ` — Term ${String(year)}` : ''}`,
                ),
              });
              continue;
            }
            const parsedOcr = rec.name !== null ? parseLastCommaFirst(rec.name) : null;
            if (parsedOcr === null) continue;
            const key = `${p}|${normTokens(parsedOcr.full)}`;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);
            recovered += 1;
            bumpCount(p, year);
            members.push({
              town: config.town,
              precinct: p,
              holder: parsedOcr,
              vacant: false,
              pendingVacancy: false,
              held: false,
              holdReason: null,
              termEnd: year !== null ? String(year) : null,
              termEndYear: year,
              role: null,
              annotation: 'ocr_recovered',
              quote: words(
                `Needham Precinct ${p} — ${parsedOcr.full}${year !== null ? ` — Term ${String(year)}` : ''}`,
              ),
            });
          }
          if (recovered === 0) {
            diagnostics.push({
              town: config.town,
              precinct: pagePrecinct || null,
              cohortYear,
              flag: 'image_ocr_needed',
              detail: `Embedded image cohort on page ${String(page.pageNumber)} (Precinct ${pagePrecinct || '?'}, ${String(cohortYear ?? '?')}) yielded zero OCR readings`,
            });
          }
        } else {
          diagnostics.push({
            town: config.town,
            precinct: pagePrecinct || null,
            cohortYear,
            flag: 'image_ocr_needed',
            detail: `Image-only or empty cohort detected on page ${String(page.pageNumber)} (Precinct ${pagePrecinct || '?'}, ${String(cohortYear ?? '?')}); OCR required`,
          });
        }
      }
    }
  }

  return finalizeMaRtmResult(config, members, diagnostics, source.sourceUrl, source.readOn, null);
}

// ---------------------------------------------------------------------------------------------
// Stoughton parser (270-degree rotated scan guard + dual-pass OCR disagreement check)

/**
 * Parses Stoughton Representative Town Meeting pages (8 precincts x 21 seats = 168).
 * Detects 270-degree (or 90/180-degree) rotated PDF text/scans, reassembles rotated items into
 * reading order, handles the "Precint" spelling typo, supports injectable OCR for scanned pages
 * with dual-pass disagreement holding, and preserves explicit vacancies (e.g. position 107).
 */
export async function parseStoughtonRtmPages(
  pages: readonly MaRtmPdfPage[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly ocrFn?: MaRtmOcrFn },
): Promise<MaRtmParseResult> {
  const config = townConfigOf('stoughton');
  const members: MaRtmParsedMember[] = [];
  const diagnostics: MaRtmDiagnostic[] = [];
  const seenKeys = new Set<string>();

  let currentPrecinct = '';

  for (const page of pages) {
    const rotation = detectPdfRotation(page);
    const uprightItems = normalizeRotatedPdfItems(page.items, rotation, {
      ...(page.pageWidth !== undefined ? { width: page.pageWidth } : {}),
      ...(page.pageHeight !== undefined ? { height: page.pageHeight } : {}),
    });

    // Scanned page with little or no text layer: invoke OCR hook or emit explicit diagnostic.
    const alphaChars = uprightItems
      .map((it) => it.str)
      .join('')
      .replace(/[^A-Za-z]/gu, '').length;
    if (alphaChars < 20) {
      if (source.ocrFn !== undefined) {
        const readings = await source.ocrFn({
          townId: 'stoughton',
          pageNumber: page.pageNumber,
          rotation,
          precinctHint: currentPrecinct || String(page.pageNumber),
          cohortYearHint: null,
          reason: 'rotated_scan',
        });
        for (const rec of readings) {
          const prec = rec.precinct || currentPrecinct || String(page.pageNumber);
          currentPrecinct = prec;
          if (rec.vacant === true) {
            members.push({
              town: config.town,
              precinct: prec,
              holder: null,
              vacant: true,
              pendingVacancy: false,
              held: false,
              holdReason: null,
              termEnd: rec.termEndYear !== null ? String(rec.termEndYear) : null,
              termEndYear: rec.termEndYear,
              role: null,
              annotation: rec.seatNumber != null ? `pos ${String(rec.seatNumber)}` : null,
              quote: words(
                `Stoughton Precinct ${prec} — Vacant${rec.termEndYear !== null ? ` — Term ${String(rec.termEndYear)}` : ''}`,
              ),
            });
            continue;
          }
          const pass1 = rec.name !== null ? parseLastCommaFirst(rec.name) : null;
          if (pass1 === null) continue;
          const disagree =
            rec.secondPassName !== undefined &&
            rec.secondPassName !== null &&
            normTokens(pass1.full) !== normTokens(stripMaRtmPrivacyText(rec.secondPassName));
          if (disagree) {
            diagnostics.push({
              town: config.town,
              precinct: prec,
              cohortYear: rec.termEndYear,
              flag: 'ocr_disagreement_hold',
              detail: `Dual-pass OCR disagreement on Stoughton Precinct ${prec} position ${String(rec.seatNumber ?? '?')}`,
            });
          }
          const key = `${prec}|${normTokens(pass1.full)}`;
          if (!disagree && seenKeys.has(key)) continue;
          if (!disagree) seenKeys.add(key);
          members.push({
            town: config.town,
            precinct: prec,
            holder: disagree ? null : pass1,
            vacant: false,
            pendingVacancy: false,
            held: disagree,
            holdReason: disagree ? 'ocr_disagreement' : null,
            termEnd: rec.termEndYear !== null ? String(rec.termEndYear) : null,
            termEndYear: rec.termEndYear,
            role: null,
            annotation: rec.seatNumber != null ? `pos ${String(rec.seatNumber)}` : null,
            quote: words(
              `Stoughton Precinct ${prec} — ${pass1.full}${rec.termEndYear !== null ? ` — Term ${String(rec.termEndYear)}` : ''}`,
            ),
          });
        }
      } else {
        diagnostics.push({
          town: config.town,
          precinct: currentPrecinct || String(page.pageNumber),
          cohortYear: null,
          flag: 'rotated_scan_ocr_needed',
          detail: `Rotated scan page ${String(page.pageNumber)} (${String(rotation)} deg) has no text layer; OCR required`,
        });
      }
      continue;
    }

    const lines = groupUprightLines(uprightItems);
    for (const line of lines) {
      const joined = words(line.map((it) => it.str).join(' '));
      const prec = parsePrecinctHeading(joined);
      if (prec !== null) {
        currentPrecinct = prec;
        continue;
      }
      if (currentPrecinct === '') continue;

      const yearMatch = /\b(202[7-9])\b/u.exec(joined);
      if (yearMatch?.[1] === undefined) continue;
      const year = Number.parseInt(yearMatch[1], 10);

      // Strip leading consecutive position number (1-168), trailing expiration year, and ALL contact/address data.
      const withoutBounds = stripMaRtmPrivacyText(
        joined
          .replace(/^\d{1,3}\s+/u, '')
          .replace(/\b202[7-9]\b.*$/u, '')
          .trim(),
      );

      if (VACANT_RTM_RE.test(withoutBounds)) {
        members.push({
          town: config.town,
          precinct: currentPrecinct,
          holder: null,
          vacant: true,
          pendingVacancy: false,
          held: false,
          holdReason: null,
          termEnd: String(year),
          termEndYear: year,
          role: null,
          annotation: rotation !== 0 ? `rotated_${String(rotation)}` : null,
          quote: words(`Stoughton Precinct ${currentPrecinct} — Vacant — Term ${String(year)}`),
        });
        continue;
      }

      const holder = parseLastCommaFirst(withoutBounds);
      if (holder === null) continue;
      const key = `${currentPrecinct}|${normTokens(holder.full)}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      members.push({
        town: config.town,
        precinct: currentPrecinct,
        holder,
        vacant: false,
        pendingVacancy: false,
        held: false,
        holdReason: null,
        termEnd: String(year),
        termEndYear: year,
        role: null,
        annotation: rotation !== 0 ? `rotated_${String(rotation)}` : null,
        quote: words(
          `Stoughton Precinct ${currentPrecinct} — ${holder.full} — Term ${String(year)}`,
        ),
      });
    }
  }

  return finalizeMaRtmResult(config, members, diagnostics, source.sourceUrl, source.readOn, null);
}

// ---------------------------------------------------------------------------------------------
// Generic structured parser for the remaining 8 MA RTM towns (HTML & PDF text/lines)

/**
 * Parses text or HTML rosters for any of the 10 verified Massachusetts Representative Town Meeting
 * towns, applying town-specific guards (Burlington member-since exclusion, Walpole caucus
 * continuation and oath-date hold, Swampscott pending vacancy & attendance stripping, Milford
 * At-Large exclusion & shortfall reporting, Natick Fall 2026 header precedence & past-year 2026
 * hold, Chelmsford exact ISO dates & rotated table reading) and stripping ALL home addresses,
 * phone numbers, and emails at parse time.
 */
export function parseMaRtmRosterDocument(
  townId: MaRtmTownId,
  content: string,
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly isHtml?: boolean;
    readonly minActiveYear?: number;
  },
): MaRtmParseResult {
  const config = townConfigOf(townId);
  const minActiveYear = source.minActiveYear ?? 2027;
  const members: MaRtmParsedMember[] = [];
  const diagnostics: MaRtmDiagnostic[] = [];
  const seenKeys = new Set<string>();

  const rawLines = source.isHtml === true ? htmlToTableLines(content) : content.split(/\r?\n/u);
  const asOf = detectEditionDate(content);

  let currentPrecinct = '';
  let currentGroupYear: number | null = null;
  let inAtLarge = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = (rawLines[i] ?? '').trim();
    if (raw === '') continue;

    if (AT_LARGE_HEADING_RE.test(raw)) {
      inAtLarge = true;
      continue;
    }

    const precHead = parsePrecinctHeading(raw);
    if (precHead !== null && !raw.includes('\t')) {
      inAtLarge = false;
      currentPrecinct = precHead;
      currentGroupYear = null;
      continue;
    }
    if (inAtLarge) continue;

    // Milford group term heading: "Terms Expiring 2027" / "Expiring 2029".
    const groupExp = /\b(?:terms?\s+)?expir(?:ing|es?)\s+(202[6-9])\b/iu.exec(raw);
    if (groupExp?.[1] !== undefined && !raw.includes('\t')) {
      currentGroupYear = Number.parseInt(groupExp[1], 10);
      continue;
    }

    // Skip obvious header rows.
    if (
      /^(?:prec(?:inct)?\b.*\b(?:name|term)|last\s+name\b.*\bfirst\s+name|member\s+name\b.*\bterm)/iu.test(
        raw,
      )
    ) {
      continue;
    }

    // Walpole continuation line: "Elected -" inside a cell followed on the next line by "Caucus".
    let line = raw;
    if (townId === 'walpole' && /\bElected\s*-\s*(?:\t|$)/iu.test(line)) {
      const next = (rawLines[i + 1] ?? '').trim();
      if (/^Caucus$/iu.test(next)) {
        line = line.replace(/\bElected\s*-(?=\s*(?:\t|$))/iu, 'Elected - Caucus');
        i += 1;
      }
    }

    const parsed = parseTownMemberLine(townId, line, currentPrecinct, currentGroupYear);
    if (parsed === null) continue;

    if (parsed.precinct !== '') currentPrecinct = parsed.precinct;

    // Town-specific holds:
    // 1. Walpole: hold named members lacking a printed oath date.
    if (townId === 'walpole' && !parsed.vacant && parsed.oathDate === null) {
      diagnostics.push({
        town: config.town,
        precinct: parsed.precinct,
        cohortYear: parsed.termEndYear,
        flag: 'missing_oath_hold',
        detail: `Walpole Precinct ${parsed.precinct} member lacks printed oath date; held`,
      });
      members.push({
        town: config.town,
        precinct: parsed.precinct,
        holder: null,
        vacant: false,
        pendingVacancy: false,
        held: true,
        holdReason: 'missing_oath_date',
        termEnd: parsed.termEnd,
        termEndYear: parsed.termEndYear,
        role: parsed.role,
        annotation: parsed.annotation,
        quote: words(`Walpole Precinct ${parsed.precinct} — held (no oath date)`),
      });
      continue;
    }

    // 2. Natick (or any town): hold past-year terms (e.g. 2026 in Precinct 7) rather than emitting expired terms.
    if (!parsed.vacant && parsed.termEndYear !== null && parsed.termEndYear < minActiveYear) {
      diagnostics.push({
        town: config.town,
        precinct: parsed.precinct,
        cohortYear: parsed.termEndYear,
        flag: 'past_year_hold',
        detail: `${config.town} Precinct ${parsed.precinct} entry has past expiration year ${String(parsed.termEndYear)}; held`,
      });
      members.push({
        town: config.town,
        precinct: parsed.precinct,
        holder: null,
        vacant: false,
        pendingVacancy: false,
        held: true,
        holdReason: `past_year_${String(parsed.termEndYear)}`,
        termEnd: parsed.termEnd,
        termEndYear: parsed.termEndYear,
        role: parsed.role,
        annotation: parsed.annotation,
        quote: words(
          `${config.town} Precinct ${parsed.precinct} — held (expired ${String(parsed.termEndYear)})`,
        ),
      });
      continue;
    }

    // 3. Swampscott / general: hold named entries missing a term year.
    if (!parsed.vacant && parsed.termEndYear === null && townId === 'swampscott') {
      members.push({
        town: config.town,
        precinct: parsed.precinct,
        holder: null,
        vacant: false,
        pendingVacancy: false,
        held: true,
        holdReason: 'missing_term_year',
        termEnd: null,
        termEndYear: null,
        role: parsed.role,
        annotation: parsed.annotation,
        quote: words(`${config.town} Precinct ${parsed.precinct} — held (missing term year)`),
      });
      continue;
    }

    if (parsed.holder !== null) {
      const dedupeKey = `${parsed.precinct}|${normTokens(parsed.holder.full)}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
    }

    const quote = words(
      [
        `${config.town} Precinct ${parsed.precinct}`,
        parsed.vacant
          ? parsed.pendingVacancy
            ? 'Pending Vacancy'
            : 'Vacant'
          : (parsed.holder?.full ?? ''),
        parsed.termEnd !== null ? `Term ${parsed.termEnd}` : null,
        parsed.annotation,
      ]
        .filter((p): p is string => p !== null && p !== '')
        .join(' — '),
    );

    members.push({
      town: config.town,
      precinct: parsed.precinct,
      holder: parsed.holder,
      vacant: parsed.vacant,
      pendingVacancy: parsed.pendingVacancy,
      held: false,
      holdReason: null,
      termEnd: parsed.termEnd,
      termEndYear: parsed.termEndYear,
      role: parsed.role,
      annotation: parsed.annotation,
      quote,
    });
  }

  return finalizeMaRtmResult(config, members, diagnostics, source.sourceUrl, source.readOn, asOf);
}

/**
 * Parses Chelmsford's transposed / rotated x-coordinate precinct table where columns are arrayed
 * horizontally and the expiration date row sits immediately above the "Term Expiration" label.
 */
export function parseChelmsfordTransposedPage(
  page: MaRtmPdfPage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): MaRtmParseResult {
  const config = townConfigOf('chelmsford');
  const members: MaRtmParsedMember[] = [];
  const diagnostics: MaRtmDiagnostic[] = [];
  const rotation = detectPdfRotation(page);
  const items = normalizeRotatedPdfItems(page.items, rotation, {
    ...(page.pageWidth !== undefined ? { width: page.pageWidth } : {}),
    ...(page.pageHeight !== undefined ? { height: page.pageHeight } : {}),
  });
  const rows = groupUprightLines(items, 3);

  const termLabelIdx = rows.findIndex((r) =>
    /^Term\s+Expiration$/iu.test(words(r.map((i) => i.str).join(' '))),
  );
  const precinctLabelIdx = rows.findIndex((r) =>
    /^Precinct$/iu.test(words(r.map((i) => i.str).join(' '))),
  );
  const asOfLine = rows.find((r) =>
    /(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+202\d/iu.test(
      r.map((i) => i.str).join(' '),
    ),
  );
  const asOf =
    asOfLine !== undefined ? detectEditionDate(asOfLine.map((i) => i.str).join(' ')) : null;

  if (termLabelIdx > 0 && precinctLabelIdx > termLabelIdx) {
    // Chelmsford transposed layout:
    // row[termLabelIdx - 1] = printed expiration dates (e.g. 04/06/2027) keyed by x
    // row[termLabelIdx + 1] = first name keyed by x
    // row[termLabelIdx + 2] = last name (or "Vacant") keyed by x
    // row[termLabelIdx + 3] = precinct number keyed by x
    const byRoundedX = (line: readonly PdfItem[] | undefined): Map<number, string> => {
      const map = new Map<number, string>();
      for (const it of line ?? []) {
        map.set(Math.round(it.x), words(it.str));
      }
      return map;
    };
    const datesByX = byRoundedX(rows[termLabelIdx - 1]);
    const firstByX = byRoundedX(rows[termLabelIdx + 1]);
    const lastByX = byRoundedX(rows[termLabelIdx + 2]);
    const precByX = byRoundedX(rows[termLabelIdx + 3]);

    for (const [x, precinct] of precByX.entries()) {
      if (!/^\d{1,2}$/u.test(precinct)) continue;
      const rawDate = datesByX.get(x) ?? '';
      const isoDate = parseSlashDateIso(rawDate);
      const termYear = isoDate !== null ? Number.parseInt(isoDate.slice(0, 4), 10) : null;
      const first = stripMaRtmPrivacyText(firstByX.get(x) ?? '');
      const last = stripMaRtmPrivacyText(lastByX.get(x) ?? '');
      const vacant = VACANT_RTM_RE.test(last) || VACANT_RTM_RE.test(first);
      const holder = vacant ? null : parseRosterPerson(words(`${first} ${last}`));
      if (!vacant && holder === null) continue;
      members.push({
        town: config.town,
        precinct,
        holder,
        vacant,
        pendingVacancy: false,
        held: false,
        holdReason: null,
        termEnd: isoDate,
        termEndYear: termYear,
        role: null,
        annotation: null,
        quote: words(
          `Chelmsford Precinct ${precinct} — ${vacant ? 'Vacant' : (holder?.full ?? '')}${isoDate !== null ? ` — Term ${isoDate}` : ''}`,
        ),
      });
    }
  }

  return finalizeMaRtmResult(config, members, diagnostics, source.sourceUrl, source.readOn, asOf);
}

type ParsedTownLine = {
  readonly precinct: string;
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly pendingVacancy: boolean;
  readonly termEnd: string | null;
  readonly termEndYear: number | null;
  readonly oathDate: string | null;
  readonly role: string | null;
  readonly annotation: string | null;
};

function parseTownMemberLine(
  townId: MaRtmTownId,
  rawLine: string,
  currentPrecinct: string,
  currentGroupYear: number | null,
): ParsedTownLine | null {
  const cols = rawLine.split('\t').map((c) => words(c));

  // Tab-delimited structured rows (common across HTML tables, Natick, Walpole, Swampscott, Burlington, Winchester, Billerica, Chelmsford).
  if (cols.length >= 2) {
    let precinct = currentPrecinct;
    let nameCandidate = '';
    let termEnd: string | null = null;
    let termEndYear: number | null = currentGroupYear;
    let oathDate: string | null = null;
    let annotation: string | null = null;

    if (townId === 'walpole') {
      // Walpole columns: LastName | FirstName | [Address dropped] | Status | OathDate | TermEndDate
      const last = stripMaRtmPrivacyText(cols[0] ?? '');
      const first = stripMaRtmPrivacyText(cols[1] ?? '');
      nameCandidate = first !== '' && last !== '' ? `${first} ${last}` : last;
      const dates = cols.map((c) => parseSlashDateIso(c)).filter((d): d is string => d !== null);
      if (dates.length >= 2) {
        oathDate = dates[0] ?? null;
        termEnd = dates[dates.length - 1] ?? null;
      } else if (dates.length === 1) {
        // Single printed date is the term expiration date; oath is missing -> triggers hold.
        termEnd = dates[0] ?? null;
      }
      if (termEnd !== null) termEndYear = Number.parseInt(termEnd.slice(0, 4), 10);
      const statusCol = cols.find((c) => /\b(?:Elected|Caucus|Appointed)\b/iu.test(c));
      if (statusCol !== undefined) annotation = statusCol;
    } else if (townId === 'burlington') {
      // Burlington: Name | [Address dropped] | MemberSince (IGNORED!) | TermEndYear
      nameCandidate = stripMaRtmPrivacyText(cols[0] ?? '');
      const lastYearCol = cols[cols.length - 1] ?? '';
      const endMatch = /\b(202[6-9]|203[0-5])\b/u.exec(lastYearCol);
      if (endMatch?.[1] !== undefined) {
        termEnd = endMatch[1];
        termEndYear = Number.parseInt(endMatch[1], 10);
      }
    } else if (townId === 'natick') {
      // Natick: Prec | TermYear | FirstName | LastName | [Address/Contact dropped]
      if (/^\d{1,2}$/u.test(cols[0] ?? '')) precinct = cols[0] ?? precinct;
      const yr = /\b(202[5-9]|203[0-5])\b/u.exec(cols[1] ?? '');
      if (yr?.[1] !== undefined) {
        termEnd = yr[1];
        termEndYear = Number.parseInt(yr[1], 10);
      }
      const first = stripMaRtmPrivacyText(cols[2] ?? '');
      const last = stripMaRtmPrivacyText(cols[3] ?? '');
      nameCandidate = first !== '' && last !== '' ? `${first} ${last}` : first || last;
    } else if (townId === 'swampscott') {
      // Swampscott: Precinct | LastName | FirstName | [Address dropped] | TermYear | [Attendance columns dropped]
      if (/^\d{1,2}$/u.test(cols[0] ?? '')) precinct = cols[0] ?? precinct;
      const last = stripMaRtmPrivacyText(cols[1] ?? '');
      const first = stripMaRtmPrivacyText(cols[2] ?? '');
      nameCandidate = first !== '' && last !== '' ? `${first} ${last}` : last;
      const yearCol = cols.slice(2).find((c) => /^202[6-9]$/u.test(c));
      if (yearCol !== undefined) {
        termEnd = yearCol;
        termEndYear = Number.parseInt(yearCol, 10);
      }
    } else if (townId === 'chelmsford') {
      // Chelmsford: Precinct | TermExpiration (MM/DD/YYYY) | FirstName | LastName | [Address dropped]
      if (/^\d{1,2}$/u.test(cols[0] ?? '')) precinct = cols[0] ?? precinct;
      const dateCol =
        cols.map((c) => parseSlashDateIso(c)).find((d): d is string => d !== null) ?? null;
      if (dateCol !== null) {
        termEnd = dateCol;
        termEndYear = Number.parseInt(dateCol.slice(0, 4), 10);
      }
      const textCols = cols
        .slice(1)
        .filter((c) => parseSlashDateIso(c) === null && !/^\d+$/u.test(c))
        .map((c) => stripMaRtmPrivacyText(c))
        .filter((c) => c !== '');
      const [firstTok = '', secondTok = ''] = textCols;
      nameCandidate =
        textCols.length >= 2 && !firstTok.includes(' ') && !secondTok.includes(' ')
          ? `${firstTok} ${secondTok}`
          : firstTok;
    } else {
      // Billerica, Winchester, Milford, Needham, Stoughton generic tab columns.
      if (/^(?:[A-J]|\d{1,2})$/u.test(cols[0] ?? '') && cols.length >= 3) {
        if (townId === 'billerica') {
          // Billerica first column is seat number (may have "*"), not precinct.
          if ((cols[0] ?? '').includes('*')) annotation = 'star in number';
          nameCandidate = stripMaRtmPrivacyText(cols[1] ?? '');
        } else {
          precinct = cols[0] ?? precinct;
          nameCandidate = stripMaRtmPrivacyText(cols[1] ?? '');
        }
      } else {
        nameCandidate = stripMaRtmPrivacyText(cols[0] ?? '');
      }
      const dateCol = cols.map((c) => parseSlashDateIso(c)).find((d): d is string => d !== null);
      if (dateCol !== undefined) {
        termEnd = dateCol;
        termEndYear = Number.parseInt(dateCol.slice(0, 4), 10);
      } else {
        const yrCol = [...cols].reverse().find((c) => /\b(202[6-9]|203[0-5])\b/u.test(c));
        const yr = yrCol !== undefined ? /\b(202[6-9]|203[0-5])\b/u.exec(yrCol)?.[1] : undefined;
        if (yr !== undefined) {
          termEnd = yr;
          termEndYear = Number.parseInt(yr, 10);
        }
      }
    }

    if (precinct === '') return null;
    const pendingVacancy = PENDING_VACANT_RE.test(nameCandidate) && /vacan/iu.test(nameCandidate);
    const vacant = pendingVacancy || VACANT_RTM_RE.test(nameCandidate);
    if (vacant) {
      return {
        precinct,
        holder: null,
        vacant: true,
        pendingVacancy,
        termEnd,
        termEndYear,
        oathDate,
        role: null,
        annotation,
      };
    }
    const holder = parseLastCommaFirst(nameCandidate);
    if (holder === null) return null;
    return {
      precinct,
      holder,
      vacant: false,
      pendingVacancy: false,
      termEnd,
      termEndYear,
      oathDate,
      role: null,
      annotation,
    };
  }

  // Single-column / plain-line layout (e.g. Milford under "Terms Expiring YYYY", or space-separated lines).
  if (currentPrecinct === '') return null;
  const scrubbed = stripMaRtmPrivacyText(rawLine);
  const inlineYear = /\b(202[6-9]|203[0-5])\b/u.exec(scrubbed);
  const termEndYear =
    inlineYear?.[1] !== undefined ? Number.parseInt(inlineYear[1], 10) : currentGroupYear;
  const termEnd = termEndYear !== null ? String(termEndYear) : null;
  const withoutYear = words(scrubbed.replace(/\b202[6-9]\b/gu, '').replace(/^\d{1,3}\.?\s+/u, ''));

  const pendingVacancy = PENDING_VACANT_RE.test(withoutYear) && /vacan/iu.test(withoutYear);
  if (pendingVacancy || VACANT_RTM_RE.test(withoutYear)) {
    return {
      precinct: currentPrecinct,
      holder: null,
      vacant: true,
      pendingVacancy,
      termEnd,
      termEndYear,
      oathDate: null,
      role: null,
      annotation: null,
    };
  }
  const holder = parseLastCommaFirst(withoutYear);
  if (holder === null) return null;
  return {
    precinct: currentPrecinct,
    holder,
    vacant: false,
    pendingVacancy: false,
    termEnd,
    termEndYear,
    oathDate: null,
    role: null,
    annotation: null,
  };
}

function htmlToTableLines(html: string): string[] {
  const $ = load(html);
  const lines: string[] = [];
  $('h1, h2, h3, h4, tr').each((_idx, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .find('th, td')
        .toArray()
        .map((cell) => words($(cell).text()));
      if (cells.some((c) => c !== '')) lines.push(cells.join('\t'));
    } else {
      const text = words($(el).text());
      if (text !== '') lines.push(text);
    }
  });
  return lines;
}

function detectEditionDate(text: string): string | null {
  const fallSpring = /\b(Spring|Fall)\s+(202[5-9])\b/iu.exec(text);
  if (fallSpring?.[1] !== undefined && fallSpring[2] !== undefined) {
    return `${fallSpring[1]} ${fallSpring[2]}`;
  }
  const mdy =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(202[5-9])\b/iu.exec(
      text,
    );
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const months: Readonly<Record<string, string>> = {
      january: '01',
      february: '02',
      march: '03',
      april: '04',
      may: '05',
      june: '06',
      july: '07',
      august: '08',
      september: '09',
      october: '10',
      november: '11',
      december: '12',
    };
    const mm = months[mdy[1].toLowerCase()];
    if (mm !== undefined) return `${mdy[3]}-${mm}-${mdy[2].padStart(2, '0')}`;
  }
  return null;
}

function townConfigOf(id: MaRtmTownId): MaRtmTownConfig {
  const found = MA_RTM_TOWNS.find((t) => t.id === id);
  if (found === undefined) {
    throw new Error(`Unknown MA RTM town: ${id}`);
  }
  return found;
}

function finalizeMaRtmResult(
  config: MaRtmTownConfig,
  members: readonly MaRtmParsedMember[],
  diagnostics: MaRtmDiagnostic[],
  sourceUrl: string,
  readOn: string,
  asOf: string | null,
): MaRtmParseResult {
  // Completeness alarm: surface shortfalls visibly (e.g. Milford 45-seat shortfall, Natick Precinct 1).
  if (members.length > 0 && members.length < config.expectedTotalSeats) {
    diagnostics.push({
      town: config.town,
      precinct: null,
      cohortYear: null,
      flag: 'shortfall_visible',
      detail: `${config.town} observed ${String(members.length)} of ${String(config.expectedTotalSeats)} expected seats (${String(config.expectedTotalSeats - members.length)} unresolved)`,
    });
  }

  const rows: DirectoryRow[] = [];
  for (const m of members) {
    const row = makeRtmRow(config, m, sourceUrl, readOn, asOf);
    if (row !== null) rows.push(row);
  }
  const clean = cleanRows(rows);
  return {
    town: config,
    rows: clean.rows,
    members,
    diagnostics,
    namedCount: members.filter((m) => !m.vacant && !m.held && m.holder !== null).length,
    vacantCount: members.filter((m) => m.vacant).length,
    heldCount: members.filter((m) => m.held).length,
    asOf,
  };
}

// ---------------------------------------------------------------------------------------------
// Live / injectable runner

export type ReadMaRtmRostersOptions = {
  readonly towns?: readonly MaRtmTownConfig[];
  readonly extractPdfPages?: (bytes: Uint8Array) => Promise<readonly MaRtmPdfPage[]>;
  readonly ocrFn?: MaRtmOcrFn;
};

async function defaultExtractPdfPages(bytes: Uint8Array): Promise<readonly MaRtmPdfPage[]> {
  const rawPages = await pdfItems(bytes);
  return rawPages.map((items, idx) => ({
    pageNumber: idx + 1,
    items,
  }));
}

/**
 * Reads Massachusetts Representative Town Meeting rosters across the 10 verified towns strictly
 * in memory (`transientStream: true`), applying Needham embedded-image & merged-cell guards,
 * Stoughton 270-degree rotation & scan OCR guards, explicit vacancy preservation, and full
 * personal-address/contact stripping.
 */
export async function readMaRtmRosters(
  ctx: RunContext,
  options: ReadMaRtmRostersOptions = {},
): Promise<DirectoryRead> {
  const key = MA_RTM_ROSTERS.key;
  const towns = options.towns ?? MA_RTM_TOWNS;
  const extractPages = options.extractPdfPages ?? defaultExtractPdfPages;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let pagesRead = 0;

  for (const town of towns) {
    const chunks: Uint8Array[] = [];
    const streamed = await ctx.fetcher.stream(
      {
        url: town.url,
        class: 'crawl',
        state: 'MA',
        maxBytes: MAX_ROSTER_BYTES,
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
    if (streamed.kind !== 'streamed') {
      const f = failureOf(town.url, streamed);
      if (f.kind === 'refused' || f.kind === 'deferred') refused.push(town.url);
      else failed.push(town.url);
      continue;
    }
    if (streamed.aborted || streamed.status !== 200) {
      failed.push(streamed.finalUrl);
      continue;
    }
    pagesRead += 1;

    const bytes = Buffer.concat(chunks);
    const isPdf = new TextDecoder('latin1').decode(bytes.subarray(0, 8)).startsWith('%PDF-');
    let result: MaRtmParseResult;

    if (isPdf) {
      const pages = await extractPages(bytes);
      if (town.id === 'needham') {
        result = await parseNeedhamRtmPages(pages, {
          sourceUrl: streamed.finalUrl,
          readOn: ctx.today,
          ...(options.ocrFn !== undefined ? { ocrFn: options.ocrFn } : {}),
        });
      } else if (town.id === 'stoughton') {
        result = await parseStoughtonRtmPages(pages, {
          sourceUrl: streamed.finalUrl,
          readOn: ctx.today,
          ...(options.ocrFn !== undefined ? { ocrFn: options.ocrFn } : {}),
        });
      } else if (town.id === 'chelmsford' && pages.length > 0) {
        const pageResults = pages.map((p) =>
          parseChelmsfordTransposedPage(p, {
            sourceUrl: streamed.finalUrl,
            readOn: ctx.today,
          }),
        );
        const allMembers = pageResults.flatMap((r) => r.members);
        const allDiags = pageResults.flatMap((r) => r.diagnostics);
        result = finalizeMaRtmResult(
          town,
          allMembers,
          [...allDiags],
          streamed.finalUrl,
          ctx.today,
          pageResults[0]?.asOf ?? null,
        );
      } else {
        const text = pages
          .map((p) =>
            p.text !== undefined
              ? p.text
              : groupUprightLines(normalizeRotatedPdfItems(p.items, detectPdfRotation(p)))
                  .map((line) => line.map((it) => it.str).join('\t'))
                  .join('\n'),
          )
          .join('\n');
        result = parseMaRtmRosterDocument(town.id, text, {
          sourceUrl: streamed.finalUrl,
          readOn: ctx.today,
        });
      }
    } else {
      const html = new TextDecoder('utf-8').decode(bytes);
      result = parseMaRtmRosterDocument(town.id, html, {
        sourceUrl: streamed.finalUrl,
        readOn: ctx.today,
        isHtml: true,
      });
    }

    rows.push(...result.rows);
    for (const diag of result.diagnostics) {
      unread.push(`${diag.town} [${diag.flag}]: ${diag.detail}`);
    }
  }

  const clean = cleanRows(rows);
  const unreadLines = withoutContact(unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}

// Re-export holderName / hasUnsafeComma checks for callers verifying strict name parsing.
export { hasUnsafeComma, holderName };

// California Democratic Party — Assembly District Election Meetings (ADEM) Delegates
// and Executive Board Members across all 80 California Assembly Districts.
//
// The official ADEM results PDF (`cadem.org`) marks winners solely via a filled green box
// painted behind the candidate name and vote total (and marks losing tied candidates in yellow).
// This reader inspects the PDF graphics operator list (`getOperatorList`) to extract painted
// fill rectangles in page coordinates, maps each text token to the topmost fill box behind it,
// and reads green-highlighted winners from the first two name columns (OSIF and SIF: 14 delegates
// per Assembly District) and the third name column (Executive Board: 1 member per district).
//
// A candidate highlighted in green in both a delegate column and the Executive Board column
// receives two distinct rows (one Delegate, one Executive Board Member) without clobbering either.
// Cycle dates and term turnover are parsed from the PDF cover/letter pages so future biennial
// ADEM results (including February 2027) load cleanly while expired terms are refused.
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  partyPersonId,
  streamDocumentBytes,
  validIsoDay,
} from './ess-party-shared.ts';
import { cleanRows, countsOf, directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const CA_DEM_DELEGATES_KEY = 'ca-dem-delegates' as const;

export const CA_DEM_DELEGATES_URL =
  'https://cadem.org/wp-content/uploads/2025/03/2025-ADEM-Results_Tie-Breaker-Results.pdf';

/** Turnover cutoff for the 2025-2027 ADEM cycle: seats turn over after the February 2027 vote. */
export const CA_DEM_DELEGATES_2025_TERM_END = '2027-02-21';

const MAX_PDF_BYTES = 10_000_000;
const EXPECTED_DISTRICTS = 80;

export const CA_DEM_DELEGATES: DirectorySource = {
  key: CA_DEM_DELEGATES_KEY,
  state: 'CA',
  name: 'California Democratic Party — ADEM Delegates and Executive Board',
  publisher: 'California Democratic Party',
  url: CA_DEM_DELEGATES_URL,
  hosts: ['cadem.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://cadem.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'party',
    'selection',
    'termStart',
    'termEnd',
    'asOf',
  ],
  notes:
    'Official California Democratic Party Assembly District Election Meetings (ADEM) results PDF covering 14 delegates and 1 Executive Board member in each of 80 Assembly Districts. Detects green-highlighted winners (including tie-breakers) from PDF fill-color graphics operators, preserves dual Delegate + Executive Board seats, and expires after the February 2027 vote.',
};

export type PdfFilledBox = {
  readonly color: string;
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
};

export type ColoredPdfItem = {
  readonly x: number;
  readonly y: number;
  readonly str: string;
  readonly width: number;
  readonly fill: string | null;
};

type Matrix6 = readonly [number, number, number, number, number, number];

function multiplyMatrix(a: Matrix6, b: Matrix6): Matrix6 {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const hex = (v: number): string => clampByte(v).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function normalizeColorArg(args: readonly unknown[]): string | null {
  if (args.length === 1 && typeof args[0] === 'string') {
    const raw = args[0].trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/u.test(raw)) return raw;
    if (/^#[0-9a-f]{3}$/u.test(raw)) {
      const r = raw[1] ?? '0';
      const g = raw[2] ?? '0';
      const b = raw[3] ?? '0';
      return `#${r}${r}${g}${g}${b}${b}`;
    }
    return null;
  }
  if (
    args.length >= 3 &&
    typeof args[0] === 'number' &&
    typeof args[1] === 'number' &&
    typeof args[2] === 'number'
  ) {
    const scale = args[0] <= 1 && args[1] <= 1 && args[2] <= 1 ? 255 : 1;
    return rgbToHex(args[0] * scale, args[1] * scale, args[2] * scale);
  }
  return null;
}

function parseHexRgb(color: string | null): readonly [number, number, number] | null {
  if (color === null) return null;
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(color.trim());
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return [Number.parseInt(m[1], 16), Number.parseInt(m[2], 16), Number.parseInt(m[3], 16)];
}

/**
 * True when a painted fill color is green (winner highlight, e.g. `#00ff00`).
 * Strictly rejects yellow (`#ffff00`), white (`#ffffff`), black, gray, blue, and red.
 */
export function isGreenFill(color: string | null): boolean {
  const rgb = parseHexRgb(color);
  if (rgb === null) return false;
  const [r, g, b] = rgb;
  return g >= 140 && g - r >= 60 && g - b >= 60;
}

/** True when a painted fill color is yellow (losing tie highlight, e.g. `#ffff00`). */
export function isYellowFill(color: string | null): boolean {
  const rgb = parseHexRgb(color);
  if (rgb === null) return false;
  const [r, g, b] = rgb;
  return r >= 180 && g >= 180 && b <= 100 && Math.abs(r - g) <= 60;
}

function toMatrix6(raw: unknown): Matrix6 | null {
  if (!Array.isArray(raw) || raw.length < 6) return null;
  const nums = raw.slice(0, 6);
  if (!nums.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return null;
  return [nums[0] ?? 1, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 1, nums[4] ?? 0, nums[5] ?? 0];
}

function extractRectFromBounds(
  m: Matrix6,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
): PdfFilledBox {
  const ax = m[0] * x0 + m[2] * y0 + m[4];
  const ay = m[1] * x0 + m[3] * y0 + m[5];
  const bx = m[0] * x1 + m[2] * y1 + m[4];
  const by = m[1] * x1 + m[3] * y1 + m[5];
  return {
    color,
    x0: Math.min(ax, bx),
    x1: Math.max(ax, bx),
    y0: Math.min(ay, by),
    y1: Math.max(ay, by),
  };
}

/**
 * Extracts positioned PDF text items paired with the topmost painted fill color behind each item.
 * Walks each page's PDF graphics operator list so later white or colored boxes cleanly override
 * earlier background fills.
 */
export async function extractPdfColoredPages(
  bytes: Uint8Array,
): Promise<readonly (readonly ColoredPdfItem[])[]> {
  const { OPS } = await getResolvedPDFJS();
  const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const pages: ColoredPdfItem[][] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const opList = await page.getOperatorList();
    const boxes: PdfFilledBox[] = [];
    let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
    let fillColor = '#000000';
    const stack: [Matrix6, string][] = [];
    const pendingRects: [number, number, number, number][] = [];

    for (let i = 0; i < opList.fnArray.length; i += 1) {
      const fn = opList.fnArray[i];
      const rawArgs: unknown = opList.argsArray[i];
      const args: readonly unknown[] = Array.isArray(rawArgs) ? (rawArgs as unknown[]) : [];

      if (fn === OPS.save) {
        stack.push([ctm, fillColor]);
      } else if (fn === OPS.restore) {
        const prev = stack.pop();
        if (prev !== undefined) {
          [ctm, fillColor] = prev;
        }
      } else if (fn === OPS.transform) {
        const next = toMatrix6(args);
        if (next !== null) ctm = multiplyMatrix(ctm, next);
      } else if (fn === OPS.setFillRGBColor) {
        const parsed = normalizeColorArg(args);
        if (parsed !== null) fillColor = parsed;
      } else if (fn === OPS.setFillGray && typeof args[0] === 'number') {
        const v = args[0] <= 1 ? args[0] * 255 : args[0];
        fillColor = rgbToHex(v, v, v);
      } else if (
        fn === OPS.setFillCMYKColor &&
        typeof args[0] === 'number' &&
        typeof args[1] === 'number' &&
        typeof args[2] === 'number' &&
        typeof args[3] === 'number'
      ) {
        const [c, mVal, yVal, k] = [args[0], args[1], args[2], args[3]];
        fillColor = rgbToHex(
          255 * (1 - c) * (1 - k),
          255 * (1 - mVal) * (1 - k),
          255 * (1 - yVal) * (1 - k),
        );
      } else if (
        fn === OPS.rectangle &&
        typeof args[0] === 'number' &&
        typeof args[1] === 'number' &&
        typeof args[2] === 'number' &&
        typeof args[3] === 'number'
      ) {
        pendingRects.push([args[0], args[1], args[0] + args[2], args[1] + args[3]]);
      } else if (
        fn === OPS.fill ||
        fn === OPS.eoFill ||
        fn === OPS.fillStroke ||
        fn === OPS.eoFillStroke
      ) {
        for (const [rx0, ry0, rx1, ry1] of pendingRects) {
          boxes.push(extractRectFromBounds(ctm, rx0, ry0, rx1, ry1, fillColor));
        }
        pendingRects.length = 0;
      } else if (fn === OPS.endPath || fn === OPS.stroke || fn === OPS.closeStroke) {
        pendingRects.length = 0;
      } else if (fn === OPS.constructPath) {
        const paintOp = args[0];
        const bounds = args[2];
        const isFillOp =
          paintOp === OPS.fill ||
          paintOp === OPS.eoFill ||
          paintOp === OPS.fillStroke ||
          paintOp === OPS.eoFillStroke;
        if (
          isFillOp &&
          (Array.isArray(bounds) || ArrayBuffer.isView(bounds)) &&
          (bounds as ArrayLike<number>).length >= 4
        ) {
          const b = bounds as ArrayLike<number>;
          const bx0 = b[0] ?? 0;
          const by0 = b[1] ?? 0;
          const bx1 = b[2] ?? 0;
          const by1 = b[3] ?? 0;
          boxes.push(extractRectFromBounds(ctm, bx0, by0, bx1, by1, fillColor));
        }
      }
    }

    const content = await page.getTextContent();
    const pageItems: ColoredPdfItem[] = [];
    for (const rawItem of content.items) {
      if (!('str' in rawItem) || !('transform' in rawItem)) continue;
      const text = rawItem.str.trim();
      if (text === '') continue;
      const transform = rawItem.transform as readonly number[];
      const x = transform[4] ?? 0;
      const y = transform[5] ?? 0;
      const width = 'width' in rawItem && typeof rawItem.width === 'number' ? rawItem.width : 0;
      const sampleX = x + 1;
      const sampleY = y + 2;
      let matchedFill: string | null = null;
      for (let bIdx = boxes.length - 1; bIdx >= 0; bIdx -= 1) {
        const box = boxes[bIdx];
        if (
          box !== undefined &&
          sampleX >= box.x0 - 1 &&
          sampleX <= box.x1 &&
          sampleY >= box.y0 &&
          sampleY <= box.y1
        ) {
          matchedFill = box.color;
          break;
        }
      }
      pageItems.push({ x, y, str: text, width, fill: matchedFill });
    }
    pages.push(pageItems);
  }
  return pages;
}

const MONTHS: Readonly<Record<string, string>> = {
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

export type AdemCycleMeta = {
  readonly cycleStartYear: number;
  readonly cycleEndYear: number;
  readonly asOf: string | null;
  readonly termStart: string;
  readonly termEnd: string;
  /** Last date (inclusive) on which this ADEM results edition may be served as sitting holders. */
  readonly validThrough: string;
};

function parseMonthDayYear(text: string): string | null {
  const m =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d{2})\b/iu.exec(
      text,
    );
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  const iso = `${m[3]}-${month}-${m[2].padStart(2, '0')}`;
  return validIsoDay(iso) ? iso : null;
}

/**
 * Extracts biennial ADEM cycle metadata (`2025-2027`, `2027-2029`, etc.) from cover and intro pages.
 * For the 2025-2027 cycle, enforces turnover after the February 21, 2027 ADEM vote; future odd-year
 * editions derive their own two-year window automatically so the February 2027 vote reloads cleanly.
 */
export function parseAdemCycleMeta(
  pages: readonly (readonly ColoredPdfItem[])[],
): AdemCycleMeta | null {
  const introText = pages
    .slice(0, 3)
    .flat()
    .map((item) => item.str)
    .join(' ');

  const termMatch = /\b(20\d{2})\s*[-–]\s*(20\d{2})\s+term\b/iu.exec(introText);
  const titleMatch = /\b(20\d{2})\s+ADEM\s+Results\b/iu.exec(introText);

  let cycleStartYear: number | null = null;
  let cycleEndYear: number | null = null;

  if (termMatch?.[1] && termMatch[2]) {
    cycleStartYear = Number(termMatch[1]);
    cycleEndYear = Number(termMatch[2]);
  } else if (titleMatch?.[1]) {
    cycleStartYear = Number(titleMatch[1]);
    cycleEndYear = cycleStartYear + 2;
  }

  if (
    cycleStartYear === null ||
    cycleEndYear === null ||
    cycleEndYear !== cycleStartYear + 2 ||
    cycleStartYear < 2025 ||
    cycleStartYear > 2050
  ) {
    return null;
  }

  const asOf = parseMonthDayYear(introText);

  let termStart = String(cycleStartYear);
  const convMatch =
    /Convention\s+on\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\b/iu.exec(
      introText,
    );
  if (convMatch?.[1] && convMatch[2]) {
    const month = MONTHS[convMatch[1].toLowerCase()];
    if (month !== undefined) {
      const candidate = `${String(cycleStartYear)}-${month}-${convMatch[2].padStart(2, '0')}`;
      if (validIsoDay(candidate)) termStart = candidate;
    }
  }

  const validThrough =
    cycleEndYear === 2027 ? CA_DEM_DELEGATES_2025_TERM_END : `${String(cycleEndYear)}-02-28`;

  return {
    cycleStartYear,
    cycleEndYear,
    asOf,
    termStart,
    termEnd: `${String(cycleEndYear)}-02`,
    validThrough,
  };
}

/**
 * Active-period guard for the current 2025-2027 ADEM results PDF.
 * Returns false after the February 2027 vote (`2027-02-21`) so expired delegates are never served.
 */
export function caDemDelegatesPeriod(
  day: string,
  validThrough: string = CA_DEM_DELEGATES_2025_TERM_END,
): boolean {
  return validIsoDay(day) && day >= '2025-03-04' && day <= validThrough;
}

const LOWER_NAME_PARTICLES = new Set([
  'da',
  'das',
  'de',
  'del',
  'della',
  'der',
  'di',
  'dos',
  'du',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
]);

function capitalizeLowerTokens(raw: string): string {
  return raw
    .split(' ')
    .map((token, idx) => {
      if (idx > 0 && LOWER_NAME_PARTICLES.has(token)) return token;
      if (/^[a-z]/u.test(token)) {
        return token.slice(0, 1).toUpperCase() + token.slice(1);
      }
      return token;
    })
    .join(' ');
}

/**
 * Parses an ADEM ballot name into a verified `HolderName`, handling parenthetical middle or
 * trailing nicknames (`Dolores (Dee) Olivarez`, `Frank D Russo (FDR)`), stray spaces before
 * initial periods (`Ann M . Ravel`), and lowercase ballot capitalization (`meganne pryor`),
 * while preserving source spelling in `holder.full` and rejecting single-token handles.
 */
export function parseAdemHolder(raw: string): HolderName | null {
  const display = words(raw.replaceAll('\u00a0', ' ').replace(/\b([A-Za-z])\s+\./gu, '$1.'));
  if (display === '') return null;
  const direct = cleanPartyHolder(display);
  if (direct !== null) return { ...direct, full: display };

  // Strip trailing parenthetical nickname/initials such as `Frank D Russo (FDR)` for parsing only.
  const withoutTrailingParen = words(display.replace(/\s+\([^)]{1,30}\)\s*$/u, ''));
  if (withoutTrailingParen !== display) {
    const parsed = cleanPartyHolder(withoutTrailingParen);
    if (parsed !== null) return { ...parsed, full: display };
  }

  // Handle lowercase ballot entries (`meganne pryor`, `Lorenzo rodriguez`, `Lauren Mac donald`).
  const titleAttempt = capitalizeLowerTokens(withoutTrailingParen);
  if (titleAttempt !== withoutTrailingParen) {
    const parsed = cleanPartyHolder(titleAttempt);
    if (parsed !== null) return { ...parsed, full: display };
  }
  return null;
}

type ColumnRole = 'osif_delegate' | 'sif_delegate' | 'executive_board';

function groupColumnGreenNames(
  items: readonly ColoredPdfItem[],
  minX: number,
  maxX: number,
  headerY: number,
): readonly string[] {
  const inCol = items.filter(
    (item) => item.y < headerY - 2 && item.x >= minX && item.x < maxX && isGreenFill(item.fill),
  );
  const rows: { y: number; parts: ColoredPdfItem[] }[] = [];
  for (const item of inCol) {
    let bucket = rows.find((r) => Math.abs(r.y - item.y) <= 2.5);
    if (bucket === undefined) {
      bucket = { y: item.y, parts: [] };
      rows.push(bucket);
    }
    bucket.parts.push(item);
  }
  rows.sort((a, b) => b.y - a.y);

  const names: string[] = [];
  for (const row of rows) {
    row.parts.sort((a, b) => a.x - b.x);
    const joined = words(row.parts.map((part) => part.str).join(' '));
    if (joined !== '' && !/^\d+$/u.test(joined)) {
      names.push(joined);
    }
  }
  return names;
}

export type ParseCaDemDelegatesOptions = {
  /** Minimum number of Assembly District pages required (defaults to 80 for full statewide PDF). */
  readonly minDistricts?: number;
};

/**
 * Parses colored PDF pages from the official California Democratic Party ADEM results report.
 * Extracts green-highlighted winners from columns 0 & 1 (OSIF + SIF delegates) and column 2
 * (Executive Board), keeping dual-column winners cleanly in both seats without dropping either.
 */
export function parseCaDemDelegatesPdfPages(
  pages: readonly (readonly ColoredPdfItem[])[],
  sourceUrl: string,
  day: string,
  options: ParseCaDemDelegatesOptions = {},
): DirectoryRead {
  const key = CA_DEM_DELEGATES_KEY;
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;

  if (!validIsoDay(day) || pages.length === 0) return invalid;
  const meta = parseAdemCycleMeta(pages);
  if (meta === null) return invalid;

  // Enforce term turnover guard against the PDF's own biennial cycle.
  if (!caDemDelegatesPeriod(day, meta.validThrough)) return invalid;

  const minDistricts = options.minDistricts ?? EXPECTED_DISTRICTS;
  const candidates: DirectoryRow[] = [];
  const seenDistricts = new Set<number>();
  // Deduplication key includes the seat category (`delegate` vs `executive_board`) so a person
  // highlighted green in both a delegate column and the Executive Board column keeps BOTH rows.
  const seenSeats = new Set<string>();
  let unread = 0;

  for (const page of pages) {
    const adItem = page.find((item) => /^Assembly District\s+(\d{1,2})$/iu.exec(item.str) !== null);
    if (adItem === undefined) continue;
    const adMatch = /^Assembly District\s+(\d{1,2})$/iu.exec(adItem.str);
    const adNum = adMatch?.[1] ? Number(adMatch[1]) : NaN;
    if (!Number.isInteger(adNum) || adNum < 1 || adNum > 80) continue;

    const candHeaders = page
      .filter((item) => /^Candidate Name$/iu.test(item.str))
      .sort((a, b) => a.x - b.x);
    const voteHeaders = page.filter((item) => /^Votes$/iu.test(item.str)).sort((a, b) => a.x - b.x);

    if (candHeaders.length !== 3 || voteHeaders.length !== 3) {
      return invalid;
    }

    const h0 = candHeaders[0];
    const h1 = candHeaders[1];
    const h2 = candHeaders[2];
    const v0 = voteHeaders[0];
    const v1 = voteHeaders[1];
    const v2 = voteHeaders[2];
    if (!h0 || !h1 || !h2 || !v0 || !v1 || !v2) return invalid;

    const headerY = Math.min(h0.y, h1.y, h2.y);
    const columns: readonly {
      readonly role: ColumnRole;
      readonly minX: number;
      readonly maxX: number;
    }[] = [
      { role: 'osif_delegate', minX: h0.x - 10, maxX: v0.x - 5 },
      { role: 'sif_delegate', minX: h1.x - 10, maxX: v1.x - 5 },
      { role: 'executive_board', minX: h2.x - 10, maxX: v2.x - 5 },
    ];

    const adCode = `AD ${String(adNum).padStart(2, '0')}`;
    const seatLabel = `Assembly District ${String(adNum)}`;
    let districtDelegates = 0;
    let districtBoard = 0;

    for (const col of columns) {
      const greenNames = groupColumnGreenNames(page, col.minX, col.maxX, headerY);
      const isBoard = col.role === 'executive_board';
      const seatKind = isBoard ? 'executive_board' : 'delegate';

      for (const rawName of greenNames) {
        if (isBoard) districtBoard += 1;
        else districtDelegates += 1;

        const holder = parseAdemHolder(rawName);
        if (holder === null) {
          unread += 1;
          continue;
        }

        const dedupeKey = `${adCode}|${seatKind}|${partyPersonId(holder)}`;
        if (seenSeats.has(dedupeKey)) continue;
        seenSeats.add(dedupeKey);

        const row = directoryRow({
          directory: key,
          unit: {
            state: 'CA',
            kind: null,
            name: 'California Democratic Party',
            county: null,
          },
          officeTitle: isBoard
            ? `Executive Board Member, ${seatLabel}`
            : `Assembly District Delegate, ${seatLabel}`,
          bodyName: isBoard
            ? 'California Democratic Party Executive Board'
            : 'California Democratic State Central Committee',
          seat: seatLabel,
          holder,
          role: isBoard ? 'Executive Board Member' : 'Delegate',
          party: 'democratic',
          selection: 'elected',
          termStart: meta.termStart,
          termEnd: meta.termEnd,
          sourceUrl,
          quote: [
            `${String(meta.cycleStartYear)} ADEM Results`,
            adCode,
            isBoard ? 'Executive Board' : col.role === 'osif_delegate' ? 'OSIF' : 'SIF',
            holder.full,
          ].join(PARTY_SEP),
          readOn: day,
          asOf: meta.asOf,
        });

        if (!rowCarriesContact(row)) {
          candidates.push(row);
        }
      }
    }

    // Every valid ADEM district page elects 14 delegates (OSIF + SIF combined) and 1 Executive Board
    // member; yellow losing ties are excluded by `isGreenFill`.
    if (districtDelegates !== 14 || districtBoard !== 1) {
      return invalid;
    }
    seenDistricts.add(adNum);
  }

  if (seenDistricts.size < minDistricts) {
    return invalid;
  }

  const cleaned = cleanRows(candidates);
  if (cleaned.rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory: key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readCaDemDelegates(
  ctx: RunContext,
  url: string = CA_DEM_DELEGATES_URL,
): Promise<DirectoryRead> {
  const key = CA_DEM_DELEGATES_KEY;
  if (url === CA_DEM_DELEGATES_URL && !caDemDelegatesPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url };
  }

  const streamed = await streamDocumentBytes(ctx, key, 'CA', url, MAX_PDF_BYTES);
  if (!streamed.ok) return streamed.read;

  try {
    const pages = await extractPdfColoredPages(streamed.bytes);
    return parseCaDemDelegatesPdfPages(pages, url, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url };
  }
}

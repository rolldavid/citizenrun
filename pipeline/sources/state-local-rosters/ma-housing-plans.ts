// Massachusetts town housing authority Annual Plan board-of-commissioners reader.
// Reads the public index at `https://publichousingfacilityreview.mass.gov/Public`, selects the
// newest Annual Plan year (then highest `Recno`) per authority while skipping performance-review-
// only rows, streams each new PDF strictly in memory (`transientStream: true`), extracts the
// `Board of Commissioners` table within the first 20 pages stopping at `Plan History`, and holds
// any commissioner whose printed term has already expired.
//
// Under M.G.L. c. 121B, § 5, a town housing authority board has five members (three elected by
// town voters, one tenant member appointed by the select board, and one state-appointed member).
// Because Annual Plans do not identify which three members were elected, this reader ALWAYS emits
// `selection: null` and never marks any commissioner elected on the housing plan alone. Use
// `corroborateMaHousingElectedSeats` to promote up to three elected seats only when a second
// source (such as the Massachusetts DLS officials directory department 185 or a certified town
// election result) names the same person as elected—while holding any directory-only person who is
// absent from the newer housing plan.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  isTermEndBeyondReaderFloor,
  parseMonthDayYear,
  parseSlashDate,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ma-housing-plans'] as const;

export const MA_HOUSING_INDEX_URL = 'https://publichousingfacilityreview.mass.gov/Public';
export const MA_HOUSING_PDF_BASE_URL =
  'https://publichousingfacilityreview.mass.gov/Public/GridGetAPFile';

/** Maximum number of PDF pages scanned for the `Board of Commissioners` table. */
export const MA_HOUSING_MAX_SCAN_PAGES = 20;

/** Maximum statutory elected seats on a Massachusetts town housing authority (M.G.L. c. 121B, § 5). */
export const MA_HOUSING_ELECTED_SEATS = 3;

export const MA_HOUSING_PLANS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MA',
  name: 'Massachusetts Executive Office of Housing and Livable Communities — Local Housing Authority Annual Plans',
  publisher: 'Massachusetts Executive Office of Housing and Livable Communities',
  url: MA_HOUSING_INDEX_URL,
  hosts: ['publichousingfacilityreview.mass.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mass.gov/privacypolicy',
    sentence:
      'Public Massachusetts Local Housing Authority Annual Plans published by the Executive Office of Housing and Livable Communities.',
    readOn: '2026-12-29',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Checks the Annual Plan index weekly and fetches only new plan PDFs strictly in memory (`transientStream: true`). Extracts commissioners within the first 20 pages up to Plan History, holds expired terms, folds -borough and -boro unit names, and leaves selection null until corroborated by a second source under M.G.L. c. 121B, § 5.',
};

const MAX_INDEX_BYTES = 16_000_000;
const MAX_PDF_BYTES = 16_000_000;
const IsoDateSchema = z.iso.date();

const RECNO_LINK_RE = /GridGetAPFile\?Recno=(\d+)/iu;
const PERFORMANCE_REVIEW_ONLY_RE =
  /\b(?:performance\s+management\s+review|pmr(?:\s+only)?|performance\s+review)\b/iu;
const ANNUAL_PLAN_CUE_RE = /\b(?:annual\s+plan|draft\s+plan|draft\s+revised|hearing|final)\b/iu;

const BOARD_HEADING_RE = /\bBoard\s+of\s+Commissioners\b/iu;
const TABLE_HEADER_FROM_RE = /\bFrom\b/iu;
const PLAN_HISTORY_RE = /\bPlan\s+History\b/iu;

const DATE_TOKEN_RE =
  /(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},\s*\d{4})/giu;

const PRINTED_DATE_RE =
  /(?:Printed|Prepared|Submitted|Draft\s+Date|Plan\s+Date|Date)\s*[:-]?\s*(\d{1,2}\/\d{1,2}\/20\d\d|20\d\d-\d{2}-\d{2}|[A-Za-z]+\s+\d{1,2},\s*20\d\d)/iu;

const KNOWN_ROLES = [
  'Assistant Treasurer',
  'Vice-Chairperson',
  'Vice Chairperson',
  'Vice-Chairman',
  'Vice Chairman',
  'Vice-Chair',
  'Vice Chair',
  'Chairperson',
  'Chairman',
  'Chair',
  'Treasurer',
  'Secretary',
  'Commissioner',
  'Member',
] as const;

const KNOWN_CATEGORIES = [
  'State Appointee',
  'Governor Appointee',
  'Tenant Board Member',
  'Tenant Member',
  'Tenant Representative',
  'Tenant',
  'Local Appointee',
  'Selectmen Appointee',
  'Select Board Appointee',
  'Appointed',
  'Elected',
  'Town Member',
  'Member',
] as const;

export type MaHousingIndexEntry = {
  readonly authority: string;
  readonly unitKey: string;
  readonly recno: number;
  readonly planYear: number;
  readonly planState: string | null;
  readonly printedOn: string | null;
  readonly pdfUrl: string;
};

export type MaHousingCommissioner = {
  readonly name: string;
  readonly role: string | null;
  readonly category: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly rawLine: string;
};

export type ParsedMaHousingPlan = {
  readonly authority: string;
  readonly unitName: string;
  readonly unitKey: string;
  readonly printedOn: string | null;
  readonly rows: readonly DirectoryRow[];
  readonly heldExpired: readonly MaHousingCommissioner[];
  readonly unreadLines: readonly string[];
};

export type MaHousingCorroborationInput = {
  readonly planRows: readonly DirectoryRow[];
  readonly secondSourceRows: readonly DirectoryRow[];
  readonly readOn: string;
};

export type MaHousingCorroborationResult = {
  /** Plan rows corroborated as elected by a second source (capped at 3 seats per authority). */
  readonly electedRows: readonly DirectoryRow[];
  /** Active plan rows with no second-source elected confirmation (selection remains null). */
  readonly uncorroboratedPlanRows: readonly DirectoryRow[];
  /** Second-source directory rows absent from the newer housing plan (held, never seated). */
  readonly heldDirectoryOnly: readonly DirectoryRow[];
  /** Authorities where second source corroborated more than 3 seats (held for review). */
  readonly heldOverCapacityAuthorities: readonly string[];
};

/**
 * Normalizes a Massachusetts housing authority / town label into a canonical lookup key where
 * `-borough` and `-boro` spellings compare identically (e.g. `Foxborough` and `Foxboro`).
 */
export function maHousingUnitKey(raw: string): string {
  const base = words(raw)
    .toLowerCase()
    .replace(/^(?:town|city)\s+of\s+/iu, '')
    .replace(/\s+(?:local\s+)?housing\s+authority$/iu, '')
    .replace(/\s+h\.?a\.?$/iu, '')
    .replace(/[.'’,-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return base.replace(/borough\b/gu, 'boro');
}

/** Formats a housing authority display name cleanly (`<Town> Housing Authority`). */
export function formatMaHousingUnitName(raw: string): string {
  const base = words(raw)
    .replace(/^(?:Town|City)\s+of\s+/iu, '')
    .replace(/\s+(?:Local\s+)?Housing\s+Authority$/iu, '')
    .replace(/\s+H\.?A\.?$/iu, '')
    .trim();
  const titled = titleCasePlace(base);
  return `${titled} Housing Authority`;
}

/** Builds the canonical PDF download URL for an Annual Plan record number. */
export function maHousingPlanPdfUrl(recno: number): string {
  return `${MA_HOUSING_PDF_BASE_URL}?Recno=${String(recno)}`;
}

/** Parses `MM/DD/YYYY`, `M/D/YY`, `YYYY-MM-DD`, or `Month D, YYYY` into an ISO `YYYY-MM-DD` date. */
export function parseMaHousingDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = words(raw);
  if (text === '') return null;

  const iso = /^(\d{4}-\d{2}-\d{2})$/u.exec(text);
  if (iso?.[1] && IsoDateSchema.safeParse(iso[1]).success) return iso[1];

  const slash4 = parseSlashDate(text);
  if (slash4 !== null) return slash4;

  const slash2 = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/u.exec(text);
  if (slash2?.[1] && slash2[2] && slash2[3]) {
    const year = `20${slash2[3]}`;
    return parseSlashDate(`${slash2[1]}/${slash2[2]}/${year}`);
  }

  const mdy = parseMonthDayYear(text);
  if (mdy !== null) return mdy;

  const abbrev = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(20\d{2})$/u.exec(text);
  if (abbrev?.[1] && abbrev[2] && abbrev[3]) {
    const monthMap: Readonly<Record<string, string>> = {
      jan: 'January',
      feb: 'February',
      mar: 'March',
      apr: 'April',
      may: 'May',
      jun: 'June',
      jul: 'July',
      aug: 'August',
      sep: 'September',
      sept: 'September',
      oct: 'October',
      nov: 'November',
      dec: 'December',
    };
    const fullMonth = monthMap[abbrev[1].toLowerCase()];
    if (fullMonth !== undefined) {
      return parseMonthDayYear(`${fullMonth} ${abbrev[2]}, ${abbrev[3]}`);
    }
  }

  return null;
}

/**
 * Parses the Massachusetts public housing facility review index HTML, skipping rows that hold only
 * a performance review and keeping the newest plan year (breaking ties by highest `Recno`) for
 * each housing authority.
 */
export function parseMaHousingIndex(
  html: string,
  baseUrl: string = MA_HOUSING_INDEX_URL,
): readonly MaHousingIndexEntry[] {
  const $ = load(html);
  const candidates: MaHousingIndexEntry[] = [];

  for (const tr of $('tr').toArray()) {
    const row = $(tr);
    const cells = row
      .find('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length === 0) continue;

    // Locate an Annual Plan link (`GridGetAPFile?Recno=N`) inside the row.
    let recno: number | null = null;
    let pdfUrl: string | null = null;
    for (const anchor of row.find('a[href]').toArray()) {
      const href = $(anchor).attr('href') ?? '';
      const match = RECNO_LINK_RE.exec(href);
      if (match?.[1]) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isSafeInteger(parsed) && parsed > 0) {
          recno = parsed;
          try {
            pdfUrl = new URL(href, baseUrl).href;
          } catch {
            pdfUrl = maHousingPlanPdfUrl(parsed);
          }
          break;
        }
      }
    }
    if (recno === null || pdfUrl === null) continue;

    const fullRowText = cells.join(' ');
    if (PERFORMANCE_REVIEW_ONLY_RE.test(fullRowText) && !ANNUAL_PLAN_CUE_RE.test(fullRowText)) {
      continue;
    }

    // Identify authority name (first non-empty non-numeric non-date cell), plan year, status, date.
    let authority: string | null = null;
    let planYear: number | null = null;
    let planState: string | null = null;
    let printedOn: string | null = null;

    for (const cell of cells) {
      if (cell === '') continue;
      if (planYear === null && /^(?:FY\s*)?(20\d{2})$/iu.test(cell)) {
        const yearMatch = /(20\d{2})/u.exec(cell);
        if (yearMatch?.[1]) planYear = Number.parseInt(yearMatch[1], 10);
        continue;
      }
      if (printedOn === null) {
        const maybeDate = parseMaHousingDate(cell);
        if (maybeDate !== null) {
          printedOn = maybeDate;
          continue;
        }
      }
      if (authority === null && !/^\d+$/u.test(cell) && !ANNUAL_PLAN_CUE_RE.test(cell)) {
        authority = cell;
        continue;
      }
      if (planState === null && ANNUAL_PLAN_CUE_RE.test(cell)) {
        planState = cell;
      }
    }

    if (authority === null || planYear === null) continue;
    const unitKey = maHousingUnitKey(authority);
    if (unitKey === '') continue;

    candidates.push({
      authority: formatMaHousingUnitName(authority),
      unitKey,
      recno,
      planYear,
      planState,
      printedOn,
      pdfUrl,
    });
  }

  // Pick newest planYear per authority, breaking ties by highest recno.
  const bestByUnit = new Map<string, MaHousingIndexEntry>();
  for (const entry of candidates) {
    const current = bestByUnit.get(entry.unitKey);
    if (
      current === undefined ||
      entry.planYear > current.planYear ||
      (entry.planYear === current.planYear && entry.recno > current.recno)
    ) {
      bestByUnit.set(entry.unitKey, entry);
    }
  }

  return [...bestByUnit.values()].sort(
    (a, b) => byteOrder(a.unitKey, b.unitKey) || a.recno - b.recno,
  );
}

function splitRoleAndCategory(middle: string): {
  readonly role: string | null;
  readonly category: string | null;
} {
  let remaining = words(middle);
  if (remaining === '') return { role: null, category: null };

  let role: string | null = null;
  for (const candidate of KNOWN_ROLES) {
    const re = new RegExp(`^${candidate.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'iu');
    if (re.test(remaining)) {
      role = candidate;
      remaining = words(remaining.replace(re, ''));
      break;
    }
  }

  let category: string | null = null;
  if (remaining !== '') {
    for (const candidate of KNOWN_CATEGORIES) {
      const re = new RegExp(`\\b${candidate.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'iu');
      if (re.test(remaining)) {
        category = candidate;
        remaining = words(remaining.replace(re, ''));
        break;
      }
    }
  }

  if (category === null && remaining !== '') {
    category = remaining;
  }

  return { role, category };
}

function parseCommissionerLine(line: string): MaHousingCommissioner | null {
  const cleaned = words(line);
  if (cleaned === '') return null;
  if (
    /^(?:Name|Commissioner|Board\s+of\s+Commissioners|Member\s+Name|Role|Category|From|To)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }

  const dateMatches = [...cleaned.matchAll(DATE_TOKEN_RE)];
  if (dateMatches.length === 0) return null;

  const firstDateMatch = dateMatches[0];
  const lastDateMatch = dateMatches[dateMatches.length - 1];
  if (firstDateMatch?.index === undefined || lastDateMatch?.index === undefined) return null;

  const from = parseMaHousingDate(firstDateMatch[0]);
  const to = dateMatches.length >= 2 ? parseMaHousingDate(lastDateMatch[0]) : null;
  const prefix = words(cleaned.slice(0, firstDateMatch.index));
  if (prefix === '') return null;

  // Prefer tab-delimited or multi-space columns when preserved from PDF text extraction.
  const rawPrefix = line.slice(0, Math.max(0, line.indexOf(firstDateMatch[0]))).trim();
  const cols = rawPrefix
    .split(/\t+|\s{2,}/u)
    .map((part) => words(part))
    .filter((part) => part !== '');

  let namePart = '';
  let role: string | null = null;
  let category: string | null = null;

  if (cols.length >= 2) {
    namePart = cols[0] ?? '';
    if (cols.length >= 3) {
      role = cols[1] ?? null;
      category = cols.slice(2).join(' ') || null;
    } else {
      const parsedMiddle = splitRoleAndCategory(cols[1] ?? '');
      role = parsedMiddle.role;
      category = parsedMiddle.category;
    }
  } else {
    // Single-space collapsed line: split right before the first recognized role or category token.
    const rolePattern = new RegExp(
      `\\s+(${KNOWN_ROLES.map((r) => r.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')})\\b(.*)$`,
      'iu',
    );
    const roleMatch = rolePattern.exec(prefix);
    if (roleMatch && roleMatch.index > 0) {
      namePart = words(prefix.slice(0, roleMatch.index));
      const parsedMiddle = splitRoleAndCategory(`${roleMatch[1] ?? ''} ${roleMatch[2] ?? ''}`);
      role = parsedMiddle.role;
      category = parsedMiddle.category;
    } else {
      const catPattern = new RegExp(
        `\\s+(${KNOWN_CATEGORIES.map((c) => c.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')})\\b(.*)$`,
        'iu',
      );
      const catMatch = catPattern.exec(prefix);
      if (catMatch && catMatch.index > 0) {
        namePart = words(prefix.slice(0, catMatch.index));
        category = words(`${catMatch[1] ?? ''} ${catMatch[2] ?? ''}`) || null;
      } else {
        namePart = prefix;
      }
    }
  }

  return {
    name: namePart,
    role,
    category,
    from,
    to,
    rawLine: cleaned,
  };
}

/**
 * Extracts the `Board of Commissioners` roster from the first 20 pages of a Massachusetts housing
 * authority Annual Plan PDF, stopping at `Plan History`. Holds commissioners whose printed `to`
 * term end is strictly before `readOn`, and emits active rows with `selection: null` (never
 * marking any commissioner elected on the housing plan alone).
 */
export function parseMaHousingPlanText(
  textOrPages: string | readonly string[],
  opts: {
    readonly authority: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly printedOn?: string | null;
  },
): ParsedMaHousingPlan | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const pages = (
    typeof textOrPages === 'string' ? textOrPages.split('\f') : [...textOrPages]
  ).slice(0, MA_HOUSING_MAX_SCAN_PAGES);

  const unitName = formatMaHousingUnitName(opts.authority);
  const unitKey = maHousingUnitKey(opts.authority);
  if (unitKey === '') return null;

  const fullScanText = pages.join('\n');
  const printedMatch = PRINTED_DATE_RE.exec(fullScanText);
  const printedOn =
    opts.printedOn ?? (printedMatch?.[1] ? parseMaHousingDate(printedMatch[1]) : null);

  // Locate `Board of Commissioners` followed by `From`, then read lines until `Plan History`.
  const allLines = fullScanText.split(/\r?\n/u);
  let sawHeading = false;
  let inTable = false;
  const tableLines: string[] = [];

  for (const rawLine of allLines) {
    const line = words(rawLine);
    if (!sawHeading) {
      if (BOARD_HEADING_RE.test(line)) {
        sawHeading = true;
        if (TABLE_HEADER_FROM_RE.test(line)) {
          inTable = true;
        }
      }
      continue;
    }
    if (!inTable) {
      if (PLAN_HISTORY_RE.test(line)) break;
      if (TABLE_HEADER_FROM_RE.test(line)) {
        inTable = true;
      }
      continue;
    }
    if (PLAN_HISTORY_RE.test(line)) break;
    if (line !== '') tableLines.push(rawLine);
  }

  if (!inTable) return null;

  const rows: DirectoryRow[] = [];
  const heldExpired: MaHousingCommissioner[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of tableLines) {
    const parsed = parseCommissionerLine(rawLine);
    if (parsed === null) continue;

    if (/\b(?:vacant|vacancy|open\s+seat|tbd|none)\b/iu.test(parsed.name)) {
      continue;
    }

    const holder = parseRosterPerson(parsed.name);
    if (holder === null) {
      unread.push(`${unitName} | ${parsed.rawLine}`);
      continue;
    }

    if (parsed.to !== null && parsed.to < opts.readOn) {
      heldExpired.push({ ...parsed, name: holder.full });
      continue;
    }

    const dedupeKey = `${unitKey}|${nameKey(holder.first, holder.last) ?? holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const quoteParts = [
      unitName,
      holder.full,
      parsed.role ?? 'Commissioner',
      ...(parsed.category !== null ? [parsed.category] : []),
      ...(parsed.from !== null || parsed.to !== null
        ? [`${parsed.from ?? '?'} to ${parsed.to ?? '?'}`]
        : []),
    ];

    rows.push(
      directoryRow({
        directory: MA_HOUSING_PLANS.key,
        unit: {
          state: 'MA',
          name: unitName,
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'Board of Commissioners',
        bodyName: 'Board of Commissioners',
        holder,
        role: parsed.role,
        termStart: parsed.from,
        termEnd: parsed.to,
        // CRITICAL (M.G.L. c. 121B, § 5): Annual plans list all 5 seats (3 elected, 1 tenant,
        // 1 state-appointed) without proving who was elected. Never mark elected from plan alone.
        selection: null,
        sourceUrl: opts.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: opts.readOn,
        asOf: printedOn,
      }),
    );
  }

  const clean = cleanRows(rows);
  return {
    authority: opts.authority,
    unitName,
    unitKey,
    printedOn,
    rows: clean.rows,
    heldExpired,
    unreadLines: withoutContact(unread),
  };
}

/**
 * Corroborates active Massachusetts housing plan commissioners against a second elected source
 * (such as the Massachusetts DLS municipal officials directory department 185 or a certified town
 * election result).
 *
 * Rules enforced under M.G.L. c. 121B, § 5:
 * 1. Never marks a member elected on the housing plan alone (`uncorroboratedPlanRows` keep
 *    `selection: null`).
 * 2. Promotes a seat to `selection: 'elected'` ONLY when the same person appears in BOTH the
 *    active housing plan and the second source (`selection === 'elected'`), matched across
 *    `-borough` / `-boro` unit equivalents.
 * 3. Holds anyone named in the second source who is absent from the newer housing plan
 *    (`heldDirectoryOnly`).
 * 4. Holds an authority's corroborated seats when more than 3 seats are marked elected in the
 *    same town (`heldOverCapacityAuthorities`), matching the statutory 3-elected-seat ceiling.
 */
export function corroborateMaHousingElectedSeats(
  input: MaHousingCorroborationInput,
): MaHousingCorroborationResult {
  const planByAuthority = new Map<string, Map<string, DirectoryRow>>();
  for (const row of input.planRows) {
    if (row.holder === null) continue;
    if (isTermEndBeyondReaderFloor(row.termEnd, input.readOn)) continue;
    const unitKey = maHousingUnitKey(row.unit.name);
    const personKey = nameKey(row.holder.first, row.holder.last);
    if (unitKey === '' || personKey === null) continue;
    let byPerson = planByAuthority.get(unitKey);
    if (byPerson === undefined) {
      byPerson = new Map<string, DirectoryRow>();
      planByAuthority.set(unitKey, byPerson);
    }
    if (!byPerson.has(personKey)) {
      byPerson.set(personKey, { ...row, selection: null });
    }
  }

  const secondElectedByAuthority = new Map<string, Map<string, DirectoryRow>>();
  const heldDirectoryOnly: DirectoryRow[] = [];

  for (const row of input.secondSourceRows) {
    if (row.holder === null || row.selection !== 'elected') continue;
    if (isTermEndBeyondReaderFloor(row.termEnd, input.readOn)) continue;
    const unitKey = maHousingUnitKey(row.unit.name);
    const personKey = nameKey(row.holder.first, row.holder.last);
    if (unitKey === '' || personKey === null) continue;

    const planBoard = planByAuthority.get(unitKey);
    if (planBoard === undefined || !planBoard.has(personKey)) {
      heldDirectoryOnly.push(row);
      continue;
    }

    let matched = secondElectedByAuthority.get(unitKey);
    if (matched === undefined) {
      matched = new Map<string, DirectoryRow>();
      secondElectedByAuthority.set(unitKey, matched);
    }
    if (!matched.has(personKey)) {
      matched.set(personKey, row);
    }
  }

  const electedRows: DirectoryRow[] = [];
  const uncorroboratedPlanRows: DirectoryRow[] = [];
  const heldOverCapacityAuthorities: string[] = [];

  for (const [unitKey, planBoard] of [...planByAuthority.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    const matched = secondElectedByAuthority.get(unitKey) ?? new Map<string, DirectoryRow>();
    const overCapacity = matched.size > MA_HOUSING_ELECTED_SEATS;
    if (overCapacity) {
      heldOverCapacityAuthorities.push(unitKey);
    }

    for (const [personKey, planRow] of [...planBoard.entries()].sort(([a], [b]) =>
      byteOrder(a, b),
    )) {
      const second = matched.get(personKey);
      if (second !== undefined && !overCapacity) {
        electedRows.push({
          ...planRow,
          selection: 'elected',
          quote: words(`${planRow.quote} [corroborated by ${second.directory}]`),
        });
      } else {
        uncorroboratedPlanRows.push({ ...planRow, selection: null });
      }
    }
  }

  return {
    electedRows,
    uncorroboratedPlanRows,
    heldDirectoryOnly,
    heldOverCapacityAuthorities,
  };
}

export type MaHousingPdfExtractor = (
  bytes: Uint8Array,
  url?: string,
) => Promise<{ readonly text: string }>;

/**
 * Fetches the Massachusetts Local Housing Authority Annual Plan index and streams only unseen
 * plan PDFs strictly in memory (`transientStream: true`). Returns board rosters with
 * `selection: null` (never marking commissioners elected on the plan alone).
 */
export async function readMaHousingPlans(
  ctx: RunContext,
  opts?: {
    readonly knownRecnos?: ReadonlySet<number>;
    readonly maxPlans?: number;
    readonly extractPdf?: MaHousingPdfExtractor;
  },
): Promise<DirectoryRead> {
  const directory = MA_HOUSING_PLANS.key;
  const indexRes = await readInMemory(
    ctx.fetcher,
    {
      url: MA_HOUSING_INDEX_URL,
      class: 'adapter',
      state: 'MA',
      transientStream: true,
    },
    MAX_INDEX_BYTES,
  );
  if (indexRes.kind !== 'read') {
    return readFailure(directory, failureOf(MA_HOUSING_INDEX_URL, indexRes));
  }

  const indexHtml = new TextDecoder().decode(indexRes.bytes);
  const selectedPlans = parseMaHousingIndex(indexHtml, indexRes.finalUrl);
  if (selectedPlans.length === 0) {
    return { kind: 'format', directory, url: indexRes.finalUrl };
  }

  const knownRecnos = opts?.knownRecnos ?? new Set<number>();
  const toFetch = selectedPlans.filter((entry) => !knownRecnos.has(entry.recno));
  const capped = opts?.maxPlans !== undefined ? toFetch.slice(0, opts.maxPlans) : toFetch;

  if (capped.length === 0) {
    return {
      kind: 'ok',
      directory,
      rows: [],
      counts: countsOf([], 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }

  const extractPdf = opts?.extractPdf ?? extractPdfText;
  const collected: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 1;
  let successfulPdfs = 0;

  for (const plan of capped) {
    const pdfRes = await readInMemory(
      ctx.fetcher,
      {
        url: plan.pdfUrl,
        class: 'adapter',
        state: 'MA',
        transientStream: true,
      },
      MAX_PDF_BYTES,
    );
    if (pdfRes.kind !== 'read') {
      const failure = failureOf(plan.pdfUrl, pdfRes);
      if (failure.kind === 'deferred') return { kind: 'deferred', directory };
      if (failure.kind === 'refused') refused.push(plan.pdfUrl);
      else failed.push(plan.pdfUrl);
      continue;
    }

    documents += 1;
    let extracted: { readonly text: string };
    try {
      extracted = await extractPdf(pdfRes.bytes, pdfRes.finalUrl);
    } catch {
      failed.push(plan.pdfUrl);
      continue;
    }

    const parsed = parseMaHousingPlanText(extracted.text, {
      authority: plan.authority,
      sourceUrl: pdfRes.finalUrl,
      readOn: ctx.today,
      printedOn: plan.printedOn,
    });
    if (parsed === null) {
      failed.push(plan.pdfUrl);
      continue;
    }

    successfulPdfs += 1;
    collected.push(...parsed.rows);
    unreadLines.push(...parsed.unreadLines);
  }

  if (successfulPdfs === 0 && capped.length > 0) {
    const firstUrl = capped[0]?.pdfUrl ?? MA_HOUSING_INDEX_URL;
    if (refused.length > 0 && failed.length === 0) {
      return readFailure(directory, { kind: 'refused', url: firstUrl, status: null });
    }
    return readFailure(directory, { kind: 'fetch_error', url: firstUrl });
  }

  collected.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(collected);
  const safeUnread = withoutContact(unreadLines);

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, safeUnread.length),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}

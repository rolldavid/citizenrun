// OnBoardGOV (ClerkBase) boards and commissions reader.
//
// OnBoardGOV hosts board rosters at:
// - `https://<host>/board-members/` (all active members and links to `/board/<id>`)
// - `https://<host>/board/<id>` (board detail with seat label, term dates, status, party, and
//   `Appointed By` / selection column)
//
// Acceptance rules:
// - Preserve seat labels, ISO term start/end dates, and the explicit elected designation.
// - NEVER return appointed boards or appointed rows as elected. Match `Elected` only as a whole
//   word at the start of the `Appointed By` / selection cell so appointing authorities such as
//   "Board of Selectmen" are never misclassified as elected.
// - Drop inactive, past/former, vacant, and staff/liaison/non-voting rows; keep current holdover
//   rows with Expired status, keep elected Town Clerks, and strip inherited-seat notes.
// - Strip all email, phone, and address fields immediately on parse and verify through `cleanRows`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { termFromText, writtenDate } from '../crawlers/parsers/bodies/terms.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectoryUnit,
  HolderName,
} from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['onboardgov'] as const;

export const ONBOARDGOV_KEY = 'onboardgov';

const MAX_BYTES = 5_000_000;
const BOARD_ID_RE = /^[a-z0-9_-]{1,32}$/i;
const IsoDateSchema = z.iso.date();

const OnBoardGovTenantSchema = z.object({
  host: z.string().min(1),
  title: z.string().min(1),
  unitKey: z
    .string()
    .regex(/^census:\d{6}$/)
    .optional(),
  memberRows: z.number().int().nonnegative(),
  boards: z.number().int().nonnegative(),
  electedSeatsCurrent: z.number().int().nonnegative(),
});

const OnBoardGovRegistrySchema = z.object({
  tenants: z.array(OnBoardGovTenantSchema),
});

export type OnBoardGovTenant = z.infer<typeof OnBoardGovTenantSchema>;

/** Loads the verified active OnBoardGOV tenant list from `data/onboardgov-tenants.json`. */
export async function loadOnBoardGovTenants(): Promise<readonly OnBoardGovTenant[]> {
  const raw = await readFile(join(dataDir(), 'onboardgov-tenants.json'), 'utf8');
  return OnBoardGovRegistrySchema.parse(JSON.parse(raw)).tenants;
}

function normalizeHost(hostOrUrl: string): string {
  const trimmed = hostOrUrl.trim();
  const parsed = /^https?:\/\//i.test(trimmed) ? new URL(trimmed) : new URL(`https://${trimmed}`);
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '' || !host.includes('.')) {
    throw new Error(`Invalid OnBoardGOV host: ${hostOrUrl}`);
  }
  return host;
}

/** Builds `https://<host>/board-members/`. */
export function onboardgovMembersUrl(hostOrUrl: string): string {
  return `https://${normalizeHost(hostOrUrl)}/board-members/`;
}

/** Builds `https://<host>/board/<boardId>`. */
export function onboardgovBoardUrl(hostOrUrl: string, boardId: string): string {
  const id = boardId.trim();
  if (!BOARD_ID_RE.test(id)) {
    throw new Error(`Invalid OnBoardGOV board id: ${boardId}`);
  }
  return `https://${normalizeHost(hostOrUrl)}/board/${id}`;
}

export type OnBoardGovSelection = 'elected' | 'appointed' | 'unknown';

const EXPLICIT_ELECTED_RE =
  /^(?:elected(?:\s+official|\s+by\s+(?:the\s+)?(?:voters|residents|public|people|electors|district|ward|town|city|county))?|voters|general\s+election|municipal\s+election|town\s+election|election)\b/iu;

const EXPLICIT_APPOINTED_RE =
  /\b(?:appointed|mayor|council|selectmen|select\s?board|board\s+of\s+select|governor|manager|administrator|commissioners?|supervisors?|trustees?|aldermen|state|legislature|judge|court|chair(?:man|woman|person)?|committee|department|staff|ex[- ]?officio|clerk|president)\b/iu;

/**
 * Classifies an OnBoardGOV `Appointed By` / selection cell.
 * Uses a whole-word start match for `Elected` so appointing authorities like "Board of Selectmen"
 * are classified as `appointed`, never `elected`.
 */
export function classifyOnBoardGovSelection(raw: string | null | undefined): OnBoardGovSelection {
  const text = words(raw ?? '');
  if (text === '') return 'unknown';
  if (EXPLICIT_ELECTED_RE.test(text)) return 'elected';
  if (EXPLICIT_APPOINTED_RE.test(text)) return 'appointed';
  return 'unknown';
}

export type OnBoardGovParseOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly unit: DirectoryUnit;
  readonly boardName?: string | undefined;
  readonly includeFutureSeats?: boolean | undefined;
};

export type OnBoardGovBoardLink = {
  readonly id: string;
  readonly name: string;
  readonly url: string;
};

export type OnBoardGovBoardResult = {
  readonly boardName: string | null;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedAppointed: number;
  readonly skippedExpired: number;
  readonly skippedFuture: number;
  readonly skippedStaff: number;
  readonly skippedVacant: number;
  readonly unread: readonly string[];
};

export type OnBoardGovIndexResult = {
  readonly boardLinks: readonly OnBoardGovBoardLink[];
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedAppointed: number;
  readonly skippedExpired: number;
  readonly skippedFuture: number;
  readonly skippedStaff: number;
  readonly skippedVacant: number;
  readonly unread: readonly string[];
};

type ColumnMap = {
  readonly name: number;
  readonly board: number;
  readonly title: number;
  readonly party: number;
  readonly appointedBy: number;
  readonly seat: number;
  readonly status: number;
  readonly term: number;
  readonly start: number;
  readonly end: number;
};

const CONTACT_HEADER_RE = /\b(?:e-?mail|phone|tel(?:ephone)?|fax|address|contact|mobile|cell)\b/iu;
const PAST_SECTION_RE = /\b(?:past|former|expired|historical|previous|archived)\s+members?\b/iu;
const ACTUAL_END_HEADER_RE = /\bactual\s+end\b/iu;

const INACTIVE_STATUS_RE =
  /\b(?:inactive|past|former|resigned|removed|deceased|vacant|terminated|ended|pending)\b/iu;

const VACANT_NAME_RE =
  /^(?:vacant|vacancy|open|open\s+seat|unfilled|tbd|tba|to\s+be\s+(?:filled|elected|determined)|none|n\/a)$/iu;

const STAFF_OR_NON_VOTING_RE =
  /\b(?:staff\s+liaison|city\s+staff|town\s+staff|county\s+staff|(?:deputy|assistant|board|committee)\s+clerk|clerk\s+to\s+(?:the\s+)?board|city\s+manager|town\s+manager|county\s+manager|administrator|attorney|counsel|solicitor|recording\s+secretary|assistant|aide|liaison|ex[- ]?officio|non[- ]?voting|alternate|student|youth|intern|executive\s+director)\b/iu;

const INHERITED_SEAT_NOTE_RE = /\s*This\s+seat\s+is\s+inherited\s+by\b[\s\S]*$/iu;

const HONORIFIC_RE = /^(?:Hon\.?|Honorable|Dr\.?|Rev\.?|Prof\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|CPA|MBA|MPA|PE))+$/iu;

const LEADERSHIP_ROLE_RE =
  /^(?:mayor|vice\s+mayor|deputy\s+mayor|mayor\s+pro\s+tem(?:pore)?|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|co-?chair|president|vice\s+president|moderator|assistant\s+moderator|secretary|treasurer)$/iu;

const TERM_RANGE_SPLIT_RE = /\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b)\s*/iu;

function mapColumns(headers: readonly string[]): ColumnMap | null {
  const find = (re: RegExp): number =>
    headers.findIndex((h) => !CONTACT_HEADER_RE.test(h) && re.test(h));

  const name = find(/^(?:member\s+)?name$|^member$|^official$/iu);
  if (name === -1) return null;

  return {
    name,
    board: find(/^board(?:\s*\/\s*commission)?$|^commission$|^committee$|^body$/iu),
    title: find(/^(?:title|position|role|office)$/iu),
    party: find(/^party(?:\s+affiliation)?$/iu),
    appointedBy: find(
      /^(?:appointed\s+by|appointing\s+authority|selection(?:\s+method)?|elected\s*\/\s*appointed)$/iu,
    ),
    seat: find(/^(?:seat(?:\s+name)?|district|ward|precinct|place|position\s+name|slot)$/iu),
    status: find(/^status$/iu),
    term: find(/^(?:calculated\s+term|term(?:\s+dates?)?|current\s+term)$/iu),
    start: find(/^(?:start(?:\s+date)?|term\s+start|from|begin(?:s|ning)?)$/iu),
    end: find(/^(?:end(?:\s+date)?|term\s+end|expir(?:es|ation)(?:\s+date)?|to)$/iu),
  };
}

function parseTermColumns(
  termText: string,
  startText: string,
  endText: string,
): { readonly termStart: string | null; readonly termEnd: string | null } {
  let termStart = startText !== '' ? writtenDate(startText) : null;
  let termEnd = endText !== '' ? writtenDate(endText) : null;

  if (termText !== '' && (termStart === null || termEnd === null)) {
    const parsed = termFromText(termText);
    if (parsed !== null) {
      termStart = termStart ?? parsed.start;
      termEnd = termEnd ?? parsed.end;
    } else {
      const parts = termText.split(TERM_RANGE_SPLIT_RE).map(words).filter(Boolean);
      if (parts.length === 2) {
        const s = writtenDate(parts[0] ?? '');
        const e = writtenDate(parts[1] ?? '');
        if (s !== null) termStart = termStart ?? s;
        if (e !== null) termEnd = termEnd ?? e;
      } else if (parts.length === 1) {
        const single = writtenDate(parts[0] ?? '');
        if (single !== null) termEnd = termEnd ?? single;
      }
    }
  }

  if (termStart !== null && termEnd !== null) {
    const len = Math.min(termStart.length, termEnd.length);
    if (termStart.slice(0, len) > termEnd.slice(0, len)) {
      return { termStart: null, termEnd: null };
    }
  }
  return { termStart, termEnd };
}

function isBeforeDate(value: string | null, reference: string): boolean {
  if (value === null) return false;
  if (/^\d{4}$/.test(value)) return Number(value) < Number(reference.slice(0, 4));
  const len = Math.min(value.length, reference.length);
  return value.slice(0, len) < reference.slice(0, len);
}

function isAfterDate(value: string | null, reference: string): boolean {
  if (value === null) return false;
  if (/^\d{4}$/.test(value)) return Number(value) > Number(reference.slice(0, 4));
  const len = Math.min(value.length, reference.length);
  return value.slice(0, len) > reference.slice(0, len);
}

function parseCleanName(rawName: string): HolderName | null {
  let cleaned = words(rawName.replace(INHERITED_SEAT_NOTE_RE, ''))
    .replace(HONORIFIC_RE, '')
    .replace(CREDENTIAL_RE, '')
    .trim();
  if (cleaned === '' || VACANT_NAME_RE.test(cleaned)) return null;

  const commaParts = cleaned.split(',').map(words);
  if (
    commaParts.length === 2 &&
    commaParts[0] !== undefined &&
    commaParts[1] !== undefined &&
    !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(commaParts[1])
  ) {
    cleaned = `${commaParts[1]} ${commaParts[0]}`;
  }

  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (hasUnsafeComma(cleaned, parsed)) return null;
  return parsed;
}

function isPastMembersTable($: CheerioAPI, table: Parameters<CheerioAPI>[0]): boolean {
  const $table = $(table);
  const caption = words($table.find('caption').first().text());
  if (PAST_SECTION_RE.test(caption)) return true;
  const idAndClass = `${$table.attr('id') ?? ''} ${$table.attr('class') ?? ''}`;
  if (/\b(?:past|former|expired|history)\b/iu.test(idAndClass)) return true;

  const headerCells = $table
    .find('th')
    .toArray()
    .map((cell) => words($(cell).text()));
  if (headerCells.some((h) => ACTUAL_END_HEADER_RE.test(h))) return true;

  const headerRow =
    $table.find('thead tr').first().length > 0
      ? $table.find('thead tr').first()
      : $table.find('tr').first();
  const headers = headerRow
    .children('th, td')
    .toArray()
    .map((cell) => words($(cell).text()));
  if (headers.some((h) => ACTUAL_END_HEADER_RE.test(h))) return true;

  const prevHeading = $table
    .prevAll('h1, h2, h3, h4, h5, h6, .section-title, .card-header')
    .first();
  if (prevHeading.length > 0 && PAST_SECTION_RE.test(words(prevHeading.text()))) return true;

  const parentHeading = $table
    .parent()
    .children('h1, h2, h3, h4, h5, h6, .section-title, .card-header')
    .first();
  if (parentHeading.length > 0 && PAST_SECTION_RE.test(words(parentHeading.text()))) return true;

  return false;
}

function extractRowsFromTables(
  $: CheerioAPI,
  opts: OnBoardGovParseOptions,
  fallbackBoardName: string | null,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedAppointed: number;
  readonly skippedExpired: number;
  readonly skippedFuture: number;
  readonly skippedStaff: number;
  readonly skippedVacant: number;
  readonly unread: readonly string[];
} {
  const tenant = (() => {
    try {
      return new URL(opts.sourceUrl).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();

  type CandidateRow = {
    readonly row: DirectoryRow;
    readonly boardKey: string;
    readonly seatSlot: string;
    readonly hasExplicitSeat: boolean;
    readonly holderKey: string;
    readonly termStart: string | null;
    readonly termEnd: string | null;
  };
  const candidates: CandidateRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let droppedContact = 0;
  let skippedAppointed = 0;
  let skippedExpired = 0;
  let skippedFuture = 0;
  let skippedStaff = 0;
  let skippedVacant = 0;

  for (const table of $('table').toArray()) {
    if (isPastMembersTable($, table)) continue;

    const $table = $(table);
    const headerRow =
      $table.find('thead tr').first().length > 0
        ? $table.find('thead tr').first()
        : $table.find('tr').first();
    const headers = headerRow
      .children('th, td')
      .toArray()
      .map((cell) => words($(cell).text()));
    const cols = mapColumns(headers);
    if (cols === null) continue;

    const bodyRows =
      $table.find('tbody tr').length > 0
        ? $table.find('tbody tr').toArray()
        : $table.find('tr').toArray().slice(1);

    for (const tr of bodyRows) {
      const cells = $(tr)
        .children('td, th')
        .toArray()
        .map((cell) => words($(cell).text()));
      if (cells.length === 0 || cells.every((c) => c === '')) continue;

      const cell = (idx: number): string => (idx >= 0 ? (cells[idx] ?? '') : '');

      const rawName = cell(cols.name);
      const rawBoard = cell(cols.board) || fallbackBoardName || '';
      const rawTitle = cell(cols.title);
      const rawParty = cell(cols.party);
      const rawAppointedBy = cell(cols.appointedBy);
      const rawSeat = cell(cols.seat);
      const rawStatus = cell(cols.status);
      const rawTerm = cell(cols.term);
      const rawStart = cell(cols.start);
      const rawEnd = cell(cols.end);

      // Strict elected gate: NEVER return appointed or unverified rows as elected.
      const selection = classifyOnBoardGovSelection(rawAppointedBy);
      if (selection !== 'elected') {
        skippedAppointed += 1;
        continue;
      }

      if (rawStatus !== '' && INACTIVE_STATUS_RE.test(rawStatus)) {
        skippedExpired += 1;
        continue;
      }

      if (
        STAFF_OR_NON_VOTING_RE.test(rawTitle) ||
        STAFF_OR_NON_VOTING_RE.test(rawSeat) ||
        /\balternates?\b/iu.test(rawBoard)
      ) {
        skippedStaff += 1;
        continue;
      }

      const { termStart, termEnd } = parseTermColumns(rawTerm, rawStart, rawEnd);
      if (isBeforeDate(termEnd, opts.readOn)) {
        skippedExpired += 1;
        continue;
      }
      if (!opts.includeFutureSeats && isAfterDate(termStart, opts.readOn)) {
        skippedFuture += 1;
        continue;
      }

      const strippedName = words(rawName.replace(INHERITED_SEAT_NOTE_RE, ''));
      if (strippedName === '' || VACANT_NAME_RE.test(strippedName)) {
        skippedVacant += 1;
        continue;
      }

      if (
        looksPersonal(strippedName) ||
        looksPersonal(rawTitle) ||
        looksPersonal(rawSeat) ||
        looksPersonal(rawBoard)
      ) {
        droppedContact += 1;
        continue;
      }

      const holder = parseCleanName(strippedName);
      if (holder === null) {
        unread.push(`${rawBoard || 'Board'} | ${rawName}`);
        continue;
      }

      const boardName = rawBoard !== '' ? rawBoard : null;
      const isMayorSeat =
        /^mayor$/iu.test(rawSeat) || (/^mayor$/iu.test(rawTitle) && rawSeat === '');
      const isFirstSelectman =
        /^first\s+select(?:man|woman|person)$/iu.test(rawTitle) ||
        /^first\s+select(?:man|woman|person)$/iu.test(rawSeat);
      const isTownMeeting =
        boardName !== null && /\b(?:representative\s+)?town\s+meeting\b/iu.test(boardName);
      const individualOfficeMatch =
        /^(?:(?:town|city|borough)\s+clerk|tax\s+collector|collector\s+of\s+revenue|(?:town|city|borough)\s+treasurer|treasurer|registrar\s+of\s+voters|constable|town\s+moderator|moderator)$/iu.exec(
          rawTitle,
        ) ??
        /^(?:(?:town|city|borough)\s+clerk|tax\s+collector|collector\s+of\s+revenue|(?:town|city|borough)\s+treasurer|treasurer|registrar\s+of\s+voters|constable|town\s+moderator|moderator)$/iu.exec(
          rawSeat,
        );
      const rawSeatClean =
        rawSeat !== '' &&
        !/^mayor$/iu.test(rawSeat) &&
        !/^first\s+select(?:man|woman|person)$/iu.test(rawSeat)
          ? rawSeat
          : null;
      const precinctMatch =
        isTownMeeting && rawSeatClean !== null
          ? /^(?:precinct|pct\.?)\s*([a-z0-9]+)\b/iu.exec(rawSeatClean)
          : null;
      const seat =
        precinctMatch?.[1] !== undefined
          ? `Precinct ${precinctMatch[1].toUpperCase()}`
          : rawSeatClean;
      const role =
        rawTitle !== '' && LEADERSHIP_ROLE_RE.test(rawTitle) && !isMayorSeat ? rawTitle : null;
      const party = rawParty !== '' && !looksPersonal(rawParty) ? rawParty : null;

      let officeTitle: string | null;
      if (isMayorSeat) {
        officeTitle = 'Mayor';
      } else if (isTownMeeting) {
        officeTitle = 'Representative Town Meeting Member';
      } else if (isFirstSelectman) {
        officeTitle = 'First Selectman';
      } else if (individualOfficeMatch !== null) {
        officeTitle = individualOfficeMatch[0];
      } else if (boardName !== null && /^board\s+of\s+selectm[ae]n$/iu.test(boardName)) {
        officeTitle = 'Selectman';
      } else if (boardName !== null) {
        officeTitle = /\bmember$/iu.test(boardName) ? boardName : `${boardName} Member`;
      } else {
        officeTitle = null;
      }

      const boardKey = (boardName ?? '').toLowerCase();
      const seatSlot = isMayorSeat
        ? 'mayor'
        : isFirstSelectman
          ? 'first-selectman'
          : (seat ?? '').toLowerCase();
      const dedupKey = [
        tenant,
        boardKey,
        seatSlot,
        (role ?? '').toLowerCase(),
        holder.full.toLowerCase(),
        termStart ?? '',
        termEnd ?? '',
      ].join('|');
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const quoteParts = [
        boardName,
        holder.full,
        rawTitle || null,
        rawSeat || null,
        rawAppointedBy,
      ].filter((part): part is string => part !== null && part !== '');

      const isCtSchoolBoard =
        opts.unit.state === 'CT' &&
        boardName !== null &&
        /^board\s+of\s+education$/iu.test(boardName);
      const rowUnit: DirectoryUnit = isCtSchoolBoard
        ? {
            state: 'CT',
            name: `${opts.unit.name.replace(/\s+(?:town|city|borough)$/iu, '').trim()} School District`,
            kind: 'school_district',
            county: opts.unit.county,
          }
        : opts.unit;

      candidates.push({
        row: directoryRow({
          directory: ONBOARDGOV_KEY,
          unit: rowUnit,
          officeTitle,
          bodyName: isMayorSeat || isFirstSelectman ? null : boardName,
          seat,
          holder,
          role,
          party,
          termStart,
          termEnd,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: quoteParts.join(' | '),
          readOn: opts.readOn,
        }),
        boardKey,
        seatSlot,
        hasExplicitSeat: seat !== null || isMayorSeat || isFirstSelectman,
        holderKey: holder.full.toLowerCase(),
        termStart,
        termEnd,
      });
    }
  }

  // Deterministic same-day renewal/handover resolution independent of HTML row order:
  // when an outgoing term ends ON `readOn` (`termEnd === readOn`) and an incoming term begins ON
  // `readOn` (`termStart === readOn`, extending past `readOn`) for the same member on the same
  // board/seat — or for the same explicit seat slot — keep the incoming term active and mark the
  // outgoing term ended regardless of which row came first in the HTML table.
  const incomingSamePersonKeys = new Set<string>();
  const incomingExplicitSeatKeys = new Set<string>();
  for (const item of candidates) {
    if (item.termStart === opts.readOn && (item.termEnd === null || item.termEnd > opts.readOn)) {
      incomingSamePersonKeys.add(`${tenant}|${item.boardKey}|${item.seatSlot}|${item.holderKey}`);
      if (item.hasExplicitSeat) {
        incomingExplicitSeatKeys.add(`${tenant}|${item.boardKey}|${item.seatSlot}`);
      }
    }
  }

  const rawRows: DirectoryRow[] = [];
  for (const item of candidates) {
    const isOutgoingOnReadOn =
      item.termEnd === opts.readOn && (item.termStart === null || item.termStart < opts.readOn);
    if (isOutgoingOnReadOn) {
      const personKey = `${tenant}|${item.boardKey}|${item.seatSlot}|${item.holderKey}`;
      const seatKey = `${tenant}|${item.boardKey}|${item.seatSlot}`;
      if (
        incomingSamePersonKeys.has(personKey) ||
        (item.hasExplicitSeat && incomingExplicitSeatKeys.has(seatKey))
      ) {
        skippedExpired += 1;
        continue;
      }
    }
    rawRows.push(item.row);
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: droppedContact + cleaned.droppedContact,
    skippedAppointed,
    skippedExpired,
    skippedFuture,
    skippedStaff,
    skippedVacant,
    unread,
  };
}

/**
 * Parses an OnBoardGOV `/board/<id>` detail page.
 * Returns only active, explicitly elected board members with seat labels and ISO term dates.
 */
export function parseOnBoardGovBoardHtml(
  html: string,
  opts: OnBoardGovParseOptions,
): OnBoardGovBoardResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    throw new Error(`Invalid readOn date: ${opts.readOn}`);
  }
  const $ = load(html);
  $('script, style, noscript, a[href^="mailto:"], a[href^="tel:"], a[href^="sms:"]').remove();

  const headingBoard = words(
    $('.board-title, h1, h2')
      .first()
      .text()
      .replace(/\s*[-|–—]\s*OnBoardGOV.*$/iu, ''),
  );
  const boardName = opts.boardName ?? (headingBoard !== '' ? headingBoard : null);
  const parsed = extractRowsFromTables($, opts, boardName);
  return { boardName, ...parsed };
}

/**
 * Parses an OnBoardGOV `/board-members/` index page.
 * Extracts `/board/<id>` links for per-board detail fetches and any inline rows that carry an
 * explicit `Appointed By` elected designation.
 */
export function parseOnBoardGovMembersHtml(
  html: string,
  opts: OnBoardGovParseOptions,
): OnBoardGovIndexResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    throw new Error(`Invalid readOn date: ${opts.readOn}`);
  }
  const $ = load(html);
  $('script, style, noscript, a[href^="mailto:"], a[href^="tel:"], a[href^="sms:"]').remove();

  const linksById = new Map<string, OnBoardGovBoardLink>();
  for (const anchor of $('a[href]').toArray()) {
    const href = $(anchor).attr('href')?.trim() ?? '';
    if (href === '') continue;
    let resolved: URL;
    try {
      resolved = new URL(href, opts.sourceUrl);
    } catch {
      continue;
    }
    const match = /^\/board\/([a-z0-9_-]{1,32})\/?$/i.exec(resolved.pathname);
    if (match === null) continue;
    const id = match[1] ?? '';
    if (id === '' || linksById.has(id)) continue;
    const name = words($(anchor).text());
    if (name === '' || looksPersonal(name)) continue;
    linksById.set(id, { id, name, url: resolved.href });
  }

  const parsed = extractRowsFromTables($, opts, opts.boardName ?? null);
  return {
    boardLinks: [...linksById.values()],
    ...parsed,
  };
}

/** Fetches and parses a single OnBoardGOV board detail page (`/board/<id>`). */
export async function readOnBoardGovBoard(
  ctx: RunContext,
  opts: {
    readonly host: string;
    readonly boardId: string;
    readonly unit: DirectoryUnit;
    readonly boardName?: string;
    readonly includeFutureSeats?: boolean;
  },
): Promise<DirectoryRead> {
  const url = onboardgovBoardUrl(opts.host, opts.boardId);
  const page = await fetchBody(ctx, url, {
    class: 'crawl',
    maxBytes: MAX_BYTES,
    state: opts.unit.state,
  });
  if (page.kind !== 'ok') return readFailure(ONBOARDGOV_KEY, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseOnBoardGovBoardHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
    unit: opts.unit,
    boardName: opts.boardName,
    includeFutureSeats: opts.includeFutureSeats,
  });

  if (parsed.rows.length === 0) {
    return { kind: 'format', directory: ONBOARDGOV_KEY, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory: ONBOARDGOV_KEY,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

/**
 * Fetches an OnBoardGOV tenant's `/board-members/` index and follows discovered `/board/<id>`
 * detail pages (up to `maxBoards`) to collect explicitly elected board members.
 */
export async function readOnBoardGovTenant(
  ctx: RunContext,
  opts: {
    readonly host: string;
    readonly unit: DirectoryUnit;
    readonly maxBoards?: number;
    readonly includeFutureSeats?: boolean;
  },
): Promise<DirectoryRead> {
  const indexUrl = onboardgovMembersUrl(opts.host);
  const indexPage = await fetchBody(ctx, indexUrl, {
    class: 'crawl',
    maxBytes: MAX_BYTES,
    state: opts.unit.state,
  });
  if (indexPage.kind !== 'ok') return readFailure(ONBOARDGOV_KEY, indexPage);

  const indexHtml = Buffer.from(indexPage.bytes).toString('utf8');
  const indexParsed = parseOnBoardGovMembersHtml(indexHtml, {
    sourceUrl: indexPage.finalUrl,
    readOn: ctx.today,
    unit: opts.unit,
    includeFutureSeats: opts.includeFutureSeats,
  });

  const allRows: DirectoryRow[] = [...indexParsed.rows];
  const unreadLines: string[] = [...indexParsed.unread];
  const refused: string[] = [];
  const failed: string[] = [];
  let droppedContact = indexParsed.droppedContact;
  let documents = 1;

  const limit = opts.maxBoards ?? 100;
  for (const link of indexParsed.boardLinks.slice(0, limit)) {
    const boardPage = await fetchBody(ctx, link.url, {
      class: 'crawl',
      maxBytes: MAX_BYTES,
      state: opts.unit.state,
    });
    if (boardPage.kind !== 'ok') {
      if (boardPage.kind === 'refused') refused.push(link.url);
      else if (boardPage.kind === 'fetch_error') failed.push(link.url);
      else break;
      continue;
    }
    documents += 1;
    const boardHtml = Buffer.from(boardPage.bytes).toString('utf8');
    const boardParsed = parseOnBoardGovBoardHtml(boardHtml, {
      sourceUrl: boardPage.finalUrl,
      readOn: ctx.today,
      unit: opts.unit,
      boardName: link.name,
      includeFutureSeats: opts.includeFutureSeats,
    });
    allRows.push(...boardParsed.rows);
    unreadLines.push(...boardParsed.unread);
    droppedContact += boardParsed.droppedContact;
  }

  // Deduplicate across index + board detail pages.
  const seen = new Set<string>();
  const deduped: DirectoryRow[] = [];
  for (const row of allRows) {
    const key = [
      (row.officeTitle ?? '').toLowerCase(),
      (row.bodyName ?? '').toLowerCase(),
      (row.seat ?? '').toLowerCase(),
      (row.holder?.full ?? '').toLowerCase(),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }

  return {
    kind: 'ok',
    directory: ONBOARDGOV_KEY,
    rows: deduped,
    counts: countsOf(deduped, documents, droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}

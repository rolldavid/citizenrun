// Mississippi Municipal League town pages reader (`www.mmlonline.com/members/municipalities/<Town>`).
//
// Streams the index and per-municipality HTML pages strictly in memory (`transientStream: true`) so
// phone numbers, email addresses, street/mailing addresses, and appointed staff contacts are never
// cached or persisted. Reads only elected governing officials (Mayor, Vice Mayor / Mayor Pro Tem,
// Aldermen, Council Members, Commissioners, Selectmen) from the Government Contacts table
// (`ContactsTable`), drops municipal clerks, police chiefs, and all non-elected staff, and holds any
// town page whose printed `Next Election` date is in the past.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  selectRotatingSlice,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ms-mml-town-pages'] as const;

export const MS_MML_INDEX_URL = 'https://www.mmlonline.com/members/municipalities/';
export const MS_MML_MEMBERS_URL = 'https://www.mmlonline.com/members/';
export const MS_MML_SEED_TOWN_URL = 'https://www.mmlonline.com/members/municipalities/Amory';

/** Minimum distinct municipalities expected to yield a mayor on a full directory crawl. */
export const MS_MML_MIN_MAYOR_ALARM = 280;

/** Maximum council/aldermen seats accepted on one page (matches bodies.ts stand-in ceiling). */
export const MS_MML_MAX_BOARD_SEATS = 45;

/** Default failure/under-populated page ratio that triggers a health alarm (> 5%). */
export const MS_MML_PAGE_ALARM_RATIO = 0.05;

/** Default nightly rotating slice of Mississippi Municipal League town pages. */
export const DEFAULT_MS_MML_MAX_PAGES = 60;

export const MS_MML_TOWN_PAGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MS',
  name: 'Mississippi Municipal League Municipal Directory',
  publisher: 'Mississippi Municipal League',
  url: MS_MML_INDEX_URL,
  hosts: ['www.mmlonline.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'selection',
    'electionMonth',
    'electionYears',
  ],
  notes:
    'Streams Mississippi Municipal League town pages strictly in memory (`transientStream: true`), reading only elected Mayor and governing board members from the Government Contacts table while holding pages whose Next Election date is in the past and discarding clerks, police, appointed staff, and all contact details.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|pending|none|tbd|open|resigned|deceased|former|n\/a)\b/iu;

const NON_ELECTED_TITLE_RE =
  /\b(?:clerk|treasurer|attorney|lawyer|counsel|prosecutor|administrator|manager|cao|cfo|chief|police|marshal|fire\s+chief|superintendent|director|engineer|planner|inspector|code\s+enforcement|building\s+official|judge|magistrate|recorder|secretary|finance|revenue|tax\s+collector|public\s+works|utilities|water|sewer|parks|recreation|human\s+resources|economic\s+development|main\s+street|librarian|coordinator|assistant|deputy|staff|receptionist|court|senator|representative|legislator)\b/iu;

const SEAT_RE = /\b((?:Ward|District|Place|Position|Seat|Post)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

const MONTH_MAP: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Converts a Mississippi municipality name into its MML URL path segment:
 * strips leading `City of`/`Town of`/`Village of` and trailing Census LSAD suffixes
 * (` city`, ` town`, ` village`), removes dots and apostrophes, and replaces whitespace with
 * hyphens.
 */
export function mmlMunicipalitySlug(rawName: string): string {
  return words(rawName)
    .replace(/^(?:City|Town|Village)\s+of\s+/iu, '')
    .replace(/,\s*(?:MS|Mississippi)$/iu, '')
    .replace(/\s+(?:city|town|village)$/u, '')
    .replace(/[.''’`]/gu, '')
    .replace(/\s+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-|-$/gu, '');
}

/** Builds the canonical MML town page URL for a Mississippi municipality name. */
export function mmlMunicipalityUrl(rawName: string): string {
  return `${MS_MML_INDEX_URL}${encodeURIComponent(mmlMunicipalitySlug(rawName))}`;
}

/**
 * Extracts sorted unique MML municipality profile URLs from a town page's `<select>` switcher
 * when the main `/members/municipalities/` index page fails.
 */
export function extractMmlSelectMunicipalityUrls(html: string): readonly string[] {
  const $ = load(html);
  const urls = new Set<string>();
  for (const selectEl of $('select').toArray()) {
    const $select = $(selectEl);
    const options = $select.find('option').toArray();
    const attrHint = `${$select.attr('id') ?? ''} ${$select.attr('name') ?? ''} ${$select.attr('aria-label') ?? ''}`;
    const firstText = options[0] ? words($(options[0]).text()) : '';
    const isTownSelect =
      options.length >= 20 ||
      /(?:municipalit|city|cities|town|member)/iu.test(`${attrHint} ${firstText}`);
    if (!isTownSelect) continue;
    for (const opt of options) {
      const val = ($(opt).attr('value') ?? '').trim();
      const label = words($(opt).text());
      const candidate = label !== '' ? label : val;
      if (
        candidate === '' ||
        /^(?:select|choose|all\s+municipalit|--)/iu.test(candidate) ||
        /^(?:select|choose|--|0|-1)$/iu.test(val)
      ) {
        continue;
      }
      if (/^https?:\/\/|^\/members\/municipalities\//iu.test(val)) {
        try {
          const resolved = new URL(val, MS_MML_INDEX_URL);
          if (resolved.hostname.toLowerCase() === 'www.mmlonline.com') {
            const match = /^\/members\/municipalities\/([^/?#]+)\/?$/iu.exec(resolved.pathname);
            const slug = match?.[1];
            if (
              slug !== undefined &&
              slug !== '' &&
              !/^(?:index|default)(?:\.aspx|\.html)?$/iu.test(slug)
            ) {
              urls.add(`https://www.mmlonline.com/members/municipalities/${slug}`);
              continue;
            }
          }
        } catch {
          // fall through to slug builder
        }
      }
      const slug = mmlMunicipalitySlug(candidate);
      if (slug !== '') {
        urls.add(`${MS_MML_INDEX_URL}${encodeURIComponent(slug)}`);
      }
    }
  }
  return [...urls].sort(byteOrder);
}

/** Builds sorted unique MML town page URLs from Mississippi city jurisdictions. */
export function buildMmlUrlsFromUnits(
  units: readonly Pick<BJurisdiction, 'state' | 'kind' | 'name'>[],
): readonly string[] {
  const urls = new Set<string>();
  for (const unit of units) {
    if (unit.state !== 'MS' || unit.kind !== 'city') continue;
    const slug = mmlMunicipalitySlug(unit.name);
    if (slug === '') continue;
    urls.add(`${MS_MML_INDEX_URL}${encodeURIComponent(slug)}`);
  }
  return [...urls].sort(byteOrder);
}

/** Extracts sorted unique MML municipality profile URLs from an index HTML page. */
export function extractMmlMunicipalityUrls(html: string): readonly string[] {
  const $ = load(html);
  const urls = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '') continue;
    let resolved: URL;
    try {
      resolved = new URL(href, MS_MML_INDEX_URL);
    } catch {
      continue;
    }
    if (resolved.hostname.toLowerCase() !== 'www.mmlonline.com') continue;
    const match = /^\/members\/municipalities\/([^/?#]+)\/?$/iu.exec(resolved.pathname);
    const slug = match?.[1];
    if (slug === undefined || slug === '' || /^(?:index|default)(?:\.aspx|\.html)?$/iu.test(slug)) {
      continue;
    }
    urls.add(`https://www.mmlonline.com/members/municipalities/${slug}`);
  }
  return [...urls].sort(byteOrder);
}

export type MmlNextElectionDate = {
  readonly raw: string;
  readonly year: number;
  readonly month: number;
  readonly day: number | null;
  /** `YYYY-MM-DD` when a day is printed, otherwise `YYYY-MM`. */
  readonly iso: string;
};

/** Parses a printed Next Election date (`MM/YYYY`, `MM/DD/YYYY`, `Month YYYY`, `Month DD, YYYY`, or `YYYY-MM-DD`). */
export function parseMmlNextElectionDate(raw: string): MmlNextElectionDate | null {
  const cleaned = words(raw).replace(/^[:\s-]+/u, '');
  if (cleaned === '') return null;

  const isoFull = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(cleaned);
  if (isoFull !== null) {
    const year = Number(isoFull[1]);
    const month = Number(isoFull[2]);
    const day = Number(isoFull[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return {
        raw: cleaned,
        year,
        month,
        day,
        iso: `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
    return null;
  }

  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(cleaned);
  if (mdy !== null) {
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return {
        raw: cleaned,
        year,
        month,
        day,
        iso: `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
    return null;
  }

  const my = /^(\d{1,2})\/(\d{4})$/u.exec(cleaned);
  if (my !== null) {
    const month = Number(my[1]);
    const year = Number(my[2]);
    if (month >= 1 && month <= 12 && year >= 2000 && year <= 2100) {
      return {
        raw: cleaned,
        year,
        month,
        day: null,
        iso: `${String(year)}-${String(month).padStart(2, '0')}`,
      };
    }
    return null;
  }

  const monthDayYear = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/u.exec(cleaned);
  if (monthDayYear !== null) {
    const month = MONTH_MAP[(monthDayYear[1] ?? '').toLowerCase()];
    const day = Number(monthDayYear[2]);
    const year = Number(monthDayYear[3]);
    if (month !== undefined && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return {
        raw: cleaned,
        year,
        month,
        day,
        iso: `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
    return null;
  }

  const monthYear = /^([A-Za-z]+)\.?\s+(\d{4})$/u.exec(cleaned);
  if (monthYear !== null) {
    const month = MONTH_MAP[(monthYear[1] ?? '').toLowerCase()];
    const year = Number(monthYear[2]);
    if (month !== undefined && year >= 2000 && year <= 2100) {
      return {
        raw: cleaned,
        year,
        month,
        day: null,
        iso: `${String(year)}-${String(month).padStart(2, '0')}`,
      };
    }
    return null;
  }

  return null;
}

/** True when a parsed Next Election date is strictly in the past relative to `readOn` (`YYYY-MM-DD`). */
export function isNextElectionPast(election: MmlNextElectionDate, readOn: string): boolean {
  if (election.day !== null) {
    return election.iso < readOn;
  }
  return election.iso < readOn.slice(0, 7);
}

function extractNextElection($: CheerioAPI): {
  readonly foundLabel: boolean;
  readonly parsed: MmlNextElectionDate | null;
} {
  // Check labeled DOM pairs first (th/td, dt/dd, label/span, strong/span).
  for (const el of $('th, td, dt, label, strong, b, span, div').toArray()) {
    const text = words($(el).text());
    if (/^Next\s+Election(?:\s+Date)?\s*:?$/iu.test(text)) {
      const nextText = words($(el).next().text());
      return { foundLabel: true, parsed: parseMmlNextElectionDate(nextText) };
    }
  }

  // Fallback to inline date immediately following `Next Election:` or `Next Election Date:`.
  const inlineMatch =
    /\bNext\s+Election(?:\s+Date)?\s*:\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\/\d{4}|[A-Za-z]+\.?\s+\d{1,2},?\s+\d{4}|[A-Za-z]+\.?\s+\d{4})\b/iu.exec(
      words($.text()),
    );
  if (inlineMatch !== null) {
    return { foundLabel: true, parsed: parseMmlNextElectionDate(inlineMatch[1] ?? '') };
  }

  return { foundLabel: false, parsed: null };
}

function normalizeMunicipalityName(raw: string): string {
  return words(raw)
    .replace(/^(?:City|Town|Village)\s+of\s+/iu, '')
    .replace(/,\s*(?:MS|Mississippi)$/iu, '')
    .trim();
}

function extractCounty($: CheerioAPI): string | null {
  for (const el of $('th, td, dt, label, strong, b').toArray()) {
    const labelText = words($(el).text());
    if (!/^Count(?:y|ies)\s*:?$/iu.test(labelText)) continue;
    const rawVal = words($(el).next().text());
    if (rawVal === '' || /[,/&]/u.test(rawVal)) return null;
    const cleaned = words(rawVal.replace(/\s+County$/iu, ''));
    if (cleaned !== '' && cleaned.length <= 30 && /^[A-Z][A-Za-z.' -]+$/u.test(cleaned)) {
      return cleaned;
    }
  }
  const m = /\bCounty\s*:\s*([A-Z][A-Za-z.' -]{1,30}?)(?:\s+County)?(?:\s*\||$|\n)/u.exec(
    words($.text()),
  );
  if (m !== null) {
    const cleaned = words((m[1] ?? '').replace(/\s+County$/iu, ''));
    if (cleaned !== '' && !/[,/&]/u.test(cleaned) && !/\d/u.test(cleaned)) {
      return cleaned;
    }
  }
  return null;
}

type ClassifiedMmlRole = {
  readonly kind: 'mayor' | 'board';
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly seat: string | null;
};

function classifyMmlTitle(rawTitle: string): ClassifiedMmlRole | null {
  const title = words(rawTitle);
  if (title === '' || NON_ELECTED_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch !== null ? words(seatMatch[1] ?? '') : null;

  if (/\bVice\s+Mayor\b/iu.test(title)) {
    const isAlderman = /\bAlder/iu.test(title);
    return {
      kind: 'board',
      officeTitle: isAlderman ? 'Alderman' : 'Council Member',
      bodyName: isAlderman ? 'Board of Aldermen' : 'City Council',
      role: 'Vice Mayor',
      seat,
    };
  }
  if (/\bMayor\s+Pro\s+Tem\b/iu.test(title)) {
    const isAlderman = /\bAlder/iu.test(title);
    return {
      kind: 'board',
      officeTitle: isAlderman ? 'Alderman' : 'Council Member',
      bodyName: isAlderman ? 'Board of Aldermen' : 'City Council',
      role: 'Mayor Pro Tem',
      seat,
    };
  }
  if (/\bMayor\b/iu.test(title) && !/\b(?:Acting|Assistant|Deputy)\b/iu.test(title)) {
    return {
      kind: 'mayor',
      officeTitle: 'Mayor',
      bodyName: null,
      role: null,
      seat: null,
    };
  }
  if (/\bAlder(?:man|woman|person|men)\b/iu.test(title)) {
    const role = /\bPro\s+Tem\b/iu.test(title)
      ? 'Mayor Pro Tem'
      : /\bPresident\b/iu.test(title)
        ? 'President'
        : null;
    return {
      kind: 'board',
      officeTitle: 'Alderman',
      bodyName: 'Board of Aldermen',
      role,
      seat,
    };
  }
  if (/\bCouncil\s*President(?:\s+Pro\s+Tem)?\b/iu.test(title)) {
    const role = /\bPro\s+Tem\b/iu.test(title) ? 'Council President Pro Tem' : 'Council President';
    return {
      kind: 'board',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role,
      seat,
    };
  }
  if (
    /\b(?:Council\s*Member|Councilman|Councilwoman|Councilperson|Councilor|Council)\b/iu.test(title)
  ) {
    return {
      kind: 'board',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: null,
      seat,
    };
  }
  if (/\bSelect(?:man|woman|person)\b/iu.test(title)) {
    return {
      kind: 'board',
      officeTitle: 'Selectman',
      bodyName: 'Board of Selectmen',
      role: null,
      seat,
    };
  }
  // Commission-form cities (e.g. Vicksburg: Mayor + 2 Commissioners).
  if (
    /^(?:City\s+)?Commissioner(?:\s+(?:Ward|District|Post|Place|Seat|At[- ]Large)\b.*)?$/iu.test(
      title,
    )
  ) {
    return {
      kind: 'board',
      officeTitle: 'Commissioner',
      bodyName: 'Board of Commissioners',
      role: null,
      seat,
    };
  }
  return null;
}

function findContactsTable($: CheerioAPI) {
  const byClassOrId = $(
    'table.ContactsTable, table[id*="ContactsTable"], table[class*="ContactsTable"]',
  ).first();
  if (byClassOrId.length > 0) return byClassOrId;

  for (const heading of $('h1, h2, h3, h4, h5, caption, div, p, strong').toArray()) {
    if (/^Government\s+Contacts$/iu.test(words($(heading).text()))) {
      const nextTable = $(heading).nextAll('table').first();
      if (nextTable.length > 0) return nextTable;
      const parentTable = $(heading).parent().find('table').first();
      if (parentTable.length > 0) return parentTable;
    }
  }

  // Fallback: first table containing a Mayor row.
  for (const table of $('table').toArray()) {
    if (/\bMayor\b/u.test(words($(table).text()))) {
      return $(table);
    }
  }
  return null;
}

function cleanNameCell(raw: string): string {
  // Strip any embedded emails, phone numbers, or honorific prefixes before parsing.
  const withoutContact = raw
    .replace(/\S+@\S+/gu, ' ')
    .replace(/\b(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/gu, ' ');
  return words(
    withoutContact.replace(
      /^(?:Hon\.?|Honorable|Mayor|Vice\s+Mayor|Alderman|Alderwoman|Councilmember|Council\s+Member|Commissioner|Dr\.?|Mr\.?|Ms\.?|Mrs\.?)\s+/iu,
      '',
    ),
  );
}

export type ParsedMmlTownPage = {
  readonly municipality: string;
  readonly nextElection: MmlNextElectionDate | null;
  readonly heldStale: boolean;
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

/**
 * Parses one Mississippi Municipal League town page (`www.mmlonline.com/members/municipalities/<Town>`).
 *
 * Freshness & privacy invariants:
 * - Holds the entire page (0 rows emitted) whenever its printed `Next Election` date is in the past
 *   relative to `readOn`.
 * - Keeps only elected Mayor and governing board rows (Aldermen, Council Members, Commissioners,
 *   Selectmen, Vice Mayor / Mayor Pro Tem) from the Government Contacts table.
 * - Drops municipal clerks, police chiefs, appointed staff, email addresses, phones, and street
 *   addresses before emitting rows.
 */
export function parseMsMmlTownPageHtml(
  html: string,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly municipalityName?: string;
  },
): ParsedMmlTownPage | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);

  const fromOpt =
    opts.municipalityName !== undefined ? normalizeMunicipalityName(opts.municipalityName) : '';
  const headingText =
    fromOpt !== ''
      ? fromOpt
      : words($('h1, h2, .MunicipalityName, [id*="MunicipalityName"]').first().text()) ||
        words($('title').first().text().split('|')[0] ?? '');
  const municipality = normalizeMunicipalityName(headingText);
  if (municipality === '' || looksPersonal(municipality)) return null;

  const nextElectionInfo = extractNextElection($);
  if (
    nextElectionInfo.parsed !== null &&
    isNextElectionPast(nextElectionInfo.parsed, opts.readOn)
  ) {
    return {
      municipality,
      nextElection: nextElectionInfo.parsed,
      heldStale: true,
      rows: [],
      unread: [`MS ${municipality}: held stale Next Election ${nextElectionInfo.parsed.iso}`],
    };
  }

  const table = findContactsTable($);
  if (table === null || table.length === 0) return null;

  const county = extractCounty($);
  const trs = table.find('tr').toArray();
  if (trs.length === 0) return null;

  // Detect explicit column indexes from header row when present.
  let titleCol: number | null = null;
  let nameCol: number | null = null;
  const firstHeaders = $(trs[0])
    .find('th')
    .toArray()
    .map((th) => words($(th).text()).toLowerCase());
  if (firstHeaders.length >= 2) {
    for (let i = 0; i < firstHeaders.length; i += 1) {
      const h = firstHeaders[i] ?? '';
      if (titleCol === null && /\b(?:title|position|office|role)\b/u.test(h)) titleCol = i;
      if (nameCol === null && /\b(?:name|official|contact)\b/u.test(h)) nameCol = i;
    }
  }

  const mayors = new Map<string, { readonly name: string; readonly row: DirectoryRow }>();
  const board = new Map<string, { readonly name: string; readonly row: DirectoryRow }>();
  const unread: string[] = [];

  for (const tr of trs) {
    const tdEls = $(tr).find('td').toArray();
    if (tdEls.length < 2) continue;

    // Strip mailto links and child contact tags before extracting text so emails never leak.
    const cells = tdEls.map((td) => {
      const clone = $(td).clone();
      clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
      return words(clone.text());
    });

    let rawTitle = '';
    let rawName = '';
    let classified: ClassifiedMmlRole | null = null;

    if (titleCol !== null && nameCol !== null && titleCol !== nameCol) {
      rawTitle = cells[titleCol] ?? '';
      rawName = cells[nameCol] ?? '';
      classified = classifyMmlTitle(rawTitle);
    } else {
      rawTitle = cells[0] ?? '';
      rawName = cells[1] ?? '';
      classified = classifyMmlTitle(rawTitle);
      if (classified === null) {
        classified = classifyMmlTitle(cells[1] ?? '');
        if (classified !== null) {
          rawTitle = cells[1] ?? '';
          rawName = cells[0] ?? '';
        }
      }
    }
    if (classified === null) continue;

    const cleanName = cleanNameCell(rawName);
    if (cleanName === '' || BLOCKED_NAME_RE.test(cleanName)) {
      unread.push(`MS ${municipality}: skipped placeholder ${rawTitle}`);
      continue;
    }

    const holder = holderName(cleanName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      unread.push(`MS ${municipality}: unparsed ${rawTitle} name`);
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const nextElection = nextElectionInfo.parsed;
    const row = directoryRow({
      directory: MS_MML_TOWN_PAGES.key,
      unit: {
        state: 'MS',
        name: municipality,
        kind: 'municipality',
        county,
      },
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      seat: classified.seat,
      holder,
      role: classified.role,
      selection: 'elected',
      electionMonth: nextElection?.month ?? null,
      electionYears: nextElection !== null ? [nextElection.year] : [],
      sourceUrl: opts.sourceUrl,
      quote: words(
        `${municipality} | ${rawTitle} | ${holder.full}${
          nextElection !== null ? ` | Next Election ${nextElection.iso}` : ''
        }`,
      ),
      readOn: opts.readOn,
    });

    if (classified.kind === 'mayor') {
      if (!mayors.has(personId)) mayors.set(personId, { name: holder.full, row });
    } else if (!board.has(personId)) {
      board.set(personId, { name: holder.full, row });
    }
  }

  const out: DirectoryRow[] = [];
  if (mayors.size === 1) {
    for (const m of mayors.values()) out.push(m.row);
  } else if (mayors.size > 1) {
    unread.push(`MS ${municipality}: held multiple mayors (${String(mayors.size)})`);
  }

  if (board.size > 0 && board.size <= MS_MML_MAX_BOARD_SEATS) {
    const sorted = [...board.values()].sort((a, b) => byteOrder(a.name, b.name));
    for (const member of sorted) out.push(member.row);
  } else if (board.size > MS_MML_MAX_BOARD_SEATS) {
    unread.push(`MS ${municipality}: held oversized board (${String(board.size)})`);
  }

  const cleaned = cleanRows(out);
  return {
    municipality,
    nextElection: nextElectionInfo.parsed,
    heldStale: false,
    rows: cleaned.rows,
    unread,
  };
}

type StreamHtmlOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly html: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamHtml(ctx: RunContext, url: string): Promise<StreamHtmlOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'MS',
      maxBytes: MAX_BYTES,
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
  if (res.kind !== 'streamed') {
    if (res.kind === 'error' && res.status === 429) {
      return { kind: 'refused', url, status: 429 };
    }
    return failureOf(url, res);
  }
  if (res.aborted || res.status !== 200) {
    if (res.status === 403 || res.status === 429) {
      return { kind: 'refused', url, status: res.status };
    }
    return { kind: 'fetch_error', url };
  }
  return { kind: 'ok', url: res.finalUrl, html: Buffer.concat(chunks).toString('utf8') };
}

export type MsMmlMergeRow =
  | Pick<DirectoryRow, 'sourceUrl' | 'unit'>
  | { readonly source_url: string; readonly unit_name: string };

function msMmlRowKey(row: MsMmlMergeRow): string {
  const url = 'sourceUrl' in row ? row.sourceUrl : row.source_url;
  const cleaned = url.trim().toLowerCase().replace(/\/+$/u, '');
  if (cleaned !== '') return `url:${cleaned}`;
  const unitName = 'unit' in row ? row.unit.name : row.unit_name;
  return `unit:${words(unitName).toLowerCase()}`;
}

/**
 * Merges freshly fetched Mississippi Municipal League slice rows into previously stored rows:
 * replaces only municipalities updated in `freshRows` and preserves all stored rows for unvisited
 * towns so rotating slices never drop officeholders.
 */
export function mergeMsMmlRows<T extends MsMmlMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedKeys?: ReadonlySet<string>,
): T[] {
  const replaced = new Set<string>(replacedKeys ?? []);
  for (const row of freshRows) {
    replaced.add(msMmlRowKey(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replaced.has(msMmlRowKey(row))) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

export type MsMmlOptions = {
  /** Optional explicit town page URLs (skips index discovery when supplied). */
  readonly urls?: readonly string[];
  /** Optional MS jurisdiction rows used to synthesize MML URLs when the index and switcher fail. */
  readonly units?: readonly Pick<BJurisdiction, 'state' | 'kind' | 'name'>[] | undefined;
  /** Optional seed town page URL probed for the municipality `<select>` list when index fails. */
  readonly seedTownUrl?: string;
  /** Optional cap on town pages fetched for incremental or test runs. */
  readonly maxPages?: number;
  /** When true, selects a deterministic daily rotating slice of `maxPages` (default 60). */
  readonly rotateByDay?: boolean;
  /** Optional previously stored rows to merge with tonight's slice so unvisited towns stay intact. */
  readonly priorRows?: readonly DirectoryRow[];
};

/**
 * Streams the Mississippi Municipal League town directory index and per-municipality pages
 * strictly in memory (`transientStream: true`), returning Mayor and governing-board rows while
 * holding pages with past `Next Election` dates and discarding all contact details and staff.
 *
 * When the directory index returns HTTP 500 or omits town links (but never on 403/429 refusals),
 * falls back cleanly to a seed town page's municipality `<select>` list and/or our own MS city
 * jurisdictions via `mmlMunicipalityUrl`.
 */
export async function readMsMmlTownPages(
  ctx: RunContext,
  options: MsMmlOptions = {},
): Promise<DirectoryRead> {
  const directory = MS_MML_TOWN_PAGES.key;
  let documents = 0;
  let urls: readonly string[] = [];
  const prefetchedPages = new Map<string, string>();

  if (options.urls !== undefined) {
    urls = options.urls;
  } else {
    const indexRes = await streamHtml(ctx, MS_MML_INDEX_URL);
    if (indexRes.kind === 'refused') return readFailure(directory, indexRes);
    if (indexRes.kind === 'deferred') return { kind: 'deferred', directory };
    if (indexRes.kind === 'ok') {
      documents += 1;
      urls = extractMmlMunicipalityUrls(indexRes.html);
    }

    if (urls.length === 0) {
      const membersRes = await streamHtml(ctx, MS_MML_MEMBERS_URL);
      if (membersRes.kind === 'refused') return readFailure(directory, membersRes);
      if (membersRes.kind === 'deferred') return { kind: 'deferred', directory };
      if (membersRes.kind === 'ok') {
        documents += 1;
        urls = extractMmlMunicipalityUrls(membersRes.html);
      }
    }

    if (urls.length === 0) {
      const seedUrl = options.seedTownUrl ?? MS_MML_SEED_TOWN_URL;
      const seedRes = await streamHtml(ctx, seedUrl);
      if (seedRes.kind === 'refused') return readFailure(directory, seedRes);
      if (seedRes.kind === 'deferred') return { kind: 'deferred', directory };
      if (seedRes.kind === 'ok') {
        documents += 1;
        prefetchedPages.set(seedUrl, seedRes.html);
        prefetchedPages.set(seedRes.url, seedRes.html);
        urls = extractMmlSelectMunicipalityUrls(seedRes.html);
      }
    }

    if (urls.length === 0 && options.units !== undefined) {
      urls = buildMmlUrlsFromUnits(options.units);
    }
  }

  if (urls.length === 0) {
    return { kind: 'format', directory, url: MS_MML_INDEX_URL };
  }

  const targetUrls =
    options.rotateByDay === true
      ? selectRotatingSlice(urls, options.maxPages ?? DEFAULT_MS_MML_MAX_PAGES, ctx.today)
      : options.maxPages !== undefined
        ? urls.slice(0, options.maxPages)
        : urls;
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const mayorTowns = new Set<string>();
  let underPopulated = 0;

  for (const url of targetUrls) {
    let html = prefetchedPages.get(url);
    if (html === undefined) {
      const pageRes = await streamHtml(ctx, url);
      if (pageRes.kind === 'refused') {
        refused.push(url);
        break;
      }
      if (pageRes.kind === 'deferred') break;
      if (pageRes.kind === 'fetch_error') {
        failed.push(url);
        continue;
      }
      documents += 1;
      html = pageRes.html;
    }

    const parsed = parseMsMmlTownPageHtml(html, {
      sourceUrl: url,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(url);
      continue;
    }
    if (!parsed.heldStale && parsed.rows.length < 4) {
      underPopulated += 1;
    }
    if (parsed.rows.some((r) => r.officeTitle === 'Mayor')) {
      mayorTowns.add(parsed.municipality.toLowerCase());
    }
    rawRows.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  if (
    targetUrls.length >= 20 &&
    (failed.length + underPopulated) / targetUrls.length > MS_MML_PAGE_ALARM_RATIO
  ) {
    ctx.log.warn('ms_mml.page_health_alarm', {
      total: targetUrls.length,
      failed: failed.length,
      underPopulated,
    });
  }
  if (targetUrls.length >= MS_MML_MIN_MAYOR_ALARM && mayorTowns.size < MS_MML_MIN_MAYOR_ALARM) {
    ctx.log.warn('ms_mml.low_mayor_count', {
      total: targetUrls.length,
      mayors: mayorTowns.size,
    });
  }

  const mergedRows =
    options.priorRows !== undefined && options.priorRows.length > 0
      ? mergeMsMmlRows(options.priorRows, rawRows)
      : rawRows;
  const cleaned = cleanRows(mergedRows);
  if (cleaned.rows.length === 0) {
    return refused.length > 0
      ? { kind: 'refused', directory, url: refused[0] ?? MS_MML_INDEX_URL, status: 403 }
      : { kind: 'format', directory, url: MS_MML_INDEX_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}

// City of Zephyrhills, Florida (`census:124277`) City Council & separately-elected Mayor roster
// reader (`fl-zephyrhills-council`, `CR-37`).
//
// Reads the official City of Zephyrhills City Council page (`https://www.zephyrhills.gov/164/City-Council`):
// - Emits 6 current service rows: 1 distinct separately-elected Mayor + 5 City Council Member seats.
// - Treats Council President and Council Vice President strictly as internal `role` titles on
//   existing council members — NEVER as extra seats.
// - NEVER assigns council seat numbers (Seat 1..5) from HTML card display order — leaves `seat: null`
//   unless explicitly printed on the member entry or matched via an authoritative certified-canvass
//   contest label crosswalk.
// - Rejects stale election pages (a 2025 municipal election page returning HTTP 200 cannot refresh
//   a 2027 election watch).
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-zephyrhills-council'] as const;

export const FL_ZEPHYRHILLS_COUNCIL_URL = 'https://www.zephyrhills.gov/164/City-Council';
export const FL_ZEPHYRHILLS_CENSUS_ID = 'census:124277';
const MAX_HTML_BYTES = 2_000_000;
const SEP = ' … ';

const ZEPHYRHILLS_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'selection',
  'bodySize',
  'bodyPage',
] as const;

export const FL_ZEPHYRHILLS_COUNCIL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'City of Zephyrhills City Council & Mayor Roster',
  publisher: 'City of Zephyrhills',
  url: FL_ZEPHYRHILLS_COUNCIL_URL,
  hosts: ['www.zephyrhills.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-30' },
  fields: [...ZEPHYRHILLS_FIELDS],
  notes:
    'Official City of Zephyrhills City Council roster (census:124277): 5 at-large City Council Member seats plus 1 separately-elected Mayor. Council President and Vice President are recorded strictly as member roles, never extra seats, and seat numbers are never inferred from card display order.',
};

export type ZephyrhillsSeatCrosswalk = Readonly<Record<string, string>>;

export type ParseZephyrhillsOptions = {
  readonly sourceUrl?: string;
  /** Optional authoritative certified-canvass / contest-label seat crosswalk keyed by lowercase full name. */
  readonly certifiedSeatByPerson?: ZephyrhillsSeatCrosswalk;
  /** When refreshing a municipal election watch page, rejects pages whose printed election year is older. */
  readonly expectedElectionYear?: number;
};

const YEAR_RE = /\b(20\d{2})\b/gu;
const EXPLICIT_SEAT_RE = /\bSeat\s+([1-5])\b/iu;

/**
 * Checks whether a Zephyrhills municipal election page actually covers `expectedElectionYear`.
 * A 2025 election page returning HTTP 200 MUST return `false` for a 2027 watch!
 */
export function isZephyrhillsElectionPageFresh(
  html: string,
  expectedElectionYear: number,
): boolean {
  const $ = load(html);
  const text = words($('title, h1, h2, h3, main, body').first().text() + ' ' + $('body').text());
  const years = [...text.matchAll(YEAR_RE)].map((m) => Number(m[1]));
  if (years.length === 0) return false;
  return years.includes(expectedElectionYear);
}

function extractRoleAndOffice(rawTitle: string): {
  readonly isMayor: boolean;
  readonly role: string | null;
  readonly explicitSeat: string | null;
} | null {
  const cleaned = words(rawTitle);
  if (cleaned === '') return null;
  const lower = cleaned.toLowerCase();

  // Separately elected Mayor (exclude "Vice Mayor" / "Mayor Pro Tem" if any ever appeared).
  if (/\bmayor\b/iu.test(lower) && !/\b(?:vice\s+mayor|mayor\s+pro\s+tem)\b/iu.test(lower)) {
    return { isMayor: true, role: null, explicitSeat: null };
  }

  let role: string | null = null;
  if (/\b(?:council\s+)?vice\s+president\b/iu.test(lower)) {
    role = 'Council Vice President';
  } else if (/\b(?:council\s+)?president\b/iu.test(lower)) {
    role = 'Council President';
  }

  const seatMatch = EXPLICIT_SEAT_RE.exec(cleaned);
  const explicitSeat = seatMatch?.[1] ? `Seat ${seatMatch[1]}` : null;

  if (
    role !== null ||
    /\b(?:council\s*member|city\s+council|council\s+seat|seat\s+[1-5])\b/iu.test(lower)
  ) {
    return { isMayor: false, role, explicitSeat };
  }

  return null;
}

type ParsedCard = {
  readonly nameRaw: string;
  readonly titleRaw: string;
  readonly quote: string;
};

function extractCards(html: string): ParsedCard[] {
  const $ = load(html);
  const cards: ParsedCard[] = [];

  const selectors = [
    '.council-member',
    '.official-card',
    '.directory-card',
    '.member-card',
    'article',
    'li',
    'tr',
  ];

  const seenText = new Set<string>();
  for (const selector of selectors) {
    $(selector).each((_, el) => {
      const node = $(el);
      const nameRaw = words(
        node.find('.name, .official-name, h2, h3, h4, strong, td:first-child').first().text(),
      );
      const titleRaw = words(
        node.find('.title, .role, .office, .position, td:nth-child(2), p').first().text(),
      );
      if (nameRaw === '' || titleRaw === '' || nameRaw === titleRaw) return;
      const key = `${nameRaw.toLowerCase()}|${titleRaw.toLowerCase()}`;
      if (seenText.has(key)) return;
      seenText.add(key);
      cards.push({ nameRaw, titleRaw, quote: `${nameRaw} — ${titleRaw}` });
    });
    if (cards.length >= 6) break;
  }

  return cards;
}

/**
 * Pure: parses the Zephyrhills City Council HTML roster (`census:124277`) into up to 6 current
 * service rows (1 separately-elected Mayor + 5 City Council Members).
 * - Council President and Vice President stay `role` titles on council members, never extra seats.
 * - Seat numbers (1–5) are NEVER assigned from HTML display order (`seat: null` unless explicitly
 *   printed or matched from `certifiedSeatByPerson`).
 * - Rejects stale election watch pages whose printed year does not match `expectedElectionYear`.
 */
export function parseFlZephyrhillsCouncilHtml(
  html: string,
  readOn: string,
  options: ParseZephyrhillsOptions = {},
): DirectoryRead {
  const sourceUrl = options.sourceUrl ?? FL_ZEPHYRHILLS_COUNCIL_URL;
  const invalid: DirectoryRead = { kind: 'format', directory: SOURCE_IDS[0], url: sourceUrl };

  if (
    options.expectedElectionYear !== undefined &&
    !isZephyrhillsElectionPageFresh(html, options.expectedElectionYear)
  ) {
    return invalid;
  }

  const cards = extractCards(html);
  if (cards.length === 0) return invalid;

  const byPerson = new Map<string, DirectoryRow>();
  let mayorCount = 0;
  let councilCount = 0;
  let unread = 0;

  for (const card of cards) {
    // Allow either (name, title) or (title, name) cell orientation.
    let roleInfo = extractRoleAndOffice(card.titleRaw);
    let candidateNameRaw = card.nameRaw;
    if (roleInfo === null) {
      roleInfo = extractRoleAndOffice(card.nameRaw);
      candidateNameRaw = card.titleRaw;
    }
    if (roleInfo === null) continue;

    // Strip leading "Mayor " or "Councilmember " prefix if printed inline with the name.
    const strippedName = words(
      candidateNameRaw.replace(
        /^(?:mayor|council\s*member|council\s+president|council\s+vice\s+president)\s+/iu,
        '',
      ),
    );
    const holder = holderName(strippedName);
    if (holder === null) {
      unread += 1;
      continue;
    }

    const personKey = holder.full.toLowerCase();
    // Never create a second seat for the same person (e.g. Council President also listed as Council Member).
    const existing = byPerson.get(personKey);
    if (existing !== undefined) {
      if (existing.role === null && roleInfo.role !== null && !roleInfo.isMayor) {
        byPerson.set(personKey, { ...existing, role: roleInfo.role });
      }
      continue;
    }

    const crosswalkSeat = options.certifiedSeatByPerson?.[personKey] ?? null;
    const seat = roleInfo.isMayor ? null : (roleInfo.explicitSeat ?? crosswalkSeat);

    if (roleInfo.isMayor) mayorCount += 1;
    else councilCount += 1;

    byPerson.set(
      personKey,
      directoryRow({
        directory: SOURCE_IDS[0],
        unit: {
          state: 'FL',
          kind: 'city',
          name: 'Zephyrhills',
          county: 'Pasco County',
        },
        officeTitle: roleInfo.isMayor ? 'Mayor' : 'City Council Member',
        bodyName: roleInfo.isMayor ? 'City of Zephyrhills' : 'Zephyrhills City Council',
        seat,
        holder,
        role: roleInfo.role,
        selection: 'elected',
        bodySize: roleInfo.isMayor ? 1 : 5,
        bodyPage: sourceUrl,
        sourceUrl,
        quote: [FL_ZEPHYRHILLS_CENSUS_ID, card.quote].join(SEP),
        readOn,
        asOf: null,
      }),
    );
  }

  // Enforce charter geometry: at most 1 Mayor and at most 5 Council Members (never extra seats for roles!).
  if (mayorCount > 1 || councilCount > 5 || byPerson.size === 0) {
    return invalid;
  }

  const { rows, droppedContact } = cleanRows([...byPerson.values()]);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory: SOURCE_IDS[0],
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Live reader for the City of Zephyrhills City Council & Mayor page. */
export async function readFlZephyrhillsCouncil(
  ctx: RunContext,
  options: ParseZephyrhillsOptions = {},
): Promise<DirectoryRead> {
  const url = options.sourceUrl ?? FL_ZEPHYRHILLS_COUNCIL_URL;
  const fetched = await fetchBody(ctx, url, {
    class: 'adapter',
    state: 'FL',
    maxBytes: MAX_HTML_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(SOURCE_IDS[0], fetched);
  const html = new TextDecoder('utf-8').decode(fetched.bytes);
  return parseFlZephyrhillsCouncilHtml(html, ctx.today, { ...options, sourceUrl: url });
}

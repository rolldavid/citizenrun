// Sitting elected officials of Cook County, Illinois (County Board President, 17 County Board
// Commissioners, 3 Board of Review Commissioners, Assessor, County Clerk, Clerk of the Circuit
// Court, Sheriff, State's Attorney, and Treasurer) from the official Cook County directory
// (`www.cookcountyil.gov/all-people`).
//
// Reads only official name, agency, and job title inside `.profile-item` cards. Contains no
// personal contact data; every row passes `cleanRows`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['il-cook-elected-officials'] as const;

export const IL_COOK_OFFICIALS_URL = 'https://www.cookcountyil.gov/all-people';
export const IL_COOK_UNIT_SITE = 'https://www.cookcountyil.gov/';

export const IL_COOK_OFFICIALS: DirectorySource = {
  key: 'il-cook-elected-officials',
  state: 'IL',
  name: 'Cook County Elected Officials Directory',
  publisher: 'Cook County, Illinois',
  url: IL_COOK_OFFICIALS_URL,
  hosts: ['www.cookcountyil.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cookcountyil.gov/terms-use',
    sentence:
      'Cook County provides the information on this website as a public service; the Terms of Use disclaim warranties and endorsements with no restriction on automated reading or civic reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection', 'unitSite'],
  notes:
    'Single-page official Cook County directory of all 27 sitting elected county offices (Board President, 17 Board Commissioners, 3 Board of Review Commissioners, and 6 countywide row officers). Skips the judicial Chief Judge card; no personal contact fields appear in parsed entries.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office)\b/iu;

const HONORIFIC_PREFIX = /^(?:Dr\.|Hon\.|Honorable)\s+/iu;

const BOARD_COMMISSIONER_RE =
  /^(?:cook\s+)?county(?:\s+board)?\s+commissioner,\s*(\d{1,2})(?:st|nd|rd|th)?\s+district$/iu;
const BOARD_OF_REVIEW_RE =
  /^board\s+of\s+review\s+commissioner[:,\s]+(\d{1,2})(?:st|nd|rd|th)?\s+district$/iu;

const SINGLE_SEAT_TITLES: Readonly<Record<string, string>> = Object.freeze({
  'County Board President': 'President of the Cook County Board of Commissioners',
  Assessor: 'Cook County Assessor',
  'County Clerk': 'Cook County Clerk',
  'Clerk of the Circuit Court': 'Cook County Clerk of the Circuit Court',
  Sheriff: 'Cook County Sheriff',
  "State's Attorney": "Cook County State's Attorney",
  Treasurer: 'Cook County Treasurer',
});

const IsoDateSchema = z.iso.date();

/** Maps a Cook County Elected Officials row to its canonical IL county template title. */
export function ilCookOfficialTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Cook County') return null;
  if (role === 'Commissioner' && seat !== null && /^(?:[1-9]|1[0-7])$/u.test(seat)) {
    return `Cook County Board of Commissioners, District ${seat}`;
  }
  if (role === 'Board of Review Commissioner' && seat !== null && /^District [1-3]$/u.test(seat)) {
    return `Cook County Board of Review, ${seat}`;
  }
  return SINGLE_SEAT_TITLES[role] ?? null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normaliseTitle(raw: string): string {
  return words(raw.replace(/[’‘]/gu, "'"));
}

type MappedRole =
  | {
      readonly kind: 'elected';
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly seat: string | null;
    }
  | { readonly kind: 'skip' }
  | { readonly kind: 'unread' };

function mapCookJobTitle(rawTitle: string): MappedRole {
  const title = normaliseTitle(rawTitle);
  const lower = title.toLowerCase();

  if (lower === 'chief judge') {
    return { kind: 'skip' };
  }
  if (
    lower === 'county board president' ||
    lower === 'president of the cook county board of commissioners'
  ) {
    return {
      kind: 'elected',
      officeTitle: 'County Board President',
      bodyName: 'Cook County Board of Commissioners',
      seat: null,
    };
  }
  const boardMatch = BOARD_COMMISSIONER_RE.exec(title);
  if (boardMatch !== null) {
    const dist = Number.parseInt(boardMatch[1] ?? '', 10);
    if (dist >= 1 && dist <= 17) {
      return {
        kind: 'elected',
        officeTitle: 'Commissioner',
        bodyName: 'Cook County Board of Commissioners',
        seat: String(dist),
      };
    }
    return { kind: 'unread' };
  }
  const reviewMatch = BOARD_OF_REVIEW_RE.exec(title);
  if (reviewMatch !== null) {
    const dist = Number.parseInt(reviewMatch[1] ?? '', 10);
    if (dist >= 1 && dist <= 3) {
      return {
        kind: 'elected',
        officeTitle: 'Board of Review Commissioner',
        bodyName: 'Cook County Board of Review',
        seat: `District ${String(dist)}`,
      };
    }
    return { kind: 'unread' };
  }
  if (lower === 'cook county assessor' || lower === 'assessor') {
    return { kind: 'elected', officeTitle: 'Assessor', bodyName: null, seat: null };
  }
  if (lower === 'county clerk' || lower === 'cook county clerk') {
    return { kind: 'elected', officeTitle: 'County Clerk', bodyName: null, seat: null };
  }
  if (
    lower === 'clerk of the circuit court' ||
    lower === 'cook county clerk of the circuit court'
  ) {
    return {
      kind: 'elected',
      officeTitle: 'Clerk of the Circuit Court',
      bodyName: null,
      seat: null,
    };
  }
  if (lower === 'sheriff' || lower === 'cook county sheriff') {
    return { kind: 'elected', officeTitle: 'Sheriff', bodyName: null, seat: null };
  }
  if (lower === "state's attorney" || lower === "cook county state's attorney") {
    return { kind: 'elected', officeTitle: "State's Attorney", bodyName: null, seat: null };
  }
  if (lower === 'treasurer' || lower === 'cook county treasurer') {
    return { kind: 'elected', officeTitle: 'Treasurer', bodyName: null, seat: null };
  }
  return { kind: 'unread' };
}

/**
 * Parses the Cook County `/all-people` HTML page into sitting `DirectoryRow` entries.
 * Returns null if no `.profile-item` cards are present, no elected seats parse, or duplicate seats
 * appear.
 */
export function parseIlCookOfficialsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $('.profile-item').toArray();
  if (cards.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const cardEl of cards) {
    const card = $(cardEl);
    const rawName = words(card.find('.profile-name').first().text());
    const rawTitle = normaliseTitle(card.find('.profile-job-title').first().text());
    const agency = words(card.find('.profile-agency').first().text());
    if (rawName === '' || rawTitle === '') {
      unread.push(`${agency} | ${rawTitle} | ${rawName}`);
      continue;
    }

    const mapped = mapCookJobTitle(rawTitle);
    if (mapped.kind === 'skip') continue;
    if (mapped.kind === 'unread') {
      unread.push(`${agency} | ${rawTitle} | ${rawName}`);
      continue;
    }

    const cleanedName = words(rawName.replace(HONORIFIC_PREFIX, ''));
    if (cleanedName === '' || BLOCKED_NAME.test(cleanedName)) {
      unread.push(`${agency} | ${rawTitle} | ${rawName}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${agency} | ${rawTitle} | ${rawName}`);
      continue;
    }

    const seatKey = `${mapped.officeTitle}|${mapped.seat ?? ''}`;
    if (seen.has(seatKey)) return null;
    seen.add(seatKey);

    rows.push(
      directoryRow({
        directory: IL_COOK_OFFICIALS.key,
        unit: { state: 'IL', name: 'Cook County', kind: 'county', county: null },
        officeTitle: mapped.officeTitle,
        bodyName: mapped.bodyName,
        seat: mapped.seat,
        holder,
        selection: 'elected',
        unitSite: IL_COOK_UNIT_SITE,
        sourceUrl: source.sourceUrl,
        quote: words(`Cook County | ${rawTitle} | ${cleanedName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') || byteOrder(a.seat ?? '', b.seat ?? ''),
  );
  return { rows, unread };
}

/** Reads Cook County sitting elected officials through the fetcher. */
export async function readIlCookOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_COOK_OFFICIALS.key;
  const file = await fetchBody(ctx, IL_COOK_OFFICIALS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIlCookOfficialsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}

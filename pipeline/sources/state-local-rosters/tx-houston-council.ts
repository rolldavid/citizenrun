// Houston sitting elected City Council Members from the City of Houston's official City Council
// directory (`www.houstontx.gov/council`). Under the Houston City Charter, Houston elects 16 City
// Council Members (11 geographic districts A–K and 5 At-Large Positions 1–5) to four-year terms.
//
// Reads only the intro term/leadership notice, each card's `<h2>` seat heading, and the member's
// `<strong>` name line; phone numbers and email addresses in the contact paragraph are never
// parsed or retained.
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

export const SOURCE_IDS = ['tx-houston-council'] as const;

export const TX_HOUSTON_COUNCIL_URL = 'https://www.houstontx.gov/council';
export const TX_HOUSTON_SEAT_COUNT = 16;

export const TX_HOUSTON_COUNCIL: DirectorySource = {
  key: 'tx-houston-council',
  state: 'TX',
  name: 'City of Houston City Council Directory',
  publisher: 'City of Houston',
  url: TX_HOUSTON_COUNCIL_URL,
  hosts: ['www.houstontx.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.houstontx.gov/privacy',
    sentence:
      'The City of Houston Privacy Policy addresses visitor privacy and Texas Public Information Act disclosures with no restriction on reading or reusing published council rosters.',
    readOn: '2026-12-22',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'termYears',
    'selection',
  ],
  notes:
    'Official City of Houston City Council page listing all 16 sitting elected Council Members (Districts A-K and At-Large Positions 1-5) and current term dates. Phone numbers and email addresses are dropped at parse.',
};

const MAX_BYTES = 1_000_000;

const SEAT_HEADING_RE = /^(?:District\s+[A-K]|At-Large\s+Position\s+[1-5])$/u;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|houston)\b/iu;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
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
});

const IsoDateSchema = z.iso.date();

/** Maps a Houston City Council row to its exact canonical TX municipal template title. */
export function txHoustonCouncilTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Houston' || role !== 'City Council Member' || seat === null) return null;
  if (!SEAT_HEADING_RE.test(seat)) return null;
  return `Houston City Council Member, ${seat}`;
}

/** Converts Houston's ALL-CAPS council member names into title case, preserving initials and hyphens. */
export function titleCaseHoustonName(raw: string): string {
  const cleaned = words(raw);
  if (cleaned === '') return '';
  // Preserve already mixed-case names as-is.
  if (/[a-z]/u.test(cleaned)) return cleaned;
  return cleaned
    .split(' ')
    .map((token) =>
      token
        .split('-')
        .map((part) => {
          if (/^(?:II|III|IV|V|VI)$/u.test(part)) return part;
          if (/^[A-Z]\.?$/u.test(part)) return part;
          return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
        .join('-'),
    )
    .join(' ');
}

function parseWrittenDate(monthName: string, day: string, year: string): string | null {
  const month = MONTHS[monthName.toLowerCase()];
  if (month === undefined) return null;
  const candidate = `${year}-${month}-${day.padStart(2, '0')}`;
  return IsoDateSchema.safeParse(candidate).success ? candidate : null;
}

function parseTermRange(text: string): {
  readonly start: string | null;
  readonly end: string | null;
} {
  const m =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})\s+to\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})\b/iu.exec(
      text,
    );
  if (m === null) return { start: null, end: null };
  return {
    start: parseWrittenDate(m[1] ?? '', m[2] ?? '', m[3] ?? ''),
    end: parseWrittenDate(m[4] ?? '', m[5] ?? '', m[6] ?? ''),
  };
}

function parseLeadershipRoles(text: string): ReadonlyMap<string, string> {
  const roles = new Map<string, string>();
  const vice = /\bVice\s+Mayor\s+Pro-Tem\s+is\s+([A-Za-z][A-Za-z .'-]{2,50}?)\./u.exec(text);
  if (vice?.[1]) roles.set(words(vice[1]).toLowerCase(), 'Vice Mayor Pro-Tem');
  const proTem = /(?<!Vice\s)\bMayor\s+Pro-Tem\s+is\s+([A-Za-z][A-Za-z .'-]{2,50}?)\./u.exec(text);
  if (proTem?.[1]) roles.set(words(proTem[1]).toLowerCase(), 'Mayor Pro-Tem');
  return roles;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Houston City Council HTML page into `DirectoryRow` entries for all 16 seats.
 * Returns null if seats are missing, duplicated, or fail to match `expectedCount`.
 */
export function parseHoustonCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = TX_HOUSTON_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const pageText = words($('main').text() || $('body').text());
  const term = parseTermRange(pageText);
  const rolesByName = parseLeadershipRoles(pageText);
  const hasFourYearTerm = /\belected\s+every\s+four\s+years\b/iu.test(pageText);

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const h2El of $('h2').toArray()) {
    const seat = words($(h2El).text());
    if (!SEAT_HEADING_RE.test(seat)) continue;
    const seatKey = seat.toLowerCase();
    if (seenSeats.has(seatKey)) return null;
    seenSeats.add(seatKey);

    const card = $(h2El).parent();
    const rawStrong = words(card.find('strong').first().text());
    const nameText = titleCaseHoustonName(rawStrong);
    if (nameText === '' || BLOCKED_NAME.test(nameText)) {
      unread.push(`${seat} | ${rawStrong}`);
      continue;
    }
    const holder = holderName(nameText);
    if (holder === null || hasUnsafeComma(nameText, holder)) {
      unread.push(`${seat} | ${rawStrong}`);
      continue;
    }

    const role = rolesByName.get(holder.full.toLowerCase()) ?? null;
    rows.push(
      directoryRow({
        directory: TX_HOUSTON_COUNCIL.key,
        unit: { state: 'TX', name: 'Houston', kind: 'city', county: null },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        termStart: term.start,
        termEnd: term.end,
        termYears: hasFourYearTerm ? 4 : null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${seat} | ${rawStrong}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && seenSeats.size !== expectedCount) return null;
  rows.sort((a, b) => byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()));
  return { rows, unread };
}

/** Reads the City of Houston City Council directory through the fetcher. */
export async function readHoustonCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_HOUSTON_COUNCIL.key;
  const file = await fetchBody(ctx, TX_HOUSTON_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'TX',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseHoustonCouncilHtml(html, {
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

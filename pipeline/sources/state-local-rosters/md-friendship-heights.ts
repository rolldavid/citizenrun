// Village of Friendship Heights, Maryland sitting elected Village Council from the official
// Village Council page (`https://friendshipheightsmd.gov/village-council/`).
//
// Under Montgomery County Code § 66-4(a), registered voters of the Village of Friendship Heights
// elect seven Village Council members every odd-numbered year on the second Monday in May for
// two-year terms (next election: May 10, 2027). The village page names all seven sitting members
// and their internal council officer titles (Mayor, Chairman, Vice-Chairman, Secretary, Treasurer,
// Parliamentarian, Historian), reflecting mid-term replacements not captured by the May 2025
// election results alone. All email links (`/cdn-cgi/l/email-protection`) are stripped at parse.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['md-friendship-heights-council'] as const;

export const MD_FRIENDSHIP_HEIGHTS_URL = 'https://friendshipheightsmd.gov/village-council/';
export const MD_FRIENDSHIP_HEIGHTS_SITE = 'https://friendshipheightsmd.gov/';
export const MD_FRIENDSHIP_HEIGHTS_SEAT_COUNT = 7;

export const MD_FRIENDSHIP_HEIGHTS_COUNCIL: DirectorySource = {
  key: 'md-friendship-heights-council',
  state: 'MD',
  name: 'Village of Friendship Heights Village Council Directory',
  publisher: 'Village of Friendship Heights, Maryland',
  url: MD_FRIENDSHIP_HEIGHTS_URL,
  hosts: ['friendshipheightsmd.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'bodySize',
    'termYears',
    'termEnd',
    'holder',
    'role',
    'selection',
    'unitSite',
    'bodyPage',
  ],
  notes:
    'Official Village of Friendship Heights council roster covering all 7 sitting elected Village Council members (two-year term; next election May 10, 2027 under Montgomery County Code § 66-4). Drops all email links at parse.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const TERM_HEADING_RE = /Village\s+Council\s+Members:\s*(\d{4})\s*[-–—]\s*(\d{4})/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|email|protected|council|village|committee)\b/iu;
const KNOWN_ROLES_RE =
  /^(Mayor|Chairman|Chair|Vice[-\s]?Chairman|Vice[-\s]?Chair|Secretary|Treasurer|Parliamentarian|Historian|Member)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Second Monday in May of `year` (Montgomery County Code § 66-4(a)). */
export function friendshipHeightsElectionDate(year: number): string {
  let mondays = 0;
  for (let day = 1; day <= 14; day += 1) {
    const dt = new Date(Date.UTC(year, 4, day));
    if (dt.getUTCDay() === 1) {
      mondays += 1;
      if (mondays === 2) {
        return `${String(year)}-05-${String(day).padStart(2, '0')}`;
      }
    }
  }
  return `${String(year)}-05-08`;
}

/**
 * Parses the Village of Friendship Heights Council page HTML into `DirectoryRow` entries for all
 * seven sitting Village Council members. Strips all email protection spans and contact links.
 */
export function parseFriendshipHeightsCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = MD_FRIENDSHIP_HEIGHTS_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  $('script, style, a[href*="email-protection"], span.__cf_email__, a[href^="mailto:"]').remove();

  let termEnd: string | null = null;
  $('h1, h2, h3, h4').each((_, el) => {
    if (termEnd !== null) return;
    const m = TERM_HEADING_RE.exec(words($(el).text()));
    if (m?.[2]) {
      termEnd = friendshipHeightsElectionDate(Number.parseInt(m[2], 10));
    }
  });

  const table = $('figure.village-council-table table').first();
  const cells = table.length > 0 ? table.find('td').toArray() : [];
  if (cells.length === 0) return null;

  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const td of cells) {
    const strong = $(td).find('strong').first();
    const rawName = words(strong.text());
    if (rawName === '') continue;

    // Extract role text from the same cell after removing the name and any blank fragments.
    const cellClone = $(td).clone();
    cellClone.find('strong').first().remove();
    const roleCandidate = words(cellClone.text().replace(/\[email\s*protected\]/giu, ''));
    const role = KNOWN_ROLES_RE.test(roleCandidate) ? roleCandidate : null;

    if (BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${rawName} | ${roleCandidate}`);
      continue;
    }
    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${rawName} | ${roleCandidate}`);
      continue;
    }

    const dedupKey = holder.full.toLowerCase();
    if (seenNames.has(dedupKey)) continue;
    seenNames.add(dedupKey);

    rows.push(
      directoryRow({
        directory: MD_FRIENDSHIP_HEIGHTS_COUNCIL.key,
        unit: {
          state: 'MD',
          name: 'Friendship Heights and The Hills Special Tax District',
          kind: 'special_district',
          county: 'Montgomery County',
        },
        officeTitle: 'Friendship Heights Village Council',
        bodyName: 'Village Council',
        bodySize: MD_FRIENDSHIP_HEIGHTS_SEAT_COUNT,
        termYears: 2,
        termEnd,
        holder,
        role,
        selection: 'elected',
        unitSite: MD_FRIENDSHIP_HEIGHTS_SITE,
        bodyPage: MD_FRIENDSHIP_HEIGHTS_URL,
        sourceUrl: source.sourceUrl,
        quote: `Village of Friendship Heights Village Council | ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread };
}

/** Reads the Village of Friendship Heights Village Council page through the fetcher. */
export async function readFriendshipHeightsCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MD_FRIENDSHIP_HEIGHTS_COUNCIL.key;
  const file = await fetchBody(ctx, MD_FRIENDSHIP_HEIGHTS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFriendshipHeightsCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

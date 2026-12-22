// Milwaukee, Wisconsin sitting elected Common Council Alderpersons from the City of Milwaukee's
// official Common Council page (`https://city.milwaukee.gov/CommonCouncil`). Milwaukee's Common
// Council consists of 15 elected Alderpersons representing Districts 1 through 15 for four-year
// terms.
//
// Reads only each district navigation link (`<N>th District - <Name>`) and optional `Council
// President` role; City Hall address and phone numbers are never parsed or retained.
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

export const SOURCE_IDS = ['wi-milwaukee-council'] as const;

export const WI_MILWAUKEE_COUNCIL_URL = 'https://city.milwaukee.gov/CommonCouncil';
export const WI_MILWAUKEE_SEAT_COUNT = 15;

export const WI_MILWAUKEE_COUNCIL: DirectorySource = {
  key: 'wi-milwaukee-council',
  state: 'WI',
  name: 'City of Milwaukee Common Council Directory',
  publisher: 'City of Milwaukee',
  url: WI_MILWAUKEE_COUNCIL_URL,
  hosts: ['city.milwaukee.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://city.milwaukee.gov/Information-and-Services/webpolicies',
    sentence:
      'The City of Milwaukee makes information available on its web site to enhance public knowledge and promote a better understanding of the City and its government, with no restriction on reading or reusing public officer rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Milwaukee Common Council page listing all 15 sitting elected Alderpersons (Districts 1-15) and Council President role. Zero contact data retained.',
};

const MAX_BYTES = 1_000_000;
const LINK_ENTRY_RE = /^(1[0-5]|[1-9])(?:st|nd|rd|th)\s+District\s*[-–—]\s*(.+)$/iu;
const ROLE_SUFFIX_RE = /,\s*(Common\s+Council\s+President|Council\s+President|President)$/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|milwaukee)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Milwaukee Common Council HTML into `DirectoryRow` entries for Districts 1–15.
 */
export function parseMilwaukeeCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = WI_MILWAUKEE_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const links = $('a[href*="commoncouncil/council-members/"]').toArray();
  if (links.length === 0) return null;

  const seenDistricts = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of links) {
    const text = words($(el).text());
    const match = LINK_ENTRY_RE.exec(text);
    if (match?.[1] === undefined || match[2] === undefined) continue;

    const distNum = match[1];
    if (seenDistricts.has(distNum)) continue;
    seenDistricts.add(distNum);

    const seat = `District ${distNum}`;
    let rawName = words(match[2]);
    let role: string | null = null;
    const roleMatch = ROLE_SUFFIX_RE.exec(rawName);
    if (roleMatch?.[1] !== undefined) {
      role = words(roleMatch[1]);
      rawName = words(rawName.slice(0, roleMatch.index));
    }

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: WI_MILWAUKEE_COUNCIL.key,
        unit: { state: 'WI', name: 'Milwaukee', kind: 'city', county: null },
        officeTitle: 'Alderperson',
        bodyName: 'Common Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Milwaukee Common Council page. */
export async function readMilwaukeeCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_MILWAUKEE_COUNCIL.key;
  const file = await fetchBody(ctx, WI_MILWAUKEE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMilwaukeeCouncilHtml(html, {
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

// Charlotte, North Carolina sitting elected Mayor and City Council Members from the City of
// Charlotte's official City Council page
// (`https://www.charlottenc.gov/City-Government/Leadership/City-Council`).
// Under the Charlotte City Charter, voters elect a Mayor, four At-Large Council Members, and
// seven single-member District Council Members (Districts 1–7) to two-year terms.
//
// Reads only the 12 `<article>` member cards (name, seat, and Mayor Pro Tem role); appointed
// officers (City Manager, City Attorney, City Clerk) and contact details are excluded.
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

export const SOURCE_IDS = ['nc-charlotte-council'] as const;

export const NC_CHARLOTTE_COUNCIL_URL =
  'https://www.charlottenc.gov/City-Government/Leadership/City-Council';
export const NC_CHARLOTTE_SEAT_COUNT = 12;

export const NC_CHARLOTTE_COUNCIL: DirectorySource = {
  key: 'nc-charlotte-council',
  state: 'NC',
  name: 'City of Charlotte City Council Directory',
  publisher: 'City of Charlotte',
  url: NC_CHARLOTTE_COUNCIL_URL,
  hosts: ['www.charlottenc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.charlottenc.gov/City-Government/Privacy-and-Legal-Notices',
    sentence:
      'The City of Charlotte Privacy and Legal Notices contain standard privacy and as-is warranty disclaimers with no restriction on reading or reusing published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Charlotte page listing the sitting elected Mayor and all 11 sitting City Council Members (4 At-Large and Districts 1-7). Appointed city staff and contact info are excluded.',
};

const MAX_BYTES = 1_500_000;
const CARD_RE = /^(.+?)\s+(?:(Mayor\s+Pro\s+Tem)\s+)?(Mayor|At\s+Large|District\s+[1-7])$/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|charlotte|manager|attorney|clerk)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Charlotte City Council HTML into `DirectoryRow` entries for the Mayor,
 * four At-Large Council Members, and Districts 1–7.
 */
export function parseCharlotteCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = NC_CHARLOTTE_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const articles = $('article').toArray();
  if (articles.length === 0) return null;

  let mayorCount = 0;
  let atLargeCount = 0;
  const seenDistricts = new Set<string>();
  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of articles) {
    const text = words($(el).text());
    const match = CARD_RE.exec(text);
    if (match?.[1] === undefined || match[3] === undefined) continue;

    const rawName = words(match[1]);
    const role = match[2] !== undefined ? words(match[2]) : null;
    const rawSeat = words(match[3]);

    let officeTitle: string;
    let bodyName: string | null;
    let seat: string | null;

    if (/^Mayor$/iu.test(rawSeat)) {
      mayorCount += 1;
      if (mayorCount > 1) return null;
      officeTitle = 'Mayor';
      bodyName = null;
      seat = null;
    } else if (/^At\s+Large$/iu.test(rawSeat)) {
      atLargeCount += 1;
      if (atLargeCount > 4) return null;
      officeTitle = 'City Council Member';
      bodyName = 'City Council';
      seat = 'At-Large';
    } else {
      const distNum = rawSeat.replace(/^District\s+/iu, '');
      if (seenDistricts.has(distNum)) return null;
      seenDistricts.add(distNum);
      officeTitle = 'City Council Member';
      bodyName = 'City Council';
      seat = `District ${distNum}`;
    }

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat ?? 'Mayor'} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat ?? 'Mayor'} | ${rawName}`);
      continue;
    }
    const nameKeyLower = holder.full.toLowerCase();
    if (seenNames.has(nameKeyLower)) return null;
    seenNames.add(nameKeyLower);

    const quoteParts = [holder.full, seat ?? 'Mayor'];
    if (role !== null) quoteParts.push(role);

    rows.push(
      directoryRow({
        directory: NC_CHARLOTTE_COUNCIL.key,
        unit: { state: 'NC', name: 'Charlotte', kind: 'city', county: null },
        officeTitle,
        bodyName,
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  }

  const totalSeats = mayorCount + atLargeCount + seenDistricts.size;
  if (expectedCount !== null && totalSeats !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Charlotte City Council directory. */
export async function readCharlotteCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NC_CHARLOTTE_COUNCIL.key;
  const file = await fetchBody(ctx, NC_CHARLOTTE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCharlotteCouncilHtml(html, {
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

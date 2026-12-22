// Sitting elected members of the New Orleans City Council (2 At-Large seats and Districts A–E)
// from the official New Orleans City Council directory (`council.nola.gov/councilmembers/`).
//
// Reads only the `h5.card-title` (seat) and `h4.card-title` (member name) inside each
// `.card-group-council .card`; email addresses, phone numbers, fax numbers, and City Hall room
// addresses in sibling elements are never parsed or retained.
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

export const SOURCE_IDS = ['la-new-orleans-council'] as const;

export const LA_NOLA_COUNCIL_URL = 'https://council.nola.gov/councilmembers/';
export const LA_NOLA_DISTRICT_COUNT = 5;
export const LA_NOLA_AT_LARGE_COUNT = 2;

export const LA_NEW_ORLEANS_COUNCIL: DirectorySource = {
  key: 'la-new-orleans-council',
  state: 'LA',
  name: 'New Orleans City Council Members Directory',
  publisher: 'New Orleans City Council',
  url: LA_NOLA_COUNCIL_URL,
  hosts: ['council.nola.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: LA_NOLA_COUNCIL_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official New Orleans City Council directory listing all 5 district seats (Districts A–E) and 2 at-large seats. Reads only seat and name headings; email, phone, fax, and address blocks are never parsed.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office)\b/iu;

const DISTRICT_RE = /^District\s+([A-E])$/iu;
const AT_LARGE_RE = /^At[-\s]Large$/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the New Orleans City Council `councilmembers/` HTML page into sitting `DirectoryRow`
 * entries. Returns null if `.card-group-council .card` cards are missing or seat counts exceed
 * charter bounds.
 */
export function parseLaNewOrleansCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $('.card-group-council .card').toArray();
  if (cards.length === 0) return null;

  const seenDistricts = new Set<string>();
  const seenHolders = new Set<string>();
  let atLargeCount = 0;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const cardEl of cards) {
    const card = $(cardEl);
    const rawSeat = words(card.find('h5.card-title').first().text());
    const rawName = words(card.find('h4.card-title').first().text());
    if (rawSeat === '' && rawName === '') continue;

    let seat: string | null = null;
    const distMatch = DISTRICT_RE.exec(rawSeat);
    if (distMatch?.[1] !== undefined) {
      seat = `District ${distMatch[1].toUpperCase()}`;
      if (seenDistricts.has(seat)) return null;
      seenDistricts.add(seat);
    } else if (AT_LARGE_RE.test(rawSeat)) {
      seat = 'At Large';
      atLargeCount += 1;
      if (atLargeCount > LA_NOLA_AT_LARGE_COUNT) return null;
    } else {
      unread.push(`${rawSeat} | ${rawName}`);
      continue;
    }

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holderKey = holder.full.toLowerCase();
    if (seenHolders.has(holderKey)) return null;
    seenHolders.add(holderKey);

    rows.push(
      directoryRow({
        directory: LA_NEW_ORLEANS_COUNCIL.key,
        unit: { state: 'LA', name: 'New Orleans', kind: 'city', county: 'Orleans' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`New Orleans City Council | ${seat} | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || seenDistricts.size > LA_NOLA_DISTRICT_COUNT) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Reads New Orleans City Council sitting members through the fetcher. */
export async function readLaNewOrleansCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = LA_NEW_ORLEANS_COUNCIL.key;
  const file = await fetchBody(ctx, LA_NOLA_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'LA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseLaNewOrleansCouncilHtml(html, {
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

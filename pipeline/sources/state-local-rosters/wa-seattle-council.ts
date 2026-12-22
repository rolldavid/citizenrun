// Sitting elected members of the Seattle City Council (Districts 1–7 and Citywide Positions 8–9)
// from the official City of Seattle Councilmembers directory
// (`www.seattle.gov/council/meet-the-council`).
//
// Reads only `.boardMemberName` and `.boardMemberProfTitle` inside each `.boardMember` card;
// contact details (phone numbers and email addresses) inside `.memberBio` are never parsed or
// retained.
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

export const SOURCE_IDS = ['wa-seattle-council'] as const;

export const WA_SEATTLE_COUNCIL_URL = 'https://www.seattle.gov/council/meet-the-council';
export const WA_SEATTLE_SEAT_COUNT = 9;

export const WA_SEATTLE_COUNCIL: DirectorySource = {
  key: 'wa-seattle-council',
  state: 'WA',
  name: 'Seattle City Council Members Directory',
  publisher: 'City of Seattle',
  url: WA_SEATTLE_COUNCIL_URL,
  hosts: ['www.seattle.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.seattle.gov/terms-of-use',
    sentence:
      'The City of Seattle Terms of Use cover interactive forums and translations with no restriction on reading or reusing public official listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Seattle City Council directory listing all 7 district seats and 2 citywide positions (Positions 8 and 9). Reads only member names and seat titles; phone numbers and emails inside bio panels are never parsed.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office)\b/iu;

const SEAT_RE = /^(District\s+[1-7]|Position\s+[89])\b/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Seattle City Council `meet-the-council` HTML page into sitting `DirectoryRow`
 * entries. Returns null if the expected `.boardMember` cards are missing or seats are duplicated.
 */
export function parseWaSeattleCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $('.boardMember').toArray();
  if (cards.length === 0) return null;

  const seenSeats = new Set<string>();
  const seenHolders = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const cardEl of cards) {
    const card = $(cardEl);
    const rawName = words(card.find('.boardMemberName').first().text());
    const rawTitle = words(card.find('.boardMemberProfTitle').first().text());
    if (rawName === '' && rawTitle === '') continue;

    const seatMatch = SEAT_RE.exec(rawTitle);
    if (seatMatch?.[1] === undefined) {
      unread.push(`${rawName} | ${rawTitle}`);
      continue;
    }
    const seat = words(seatMatch[1]);
    if (seenSeats.has(seat)) return null;
    seenSeats.add(seat);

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
        directory: WA_SEATTLE_COUNCIL.key,
        unit: { state: 'WA', name: 'Seattle', kind: 'city', county: 'King' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Seattle City Council | ${rawName} | ${seat}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > WA_SEATTLE_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads Seattle City Council sitting members through the fetcher. */
export async function readWaSeattleCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_SEATTLE_COUNCIL.key;
  const file = await fetchBody(ctx, WA_SEATTLE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWaSeattleCouncilHtml(html, {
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

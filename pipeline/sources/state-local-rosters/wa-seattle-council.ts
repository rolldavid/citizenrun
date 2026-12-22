// Seattle, Washington sitting elected City Councilmembers from the City of Seattle's official
// Councilmembers page (`https://www.seattle.gov/council/members`). Under the Seattle City
// Charter, Seattle elects nine City Councilmembers (Districts 1–7 and citywide Positions 8–9)
// to four-year terms.
//
// Reads only the top seat-summary list (`District 1: <Name>` through `Position 9: <Name>`);
// member phone numbers and email addresses in the contact cards below are never parsed or retained.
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

export const WA_SEATTLE_COUNCIL_URL = 'https://www.seattle.gov/council/members';
export const WA_SEATTLE_SEAT_COUNT = 9;

export const WA_SEATTLE_COUNCIL: DirectorySource = {
  key: 'wa-seattle-council',
  state: 'WA',
  name: 'City of Seattle City Councilmembers Directory',
  publisher: 'City of Seattle',
  url: WA_SEATTLE_COUNCIL_URL,
  hosts: ['www.seattle.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.seattle.gov/tech/data-privacy/privacy-statement',
    sentence:
      'The City of Seattle Privacy Statement governs municipal data privacy and public records with no restriction on reading or reusing published councilmember rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Seattle.gov page listing all 9 sitting elected City Councilmembers (Districts 1-7 and citywide Positions 8-9). Reads only the seat-summary list; phone numbers and email addresses are never parsed.',
};

const MAX_BYTES = 1_000_000;
const SEAT_LINE_RE = /^(District\s+[1-7]|Position\s+[89])\s*:\s*(.+)$/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|seattle)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Seattle Councilmembers HTML into `DirectoryRow` entries for Districts 1–7
 * and citywide Positions 8–9.
 */
export function parseSeattleCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = WA_SEATTLE_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const items = $('li').toArray();
  if (items.length === 0) return null;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of items) {
    const text = words($(el).text());
    const match = SEAT_LINE_RE.exec(text);
    if (match?.[1] === undefined || match[2] === undefined) continue;

    const seat = words(match[1]);
    if (seenSeats.has(seat.toLowerCase())) continue;
    seenSeats.add(seat.toLowerCase());

    const rawName = words(match[2]);
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const nameKeyLower = holder.full.toLowerCase();
    if (seenNames.has(nameKeyLower)) return null;
    seenNames.add(nameKeyLower);

    rows.push(
      directoryRow({
        directory: WA_SEATTLE_COUNCIL.key,
        unit: { state: 'WA', name: 'Seattle', kind: 'city', county: null },
        officeTitle: 'City Councilmember',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${seat}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && seenSeats.size !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Seattle Councilmembers page. */
export async function readSeattleCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_SEATTLE_COUNCIL.key;
  const file = await fetchBody(ctx, WA_SEATTLE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseSeattleCouncilHtml(html, {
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

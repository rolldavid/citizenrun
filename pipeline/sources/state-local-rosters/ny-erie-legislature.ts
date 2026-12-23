// Erie County, New York sitting elected County Legislators across all 11 legislative districts
// from the official Erie County Legislature website (`https://www4.erie.gov/legislature/`).
//
// Under the Erie County Charter, the Erie County Legislature consists of 11 members elected by
// single-member district. Reads only each legislator's name and district label from the
// `.polaroid` cards; no personal contact fields appear on the page.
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

export const SOURCE_IDS = ['ny-erie-legislature'] as const;

export const NY_ERIE_LEGISLATURE_URL = 'https://www4.erie.gov/legislature/';
export const NY_ERIE_MIN_SEATS = 9;

export const NY_ERIE_LEGISLATURE: DirectorySource = {
  key: 'ny-erie-legislature',
  state: 'NY',
  name: 'Erie County Legislature Roster',
  publisher: 'Erie County, New York',
  url: NY_ERIE_LEGISLATURE_URL,
  hosts: ['www4.erie.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official single-page roster of all 11 sitting elected Erie County Legislators by district. Contains no personal contact fields.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_RE = /\bDistrict\s+(\d{1,2})\b/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|legislator|district)\b/iu;

/**
 * Parses the Erie County Legislature homepage HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minSeats` distinct districts parse cleanly.
 */
export function parseNyErieLegislatureHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minSeats: number | null = NY_ERIE_MIN_SEATS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cards = $('.polaroid').toArray();
  if (cards.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenDistricts = new Set<number>();

  for (const card of cards) {
    const $card = $(card).clone();
    $card.find('br').replaceWith(' ');
    const rawName = words($card.find('strong').first().text());
    const fullText = words($card.text());
    const distMatch = DISTRICT_RE.exec(fullText);
    if (!distMatch?.[1]) continue;

    const distNum = Number(distMatch[1]);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > 15) continue;
    if (seenDistricts.has(distNum)) continue;

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`District ${String(distNum)} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`District ${String(distNum)} | ${rawName}`);
      continue;
    }

    seenDistricts.add(distNum);
    const seat = `District ${String(distNum)}`;
    rawRows.push(
      directoryRow({
        directory: NY_ERIE_LEGISLATURE.key,
        unit: { state: 'NY', name: 'Erie County', kind: 'county', county: null },
        officeTitle: 'County Legislature',
        bodyName: 'County Legislature',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `Erie County Legislature | ${seat} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minSeats !== null && rawRows.length < minSeats) return null;

  rawRows.sort((a, b) => {
    const aNum = Number(/\d+/u.exec(a.seat ?? '')?.[0] ?? 0);
    const bNum = Number(/\d+/u.exec(b.seat ?? '')?.[0] ?? 0);
    return aNum - bNum;
  });
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Erie County Legislature roster. */
export async function readNyErieLegislature(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NY_ERIE_LEGISLATURE.key;
  const page = await fetchBody(ctx, NY_ERIE_LEGISLATURE_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NY',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseNyErieLegislatureHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

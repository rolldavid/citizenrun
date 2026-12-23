// Tampa sitting elected City Council Members from the City of Tampa's official City Council page
// (`www.tampa.gov/city-council`). Under the Tampa City Charter, voters elect seven Council
// Members to four-year terms: Districts 1 through 3 citywide (At-Large) and Districts 4 through 7
// from single-member geographic districts.
//
// Reads only the `.card-text` member cards listing member name, optional council leadership role,
// and district label; no phone numbers, emails, or addresses exist on the cards.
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

export const SOURCE_IDS = ['fl-tampa-council'] as const;

export const FL_TAMPA_COUNCIL_URL = 'https://www.tampa.gov/city-council';
export const FL_TAMPA_SEAT_COUNT = 7;

export const FL_TAMPA_COUNCIL: DirectorySource = {
  key: 'fl-tampa-council',
  state: 'FL',
  name: 'City of Tampa City Council Directory',
  publisher: 'City of Tampa',
  url: FL_TAMPA_COUNCIL_URL,
  hosts: ['www.tampa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: FL_TAMPA_COUNCIL_URL,
    sentence:
      'City of Tampa records are public records under Chapter 119, Florida Statutes; no website terms of use restriction was found on www.tampa.gov.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Tampa City Council directory listing all 7 sitting elected Council Members (Districts 1-3 At-Large and Districts 4-7) with council leadership role. Zero contact data on cards.',
};

const MAX_BYTES = 1_000_000;
const AT_LARGE_RE = /^District\s+([1-3])\s+At[-\s]Large$/iu;
const SINGLE_DIST_RE = /^District\s+([4-7])$/iu;
const ROLE_RE =
  /^(?:City\s+Council\s+)?(Chair(?:man|woman|person)?|Vice[-\s]Chair(?:man|woman|person)?|Chair\s+Pro\s+Tem)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|tampa|biography)\b/iu;

const IsoDateSchema = z.iso.date();

/**
 * Parses the City of Tampa City Council HTML page into `DirectoryRow` entries for all 7 seats.
 * Emits `seat: 'At-Large'` for citywide Districts 1-3 (matching Tampa's municipal template) and
 * `seat: 'District <n>'` for Districts 4-7, preserving the exact district label in `quote`.
 */
export function parseTampaCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = FL_TAMPA_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.card-text p').toArray();
  if (cards.length === 0) return null;

  const seenSlots = new Set<number>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const strongText = words($(el).find('strong').first().text());
    if (strongText === '') continue;

    let distNum: number | null = null;
    let normalizedSeat: string | null = null;
    const atLargeMatch = AT_LARGE_RE.exec(strongText);
    const singleMatch = SINGLE_DIST_RE.exec(strongText);
    if (atLargeMatch?.[1] !== undefined) {
      distNum = Number(atLargeMatch[1]);
      normalizedSeat = 'At-Large';
    } else if (singleMatch?.[1] !== undefined) {
      distNum = Number(singleMatch[1]);
      normalizedSeat = `District ${singleMatch[1]}`;
    } else {
      continue;
    }

    if (seenSlots.has(distNum)) return null;
    seenSlots.add(distNum);

    const pHtml = $(el).html() ?? '';
    const lines = pHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter((line) => line !== '' && !/^Biography$/iu.test(line));

    const rawName = lines[0] ?? '';
    let role: string | null = null;
    for (const line of lines.slice(1)) {
      if (line === strongText) continue;
      if (ROLE_RE.test(line)) {
        role = line;
      }
    }

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${strongText} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${strongText} | ${rawName}`);
      continue;
    }

    const quoteParts = [rawName, ...(role !== null ? [role] : []), strongText];
    rows.push(
      directoryRow({
        directory: FL_TAMPA_COUNCIL.key,
        unit: { state: 'FL', name: 'Tampa', kind: 'city', county: null },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat: normalizedSeat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  }

  if (seenSlots.size === 0) return null;
  if (expectedCount !== null && seenSlots.size !== expectedCount) return null;

  rows.sort((a, b) => {
    const qa = /District\s+(\d+)/u.exec(a.quote)?.[1];
    const qb = /District\s+(\d+)/u.exec(b.quote)?.[1];
    return (Number(qa) || 0) - (Number(qb) || 0);
  });
  return { rows, unread };
}

/** Reads the City of Tampa City Council directory through the fetcher. */
export async function readTampaCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_TAMPA_COUNCIL.key;
  const file = await fetchBody(ctx, FL_TAMPA_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseTampaCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}

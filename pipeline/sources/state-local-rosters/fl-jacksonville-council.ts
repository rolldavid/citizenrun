// Jacksonville sitting elected City Council Members from the City of Jacksonville's official
// City Council Members directory (`www.jacksonville.gov/city-council/city-council-members`).
// Under the Charter of the Consolidated City of Jacksonville, 19 Council Members (14 single-member
// districts and 5 at-large groups) are elected to four-year terms.
//
// Reads only the `.contentBoxTableCell` member name and the `<strong>` seat/role text inside each
// `.contentBox` card; phone numbers, email addresses, and staff assistant names are never parsed
// or retained.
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

export const SOURCE_IDS = ['fl-jacksonville-council'] as const;

export const FL_JACKSONVILLE_COUNCIL_URL =
  'https://www.jacksonville.gov/city-council/city-council-members';
export const FL_JACKSONVILLE_SEAT_COUNT = 19;

export const FL_JACKSONVILLE_COUNCIL: DirectorySource = {
  key: 'fl-jacksonville-council',
  state: 'FL',
  name: 'City of Jacksonville City Council Members Directory',
  publisher: 'City of Jacksonville',
  url: FL_JACKSONVILLE_COUNCIL_URL,
  hosts: ['www.jacksonville.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.jacksonville.gov/disclaimer-and-privacy-policy',
    sentence:
      'City of Jacksonville site records are public records under Chapter 119, Florida Statutes; the disclaimer contains standard liability disclaimers with no restriction on automated access or reuse of officer facts.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Jacksonville City Council directory listing all 19 sitting elected Council Members (Districts 1-14 and 5 At-Large Groups). Phone numbers, email addresses, and legislative assistant names are dropped at parse.',
};

const MAX_BYTES = 1_000_000;

const DISTRICT_RE = /^District\s+([1-9]|1[0-4])$/iu;
const AT_LARGE_GROUP_RE = /^At[-\s]Large,?\s+Group\s+([1-5])$/iu;
const ROLE_RE = /^(President|Vice\s+President)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|jacksonville)\b/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Jacksonville City Council Members HTML into `DirectoryRow` entries.
 * Emits `seat: 'District <n>'` for Districts 1–14 and `seat: 'At-Large'` for At-Large Groups 1–5
 * (matching Jacksonville's consolidated municipal template) while preserving the exact At-Large
 * group label in `quote`.
 */
export function parseJacksonvilleCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = FL_JACKSONVILLE_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $('div.contentBox').toArray();
  if (cards.length === 0) return null;

  const seenSlots = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.find('.contentBoxTableCell').first().text());
    const strongEls = card.find('.contentBoxContent p strong').toArray();
    if (rawName === '' || strongEls.length === 0) continue;

    // Collect `<br>`-separated lines across all `<strong>` tags so split role/seat tags parse identically.
    const lines: string[] = [];
    for (const strongEl of strongEls) {
      const strongHtml = $(strongEl).html() ?? '';
      for (const part of strongHtml.split(/<br\s*\/?>/iu)) {
        const text = words(load(`<span>${part}</span>`).text());
        if (text !== '') lines.push(text);
      }
    }
    if (lines.length === 0) continue;

    let role: string | null = null;
    let rawSeat = '';
    for (const line of lines) {
      if (ROLE_RE.test(line)) {
        role = line;
      } else if (DISTRICT_RE.test(line) || AT_LARGE_GROUP_RE.test(line)) {
        rawSeat = line;
      }
    }
    if (rawSeat === '') {
      unread.push(`${rawName} | ${lines.join(' / ')}`);
      continue;
    }

    let slotKey: string;
    let normalizedSeat: string;
    const distMatch = DISTRICT_RE.exec(rawSeat);
    const alMatch = AT_LARGE_GROUP_RE.exec(rawSeat);
    if (distMatch?.[1] !== undefined) {
      normalizedSeat = `District ${distMatch[1]}`;
      slotKey = `district:${distMatch[1]}`;
    } else if (alMatch?.[1] !== undefined) {
      normalizedSeat = 'At-Large';
      slotKey = `at-large:${alMatch[1]}`;
    } else {
      continue;
    }

    if (seenSlots.has(slotKey)) return null;
    seenSlots.add(slotKey);

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${rawSeat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${rawSeat} | ${rawName}`);
      continue;
    }

    const quoteParts = [rawName, ...(role !== null ? [role] : []), rawSeat];
    rows.push(
      directoryRow({
        directory: FL_JACKSONVILLE_COUNCIL.key,
        unit: { state: 'FL', name: 'Jacksonville', kind: 'city', county: null },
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

  if (expectedCount !== null && seenSlots.size !== expectedCount) return null;
  rows.sort((a, b) => byteOrder(a.quote.toLowerCase(), b.quote.toLowerCase()));
  return { rows, unread };
}

/** Reads the City of Jacksonville City Council Members page through the fetcher. */
export async function readJacksonvilleCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_JACKSONVILLE_COUNCIL.key;
  const file = await fetchBody(ctx, FL_JACKSONVILLE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseJacksonvilleCouncilHtml(html, {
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

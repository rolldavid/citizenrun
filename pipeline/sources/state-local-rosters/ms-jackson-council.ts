// Jackson, Mississippi sitting elected City Council members from the City of Jackson's official
// City Council page (`https://jacksonms.gov/government/city-council/`). Under Miss. Code Ann.
// § 21-8-9, Jackson elects 7 City Council members from single-member Wards 1-7 to four-year terms.
//
// Reads only the Elementor ward button labels (`<Name>, Ward <N>`); zero contact data is parsed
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

export const SOURCE_IDS = ['ms-jackson-council'] as const;

export const MS_JACKSON_COUNCIL_URL = 'https://jacksonms.gov/government/city-council/';
export const MS_JACKSON_SEAT_COUNT = 7;

export const MS_JACKSON_COUNCIL: DirectorySource = {
  key: 'ms-jackson-council',
  state: 'MS',
  name: 'City of Jackson City Council Directory',
  publisher: 'City of Jackson, Mississippi',
  url: MS_JACKSON_COUNCIL_URL,
  hosts: ['jacksonms.gov'],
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
    'Official City of Jackson, MS City Council directory listing all 7 sitting elected Ward Council Members (Wards 1-7). Zero contact data is read or retained.',
};

const MAX_BYTES = 1_500_000;
const WARD_BUTTON_RE = /^(.+?),\s*Ward\s+([1-7])$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|ward)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Jackson City Council HTML into `DirectoryRow` entries for Wards 1-7.
 */
export function parseMsJacksonCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = MS_JACKSON_SEAT_COUNT - 1,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const buttons = $('.elementor-button-text').toArray();
  const candidates = buttons.length > 0 ? buttons : $('a[href*="council-member-ward"]').toArray();
  if (candidates.length === 0) return null;

  const seenWards = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of candidates) {
    const text = words($(el).text());
    const match = WARD_BUTTON_RE.exec(text);
    if (match?.[1] === undefined || match[2] === undefined) continue;

    const seat = `Ward ${match[2]}`;
    if (seenWards.has(seat)) continue;

    const rawName = words(match[1]);
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${text}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${text}`);
      continue;
    }

    seenWards.add(seat);
    rows.push(
      directoryRow({
        directory: MS_JACKSON_COUNCIL.key,
        unit: { state: 'MS', name: 'Jackson', kind: 'city', county: 'Hinds County' },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${holder.full}, ${seat}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Fetches and parses the City of Jackson City Council directory. */
export async function readMsJacksonCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MS_JACKSON_COUNCIL.key;
  const file = await fetchBody(ctx, MS_JACKSON_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MS',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMsJacksonCouncilHtml(html, {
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

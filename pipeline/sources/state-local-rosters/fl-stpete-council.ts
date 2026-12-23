// St. Petersburg sitting elected City Council Members from the City of St. Petersburg's official
// City Council directory (`www.stpete.org/government/mayor___city_council/city_council/index.php`).
// Under the St. Petersburg City Charter, voters elect eight Council Members representing
// Districts 1 through 8 to four-year terms.
//
// Reads only the canonical `District <1-8>: <Full Name>` menu links; no contact fields exist in
// the navigation list.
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

export const SOURCE_IDS = ['fl-stpete-council'] as const;

export const FL_STPETE_COUNCIL_URL =
  'https://www.stpete.org/government/mayor___city_council/city_council/index.php';
export const FL_STPETE_SEAT_COUNT = 8;

export const FL_STPETE_COUNCIL: DirectorySource = {
  key: 'fl-stpete-council',
  state: 'FL',
  name: 'City of St. Petersburg City Council Directory',
  publisher: 'City of St. Petersburg',
  url: FL_STPETE_COUNCIL_URL,
  hosts: ['www.stpete.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.stpete.org/government/transparency/privacy_policy.php',
    sentence:
      'City of St. Petersburg Privacy & Non-Discrimination Policy notes Florida Chapter 119 public records disclosure with no restriction on reading or reusing published council directories.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of St. Petersburg City Council directory listing all 8 sitting elected Council Members (Districts 1-8). Zero contact fields exist in the parsed menu.',
};

const MAX_BYTES = 1_000_000;
const DISTRICT_HREF_RE = /\/city_council\/district_([1-8])\.php$/iu;
const DISTRICT_TEXT_RE = /^District\s+([1-8])\s*:\s*(.+)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|st\.?\s*petersburg)\b/iu;

const IsoDateSchema = z.iso.date();

/**
 * Parses the City of St. Petersburg City Council HTML page into `DirectoryRow` entries for
 * Districts 1-8. Returns null if district entries are missing, conflicting, or count mismatches.
 */
export function parseStPeteCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = FL_STPETE_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seenDistricts = new Map<number, string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const hrefMatch = DISTRICT_HREF_RE.exec(href);
    if (hrefMatch?.[1] === undefined) continue;

    const text = words($(el).text());
    const textMatch = DISTRICT_TEXT_RE.exec(text);
    if (textMatch?.[1] === undefined || textMatch[2] === undefined) continue;

    const distNum = Number(textMatch[1]);
    if (distNum !== Number(hrefMatch[1])) return null;

    const rawName = words(textMatch[2]);
    const existing = seenDistricts.get(distNum);
    if (existing !== undefined) {
      if (existing.toLowerCase() !== rawName.toLowerCase()) return null;
      continue;
    }
    seenDistricts.set(distNum, rawName);

    const seat = `District ${String(distNum)}`;
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: FL_STPETE_COUNCIL.key,
        unit: { state: 'FL', name: 'St. Petersburg', kind: 'city', county: null },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${seat}: ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (seenDistricts.size === 0) return null;
  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;

  rows.sort((a, b) => {
    const na = Number((a.seat ?? '').replace(/\D+/gu, '')) || 0;
    const nb = Number((b.seat ?? '').replace(/\D+/gu, '')) || 0;
    return na - nb;
  });
  return { rows, unread };
}

/** Reads the City of St. Petersburg City Council directory through the fetcher. */
export async function readStPeteCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_STPETE_COUNCIL.key;
  const file = await fetchBody(ctx, FL_STPETE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseStPeteCouncilHtml(html, {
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

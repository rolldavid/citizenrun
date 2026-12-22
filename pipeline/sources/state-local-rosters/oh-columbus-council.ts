// Sitting elected members of the Columbus, Ohio City Council (Districts 1–9) from the official
// City of Columbus City Council Directory (`www.columbus.gov/Government/City-Council/Directory`).
//
// Reads only councilmember paragraphs linking to `/Government/City-Council/Councilmembers/...`
// with an explicit `District 1`..`District 9` title; legislative aides, legislative analysts,
// chiefs of staff, City Clerk's Office staff, phone numbers, and emails are never parsed or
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

export const SOURCE_IDS = ['oh-columbus-council'] as const;

export const OH_COLUMBUS_COUNCIL_URL = 'https://www.columbus.gov/Government/City-Council/Directory';
export const OH_COLUMBUS_SEAT_COUNT = 9;

export const OH_COLUMBUS_COUNCIL: DirectorySource = {
  key: 'oh-columbus-council',
  state: 'OH',
  name: 'Columbus City Council Directory',
  publisher: 'City of Columbus, Ohio',
  url: OH_COLUMBUS_COUNCIL_URL,
  hosts: ['www.columbus.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: OH_COLUMBUS_COUNCIL_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Columbus City Council directory covering all 9 district-mapped councilmembers. Strictly filters to councilmember profile links and drops staff, phone numbers, and email addresses at parse.',
};

const MAX_BYTES = 1_500_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office)\b/iu;

const SEAT_TITLE_RE =
  /^(Council\s+President|President\s+Pro\s+Tem|Councilmember)\s*[-–—]\s*District\s+([1-9])$/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Columbus City Council Directory HTML into sitting `DirectoryRow` entries for
 * Districts 1–9. Returns null if no valid councilmember rows are found or duplicate seats occur.
 */
export function parseOhColumbusCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seenDistricts = new Set<string>();
  const seenHolders = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const pEl of $('p').toArray()) {
    const p = $(pEl);
    const memberLink = p.find('strong a[href*="/Government/City-Council/Councilmembers/"]').first();
    if (memberLink.length === 0) continue;

    const rawName = words(memberLink.text());
    // Strip the member name and any email links to inspect only the title line.
    const cloned = p.clone();
    cloned.find('a[href^="mailto:"]').remove();
    cloned.find('strong').first().remove();
    const titleLines = cloned
      .html()
      ?.split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<div>${part}</div>`)('div').text()))
      .filter((line) => line !== '');
    const titleLine = titleLines?.[0] ?? '';

    const match = SEAT_TITLE_RE.exec(titleLine);
    if (match === null) {
      unread.push(`${rawName} | ${titleLine}`);
      continue;
    }

    const roleRaw = words(match[1] ?? '');
    const districtNum = match[2] ?? '';
    const seat = `District ${districtNum}`;
    if (seenDistricts.has(seat)) return null;
    seenDistricts.add(seat);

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

    const role = /^Councilmember$/iu.test(roleRaw) ? null : roleRaw;

    rows.push(
      directoryRow({
        directory: OH_COLUMBUS_COUNCIL.key,
        unit: { state: 'OH', name: 'Columbus', kind: 'city', county: 'Franklin' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Columbus City Council | ${rawName} | ${titleLine}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > OH_COLUMBUS_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads Columbus City Council sitting members through the fetcher. */
export async function readOhColumbusCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_COLUMBUS_COUNCIL.key;
  const file = await fetchBody(ctx, OH_COLUMBUS_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOhColumbusCouncilHtml(html, {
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

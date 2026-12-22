// Columbus, Ohio sitting elected City Council Members from the City of Columbus's official
// City Council page (`https://www.columbus.gov/Government/City-Council`). Under the Columbus
// City Charter, Columbus elects nine City Council Members representing Districts 1–9 (elected
// citywide with district residency) to four-year terms.
//
// Reads only the nine Councilmember cards (name, District 1–9, and Council President / President
// Pro Tem role); the Chief of Staff card and all phone/email fields are excluded.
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

export const OH_COLUMBUS_COUNCIL_URL = 'https://www.columbus.gov/Government/City-Council';
export const OH_COLUMBUS_SEAT_COUNT = 9;

export const OH_COLUMBUS_COUNCIL: DirectorySource = {
  key: 'oh-columbus-council',
  state: 'OH',
  name: 'City of Columbus City Council Directory',
  publisher: 'City of Columbus',
  url: OH_COLUMBUS_COUNCIL_URL,
  hosts: ['www.columbus.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence:
      'The footer privacy and disclaimer URL (/Privacy-Policy) answered 404 on 2026-12-22; robots.txt allows /Government/City-Council with no reading or reuse restriction.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Columbus page listing all 9 sitting elected City Councilmembers (Districts 1-9) plus Council President and President Pro Tem roles. Chief of Staff and contact fields are excluded.',
};

const MAX_BYTES = 1_500_000;
const SUBTITLE_RE =
  /^(Council\s+President|President\s+Pro\s+Tem|Councilmember)\s*,\s*District\s+([1-9])$/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|chief\s+of\s+staff)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Columbus City Council HTML into `DirectoryRow` entries for Districts 1–9.
 */
export function parseColumbusCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = OH_COLUMBUS_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const spans = $('span').toArray();
  if (spans.length === 0) return null;

  const seenDistricts = new Set<string>();
  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of spans) {
    const subtitle = words($(el).text());
    const match = SUBTITLE_RE.exec(subtitle);
    if (match?.[1] === undefined || match[2] === undefined) continue;

    const distNum = match[2];
    if (seenDistricts.has(distNum)) return null;
    seenDistricts.add(distNum);

    const seat = `District ${distNum}`;
    const rawTitle = words(match[1]);
    const role = /^Councilmember$/iu.test(rawTitle) ? null : rawTitle;

    // Member name lives in the same parent container immediately before the subtitle span.
    const parentText = words($(el).parent().text());
    const idx = parentText.lastIndexOf(subtitle);
    const rawName = idx > 0 ? words(parentText.slice(0, idx)) : '';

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

    const quote = role !== null ? `${holder.full} | ${role} | ${seat}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: OH_COLUMBUS_COUNCIL.key,
        unit: { state: 'OH', name: 'Columbus', kind: 'city', county: null },
        officeTitle: 'City Councilmember',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Columbus City Council directory. */
export async function readColumbusCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_COLUMBUS_COUNCIL.key;
  const file = await fetchBody(ctx, OH_COLUMBUS_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseColumbusCouncilHtml(html, {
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

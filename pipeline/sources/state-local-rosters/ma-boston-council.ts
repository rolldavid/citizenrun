// Boston, Massachusetts sitting elected City Councilors from the City of Boston's official
// City Council page (`https://www.boston.gov/departments/city-council`). Under the Boston City
// Charter, Boston elects 13 City Councilors (9 single-member districts and 4 at-large seats) to
// two-year terms.
//
// Reads only the City Council President and City Council Member directory links (member name,
// district or at-large seat, and president role); office address, phone, and email are ignored.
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

export const SOURCE_IDS = ['ma-boston-council'] as const;

export const MA_BOSTON_COUNCIL_URL = 'https://www.boston.gov/departments/city-council';
export const MA_BOSTON_SEAT_COUNT = 13;

export const MA_BOSTON_COUNCIL: DirectorySource = {
  key: 'ma-boston-council',
  state: 'MA',
  name: 'City of Boston City Council Directory',
  publisher: 'City of Boston',
  url: MA_BOSTON_COUNCIL_URL,
  hosts: ['www.boston.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.boston.gov/government/cabinets/innovation-and-technology/terms-use-and-privacy-policy-city-boston-digital',
    sentence:
      'The City of Boston Terms of Use and Privacy Policy note Massachusetts Public Records Law applicability and prohibit only unlawful or malicious interference, placing no restriction on reading or reusing published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Boston.gov City Council page listing all 13 sitting elected City Councilors (Districts 1-9 and 4 At-Large seats) and City Council President role. Zero contact data retained.',
};

const MAX_BYTES = 1_500_000;
const CARD_TEXT_RE =
  /^(.+?)\s+(?:(City\s+Council\s+President)\s*;\s*)?City\s+Councilor\s*,\s*(At-Large|District\s+[1-9])$/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|boston)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Boston City Council HTML into `DirectoryRow` entries for Districts 1–9 and
 * 4 At-Large seats.
 */
export function parseBostonCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = MA_BOSTON_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const links = $('a[href*="/departments/city-council/"]').toArray();
  if (links.length === 0) return null;

  const seenHrefs = new Set<string>();
  const seenDistricts = new Set<string>();
  let atLargeCount = 0;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of links) {
    const a = $(el);
    const href = words(a.attr('href') ?? '').toLowerCase();
    if (href === '' || seenHrefs.has(href)) continue;

    const text = words(a.text());
    const match = CARD_TEXT_RE.exec(text);
    if (match?.[1] === undefined || match[3] === undefined) continue;

    seenHrefs.add(href);
    const rawName = words(match[1]);
    const role = match[2] !== undefined ? words(match[2]) : null;
    const rawSeat = words(match[3]);

    let seat: string;
    if (/^At-Large$/iu.test(rawSeat)) {
      atLargeCount += 1;
      if (atLargeCount > 4) return null;
      seat = 'At-Large';
    } else {
      const distNum = rawSeat.replace(/^District\s+/iu, '');
      if (seenDistricts.has(distNum)) return null;
      seenDistricts.add(distNum);
      seat = `District ${distNum}`;
    }

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: MA_BOSTON_COUNCIL.key,
        unit: { state: 'MA', name: 'Boston', kind: 'city', county: null },
        officeTitle: 'City Councilor',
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

  const totalSeats = seenDistricts.size + atLargeCount;
  if (expectedCount !== null && totalSeats !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Boston City Council directory. */
export async function readBostonCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MA_BOSTON_COUNCIL.key;
  const file = await fetchBody(ctx, MA_BOSTON_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseBostonCouncilHtml(html, {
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

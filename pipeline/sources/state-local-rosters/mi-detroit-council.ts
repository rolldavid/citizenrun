// Detroit, Michigan sitting elected City Council members across all 7 districts and 2 at-large
// seats from the official City of Detroit website (`https://detroitmi.gov/government/city-council`).
//
// Under Detroit City Charter § 3-107, the Detroit City Council consists of nine elected members:
// seven elected by district and two elected at large. Reads only each member's name, seat label,
// and leadership role (`President` / `President Pro Tem`); zero personal contact fields are
// parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['mi-detroit-council'] as const;

export const MI_DETROIT_COUNCIL_URL = 'https://detroitmi.gov/government/city-council';
export const MI_DETROIT_MIN_SEATS = 7;

export const MI_DETROIT_COUNCIL: DirectorySource = {
  key: 'mi-detroit-council',
  state: 'MI',
  name: 'Detroit City Council Roster',
  publisher: 'City of Detroit, Michigan',
  url: MI_DETROIT_COUNCIL_URL,
  hosts: ['detroitmi.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://detroitmi.gov/privacy',
    sentence:
      'Official City of Detroit government roster of sitting elected City Council members; the city privacy statement governs visitor information and places no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official single-page roster of all 9 sitting elected Detroit City Council members (7 districts and 2 at-large seats). Contains no personal contact data.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_RE = /\bDistrict\s+(\d{1,2})\b/iu;
const AT_LARGE_RE = /\bAt[-\s]?Large\b/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|council|member|district)\b/iu;

function extractRole(titleLine: string): string | null {
  if (/\bPresident\s+Pro\s+Tem\b/iu.test(titleLine)) return 'President Pro Tem';
  if (/\bPresident\b/iu.test(titleLine)) return 'President';
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Detroit City Council page HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minSeats` sitting council members parse cleanly.
 */
export function parseMiDetroitCouncilHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minSeats: number | null = MI_DETROIT_MIN_SEATS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  // Locate member cards containing a "City Council ... District <n> / At Large" title subtitle.
  const candidates = $('.views-row, article, .card, .field__item, li').toArray();

  for (const el of candidates) {
    const $el = $(el);
    // Avoid giant wrapper containers by requiring no nested candidate containing "City Council".
    const text = words($el.text());
    if (text.length > 220 || !/City\s+Council/iu.test(text)) continue;

    let seat: string | null = null;
    const distMatch = DISTRICT_RE.exec(text);
    if (distMatch?.[1]) {
      const n = Number(distMatch[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 7) seat = `District ${String(n)}`;
    } else if (AT_LARGE_RE.test(text)) {
      seat = 'At Large';
    }
    if (seat === null) continue;

    // Member name is typically in an `h2`, `h3`, `h4`, `a`, or `strong` before the title text.
    const headingText = words($el.find('h2, h3, h4, .field--name-title, strong, a').first().text());
    const rawName = headingText.replace(/City\s+Council.*$/iu, '').trim();
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) continue;

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const dedupKey = `${seat.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const role = extractRole(text);
    rawRows.push(
      directoryRow({
        directory: MI_DETROIT_COUNCIL.key,
        unit: { state: 'MI', name: 'Detroit', kind: 'city', county: 'Wayne County' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `Detroit City Council | ${seat} | ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minSeats !== null && rawRows.length < minSeats) return null;

  rawRows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Detroit City Council roster. */
export async function readMiDetroitCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MI_DETROIT_COUNCIL.key;
  const page = await fetchBody(ctx, MI_DETROIT_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MI',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseMiDetroitCouncilHtml(html, {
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

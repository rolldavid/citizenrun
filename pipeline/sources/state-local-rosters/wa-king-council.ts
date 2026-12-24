// King County, Washington sitting elected Metropolitan King County Councilmembers across all 9
// council districts from the official King County website
// (`https://kingcounty.gov/en/dept/council/governance-leadership/county-council/councilmembers-districts`).
//
// Under the King County Charter, the Metropolitan King County Council consists of nine members
// elected by single-member district for staggered four-year terms. Reads only each member's name,
// district label, and explicit ISO term dates (`Current term: <start> through <end>`); phone
// numbers and email links are never parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['wa-king-council'] as const;

export const WA_KING_COUNCIL_URL =
  'https://kingcounty.gov/en/dept/council/governance-leadership/county-council/councilmembers-districts';
export const WA_KING_MIN_SEATS = 7;

export const WA_KING_COUNCIL: DirectorySource = {
  key: 'wa-king-council',
  state: 'WA',
  name: 'Metropolitan King County Council Roster',
  publisher: 'King County, Washington',
  url: WA_KING_COUNCIL_URL,
  hosts: ['kingcounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://kingcounty.gov/en/shared-topics/about-king-county/website/terms-of-use',
    sentence:
      'Official King County government directory of elected county councilmembers; the Terms of Use cite the Washington Public Records Act and place no restriction on automated reading of public officeholder rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termStart', 'termEnd', 'selection'],
  notes:
    'Official single-page roster of all 9 sitting elected Metropolitan King County Councilmembers with exact current term dates. Phone numbers and email addresses are discarded at parse.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const DISTRICT_RE = /^District\s+(\d{1,2})$/iu;
const TERM_RANGE_RE =
  /([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})\s+(?:through|to|-|–|—)\s+([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|councilmember|district)\b/iu;

function toIsoDate(monthText: string, dayText: string, yearText: string): string | null {
  const mm = MONTHS[monthText.toLowerCase()];
  if (mm === undefined) return null;
  const dd = String(Number(dayText)).padStart(2, '0');
  const iso = `${yearText}-${mm}-${dd}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/**
 * Parses the Metropolitan King County Council directory HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minSeats` districts parse cleanly.
 */
export function parseWaKingCouncilHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minSeats: number | null = WA_KING_MIN_SEATS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const districtHeadings = $('h3').toArray();
  if (districtHeadings.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenDistricts = new Set<number>();

  for (const h3 of districtHeadings) {
    const $h3 = $(h3);
    const distMatch = DISTRICT_RE.exec(words($h3.text()));
    if (!distMatch?.[1]) continue;
    const distNum = Number(distMatch[1]);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > 9) continue;
    if (seenDistricts.has(distNum)) continue;

    // Name is in the immediately preceding `<p>` containing `a.btn-rte` (or `a`).
    const prevP = $h3.prevAll('p').first();
    const rawName = words(prevP.find('a').first().text() || prevP.text());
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

    // Look for "Current term: <start> through <end>" in the following sibling paragraphs before the next h3.
    let termStart: string | null = null;
    let termEnd: string | null = null;
    for (const sib of $h3.nextUntil('h3').toArray()) {
      const sibText = words($(sib).text());
      const tm = TERM_RANGE_RE.exec(sibText);
      if (tm?.[1] && tm[2] && tm[3] && tm[4] && tm[5] && tm[6]) {
        termStart = toIsoDate(tm[1], tm[2], tm[3]);
        termEnd = toIsoDate(tm[4], tm[5], tm[6]);
        break;
      }
    }

    seenDistricts.add(distNum);
    const seat = `District ${String(distNum)}`;
    const termPart = termStart && termEnd ? ` | ${termStart} to ${termEnd}` : '';
    rawRows.push(
      directoryRow({
        directory: WA_KING_COUNCIL.key,
        unit: { state: 'WA', name: 'King County', kind: 'county', county: null },
        officeTitle: 'County Council',
        bodyName: 'Metropolitan King County Council',
        seat,
        holder,
        termStart,
        termEnd,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `King County Council | ${seat} | ${holder.full}${termPart}`,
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

/** Fetches and parses the Metropolitan King County Council roster. */
export async function readWaKingCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_KING_COUNCIL.key;
  const page = await fetchBody(ctx, WA_KING_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseWaKingCouncilHtml(html, {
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

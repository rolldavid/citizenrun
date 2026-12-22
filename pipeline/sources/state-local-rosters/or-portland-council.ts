// Portland, Oregon sitting elected City Councilors from the City of Portland's official
// Council Offices directory (`https://www.portland.gov/council/council-contact-list`). Under the
// Portland City Charter as amended in 2022, Portland elects 12 City Councilors across four
// three-member districts (Districts 1–4).
//
// Reads only each district heading and the leading `Councilor <Name>` prefix of each councilor
// entry; all email addresses and office staff lines are dropped at parse and never retained.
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

export const SOURCE_IDS = ['or-portland-council'] as const;

export const OR_PORTLAND_COUNCIL_URL = 'https://www.portland.gov/council/council-contact-list';
export const OR_PORTLAND_SEAT_COUNT = 12;

export const OR_PORTLAND_COUNCIL: DirectorySource = {
  key: 'or-portland-council',
  state: 'OR',
  name: 'City of Portland City Council Directory',
  publisher: 'City of Portland',
  url: OR_PORTLAND_COUNCIL_URL,
  hosts: ['www.portland.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.portland.gov/help/about/privacy',
    sentence:
      'The City of Portland Privacy Policy governs visitor analytics and public records only and places no restriction on reading or reusing published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Portland.gov City Council directory listing all 12 sitting elected City Councilors (3 members each across Districts 1-4). Email addresses and staff lines are dropped at parse.',
};

const MAX_BYTES = 1_000_000;
const DISTRICT_HEADING_RE = /^District\s+([1-4])$/iu;
const COUNCILOR_LINE_RE = /^Councilor\s+(.+?)\s+[-–—]\s+/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|portland|staff)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Portland Council Offices directory HTML into `DirectoryRow` entries for all
 * 12 City Councilors across Districts 1–4.
 */
export function parsePortlandCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = OR_PORTLAND_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const blocks = $('main p, main h2, main h3, article p, article h2, article h3').toArray();
  if (blocks.length === 0) return null;

  let currentDistrict: string | null = null;
  const districtCounts = new Map<string, number>();
  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of blocks) {
    const text = words($(el).text());
    if (text === '') continue;

    const distMatch = DISTRICT_HEADING_RE.exec(text);
    if (distMatch?.[1] !== undefined) {
      currentDistrict = `District ${distMatch[1]}`;
      continue;
    }

    if (currentDistrict === null) continue;
    const councilorMatch = COUNCILOR_LINE_RE.exec(text);
    if (councilorMatch?.[1] === undefined) continue;

    const rawName = words(councilorMatch[1]);
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${currentDistrict} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${currentDistrict} | ${rawName}`);
      continue;
    }

    const nameKeyLower = holder.full.toLowerCase();
    if (seenNames.has(nameKeyLower)) continue;
    seenNames.add(nameKeyLower);

    const nextCount = (districtCounts.get(currentDistrict) ?? 0) + 1;
    if (nextCount > 3) return null;
    districtCounts.set(currentDistrict, nextCount);

    rows.push(
      directoryRow({
        directory: OR_PORTLAND_COUNCIL.key,
        unit: { state: 'OR', name: 'Portland', kind: 'city', county: null },
        officeTitle: 'City Councilor',
        bodyName: 'City Council',
        seat: currentDistrict,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${holder.full} | ${currentDistrict}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Portland City Council directory. */
export async function readPortlandCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_PORTLAND_COUNCIL.key;
  const file = await fetchBody(ctx, OR_PORTLAND_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OR',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parsePortlandCouncilHtml(html, {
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

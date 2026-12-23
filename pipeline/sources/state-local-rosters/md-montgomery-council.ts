// Montgomery County, Maryland sitting elected County Councilmembers from the Montgomery County
// Council's official Councilmembers directory
// (`https://www.montgomerycountymd.gov/government/legislative-branch/county-council/councilmembers`).
//
// Under the Montgomery County Charter, voters elect 11 County Councilmembers (7 single-member
// council districts and 4 at-large seats) to four-year terms. Reads only each member card's
// name, leadership role, and district/at-large label; email links and committee contact details
// are dropped at parse.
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

export const SOURCE_IDS = ['md-montgomery-council'] as const;

export const MD_MONTGOMERY_COUNCIL_URL =
  'https://www.montgomerycountymd.gov/government/legislative-branch/county-council/councilmembers';
export const MD_MONTGOMERY_SEAT_COUNT = 11;

export const MD_MONTGOMERY_COUNCIL: DirectorySource = {
  key: 'md-montgomery-council',
  state: 'MD',
  name: 'Montgomery County Council Members Directory',
  publisher: 'Montgomery County, Maryland',
  url: MD_MONTGOMERY_COUNCIL_URL,
  hosts: ['www.montgomerycountymd.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.montgomerycountymd.gov/government/policies/privacy-policy',
    sentence:
      'Montgomery County privacy policy reflects Maryland Public Information Act disclosures with no restriction on automated reading or reuse of published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Montgomery County Council directory covering all 11 sitting elected County Councilmembers (Districts 1–7 and 4 At-Large seats); carries zero personal contact data.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const SEAT_HEADING_RE = /^(District\s+[1-7]|At\s*[-–—]\s*Large)$/iu;
const LEADERSHIP_RE = /^(.+?),\s*(Council\s+President|President|Vice\s+President)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|committees|email)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Montgomery County Council Councilmembers page HTML into `DirectoryRow` entries for
 * Districts 1–7 and all 4 At-Large seats. Each member card renders `<h2>Name[, Role]</h2>`
 * immediately followed by `<h3>District <1-7> | At-Large</h3>`.
 */
export function parseMontgomeryCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = MD_MONTGOMERY_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seenDistricts = new Set<string>();
  const seenNames = new Set<string>();
  let atLargeCount = 0;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('h2').toArray()) {
    const nextHeading = $(el).next('h3');
    if (nextHeading.length === 0) continue;
    const rawSeat = words(nextHeading.text());
    if (!SEAT_HEADING_RE.test(rawSeat)) continue;

    let rawName = words($(el).text()).replace(/\s*-\s+/gu, '-');
    let role: string | null = null;
    const roleMatch = LEADERSHIP_RE.exec(rawName);
    if (roleMatch !== null) {
      rawName = words(roleMatch[1] ?? '');
      role = words(roleMatch[2] ?? '');
    }

    let seat: string;
    const distMatch = /^District\s+([1-7])$/iu.exec(rawSeat);
    if (distMatch !== null) {
      const num = distMatch[1] ?? '';
      if (seenDistricts.has(num)) return null;
      seenDistricts.add(num);
      seat = `District ${num}`;
    } else {
      atLargeCount += 1;
      if (atLargeCount > 4) return null;
      seat = 'At-Large';
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const nameKeyLower = holder.full.toLowerCase();
    if (seenNames.has(nameKeyLower)) continue;
    seenNames.add(nameKeyLower);

    rows.push(
      directoryRow({
        directory: MD_MONTGOMERY_COUNCIL.key,
        unit: { state: 'MD', name: 'Montgomery County', kind: 'county', county: null },
        officeTitle: 'County Council Member',
        bodyName: 'County Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${rawName}${role ? `, ${role}` : ''} | ${seat}`,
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

/** Reads the Montgomery County Council directory through the fetcher. */
export async function readMontgomeryCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MD_MONTGOMERY_COUNCIL.key;
  const file = await fetchBody(ctx, MD_MONTGOMERY_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMontgomeryCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

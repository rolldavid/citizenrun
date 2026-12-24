// East Providence, Rhode Island sitting elected City Council members from the City of East
// Providence's official roster (`https://eastprovidenceri.gov/mayor-council`). Under the East
// Providence City Charter, voters elect 5 City Council members (1 At-Large and 4 Ward seats).
//
// Reads only `.adminOfficerListing-item` cards (`h2.adminOfficerListing--fullName` and
// `.adminOfficerListing--district`), stripping title prefixes (`Council President`, `Council Vice
// President`, `Councilman`, `Councilwoman`) and preserving leadership roles. Zero contact data.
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

export const SOURCE_IDS = ['ri-eastprovidence-council'] as const;

export const RI_EASTPROV_COUNCIL_URL = 'https://eastprovidenceri.gov/mayor-council';
export const RI_EASTPROV_SEAT_COUNT = 5;

export const RI_EASTPROV_COUNCIL: DirectorySource = {
  key: 'ri-eastprovidence-council',
  state: 'RI',
  name: 'City of East Providence City Council Directory',
  publisher: 'City of East Providence, Rhode Island',
  url: RI_EASTPROV_COUNCIL_URL,
  hosts: ['eastprovidenceri.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official East Providence, RI City Council listing covering all 5 sitting elected members (At-Large and Wards 1-4) plus President/Vice President roles. Zero contact data retained.',
};

const MAX_BYTES = 1_500_000;
const TITLE_PREFIX_RE =
  /^(Council\s+Vice\s+President|Council\s+President|Councilwoman|Councilman|Councilmember|Councilor)\s+(.+)$/iu;
const SEAT_RE = /^(At-Large|Ward\s+[1-4])$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|ward)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the East Providence, RI City Council page into `DirectoryRow` entries for all 5 seats.
 */
export function parseRiEastProvidenceCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = RI_EASTPROV_SEAT_COUNT - 1,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.adminOfficerListing-item').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenSeats = new Set<string>();

  for (const card of cards) {
    const fullHeading = words($(card).find('.adminOfficerListing--fullName').first().text());
    const rawSeat = words($(card).find('.adminOfficerListing--district').first().text());
    if (fullHeading === '' || rawSeat === '') continue;

    const seatMatch = SEAT_RE.exec(rawSeat);
    if (seatMatch?.[1] === undefined) continue;
    const seat = /^At-Large$/iu.test(seatMatch[1])
      ? 'At-Large'
      : `Ward ${seatMatch[1].replace(/^Ward\s+/iu, '')}`;

    if (seenSeats.has(seat)) return null;

    let rawName = fullHeading;
    let role: string | null = null;
    const prefixMatch = TITLE_PREFIX_RE.exec(fullHeading);
    if (prefixMatch !== null) {
      const prefix = words(prefixMatch[1] ?? '');
      rawName = words(prefixMatch[2] ?? '');
      if (/^Council\s+(?:Vice\s+)?President$/iu.test(prefix)) {
        role = prefix;
      }
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${fullHeading}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${fullHeading}`);
      continue;
    }

    seenSeats.add(seat);
    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: RI_EASTPROV_COUNCIL.key,
        unit: { state: 'RI', name: 'East Providence', kind: 'city', county: 'Providence County' },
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

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()));
  return { rows, unread };
}

/** Fetches and parses the City of East Providence City Council directory. */
export async function readRiEastProvidenceCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = RI_EASTPROV_COUNCIL.key;
  const file = await fetchBody(ctx, RI_EASTPROV_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'RI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseRiEastProvidenceCouncilHtml(html, {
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

// Las Vegas sitting elected Mayor and City Council Members from the City of Las Vegas official
// Mayor & City Council directory (`www.lasvegasnevada.gov/Government/Mayor-City-Council`).
// Under the Las Vegas City Charter, voters elect the Mayor at large and six Council Members from
// Wards 1 through 6 to four-year terms.
//
// Reads only each `.mayor-council-content` card's `<h2>` member name and `<p>` office/ward line;
// no contact fields exist on the directory cards.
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

export const SOURCE_IDS = ['nv-las-vegas-council'] as const;

export const NV_LAS_VEGAS_COUNCIL_URL =
  'https://www.lasvegasnevada.gov/Government/Mayor-City-Council';
export const NV_LAS_VEGAS_SEAT_COUNT = 7;

export const NV_LAS_VEGAS_COUNCIL: DirectorySource = {
  key: 'nv-las-vegas-council',
  state: 'NV',
  name: 'City of Las Vegas Mayor & City Council Directory',
  publisher: 'City of Las Vegas',
  url: NV_LAS_VEGAS_COUNCIL_URL,
  hosts: ['www.lasvegasnevada.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.lasvegasnevada.gov/Government/Departments/City-Attorney/Privacy-Policy',
    sentence:
      'City of Las Vegas Privacy Policy notes Nevada public records handling with no restriction on reading or reusing published elected official directories.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Las Vegas Mayor & City Council directory listing the sitting Mayor and all 6 Ward Council Members (Wards 1-6) with Mayor Pro Tem leadership role. Zero contact data on cards.',
};

const MAX_BYTES = 1_000_000;
const MAYOR_RE = /^Mayor$/iu;
const WARD_RE = /^(?:(Mayor\s+Pro\s+Tem)|Council(?:man|woman|member|person))\s+Ward\s+([1-6])$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|mayor|council|ward|las\s+vegas)\b/iu;

const IsoDateSchema = z.iso.date();

/**
 * Parses the City of Las Vegas Mayor & City Council HTML page into `DirectoryRow` entries
 * for the Mayor and Wards 1-6. Returns null if cards are missing, duplicated, or count mismatches.
 */
export function parseLasVegasCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = NV_LAS_VEGAS_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.mayor-council-content').toArray();
  if (cards.length === 0) return null;

  const seenSlots = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.find('h2').first().text());
    const rawOffice = words(card.find('p').first().text());
    if (rawName === '' || rawOffice === '') continue;

    let slotKey: string;
    let officeTitle: 'Mayor' | 'City Council Member';
    let bodyName: string | null;
    let seat: string | null;
    let role: string | null = null;

    if (MAYOR_RE.test(rawOffice)) {
      slotKey = 'mayor';
      officeTitle = 'Mayor';
      bodyName = null;
      seat = null;
    } else {
      const wardMatch = WARD_RE.exec(rawOffice);
      if (wardMatch?.[2] === undefined) {
        unread.push(`${rawName} | ${rawOffice}`);
        continue;
      }
      slotKey = `ward:${wardMatch[2]}`;
      officeTitle = 'City Council Member';
      bodyName = 'City Council';
      seat = `Ward ${wardMatch[2]}`;
      if (wardMatch[1] !== undefined) role = 'Mayor Pro Tem';
    }

    if (seenSlots.has(slotKey)) return null;
    seenSlots.add(slotKey);

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${rawOffice} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${rawOffice} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: NV_LAS_VEGAS_COUNCIL.key,
        unit: { state: 'NV', name: 'Las Vegas', kind: 'city', county: null },
        officeTitle,
        bodyName,
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${rawName} | ${rawOffice}`,
        readOn: source.readOn,
      }),
    );
  }

  if (seenSlots.size === 0) return null;
  if (expectedCount !== null && seenSlots.size !== expectedCount) return null;

  rows.sort((a, b) => {
    if (a.officeTitle === 'Mayor' && b.officeTitle !== 'Mayor') return -1;
    if (b.officeTitle === 'Mayor' && a.officeTitle !== 'Mayor') return 1;
    const na = Number((a.seat ?? '').replace(/\D+/gu, '')) || 0;
    const nb = Number((b.seat ?? '').replace(/\D+/gu, '')) || 0;
    return na - nb;
  });
  return { rows, unread };
}

/** Reads the City of Las Vegas Mayor & City Council directory through the fetcher. */
export async function readLasVegasCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NV_LAS_VEGAS_COUNCIL.key;
  const file = await fetchBody(ctx, NV_LAS_VEGAS_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NV',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseLasVegasCouncilHtml(html, {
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

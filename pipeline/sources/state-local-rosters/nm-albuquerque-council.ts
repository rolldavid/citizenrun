// Sitting elected members of the Albuquerque City Council (Districts 1–9) from the official
// City of Albuquerque Find Your Councilor directory (`www.cabq.gov/council/find-your-councilor`).
//
// Reads only the district navigation items (`li.section-district-N a`) containing
// `<Name> - District N`; no contact details are parsed or retained.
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

export const SOURCE_IDS = ['nm-albuquerque-council'] as const;

export const NM_ALBUQUERQUE_COUNCIL_URL = 'https://www.cabq.gov/council/find-your-councilor';
export const NM_ALBUQUERQUE_SEAT_COUNT = 9;

export const NM_ALBUQUERQUE_COUNCIL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NM',
  name: 'Albuquerque City Council Directory',
  publisher: 'City of Albuquerque',
  url: NM_ALBUQUERQUE_COUNCIL_URL,
  hosts: ['www.cabq.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cabq.gov/abq-data/abq-data-disclaimer-1',
    sentence:
      'The City of Albuquerque data disclaimer provides open access to city data with no restriction on automated reading or reuse of public council rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Albuquerque City Council directory covering Districts 1–9. Reads only councilor names and district labels.',
};

const MAX_BYTES = 500_000;
const DISTRICT_ITEM_RE = /^(.+?)\s*[-–—]\s*District\s+([1-9])$/iu;
const PREFIX_RE = /^(?:City\s+)?Councilor\s+/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Albuquerque City Council directory HTML into sitting `DirectoryRow` entries.
 */
export function parseNmAlbuquerqueCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const items = $('li[class*="section-district-"] > a').toArray();
  if (items.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of items) {
    const label = words($(el).text());
    const match = DISTRICT_ITEM_RE.exec(label);
    if (match === null) continue;

    const seat = `District ${match[2] ?? ''}`;
    if (seenSeats.has(seat)) continue;
    seenSeats.add(seat);

    const rawName = words((match[1] ?? '').replace(PREFIX_RE, ''));
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${label}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${label}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: NM_ALBUQUERQUE_COUNCIL.key,
        unit: { state: 'NM', name: 'Albuquerque', kind: 'city', county: 'Bernalillo' },
        officeTitle: 'City Councilor',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Albuquerque City Council | ${label}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > NM_ALBUQUERQUE_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads Albuquerque City Council sitting members through the fetcher. */
export async function readNmAlbuquerqueCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NM_ALBUQUERQUE_COUNCIL.key;
  const file = await fetchBody(ctx, NM_ALBUQUERQUE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NM',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNmAlbuquerqueCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 5) {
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

// Sitting elected members of the Dane County Board of Supervisors (Districts 1–37) from the
// official Dane County Board Supervisor Directory (`board.danecounty.gov/Supervisors`).
//
// Reads only each supervisor card's district label (`District N`) and supervisor name link
// (`/supervisors/Detail/<N>`). No personal contact details are present or retained.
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

export const SOURCE_IDS = ['wi-dane-supervisors'] as const;

export const WI_DANE_SUPERVISORS_URL = 'https://board.danecounty.gov/Supervisors';
export const WI_DANE_SEAT_COUNT = 37;

export const WI_DANE_SUPERVISORS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WI',
  name: 'Dane County Board of Supervisors Directory',
  publisher: 'Dane County, Wisconsin',
  url: WI_DANE_SUPERVISORS_URL,
  hosts: ['board.danecounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Dane County Board of Supervisors directory covering all 37 supervisory districts. Reads only district labels and supervisor names.',
};

const MAX_BYTES = 500_000;
const DISTRICT_RE = /^District\s+([1-9]|[12]\d|3[0-7])$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function seatNumber(seat: string | null): number {
  const m = /\d+/u.exec(seat ?? '');
  return m ? Number(m[0]) : 999;
}

/**
 * Parses the Dane County Board of Supervisors directory HTML into sitting `DirectoryRow` entries.
 */
export function parseWiDaneSupervisorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.card-body').toArray();
  if (cards.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawDistrict = words(card.find('p').first().text());
    const match = DISTRICT_RE.exec(rawDistrict);
    if (match === null) continue;

    const seat = `District ${match[1] ?? ''}`;
    if (seenSeats.has(seat)) return null;
    seenSeats.add(seat);

    const rawName = words(card.find('a[href*="/supervisors/Detail/"]').first().text());
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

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

    rows.push(
      directoryRow({
        directory: WI_DANE_SUPERVISORS.key,
        unit: { state: 'WI', name: 'Dane County', kind: 'county', county: null },
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Dane County Board of Supervisors | ${seat} | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > WI_DANE_SEAT_COUNT) return null;
  rows.sort((a, b) => seatNumber(a.seat) - seatNumber(b.seat));
  return { rows, unread };
}

/** Reads Dane County Board of Supervisors sitting members through the fetcher. */
export async function readWiDaneSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_DANE_SUPERVISORS.key;
  const file = await fetchBody(ctx, WI_DANE_SUPERVISORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWiDaneSupervisorsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 30) {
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

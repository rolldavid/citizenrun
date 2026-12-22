// City of Charlotte sitting elected Mayor and 11 City Council Members (4 At Large and 7 single-
// member Districts, Charter S.L. 2000-26 secs. 2.01-2.03) from the official City of Charlotte
// City Council page (`www.charlottenc.gov/City-Government/Leadership/City-Council`).
//
// Reads only sitting member names, seats (`At Large`, `District 1`..`District 7`), and
// leadership roles (`Mayor`, `Mayor Pro Tem`); contact data is never retained.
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

export const SOURCE_IDS = ['nc-charlotte-council'] as const;

export const NC_CHARLOTTE_COUNCIL_URL =
  'https://www.charlottenc.gov/City-Government/Leadership/City-Council';
export const CHARLOTTE_DISTRICT_COUNT = 7;

export const NC_CHARLOTTE_COUNCIL: DirectorySource = {
  key: 'nc-charlotte-council',
  state: 'NC',
  name: 'City of Charlotte Mayor and City Council',
  publisher: 'City of Charlotte',
  url: NC_CHARLOTTE_COUNCIL_URL,
  hosts: ['www.charlottenc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.charlottenc.gov/City-Government/Privacy-and-Legal-Notices',
    sentence:
      'City of Charlotte Privacy and Legal Notices state standard no-warranty disclaimers with no restriction on automated reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termYears',
    'selection',
    'bodyPage',
  ],
  notes:
    'Official City of Charlotte page listing the sitting Mayor, four At-Large Council Members, and seven District Council Members. Contact information is never retained.',
};

const MAX_BYTES = 1_500_000;

const TILE_PATTERN =
  /^(.+?)\s+(Mayor\s+Pro\s+Tem\s+At\s+Large|At\s+Large|District\s+([1-7])|Mayor)$/iu;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|district|council|member|mayor|city|manager|attorney|clerk)\b/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Charlotte City Council HTML tiles into `DirectoryRow` entries.
 * Returns null if fewer than `expectedMin` valid officials are found or if a district seat is
 * claimed more than once.
 */
export function parseCharlotteCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedMin = 8,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seenNames = new Set<string>();
  const seenSingleSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('a.tile-menu-item').toArray()) {
    const text = words($(el).text());
    const match = TILE_PATTERN.exec(text);
    if (match === null) continue;

    const rawName = words(match[1] ?? '');
    const rawSeatPart = words(match[2] ?? '');
    const districtStr = match[3];

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${rawSeatPart} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${rawSeatPart} | ${rawName}`);
      continue;
    }

    const lowerName = holder.full.toLowerCase();
    if (seenNames.has(lowerName)) continue;

    if (/^mayor$/iu.test(rawSeatPart)) {
      if (seenSingleSeats.has('mayor')) return null;
      seenSingleSeats.add('mayor');
      seenNames.add(lowerName);
      rows.push(
        directoryRow({
          directory: NC_CHARLOTTE_COUNCIL.key,
          unit: { state: 'NC', name: 'Charlotte', kind: 'city', county: null },
          officeTitle: 'Mayor',
          holder,
          termYears: 2,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `Charlotte | Mayor | ${rawName}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }

    if (districtStr !== undefined) {
      const districtNum = Number.parseInt(districtStr, 10);
      if (
        !Number.isInteger(districtNum) ||
        districtNum < 1 ||
        districtNum > CHARLOTTE_DISTRICT_COUNT
      ) {
        continue;
      }
      const seat = `District ${String(districtNum)}`;
      if (seenSingleSeats.has(seat)) return null;
      seenSingleSeats.add(seat);
      seenNames.add(lowerName);
      rows.push(
        directoryRow({
          directory: NC_CHARLOTTE_COUNCIL.key,
          unit: { state: 'NC', name: 'Charlotte', kind: 'city', county: null },
          officeTitle: 'City Council',
          bodyName: 'City Council',
          seat,
          holder,
          termYears: 2,
          selection: 'elected',
          bodyPage: source.sourceUrl,
          sourceUrl: source.sourceUrl,
          quote: `Charlotte City Council | ${seat} | ${rawName}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }

    // At Large (optionally with Mayor Pro Tem leadership role)
    const role = /^mayor\s+pro\s+tem\b/iu.test(rawSeatPart) ? 'Mayor Pro Tem' : null;
    seenNames.add(lowerName);
    rows.push(
      directoryRow({
        directory: NC_CHARLOTTE_COUNCIL.key,
        unit: { state: 'NC', name: 'Charlotte', kind: 'city', county: null },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: 'At Large',
        holder,
        role,
        termYears: 2,
        selection: 'elected',
        bodyPage: source.sourceUrl,
        sourceUrl: source.sourceUrl,
        quote: `Charlotte City Council | ${rawSeatPart} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < expectedMin) return null;

  rows.sort((a, b) => {
    const rank = (r: DirectoryRow): string => {
      if (r.officeTitle === 'Mayor') return '0';
      if (r.seat === 'At Large') return `1|${(r.holder?.full ?? '').toLowerCase()}`;
      return `2|${r.seat ?? ''}`;
    };
    return byteOrder(rank(a), rank(b));
  });
  return { rows, unread: withoutContact(unread) };
}

/** Reads the City of Charlotte City Council page through the fetcher. */
export async function readCharlotteCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NC_CHARLOTTE_COUNCIL.key;
  const file = await fetchBody(ctx, NC_CHARLOTTE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCharlotteCouncilHtml(html, {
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

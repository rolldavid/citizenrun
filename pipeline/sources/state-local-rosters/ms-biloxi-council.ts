// Biloxi, Mississippi sitting elected City Council members from the City of Biloxi's official City
// Council page (`https://biloxi.ms.us/departments/city-council/`). Under the Biloxi Mayor-Council
// charter, voters elect 7 City Council members from single-member Wards 1-7 to four-year terms.
//
// Reads only the `.CityCouncilTable` ward cells (`Ward <N>` + councilmember link name); office
// staff, phone numbers, and street addresses printed elsewhere on the page are never parsed.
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

export const SOURCE_IDS = ['ms-biloxi-council'] as const;

export const MS_BILOXI_COUNCIL_URL = 'https://biloxi.ms.us/departments/city-council/';
export const MS_BILOXI_SEAT_COUNT = 7;

export const MS_BILOXI_COUNCIL: DirectorySource = {
  key: 'ms-biloxi-council',
  state: 'MS',
  name: 'City of Biloxi City Council Directory',
  publisher: 'City of Biloxi, Mississippi',
  url: MS_BILOXI_COUNCIL_URL,
  hosts: ['biloxi.ms.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://biloxi.ms.us/privacy-policy/',
    sentence:
      'City of Biloxi Privacy Policy covers website visitor privacy with no restriction on reading or reusing published municipal council rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of Biloxi, MS City Council table listing all 7 sitting elected Ward Council Members (Wards 1-7). Ignores council clerk staff and office contact info.',
};

const MAX_BYTES = 1_500_000;
const WARD_CELL_RE = /^Ward\s+([1-7])\s+(.+)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|ward|clerk|staff)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Biloxi `.CityCouncilTable` into `DirectoryRow` entries for Wards 1-7.
 */
export function parseMsBiloxiCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = MS_BILOXI_SEAT_COUNT - 1,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cells = $('.CityCouncilTable > div > div').toArray();
  if (cells.length === 0) return null;

  const seenWards = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const cell of cells) {
    const spacedHtml = ($(cell).html() ?? '').replace(/<br\b[^>]*>/giu, ' ');
    const text = words(load(`<div>${spacedHtml}</div>`).text());
    const match = WARD_CELL_RE.exec(text);
    if (match?.[1] === undefined || match[2] === undefined) continue;

    const seat = `Ward ${match[1]}`;
    if (seenWards.has(seat)) return null;

    const rawName = words(match[2]).replace(/^Dr\.?\s+/iu, '');
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${text}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${text}`);
      continue;
    }

    seenWards.add(seat);
    rows.push(
      directoryRow({
        directory: MS_BILOXI_COUNCIL.key,
        unit: { state: 'MS', name: 'Biloxi', kind: 'city', county: 'Harrison County' },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${seat} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Fetches and parses the City of Biloxi City Council directory. */
export async function readMsBiloxiCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MS_BILOXI_COUNCIL.key;
  const file = await fetchBody(ctx, MS_BILOXI_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MS',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMsBiloxiCouncilHtml(html, {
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

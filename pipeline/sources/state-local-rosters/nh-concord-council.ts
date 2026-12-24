// Concord, New Hampshire sitting elected Mayor and City Councilors from the City of Concord's
// official City Council page (`https://www.concordnh.gov/282/City-Council`). Under the Concord
// City Charter, voters elect a Mayor, 10 Ward Councilors (Wards 1-10), and 4 At-Large Councilors.
//
// Reads only the `Mayor`, `Ward Councilors`, and `At-Large Councilors` lists under `Members`;
// personal contact details, street addresses, phone numbers, and emails are never parsed.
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

export const SOURCE_IDS = ['nh-concord-council'] as const;

export const NH_CONCORD_COUNCIL_URL = 'https://www.concordnh.gov/282/City-Council';
export const NH_CONCORD_MIN_OFFICIALS = 14;

export const NH_CONCORD_COUNCIL: DirectorySource = {
  key: 'nh-concord-council',
  state: 'NH',
  name: 'City of Concord Mayor and City Council Directory',
  publisher: 'City of Concord, New Hampshire',
  url: NH_CONCORD_COUNCIL_URL,
  hosts: ['www.concordnh.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.concordnh.gov/1932/20833/Privacy-Policy',
    sentence:
      'City of Concord website privacy policy covers visitor cookies and form submissions with no restriction on reading or reusing published municipal elected official rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Concord, NH City Council roster listing the sitting Mayor, 10 Ward Councilors (Wards 1-10), and 4 At-Large Councilors in a single page fetch. Zero contact data retained.',
};

const MAX_BYTES = 1_500_000;
const WARD_WORDS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};
const WARD_ITEM_RE =
  /^(.+?),\s*Ward\s+(One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|[1-9]|10)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|mayor|ward)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeWard(raw: string): string | null {
  const key = raw.toLowerCase();
  if (WARD_WORDS[key] !== undefined) return `Ward ${WARD_WORDS[key]}`;
  if (/^(?:[1-9]|10)$/u.test(key)) return `Ward ${key}`;
  return null;
}

/**
 * Parses the Concord, NH City Council page into `DirectoryRow` entries for the Mayor, 10 Ward
 * Councilors, and 4 At-Large Councilors.
 */
export function parseNhConcordCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = NH_CONCORD_MIN_OFFICIALS,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('h3').toArray();
  if (headings.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenWards = new Set<string>();
  const seenAtLarge = new Set<string>();
  let mayorSeen = false;

  for (const h3 of headings) {
    const section = words($(h3).text()).toLowerCase();
    if (section !== 'mayor' && section !== 'ward councilors' && section !== 'at-large councilors') {
      continue;
    }
    const list = $(h3).nextAll('ul').first();
    if (list.length === 0) continue;

    for (const li of list.find('li').toArray()) {
      const text = words($(li).text());
      if (text === '') continue;

      if (section === 'mayor') {
        if (mayorSeen) continue;
        if (BLOCKED_NAME_RE.test(text)) {
          unread.push(`Mayor | ${text}`);
          continue;
        }
        const holder = holderName(text);
        if (holder === null || hasUnsafeComma(text, holder)) {
          unread.push(`Mayor | ${text}`);
          continue;
        }
        mayorSeen = true;
        rows.push(
          directoryRow({
            directory: NH_CONCORD_COUNCIL.key,
            unit: { state: 'NH', name: 'Concord', kind: 'city', county: 'Merrimack County' },
            officeTitle: 'Mayor',
            bodyName: 'City Council',
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `Mayor | ${holder.full}`,
            readOn: source.readOn,
          }),
        );
      } else if (section === 'ward councilors') {
        const match = WARD_ITEM_RE.exec(text);
        if (match === null) {
          unread.push(`Ward Councilor | ${text}`);
          continue;
        }
        const rawName = words(match[1] ?? '');
        const seat = normalizeWard(match[2] ?? '');
        if (seat === null || seenWards.has(seat)) continue;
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
            directory: NH_CONCORD_COUNCIL.key,
            unit: { state: 'NH', name: 'Concord', kind: 'city', county: 'Merrimack County' },
            officeTitle: 'City Councilor',
            bodyName: 'City Council',
            seat,
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${holder.full} | ${seat}`,
            readOn: source.readOn,
          }),
        );
      } else {
        if (BLOCKED_NAME_RE.test(text)) {
          unread.push(`At-Large | ${text}`);
          continue;
        }
        const holder = holderName(text);
        if (holder === null || hasUnsafeComma(text, holder)) {
          unread.push(`At-Large | ${text}`);
          continue;
        }
        const key = holder.full.toLowerCase();
        if (seenAtLarge.has(key)) continue;
        seenAtLarge.add(key);
        rows.push(
          directoryRow({
            directory: NH_CONCORD_COUNCIL.key,
            unit: { state: 'NH', name: 'Concord', kind: 'city', county: 'Merrimack County' },
            officeTitle: 'City Councilor',
            bodyName: 'City Council',
            seat: 'At-Large',
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${holder.full} | At-Large`,
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Concord, NH City Council roster. */
export async function readNhConcordCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NH_CONCORD_COUNCIL.key;
  const file = await fetchBody(ctx, NH_CONCORD_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNhConcordCouncilHtml(html, {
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

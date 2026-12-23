// Sitting elected members of the San Francisco Bay Area Rapid Transit District Board of Directors
// (Districts 1–9; Cal. Public Utilities Code § 28745) from the official BART Board of Directors
// page (`www.bart.gov/about/bod`).
//
// Reads only each district block's `.field--field-district` (`District #N`) and
// `.field--field-job-title h3` (`<Name>, <Role>`); no personal contact details are retained.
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

export const SOURCE_IDS = ['ca-bart-board'] as const;

export const CA_BART_BOARD_URL = 'https://www.bart.gov/about/bod';
export const CA_BART_SEAT_COUNT = 9;

export const CA_BART_BOARD: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Bay Area Rapid Transit District Board of Directors Directory',
  publisher: 'San Francisco Bay Area Rapid Transit District',
  url: CA_BART_BOARD_URL,
  hosts: ['www.bart.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.bart.gov/siteinfo/privacy',
    sentence:
      'The BART privacy statement describes standard server logs with no restriction on reading or reusing public Board of Directors listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official BART Board of Directors directory covering Election Districts 1–9. Reads only district number, director name, and board officer role.',
};

const MAX_BYTES = 500_000;
const DISTRICT_RE = /^District\s*#?\s*([1-9])$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the BART Board of Directors HTML into sitting `DirectoryRow` entries.
 */
export function parseCaBartBoardHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const districtNodes = $('.field--field-district').toArray();
  if (districtNodes.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of districtNodes) {
    const rawDistrict = words($(el).text());
    const match = DISTRICT_RE.exec(rawDistrict);
    if (match === null) continue;

    const seat = `District ${match[1] ?? ''}`;
    if (seenSeats.has(seat)) return null;
    seenSeats.add(seat);

    const container = $(el).parent();
    const titleEl = container.find('.field--field-job-title h3').first();
    const fullTitle = words(titleEl.text());
    const rawName = words(titleEl.find('a').first().text() || (fullTitle.split(',')[0] ?? ''));

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${fullTitle}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${fullTitle}`);
      continue;
    }

    const commaIdx = fullTitle.indexOf(',');
    const roleRaw = commaIdx >= 0 ? words(fullTitle.slice(commaIdx + 1)) : '';
    const role = roleRaw !== '' && !/^Director$/iu.test(roleRaw) ? roleRaw : null;

    rows.push(
      directoryRow({
        directory: CA_BART_BOARD.key,
        unit: {
          state: 'CA',
          name: 'San Francisco Bay Area Rapid Transit District',
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`BART Board of Directors | ${seat} | ${fullTitle}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_BART_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads BART Board of Directors sitting members through the fetcher. */
export async function readCaBartBoard(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_BART_BOARD.key;
  const file = await fetchBody(ctx, CA_BART_BOARD_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaBartBoardHtml(html, {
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

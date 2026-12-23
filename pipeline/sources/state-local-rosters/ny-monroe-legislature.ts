// Monroe County, New York County Legislature sitting members from the official Monroe County
// Legislators roster (`https://www.monroecounty.gov/legislature-legislators`).
//
// Streams the HTML without caching because sibling bio panels include addresses, phone numbers,
// and email links. Reads ONLY `h3.tbox-title` headings (`District # - Towns - Name (Party)`).
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['ny-monroe-legislature'] as const;

export const NY_MONROE_LEGISLATURE_URL = 'https://www.monroecounty.gov/legislature-legislators';

export const NY_MONROE_LEGISLATURE: DirectorySource = {
  key: 'ny-monroe-legislature',
  state: 'NY',
  name: 'Monroe County Legislature Roster',
  publisher: 'Monroe County, New York',
  url: NY_MONROE_LEGISLATURE_URL,
  hosts: ['www.monroecounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.monroecounty.gov/default-disclaimer',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'],
  notes:
    'Sitting Monroe County Legislators (Districts 1-29) streamed without caching from www.monroecounty.gov; reads only district headings with name and party while dropping all bio addresses, phones, and emails.',
};

const MONROE_UNIT: DirectoryUnit = {
  state: 'NY',
  name: 'Monroe County',
  kind: 'county',
  county: 'Monroe',
};

const MAX_BYTES = 1_500_000;
const HEADING_RE = /^([1-9]|[12]\d)\s*[–—-]\s*.+?\s+-\s+(.+?)\s*\(([A-Za-z]+)\)$/u;
const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?)\s+/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

const PARTY_MAP: Readonly<Record<string, string>> = Object.freeze({
  d: 'Democratic',
  r: 'Republican',
  i: 'Independent',
  c: 'Conservative',
  w: 'Working Families',
});

/** Parses the Monroe County Legislators HTML headings into DirectoryRows. */
export function parseMonroeLegislature(
  html: string,
  day: string,
  sourceUrl: string = NY_MONROE_LEGISLATURE_URL,
): DirectoryRead {
  const directory = NY_MONROE_LEGISLATURE.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const headings = $('h3.tbox-title').toArray();
  if (headings.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of headings) {
    const text = words($(el).text());
    const match = HEADING_RE.exec(text);
    if (!match?.[1] || !match[2] || !match[3]) continue;
    matched += 1;

    const districtNum = Number(match[1]);
    if (districtNum < 1 || districtNum > 29) continue;
    const seat = `District ${String(districtNum)}`;
    if (seenSeats.has(seat)) return invalid;
    seenSeats.add(seat);

    const rawName = words(match[2].replace(HONORIFIC_RE, ''));
    if (!rawName || NON_SITTING.test(rawName)) {
      skipped += 1;
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      skipped += 1;
      continue;
    }

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    const partyCode = match[3].toLowerCase();
    const party = PARTY_MAP[partyCode] ?? match[3].toUpperCase();

    candidates.push(
      directoryRow({
        directory,
        unit: MONROE_UNIT,
        officeTitle: 'County Legislator',
        bodyName: 'County Legislature',
        seat,
        holder,
        party,
        selection: 'elected',
        sourceUrl,
        quote: `${seat} | ${holder.full} (${match[3].toUpperCase()})`,
        readOn: day,
      }),
    );
  }

  if (matched === 0) return invalid;
  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, skipped),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Streams the Monroe County Legislators page without caching so contact lines stay out of cache. */
export async function readMonroeLegislature(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NY_MONROE_LEGISLATURE.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: NY_MONROE_LEGISLATURE_URL,
      class: 'adapter',
      state: 'NY',
      maxBytes: MAX_BYTES,
      followRedirect: () => false,
    },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html') return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return readFailure(directory, failureOf(NY_MONROE_LEGISLATURE_URL, result));
  }
  if (result.finalUrl !== NY_MONROE_LEGISLATURE_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: NY_MONROE_LEGISLATURE_URL };
  }
  return parseMonroeLegislature(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}

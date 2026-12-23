// City of Memphis, Tennessee sitting City Council Members from the official City of Memphis City
// Council directory (`https://memphistn.gov/city-council/`).
//
// Under the Memphis City Charter, 13 Council Members serve seven single-member districts (1-7) and
// two three-position super districts (8-1 through 8-3 and 9-1 through 9-3). Streams the HTML
// without caching so sibling email links never enter the cache, and reads only district member
// links.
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

export const SOURCE_IDS = ['tn-memphis-council'] as const;

export const TN_MEMPHIS_COUNCIL_URL = 'https://memphistn.gov/city-council/';

export const TN_MEMPHIS_COUNCIL: DirectorySource = {
  key: 'tn-memphis-council',
  state: 'TN',
  name: 'City of Memphis City Council Directory',
  publisher: 'City of Memphis',
  url: TN_MEMPHIS_COUNCIL_URL,
  hosts: ['memphistn.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Sitting City of Memphis City Council Members (Districts 1-7 and Super Districts 8-1..8-3, 9-1..9-3) streamed without caching from memphistn.gov; sibling email links are never retained.',
};

const MEMPHIS_UNIT: DirectoryUnit = {
  state: 'TN',
  name: 'Memphis',
  kind: 'city',
  county: 'Shelby',
};

const MAX_BYTES = 1_500_000;
const SINGLE_DISTRICT_RE = /\/(?:city_council\/)?district-([1-7])\/?$/iu;
const SUPER_DISTRICT_RE = /\/(?:city_council\/)?(?:super-)?district-([89])-([1-3])\/?$/iu;
const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?)\s+/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

function seatFromHref(href: string): string | null {
  if (/\.pdf$/iu.test(href)) return null;
  const superMatch = SUPER_DISTRICT_RE.exec(href);
  if (superMatch?.[1] && superMatch[2]) {
    return `Super District ${superMatch[1]}, Position ${superMatch[2]}`;
  }
  const singleMatch = SINGLE_DISTRICT_RE.exec(href);
  if (singleMatch?.[1]) {
    return `District ${singleMatch[1]}`;
  }
  return null;
}

/** Parses the City of Memphis City Council HTML into DirectoryRows. */
export function parseMemphisCouncil(
  html: string,
  day: string,
  sourceUrl: string = TN_MEMPHIS_COUNCIL_URL,
): DirectoryRead {
  const directory = TN_MEMPHIS_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const anchors = $('a[href]').toArray();
  if (anchors.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of anchors) {
    const href = words($(el).attr('href') ?? '');
    const seat = seatFromHref(href);
    if (seat === null) continue;

    const rawHtml = ($(el).html() ?? '').replace(/<br\s*\/?>/giu, ' ');
    const rawText = words(load(`<span>${rawHtml}</span>`).text());
    if (rawText === '' || /\bdistrict\s+map\b/iu.test(rawText)) continue;
    if (seenSeats.has(seat)) continue;
    seenSeats.add(seat);
    matched += 1;

    const rawName = words(rawText.replace(HONORIFIC_RE, ''));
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

    candidates.push(
      directoryRow({
        directory,
        unit: MEMPHIS_UNIT,
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: `${seat} | ${holder.full}`,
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

/** Streams the City of Memphis City Council page without caching so contact emails stay uncached. */
export async function readMemphisCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_MEMPHIS_COUNCIL.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: TN_MEMPHIS_COUNCIL_URL,
      class: 'adapter',
      state: 'TN',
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
    return readFailure(directory, failureOf(TN_MEMPHIS_COUNCIL_URL, result));
  }
  if (result.finalUrl !== TN_MEMPHIS_COUNCIL_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: TN_MEMPHIS_COUNCIL_URL };
  }
  return parseMemphisCouncil(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}

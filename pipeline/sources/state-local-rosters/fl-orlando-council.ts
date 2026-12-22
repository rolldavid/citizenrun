// City of Orlando, Florida Mayor and City Commissioners from the official City of Orlando
// directory (`https://www.orlando.gov/Our-Government/Mayor-City-Council`).
//
// Orlando elects a Mayor at-large and six City Commissioners from single-member Districts 1-6.
// Streams the HTML without caching because sibling contact lists include email addresses, and
// reads ONLY `article > header` entries.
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

export const SOURCE_IDS = ['fl-orlando-council'] as const;

export const FL_ORLANDO_COUNCIL_URL = 'https://www.orlando.gov/Our-Government/Mayor-City-Council';

export const FL_ORLANDO_COUNCIL: DirectorySource = {
  key: 'fl-orlando-council',
  state: 'FL',
  name: 'City of Orlando Mayor and City Council',
  publisher: 'City of Orlando',
  url: FL_ORLANDO_COUNCIL_URL,
  hosts: ['www.orlando.gov'],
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
    'Sitting City of Orlando Mayor and City Commissioners (Districts 1-6) streamed without caching from www.orlando.gov; sibling email addresses and profile narratives are never parsed or retained.',
};

const ORLANDO_UNIT: DirectoryUnit = {
  state: 'FL',
  name: 'Orlando',
  kind: 'city',
  county: 'Orange',
};

const MAX_BYTES = 1_500_000;
const MAYOR_ROLE_RE = /^Mayor$/iu;
const COMMISSIONER_ROLE_RE = /^Commissioner\s*,\s*District\s+([1-6])$/iu;
const TRAILING_DISTRICT_RE = /\s*[-–—]\s*District\s+[1-6]$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

/** Parses the City of Orlando Mayor and City Council HTML cards into DirectoryRows. */
export function parseOrlandoCouncil(
  html: string,
  day: string,
  sourceUrl: string = FL_ORLANDO_COUNCIL_URL,
): DirectoryRead {
  const directory = FL_ORLANDO_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const headers = $('article > header').toArray();
  if (headers.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of headers) {
    const header = $(el);
    const titleEl = header.find('h2, h3').first();
    if (titleEl.length === 0) continue;
    const rawTitle = words(titleEl.text());
    const clone = header.clone();
    clone.find('h2, h3').remove();
    const rawRole = words(clone.text());
    if (!rawTitle || !rawRole) continue;

    const isMayor = MAYOR_ROLE_RE.test(rawRole);
    const commMatch = COMMISSIONER_ROLE_RE.exec(rawRole);
    if (!isMayor && !commMatch?.[1]) continue;

    matched += 1;
    const seatKey = isMayor ? 'mayor' : `District ${commMatch?.[1] ?? ''}`;
    if (seenSeats.has(seatKey)) return invalid;
    seenSeats.add(seatKey);

    const rawName = words(rawTitle.replace(TRAILING_DISTRICT_RE, ''));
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
        unit: ORLANDO_UNIT,
        officeTitle: isMayor ? 'Mayor' : 'City Commissioner',
        bodyName: isMayor ? null : 'City Council',
        seat: isMayor ? null : seatKey,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: `${holder.full} | ${rawRole}`,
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

/** Streams the City of Orlando Mayor and City Council page without caching. */
export async function readOrlandoCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_ORLANDO_COUNCIL.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: FL_ORLANDO_COUNCIL_URL,
      class: 'adapter',
      state: 'FL',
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
    return readFailure(directory, failureOf(FL_ORLANDO_COUNCIL_URL, result));
  }
  if (result.finalUrl !== FL_ORLANDO_COUNCIL_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: FL_ORLANDO_COUNCIL_URL };
  }
  return parseOrlandoCouncil(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}

// Matanuska-Susitna Borough, Alaska Assembly sitting members from the official Matanuska-Susitna
// Borough Assembly page (`https://matsu.gov/assembly`).
//
// Reads ONLY the seven assembly district cards (`a[href^="/assembly-districts/district-"]`) with
// each sitting Assembly Member's name and district label (Districts 1 through 7).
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

export const SOURCE_IDS = ['ak-matsu-assembly'] as const;

export const AK_MATSU_ASSEMBLY_URL = 'https://matsu.gov/assembly';

export const AK_MATSU_ASSEMBLY: DirectorySource = {
  key: 'ak-matsu-assembly',
  state: 'AK',
  name: 'Matanuska-Susitna Borough Assembly Roster',
  publisher: 'Matanuska-Susitna Borough',
  url: AK_MATSU_ASSEMBLY_URL,
  hosts: ['matsu.gov'],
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
    'Sitting Matanuska-Susitna Borough Assembly Members (Districts 1-7) streamed without caching from matsu.gov; reads only member card names and district numbers with zero contact data.',
};

const MATSU_UNIT: DirectoryUnit = {
  state: 'AK',
  name: 'Matanuska-Susitna Borough',
  kind: 'county',
  county: 'Matanuska-Susitna',
};

const MAX_BYTES = 1_500_000;
const HREF_DISTRICT_RE = /^\/assembly-districts\/district-([1-7])\/?$/iu;
const SEAT_RE = /^District\s+([1-7])$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

/** Parses the Matanuska-Susitna Borough Assembly HTML cards into DirectoryRows. */
export function parseMatsuAssembly(
  html: string,
  day: string,
  sourceUrl: string = AK_MATSU_ASSEMBLY_URL,
): DirectoryRead {
  const directory = AK_MATSU_ASSEMBLY.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const cards = $('a[href^="/assembly-districts/district-"]').toArray();
  if (cards.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of cards) {
    const card = $(el);
    const href = words(card.attr('href') ?? '');
    const hrefMatch = HREF_DISTRICT_RE.exec(href);
    if (!hrefMatch?.[1]) continue;

    const paragraphs = card
      .find('p')
      .map((_, p) => words($(p).text()))
      .get()
      .filter((t) => t !== '');
    if (paragraphs.length < 2) continue;

    const rawName = paragraphs[0] ?? '';
    const rawSeat = paragraphs[1] ?? '';
    const seatMatch = SEAT_RE.exec(rawSeat);
    if (!seatMatch?.[1] || seatMatch[1] !== hrefMatch[1]) continue;

    matched += 1;
    const seat = `District ${seatMatch[1]}`;
    if (seenSeats.has(seat)) return invalid;
    seenSeats.add(seat);

    if (NON_SITTING.test(rawName)) {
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
        unit: MATSU_UNIT,
        officeTitle: 'Assembly Member',
        bodyName: 'Assembly',
        seat,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: `${holder.full} | ${seat}`,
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

/** Streams the Matanuska-Susitna Borough Assembly page without caching. */
export async function readMatsuAssembly(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AK_MATSU_ASSEMBLY.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: AK_MATSU_ASSEMBLY_URL,
      class: 'adapter',
      state: 'AK',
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
    return readFailure(directory, failureOf(AK_MATSU_ASSEMBLY_URL, result));
  }
  if (result.finalUrl !== AK_MATSU_ASSEMBLY_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: AK_MATSU_ASSEMBLY_URL };
  }
  return parseMatsuAssembly(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}

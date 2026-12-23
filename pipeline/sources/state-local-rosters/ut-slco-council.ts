// Salt Lake County, Utah County Council sitting members from the official Salt Lake County
// Council page (`https://www.saltlakecounty.gov/council/`).
//
// Salt Lake County elects nine Council Members: three At-Large seats (A, B, C) and six District
// seats (Districts 1-6). Streams the HTML without caching because each card includes an email
// paragraph, and reads ONLY `p.Office` and `h3.Name`.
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

export const SOURCE_IDS = ['ut-slco-council'] as const;

export const UT_SLCO_COUNCIL_URL = 'https://www.saltlakecounty.gov/council/';

export const UT_SLCO_COUNCIL: DirectorySource = {
  key: 'ut-slco-council',
  state: 'UT',
  name: 'Salt Lake County Council Roster',
  publisher: 'Salt Lake County, Utah',
  url: UT_SLCO_COUNCIL_URL,
  hosts: ['www.saltlakecounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.saltlakecounty.gov/disclaimer/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Sitting Salt Lake County Council Members (At-Large A-C and Districts 1-6) with Chair/Vice Chair roles streamed without caching from www.saltlakecounty.gov; sibling email paragraphs are never parsed or retained.',
};

const SLCO_UNIT: DirectoryUnit = {
  state: 'UT',
  name: 'Salt Lake County',
  kind: 'county',
  county: 'Salt Lake',
};

const MAX_BYTES = 1_500_000;
const OFFICE_RE =
  /^Council\s*[-–—]\s*(At-Large\s+[A-C]|District\s+[1-6])(?:\s*,\s*(Chair|Vice\s+Chair))?$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

function normalizeRole(raw: string | undefined): string | null {
  if (!raw) return null;
  const lower = words(raw).toLowerCase();
  if (lower === 'chair') return 'Chair';
  if (lower === 'vice chair') return 'Vice Chair';
  return words(raw);
}

/** Parses the Salt Lake County Council member cards into DirectoryRows. */
export function parseSlcoCouncil(
  html: string,
  day: string,
  sourceUrl: string = UT_SLCO_COUNCIL_URL,
): DirectoryRead {
  const directory = UT_SLCO_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const cards = $('a.card').toArray();
  if (cards.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of cards) {
    const card = $(el);
    const rawOffice = words(card.find('p.Office').first().text());
    const rawName = words(card.find('h3.Name').first().text());
    if (!rawOffice || !rawName) continue;

    const match = OFFICE_RE.exec(rawOffice);
    if (!match?.[1]) continue;
    matched += 1;

    const seat = words(match[1]);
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

    const role = normalizeRole(match[2]);

    candidates.push(
      directoryRow({
        directory,
        unit: SLCO_UNIT,
        officeTitle: 'County Council Member',
        bodyName: 'County Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl,
        quote: `${rawOffice} | ${holder.full}`,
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

/** Streams the Salt Lake County Council page without caching so card emails stay out of cache. */
export async function readSlcoCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = UT_SLCO_COUNCIL.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: UT_SLCO_COUNCIL_URL,
      class: 'adapter',
      state: 'UT',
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
    return readFailure(directory, failureOf(UT_SLCO_COUNCIL_URL, result));
  }
  if (result.finalUrl !== UT_SLCO_COUNCIL_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: UT_SLCO_COUNCIL_URL };
  }
  return parseSlcoCouncil(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}

// County of Kauai, Hawaii County Council sitting members from the official County of Kauai
// Councilmembers directory (`https://www.kauai.gov/Government/Council/Councilmembers-2026-2028`).
//
// Under the Kauai County Charter, seven Councilmembers are elected at-large. Streams the HTML
// without caching because sibling contact lists contain phone numbers and email addresses, and
// reads ONLY `article > header` inside `.elected-official-list-container` while excluding county
// clerk staff listed outside the councilmember grid.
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

export const SOURCE_IDS = ['hi-kauai-council'] as const;

export const HI_KAUAI_COUNCIL_URL =
  'https://www.kauai.gov/Government/Council/Councilmembers-2026-2028';

export const HI_KAUAI_COUNCIL: DirectorySource = {
  key: 'hi-kauai-council',
  state: 'HI',
  name: 'County of Kauai County Council Members',
  publisher: 'County of Kauai',
  url: HI_KAUAI_COUNCIL_URL,
  hosts: ['www.kauai.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.kauai.gov/Disclaimers',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Sitting Kauai County Council members (7 at-large seats with Chair and Vice Chair roles) streamed without caching from www.kauai.gov; phone numbers, email addresses, and clerk staff are never retained.',
};

const KAUAI_UNIT: DirectoryUnit = {
  state: 'HI',
  name: 'Kauai County',
  kind: 'county',
  county: 'Kauai',
};

const MAX_BYTES = 1_500_000;
const COUNCIL_ROLE_RE = /^(?:Council\s+(Chair|Vice\s+Chair)|Council\s*member)$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

/** Parses the Kauai County Councilmembers HTML into DirectoryRows. */
export function parseKauaiCouncil(
  html: string,
  day: string,
  sourceUrl: string = HI_KAUAI_COUNCIL_URL,
): DirectoryRead {
  const directory = HI_KAUAI_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const headers = $('.elected-official-list-container article > header').toArray();
  if (headers.length === 0) return invalid;

  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of headers) {
    const header = $(el);
    const rawName = words(header.find('h2.list-item-title').first().text());
    const clone = header.clone();
    clone.find('h2.list-item-title').remove();
    const rawRole = words(clone.text());
    if (!rawName || !rawRole) continue;

    const roleMatch = COUNCIL_ROLE_RE.exec(rawRole);
    if (roleMatch === null) continue;
    matched += 1;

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

    const role = roleMatch[1] ? words(roleMatch[1]) : null;

    candidates.push(
      directoryRow({
        directory,
        unit: KAUAI_UNIT,
        officeTitle: 'Councilmember',
        bodyName: 'County Council',
        seat: 'At-Large',
        holder,
        role,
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

/** Streams the Kauai County Councilmembers page without caching so contact details stay uncached. */
export async function readKauaiCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = HI_KAUAI_COUNCIL.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: HI_KAUAI_COUNCIL_URL,
      class: 'adapter',
      state: 'HI',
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
    return readFailure(directory, failureOf(HI_KAUAI_COUNCIL_URL, result));
  }
  if (result.finalUrl !== HI_KAUAI_COUNCIL_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: HI_KAUAI_COUNCIL_URL };
  }
  return parseKauaiCouncil(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}

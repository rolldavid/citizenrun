// DeKalb County, Georgia Board of Commissioners sitting members from the official DeKalb County
// Board of Commissioners page (`https://dekalbcountyga.gov/government/board-of-commissioners`).
//
// DeKalb County elects seven County Commissioners (Districts 1-5 and Super Districts 6-7). Streams
// the HTML without caching because each card includes an email link and a staff contact block;
// reads ONLY `.field--name-field-district` and `strong.subtitle`.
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

export const SOURCE_IDS = ['ga-dekalb-commission'] as const;

export const GA_DEKALB_COMMISSION_URL =
  'https://dekalbcountyga.gov/government/board-of-commissioners';

export const GA_DEKALB_COMMISSION: DirectorySource = {
  key: 'ga-dekalb-commission',
  state: 'GA',
  name: 'DeKalb County Board of Commissioners Roster',
  publisher: 'DeKalb County, Georgia',
  url: GA_DEKALB_COMMISSION_URL,
  hosts: ['dekalbcountyga.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dekalbcountyga.gov/privacy-statement',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Sitting DeKalb County Board of Commissioners (Districts 1-7) streamed without caching from dekalbcountyga.gov; sibling email links and staff contact blocks are never parsed or retained.',
};

const DEKALB_UNIT: DirectoryUnit = {
  state: 'GA',
  name: 'DeKalb County',
  kind: 'county',
  county: 'DeKalb',
};

const MAX_BYTES = 1_500_000;
const DISTRICT_RE = /^(?:Super\s+)?District\s+([1-7])$/iu;
const CREDENTIAL_SUFFIX_RE = /,\s*(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|Ed\.?D\.?)$/iu;
const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?)\s+/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

/** Parses the DeKalb County Board of Commissioners HTML cards into DirectoryRows. */
export function parseDeKalbCommission(
  html: string,
  day: string,
  sourceUrl: string = GA_DEKALB_COMMISSION_URL,
): DirectoryRead {
  const directory = GA_DEKALB_COMMISSION.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const cards = $('.boc-card').toArray();
  if (cards.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of cards) {
    const card = $(el);
    const rawDistrict = words(card.find('.field--name-field-district').first().text());
    const rawPrintedName = words(card.find('strong.subtitle').first().text());
    if (!rawDistrict || !rawPrintedName) continue;

    const match = DISTRICT_RE.exec(rawDistrict);
    if (!match?.[1]) continue;
    matched += 1;

    const seat = `District ${match[1]}`;
    if (seenSeats.has(seat)) return invalid;
    seenSeats.add(seat);

    const rawName = words(
      rawPrintedName.replace(CREDENTIAL_SUFFIX_RE, '').replace(HONORIFIC_RE, ''),
    );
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
        unit: DEKALB_UNIT,
        officeTitle: 'Commissioner',
        bodyName: 'Board of Commissioners',
        seat,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: `${rawDistrict} | ${holder.full}`,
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

/** Streams the DeKalb County Board of Commissioners page without caching. */
export async function readDeKalbCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = GA_DEKALB_COMMISSION.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: GA_DEKALB_COMMISSION_URL,
      class: 'adapter',
      state: 'GA',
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
    return readFailure(directory, failureOf(GA_DEKALB_COMMISSION_URL, result));
  }
  if (result.finalUrl !== GA_DEKALB_COMMISSION_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: GA_DEKALB_COMMISSION_URL };
  }
  return parseDeKalbCommission(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}

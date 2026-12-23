// Travis County, Texas Commissioners Court sitting members from the official Travis County
// Commissioners Court page (`https://www.traviscountytx.gov/commissioners-court`).
//
// Under the Texas Constitution, the Commissioners Court consists of the County Judge (elected
// countywide) and four County Commissioners (Precincts 1 through 4). Reads ONLY the top-level
// member menu links (`County Judge - <Name>` and `Precinct <One-Four> - <Name>`); the page
// contains zero emails or phone numbers.
import { load } from 'cheerio';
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['tx-travis-commission'] as const;

export const TX_TRAVIS_COMMISSION_URL = 'https://www.traviscountytx.gov/commissioners-court';

export const TX_TRAVIS_COMMISSION: DirectorySource = {
  key: 'tx-travis-commission',
  state: 'TX',
  name: 'Travis County Commissioners Court Roster',
  publisher: 'Travis County, Texas',
  url: TX_TRAVIS_COMMISSION_URL,
  hosts: ['www.traviscountytx.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.traviscountytx.gov/disclaimer',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Sitting Travis County Commissioners Court (County Judge and Precincts 1-4) from www.traviscountytx.gov; zero contact data on page.',
};

const TRAVIS_UNIT: DirectoryUnit = {
  state: 'TX',
  name: 'Travis County',
  kind: 'county',
  county: 'Travis',
};

const MAX_BYTES = 1_000_000;
const JUDGE_RE = /^County\s+Judge\s*[-–—]\s*(.+)$/iu;
const PRECINCT_RE = /^Precinct\s+(One|Two|Three|Four|[1-4])\s*[-–—]\s*(.+)$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

const PRECINCT_NUM: Readonly<Record<string, string>> = Object.freeze({
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  '1': '1',
  '2': '2',
  '3': '3',
  '4': '4',
});

/** Parses the Travis County Commissioners Court HTML links into DirectoryRows. */
export function parseTravisCommission(
  html: string,
  day: string,
  sourceUrl: string = TX_TRAVIS_COMMISSION_URL,
): DirectoryRead {
  const directory = TX_TRAVIS_COMMISSION.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const links = $('a[href*="/commissioners-court/"]').toArray();
  if (links.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of links) {
    const text = words($(el).text());
    if (!text) continue;

    const judgeMatch = JUDGE_RE.exec(text);
    const precinctMatch = PRECINCT_RE.exec(text);
    if (!judgeMatch?.[1] && (!precinctMatch?.[1] || !precinctMatch[2])) continue;

    const isJudge = Boolean(judgeMatch?.[1]);
    const precinctNumber = precinctMatch?.[1]
      ? PRECINCT_NUM[precinctMatch[1].toLowerCase()]
      : undefined;
    if (!isJudge && precinctNumber === undefined) continue;

    const seatKey = isJudge ? 'judge' : `Precinct ${precinctNumber ?? ''}`;
    if (seenSeats.has(seatKey)) continue;
    seenSeats.add(seatKey);
    matched += 1;

    const rawName = words(isJudge ? (judgeMatch?.[1] ?? '') : (precinctMatch?.[2] ?? ''));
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
        unit: TRAVIS_UNIT,
        officeTitle: isJudge ? 'County Judge' : 'County Commissioner',
        bodyName: 'Commissioners Court',
        seat: isJudge ? null : seatKey,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: text,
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

/** Reads the Travis County Commissioners Court page through the fetcher. */
export async function readTravisCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_TRAVIS_COMMISSION.key;
  const res = await fetchBody(ctx, TX_TRAVIS_COMMISSION_URL, {
    class: 'adapter',
    state: 'TX',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    const html = new TextDecoder('utf-8', { fatal: true }).decode(res.bytes);
    return parseTravisCommission(html, ctx.today, res.finalUrl);
  } catch {
    return { kind: 'format', directory, url: res.finalUrl };
  }
}

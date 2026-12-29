// Kane County, Illinois official election results reader (`il-kane-results`):
// parses the Kane County Clerk's static HTML contest summary pages at
// `https://electionresults.kanecountyil.gov/<YYYY-MM-DD>/Contests/` for consolidated and general
// elections (April 2023, April 2025, November 2022, November 2024, November 2026).
//
// Key safeguards:
// - Certified status requires the page heading to explicitly state `Official Contest Results`
//   (never `Unofficial` or `Preliminary`).
// - Preserves explicit `(Vote for N)` instructions printed on 2022/2023 pages and leaves
//   `magnitude: null` when omitted on 2024-2026 pages so single-seat offices and non-staggered
//   boards resolve cleanly while staggered multi-seat boards with unknown seat counts fail closed.
// - Treats aggregate write-in lines (`Rejected write-ins`, `Write-in`, `Unqualified Write-In`)
//   as `writeInTotal` rather than candidate rows, and rejects empty/zero-contest pages as unread.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['il-kane-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export const KANE_RESULTS_ORIGIN = 'https://electionresults.kanecountyil.gov';
export const KANE_COUNTY_FIPS = '17089';
export const KANE_COUNTY_NAME = 'Kane County';

export const KANE_ELECTION_DATES: readonly string[] = [
  '2022-11-08',
  '2023-04-04',
  '2024-11-05',
  '2025-04-01',
  '2026-11-03',
];

const KANE_DATES_SET: ReadonlySet<string> = new Set(KANE_ELECTION_DATES);

/** Official Kane County contest totals page URL for an election date. */
export function kaneContestsUrl(date: string): string {
  return `${KANE_RESULTS_ORIGIN}/${date}/Contests/`;
}

/**
 * True only when the HTML heading explicitly states `Official Contest Results` and carries no
 * unofficial, preliminary, partial, or test marker.
 */
export function isKaneOfficialHtml(raw: Uint8Array): boolean {
  const text = decodeText(raw);
  if (text.trim() === '') return false;
  const $ = load(text);
  const heading = cleanCell($('h1').first().text());
  if (heading === '') return false;
  if (/\b(?:unofficial|preliminary|partial|incomplete|sample|test|draft)\b/iu.test(heading)) {
    return false;
  }
  return /\bofficial\s+contest\s+results\b/iu.test(heading);
}

const TRAILING_PARTY =
  /\s*\((DEM|REP|IND|LIB|GRN|NP|Democratic|Republican|Independent|Libertarian|Green|Non-?Partisan)\)\s*$/iu;

const AGGREGATE_WRITE_IN =
  /^(?:rejected\s+write[\s-]*ins?|write[\s-]*ins?(?:\s+(?:votes?|totals?))?|unqualified\s+write[\s-]*ins?|unresolved\s+write[\s-]*ins?|scattered)$/iu;

const NAMED_WRITE_IN = /^(.+?)\s*\(write[\s-]*in\)\s*$/iu;

const NON_CANDIDATE_ROW =
  /^(?:total(?:\s+votes(?:\s+cast)?)?|ballots?\s+cast|under\s*votes?|over\s*votes?|blanks?|no\s+candidate(?:\s+filed)?|none\s+filed)$/iu;

function cleanKaneContestHeading(raw: string): string {
  return cleanCell(raw).replace(/,{2,}/gu, ',').replace(/\s+,/gu, ',').replace(/\s+/gu, ' ').trim();
}

function parseKaneCandidateCell(raw: string): {
  readonly choice: string;
  readonly namedWriteIn: string | null;
  readonly partyText: string | null;
  readonly skip: boolean;
} {
  let text = cleanCell(raw);
  if (text === '' || NON_CANDIDATE_ROW.test(text)) {
    return { choice: '', namedWriteIn: null, partyText: null, skip: true };
  }
  if (AGGREGATE_WRITE_IN.test(text)) {
    return { choice: 'Write-in', namedWriteIn: null, partyText: null, skip: false };
  }
  let partyText: string | null = null;
  const partyMatch = TRAILING_PARTY.exec(text);
  if (partyMatch !== null) {
    partyText = partyMatch[1] ?? null;
    text = text.slice(0, partyMatch.index).trim();
  }
  if (AGGREGATE_WRITE_IN.test(text)) {
    return { choice: 'Write-in', namedWriteIn: null, partyText: null, skip: false };
  }
  const namedWi = NAMED_WRITE_IN.exec(text);
  if (namedWi !== null && (namedWi[1] ?? '').trim() !== '') {
    return {
      choice: text,
      namedWriteIn: (namedWi[1] ?? '').trim(),
      partyText,
      skip: false,
    };
  }
  return { choice: text, namedWriteIn: null, partyText, skip: false };
}

/**
 * Parses one Kane County `/YYYY-MM-DD/Contests/` HTML export into sorted `ContestTally` entries.
 * Throws `ResultsFormatError` when the HTML is empty or contains zero contest blocks so an empty
 * or truncated response is never treated as "no contests".
 */
export function parseKaneContestsHtml(
  raw: Uint8Array,
  source: string = SOURCE_ID,
): readonly ContestTally[] {
  const html = decodeText(raw);
  if (html.trim() === '') {
    throw new ResultsFormatError(source, 'the Kane County contest page is empty');
  }
  const $ = load(html);
  const electionLabel = cleanCell($('h1').first().text()) || null;
  const contestDivs = $('div.c');
  if (contestDivs.length === 0) {
    throw new ResultsFormatError(source, 'the Kane County page holds no contest blocks');
  }

  const tallies: ContestTally[] = [];
  contestDivs.each((_idx, el) => {
    const block = $(el);
    const contestName = cleanKaneContestHeading(block.children('h2').first().text());
    if (contestName === '') return;

    // Older Kane County pages (2022, 2023) print `<div><i>(Vote for N)</i></div>` right above the table.
    let voteFor: number | null = null;
    for (const italic of block.find('i').toArray()) {
      const parsed = parseVoteForInstruction(cleanCell($(italic).text()));
      if (parsed !== null && parsed > 0) {
        voteFor = parsed;
        break;
      }
    }
    const magnitude = voteFor ?? parseSeatCountFromTitle(contestName);

    const accumulator = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel,
    });

    block.find('table.results tbody tr').each((_r, tr) => {
      const cells = $(tr).find('td');
      if (cells.length < 2) return;
      const rawChoice = $(cells[0]).text();
      const rawVotes = $(cells[1]).text();
      const votes = countCell(source, rawVotes);
      if (votes === null) {
        throw new ResultsFormatError(source, `missing vote count in contest "${contestName}"`);
      }
      const parsed = parseKaneCandidateCell(rawChoice);
      if (parsed.skip) return;
      accumulator.add({
        choice: parsed.choice,
        namedWriteIn: parsed.namedWriteIn,
        partyText: parsed.partyText,
        votes,
        place: null,
        magnitude,
      });
    });

    tallies.push(accumulator.tally(source, KANE_COUNTY_NAME));
  });

  if (tallies.length === 0) {
    throw new ResultsFormatError(source, 'the Kane County page held zero named contests');
  }
  return sortTallies(tallies);
}

export const ilKaneResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: false,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(KANE_ELECTION_DATES);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (!KANE_DATES_SET.has(date)) return null;
    return downloadExport(ctx, ilKaneResults, {
      date,
      url: kaneContestsUrl(date),
      fileName: `${KANE_COUNTY_FIPS}-kane-${date}-contests.html`,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseKaneContestsHtml(raw, SOURCE_ID));
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve(isKaneOfficialHtml(raw));
  },
};

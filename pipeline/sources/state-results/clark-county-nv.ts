// Clark County, Nevada official election results reader (`nv-clark-county-results`).
//
// Reads Clark County Election Department's published summary results HTML page
// (`https://elections.clarkcountynv.gov/electionresultsTV/`), extracting local judicial, county,
// municipal, school, water, and constable contests with `Vote For N`, candidate totals, party
// labels, and turnout metadata. Because the live URL overwrites with each new election, `listDates`
// reads the active election date from the page heading and stores dated snapshots; unofficial
// election-night returns are never certified.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  parseSeatCountFromTitle,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'nv-clark-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const CLARK_NV_RESULTS_URL = 'https://elections.clarkcountynv.gov/electionresultsTV/';
const COUNTY_NAME = 'Clark County';

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const HEADER_DATE_LONG_RE =
  /\b(?<month>January|February|March|April|May|June|July|August|September|October|November|December)\s+(?<day>\d{1,2}),\s*(?<year>\d{4})\b/iu;
const HEADER_DATE_NUMERIC_RE = /\b(?<month>\d{1,2})\/(?<day>\d{1,2})\/(?<year>\d{4})\b/u;
const VOTE_FOR_RE = /\bvote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?(\d{1,2})\b/iu;
const CANDIDATE_PARTY_RE = /^(?<name>.+?)\s*\((?<party>[A-Za-z]{2,4})\)$/u;
const QUESTION_CHOICE_RE = /^(?:yes|no|for|against|none\s+of\s+these\s+candidates)$/iu;
const QUESTION_HEADING_RE =
  /\b(?:state\s+question|ballot\s+question|question\s+(?:no\.?\s*)?\d|measure\s+\d|referendum)\b/iu;
const OFFICIAL_BANNER_RE = /\b(?:final\s+official|official\s+(?:results|final|canvass))\b/iu;
const UNOFFICIAL_BANNER_RE = /\b(?:unofficial|preliminary|election\s+night)\b/iu;
const TURNOUT_REGISTERED_RE = /registered\s+voters\s*:?\s*([\d,]+)/iu;
const TURNOUT_BALLOTS_RE = /(?:total\s+)?ballots?\s+cast\s*:?\s*([\d,]+)/iu;

export type ClarkNvParsedPage = {
  readonly electionDate: string | null;
  readonly electionLabel: string | null;
  readonly official: boolean;
  readonly registeredVoters: number | null;
  readonly ballotsCast: number | null;
  readonly tallies: readonly ContestTally[];
};

/** Extracts the ISO election date from a Clark County Election Department results page. */
export function parseClarkNvElectionDate(html: string): string | null {
  const $ = load(html);
  const headerText = cleanCell(
    [$('title').text(), $('h1, h2, .election-title, .election-header, #electionTitle').text()].join(
      ' ',
    ),
  );
  const longMatch = HEADER_DATE_LONG_RE.exec(headerText);
  if (longMatch?.groups !== undefined) {
    const month = MONTHS[(longMatch.groups['month'] ?? '').toLowerCase()];
    const day = (longMatch.groups['day'] ?? '').padStart(2, '0');
    const year = longMatch.groups['year'] ?? '';
    if (month !== undefined && year !== '') return `${year}-${month}-${day}`;
  }
  const numMatch = HEADER_DATE_NUMERIC_RE.exec(headerText);
  if (numMatch?.groups !== undefined) {
    const month = (numMatch.groups['month'] ?? '').padStart(2, '0');
    const day = (numMatch.groups['day'] ?? '').padStart(2, '0');
    const year = numMatch.groups['year'] ?? '';
    return `${year}-${month}-${day}`;
  }
  return null;
}

/** Parses one Clark County Election Department summary HTML page into contest tallies and turnout. */
export function parseClarkNvHtml(html: string): ClarkNvParsedPage {
  const $ = load(html);
  const electionDate = parseClarkNvElectionDate(html);
  const contestBlocks = $('.contest-block, .race-block, table.contest-table, section.contest');
  if (electionDate === null && contestBlocks.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a Clark County NV results page');
  }

  const bannerText = cleanCell(
    $('h1, h2, .election-title, .election-status, .results-status, #statusBanner').text(),
  );
  const electionLabel = cleanCell($('h1, .election-title, #electionTitle').first().text()) || null;
  const official = OFFICIAL_BANNER_RE.test(bannerText) && !UNOFFICIAL_BANNER_RE.test(bannerText);
  const isPrimary = /\bprimary\b/iu.test(bannerText);

  const pageText = $.text();
  const regMatch = TURNOUT_REGISTERED_RE.exec(pageText)?.[1];
  const ballotsMatch = TURNOUT_BALLOTS_RE.exec(pageText)?.[1];
  const registeredVoters =
    regMatch !== undefined ? countCell(SOURCE_ID, regMatch.replaceAll(',', '')) : null;
  const ballotsCast =
    ballotsMatch !== undefined ? countCell(SOURCE_ID, ballotsMatch.replaceAll(',', '')) : null;

  const tallies: ContestTally[] = [];
  contestBlocks.each((_, block) => {
    const $block = $(block);
    const contestName = cleanCell(
      $block.find('.contest-title, .race-title, caption, h3, thead th').first().text(),
    );
    if (contestName === '' || QUESTION_HEADING_RE.test(contestName)) return;

    const voteForText = cleanCell($block.find('.vote-for, .contest-meta, .race-meta').text());
    const voteForNum = VOTE_FOR_RE.exec(`${contestName} ${voteForText}`)?.[1];
    const magnitude =
      voteForNum !== undefined && Number(voteForNum) >= 1
        ? Number(voteForNum)
        : parseSeatCountFromTitle(contestName);

    const partyHeader = cleanCell($block.find('.contest-party').first().text());
    const contestParty = isPrimary && partyHeader !== '' ? partyHeader : null;

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: contestParty,
      electionLabel,
    });

    const rawChoices = new Set<string>();
    const rows = $block.find('tbody tr, .candidate-row');
    rows.each((__, row) => {
      const $row = $(row);
      let rawName = cleanCell($row.find('.candidate-name, td:first-child').first().text());
      const rawPartyCell = cleanCell($row.find('.candidate-party').first().text());
      const votesCell = cleanCell(
        $row.find('.candidate-votes, .votes, td:nth-child(2)').first().text(),
      );
      if (rawName === '' || votesCell === '') return;
      if (/^(?:total|total\s+votes|overvotes?|undervotes?)$/iu.test(rawName)) return;
      const votes = countCell(SOURCE_ID, votesCell.replaceAll(',', ''));
      if (votes === null) return;

      let partyText: string | null =
        rawPartyCell === '' || /^np|non-?partisan$/iu.test(rawPartyCell) ? null : rawPartyCell;
      const suffixMatch = CANDIDATE_PARTY_RE.exec(rawName);
      if (suffixMatch?.groups !== undefined) {
        rawName = cleanCell(suffixMatch.groups['name']);
        const tag = cleanCell(suffixMatch.groups['party']).toUpperCase();
        if (partyText === null && tag !== 'NP') partyText = tag;
      }

      rawChoices.add(rawName);
      if (/^none\s+of\s+these\s+candidates$/iu.test(rawName)) return;

      acc.add({
        choice: rawName,
        namedWriteIn: null,
        partyText,
        votes,
        place: COUNTY_NAME,
        magnitude,
      });
    });

    if (rawChoices.size > 0 && [...rawChoices].every((choice) => QUESTION_CHOICE_RE.test(choice))) {
      return;
    }
    tallies.push(acc.tally(SOURCE_ID, COUNTY_NAME));
  });

  return {
    electionDate,
    electionLabel,
    official,
    registeredVoters,
    ballotsCast,
    tallies: sortTallies(tallies),
  };
}

const activeDateByRun = new WeakMap<RunContext, Promise<string | null>>();

function runActiveDate(ctx: RunContext): Promise<string | null> {
  let promise = activeDateByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, nvClarkCountyResults, CLARK_NV_RESULTS_URL).then((page) =>
      page === null ? null : parseClarkNvElectionDate(decodeText(page.bytes)),
    );
    activeDateByRun.set(ctx, promise);
  }
  return promise;
}

export const nvClarkCountyResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NV',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  countyScoped: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const date = await runActiveDate(ctx);
      return date === null ? null : [date];
    } catch (error) {
      if (error instanceof ResultsFetchError) return null;
      throw error;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const active = await runActiveDate(ctx);
    if (active !== date) return null;
    return downloadExport(ctx, nvClarkCountyResults, {
      date,
      url: CLARK_NV_RESULTS_URL,
      fileName: `clark-nv-${date}.html`,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseClarkNvHtml(decodeText(raw)).tallies);
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      try {
        return parseClarkNvHtml(decodeText(raw)).official;
      } catch {
        return false;
      }
    });
  },
};

export const SOURCE: StateResultsSource = nvClarkCountyResults;

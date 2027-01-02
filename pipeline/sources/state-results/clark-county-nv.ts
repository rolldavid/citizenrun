// Clark County, Nevada official election results reader (`nv-clark-results`).
//
// Reads Clark County Election Department's published summary results HTML page
// (`https://elections.clarkcountynv.gov/electionresultsTV/`), supporting both the live ASP.NET
// WebForms layout (`#frmParams_ELECTION_TITLELabel`, `#frmParams_RESULTS_MODELabel`, `#GridView1`,
// `#GridView3_ctlNN_lblOffice` / `lblContestMsg` / `GridView4`) and structured semantic blocks.
// Extracts local judicial, county, municipal, school, water, and constable contests with
// `Vote For N`, candidate totals, party labels, and turnout metadata. Because the live URL
// overwrites with each new election, `listDates` resolves the active election date from the page
// heading and stores dated snapshots; unofficial election-night returns are never certified.
import { TUESDAY, novemberElectionDay, nthWeekdayOfMonth } from '@citizenrun/rules';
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
const GENERAL_YEAR_RE =
  /\b(?:(?<y1>20\d{2})\s+general\s+election|general\s+election\s+(?<y2>20\d{2}))\b/iu;
const PRIMARY_YEAR_RE =
  /\b(?:(?<y1>20\d{2})\s+primary\s+election|primary\s+election\s+(?<y2>20\d{2}))\b/iu;
const VOTE_FOR_RE = /\bvote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?(\d{1,2})\b/iu;
const CANDIDATE_PARTY_PREFIX_RE = /^(?<party>[A-Za-z]{2,4})\s*-\s*(?<name>.+)$/u;
const CANDIDATE_PARTY_SUFFIX_RE = /^(?<name>.+?)\s*\((?<party>[A-Za-z]{2,4})\)$/u;
const QUESTION_CHOICE_RE = /^(?:yes|no|for|against|none\s+of\s+these\s+candidates)$/iu;
const QUESTION_HEADING_RE =
  /\b(?:state\s+question|ballot\s+question|question\s+(?:(?:no\.?|num\.?)\s*)?\d|measure\s+\d|referendum)\b/iu;
const OFFICIAL_BANNER_RE = /\b(?:final\s+official|official\s+(?:results|final|canvass))\b/iu;
const UNOFFICIAL_BANNER_RE = /\b(?:unofficial|preliminary|election\s+night)\b/iu;
const TURNOUT_REGISTERED_AFTER_RE = /registered\s+voters\s*:?\s*([\d,]+)/iu;
const TURNOUT_REGISTERED_BEFORE_RE = /([\d,]+)\s+registered\s+voters\b/iu;
const TURNOUT_BALLOTS_RE = /(?:total\s+)?ballots?\s+cast\s*:?\s*([\d,]+)/iu;

export type ClarkNvParsedPage = {
  readonly electionDate: string | null;
  readonly electionLabel: string | null;
  readonly official: boolean;
  readonly registeredVoters: number | null;
  readonly ballotsCast: number | null;
  readonly tallies: readonly ContestTally[];
};

function textWithBreaks($: ReturnType<typeof load>, selector: string): string {
  const parts: string[] = [];
  $(selector).each((_, el) => {
    const html = $(el).html();
    if (html === null) return;
    const spaced = load(html.replace(/<br\s*\/?>/giu, ' ')).text();
    const cleaned = cleanCell(spaced).replace(/\s+/gu, ' ');
    if (cleaned !== '') parts.push(cleaned);
  });
  return cleanCell(parts.join(' ')).replace(/\s+/gu, ' ');
}

function splitClarkCandidateParty(
  rawName: string,
  rawPartyCell: string,
): { readonly name: string; readonly partyText: string | null } {
  let name = cleanCell(rawName).replace(/\s+/gu, ' ');
  let partyText: string | null =
    rawPartyCell === '' || /^(?:np|non-?partisan)$/iu.test(rawPartyCell) ? null : rawPartyCell;

  const prefixMatch = CANDIDATE_PARTY_PREFIX_RE.exec(name);
  if (prefixMatch?.groups?.['party'] !== undefined && prefixMatch.groups['name'] !== undefined) {
    const tag = cleanCell(prefixMatch.groups['party']).toUpperCase();
    name = cleanCell(prefixMatch.groups['name']).replace(/\s+/gu, ' ');
    if (partyText === null && tag !== 'NP') partyText = tag;
  } else {
    const suffixMatch = CANDIDATE_PARTY_SUFFIX_RE.exec(name);
    if (suffixMatch?.groups?.['name'] !== undefined && suffixMatch.groups['party'] !== undefined) {
      name = cleanCell(suffixMatch.groups['name']).replace(/\s+/gu, ' ');
      const tag = cleanCell(suffixMatch.groups['party']).toUpperCase();
      if (partyText === null && tag !== 'NP') partyText = tag;
    }
  }
  return { name, partyText };
}

/** Extracts the ISO election date from a Clark County Election Department results page. */
export function parseClarkNvElectionDate(html: string): string | null {
  const $ = load(html);
  const headerText = textWithBreaks(
    $,
    'title, h1, h2, .election-title, .election-header, #electionTitle, #frmParams_ELECTION_TITLELabel',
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
  const generalMatch = GENERAL_YEAR_RE.exec(headerText);
  const generalYearStr = generalMatch?.groups?.['y1'] ?? generalMatch?.groups?.['y2'];
  if (generalYearStr !== undefined) {
    const year = Number(generalYearStr);
    if (Number.isInteger(year) && year >= 2000 && year <= 2100 && year % 2 === 0) {
      return novemberElectionDay(year);
    }
  }
  const primaryMatch = PRIMARY_YEAR_RE.exec(headerText);
  const primaryYearStr = primaryMatch?.groups?.['y1'] ?? primaryMatch?.groups?.['y2'];
  if (primaryYearStr !== undefined) {
    const year = Number(primaryYearStr);
    if (Number.isInteger(year) && year >= 2000 && year <= 2100 && year % 2 === 0) {
      // NRS 293.175: Nevada primary election is held on the second Tuesday in June of even years.
      return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
    }
  }
  return null;
}

/** Parses one Clark County Election Department summary HTML page into contest tallies and turnout. */
export function parseClarkNvHtml(html: string): ClarkNvParsedPage {
  const $ = load(html);
  const electionDate = parseClarkNvElectionDate(html);
  const gridViewOffices = $('span[id^="GridView3_"][id$="_lblOffice"]');
  const contestBlocks = $('.contest-block, .race-block, table.contest-table, section.contest');
  if (electionDate === null && gridViewOffices.length === 0 && contestBlocks.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a Clark County NV results page');
  }

  const bannerText = textWithBreaks(
    $,
    'h1, h2, .election-title, .election-status, .results-status, #statusBanner, #frmParams_ELECTION_TITLELabel, #frmParams_RESULTS_MODELabel',
  );
  const electionLabel =
    cleanCell(
      $('#frmParams_ELECTION_TITLELabel, h1, .election-title, #electionTitle').first().text(),
    ).replace(/\s+/gu, ' ') || null;
  const official = OFFICIAL_BANNER_RE.test(bannerText) && !UNOFFICIAL_BANNER_RE.test(bannerText);
  const isPrimary = /\bprimary\b/iu.test(bannerText);

  const pageText = $.text().replace(/\s+/gu, ' ');
  const regMatch =
    TURNOUT_REGISTERED_AFTER_RE.exec(pageText)?.[1] ??
    TURNOUT_REGISTERED_BEFORE_RE.exec(pageText)?.[1];
  const ballotsMatch = TURNOUT_BALLOTS_RE.exec(pageText)?.[1];
  const registeredVoters =
    regMatch !== undefined ? countCell(SOURCE_ID, regMatch.replaceAll(',', '')) : null;
  let ballotsCast =
    ballotsMatch !== undefined ? countCell(SOURCE_ID, ballotsMatch.replaceAll(',', '')) : null;
  if (ballotsCast === null) {
    $('#GridView1 tr').each((_, tr) => {
      if (ballotsCast !== null) return;
      const cells = $(tr)
        .children('td, th')
        .map((__, c) => cleanCell($(c).text()))
        .get();
      if (cells.length >= 2 && /^total$/iu.test(cells[0] ?? '')) {
        const parsed = countCell(SOURCE_ID, (cells[1] ?? '').replaceAll(',', ''));
        if (parsed !== null) ballotsCast = parsed;
      }
    });
  }

  const tallies: ContestTally[] = [];

  if (gridViewOffices.length > 0) {
    gridViewOffices.each((_, officeEl) => {
      const id = $(officeEl).attr('id') ?? '';
      const prefix = id.endsWith('lblOffice') ? id.slice(0, -'lblOffice'.length) : '';
      const contestName = cleanCell($(officeEl).text()).replace(/\s+/gu, ' ');
      if (contestName === '' || QUESTION_HEADING_RE.test(contestName)) return;

      const contestMsg =
        prefix !== '' ? cleanCell($(`#${prefix}lblContestMsg`).text()).replace(/\s+/gu, ' ') : '';
      const voteForNum = VOTE_FOR_RE.exec(`${contestName} ${contestMsg}`)?.[1];
      const magnitude =
        voteForNum !== undefined && Number(voteForNum) >= 1
          ? Number(voteForNum)
          : parseSeatCountFromTitle(contestName);

      const gridTable = prefix !== '' ? $(`#${prefix}GridView4`) : $('');
      if (gridTable.length === 0) return;

      const rows = gridTable.find('tr');
      const firstHeader = cleanCell(rows.first().find('th, td').first().text());
      if (/^response$/iu.test(firstHeader)) return;

      const acc = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: null,
        electionLabel,
      });

      const rawChoices = new Set<string>();
      rows.each((__, row) => {
        const $row = $(row);
        if ($row.children('th').length > 0) return;
        const cells = $row.children('td');
        if (cells.length < 2) return;
        const rawCandidate = cleanCell(cells.eq(0).text()).replace(/\s+/gu, ' ');
        // Live Clark County GridView4 layout: [Candidate, Graph, Votes, %/Total].
        const votesCell =
          cells.length >= 3
            ? cleanCell(cells.eq(2).text()) || cleanCell(cells.eq(1).text())
            : cleanCell(cells.eq(1).text());
        if (rawCandidate === '' || votesCell === '') return;
        if (/^(?:total|total\s+votes|overvotes?|undervotes?)$/iu.test(rawCandidate)) return;
        const votes = countCell(SOURCE_ID, votesCell.replaceAll(',', ''));
        if (votes === null) return;

        const { name, partyText } = splitClarkCandidateParty(rawCandidate, '');
        if (name === '') return;
        rawChoices.add(name);
        if (/^none\s+of\s+these\s+candidates$/iu.test(name)) return;

        acc.add({
          choice: name,
          namedWriteIn: null,
          partyText,
          votes,
          place: COUNTY_NAME,
          magnitude,
        });
      });

      if (
        rawChoices.size > 0 &&
        [...rawChoices].every((choice) => QUESTION_CHOICE_RE.test(choice))
      ) {
        return;
      }
      const built = acc.tally(SOURCE_ID, COUNTY_NAME);
      if (built.candidates.length > 0 || built.writeInTotal > 0) {
        tallies.push(built);
      }
    });
  } else {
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
        const rawNameCell = cleanCell($row.find('.candidate-name, td:first-child').first().text());
        const rawPartyCell = cleanCell($row.find('.candidate-party').first().text());
        const votesCell = cleanCell(
          $row.find('.candidate-votes, .votes, td:nth-child(2)').first().text(),
        );
        if (rawNameCell === '' || votesCell === '') return;
        if (/^(?:total|total\s+votes|overvotes?|undervotes?)$/iu.test(rawNameCell)) return;
        const votes = countCell(SOURCE_ID, votesCell.replaceAll(',', ''));
        if (votes === null) return;

        const { name: rawName, partyText } = splitClarkCandidateParty(rawNameCell, rawPartyCell);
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

      if (
        rawChoices.size > 0 &&
        [...rawChoices].every((choice) => QUESTION_CHOICE_RE.test(choice))
      ) {
        return;
      }
      tallies.push(acc.tally(SOURCE_ID, COUNTY_NAME));
    });
  }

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
  parserVersion: 2,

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

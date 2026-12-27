// Massachusetts official certified results (`ma-sos-results`): the Secretary of the
// Commonwealth's PD43+ Election Statistics database (`electionstats.state.ma.us`). Each biennial
// state election and state primary is queried at
// `/elections/search/year_from:<year>/year_to:<year>/stage:<General|Primaries>`, which returns a
// single HTML table containing every contest, district, stage, candidate, party, write-in total,
// and certified vote count.
import { novemberElectionDay, rulesFor } from '@citizenrun/rules';
import { MA_PARTISAN, MA_STATE_ELECTION } from '@citizenrun/rules/states/ma/statewide';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ma-sos-results'] as const;

const SOURCE_ID = 'ma-sos-results';
const HOST_URL = 'https://electionstats.state.ma.us';
export const MA_RESULTS_FROM_YEAR = 2018;

/** A U.S. House seat used to compute Massachusetts's biennial state primary date via the rules module. */
const HOUSE_SEAT = {
  state: 'MA',
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  schedule: MA_STATE_ELECTION,
  trackSet: MA_PARTISAN,
  staggerGroup: null,
  termYears: 2,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
} as const;

/** Offices voted in Massachusetts's March presidential primary rather than the September state primary. */
const PRESIDENTIAL_PRIMARY_OFFICES: ReadonlySet<string> = new Set([
  'President',
  'Party State Committee Man',
  'Party State Committee Woman',
]);

/** Historical Massachusetts biennial state primary dates prior to the rules module's served range. */
const MA_HISTORICAL_PRIMARIES: Readonly<Record<number, string>> = Object.freeze({
  2018: '2018-09-04',
  2020: '2020-09-01',
  2022: '2022-09-06',
});

/** The biennial state primary date for an even year from the Massachusetts rules module or historical map. */
export function maPrimaryDate(year: number): string | null {
  if (year % 2 !== 0 || year < MA_RESULTS_FROM_YEAR) return null;
  try {
    const contests = rulesFor('MA')?.contests({ office: HOUSE_SEAT, year }) ?? [];
    const dates = new Set(contests.filter((c) => c.kind === 'primary').map((c) => c.date));
    const [only] = dates;
    if (dates.size === 1 && only !== undefined) return only;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return MA_HISTORICAL_PRIMARIES[year] ?? null;
}

/** The search URL for a Massachusetts general or state primary election year. */
export function maSearchUrl(year: number, stage: 'General' | 'Primaries'): string {
  return `${HOST_URL}/elections/search/year_from:${String(year)}/year_to:${String(year)}/stage:${stage}`;
}

/** Determines whether a date is a Massachusetts biennial general or state primary date. */
export function maStageForDate(date: string): 'General' | 'Primaries' | null {
  const year = Number(date.slice(0, 4));
  if (year % 2 !== 0 || year < MA_RESULTS_FROM_YEAR) return null;
  if (novemberElectionDay(year) === date) return 'General';
  if (maPrimaryDate(year) === date) return 'Primaries';
  return null;
}

const WRITE_IN_MARKER = /\(Write-In\)/iu;
const PRIMARY_STAGE =
  /^(Democratic|Republican|Libertarian|Green-Rainbow|United Independent)\s+Primary$/iu;
const SPECIAL_STAGE = /\bSpecial\b/iu;

function cleanText(raw: string): string {
  return cleanCell(raw).replace(/\s+/gu, ' ');
}

function parseVotes(raw: string): number {
  const stripped = cleanCell(raw).replace(/,(?=\d{3}(?:\D|$))/gu, '');
  const count = countCell(SOURCE_ID, stripped);
  if (count === null) {
    throw new ResultsFormatError(SOURCE_ID, 'a candidate row has no vote count');
  }
  return count;
}

/**
 * Parses one PD43+ search results HTML page for a given date. Skips special elections (held on
 * separate dates) and, for state primaries, skips presidential-primary-only offices (held in March).
 */
export function parseMaHtml(html: string, date: string): readonly ContestTally[] {
  const stageMode = maStageForDate(date);
  const year = date.slice(0, 4);
  const $ = load(html);
  const table = $('table#search_results_table');
  if (table.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the search page holds no results table');
  }

  const tallies: ContestTally[] = [];
  table.find('> tbody > tr.election_item').each((_, row) => {
    const cells = $(row).children('td');
    const rowYear = cleanText(cells.eq(0).text());
    const office = cleanText(cells.eq(1).text());
    const districtRaw = cleanText(cells.eq(2).text());
    const stage = cleanText(cells.eq(3).text());
    if (rowYear !== year || office === '' || stage === '') return;
    if (SPECIAL_STAGE.test(stage)) return;

    const primaryMatch = PRIMARY_STAGE.exec(stage);
    const isPrimaryRow = primaryMatch !== null;
    if (stageMode === 'General' && !/^General Election$/iu.test(stage)) return;
    if (stageMode === 'Primaries') {
      if (!isPrimaryRow) return;
      if (PRESIDENTIAL_PRIMARY_OFFICES.has(office)) return;
    }

    const districtText =
      districtRaw === '' || /^statewide$/iu.test(districtRaw) ? null : districtRaw;
    const contest = new ContestAccumulator(office, {
      districtText,
      partyText: primaryMatch?.[1] ?? null,
      electionLabel: `${rowYear} ${stage}`,
    });

    const candidatesTable = cells.eq(4).find('table.candidates > tbody > tr');
    candidatesTable.each((__, candRow) => {
      const tr = $(candRow);
      if (tr.hasClass('other-candidates') || tr.hasClass('more_info')) return;
      const voteText = cleanText(tr.children('td.number').first().text());
      if (tr.hasClass('non_candidate')) {
        if (tr.hasClass('n_all_other_votes') && voteText !== '') {
          contest.writeInTotal += parseVotes(voteText);
        }
        return;
      }
      const name = cleanText(tr.find('td.candidate .name').text());
      if (name === '') return;
      const partyRaw = cleanText(tr.find('td.candidate .party').text());
      const isWriteIn = WRITE_IN_MARKER.test(partyRaw);
      const partyClean = partyRaw.replace(WRITE_IN_MARKER, '').trim();
      const votes = parseVotes(voteText);
      contest.add({
        choice: name,
        namedWriteIn: isWriteIn ? name : null,
        partyText: partyClean === '' ? null : partyClean,
        votes,
        place: null,
        magnitude: null,
      });
    });

    tallies.push(contest.tally(SOURCE_ID));
  });

  return sortTallies(tallies);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MA',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 2,

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates: string[] = [];
    const lastYear = Number(ctx.today.slice(0, 4));
    for (let year = MA_RESULTS_FROM_YEAR; year <= lastYear; year += 2) {
      const primary = maPrimaryDate(year);
      if (primary !== null) dates.push(primary);
      dates.push(novemberElectionDay(year));
    }
    return Promise.resolve(dates.sort());
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const stage = maStageForDate(date);
    if (stage === null) return null;
    const year = Number(date.slice(0, 4));
    return downloadExport(ctx, SOURCE, {
      date,
      url: maSearchUrl(year, stage),
      fileName: `ma-${String(year)}-${stage.toLowerCase()}.html`,
      previous,
    });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseMaHtml(decodeText(raw), date));
  },
};

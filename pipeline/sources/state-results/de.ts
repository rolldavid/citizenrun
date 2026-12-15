// Delaware's results (`de-sos-results`, PIPE-results-state): the Department of Elections' election
// archive page lists each election with its date and a results report; from 2020 on the report of a
// general, a primary or a presidential primary (`/reports/GE2024.html`) sits beside a CSV export of
// the same name (`/reports/GE2024.csv`) holding each candidate's statewide total per office: federal
// and state offices, the three counties' offices (council, levy court, row offices) and the City of
// Wilmington's. The 2018 elections and the special elections are published as HTML pages and PDF
// reports only, so they are not listed. A primary's file holds each party's contest on its own rows.
// The school board elections of May appear only inside a later election's file, with no archive row
// of their own, so their dates are not listed either.
import { parse as parseCsv } from 'csv-parse/sync';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'de-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const DE_ARCHIVE_URL = 'https://elections.delaware.gov/elections/election_archive.html';
const HOST = 'https://elections.delaware.gov';
/** The oldest election date read (D-1016). */
const HISTORY_FROM = '2018-01-01';

export const DE_COLUMNS: readonly string[] = [
  'office',
  'candidatename',
  'partyname',
  'electiondate',
  'machinevotessum',
  'absenteevotessum',
  'earlyvotessum',
  'totalvotessum',
  'totalvotespercentage',
  'xmlreporttime',
  'electionname',
];

export type DeElection = { readonly date: string; readonly csvUrl: string };

/** The archive's elections whose report has a CSV export beside it, with their dates. */
export function deElections(html: string): readonly DeElection[] {
  const $ = load(html);
  const out: DeElection[] = [];
  $('tr').each((_, tr) => {
    const dateText = $(tr).find('td[data-label="Election Date"]').text().trim();
    const date = /^(?<m>\d{1,2})\/(?<d>\d{1,2})\/(?<y>\d{4})$/u.exec(dateText);
    if (date === null) return;
    $(tr)
      .find('td[data-label="Results"] a[href]')
      .each((__, a) => {
        const href = $(a).attr('href') ?? '';
        const report = /^(?<dir>\/(?:reports|results\/enr))\/(?<name>[A-Z]{2}\d{4})\.html$/u.exec(
          href,
        );
        if (report === null) return;
        out.push({
          date: `${date.groups?.['y'] ?? ''}-${(date.groups?.['m'] ?? '').padStart(2, '0')}-${(date.groups?.['d'] ?? '').padStart(2, '0')}`,
          csvUrl: `${HOST}${report.groups?.['dir'] ?? ''}/${report.groups?.['name'] ?? ''}.csv`,
        });
      });
  });
  return out;
}

/** The county or city an office of its own names: `Kent County Levy Court District 5` is Kent's. */
function jurisdictionOf(office: string): string | null {
  if (/^(?:City of Wilmington|Wilmington City) /u.test(office)) return 'Wilmington';
  return /^(?<county>New Castle|Kent|Sussex) County /u.exec(office)?.groups?.['county'] ?? null;
}

type Row = Readonly<Record<string, string>>;

/**
 * The tallies of one date's rows of a CSV export: a contest per office, and per party in a primary.
 * A file can hold earlier elections too (the 2026 primary's holds every election from 2020 on, the
 * school board elections of May among them), so only the rows of the date are read. A file whose
 * rows all name one other date is that election's own: the 2020 presidential primary's file keeps
 * the date the primary was first set for (April 28), the archive the date it was held (July 7).
 */
export function parseDeText(text: string, date: string): readonly ContestTally[] {
  let records: string[][];
  try {
    records = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = records;
  if (
    header === undefined ||
    header.length !== DE_COLUMNS.length ||
    header.some((name, i) => name !== DE_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const all: Row[] = body.map((values) =>
    Object.fromEntries(DE_COLUMNS.map((name, i) => [name, (values[i] ?? '').trim()])),
  );
  const dateOf = (row: Row): string => (row['electiondate'] ?? '').slice(0, 10);
  const fileDates = new Set(all.map(dateOf));
  const onDate = all.filter((row) => dateOf(row) === date);
  const rows = onDate.length === 0 && fileDates.size === 1 ? all : onDate;
  const contests = new Map<string, ContestAccumulator>();
  for (const row of rows) {
    const office = row['office'] ?? '';
    const label = row['electionname'] ?? '';
    if (office === '') throw new ResultsFormatError(SOURCE_ID, 'a row names no office');
    const primary = /primary/iu.test(label);
    const party = row['partyname'] || null;
    // Two school board elections of one day can each have a `District A`: the election is part of the contest.
    const key = `${label}|${office}|${primary ? (party ?? '') : ''}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(office, {
        districtText: null,
        partyText: primary ? party : null,
        electionLabel: label || null,
      });
      contests.set(key, contest);
    }
    contest.add({
      choice: row['candidatename'] ?? '',
      namedWriteIn: null,
      partyText: party,
      votes: countCell(SOURCE_ID, row['totalvotessum']) ?? 0,
      place: null,
      magnitude: null,
    });
  }
  return sortTallies(
    [...contests.values()].map((contest) =>
      contest.tally(SOURCE_ID, jurisdictionOf(contest.contestName)),
    ),
  );
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly DeElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly DeElection[] | null> {
  let elections = electionsByRun.get(ctx);
  if (elections === undefined) {
    elections = fetchPage(ctx, SOURCE, DE_ARCHIVE_URL).then((page) =>
      page === null ? null : deElections(decodeText(page.bytes)),
    );
    electionsByRun.set(ctx, elections);
  }
  return elections;
}

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'DE',
  status: 'export',
  resolver: 'inventory',
  // No certified label of the Department is recorded.
  certifiedLabel: null,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return [...new Set(elections.map((e) => e.date))].filter((d) => d >= HISTORY_FROM).sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    if (elections === null) throw new ResultsFetchError(SOURCE_ID, 'archive_not_found');
    const onDate = elections.filter((e) => e.date === date);
    const [election] = onDate;
    if (election === undefined) return null;
    if (onDate.length > 1) throw new ResultsFetchError(SOURCE_ID, 'two_elections_one_date');
    const fileName = election.csvUrl.slice(election.csvUrl.lastIndexOf('/') + 1);
    return downloadExport(ctx, SOURCE, { date, url: election.csvUrl, fileName, previous });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseDeText(decodeText(raw), date));
  },
};

export const deResults: StateResultsSource = SOURCE;

// The Maryland State Board of Elections' candidate lists (PIPE-filings): one list per election in two
// parts, the "Statewide Offices" list (md-sbe-statewide) and the "Local Offices" list (md-sbe-local),
// each an HTML page with a "Download (CSV)" file of the whole part in one layout. The file names
// its election in its own name (`2026_GG_statewide_candidatelist.csv`: the 2026 Gubernatorial
// General), and carries no election date, so the election is the one the file name names.
//
// Each row carries the candidate's campaign mailing address, public phone, email, website and
// social accounts, and for a ticket the running mate's (D-084): `parse` reads each row by the
// indexes of its allow-listed columns only, so none of those columns is ever read into a variable.
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { UnmappedStatusError, mapStatus } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext, ParseResult, ParsedFiling } from '../../types.ts';
import { MD_SBE_STATUS, mdParty } from './status-map.ts';

export const MD_STATE = 'MD';

/** The file's header, in order, as both parts wrote it for the 2026 general (read 2026-11-29). */
export const MD_SBE_COLUMNS: readonly string[] = [
  'Office Name',
  'Contest Run By District Name and Number',
  'Candidate Ballot Last Name and Suffix',
  'Candidate First Name and Middle Name',
  'Additional Information',
  'Office Political Party',
  'Candidate Residential Jurisdiction',
  'Candidate Gender',
  'Candidate Status',
  'Filing Type and Date',
  'Campaign Mailing Address',
  'Campaign Mailing City State and Zip',
  'Public Phone',
  'Email',
  'Website',
  'Facebook',
  'X',
  'Other',
  'Committee Name',
  'Has Related Candidate',
  'Related Candidate Last Name and Suffix',
  'Related Candidate First Name and Middle Name',
  'Related Office Political Party',
  'Related Candidate County of Residence',
  'Related Candidate Gender',
  'Related Candidate Status',
  'Related Candidate Filing Type and Date',
  'Related Candidate Campaign Mailing Address',
  'Related Candidate Campaign Mailing City State and Zip',
  'Related Candidate Email',
  'Related Candidate Website',
  'Related Candidate Facebook',
  'Related Candidate X',
  'Related Candidate Other Social',
];

/** The address, phone, email, website and social columns: never read (D-084). */
export const MD_SBE_CONTACT_COLUMNS: readonly string[] = [
  'Campaign Mailing Address',
  'Campaign Mailing City State and Zip',
  'Public Phone',
  'Email',
  'Website',
  'Facebook',
  'X',
  'Other',
  'Related Candidate Campaign Mailing Address',
  'Related Candidate Campaign Mailing City State and Zip',
  'Related Candidate Email',
  'Related Candidate Website',
  'Related Candidate Facebook',
  'Related Candidate X',
  'Related Candidate Other Social',
];

/** The ballot name is written from the first-name column and the last-name column, first name first. */
export const MD_SBE_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

function at(column: string): number {
  return MD_SBE_COLUMNS.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  office: at('Office Name'),
  contest: at('Contest Run By District Name and Number'),
  last: at('Candidate Ballot Last Name and Suffix'),
  first: at('Candidate First Name and Middle Name'),
  party: at('Office Political Party'),
  residence: at('Candidate Residential Jurisdiction'),
  status: at('Candidate Status'),
  filed: at('Filing Type and Date'),
  related: at('Has Related Candidate'),
  relatedLast: at('Related Candidate Last Name and Suffix'),
  relatedFirst: at('Related Candidate First Name and Middle Name'),
  relatedParty: at('Related Office Political Party'),
  relatedStatus: at('Related Candidate Status'),
  relatedFiled: at('Related Candidate Filing Type and Date'),
} as const;

const BOM = String.fromCharCode(0xfeff);
const US_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/u;
/** `<label>` or `<label> - MM/DD/YYYY`: a status cell, or a filing type and its date. */
const LABEL_AND_DATE = /^(.*?)(?:\s+-\s+(\d{2}\/\d{2}\/\d{4}))?$/u;
/** The list file's name: `<year>_<code>_...candidatelist.csv`. */
const LIST_FILE = /\/(\d{4})_(G[GP]|P[GP])_[a-z_]*candidatelist\.csv$/iu;
/** A contest cell that names the whole state. */
const STATEWIDE_CONTEST = /^state of maryland$/iu;
/** The county a contest cell names when it is not a district: `Allegany`, `Baltimore City`, `Saint Mary's`. */
const MD_COUNTY_CELLS: ReadonlySet<string> = new Set([
  'allegany',
  'anne arundel',
  'baltimore city',
  'baltimore county',
  'calvert',
  'caroline',
  'carroll',
  'cecil',
  'charles',
  'dorchester',
  'frederick',
  'garrett',
  'harford',
  'howard',
  'kent',
  'montgomery',
  "prince george's",
  "queen anne's",
  "saint mary's",
  'somerset',
  'talbot',
  'washington',
  'wicomico',
  'worcester',
]);

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** `MM/DD/YYYY` as `YYYY-MM-DD`, or null when it is not a real date in that form. */
export function mdIsoDate(text: string): string | null {
  const match = US_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const [year, month, day] = [Number(match[3]), Number(match[1]), Number(match[2])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

/** A status or filing cell split into its label and its date (null when the cell has none). */
export function mdLabelAndDate(text: string): { label: string; date: string | null } {
  const match = LABEL_AND_DATE.exec(text.replace(/\s+/gu, ' ').trim());
  return { label: match?.[1] ?? '', date: match?.[2] === undefined ? null : mdIsoDate(match[2]) };
}

/** The election a list file names: its year and its kind (`GG`/`PG` general, `GP`/`PP` primary); null for another name. */
export function mdElectionOfListUrl(url: string): { year: string; kind: ElectionKind } | null {
  const match = LIST_FILE.exec(new URL(url).pathname);
  if (match === null) {
    return null;
  }
  const code = (match[2] ?? '').toUpperCase();
  return { year: match[1] ?? '', kind: code.endsWith('G') ? 'general' : 'primary' };
}

/**
 * The date of a list's election: for a primary, the one date of the year that holds primaries in the
 * context; for a general, the year's latest date that holds general elections (municipal generals
 * come earlier in the year, the state's general in November). Null for a year with no such date, or
 * several primary dates.
 */
export function resolveMdElection(
  election: { year: string; kind: ElectionKind },
  parse: ParseContext,
): string | null {
  const dates = [
    ...new Set(
      parse.elections
        .filter((row) => row.kind === election.kind && row.date.startsWith(`${election.year}-`))
        .map((row) => row.date),
    ),
  ].sort(byteOrder);
  if (election.kind === 'primary') {
    const [only] = dates;
    return dates.length === 1 && only !== undefined ? only : null;
  }
  return dates.at(-1) ?? null;
}

/** The county a contest cell names (`Allegany County`, `Baltimore City`), or null for a district. */
export function mdCountyOfContest(contest: string): string | null {
  const word = contest.trim().toLowerCase();
  if (!MD_COUNTY_CELLS.has(word)) {
    return null;
  }
  return word === 'baltimore city' || word === 'baltimore county'
    ? contest.trim()
    : `${contest.trim()} County`;
}

/** What a part's rows place on: the statewide part's districts, or the local part's counties. */
export type MdPart = 'statewide' | 'local';

/** One list's own constants: its source id, the CSV file and the page a person reads. */
export type MdList = {
  readonly source: string;
  readonly part: MdPart;
  readonly csvUrl: string;
  readonly pageUrl: string;
};

/**
 * The office, district and jurisdiction texts of a row. The office text is the office cell, the
 * district cell when it names a district, and the county when the contest is a county's (the local
 * part, and circuit court seats, whose candidates reside in the county they run in); so two
 * candidates of one name for one office of two counties keep two filing keys.
 */
export function mdContestTexts(
  list: MdList,
  office: string,
  contest: string,
  residence: string,
): { office_text: string; district_text: string | null; jurisdiction_text: string | null } {
  const county = mdCountyOfContest(contest);
  const district =
    county !== null || STATEWIDE_CONTEST.test(contest) || contest === '' ? null : contest;
  const byCounty = list.part === 'local' || /^judicial circuit \d+$/iu.test(contest);
  const jurisdiction = byCounty ? (county ?? (residence === '' ? null : residence)) : null;
  return {
    office_text: [office, district, jurisdiction].filter((part) => part !== null).join(', '),
    district_text: district,
    jurisdiction_text: jurisdiction,
  };
}

/** A row's status from its status cell; null when the label is not in the map (counted, never defaulted). */
function statusOf(cellText: string): CandidacyStatusFromFiling | null {
  try {
    return mapStatus(MD_SBE_STATUS, mdLabelAndDate(cellText).label);
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return null;
    }
    throw error;
  }
}

/** The ballot name from the first-name and last-name cells, first name first; empty when the last name is. */
function ballotName(first: string, last: string): string {
  return last === '' ? '' : [first, last].filter((part) => part !== '').join(' ');
}

/** What a row's office places on: the contest map of the part. */
export type MdResolve = (row: AllowedFilingRow, parse: ParseContext) => string | null;

/** The election kind of a placed row: its office's own election on the date, else the list's. */
function electionKindOf(
  officeHint: string | null,
  date: string,
  listKind: ElectionKind,
  parse: ParseContext,
): ElectionKind {
  if (officeHint === null) {
    return listKind;
  }
  const own = parse.elections.filter(
    (election) => election.officeSlug === officeHint && election.date === date,
  );
  const kinds = new Set(own.map((election) => election.kind));
  const [only] = kinds;
  return kinds.size === 1 && only !== undefined ? only : listKind;
}

type Read = { readonly row: AllowedFilingRow; readonly listKind: ElectionKind };

/**
 * The standing one of two rows of one filing key: an identical copy, the `filed` row over one that
 * ended, else the later filing date; null when neither stands over the other (both filed, or the
 * same date), which the parse counts as an error.
 */
export function standing(a: AllowedFilingRow, b: AllowedFilingRow): AllowedFilingRow | null {
  if (JSON.stringify(a) === JSON.stringify(b)) {
    return a;
  }
  if ((a.status === 'filed') !== (b.status === 'filed')) {
    return a.status === 'filed' ? a : b;
  }
  if (
    a.status === 'filed' ||
    a.filed_on === null ||
    b.filed_on === null ||
    a.filed_on === b.filed_on
  ) {
    return null;
  }
  return a.filed_on > b.filed_on ? a : b;
}

/** The person of a row (the candidate, or a ticket's running mate) to its allow-listed fields, or null. */
function readPerson(
  list: MdList,
  input: {
    office: string;
    contest: string;
    residence: string;
    first: string;
    last: string;
    party: string;
    status: string;
    filed: string;
  },
  election: { date: string; kind: ElectionKind },
): Read | null {
  const name = ballotName(input.first, input.last);
  const status = statusOf(input.status);
  if (input.office === '' || name === '' || status === null) {
    return null;
  }
  return {
    row: {
      name,
      ...nameParts(name, MD_SBE_NAME_FORMAT),
      ...mdContestTexts(list, input.office, input.contest, input.residence),
      party: mdParty(input.party),
      filed_on: mdLabelAndDate(input.filed).date,
      status,
      election_date: election.date,
      source_url: list.pageUrl,
    },
    listKind: election.kind,
  };
}

/** A body's records, header dropped; FilingFormatError for a page, a non-CSV body or another header. */
function records(raw: Uint8Array): string[][] {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the candidate list');
  }
  let all: string[][];
  try {
    // A quote inside an unquoted field (a nickname) is kept as written.
    all = parseCsv(text, { relax_column_count: true, relax_quotes: true, skip_empty_lines: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = all;
  // The file's header ends with a comma, an empty last column the rows do not have.
  const named = (header ?? []).map((column) => column.trim());
  while (named.at(-1) === '') {
    named.pop();
  }
  if (
    named.length !== MD_SBE_COLUMNS.length ||
    named.some((column, index) => column !== MD_SBE_COLUMNS[index])
  ) {
    throw new FilingFormatError('the header is not the layout of the candidate list');
  }
  return data;
}

/**
 * Pure: a part's CSV to allow-listed rows. A ticket's running mate (`Has Related Candidate` `Yes`
 * on an office cell that names two offices, `Governor / Lt. Governor`) is a row of the second
 * office; any other related candidate is counted as withheld.
 */
export function parseMdSbeList(
  list: MdList,
  resolve: MdResolve,
  raw: Uint8Array,
  parse: ParseContext,
): ParseResult {
  const data = records(raw);
  const listElection = mdElectionOfListUrl(list.csvUrl);
  const date = listElection === null ? null : resolveMdElection(listElection, parse);
  let errors = 0;
  let withheld = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const byKey = new Map<string, Read>();
  const keep = (read: Read): void => {
    const key = filingKey({
      state: MD_STATE,
      source: list.source,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    const before = byKey.get(key);
    if (before === undefined) {
      byKey.set(key, read);
      return;
    }
    // One person's several candidacies for one office (a petition that fell short, then a
    // write-in) are one filing: the standing one is kept and the others are counted as withheld.
    const winner = standing(before.row, read.row);
    if (winner === null) {
      errors += 1;
      return;
    }
    withheld += 1;
    byKey.set(key, winner === before.row ? before : read);
  };
  for (const record of data) {
    for (const index of [COLUMN.party, COLUMN.relatedParty]) {
      const party = cell(record, index);
      if (party !== '') {
        partyLabels.add(party);
      }
    }
    for (const index of [COLUMN.status, COLUMN.relatedStatus]) {
      const label = mdLabelAndDate(cell(record, index)).label;
      if (label !== '') {
        statusLabels.add(label);
      }
    }
    if (record.length < MD_SBE_COLUMNS.length || listElection === null || date === null) {
      errors += 1;
      continue;
    }
    const election = { date, kind: listElection.kind };
    const office = cell(record, COLUMN.office);
    const contest = cell(record, COLUMN.contest);
    const residence = cell(record, COLUMN.residence);
    const read = readPerson(
      list,
      {
        office,
        contest,
        residence,
        first: cell(record, COLUMN.first),
        last: cell(record, COLUMN.last),
        party: cell(record, COLUMN.party),
        status: cell(record, COLUMN.status),
        filed: cell(record, COLUMN.filed),
      },
      election,
    );
    if (read === null) {
      errors += 1;
      continue;
    }
    keep(read);
    if (cell(record, COLUMN.related).toLowerCase() !== 'yes') {
      continue;
    }
    const [, second] = office.split(' / ');
    if (second === undefined || second.trim() === '') {
      withheld += 1;
      continue;
    }
    const mate = readPerson(
      list,
      {
        office: second.trim(),
        contest,
        residence: '',
        first: cell(record, COLUMN.relatedFirst),
        last: cell(record, COLUMN.relatedLast),
        party: cell(record, COLUMN.relatedParty),
        status: cell(record, COLUMN.relatedStatus),
        filed: cell(record, COLUMN.relatedFiled),
      },
      election,
    );
    if (mate === null) {
      errors += 1;
      continue;
    }
    keep(mate);
  }
  const rows: ParsedFiling[] = [...byKey.values()].map((read) => {
    const officeHint = resolve(read.row, parse);
    return {
      row: read.row,
      electionKind: electionKindOf(officeHint, read.row.election_date, read.listKind, parse),
      officeHint,
      facts: [],
    };
  });
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
  };
}

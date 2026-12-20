// The North Carolina State Board of Elections adapter (PIPE-adapter-nc): the yearly candidate file,
// every contest from the US Senate down to sanitary districts. The file's rows carry the candidate's
// street address, phones and email (D-084): `parse` reads each row by the indexes of its allow-listed
// columns only, so no contact column is ever read into a variable.
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { Fact } from '../../../lib/facts.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { datasetFact } from '../../cross-check.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { PRESENCE_STATUS, filingParty } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { FilingAdapter, ParseContext, ParseResult, ParsedFiling } from '../../types.ts';
import { ncDistrictText, resolveOffice } from './contest-map.ts';
import { ncElectionKind } from './elections.ts';
import { NC_LIST_PAGE, fetchNcList } from './fetch.ts';

/** The file's header, in order (the State Board's layout file, from 01/01/2022). */
export const NC_COLUMNS: readonly string[] = [
  'election_dt',
  'county_name',
  'contest_name',
  'name_on_ballot',
  'first_name',
  'middle_name',
  'last_name',
  'name_suffix_lbl',
  'nick_name',
  'street_address',
  'city',
  'state',
  'zip_code',
  'phone',
  'office_phone',
  'business_phone',
  'email',
  'candidacy_dt',
  'party_contest',
  'party_candidate',
  'is_unexpired',
  'has_primary',
  'is_partisan',
  'vote_for',
  'term',
];

/**
 * The header of the files before the layout of 01/01/2022 (the 2018 and 2020 lists): the same
 * columns without `email`.
 */
export const NC_COLUMNS_BEFORE_2022: readonly string[] = NC_COLUMNS.filter(
  (column) => column !== 'email',
);

/** The candidate's contact columns; `parse` never reads them. */
export const NC_CONTACT_COLUMNS: readonly string[] = [
  'street_address',
  'city',
  'state',
  'zip_code',
  'phone',
  'office_phone',
  'business_phone',
  'email',
];

/** `name_on_ballot` is written first name first (`Valerie P. Foushee`, `Charles R. Noblin, Jr.`). */
export const NC_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The indexes of the columns `parse` reads in a layout; nothing else of a row is read. */
function columnsOf(layout: readonly string[]) {
  return {
    electionDate: layout.indexOf('election_dt'),
    county: layout.indexOf('county_name'),
    contest: layout.indexOf('contest_name'),
    name: layout.indexOf('name_on_ballot'),
    filedOn: layout.indexOf('candidacy_dt'),
    contestParty: layout.indexOf('party_contest'),
    party: layout.indexOf('party_candidate'),
    partisan: layout.indexOf('is_partisan'),
    voteFor: layout.indexOf('vote_for'),
    term: layout.indexOf('term'),
  } as const;
}
type Columns = ReturnType<typeof columnsOf>;

/** The forms of `is_partisan` the layout file and the file use. */
const PARTISAN_FORMS: Readonly<Record<string, boolean>> = { TRUE: true, FALSE: false };

const US_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/u;

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** `MM/DD/YYYY` as `YYYY-MM-DD`, or null when it is not a real date in that form. */
function isoDate(value: string): string | null {
  const match = US_DATE.exec(value.trim());
  if (match === null) {
    return null;
  }
  const [, mm = '', dd = '', yyyy = ''] = match;
  const month = Number(mm);
  const day = Number(dd);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(Number(yyyy), month)) {
    return null;
  }
  return `${yyyy}-${mm}-${dd}`;
}

/** A whole number of at least 1 in the file's digit form, or null. */
function wholeNumber(value: string): number | null {
  return /^[1-9]\d*$/u.test(value) ? Number(value) : null;
}

/** The fields of one row `parse` keeps, read by index. */
type Read = {
  readonly row: AllowedFilingRow;
  readonly county: string | null;
  readonly contestParty: string | null;
  readonly voteFor: string;
  readonly term: string;
  readonly partisan: string;
};

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').trim();
}

/** One data record to its allow-listed fields, or null when a required field is empty or malformed. */
function readRecord(record: readonly string[], COLUMN: Columns, sourceUrl: string): Read | null {
  const name = cell(record, COLUMN.name);
  const contest = cell(record, COLUMN.contest);
  const electionDate = isoDate(cell(record, COLUMN.electionDate));
  if (name === '' || contest === '' || electionDate === null) {
    return null;
  }
  const filedOn = cell(record, COLUMN.filedOn);
  const county = cell(record, COLUMN.county);
  const contestParty = cell(record, COLUMN.contestParty);
  return {
    row: {
      name,
      ...nameParts(name, NC_NAME_FORMAT),
      office_text: contest,
      district_text: ncDistrictText(contest),
      jurisdiction_text: county === '' ? null : county,
      party: filingParty(cell(record, COLUMN.party)),
      filed_on: filedOn === '' ? null : isoDate(filedOn),
      status: PRESENCE_STATUS.NC,
      election_date: electionDate,
      source_url: sourceUrl,
    },
    county: county === '' ? null : county,
    contestParty: contestParty === '' ? null : contestParty,
    voteFor: cell(record, COLUMN.voteFor),
    term: cell(record, COLUMN.term),
    partisan: cell(record, COLUMN.partisan),
  };
}

/** True when two reads of one key agree on every kept field but the county. */
function sameFiling(a: Read, b: Read): boolean {
  return (
    JSON.stringify({ ...a.row, jurisdiction_text: null }) ===
      JSON.stringify({ ...b.row, jurisdiction_text: null }) &&
    a.contestParty === b.contestParty &&
    a.voteFor === b.voteFor &&
    a.term === b.term &&
    a.partisan === b.partisan
  );
}

/** The office facts of a placed row (PIPE-filings template cross-checks): seats, term and partisan, quoted from the contest. */
function officeFacts(
  read: Read,
  officeHint: string | null,
  parse: ParseContext,
  sourceUrl: string,
): Fact[] {
  if (officeHint === null) {
    return [];
  }
  const office = parse.offices.find((candidate) => candidate.slug === officeHint);
  // A placeholder office stands for a whole body with no template; a contest's columns are not its facts.
  if (office === undefined || office.placeholder) {
    return [];
  }
  const contest = read.row.office_text;
  const fact = (
    field: 'seats' | 'term_years' | 'partisan',
    value: number | boolean,
    column: string,
    written: string,
  ): Fact =>
    datasetFact({
      table: 'offices',
      key: officeHint,
      field,
      value,
      sourceUrl,
      quote: `${contest}; ${column}=${written}`,
      checkedAt: parse.checkedAt,
    });
  const facts: Fact[] = [];
  const seats = wholeNumber(read.voteFor);
  if (seats !== null) {
    facts.push(fact('seats', seats, 'vote_for', read.voteFor));
  }
  const term = wholeNumber(read.term);
  if (term !== null) {
    facts.push(fact('term_years', term, 'term', read.term));
  }
  const partisan = PARTISAN_FORMS[read.partisan];
  if (partisan !== undefined) {
    facts.push(fact('partisan', partisan, 'is_partisan', read.partisan));
  }
  return facts;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** How one candidate file is read: the source id of its keys, its proof URL and the layouts it may have. */
export type NcListOptions = {
  readonly source: string;
  readonly sourceUrl: string;
  readonly layouts: readonly (readonly string[])[];
};

/** Pure: the bytes of a Candidate_Listing_<year>.csv to allow-listed rows. */
function parseNcList(raw: Uint8Array, parse: ParseContext): ParseResult {
  return parseNcListText(new TextDecoder('utf-8').decode(raw), parse, {
    source: 'nc-sbe',
    sourceUrl: NC_LIST_PAGE,
    layouts: [NC_COLUMNS],
  });
}

/**
 * Pure: the text of one candidate file to allow-listed rows. Its header must be one of
 * `opts.layouts`, column for column; each row is read by that layout's indexes.
 */
export function parseNcListText(
  input: string,
  parse: ParseContext,
  opts: NcListOptions,
): ParseResult {
  let text = input;
  if (text.startsWith('﻿')) {
    text = text.slice(1);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is not a CSV file');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, relax_quotes: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  const layout = opts.layouts.find(
    (columns) =>
      header !== undefined &&
      header.length === columns.length &&
      header.every((column, index) => column.trim() === columns[index]),
  );
  if (layout === undefined) {
    throw new FilingFormatError('the header is not the layout of the candidate file');
  }
  const COLUMN = columnsOf(layout);
  let errors = 0;
  // A contest that spans counties is listed once per county; its copies are one filing.
  const filings = new Map<string, { read: Read; counties: Set<string | null> }>();
  for (const record of data) {
    if (record.length !== layout.length) {
      errors += 1;
      continue;
    }
    const read = readRecord(record, COLUMN, opts.sourceUrl);
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: 'NC',
      source: opts.source,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { read, counties: new Set([read.county]) });
    } else if (sameFiling(seen.read, read)) {
      seen.counties.add(read.county);
    } else {
      errors += 1;
    }
  }
  const rows: ParsedFiling[] = [];
  for (const { read, counties } of filings.values()) {
    const [county] = counties;
    const row: AllowedFilingRow = {
      ...read.row,
      jurisdiction_text: counties.size === 1 ? (county ?? null) : null,
    };
    const officeHint = resolveOffice(row, parse);
    rows.push({
      row,
      electionKind: ncElectionKind(
        {
          officeSlug: officeHint,
          electionDate: row.election_date,
          contestParty: filingParty(read.contestParty),
        },
        parse,
      ),
      officeHint,
      facts: officeFacts(read, officeHint, parse, opts.sourceUrl),
    });
  }
  const partyLabels = new Set<string>();
  for (const record of data) {
    const label = cell(record, COLUMN.party);
    if (label !== '') {
      partyLabels.add(label);
    }
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

/** The adapter with its own fetcher, or the run's when `fetcher` is null. */
export function createNcSbe(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: 'nc-sbe',
    state: 'NC',
    class: 'single_file',
    conditional: true,
    coversLocalOffices: true,
    recheckPlacement: true,
    fetch: (ctx) => fetchNcList(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseNcList,
  };
}

/** The registered North Carolina adapter; its fetch uses the run's fetcher. */
export const ncSbe: FilingAdapter = createNcSbe({ fetcher: null });

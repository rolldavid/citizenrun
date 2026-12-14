// MEDSL's `LOCAL` rows (D-942 O-B; PIPE-contest-inventory inputs): the same state-year files
// loadMedslYear opens, read with the place columns a local contest needs. In a year whose files
// write no LOCAL dataverse, a blank dataverse is read as LOCAL (D-982). Lines that count ballots or
// voters are never read, whatever their dataverse. Rows of every other dataverse are skipped
// silently; nothing here downloads a file.
import { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import type { CsvError } from 'csv-parse';
import { parse as parseSync } from 'csv-parse/sync';
import {
  MEDSL_PARTY_DETAILED,
  MedslFormatError,
  MedslHeaderError,
  medslStage,
  missingMedslColumns,
} from './medsl.ts';
import type { MedslRow, MedslSkip } from './medsl.ts';

/** The same datasets as the federal, statewide and legislative reader (PIPE-results-money). */
export { SOURCE_IDS } from './medsl.ts';

/** The place columns read besides MEDSL_COLUMNS. */
export const MEDSL_LOCAL_COLUMNS = [
  'county_fips',
  'county_name',
  'jurisdiction_fips',
  'jurisdiction_name',
] as const;

/** The dataverse this reader keeps. */
export const MEDSL_LOCAL_DATAVERSE = 'LOCAL';

/**
 * The years whose files write no LOCAL dataverse at all: there a row with a blank dataverse is read
 * as LOCAL (D-982). The blank value also holds statewide, judicial and prosecutor contests; the
 * inventory's rules decide those, so they are not dropped here. 2022's codebook gives the
 * dataverse values PRESIDENT, SENATE, HOUSE and STATE and leaves every other race blank, and every
 * 2022 state file read writes those values only. A year joins this set only from its files read.
 */
export const MEDSL_BLANK_LOCAL_YEARS: ReadonlySet<number> = new Set([2022]);

/**
 * A line that counts ballots or voters rather than a contest's votes: ballots cast or counted, cards
 * cast, registered voters, turnout, straight-party and over- and under-vote summary lines. 2022
 * writes them with a blank dataverse (Utah's `CARDS CAST`, Ohio's `BALLOTS COUNTED`) and 2024 some
 * with LOCAL (Alabama's `REGISTERED VOTERS - TOTAL`, South Carolina's `STRAIGHT PARTY 1`).
 */
export const MEDSL_NON_CONTEST_OFFICE =
  /\b(?:BALLOTS CAST|BALLOTS COUNTED|CARDS CAST|REGISTERED VOTERS|VOTERS REGISTERED|TURNOUT)\b|^(?:TOTAL )?(?:STRAIGHT[- ]?(?:PARTY|TICKET)|(?:OVER|UNDER)[- ]?VOTES?)\b/;

/**
 * Whether a row of a MEDSL file is read as LOCAL: its office is a contest, and its dataverse is
 * LOCAL, or blank in a year of MEDSL_BLANK_LOCAL_YEARS. Values as the file writes them.
 */
export function readsAsLocal(row: {
  readonly dataverse: string;
  readonly year: string | number;
  readonly office: string;
}): boolean {
  const office = collapse(row.office).toUpperCase();
  if (office === '' || MEDSL_NON_CONTEST_OFFICE.test(office)) {
    return false;
  }
  const dataverse = collapse(row.dataverse).toUpperCase();
  if (dataverse === MEDSL_LOCAL_DATAVERSE) {
    return true;
  }
  if (dataverse !== '') {
    return false;
  }
  const year = typeof row.year === 'number' ? row.year : Number(row.year.trim());
  return MEDSL_BLANK_LOCAL_YEARS.has(year);
}

export type MedslLocalRow = MedslRow & {
  /** Five digits, zero-padded; null when blank or not a county code. */
  readonly countyFips: string | null;
  readonly countyName: string | null;
  /** Digits only, zero-padded to 5 (a county) or 10 (a county subdivision); null when blank. */
  readonly jurisdictionFips: string | null;
  readonly jurisdictionName: string | null;
};

/** The header's delimiter and names; MedslFormatError when the line cannot be read. */
function parseHeader(line: string): { delimiter: string; header: string[] } {
  const headerLine = line.replace(/^\uFEFF/, '');
  const delimiter = headerLine.includes('\t') ? '\t' : ',';
  try {
    const records: string[][] = parseSync(headerLine, { delimiter, relax_quotes: false });
    return { delimiter, header: (records[0] ?? []).map((name) => name.trim()) };
  } catch {
    throw new MedslFormatError(1);
  }
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** A non-negative whole number, or one with a fraction of zeros only (`198.0`); null otherwise. */
function wholeNumber(value: string): number | null {
  const text = value.trim();
  if (!/^\d+(\.0+)?$/.test(text)) {
    return null;
  }
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : null;
}

function parseBool(value: string): boolean | null {
  const upper = value.trim().toUpperCase();
  return upper === 'TRUE' ? true : upper === 'FALSE' ? false : null;
}

/** The digits of a code column, a zero fraction allowed (some files write `4015.0`); null otherwise. */
function codeDigits(value: string): string | null {
  const match = /^(\d+)(\.0+)?$/.exec(value.trim());
  return match?.[1] ?? null;
}

/** A county code: up to five digits, zero-padded to five. */
function countyCode(value: string): string | null {
  const digits = codeDigits(value);
  return digits === null || digits.length > 5 ? null : digits.padStart(5, '0');
}

/** A jurisdiction code: a county (up to 5 digits) or a county subdivision (6 to 10 digits). */
function jurisdictionCode(value: string): string | null {
  const digits = codeDigits(value);
  if (digits === null || digits.length > 10) {
    return null;
  }
  return digits.padStart(digits.length <= 5 ? 5 : 10, '0');
}

function nameOrNull(value: string): string | null {
  const text = collapse(value);
  return text === '' ? null : text;
}

type Columns = { precinct: boolean; mode: boolean; detailed: boolean };

/** One LOCAL record as a MedslLocalRow (the same value rules as readMedslRows), or why it is skipped. */
function toLocalRow(
  record: Readonly<Record<string, string>>,
  state: string,
  columns: Columns,
): MedslLocalRow | MedslSkip {
  const field = (name: string): string => record[name] ?? '';
  const statePo = field('state_po').trim().toUpperCase();
  if (statePo !== state) {
    return { skip: 'other_state' };
  }
  const special = parseBool(field('special'));
  const writein = parseBool(field('writein'));
  if (special === null || writein === null) {
    return { skip: 'bad_bool' };
  }
  const votes = wholeNumber(field('votes'));
  if (votes === null) {
    return { skip: 'bad_votes' };
  }
  const date = field('date').trim();
  const yearText = field('year').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}$/.test(yearText)) {
    return { skip: 'bad_date' };
  }
  const seats = wholeNumber(field('magnitude'));
  return {
    year: Number(yearText),
    stage: medslStage(field('stage')),
    special,
    statePo,
    office: collapse(field('office')).toUpperCase(),
    district: collapse(field('district')),
    candidate: collapse(field('candidate')),
    partyDetailed: columns.detailed ? collapse(field(MEDSL_PARTY_DETAILED)) : null,
    partySimplified: collapse(field('party_simplified')),
    writein,
    votes,
    magnitude: seats !== null && seats > 0 ? seats : null,
    date,
    dataverse: MEDSL_LOCAL_DATAVERSE,
    mode: columns.mode ? collapse(field('mode')).toUpperCase() : null,
    precinctKey: columns.precinct
      ? `${field('county_fips').trim()}|${field('jurisdiction_fips').trim()}|${collapse(field('precinct'))}`
      : null,
    countyFips: countyCode(field('county_fips')),
    countyName: nameOrNull(field('county_name')),
    jurisdictionFips: jurisdictionCode(field('jurisdiction_fips')),
    jurisdictionName: nameOrNull(field('jurisdiction_name')),
  };
}

/**
 * Streams the `LOCAL` rows of one state-year file, comma or tab separated (decided from the header
 * line). Throws MedslHeaderError naming every missing column of MEDSL_COLUMNS and
 * MEDSL_LOCAL_COLUMNS, and MedslFormatError on a line the parser cannot read. A row readsAsLocal
 * refuses is never yielded; a LOCAL row that fails a value rule is yielded as its MedslSkip.
 */
export async function* readMedslLocalRows(
  lines: AsyncIterable<string>,
  state: string,
): AsyncIterable<MedslLocalRow | MedslSkip> {
  const iterator = lines[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true) {
    throw new MedslHeaderError([...missingMedslColumns([]), ...MEDSL_LOCAL_COLUMNS]);
  }
  const { delimiter, header } = parseHeader(first.value);
  const names = new Set(header);
  const missing = [
    ...missingMedslColumns(header),
    ...MEDSL_LOCAL_COLUMNS.filter((column) => !names.has(column)),
  ];
  if (missing.length > 0) {
    throw new MedslHeaderError(missing);
  }
  const columns: Columns = {
    precinct: names.has('precinct'),
    mode: names.has('mode'),
    detailed: names.has(MEDSL_PARTY_DETAILED),
  };
  async function* rest(): AsyncIterable<string> {
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) {
        return;
      }
      yield `${next.value}\n`;
    }
  }
  const parser = parse({
    delimiter,
    columns: header,
    from_line: 1,
    relax_quotes: false,
    skip_empty_lines: true,
  });
  const source = Readable.from(rest());
  source.on('error', (error) => parser.destroy(error));
  source.pipe(parser);
  try {
    for await (const record of parser as AsyncIterable<Record<string, string>>) {
      if (
        !readsAsLocal({
          dataverse: record['dataverse'] ?? '',
          year: record['year'] ?? '',
          office: record['office'] ?? '',
        })
      ) {
        continue;
      }
      yield toLocalRow(record, state, columns);
    }
  } catch (error) {
    const code = (error as Partial<CsvError> | null)?.code;
    if (typeof code === 'string' && code.startsWith('CSV_')) {
      const line = (error as Partial<CsvError>).lines;
      throw new MedslFormatError(typeof line === 'number' ? line + 1 : null);
    }
    throw error;
  } finally {
    source.unpipe(parser);
    parser.destroy();
    source.destroy();
  }
}

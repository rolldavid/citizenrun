// Minnesota's results data files (`mn-sos-results`, PIPE-results-state, MN row): the Secretary of
// State's results site offers each election's data files on its Media Files page, one file per office
// level, with county, municipal and school district contests. The host answered the fetcher with a
// bot-validation challenge (D-087), so the source is `robots`: it makes no request, and the
// files wait for a hand download (OI-local-fetches, PIPE-local-fetch). Contests resolve through the
// contest inventory (PIPE-contest-inventory).
import { parse as parseCsv } from 'csv-parse/sync';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['mn-sos-results'] as const;

const SOURCE_ID = 'mn-sos-results';

/** One field layout of a delimited results file: its header as written and the columns read from it. */
export type MnResultsLayout = {
  readonly delimiter: ',' | ';' | '\t' | '|';
  readonly header: readonly string[];
  readonly contest: string;
  /** The county of a row; a contest whose rows all name one county carries it when it has no unit. */
  readonly county: string | null;
  /** The municipality or school district field: one contest name in two units is two contests. */
  readonly unit: string | null;
  readonly district: string | null;
  readonly candidate: string;
  readonly party: string | null;
  readonly votes: string;
  /** The "number to elect" field. */
  readonly numberToElect: string | null;
  /** The column and value that mark a named write-in candidate; null when the layout has none. */
  readonly namedWriteIn: { readonly column: string; readonly value: string } | null;
};

/**
 * Header-based delimited layouts, if any. Minnesota's official media files are headerless
 * 16-column semicolon-delimited files parsed directly by `parseMnText`.
 */
export const MN_RESULTS_LAYOUTS: readonly MnResultsLayout[] = [];

const MN_MEDIA_COLUMNS = 16;
const ELECT_COUNT = /\(Elect\s+([1-9]\d*)\)/iu;
const MN_AGGREGATE_WRITEIN = /^write[- ]?ins?\**$/iu;
const MN_QUESTION_CHOICES: ReadonlySet<string> = new Set(['YES', 'NO']);

function isMnMediaRow(cells: readonly string[]): boolean {
  if (cells.length !== MN_MEDIA_COLUMNS) return false;
  return (
    cleanCell(cells[0]) === 'MN' &&
    /^\d+$/u.test(cleanCell(cells[3])) &&
    /^\d+$/u.test(cleanCell(cells[13]))
  );
}

function isCountyOnlyRace(officeId: string, officeName: string): boolean {
  return (
    /^04\d\d$/u.test(officeId) ||
    /\bcounty\b/iu.test(officeName) ||
    /\bsoil and water conservation district\b/iu.test(officeName)
  );
}

function parseMnMediaLines(lines: readonly string[]): readonly ContestTally[] {
  const contests = new Map<
    string,
    { contest: ContestAccumulator; unit: string | null; choices: Set<string> }
  >();
  for (const line of lines) {
    const cells = line.split(';');
    if (cells.length !== MN_MEDIA_COLUMNS) {
      throw new ResultsFormatError(SOURCE_ID, 'a media row does not have 16 semicolon fields');
    }
    const state = cleanCell(cells[0]);
    if (state !== 'MN') {
      throw new ResultsFormatError(SOURCE_ID, 'a media row does not belong to MN');
    }
    const countyId = cleanCell(cells[1]);
    const officeId = cleanCell(cells[3]);
    const officeName = cleanCell(cells[4]);
    const district = cleanCell(cells[5]) || null;
    const rawCandidate = cleanCell(cells[7]);
    const suffix = cleanCell(cells[8]);
    const party = cleanCell(cells[10]);
    const votes = countCell(SOURCE_ID, cells[13]);

    if (!/^\d+$/u.test(officeId)) {
      throw new ResultsFormatError(SOURCE_ID, 'a media row has an invalid office id');
    }
    if (officeName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    if (votes === null || votes < 0) {
      throw new ResultsFormatError(SOURCE_ID, 'a vote cell is missing or negative');
    }

    const countyUnit = countyId !== '' && isCountyOnlyRace(officeId, officeName) ? countyId : null;
    const key = `${officeId}\u0000${officeName}\u0000${district ?? ''}\u0000${countyUnit ?? ''}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(officeName, {
          districtText: district,
          partyText: null,
          electionLabel: null,
        }),
        unit: countyUnit,
        choices: new Set<string>(),
      };
      contests.set(key, entry);
    }

    const electMatch = ELECT_COUNT.exec(officeName);
    const magnitude = electMatch?.[1] !== undefined ? Number(electMatch[1]) : null;
    const fullName =
      suffix !== '' && !rawCandidate.toLowerCase().endsWith(suffix.toLowerCase())
        ? `${rawCandidate} ${suffix}`
        : rawCandidate;
    const isAggregateWriteIn = MN_AGGREGATE_WRITEIN.test(rawCandidate);
    const isWriteInParty = party.toUpperCase() === 'WI';
    const partyText = party === '' || party.toUpperCase() === 'NP' || isWriteInParty ? null : party;

    if (fullName !== '') {
      entry.choices.add(fullName.toUpperCase());
    }
    entry.contest.add({
      choice: isAggregateWriteIn ? 'WRITE-IN' : fullName,
      namedWriteIn: !isAggregateWriteIn && isWriteInParty && fullName !== '' ? fullName : null,
      partyText,
      votes,
      place: countyId || null,
      magnitude,
    });
  }

  const tallies: ContestTally[] = [];
  for (const { contest, unit, choices } of contests.values()) {
    if (choices.size > 0 && [...choices].every((choice) => MN_QUESTION_CHOICES.has(choice))) {
      continue;
    }
    tallies.push(contest.tally(SOURCE_ID, unit ?? undefined));
  }
  return sortTallies(tallies);
}

function records(text: string, delimiter: string): string[][] {
  try {
    const rows: string[][] = parseCsv(text, {
      delimiter,
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
    return rows;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the data file is not a delimited file of its layout');
  }
}

function firstLine(text: string): string {
  const end = text.search(/\r?\n/u);
  return end === -1 ? text : text.slice(0, end);
}

function tryLayoutOf(text: string, layouts: readonly MnResultsLayout[]): MnResultsLayout | null {
  const line = firstLine(text);
  for (const layout of layouts) {
    let header: readonly string[] | undefined;
    try {
      header = records(line, layout.delimiter)[0];
    } catch {
      continue;
    }
    if (
      header !== undefined &&
      header.length === layout.header.length &&
      header.every((cell, i) => cell === layout.header[i])
    ) {
      return layout;
    }
  }
  return null;
}

/** The index of a layout's column; a layout naming a column its header lacks is a programming error. */
function columnOf(layout: MnResultsLayout, name: string | null): number {
  if (name === null) return -1;
  const index = layout.header.indexOf(name);
  if (index === -1) throw new Error(`the layout names the column ${name} its header lacks`);
  return index;
}

/**
 * The tallies of one data file's text: every row summed by contest, district and unit, the unit (or
 * the one county the rows name) as the contest's place.
 */
export function parseMnText(
  text: string,
  layouts: readonly MnResultsLayout[] = MN_RESULTS_LAYOUTS,
): readonly ContestTally[] {
  const layout = tryLayoutOf(text, layouts);
  if (layout === null) {
    const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
    const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
    const first = lines[0];
    if (first !== undefined && isMnMediaRow(first.split(';'))) {
      return parseMnMediaLines(lines);
    }
    throw new ResultsFormatError(SOURCE_ID, 'the data file has a header no known layout has');
  }
  const cols = {
    contest: columnOf(layout, layout.contest),
    county: columnOf(layout, layout.county),
    unit: columnOf(layout, layout.unit),
    district: columnOf(layout, layout.district),
    candidate: columnOf(layout, layout.candidate),
    party: columnOf(layout, layout.party),
    votes: columnOf(layout, layout.votes),
    numberToElect: columnOf(layout, layout.numberToElect),
    writeIn: columnOf(layout, layout.namedWriteIn?.column ?? null),
  };
  const contests = new Map<string, { contest: ContestAccumulator; unit: string | null }>();
  for (const record of records(text, layout.delimiter).slice(1)) {
    const cell = (index: number): string | null =>
      index === -1 ? null : cleanCell(record[index]) || null;
    const contestName = cell(cols.contest);
    if (contestName === null) {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    const district = cell(cols.district);
    const unit = cell(cols.unit);
    const key = `${contestName}\u0000${district ?? ''}\u0000${unit ?? ''}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(contestName, {
          districtText: district,
          partyText: null,
          electionLabel: null,
        }),
        unit,
      };
      contests.set(key, entry);
    }
    const choice = record[cols.candidate] ?? '';
    const named = layout.namedWriteIn !== null && cell(cols.writeIn) === layout.namedWriteIn.value;
    entry.contest.add({
      choice,
      namedWriteIn: named ? cleanCell(choice) : null,
      partyText: cell(cols.party),
      votes: countCell(SOURCE_ID, record[cols.votes]) ?? 0,
      place: cell(cols.county),
      magnitude:
        cols.numberToElect === -1 ? null : countCell(SOURCE_ID, record[cols.numberToElect]),
    });
  }
  return sortTallies(
    [...contests.values()].map(({ contest, unit }) => contest.tally(SOURCE_ID, unit ?? undefined)),
  );
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MN',
  // The host challenged the fetcher on its first page requests (D-087): no request is made.
  status: 'robots',
  resolver: 'inventory',
  // data/sources.yaml records no certified label for this host.
  certifiedLabel: null,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseMnText(decodeText(raw)));
  },
};

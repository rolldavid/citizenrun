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
 * The layouts found in saved data files, one per layout. None yet: no data file has been read (the
 * host challenged the fetcher), and a layout is added only with the saved file it was read from, so
 * until then every file is refused as an unknown header.
 */
export const MN_RESULTS_LAYOUTS: readonly MnResultsLayout[] = [];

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

function layoutOf(text: string, layouts: readonly MnResultsLayout[]): MnResultsLayout {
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
  throw new ResultsFormatError(SOURCE_ID, 'the data file has a header no known layout has');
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
  const layout = layoutOf(text, layouts);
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
  parserVersion: 1,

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

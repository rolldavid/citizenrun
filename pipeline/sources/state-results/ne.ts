// Nebraska's results exports (`ne-sos-results`, PIPE-results-state, NE row): the Secretary of State's
// results site offers one CSV export per contest group (natural resources, public power, utilities,
// reclamation and educational service unit districts, community colleges, the learning community,
// county and local contests) by county or by district. The Nebraska Use Policy forbids automated
// copying without written permission, so the source is `terms`: it makes no request, and the
// exports wait for permission or a hand download (OI-local-fetches, PIPE-local-fetch). Contests
// resolve through the contest inventory (PIPE-contest-inventory).
import { parse as parseCsv } from 'csv-parse/sync';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ne-sos-results'] as const;

const SOURCE_ID = 'ne-sos-results';

/** One field layout of an export: its header as written and the columns read from it. */
export type NeResultsLayout = {
  readonly delimiter: ',' | ';' | '\t' | '|';
  readonly header: readonly string[];
  /** Optional unique race identifier column so distinct races with matching labels never collide. */
  readonly raceId?: string | null;
  readonly contest: string;
  /** The county of a row; a contest whose rows all name one county carries it when it has no unit. */
  readonly county: string | null;
  /** The district or local unit field: one contest name in two units is two contests. */
  readonly unit: string | null;
  readonly district: string | null;
  readonly candidate: string;
  readonly party: string | null;
  readonly votes: string;
  /** The "vote for" field. */
  readonly voteFor: string | null;
  /** The column and value that mark a named write-in candidate; null when the layout has none. */
  readonly namedWriteIn: { readonly column: string; readonly value: string } | null;
};

/** Official Nebraska Secretary of State media CSV export layout. */
export const NE_MEDIA_LAYOUT: NeResultsLayout = {
  delimiter: ',',
  header: [
    'RaceID',
    'RaceName',
    'PartyCode',
    'AreaType',
    'AreaNum',
    'OfficeSeqNo',
    'BallotOrder',
    'CandidateID',
    'CandidateName',
    'CurrentDateTime',
    'VoteFor',
    'CandidateVotes',
    'CandidatePercentage',
    'PrecinctsReporting',
  ],
  raceId: 'RaceID',
  contest: 'RaceName',
  county: null,
  unit: null,
  district: 'AreaNum',
  candidate: 'CandidateName',
  party: 'PartyCode',
  votes: 'CandidateVotes',
  voteFor: 'VoteFor',
  namedWriteIn: null,
};

/** The layouts recognized in saved exports, one per layout. */
export const NE_RESULTS_LAYOUTS: readonly NeResultsLayout[] = [NE_MEDIA_LAYOUT];

const QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'RETAIN',
  'DO NOT RETAIN',
  'FOR RETENTION',
  'AGAINST RETENTION',
  'REPEAL',
]);

function records(text: string, delimiter: string): string[][] {
  try {
    const rows: string[][] = parseCsv(text, {
      delimiter,
      relax_quotes: true,
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
    return rows;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a delimited file of its layout');
  }
}

function firstLine(text: string): string {
  const end = text.search(/\r?\n/u);
  return end === -1 ? text : text.slice(0, end);
}

function layoutOf(text: string, layouts: readonly NeResultsLayout[]): NeResultsLayout {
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
  throw new ResultsFormatError(SOURCE_ID, 'the export has a header no known layout has');
}

/** The index of a layout's column; a layout naming a column its header lacks is a programming error. */
function columnOf(layout: NeResultsLayout, name: string | null): number {
  if (name === null) return -1;
  const index = layout.header.indexOf(name);
  if (index === -1) throw new Error(`the layout names the column ${name} its header lacks`);
  return index;
}

/**
 * The tallies of one export's text: every row summed by contest, district and unit, the unit (or the
 * one county the rows name) as the contest's place.
 */
export function parseNeText(
  text: string,
  layouts: readonly NeResultsLayout[] = NE_RESULTS_LAYOUTS,
): readonly ContestTally[] {
  const layout = layoutOf(text, layouts);
  const cols = {
    raceId: columnOf(layout, layout.raceId ?? null),
    contest: columnOf(layout, layout.contest),
    county: columnOf(layout, layout.county),
    unit: columnOf(layout, layout.unit),
    district: columnOf(layout, layout.district),
    candidate: columnOf(layout, layout.candidate),
    party: columnOf(layout, layout.party),
    votes: columnOf(layout, layout.votes),
    voteFor: columnOf(layout, layout.voteFor),
    writeIn: columnOf(layout, layout.namedWriteIn?.column ?? null),
  };
  const contests = new Map<
    string,
    { contest: ContestAccumulator; unit: string | null; choices: Set<string> }
  >();
  for (const rawRecord of records(text, layout.delimiter).slice(1)) {
    const record =
      rawRecord.length === layout.header.length + 1 && rawRecord.at(-1) === ''
        ? rawRecord.slice(0, -1)
        : rawRecord;
    if (record.length !== layout.header.length) {
      throw new ResultsFormatError(SOURCE_ID, 'the export is not a delimited file of its layout');
    }
    const cell = (index: number): string | null =>
      index === -1 ? null : cleanCell(record[index]) || null;
    const contestName = cell(cols.contest);
    if (contestName === null) {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    const raceId = cell(cols.raceId);
    const district = cell(cols.district);
    const unit = cell(cols.unit);
    const key =
      raceId !== null ? `id:${raceId}` : `${contestName}\u0000${district ?? ''}\u0000${unit ?? ''}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(contestName, {
          districtText: district,
          partyText: null,
          electionLabel: null,
        }),
        unit,
        choices: new Set<string>(),
      };
      contests.set(key, entry);
    }
    const choice = record[cols.candidate] ?? '';
    const cleanedChoice = cleanCell(choice).replace(/\s+/gu, ' ');
    if (cleanedChoice !== '') {
      entry.choices.add(cleanedChoice.toUpperCase());
    }
    const named = layout.namedWriteIn !== null && cell(cols.writeIn) === layout.namedWriteIn.value;
    entry.contest.add({
      choice,
      namedWriteIn: named ? cleanCell(choice) : null,
      partyText: cell(cols.party),
      votes: countCell(SOURCE_ID, record[cols.votes]) ?? 0,
      place: cell(cols.county),
      magnitude: cols.voteFor === -1 ? null : countCell(SOURCE_ID, record[cols.voteFor]),
    });
  }
  const tallies: ContestTally[] = [];
  for (const { contest, unit, choices } of contests.values()) {
    if (choices.size > 0 && [...choices].every((choice) => QUESTION_CHOICES.has(choice))) {
      continue;
    }
    tallies.push(contest.tally(SOURCE_ID, unit ?? undefined));
  }
  return sortTallies(tallies);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NE',
  // The terms forbid automated copying without written permission: no request is made.
  status: 'terms',
  resolver: 'inventory',
  // data/sources.yaml `certified_label`, matched with its case so that "Unofficial Results" does not match.
  certifiedLabel: 'Official Results',
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseNeText(decodeText(raw)));
  },
};

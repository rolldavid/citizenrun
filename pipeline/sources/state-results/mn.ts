// Minnesota Secretary of State official election results parser (`mn-sos-results`):
// parses the official 16-column semicolon-delimited static media files (`allracesbycounty.txt`
// and `local.txt`) into `ContestTally` rows, mapping all 87 county codes (`01`..`87`) to official
// county names and splitting partisan contests by party on August primary dates.
// The Secretary of State's website terms forbid automated data collection, so the source stays
// `terms`, makes zero live network requests, and reads only verified saved files.
import { parse as parseCsv } from 'csv-parse/sync';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['mn-sos-results'] as const;

const SOURCE_ID = 'mn-sos-results';

/** Official Minnesota 2-digit county codes (`01`..`87`) in alphabetical order. */
const MN_COUNTIES: readonly string[] = Object.freeze([
  'Aitkin',
  'Anoka',
  'Becker',
  'Beltrami',
  'Benton',
  'Big Stone',
  'Blue Earth',
  'Brown',
  'Carlton',
  'Carver',
  'Cass',
  'Chippewa',
  'Chisago',
  'Clay',
  'Clearwater',
  'Cook',
  'Cottonwood',
  'Crow Wing',
  'Dakota',
  'Dodge',
  'Douglas',
  'Faribault',
  'Fillmore',
  'Freeborn',
  'Goodhue',
  'Grant',
  'Hennepin',
  'Houston',
  'Hubbard',
  'Isanti',
  'Itasca',
  'Jackson',
  'Kanabec',
  'Kandiyohi',
  'Kittson',
  'Koochiching',
  'Lac qui Parle',
  'Lake',
  'Lake of the Woods',
  'Le Sueur',
  'Lincoln',
  'Lyon',
  'McLeod',
  'Mahnomen',
  'Marshall',
  'Martin',
  'Meeker',
  'Mille Lacs',
  'Morrison',
  'Mower',
  'Murray',
  'Nicollet',
  'Nobles',
  'Norman',
  'Olmsted',
  'Otter Tail',
  'Pennington',
  'Pine',
  'Pipestone',
  'Polk',
  'Pope',
  'Ramsey',
  'Red Lake',
  'Redwood',
  'Renville',
  'Rice',
  'Rock',
  'Roseau',
  'St. Louis',
  'Scott',
  'Sherburne',
  'Sibley',
  'Stearns',
  'Steele',
  'Stevens',
  'Swift',
  'Todd',
  'Traverse',
  'Wabasha',
  'Wadena',
  'Waseca',
  'Washington',
  'Watonwan',
  'Wilkin',
  'Winona',
  'Wright',
  'Yellow Medicine',
]);

/** Resolves a Minnesota 2-digit county code (`01`..`87`) to its official `<Name> County` label. */
export function mnCountyName(code: string): string | null {
  const trimmed = code.trim();
  if (!/^\d{1,2}$/u.test(trimmed)) return null;
  const index = Number(trimmed) - 1;
  const base = MN_COUNTIES[index];
  return base === undefined ? null : `${base} County`;
}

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
const SPECIAL_ELECTION_OFFICE = /\bspecial\s+election\b/iu;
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
    /^039\d$/u.test(officeId) ||
    /^04\d\d$/u.test(officeId) ||
    /\bcounty\b/iu.test(officeName) ||
    /\bsoil and water\b/iu.test(officeName)
  );
}

function isPrimaryDate(date: string | undefined): boolean {
  return date !== undefined && /^\d{4}-08-\d{2}$/u.test(date);
}

function parseMnMediaLines(lines: readonly string[], date?: string): readonly ContestTally[] {
  const primary = isPrimaryDate(date);
  const defaultElectionLabel =
    date === undefined ? null : primary ? 'State Primary' : 'General Election';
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
    const countyName = countyId !== '' ? (mnCountyName(countyId) ?? countyId) : null;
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

    const isAggregateWriteIn = MN_AGGREGATE_WRITEIN.test(rawCandidate);
    const isWriteInParty = party.toUpperCase() === 'WI';
    const partyText = party === '' || party.toUpperCase() === 'NP' || isWriteInParty ? null : party;
    const contestParty = primary ? partyText : null;

    const countyUnit =
      countyName !== null && isCountyOnlyRace(officeId, officeName) ? countyName : null;
    const key = `${officeId}\u0000${officeName}\u0000${district ?? ''}\u0000${countyUnit ?? ''}\u0000${contestParty ?? ''}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      const electionLabel = SPECIAL_ELECTION_OFFICE.test(officeName)
        ? primary
          ? 'Special Primary'
          : 'Special Election'
        : defaultElectionLabel;
      entry = {
        contest: new ContestAccumulator(officeName, {
          districtText: district,
          partyText: contestParty,
          electionLabel,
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

    if (fullName !== '') {
      entry.choices.add(fullName.toUpperCase());
    }
    entry.contest.add({
      choice: isAggregateWriteIn ? 'WRITE-IN' : fullName,
      namedWriteIn: !isAggregateWriteIn && isWriteInParty && fullName !== '' ? fullName : null,
      partyText,
      votes,
      place: countyName,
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
  date?: string,
): readonly ContestTally[] {
  const layout = tryLayoutOf(text, layouts);
  if (layout === null) {
    const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
    const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
    const first = lines[0];
    if (first !== undefined && isMnMediaRow(first.split(';'))) {
      return parseMnMediaLines(lines, date);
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
  // The Secretary of State's terms forbid automated data collection: zero live requests.
  status: 'terms',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 3,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseMnText(decodeText(raw), MN_RESULTS_LAYOUTS, date));
  },
};

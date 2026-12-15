// Idaho's official results (`id-results`, PIPE-results-state): the Secretary of State's Election
// Results page lists each election under its heading with its files on archive.sos.idaho.gov. From
// 2024 an election has one raw race workbook (a row per county, precinct, race and candidate); in
// 2022 it has a canvass archive of workbooks, each sheet one or more contests laid out across its
// columns (office lines, then the party row, then the candidates) with a row per county or precinct.
// The reader takes the statewide and legislative workbooks of a canvass archive in their `.xlsx`
// form, the county one where both exist; the `.xls` workbooks (district judges, the 2022 legislative
// county totals) are not read. Earlier elections (the 2020 canvass, laid out per candidate row, and
// the 2018 `.xls` files) are not listed.
import ExcelJS from 'exceljs';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, cleanCell, countCell, sortTallies, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['id-results'] as const;

const SOURCE_ID = 'id-results';

/** data/sources.yaml `certified_label` of `id-results`: the heading the results page gives an election's official files. */
export const ID_CERTIFIED_LABEL = 'Official Results';

/** The page that lists each election and its files (data/sources.yaml `id-results`). */
export const ID_RESULTS_PAGE = 'https://voteidaho.gov/election-results/';

const ARCHIVE = 'https://archive.sos.idaho.gov/elections/data/results';

/**
 * The elections the results page lists with a file the reader reads, by date: the file and the
 * election's heading on the page (read on 2026-12-14), which is the tally's election label.
 */
export const ID_ELECTION_FILES: Readonly<
  Record<string, { readonly url: string; readonly heading: string }>
> = {
  '2022-05-17': {
    url: `${ARCHIVE}/2022/2022_Primary_Canvass.zip`,
    heading: 'Primary Election - May 17, 2022',
  },
  '2022-11-08': {
    url: `${ARCHIVE}/2022/2022_General_Canvass.zip`,
    heading: 'General Election - November 8, 2022',
  },
  '2024-05-21': {
    url: `${ARCHIVE}/2024/raw_races_primary.xlsx`,
    heading: 'Primary Election - May 21, 2024',
  },
  '2024-11-05': {
    url: `${ARCHIVE}/2024/raw_races_general.xlsx`,
    heading: 'General Election - November 5, 2024',
  },
};

/** The raw race workbook of a general election, from the saved 2024 file. */
export const ID_RAW_GENERAL_COLUMNS: readonly string[] = [
  'County',
  'Precinct',
  'RaceType',
  'Race',
  'Party',
  'Candidate',
  'Votes',
];

/** The raw race workbook of a primary election, from the saved 2024 file. */
export const ID_RAW_PRIMARY_COLUMNS: readonly string[] = [
  'County',
  'Precinct',
  'RaceType',
  'Race',
  'Position',
  'District',
  'Seat',
  'Party',
  'PartyDesc',
  'Candidate',
  'Votes',
];

/** A named write-in candidate: `Jane Doe (W/I)` in a canvass, `Jane Doe (Write-In)` in a raw file. */
const NAMED_WRITE_IN = /^(.+?)\s*\((?:W\/I|Write-In)\)$/iu;
/** The party label of a primary contest that is not a party's: the judicial races held with it. */
const NONPARTISAN = /^nonpartisan$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function writeInName(choice: string): string | null {
  return NAMED_WRITE_IN.exec(choice.trim())?.[1] ?? null;
}

/**
 * Contest parts keyed `<contest>\0<county>`, joined by contest name: the parts of one name carrying
 * the same candidates are one contest (a race across counties); otherwise each county's part is its
 * own contest (a county office every county elects under one name).
 */
function joinParts(parts: ReadonlyMap<string, ContestAccumulator>): readonly ContestTally[] {
  const byContest = new Map<string, ContestAccumulator[]>();
  for (const [key, part] of [...parts].sort(([a], [b]) => byteOrder(a, b))) {
    const contestKey = key.slice(0, key.lastIndexOf('\u0000'));
    const joined = byContest.get(contestKey) ?? [];
    const same = joined.find((other) => other.signature() === part.signature());
    if (same === undefined) joined.push(part);
    else same.absorb(part);
    byContest.set(contestKey, joined);
  }
  return sortTallies([...byContest.values()].flat().map((contest) => contest.tally(SOURCE_ID)));
}

// --- raw race workbooks ---------------------------------------------------------------------------

/** The tallies of a raw race workbook's rows (header first); `electionLabel` is the page's heading. */
export function parseIdRawRows(
  rows: readonly (readonly (string | null)[])[],
  electionLabel: string | null,
): readonly ContestTally[] {
  const [header, ...body] = rows;
  const cells = (header ?? []).map((cell) => cleanCell(cell ?? ''));
  const same = (columns: readonly string[]) =>
    cells.length === columns.length && cells.every((cell, i) => cell === columns[i]);
  const primary = same(ID_RAW_PRIMARY_COLUMNS);
  if (!primary && !same(ID_RAW_GENERAL_COLUMNS)) {
    throw new ResultsFormatError(SOURCE_ID, 'the workbook has a header the reader does not know');
  }
  const col = (name: string) =>
    (primary ? ID_RAW_PRIMARY_COLUMNS : ID_RAW_GENERAL_COLUMNS).indexOf(name);
  const [county, race, party, candidate, votes] = [
    col('County'),
    col('Race'),
    primary ? col('PartyDesc') : col('Party'),
    col('Candidate'),
    col('Votes'),
  ];
  const parts = new Map<string, ContestAccumulator>();
  for (const row of body) {
    const contestName = cleanCell(row[race] ?? '').replace(/\s+/gu, ' ');
    const place = cleanCell(row[county] ?? '');
    if (contestName === '' || place === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no race or county');
    }
    const partyText = cleanCell(row[party] ?? '') || null;
    const contestParty =
      primary && partyText !== null && !NONPARTISAN.test(partyText) ? partyText : null;
    const key = `${contestName}\u0000${contestParty ?? ''}\u0000${place}`;
    let part = parts.get(key);
    if (part === undefined) {
      part = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: contestParty,
        electionLabel,
      });
      parts.set(key, part);
    }
    const choice = row[candidate] ?? '';
    part.add({
      choice,
      namedWriteIn: writeInName(choice),
      partyText,
      votes: countCell(SOURCE_ID, row[votes] ?? '') ?? 0,
      place,
      magnitude: null,
    });
  }
  return joinParts(parts);
}

// --- canvass workbooks ----------------------------------------------------------------------------

type CellValue = ExcelJS.CellValue;

/** A cell's text: a formula's result, rich text joined; null when empty. */
function cellText(value: CellValue): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return cleanCell(value) || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value)
      return cleanCell(value.richText.map((part) => part.text).join('')) || null;
    if ('result' in value) return cellText(value.result);
    if ('error' in value) return null;
  }
  return null;
}

/** The labels of the first column that open a sheet's candidate row. */
const NAME_ROW_LABELS = new Set(['county', 'counties', 'precinct']);
/** The lines above the office lines: the issuer, the state and the election. */
const TITLE_LINE = /issued by|state of idaho/iu;
/** A party code of the party row (`REP`, `DEM`, `W/I`). */
const PARTY_CODE = /^[A-Z][A-Z/]{0,5}$/u;
/** A row of sums or shares the sheet prints beside its counts. */
const SUM_ROW = /^(?:co\.\s*total|dist\.\s*total|total|percentage)\b/iu;

/**
 * The office lines of a sheet's columns, each row's cells by column. A blank cell takes the line of
 * the column on its left when every line above it is that column's too: a title written once across
 * its contest's columns (`ST REP A` over a seat's two candidates) without merged cells.
 */
function officeLines(
  rows: readonly number[],
  width: number,
  text: (row: number, col: number) => string | null,
): (string | null)[][] {
  const lines: (string | null)[][] = [];
  for (const r of rows) {
    const line: (string | null)[] = [];
    for (let c = 1; c <= width; c += 1) {
      const own = text(r, c);
      const left = c > 2 ? (line[c - 1] ?? null) : null;
      const sameAbove = lines.every((above) => above[c] === above[c - 1]);
      line[c] = own ?? (left !== null && sameAbove ? left : null);
    }
    lines.push(line);
  }
  return lines;
}

/**
 * The tallies of one canvass worksheet, added to `parts`. `electionLabel` is the page's heading of
 * the election: the legislative sheets print no title lines, so every sheet takes the heading.
 */
function readCanvassSheet(
  sheet: ExcelJS.Worksheet,
  parts: Map<string, ContestAccumulator>,
  electionLabel: string | null,
): void {
  const text = (row: number, col: number) => cellText(sheet.getCell(row, col).value);
  let nameRow = 0;
  for (let r = 1; r <= Math.min(sheet.rowCount, 20); r += 1) {
    if (NAME_ROW_LABELS.has((text(r, 1) ?? '').toLowerCase())) {
      nameRow = r;
      break;
    }
  }
  if (nameRow === 0) {
    throw new ResultsFormatError(SOURCE_ID, `the sheet ${sheet.name} has no candidate row`);
  }
  const width = sheet.columnCount;
  const titleRows = new Set<number>();
  for (let r = 1; r < nameRow; r += 1) {
    for (let c = 1; c <= width; c += 1) {
      if (TITLE_LINE.test(text(r, c) ?? '')) titleRows.add(r);
    }
  }
  const primary = electionLabel !== null && /\bprimary\b/iu.test(electionLabel);
  const above: number[] = [];
  for (let r = 1; r < nameRow; r += 1) if (!titleRows.has(r)) above.push(r);
  const partyRow = above.at(-1);
  const partyCells: string[] = [];
  if (partyRow !== undefined) {
    for (let c = 2; c <= width; c += 1) {
      const value = text(partyRow, c);
      if (value !== null) partyCells.push(value);
    }
  }
  const hasPartyRow = partyCells.length > 0 && partyCells.every((v) => PARTY_CODE.test(v));
  const officeRows = hasPartyRow ? above.slice(0, -1) : above;
  const lines = officeLines(officeRows, width, text);
  const columns: { col: number; contest: string; party: string | null; name: string }[] = [];
  for (let c = 2; c <= width; c += 1) {
    const name = text(nameRow, c);
    if (name === null) continue;
    const contest = lines
      .map((line) => line[c])
      .filter((line): line is string => line !== null && line !== undefined)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (contest === '') {
      throw new ResultsFormatError(
        SOURCE_ID,
        `a column of the sheet ${sheet.name} names no contest`,
      );
    }
    columns.push({
      col: c,
      contest,
      party: hasPartyRow && partyRow !== undefined ? text(partyRow, c) : null,
      name,
    });
  }
  let heading: string | null = null;
  for (let r = nameRow + 1; r <= sheet.rowCount; r += 1) {
    const label = text(r, 1);
    if (label === null || SUM_ROW.test(label)) continue;
    const counts = columns.map((column) => countCell(SOURCE_ID, text(r, column.col) ?? ''));
    if (counts.every((count) => count === null)) {
      // A county's heading above its precincts.
      heading = label;
      continue;
    }
    const place = heading ?? label;
    columns.forEach((column, i) => {
      const votes = counts[i];
      if (votes === null || votes === undefined) return;
      const contestParty = primary ? column.party : null;
      const key = `${column.contest}\u0000${contestParty ?? ''}\u0000${place}`;
      let part = parts.get(key);
      if (part === undefined) {
        part = new ContestAccumulator(column.contest, {
          districtText: null,
          partyText: contestParty,
          electionLabel,
        });
        parts.set(key, part);
      }
      part.add({
        choice: column.name,
        namedWriteIn: writeInName(column.name),
        partyText: column.party,
        votes,
        place,
        magnitude: null,
      });
    });
  }
}

type CanvassGroup = 'statewide' | 'legislative';

/** The group of a canvass workbook by its file name; null for one the reader does not read. */
function groupOf(name: string): { group: CanvassGroup; county: boolean } | null {
  const base = (name.split('/').at(-1) ?? '').toLowerCase();
  if (!base.endsWith('.xlsx') || /stats|turnout|absentee|mail/u.test(base)) return null;
  const county = /county|cnty/u.test(base);
  if (/statewide|stwd/u.test(base)) return { group: 'statewide', county };
  if (/legislative|_leg_/u.test(base)) return { group: 'legislative', county };
  return null;
}

/** The workbooks of a canvass archive the reader reads: per group, the county one, else the precinct one. */
export function canvassWorkbooks(names: readonly string[]): readonly string[] {
  const chosen = new Map<CanvassGroup, { name: string; county: boolean }>();
  for (const name of [...names].sort(byteOrder)) {
    const found = groupOf(name);
    if (found === null) continue;
    const held = chosen.get(found.group);
    if (held === undefined || (found.county && !held.county)) {
      chosen.set(found.group, { name, county: found.county });
    }
  }
  return [...chosen.values()].map((entry) => entry.name).sort(byteOrder);
}

/** The tallies of a canvass archive; `electionLabel` is the page's heading of the election. */
export async function parseIdCanvass(
  raw: Uint8Array,
  electionLabel: string | null,
): Promise<readonly ContestTally[]> {
  return withZip(SOURCE_ID, raw, async (zip) => {
    const workbooks = canvassWorkbooks(zip.names);
    if (workbooks.length === 0) {
      throw new ResultsFormatError(SOURCE_ID, 'the canvass holds no workbook the reader knows');
    }
    const parts = new Map<string, ContestAccumulator>();
    for (const name of workbooks) {
      const book = new ExcelJS.Workbook();
      try {
        await book.xlsx.load(Buffer.from(await zip.read(name)) as unknown as ArrayBuffer);
      } catch {
        throw new ResultsFormatError(SOURCE_ID, 'a canvass workbook cannot be read');
      }
      for (const sheet of book.worksheets) readCanvassSheet(sheet, parts, electionLabel);
    }
    return joinParts(parts);
  });
}

/** The tallies of one stored export: a raw race workbook or a canvass archive. */
export async function parseIdExport(
  raw: Uint8Array,
  electionLabel: string | null,
): Promise<readonly ContestTally[]> {
  const isWorkbook = await withZip(SOURCE_ID, raw, (zip) =>
    Promise.resolve(zip.names.includes('xl/workbook.xml')),
  );
  if (!isWorkbook) return parseIdCanvass(raw, electionLabel);
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(raw);
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable workbook');
  }
  return parseIdRawRows(rows, electionLabel);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'ID',
  status: 'export',
  resolver: 'filing_map',
  certifiedLabel: ID_CERTIFIED_LABEL,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    // The elections the results page lists with a file the reader reads: no request.
    return Promise.resolve(Object.keys(ID_ELECTION_FILES).sort());
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const file = ID_ELECTION_FILES[date];
    if (file === undefined) return null;
    const fileName = decodeURIComponent(new URL(file.url).pathname.split('/').at(-1) ?? 'results');
    return downloadExport(ctx, SOURCE, { date, url: file.url, fileName, previous });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseIdExport(raw, ID_ELECTION_FILES[date]?.heading ?? null);
  },
};

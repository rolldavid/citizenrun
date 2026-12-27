// County certified results outside Clarity, Enhanced Voting and the state exports
// (PIPE-results-state): one declarative adapter per county and election under
// data/results/table-adapters/<st>/<county fips>-<election date>.yaml, reviewed like code. An
// adapter names the file the county published (a CSV file, an XLSX workbook, an HTML page of
// tables, or a PDF statement with a text layer), where it was found, and how its contests,
// candidates and votes are read. Nothing is guessed: a table is found only by its exact header, a
// PDF line is read only by the adapter's patterns, and an export that does not match its adapter is
// a ResultsFormatError. Contests a county holds only part of (federal, state, legislative and
// multi-county contests) are listed in `exclude_contests` and never become a tally, so a county's
// partial count is never read as a whole contest. Contests resolve through the contest inventory
// (PIPE-contest-inventory).
import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  ElectionKindSchema,
  IsoDateSchema,
  SafeUrlSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { XlsxFormatError } from '../../lib/xlsx.ts';
import { readSheetsSync } from '../../lib/xlsx-sync.ts';
import { DataFileError, parseYamlWith } from '../../lib/yaml.ts';
import { ContestAccumulator, countCell, decodeText, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

/** The folder of the adapter files, under data/. */
export const RESULTS_TABLE_ADAPTERS_DIR = join('results', 'table-adapters');

/** How far down a workbook sheet or a CSV file its header row is looked for (title rows may come first). */
const HEADER_SEARCH_ROWS = 20;
/** The most heading lines a PDF contest name may span before the layout is taken to have changed. */
const DEFAULT_MAX_HEADING_LINES = 3;

/** True when `source` compiles as a regular expression with the `u` flag. */
function compiles(source: string): boolean {
  try {
    new RegExp(source, 'u');
    return true;
  } catch {
    return false;
  }
}

const PatternSchema = z.string().min(1).max(500).refine(compiles, 'not a regular expression');

/** A pattern whose named groups must include each of `groups`. */
function patternWithGroups(...groups: readonly string[]) {
  return PatternSchema.refine(
    (source) => groups.every((group) => source.includes(`(?<${group}>`)),
    `the pattern needs the named groups ${groups.join(', ')}`,
  );
}

const HeadingSchema = z
  .string()
  .max(200)
  .refine((text) => text.trim() !== '', 'empty');

/** A text the export or its page states, as written, that marks the results certified or official. */
const CertifiedSchema = z.strictObject({
  /** `export`: the export's own text holds `label`; `found_on`: the page the link was found on says it. */
  where: z.enum(['export', 'found_on']),
  label: z.string().min(1).max(200),
});

/** The columns of a table export: the candidate and votes columns are required. */
const ColumnsSchema = z.strictObject({
  candidate: HeadingSchema,
  votes: HeadingSchema,
  party: HeadingSchema.optional(),
  district: HeadingSchema.optional(),
  vote_for: HeadingSchema.optional(),
});

/** An HTML page of one table per contest: each contest's name is the nearest heading before its table. */
const HtmlLayoutSchema = z.strictObject({
  /** CSS selector of the element whose text names the contest of the tables after it. */
  contest_heading: z.string().min(1).max(200),
  /** CSS selector of the element stating the contest's seat count, and the pattern reading it (group `n`). */
  vote_for: z
    .strictObject({ selector: z.string().min(1).max(200), pattern: patternWithGroups('n') })
    .optional(),
});

/**
 * A PDF statement read line by line. Text items are split into the page's text columns (`columns`:
 * the x position each starts at), each column read top to bottom, page after page. A line matching
 * `candidate` adds a candidate to the open contest; the lines before a contest's first candidate
 * name it; `contest_end` closes it. Without `contest_end`, a line no pattern matches after a
 * candidate closes the contest and starts the next one's name.
 */
const PdfLayoutSchema = z.strictObject({
  columns: z.array(z.number().min(0).max(2000)).min(1).max(6),
  /** Removed from every line before it is read (a column heading printed beside a contest name). */
  strip: z.array(PatternSchema).max(20).default([]),
  skip: z.array(PatternSchema).max(100).default([]),
  /** Named groups `name` and `votes`, and optionally `party`. */
  candidate: patternWithGroups('name', 'votes'),
  /** Named group `n`: the contest's seat count. */
  vote_for: patternWithGroups('n').optional(),
  /** Closes the open contest; a named group `total` is checked against the candidates' sum. */
  contest_end: PatternSchema.optional(),
  /** A line before the candidates stating the contest's votes (named group `total`), write-ins it does not list included: the candidates' sum may not pass it. */
  total_line: patternWithGroups('total').optional(),
  /** A line between a candidate and `contest_end` continues the candidate's name (a wrapped name). */
  name_wrap: z.boolean().default(false),
  max_heading_lines: z.int().min(1).max(10).default(DEFAULT_MAX_HEADING_LINES),
});

const BaseSchema = z.strictObject({
  state: StateCodeSchema,
  county_fips: z.string().regex(/^\d{5}$/u),
  /** The county as its contests' place is written (`Alameda County`). */
  county: z.string().min(1).max(100),
  election_date: IsoDateSchema,
  kind: ElectionKindSchema,
  /** The election's name as the county's page or export gives it. */
  election_name: z.string().min(1).max(200),
  url: SafeUrlSchema,
  found_on: SafeUrlSchema,
  found_on_read: IsoDateSchema,
  certified: CertifiedSchema.nullable(),
  format: z.enum(['csv', 'xlsx', 'html', 'pdf']),
  /** Every heading of the results table, in order (CSV, XLSX and HTML). */
  header: z.array(HeadingSchema).min(1).max(200).optional(),
  /** The heading of the column naming the contest; null when the contest comes from a heading (HTML). */
  contest_column: HeadingSchema.nullable().optional(),
  columns: ColumnsSchema.optional(),
  /** Applied to the candidate cell: named group `name`, optionally `party` (`DEM - Jane Doe`). */
  candidate_pattern: patternWithGroups('name').optional(),
  html: HtmlLayoutSchema.optional(),
  pdf: PdfLayoutSchema.optional(),
  /** Contests the county holds only part of, or that elect nobody to an office the inventory places. */
  exclude_contests: z.array(PatternSchema).max(100).default([]),
});

/** A results table adapter: every check that needs more than one field is here. */
export const ResultsTableAdapterSchema = BaseSchema.superRefine((adapter, ctx) => {
  const issue = (path: (string | number)[], message: string): void => {
    ctx.addIssue({ code: 'custom', path, message });
  };
  const state = PIPELINE_STATES.find((row) => row.code === adapter.state);
  if (state === undefined) {
    issue(['state'], 'not one of the 50 states or DC');
  } else if (!adapter.county_fips.startsWith(state.fips)) {
    issue(['county_fips'], 'not a county of the state');
  }
  if (adapter.found_on_read < adapter.election_date) {
    issue(['found_on_read'], 'read before the election');
  }
  if (adapter.format === 'pdf') {
    if (adapter.pdf === undefined) issue(['pdf'], 'required for a PDF statement');
    // A wrapped name is only safe where a closing total checks every contest's candidates.
    if (
      adapter.pdf?.name_wrap === true &&
      adapter.pdf.contest_end?.includes('(?<total>') !== true
    ) {
      issue(['pdf', 'name_wrap'], 'needs a contest_end with a named group total');
    }
    for (const key of ['header', 'contest_column', 'columns', 'html'] as const) {
      if (adapter[key] !== undefined) issue([key], 'not read from a PDF statement');
    }
    return;
  }
  if (adapter.pdf !== undefined) issue(['pdf'], 'only for a PDF statement');
  if (adapter.header === undefined) issue(['header'], 'required for a table');
  if (adapter.columns === undefined) issue(['columns'], 'required for a table');
  if (adapter.contest_column === undefined) issue(['contest_column'], 'required for a table');
  if (adapter.header === undefined || adapter.columns === undefined) return;
  const folded = adapter.header.map(foldHeading);
  if (new Set(folded).size !== folded.length) {
    issue(['header'], 'a heading is listed twice');
  }
  const mapped: [string, string][] = Object.entries(adapter.columns).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  if (typeof adapter.contest_column === 'string') mapped.push(['contest', adapter.contest_column]);
  const used = new Set<string>();
  for (const [field, column] of mapped) {
    const heading = foldHeading(column);
    const path = field === 'contest' ? ['contest_column'] : ['columns', field];
    if (!folded.includes(heading)) issue(path, 'not a heading of the header');
    if (used.has(heading)) issue(path, 'a heading is mapped twice');
    used.add(heading);
  }
  if (adapter.format === 'html') {
    if (adapter.contest_column === null && adapter.html === undefined) {
      issue(['html'], 'required when the contest comes from a heading');
    }
    if (adapter.contest_column !== null && adapter.html !== undefined) {
      issue(['html'], 'only when the contest comes from a heading');
    }
  } else {
    if (adapter.html !== undefined) issue(['html'], 'only for an HTML page');
    if (adapter.contest_column === null)
      issue(['contest_column'], 'required for a CSV or XLSX file');
  }
});
export type ResultsTableAdapter = z.infer<typeof ResultsTableAdapterSchema>;

/** A heading as compared: NFKC, whitespace collapsed, trimmed, lower-cased. */
export function foldHeading(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
}

/** The adapter's file name: `<county fips>-<election date>.yaml`. */
export function adapterFileName(
  adapter: Pick<ResultsTableAdapter, 'county_fips' | 'election_date'>,
): string {
  return `${adapter.county_fips}-${adapter.election_date}.yaml`;
}

/** Parses one adapter file's text; throws DataFileError naming every problem. */
export function parseResultsTableAdapter(text: string, fileLabel: string): ResultsTableAdapter {
  return parseYamlWith(text, fileLabel, ResultsTableAdapterSchema);
}

/**
 * Every adapter under data/results/table-adapters/<st>/ (lower-case state folders), in folder and
 * file-name order; `states` limits the folders read. A file not named after its county and date,
 * or in another state's folder, is refused. The folder may be absent.
 */
export async function loadResultsTableAdapters(
  dir: string = dataDir(),
  states: readonly StateCode[] | null = null,
): Promise<readonly ResultsTableAdapter[]> {
  const root = join(dir, RESULTS_TABLE_ADAPTERS_DIR);
  let folders: string[];
  try {
    folders = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const wanted = states === null ? null : new Set(states.map((code) => code.toLowerCase()));
  const adapters: ResultsTableAdapter[] = [];
  const problems: string[] = [];
  for (const folder of folders) {
    if (wanted !== null && !wanted.has(folder)) continue;
    const names = (await readdir(join(root, folder)))
      .filter((name) => name.endsWith('.yaml'))
      .sort();
    for (const name of names) {
      const label = `data/${RESULTS_TABLE_ADAPTERS_DIR}/${folder}/${name}`;
      const adapter = parseResultsTableAdapter(
        await readFile(join(root, folder, name), 'utf8'),
        label,
      );
      if (adapter.state.toLowerCase() !== folder) {
        problems.push(`${label}: the adapter is not in its state's folder`);
      }
      if (name !== adapterFileName(adapter)) {
        problems.push(`${label}: the file is not named after its county and election date`);
      }
      adapters.push(adapter);
    }
  }
  if (problems.length > 0) throw new DataFileError(problems);
  return adapters;
}

// --- reading an export ----------------------------------------------------------------------------

type Row = readonly (string | null)[];

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

/** A votes cell: digits with thousands separators; an empty cell is null. */
function votesOf(source: string, text: string): number | null {
  return countCell(source, clean(text).replace(/,(?=\d{3}(?:\D|$))/gu, ''));
}

/** The candidate's name and party from its cell, by the adapter's pattern when it has one. */
function candidateOf(
  adapter: ResultsTableAdapter,
  source: string,
  cell: string,
): { readonly name: string; readonly party: string | null } {
  if (adapter.candidate_pattern === undefined) return { name: cell, party: null };
  const match = new RegExp(adapter.candidate_pattern, 'u').exec(cell);
  if (match?.groups?.['name'] === undefined) {
    throw new ResultsFormatError(source, 'a candidate cell does not match the candidate pattern');
  }
  const party = clean(match.groups['party']);
  return { name: clean(match.groups['name']), party: party === '' ? null : party };
}

function isHeader(cells: Row, header: readonly string[]): boolean {
  return (
    cells.length >= header.length &&
    header.every((heading, index) => foldHeading(clean(cells[index])) === heading) &&
    cells.slice(header.length).every((cell) => clean(cell) === '')
  );
}

/** One contest's accumulator per contest name (and district), in first-seen order. */
class Contests {
  private readonly byKey = new Map<string, ContestAccumulator>();
  private readonly excluded: readonly RegExp[];

  constructor(adapter: ResultsTableAdapter) {
    this.excluded = adapter.exclude_contests.map((pattern) => new RegExp(pattern, 'iu'));
  }

  /** The contest's accumulator, or null for an excluded contest. */
  get(name: string, districtText: string | null, electionLabel: string): ContestAccumulator | null {
    const contestName = clean(name);
    if (contestName === '' || this.excluded.some((pattern) => pattern.test(contestName))) {
      return null;
    }
    const key = `${contestName}\n${districtText ?? ''}`;
    let found = this.byKey.get(key);
    if (found === undefined) {
      found = new ContestAccumulator(contestName, { districtText, partyText: null, electionLabel });
      this.byKey.set(key, found);
    }
    return found;
  }

  tallies(source: string, county: string): readonly ContestTally[] {
    return sortTallies([...this.byKey.values()].map((contest) => contest.tally(source, county)));
  }
}

/** The rows of a header-matched grid: contest from its column, candidate, votes and the optional columns. */
function readGrid(
  adapter: ResultsTableAdapter,
  source: string,
  rows: readonly Row[],
  contests: Contests,
  fixed: { readonly contest: string; readonly magnitude: number | null } | null,
): void {
  const header = (adapter.header ?? []).map(foldHeading);
  const indexOf = (column: string | undefined | null): number | null =>
    column === undefined || column === null ? null : header.indexOf(foldHeading(column));
  const columns = adapter.columns;
  if (columns === undefined) return;
  const at = {
    contest: indexOf(adapter.contest_column),
    candidate: indexOf(columns.candidate),
    votes: indexOf(columns.votes),
    party: indexOf(columns.party),
    district: indexOf(columns.district),
    voteFor: indexOf(columns.vote_for),
  };
  for (const row of rows) {
    const cell = (index: number | null): string => (index === null ? '' : clean(row[index]));
    if (row.every((value) => clean(value) === '')) continue;
    // A header repeated inside the table.
    if (isHeader(row, header)) continue;
    if (row.length > header.length && row.slice(header.length).some((v) => clean(v) !== '')) {
      throw new ResultsFormatError(source, 'a row is wider than the header');
    }
    const contestName = fixed?.contest ?? cell(at.contest);
    const district = cell(at.district);
    const contest = contests.get(
      contestName,
      district === '' ? null : district,
      adapter.election_name,
    );
    if (contest === null) continue;
    const choice = cell(at.candidate);
    const votes = votesOf(source, cell(at.votes));
    if (votes === null) {
      if (choice === '') continue;
      throw new ResultsFormatError(source, 'a candidate row has no votes');
    }
    const { name, party } = candidateOf(adapter, source, choice);
    const partyCell = cell(at.party);
    const voteForText = cell(at.voteFor);
    contest.add({
      choice: name,
      namedWriteIn: null,
      partyText: partyCell === '' ? party : partyCell,
      votes,
      place: null,
      magnitude: voteForText === '' ? (fixed?.magnitude ?? null) : votesOf(source, voteForText),
    });
  }
}

function csvRows(source: string, raw: Uint8Array): readonly Row[] {
  const text = decodeText(raw);
  if (text.trimStart().startsWith('<')) {
    throw new ResultsFormatError(source, 'the export is not a CSV file');
  }
  try {
    const records: string[][] = parseCsv(text, {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
    });
    return records;
  } catch {
    // The parser's message can quote a field of the file, so it is not passed on.
    throw new ResultsFormatError(source, 'the export is not a readable CSV file');
  }
}

/** The rows below the header in the first rows of a grid; null when the header is not there. */
function belowHeader(rows: readonly Row[], header: readonly string[]): readonly Row[] | null {
  const at = rows.slice(0, HEADER_SEARCH_ROWS).findIndex((cells) => isHeader(cells, header));
  return at === -1 ? null : rows.slice(at + 1);
}

function parseCsvExport(adapter: ResultsTableAdapter, source: string, raw: Uint8Array): Contests {
  const header = (adapter.header ?? []).map(foldHeading);
  const rows = belowHeader(csvRows(source, raw), header);
  if (rows === null) throw new ResultsFormatError(source, "the CSV header is not the adapter's");
  const contests = new Contests(adapter);
  readGrid(adapter, source, rows, contests, null);
  return contests;
}

function parseXlsxExport(adapter: ResultsTableAdapter, source: string, raw: Uint8Array): Contests {
  let sheets: ReturnType<typeof readSheetsSync>;
  try {
    sheets = readSheetsSync(raw);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new ResultsFormatError(source, 'the export is not a readable workbook');
    }
    throw error;
  }
  const header = (adapter.header ?? []).map(foldHeading);
  const contests = new Contests(adapter);
  let found = false;
  for (const sheet of sheets) {
    const rows = belowHeader(sheet.rows, header);
    if (rows === null) continue;
    found = true;
    readGrid(adapter, source, rows, contests, null);
  }
  if (!found) throw new ResultsFormatError(source, "no sheet has the adapter's header");
  return contests;
}

function parseHtmlExport(adapter: ResultsTableAdapter, source: string, raw: Uint8Array): Contests {
  const $ = load(decodeText(raw));
  $('br').replaceWith(' ');
  const header = (adapter.header ?? []).map(foldHeading);
  const contests = new Contests(adapter);
  const tableRows = (table: Parameters<typeof $>[0]): Row[] =>
    $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table').get(0) === table)
      .map((tr) =>
        $(tr)
          .children('th,td')
          .toArray()
          .map((cell) => clean($(cell).text())),
      );
  let tables = 0;
  if (adapter.contest_column !== null || adapter.html === undefined) {
    for (const table of $('table').toArray()) {
      const rows = tableRows(table);
      const first = rows.findIndex((cells) => cells.length > 0);
      if (first === -1 || !isHeader(rows[first] ?? [], header)) continue;
      tables += 1;
      readGrid(adapter, source, rows.slice(first + 1), contests, null);
    }
  } else {
    // Document order: a heading names the contest, a seat-count element gives its seats, and each
    // table with the header after them holds its candidates.
    const layout = adapter.html;
    const voteFor = layout.vote_for;
    const selector = [
      'table',
      layout.contest_heading,
      ...(voteFor === undefined ? [] : [voteFor.selector]),
    ].join(',');
    let contest: string | null = null;
    let magnitude: number | null = null;
    const read = new Set<string>();
    for (const element of $(selector).toArray()) {
      const node = $(element);
      if (node.is(layout.contest_heading)) {
        contest = clean(node.text());
        magnitude = null;
        continue;
      }
      if (voteFor !== undefined && node.is(voteFor.selector)) {
        const match = new RegExp(voteFor.pattern, 'u').exec(clean(node.text()));
        magnitude = match?.groups?.['n'] === undefined ? null : Number(match.groups['n']);
        continue;
      }
      const rows = tableRows(element);
      const first = rows.findIndex((cells) => cells.length > 0);
      if (first === -1 || !isHeader(rows[first] ?? [], header)) continue;
      if (contest === null) {
        throw new ResultsFormatError(source, 'a results table comes before any contest heading');
      }
      // One table per heading: a second one means a heading the selector missed.
      if (read.has(contest)) {
        throw new ResultsFormatError(source, 'two results tables follow one contest heading');
      }
      read.add(contest);
      tables += 1;
      readGrid(adapter, source, rows.slice(first + 1), contests, { contest, magnitude });
    }
  }
  if (tables === 0) throw new ResultsFormatError(source, "no table has the adapter's header");
  return contests;
}

type PdfItem = { readonly x: number; readonly y: number; readonly text: string };

/** Each page's text items, in page order. */
async function pdfPages(source: string, raw: Uint8Array): Promise<readonly (readonly PdfItem[])[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // The reader may take over the buffer it is given, so it gets a copy.
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(source, 'the export is not a readable PDF');
  }
  const pages: PdfItem[][] = [];
  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    const items: PdfItem[] = [];
    for (const item of content.items) {
      if (!('str' in item) || item.str.trim() === '') continue;
      items.push({
        x: item.transform[4] as number,
        y: item.transform[5] as number,
        text: item.str,
      });
    }
    pages.push(items);
  }
  return pages;
}

/** A column's items grouped into lines (items within 2 points of height), top to bottom, each left to right. */
function columnLines(items: readonly PdfItem[]): readonly string[] {
  const lines: { y: number; items: PdfItem[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2);
    if (line === undefined) lines.push({ y: item.y, items: [item] });
    else line.items.push(item);
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) =>
      clean(
        [...line.items]
          .sort((a, b) => a.x - b.x)
          .map((item) => item.text)
          .join(' '),
      ),
    )
    .filter((line) => line !== '');
}

/** The statement's lines: each page's text columns left to right, each top to bottom. */
export async function pdfStatementLines(
  source: string,
  raw: Uint8Array,
  columns: readonly number[],
): Promise<readonly string[]> {
  const starts = [...columns].sort((a, b) => a - b);
  const lines: string[] = [];
  for (const items of await pdfPages(source, raw)) {
    const byColumn = starts.map(() => [] as PdfItem[]);
    for (const item of items) {
      let column = 0;
      starts.forEach((start, index) => {
        if (item.x >= start) column = index;
      });
      byColumn[column]?.push(item);
    }
    for (const column of byColumn) lines.push(...columnLines(column));
  }
  return lines;
}

/** The contests of a PDF statement's lines, by the adapter's line patterns. */
function readStatementLines(
  adapter: ResultsTableAdapter,
  source: string,
  lines: readonly string[],
): Contests {
  const layout = adapter.pdf;
  if (layout === undefined) throw new ResultsFormatError(source, 'the adapter has no PDF layout');
  const strip = layout.strip.map((pattern) => new RegExp(pattern, 'gu'));
  const skip = layout.skip.map((pattern) => new RegExp(pattern, 'u'));
  const totalLine = layout.total_line === undefined ? null : new RegExp(layout.total_line, 'u');
  let expected: number | null = null;
  const candidate = new RegExp(layout.candidate, 'u');
  const voteFor = layout.vote_for === undefined ? null : new RegExp(layout.vote_for, 'u');
  const end = layout.contest_end === undefined ? null : new RegExp(layout.contest_end, 'u');
  const contests = new Contests(adapter);
  let heading: string[] = [];
  let magnitude: number | null = null;
  // The open contest: its accumulator (null when excluded) and its candidates in line order.
  let open: {
    contest: ContestAccumulator | null;
    rows: { name: string; party: string | null; votes: number }[];
  } | null = null;
  // The statement's own totals check the reading: a closing total line is the candidates' exact sum;
  // a stated total before them also counts write-in votes it does not list, so it is their ceiling.
  const close = (total: number | null = null, ceiling: number | null = expected): void => {
    if (open === null) return;
    const sum = open.rows.reduce((votes, row) => votes + row.votes, 0);
    if ((total !== null && sum !== total) || (ceiling !== null && sum > ceiling)) {
      throw new ResultsFormatError(source, "a contest's candidates do not sum to its total line");
    }
    for (const row of open.rows) {
      open.contest?.add({
        choice: row.name,
        namedWriteIn: null,
        partyText: row.party,
        votes: row.votes,
        place: null,
        magnitude,
      });
    }
    open = null;
    heading = [];
    magnitude = null;
    expected = null;
  };
  for (const printed of lines) {
    const line = clean(strip.reduce((text, pattern) => text.replace(pattern, ''), printed));
    if (line === '' || skip.some((pattern) => pattern.test(line))) continue;
    const ended = end?.exec(line) ?? null;
    if (ended !== null) {
      const total = ended.groups?.['total'];
      close(total === undefined ? null : votesOf(source, total));
      continue;
    }
    const stated = totalLine?.exec(line)?.groups?.['total'];
    if (stated !== undefined) {
      if (open !== null) close();
      expected = votesOf(source, stated);
      continue;
    }
    const seats = voteFor?.exec(line) ?? null;
    if (seats?.groups?.['n'] !== undefined) {
      magnitude = Number(seats.groups['n']);
      continue;
    }
    const match = candidate.exec(line);
    if (match?.groups?.['name'] !== undefined && match.groups['votes'] !== undefined) {
      if (open === null) {
        if (heading.length === 0) {
          throw new ResultsFormatError(source, 'a candidate line comes before any contest heading');
        }
        open = { contest: contests.get(heading.join(' '), null, adapter.election_name), rows: [] };
      }
      const votes = votesOf(source, match.groups['votes']);
      if (votes === null) throw new ResultsFormatError(source, 'a candidate line has no votes');
      const party = clean(match.groups['party']);
      open.rows.push({
        name: clean(match.groups['name']),
        party: party === '' ? null : party,
        votes,
      });
      continue;
    }
    if (open !== null && layout.name_wrap) {
      const last = open.rows[open.rows.length - 1];
      if (last !== undefined) last.name = `${last.name} ${line}`;
      continue;
    }
    if (open !== null) close();
    heading.push(line);
    if (heading.length > layout.max_heading_lines) {
      throw new ResultsFormatError(source, 'a contest heading runs longer than the layout allows');
    }
  }
  close();
  return contests;
}

/** A PDF statement's lines to tallies by the adapter's line patterns; every contest's place is the adapter's county. */
export function statementTallies(
  adapter: ResultsTableAdapter,
  lines: readonly string[],
  source: string = `${adapter.state.toLowerCase()}-county-results`,
): readonly ContestTally[] {
  return readStatementLines(adapter, source, lines).tallies(source, adapter.county);
}

/** One export's tallies by its adapter; every contest's place is the adapter's county. */
export async function parseTableExport(
  adapter: ResultsTableAdapter,
  raw: Uint8Array,
  source: string = `${adapter.state.toLowerCase()}-county-results`,
): Promise<readonly ContestTally[]> {
  let contests: Contests;
  switch (adapter.format) {
    case 'csv':
      contests = parseCsvExport(adapter, source, raw);
      break;
    case 'xlsx':
      contests = parseXlsxExport(adapter, source, raw);
      break;
    case 'html':
      contests = parseHtmlExport(adapter, source, raw);
      break;
    case 'pdf':
      contests = readStatementLines(
        adapter,
        source,
        await pdfStatementLines(source, raw, adapter.pdf?.columns ?? [0]),
      );
      break;
  }
  return contests.tallies(source, adapter.county);
}

/** The export's text as its certified label is looked for: the PDF's lines, else the decoded bytes. */
async function exportText(
  adapter: ResultsTableAdapter,
  source: string,
  raw: Uint8Array,
): Promise<string> {
  if (adapter.format === 'pdf') {
    return (await pdfStatementLines(source, raw, [0])).join('\n');
  }
  return decodeText(raw);
}

/**
 * True when the results are certified as amendment A1 reads an archived export: the export's own
 * text holds the adapter's label, or the page the link was found on states it (read on
 * `found_on_read`). False with no label: the rules module's certification date decides.
 */
export async function adapterCertified(
  adapter: ResultsTableAdapter,
  raw: Uint8Array,
): Promise<boolean> {
  const certified = adapter.certified;
  if (certified === null) return false;
  if (certified.where === 'found_on') return true;
  const text = await exportText(adapter, `${adapter.state.toLowerCase()}-county-results`, raw);
  return clean(text).toLowerCase().includes(clean(certified.label).toLowerCase());
}

// --- the source ----------------------------------------------------------------------------------

/** The source id of a state's county adapters: `<st>-county-results`. */
export function countyResultsSourceId(state: StateCode): ResultsSourceId {
  return `${state.toLowerCase()}-county-results` as ResultsSourceId;
}

/** The stored file name of an adapter's export: `<county fips>-<the URL's file name>`. */
export function storedExportName(adapter: ResultsTableAdapter): string {
  const last = basename(new URL(adapter.url).pathname) || 'index';
  const withExtension = last.toLowerCase().endsWith(`.${adapter.format}`)
    ? last
    : `${last}.${adapter.format}`;
  return `${adapter.county_fips}-${withExtension}`;
}

/** The adapter of a stored export: the one of its date whose county code starts the stored file name. */
export function adapterOfStoredExport(
  adapters: readonly ResultsTableAdapter[],
  stored: Pick<StoredExport, 'date' | 'objectKey'>,
): ResultsTableAdapter | null {
  const file = stored.objectKey.slice(stored.objectKey.lastIndexOf('/') + 1);
  return (
    adapters.find(
      (adapter) =>
        adapter.election_date === stored.date && file.startsWith(`${adapter.county_fips}-`),
    ) ?? null
  );
}

/**
 * A state's county results source (`<st>-county-results`): the adapters of the state, each
 * downloaded under its election date's dataset id. `listDates` makes no request. `fetchDate`
 * downloads every county's export of the date and returns the first in county order; `parse`
 * reads an export with the date's one adapter, or, when several counties share the date, with the
 * one adapter that reads it (an export two adapters read is refused, never guessed).
 * `parseStored` reads a stored export by the county code its file name starts with.
 */
export function countyTableSource(
  state: StateCode,
  adapters: () => Promise<readonly ResultsTableAdapter[]> = () =>
    loadResultsTableAdapters(dataDir(), [state]),
): StateResultsSource & {
  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]>;
  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean>;
} {
  const id = countyResultsSourceId(state);
  const listed = async (): Promise<readonly ResultsTableAdapter[]> =>
    (await adapters())
      .filter((adapter) => adapter.state === state)
      .sort(
        (a, b) =>
          a.election_date.localeCompare(b.election_date) ||
          a.county_fips.localeCompare(b.county_fips),
      );
  const ofDate = async (date: string): Promise<readonly ResultsTableAdapter[]> =>
    (await listed()).filter((adapter) => adapter.election_date === date);
  const adapterOf = async (stored: StoredExport): Promise<ResultsTableAdapter> => {
    const adapter = adapterOfStoredExport(await listed(), stored);
    if (adapter === null)
      throw new ResultsFormatError(id, 'no adapter of the date names the stored file');
    return adapter;
  };
  const source = {
    id,
    state,
    status: 'export' as const,
    resolver: 'inventory' as const,
    countyScoped: true as const,
    // Each adapter records its own certified label.
    certifiedLabel: null,
    backfillListedDates: true,
    parserVersion: 1,

    async listDates(): Promise<readonly string[] | null> {
      return [...new Set((await listed()).map((adapter) => adapter.election_date))];
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      let first: StoredExport | null = null;
      for (const adapter of await ofDate(date)) {
        const stored = await downloadExport(ctx, source, {
          date,
          url: adapter.url,
          fileName: storedExportName(adapter),
          previous,
        });
        first ??= stored;
      }
      return first;
    },

    async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      const candidates = await ofDate(date);
      const [only] = candidates;
      if (candidates.length === 1 && only !== undefined) return parseTableExport(only, raw, id);
      const read: (readonly ContestTally[])[] = [];
      for (const adapter of candidates) {
        try {
          read.push(await parseTableExport(adapter, raw, id));
        } catch (error) {
          if (!(error instanceof ResultsFormatError)) throw error;
        }
      }
      const [one] = read;
      if (read.length !== 1 || one === undefined) {
        throw new ResultsFormatError(
          id,
          read.length === 0
            ? 'no adapter of the date reads the export'
            : 'several adapters of the date read the export',
        );
      }
      return one;
    },

    async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
      return parseTableExport(await adapterOf(stored), raw, id);
    },

    async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
      return adapterCertified(await adapterOf(stored), raw);
    },
  };
  return source;
}

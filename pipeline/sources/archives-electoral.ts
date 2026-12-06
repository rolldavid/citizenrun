// The National Archives' Electoral College results of one presidential election (PIPE-results-money
// step 8): per State, the electoral votes cast for President and for Vice President by candidate,
// as the page's table shows them. A faithless elector's vote stays under the name the page gives it.
import { load } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { DatasetFileMissingError, requireDatasetFile } from './dataset.ts';

export const SOURCE_IDS = ['archives-electoral-college'] as const;

export const ARCHIVES_ELECTORAL_DATASET = 'archives-electoral-college';

/** The results page of a presidential election year. */
export function archivesElectoralUrl(year: number): string {
  return `https://www.archives.gov/electoral-college/${String(year)}`;
}

/** The 50 States and the District, each once. */
export const ELECTORAL_STATE_COUNT = 51;

export type ElectoralVote = { readonly name: string; readonly votes: number };

export type ElectoralStateResult = {
  readonly state: string;
  /** The State's electoral votes, from the page's column of electoral votes for each State. */
  readonly electoralVotes: number;
  /** Votes cast for President, by candidate in the page's column order; candidates with none left out. */
  readonly president: readonly ElectoralVote[];
  readonly vicePresident: readonly ElectoralVote[];
};

export type ElectoralResults = {
  readonly year: number;
  /** In the page's order. */
  readonly states: readonly ElectoralStateResult[];
  /** The page's Total row. */
  readonly total: Omit<ElectoralStateResult, 'state'>;
};

export type ParsedElectoralResults =
  | { readonly ok: true; readonly results: ElectoralResults }
  | { readonly ok: false; readonly reason: 'archives_shape'; readonly detail: string };

const STATE_BY_NAME: ReadonlyMap<string, string> = new Map(
  PIPELINE_STATES.map((row) => [row.name.toLowerCase(), row.code]),
);

/** One cell of the table: its text, with footnote marks removed and white space collapsed, and its spans. */
type Cell = { readonly text: string; readonly colspan: number; readonly rowspan: number };

/** A State's name as the page writes it, without trailing footnote marks (`Hawaii*`). */
function stateName(text: string): string {
  return text.replace(/[*\d\s]+$/, '').trim();
}

/** A candidate's name from a header cell (`Donald J. Trump, of Florida` gives `Donald J. Trump`). */
function candidateName(text: string): string {
  return text.replace(/,\s*of\s+.*$/i, '').trim();
}

/** A count cell: `-` or empty is none, digits are a count, anything else is null. */
function count(text: string): number | null {
  const cleaned = text.replace(/[*\s]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '–' || cleaned === '—') {
    return 0;
  }
  return /^\d{1,3}$/.test(cleaned) ? Number(cleaned) : null;
}

function span(value: string | undefined): number {
  const n = Number(value ?? '1');
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function shape(detail: string): ParsedElectoralResults {
  return { ok: false, reason: 'archives_shape', detail };
}

type Columns = {
  readonly president: readonly { readonly column: number; readonly name: string }[];
  readonly vicePresident: readonly { readonly column: number; readonly name: string }[];
};

/** The candidate columns of the table from its two header rows, or a reason they cannot be read. */
function headerColumns(top: readonly Cell[], second: readonly Cell[]): Columns | string {
  let column = 0;
  let firstCandidate: number | null = null;
  let presidentRange: readonly [number, number] | null = null;
  let viceRange: readonly [number, number] | null = null;
  for (const cell of top) {
    const label = cell.text.toLowerCase();
    if (cell.rowspan === 1 && firstCandidate === null) {
      firstCandidate = column;
    }
    if (label.startsWith('for president')) {
      presidentRange = [column, column + cell.colspan];
    } else if (label.startsWith('for vice')) {
      viceRange = [column, column + cell.colspan];
    }
    column += cell.colspan;
  }
  if (presidentRange === null || viceRange === null || firstCandidate === null) {
    return 'the header has no For President and For Vice-President columns';
  }
  const offset = firstCandidate;
  const names = second.map((cell) => candidateName(cell.text));
  if (names.length !== column - offset || names.some((name) => name === '')) {
    return 'the candidate header row does not name every candidate column';
  }
  const at = ([from, to]: readonly [number, number]) =>
    Array.from({ length: to - from }, (_, i) => ({
      column: from + i,
      name: names[from + i - offset] ?? '',
    }));
  return { president: at(presidentRange), vicePresident: at(viceRange) };
}

/**
 * The page's table of electoral votes by State: the table whose first header row has the columns
 * "For President" and "For Vice-President", the second row naming each candidate column. Each
 * State row gives the State's electoral votes and the votes cast for each candidate (`-` is none);
 * the Total row gives the page's totals. A page whose table does not hold each of the 50 States and
 * the District once, has no Total row, or whose Total's electoral votes differ from the sum of the
 * States' is refused with `archives_shape`.
 */
export function parseElectoralResults(html: string, year: number): ParsedElectoralResults {
  const $ = load(html);
  const table = $('table')
    .filter((_, element) => {
      const first = $(element).find('tr').first().text().toLowerCase();
      return first.includes('for president') && first.includes('for vice');
    })
    .first();
  if (table.length === 0) {
    return shape('no table of electoral votes by State');
  }
  const rows: Cell[][] = table
    .find('tr')
    .toArray()
    .map((row) =>
      $(row)
        .children('th, td')
        .toArray()
        .map((element) => {
          const cell = $(element);
          const copy = cell.clone();
          copy.find('sup').remove();
          return {
            text: copy.text().replace(/\s+/g, ' ').trim(),
            colspan: span(cell.attr('colspan')),
            rowspan: span(cell.attr('rowspan')),
          };
        }),
    );
  const columns = headerColumns(rows[0] ?? [], rows[1] ?? []);
  if (typeof columns === 'string') {
    return shape(columns);
  }
  const width =
    Math.max(...[...columns.president, ...columns.vicePresident].map((c) => c.column)) + 1;
  const states: ElectoralStateResult[] = [];
  const seen = new Set<string>();
  let total: ElectoralResults['total'] | null = null;
  for (const row of rows.slice(2)) {
    const texts = row.map((cell) => cell.text);
    const name = stateName(texts[0] ?? '');
    const isTotal = name.toLowerCase() === 'total';
    const code = STATE_BY_NAME.get(name.toLowerCase()) ?? null;
    if (!isTotal && code === null) {
      continue; // a notes row
    }
    if (texts.length !== width) {
      return shape(`the row of ${name} has ${String(texts.length)} cells, not ${String(width)}`);
    }
    const electoralVotes = count(texts[1] ?? '');
    const votesOf = (list: Columns['president']): ElectoralVote[] | null => {
      const out: ElectoralVote[] = [];
      for (const { column, name: candidate } of list) {
        const votes = count(texts[column] ?? '');
        if (votes === null) {
          return null;
        }
        if (votes > 0) {
          out.push({ name: candidate, votes });
        }
      }
      return out;
    };
    const president = votesOf(columns.president);
    const vicePresident = votesOf(columns.vicePresident);
    if (
      electoralVotes === null ||
      electoralVotes === 0 ||
      president === null ||
      vicePresident === null
    ) {
      return shape(`the row of ${name} holds a value that is not a count`);
    }
    if (isTotal) {
      total = { electoralVotes, president, vicePresident };
      continue;
    }
    if (code === null) {
      continue;
    }
    if (seen.has(code)) {
      return shape(`${code} is listed twice`);
    }
    seen.add(code);
    states.push({ state: code, electoralVotes, president, vicePresident });
  }
  if (states.length !== ELECTORAL_STATE_COUNT) {
    const missing = PIPELINE_STATES.map((row) => row.code).filter((code) => !seen.has(code));
    return shape(
      `the table holds ${String(states.length)} States, not ${String(ELECTORAL_STATE_COUNT)} (missing ${missing.join(', ')})`,
    );
  }
  if (total === null) {
    return shape('the table has no Total row');
  }
  const sum = states.reduce((acc, row) => acc + row.electoralVotes, 0);
  if (sum !== total.electoralVotes) {
    return shape(
      `the States' electoral votes sum to ${String(sum)}, the Total row gives ${String(total.electoralVotes)}`,
    );
  }
  return { ok: true, results: { year, states, total } };
}

const loads = new WeakMap<RunContext, Map<number, Promise<{ key: string; html: string }>>>();

/**
 * The results page of `year`, downloaded through the fetcher once per run and year (memoised by
 * the run's context) as the dataset edition `<year>`, and its text. Throws DatasetUnavailableError
 * when it cannot be had.
 */
export function loadArchivesElectoral(
  ctx: RunContext,
  year: number,
): Promise<{ key: string; html: string }> {
  let byYear = loads.get(ctx);
  if (byYear === undefined) {
    byYear = new Map();
    loads.set(ctx, byYear);
  }
  let load = byYear.get(year);
  if (load === undefined) {
    const memo = byYear;
    load = (async () => {
      const key = await requireDatasetFile(ctx, {
        dataset: ARCHIVES_ELECTORAL_DATASET,
        edition: String(year),
        file: `electoral-college-${String(year)}.html`,
        url: archivesElectoralUrl(year),
        expectContentType: /^text\/html/i,
      });
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) {
        throw new DatasetFileMissingError(key);
      }
      return { key, html: new TextDecoder('utf-8').decode(bytes) };
    })();
    // A failed download is not kept, so a later step of the run may try again.
    load.catch(() => memo.delete(year));
    memo.set(year, load);
  }
  return load;
}

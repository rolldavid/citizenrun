// MEDSL County Presidential Election Returns 2000-2024 (PIPE-lean; CC0): the two-party margins of
// 2020 and 2024 by county and by state, the swing and the county value of the district lean. The
// file is found through the dataset's metadata and downloaded through ensureDatasetFile; a file
// behind the dataset's guestbook is never fetched past it (needs_seed, OI-local-fetches).
import { createInterface } from 'node:readline';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { datasetTempFile } from './dataset.ts';
import {
  DataverseRequestError,
  dataverseRelease,
  downloadDataverseFile,
  isZip,
  storedName,
} from './vest.ts';
import type { DataverseFileEntry, DataverseRelease } from './vest.ts';

export const SOURCE_IDS = ['medsl-county-president'] as const;

export const COUNTY_PRESIDENT_DATASET = 'medsl-county-president';
export const COUNTY_PRESIDENT_DOI = 'doi:10.7910/DVN/VOQCHQ';
export const COUNTY_PRESIDENT_SOURCE_URL = 'https://doi.org/10.7910/DVN/VOQCHQ';
export const COUNTY_PRESIDENT_COLUMNS = [
  'year',
  'state_po',
  'county_fips',
  'office',
  'party',
  'candidatevotes',
  'mode',
] as const;

/** Two-party margins as ratios (D - R) / (D + R). */
export type Margins = { readonly m2020: number; readonly m2024: number };
export type CountyMargins = {
  readonly byCounty: ReadonlyMap<string, Margins>;
  readonly byState: ReadonlyMap<string, Margins>;
  /** Rows of the two years' Democratic and Republican presidential votes that could not be read. */
  readonly skipped: number;
};

export type CountyMarginsResult =
  | { status: 'ok'; margins: CountyMargins; edition: string }
  | { status: 'needs_seed' | 'failed' | 'header'; detail: string };

/** A header without every column of COUNTY_PRESIDENT_COLUMNS. */
export class CountyHeaderError extends Error {
  override readonly name = 'CountyHeaderError';
  readonly missing: readonly string[];

  constructor(missing: readonly string[]) {
    super(`the county returns lack the columns ${missing.join(', ')}`);
    this.missing = missing;
  }
}

const YEARS = ['2020', '2024'] as const;
type Year = (typeof YEARS)[number];
const PRESIDENT = 'US PRESIDENT';
const PARTIES = ['DEMOCRAT', 'REPUBLICAN'] as const;
type Party = (typeof PARTIES)[number];
const TOTAL_MODE = 'TOTAL';
const COUNTY_DIGITS = 5;
const NO_COUNTY: ReadonlySet<string> = new Set(['', 'NA']);
const WHOLE = /^(\d+)(\.0+)?$/;
const STATE = /^[A-Z]{2}$/;
const HEAD_BYTES = 4096;

/** One CSV or tab-separated line split into fields, with double-quoted fields unquoted. */
export function splitLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line.charAt(i);
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"' && current === '') {
      quoted = true;
    } else if (char === delimiter) {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

function headerNames(line: string): { names: string[]; delimiter: string } {
  const clean = line.replace(/^\uFEFF/, '');
  const delimiter = clean.includes('\t') ? '\t' : ',';
  return {
    names: splitLine(clean, delimiter).map((name) => name.trim().toLowerCase()),
    delimiter,
  };
}

/** True when `head` is a zip, or a text whose first line names every column. */
export function looksLikeCountyFile(head: Uint8Array): boolean {
  if (isZip(head)) {
    return true;
  }
  const first = Buffer.from(head).toString('utf8').split(/\r?\n/, 1)[0] ?? '';
  const { names } = headerNames(first);
  return COUNTY_PRESIDENT_COLUMNS.every((column) => names.includes(column));
}

type Sum = { total: number; other: number; hasTotal: boolean };

function whole(value: string): number | null {
  const match = WHOLE.exec(value.trim());
  return match?.[1] === undefined ? null : Number.parseInt(match[1], 10);
}

function margin(dem: number, rep: number): number | null {
  return dem + rep > 0 ? (dem - rep) / (dem + rep) : null;
}

/**
 * The 2020 and 2024 two-party margins by county and by state. Rows: `year` 2020 or 2024, `office`
 * `US PRESIDENT`, `party` `DEMOCRAT` or `REPUBLICAN`; `candidatevotes` a non-negative whole number,
 * else the row is skipped and counted. `county_fips` is padded to five digits; an empty or `NA`
 * value counts toward the state only. Per year, county and party, only the `TOTAL` rows are summed
 * when there is one, else every mode's rows. `byCounty` holds counties with D + R above 0 in both
 * years; `byState` sums every county-level value and the rows with no county. Throws
 * CountyHeaderError when a column is missing.
 */
export async function marginsFromCsv(lines: AsyncIterable<string>): Promise<CountyMargins> {
  let header: {
    index: Record<(typeof COUNTY_PRESIDENT_COLUMNS)[number], number>;
    delimiter: string;
  } | null = null;
  const sums = new Map<string, Sum>();
  let skipped = 0;
  for await (const line of lines) {
    if (line.trim() === '') {
      continue;
    }
    if (header === null) {
      const { names, delimiter } = headerNames(line);
      const missing = COUNTY_PRESIDENT_COLUMNS.filter((column) => !names.includes(column));
      if (missing.length > 0) {
        throw new CountyHeaderError(missing);
      }
      const index = Object.fromEntries(
        COUNTY_PRESIDENT_COLUMNS.map((column) => [column, names.indexOf(column)]),
      ) as Record<(typeof COUNTY_PRESIDENT_COLUMNS)[number], number>;
      header = { index, delimiter };
      continue;
    }
    const fields = splitLine(line, header.delimiter);
    const at = (column: (typeof COUNTY_PRESIDENT_COLUMNS)[number]): string =>
      (fields[header?.index[column] ?? -1] ?? '').trim();
    const year = String(whole(at('year')) ?? '');
    const party = at('party').toUpperCase();
    if (
      !(YEARS as readonly string[]).includes(year) ||
      at('office').toUpperCase() !== PRESIDENT ||
      !(PARTIES as readonly string[]).includes(party)
    ) {
      continue;
    }
    const votes = whole(at('candidatevotes'));
    const state = at('state_po').toUpperCase();
    if (votes === null || !STATE.test(state)) {
      skipped += 1;
      continue;
    }
    // A code that is not a county's (empty, NA, or longer than five digits) counts toward the state only.
    const fips = at('county_fips');
    const countyNumber = NO_COUNTY.has(fips.toUpperCase()) ? null : whole(fips);
    const county =
      countyNumber === null || String(countyNumber).length > COUNTY_DIGITS
        ? ''
        : String(countyNumber).padStart(COUNTY_DIGITS, '0');
    const key = `${year}|${state}|${county}|${party}`;
    const sum = sums.get(key) ?? { total: 0, other: 0, hasTotal: false };
    if (at('mode').toUpperCase() === TOTAL_MODE) {
      sum.total += votes;
      sum.hasTotal = true;
    } else {
      sum.other += votes;
    }
    sums.set(key, sum);
  }
  if (header === null) {
    throw new CountyHeaderError([...COUNTY_PRESIDENT_COLUMNS]);
  }

  type Votes = Record<Year, Record<Party, number>>;
  const empty = (): Votes => ({
    '2020': { DEMOCRAT: 0, REPUBLICAN: 0 },
    '2024': { DEMOCRAT: 0, REPUBLICAN: 0 },
  });
  const counties = new Map<string, Votes>();
  const states = new Map<string, Votes>();
  for (const [key, sum] of sums) {
    const [year, state, county, party] = key.split('|') as [Year, string, string, Party];
    const value = sum.hasTotal ? sum.total : sum.other;
    const ofState = states.get(state) ?? empty();
    ofState[year][party] += value;
    states.set(state, ofState);
    if (county !== '') {
      const ofCounty = counties.get(county) ?? empty();
      ofCounty[year][party] += value;
      counties.set(county, ofCounty);
    }
  }
  const margins = (votes: Votes): Margins | null => {
    const m2020 = margin(votes['2020'].DEMOCRAT, votes['2020'].REPUBLICAN);
    const m2024 = margin(votes['2024'].DEMOCRAT, votes['2024'].REPUBLICAN);
    return m2020 === null || m2024 === null ? null : { m2020, m2024 };
  };
  const byCounty = new Map<string, Margins>();
  for (const [county, votes] of [...counties].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const found = margins(votes);
    if (found !== null) {
      byCounty.set(county, found);
    }
  }
  const byState = new Map<string, Margins>();
  for (const [state, votes] of [...states].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const found = margins(votes);
    if (found !== null) {
      byState.set(state, found);
    }
  }
  return { byCounty, byState, skipped };
}

/** The county returns among the dataset's files: the one `countypres_...` table. */
export function pickCountyFile(release: DataverseRelease): DataverseFileEntry | null {
  const found = release.files.filter((file) =>
    /^countypres_.*\.(csv|tab)$/i.test(storedName(file)),
  );
  return found.length === 1 && found[0] !== undefined ? found[0] : null;
}

async function* storedLines(ctx: RunContext, key: string, head: Uint8Array): AsyncIterable<string> {
  if (isZip(head)) {
    const temp = await datasetTempFile(ctx, key, '.zip');
    try {
      const members = (await listZip(temp.path)).filter((entry) =>
        /\.(csv|tab|txt)$/i.test(entry.name),
      );
      const [member] = members;
      if (member === undefined || members.length !== 1) {
        throw new CountyHeaderError([...COUNTY_PRESIDENT_COLUMNS]);
      }
      yield* createInterface({
        input: await openZipEntry(temp.path, member.name),
        crlfDelay: Infinity,
      });
    } finally {
      await temp.remove();
    }
    return;
  }
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return;
  }
  yield* createInterface({ input: found.body, crlfDelay: Infinity });
}

async function headOf(ctx: RunContext, key: string): Promise<Uint8Array> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return new Uint8Array();
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of found.body as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size >= HEAD_BYTES) {
      break;
    }
  }
  found.body.destroy();
  return new Uint8Array(Buffer.concat(chunks).subarray(0, HEAD_BYTES));
}

const loaded = new WeakMap<RunContext, Promise<CountyMarginsResult>>();

/**
 * The county returns' margins, read once per run: the file is found through the dataset's
 * metadata, downloaded (or confirmed) and checked (header or zip, and MD5); a file behind the
 * guestbook is `needs_seed`; a missing column is `header`.
 */
export function loadCountyMargins(ctx: RunContext): Promise<CountyMarginsResult> {
  const known = loaded.get(ctx);
  if (known !== undefined) {
    return known;
  }
  const found = (async (): Promise<CountyMarginsResult> => {
    let release: DataverseRelease;
    try {
      release = await dataverseRelease(ctx, COUNTY_PRESIDENT_DOI);
    } catch (error) {
      if (error instanceof DataverseRequestError) {
        return { status: 'failed', detail: `metadata:${error.reason}` };
      }
      throw error;
    }
    const file = pickCountyFile(release);
    if (file === null) {
      return { status: 'failed', detail: 'no_file' };
    }
    const got = await downloadDataverseFile(ctx, {
      dataset: COUNTY_PRESIDENT_DATASET,
      release,
      file,
      looksRight: looksLikeCountyFile,
    });
    if (got.status !== 'ok') {
      return got;
    }
    try {
      const margins = await marginsFromCsv(storedLines(ctx, got.key, await headOf(ctx, got.key)));
      return { status: 'ok', margins, edition: got.edition };
    } catch (error) {
      if (error instanceof CountyHeaderError) {
        return { status: 'header', detail: error.missing.join(',') };
      }
      throw error;
    }
  })();
  loaded.set(ctx, found);
  return found;
}

// The `ny-nyccfb` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ny-nyccfb-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples: two candidates' rows of the latest
// election's contributions and their rows of its analysis, and the codes file of every election
// since the floor's), `check-links` (the statuses of the library page and the search page) and
// `check-sum` (the adapter's filer totals against the analysis's net contributions, by agreement).
// Test and capture code only: no command imports it. Every page and file is asked for through the
// fetcher's `stream()`, with the project's user agent and every rule of the crawl policy; the files
// are read in memory, redacted in memory, and only the redacted cut is written. No agency is
// contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import type { FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { spellingKey } from '../../money/state/rows.ts';
import type { StateSummaryRow } from '../../money/state/types.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  NYC_INDEPENDENT_SPENDER,
  NYC_LIBRARY_PAGE,
  NYC_MAX_BYTES,
  NYC_OFFICES,
  NYC_PAGE_MAX_BYTES,
  NYC_SEARCH_PAGE,
  NYC_STATE_CODE,
  makeNyNyccfbAdapter,
  nycFilerId,
  nycLibraryFiles,
  nyNyccfbProfile,
  readNycCsv,
} from './ny-nyccfb.ts';
import type { CsvCounts, NycElectionFiles } from './ny-nyccfb.ts';

export { SOURCE_IDS } from './ny-nyccfb.ts';

const ROWS_PER_CORE = 14;
const ROWS_PER_FILE = 20;
const HOME_BUCKET = 'data';

/** On a row of anyone but an organisation or a party, these columns take fixture values. */
const PERSON_VALUES: Readonly<Record<string, string>> = {
  NAME: 'Fixture Person',
  OCCUPATION: 'Fixture',
  EMPNAME: 'Fixture Organisation',
};
/** On every row these columns take fixture values (an empty one stays empty). */
const EVERY_ROW_VALUES: Readonly<Record<string, string>> = {
  STRNO: '',
  STRNAME: '',
  APARTMENT: '',
  BOROUGHCD: '',
  CITY: 'Testville',
  STATE: 'ZZ',
  ZIP: '00000',
  EMPSTRNO: '',
  EMPSTRNAME: '',
  EMPCITY: 'Testville',
  EMPSTATE: 'ZZ',
  INTERMNO: '',
  INTERMNAME: '',
  INTSTRNO: '',
  INTSTRNM: '',
  INTAPTNO: '',
  INTCITY: '',
  INTST: '',
  INTZIP: '',
  INTEMPNAME: '',
  INTEMPSTNO: '',
  INTEMPSTNM: '',
  INTEMPCITY: '',
  INTEMPST: '',
  INTOCCUPA: '',
  INT_C_CODE: '',
};
/** The columns whose value is an organisation's when the class is one. */
const ORGANISATION_CATEGORIES: ReadonlySet<string> = new Set(['organisation', 'party_caucus']);

class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function fail(line: string): void {
  process.stderr.write(`${line}\n`);
}

function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

function csv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return `${[header, ...rows].map((cells) => cells.map(csvField).join(',')).join('\n')}\n`;
}

function sorted(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function bump(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function nameKey(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/gu, '');
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

type Fetched = { bytes: Buffer; lastModified: string | null };

async function body(ctx: RunContext, url: string, maxBytes: number): Promise<Fetched> {
  const chunks: Buffer[] = [];
  let lastModified: string | null = null;
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', state: NYC_STATE_CODE, maxBytes },
    async (stream, meta) => {
      lastModified = meta.lastModified;
      for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(chunk);
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`request refused or failed: ${result.kind}`);
  }
  return { bytes: Buffer.concat(chunks), lastModified };
}

type Table = { header: string[]; rows: string[][]; bytes: Buffer };

async function tableOf(bytes: Buffer): Promise<Table> {
  const table: Table = { header: [], rows: [], bytes };
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  await readNycCsv(
    Readable.from([bytes]),
    counts,
    (header) => {
      table.header = [...header];
      return null;
    },
    (record) => {
      table.rows.push([...record]);
    },
  );
  if (counts.malformed + counts.csvErrors > 0) {
    print(`${String(counts.malformed + counts.csvErrors)} unreadable lines`);
  }
  return table;
}

function at(table: Table, row: readonly string[], column: string): string {
  return (row[table.header.indexOf(column)] ?? '').trim();
}

function categoryOf(table: Table, row: readonly string[]): string | undefined {
  const code = at(table, row, 'C_CODE').toUpperCase();
  return Object.hasOwn(nyNyccfbProfile.classes, code) ? nyNyccfbProfile.classes[code] : undefined;
}

function filerOfRow(table: Table, row: readonly string[]): string {
  return nycFilerId(at(table, row, 'ELECTION'), at(table, row, 'RECIPID'));
}

/** The shape of a value, for the codes file: digits as 9, letters as A, everything else kept. */
function shape(value: string): string {
  return value.replace(/\d/gu, '9').replace(/\p{L}/gu, 'A');
}

/** The redacted copy of each row, and per row each original value the redaction removed. */
function redact(
  table: Table,
  rows: readonly string[][],
): { text: string; perRow: Set<string>[]; originals: Set<string> } {
  const originals = new Set<string>();
  const perRow: Set<string>[] = [];
  const written = rows.map((row, n) => {
    const out = [...row];
    const removed = new Set<string>();
    perRow.push(removed);
    const named = ORGANISATION_CATEGORIES.has(categoryOf(table, row) ?? '');
    const replace = (column: string, value: string): void => {
      const i = table.header.indexOf(column);
      if (i < 0) return;
      const original = (row[i] ?? '').trim();
      if (original === '') return;
      if (original !== value && original.length >= 4) {
        originals.add(original);
        removed.add(original);
      }
      out[i] = value;
    };
    for (const [column, value] of Object.entries(EVERY_ROW_VALUES)) replace(column, value);
    replace('REFNO', `FIXTURE-${String(n + 1)}`);
    const name = at(table, row, 'NAME');
    if (!named || looksPersonal(name) || looksLikePersonName(name)) {
      for (const [column, value] of Object.entries(PERSON_VALUES)) replace(column, value);
    } else {
      replace('OCCUPATION', '');
      replace('EMPNAME', '');
    }
    return out;
  });
  return { text: csv(table.header, written), perRow, originals };
}

/** True when the redacted copy of `rows` holds none of the values the redaction removed. */
function clean(table: Table, rows: readonly string[][]): boolean {
  const { text, originals } = redact(table, rows);
  return ![...originals].some((value) => text.includes(value));
}

/** `kept` with each of `rows` added in order when the copy stays clean, up to `room` rows. */
function addClean(
  table: Table,
  kept: readonly string[][],
  rows: readonly string[][],
  room: number,
): string[][] {
  let out = [...kept];
  let left = 0;
  for (const row of rows) {
    if (out.length >= room) break;
    if (out.includes(row)) continue;
    if (clean(table, [...out, row])) out = [...out, row];
    else left += 1;
  }
  if (left > 0) print(`left out ${String(left)} rows whose removed values appear in kept fields`);
  return out;
}

/** A filer's rows: one per distinct schedule and class pair, then the others in file order. */
function filerRows(table: Table, filerId: string): { kinds: string[][]; rest: string[][] } {
  const byKind = new Map<string, string[]>();
  const rest: string[][] = [];
  for (const row of table.rows) {
    if (filerOfRow(table, row) !== filerId) continue;
    const kind = `${at(table, row, 'SCHEDULE')}|${at(table, row, 'C_CODE')}`;
    if (!byKind.has(kind)) byKind.set(kind, row);
    else rest.push(row);
  }
  return { kinds: [...byKind.values()], rest };
}

/** The analysis-listed candidate of `codes` with most distinct schedule and class pairs. */
function pickCandidate(table: Table, analysis: Table, codes: readonly string[]): string | null {
  const listed = new Set(
    analysis.rows
      .filter((row) => codes.includes(at(analysis, row, 'office')))
      .map((row) => nycFilerId(at(analysis, row, 'el_cycle'), at(analysis, row, 'cand_id'))),
  );
  const kinds = new Map<string, Set<string>>();
  for (const row of table.rows) {
    const filerId = filerOfRow(table, row);
    if (!listed.has(filerId)) continue;
    const set = kinds.get(filerId) ?? new Set<string>();
    set.add(`${at(table, row, 'SCHEDULE')}|${at(table, row, 'C_CODE')}`);
    kinds.set(filerId, set);
  }
  const best = [...kinds].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))[0];
  return best?.[0] ?? null;
}

/** A fetcher that streams saved bytes by URL and refuses everything else. */
function savedFetcher(answers: ReadonlyMap<string, Buffer>): Fetcher {
  const refuse = (): Promise<FetchResult> => Promise.reject(new Error('not served'));
  return {
    fetch: refuse,
    download: refuse,
    async stream(req, consume): Promise<StreamResult> {
      const answer = answers.get(req.url);
      if (answer === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      await consume(Readable.from([answer]), {
        status: 200,
        contentType: 'text/csv',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: answer.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: answer.length,
        aborted: false,
      };
    },
  };
}

type SumCheck = Record<string, { agrees: number; differs: number; noSummary: number }>;

/** The adapter's filer totals against the offered second sources, per election. */
async function sumCheck(
  ctx: RunContext,
  register: readonly SourceEntry[],
  files: readonly NycElectionFiles[],
): Promise<SumCheck> {
  const adapter = makeNyNyccfbAdapter({ sources: () => Promise.resolve(register) });
  const filers = [];
  for await (const filer of adapter.filers(ctx)) filers.push(filer);
  const out: SumCheck = {};
  for (const file of files) {
    const ids = filers
      .filter((f) => f.electionYear === file.year)
      .map((f) => f.filerId)
      .sort();
    if (ids.length === 0) continue;
    const window = {
      rule: 'latest_campaign' as const,
      cycle: file.year,
      from: `${String(file.year - 1)}-01-01`,
      to: `${String(file.year)}-12-31`,
      chamber: null,
      filerIds: ids,
    };
    const totals = new Map<string, number>();
    for await (const row of adapter.contributions(ctx, window)) {
      totals.set(row.filerId, (totals.get(row.filerId) ?? 0) + row.amountCents);
    }
    const summaries = new Map<string, StateSummaryRow>();
    for await (const row of adapter.summaries?.(ctx, window) ?? []) summaries.set(row.filerId, row);
    const tally = { agrees: 0, differs: 0, noSummary: 0 };
    for (const id of ids) {
      const summary = summaries.get(id);
      const ours = totals.get(id) ?? 0;
      if (summary === undefined) tally.noSummary += 1;
      else if (summary.contributionsCents === ours) tally.agrees += 1;
      else {
        tally.differs += 1;
        print(
          `differs ${id}: rows ${String(ours)}, analysis ${String(summary.contributionsCents)}, ${summary.reportId}`,
        );
      }
    }
    out[String(file.year)] = tally;
  }
  print(`report: ${JSON.stringify(adapter.report().rowsDropped)}`);
  return out;
}

async function captureFixtures(ctx: RunContext, out: string): Promise<void> {
  await mkdir(out, { recursive: true });
  const fetchedAt = ctx.now.toISOString();
  const register = await loadSources();
  const page = await body(ctx, NYC_LIBRARY_PAGE, NYC_PAGE_MAX_BYTES);
  const html = page.bytes.toString('utf8');
  const links = [...html.matchAll(/href\s*=\s*"([^"]*\.csv)"/giu)].map((m) => m[1] ?? '');
  const files = nycLibraryFiles(html, Number(ctx.today.slice(0, 4)));
  if (files.length === 0) throw new CaptureUsageError('the library page links no file');
  const answers = new Map<string, Buffer>([[NYC_LIBRARY_PAGE, page.bytes]]);
  const codes = {
    contributionsHeader: [] as string[],
    summaryHeader: [] as string[],
    library: links,
    elections: {} as Record<string, unknown>,
    sumCheck: {} as SumCheck,
  };
  const tables = new Map<number, { contributions: Table; analysis: Table | null; url: string }>();
  for (const file of files) {
    let analysis: Table | null = null;
    if (file.summary !== null) {
      const got = await body(ctx, file.summary, NYC_MAX_BYTES);
      answers.set(file.summary, got.bytes);
      analysis = await tableOf(got.bytes);
      codes.summaryHeader = analysis.header;
    }
    const got = await body(ctx, file.contributions, NYC_MAX_BYTES);
    answers.set(file.contributions, got.bytes);
    const table = await tableOf(got.bytes);
    codes.contributionsHeader = table.header;
    const classes = new Map<string, number>();
    const schedules = new Map<string, number>();
    const offices = new Map<string, number>();
    const elections = new Map<string, number>();
    const nonPositive = new Map<string, number>();
    const dateShapes = new Map<string, number>();
    const amountShapes = new Map<string, number>();
    const nameShapes = new Map<string, number>();
    const refs = new Map<string, number>();
    for (const row of table.rows) {
      const schedule = at(table, row, 'SCHEDULE');
      bump(classes, `${schedule}|${at(table, row, 'C_CODE')}`);
      bump(schedules, schedule);
      bump(offices, at(table, row, 'OFFICECD'));
      bump(elections, at(table, row, 'ELECTION'));
      bump(dateShapes, shape(at(table, row, 'DATE')));
      bump(amountShapes, shape(at(table, row, 'AMNT')).replace(/9+/gu, '9'));
      bump(nameShapes, at(table, row, 'RECIPNAME').includes(',') ? 'comma' : 'no comma');
      const amount = Number(at(table, row, 'AMNT'));
      if (!(amount > 0)) bump(nonPositive, schedule);
      bump(refs, `${filerOfRow(table, row)}|${schedule}|${at(table, row, 'REFNO')}`);
    }
    const repeated = [...refs.values()].filter((n) => n > 1).length;
    codes.elections[String(file.year)] = {
      contributions: file.contributions,
      summary: file.summary,
      lastModified: got.lastModified,
      bytes: got.bytes.length,
      rows: table.rows.length,
      analysisRows: analysis?.rows.length ?? null,
      electionValues: sorted(elections),
      offices: sorted(offices),
      schedules: sorted(schedules),
      scheduleClasses: sorted(classes),
      nonPositiveAmounts: sorted(nonPositive),
      dateShapes: sorted(dateShapes),
      amountShapes: sorted(amountShapes),
      candidateNames: sorted(nameShapes),
      repeatedReferences: repeated,
      analysisOffices:
        analysis === null
          ? null
          : sorted(
              analysis.rows.reduce((m, row) => {
                bump(m, at(analysis, row, 'office'));
                return m;
              }, new Map<string, number>()),
            ),
      analysisDistricts:
        analysis === null
          ? null
          : sorted(
              analysis.rows.reduce((m, row) => {
                bump(m, `${at(analysis, row, 'office')}|${shape(at(analysis, row, 'boro_dist'))}`);
                return m;
              }, new Map<string, number>()),
            ),
    };
    print(
      `${String(file.year)}: ${String(table.rows.length)} rows, ${String(repeated)} repeated references`,
    );
    tables.set(file.year, { contributions: table, analysis, url: file.contributions });
  }

  // The sum check, on the bytes just read.
  const offline = createRunContext({
    env: ctx.env,
    now: ctx.now,
    bucket: ctx.bucket,
    fetcher: savedFetcher(answers),
    log: ctx.log,
  });
  codes.sumCheck = await sumCheck(offline, register, files);
  print(`sum check: ${JSON.stringify(codes.sumCheck)}`);

  // The cut: a council candidate and a citywide candidate of the latest election, and an
  // organisation under two spellings.
  const latest = files[files.length - 1];
  const saved = latest === undefined ? undefined : tables.get(latest.year);
  if (latest === undefined || saved === undefined || saved.analysis === null) {
    throw new CaptureUsageError('the latest election has no analysis');
  }
  const { contributions: table, analysis } = saved;
  const council = pickCandidate(table, analysis, ['5', '55']);
  const citywide = pickCandidate(table, analysis, ['1', '2', '3', '11', '22', '33']);
  if (council === null || citywide === null) {
    throw new CaptureUsageError('no council or citywide candidate with rows');
  }
  const councilRows = filerRows(table, council);
  const citywideRows = filerRows(table, citywide);
  let kept = addClean(table, [], [...councilRows.kinds, ...citywideRows.kinds], ROWS_PER_CORE);
  // One organisation under two spellings: the two candidates' first, else any covered candidate's.
  const spellings = new Map<string, Map<string, string[]>>();
  const mine = (row: readonly string[]) => {
    const filerId = filerOfRow(table, row);
    return filerId === council || filerId === citywide;
  };
  for (const row of [...table.rows.filter(mine), ...table.rows.filter((r) => !mine(r))]) {
    if (categoryOf(table, row) !== 'organisation') continue;
    if (!Object.hasOwn(NYC_OFFICES, at(table, row, 'OFFICECD'))) continue;
    if (at(table, row, 'SCHEDULE') !== 'ABC') continue;
    const name = at(table, row, 'NAME');
    if (name === '' || looksPersonal(name) || looksLikePersonName(name)) continue;
    const forms = spellings.get(nameKey(name)) ?? new Map<string, string[]>();
    if (!forms.has(spellingKey(name))) forms.set(spellingKey(name), row);
    spellings.set(nameKey(name), forms);
  }
  let paired = false;
  for (const [, forms] of spellings) {
    if (forms.size < 2) continue;
    const pair = [...forms.values()].slice(0, 2);
    const trial = [...kept, ...pair.filter((row) => !kept.includes(row))];
    if (trial.length <= ROWS_PER_FILE && clean(table, trial)) {
      kept = trial;
      paired = true;
      break;
    }
  }
  if (!paired) fail('no organisation filed under two spellings could be kept');
  // One row of an undeclared candidate and one of an independent spender, when the file has them.
  const undeclared = table.rows.find((row) => {
    const code = at(table, row, 'OFFICECD');
    return (
      !Object.hasOwn(NYC_OFFICES, code) &&
      code !== NYC_INDEPENDENT_SPENDER &&
      at(table, row, 'SCHEDULE') === 'ABC'
    );
  });
  const spender = table.rows.find((row) => at(table, row, 'OFFICECD') === NYC_INDEPENDENT_SPENDER);
  kept = addClean(
    table,
    kept,
    [undeclared, spender].filter((row): row is string[] => row !== undefined),
    ROWS_PER_FILE,
  );
  kept = addClean(table, kept, [...councilRows.rest, ...citywideRows.rest], ROWS_PER_FILE);

  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  const { text, originals } = redact(table, kept);
  const left = [...originals].filter((value) => text.includes(value));
  if (left.length > 0) {
    throw new CaptureUsageError(`${String(left.length)} original values remain; nothing written`);
  }
  const year = String(latest.year);
  await writeFixture(join(out, `contributions-${year}.csv`), Buffer.from(text, 'utf8'), {
    url: saved.url,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: sha256(table.bytes),
    transformations: [
      `cut to ${String(kept.length)} rows of the ${year} contributions file: ${[
        "a council and a citywide candidate's schedules and classes",
        ...(paired ? ["an organisation's two spellings"] : []),
        ...(undeclared !== undefined && kept.includes(undeclared)
          ? ["an undeclared candidate's row"]
          : []),
        ...(spender !== undefined && kept.includes(spender)
          ? ["an independent spender's row"]
          : []),
      ].join(', ')}`,
      "redacted: individuals' and candidates' own names, occupations and employers replaced by fixture values",
      'redacted: every address, borough, city, state and ZIP code, every employer address, every intermediary column and every reference number replaced by fixture values',
      'elections, offices, candidates, statements, schedules, classes, dates and amounts as filed; lines end in LF',
    ],
  });
  const filers = new Set(kept.map((row) => filerOfRow(table, row)));
  const analysisRows = analysis.rows.filter((row) =>
    filers.has(nycFilerId(at(analysis, row, 'el_cycle'), at(analysis, row, 'cand_id'))),
  );
  if (latest.summary === null) throw new CaptureUsageError('the latest election has no analysis');
  await writeFixture(
    join(out, `financial-analysis-${year}.csv`),
    Buffer.from(csv(analysis.header, analysisRows), 'utf8'),
    {
      url: latest.summary,
      fetchedAt,
      contentType: 'text/csv',
      originalSha256: sha256(analysis.bytes),
      transformations: [
        `cut to ${String(analysisRows.length)} rows of the ${year} financial analysis: the saved contributions' candidates`,
        'redacted: nothing; the analysis names candidates and their totals only',
        'every column as filed; lines end in LF',
      ],
    },
  );
  await writeFixture(join(out, 'codes.json'), Buffer.from(`${JSON.stringify(codes, null, 2)}\n`), {
    url: NYC_LIBRARY_PAGE,
    fetchedAt,
    contentType: 'application/json',
  });
  print(
    `wrote 3 fixtures; ${String(kept.length)} contribution rows, ${String(analysisRows.length)} analysis rows`,
  );
}

async function checkLinks(ctx: RunContext): Promise<void> {
  for (const url of [NYC_LIBRARY_PAGE, NYC_SEARCH_PAGE]) {
    const result = await ctx.fetcher.stream(
      { url, class: 'dataset', state: NYC_STATE_CODE, maxBytes: NYC_PAGE_MAX_BYTES },
      async (stream) => {
        let bytes = 0;
        for await (const chunk of stream as AsyncIterable<Buffer>) bytes += chunk.length;
        print(`${String(bytes)} bytes`);
        return 'done';
      },
    );
    print(`${result.kind === 'streamed' ? String(result.status) : result.kind} ${url}`);
  }
}

async function checkSum(ctx: RunContext): Promise<void> {
  const register = await loadSources();
  const page = await body(ctx, NYC_LIBRARY_PAGE, NYC_PAGE_MAX_BYTES);
  const files = nycLibraryFiles(page.bytes.toString('utf8'), Number(ctx.today.slice(0, 4)));
  print(`sum check: ${JSON.stringify(await sumCheck(ctx, register, files))}`);
}

export async function runNyNyccfbCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt >= 0 ? (rest[outAt + 1] ?? null) : null;
  if (mode !== 'check-links' && mode !== 'check-sum' && !(mode === 'fixtures' && out !== null)) {
    fail('usage: ny-nyccfb-capture.ts fixtures --out <dir> | check-links | check-sum');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ny-nyccfb-capture never uses the pipeline's home");
    return 2;
  }
  const config = dataBucketConfig(env);
  const client = createS3Client(config);
  try {
    await ensureBucket(client, config.bucket);
  } finally {
    client.destroy();
  }
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const bucket = createDataBucket(config, { dryRun: false, log });
  const fetcher = await defaultCliDeps().makeFetcher(env, bucket, log);
  if (fetcher === null) {
    fail('the fetcher refused to start');
    return 2;
  }
  const ctx = createRunContext({ env, now: new Date(), bucket, fetcher, log });
  try {
    if (mode === 'fixtures' && out !== null) {
      await captureFixtures(ctx, resolve(out));
    } else if (mode === 'check-sum') {
      await checkSum(ctx);
    } else {
      await checkLinks(ctx);
    }
  } catch (error) {
    if (error instanceof CaptureUsageError) {
      fail(error.message);
      return 2;
    }
    throw error;
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runNyNyccfbCapture(process.argv.slice(2));
}

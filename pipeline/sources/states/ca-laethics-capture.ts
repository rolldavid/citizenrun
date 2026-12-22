// The `ca-laethics` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ca-laethics-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples), `check-links` (the statuses of the
// dataset's page and the scope's search page) and `check-sum --committees <id,id> --year <yyyy>`
// (the contributions the committees received for that year's elections, as the adapter sums them,
// and every receipt row). Test and capture code only: no command imports it. Every request goes
// through the pipeline's fetcher (`stream`), with the project's user agent and every rule of the
// crawl policy. No query names a contributor's or an intermediary's column, so no response holds a
// contributor's name, place, employer or occupation and nothing is redacted. The tool never uses
// the pipeline's home bucket.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  CANDIDATE_WHERE,
  FILER_GROUP,
  FILER_SELECT,
  LAC_CF,
  LAC_CONTRIBUTION_SCHEDULES,
  LAC_METADATA,
  LAC_RESPONSE_MAX_BYTES,
  SUM_GROUP,
  SUM_SELECT,
  buildSoqlUrl,
  electionYearsWhere,
  parseFilerRows,
} from './ca-laethics.ts';
import type { LacFiler } from './ca-laethics.ts';

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
/** The election year the fixtures are cut from: a year with both a primary and a general election. */
const CAPTURE_YEAR = 2022;
const ROWS_MAX = 20;
const FETCH_ROWS = 50_000;
const COMMITTEE_ID = /^[0-9]{1,10}$/u;

/** The files the fixtures mode writes. */
export const LAC_FIXTURE_NAMES = [
  'metadata-cf.json',
  'codes.json',
  'offices.json',
  'filers.json',
  'sums.json',
] as const;

export class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

function fail(message: string): void {
  process.stderr.write(`ca-laethics-capture: ${message}\n`);
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

type Row = Record<string, unknown>;
type Raw = { bytes: Buffer; contentType: string; url: string };

function textOf(row: Row, key: string): string | null {
  const value = row[key];
  if (typeof value === 'string') return value.trim() === '' ? null : value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/gu, "''")}'`).join(',');
}

function committeeList(ids: readonly string[]): string {
  for (const id of ids) {
    if (!COMMITTEE_ID.test(id)) {
      throw new CaptureUsageError('a committee id is digits only');
    }
  }
  return quoted(ids);
}

async function readAll(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > LAC_RESPONSE_MAX_BYTES) {
      body.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/** One request through the fetcher's `stream`; the body stays in memory. */
async function streamRaw(ctx: RunContext, url: string): Promise<Raw> {
  const got: { bytes: Buffer | null; contentType: string | null } = {
    bytes: null,
    contentType: null,
  };
  const result = await ctx.fetcher.stream({ url, class: 'api' }, async (body, meta) => {
    got.contentType = meta.contentType;
    got.bytes = await readAll(body);
    return got.bytes === null ? 'abort' : 'done';
  });
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`the request was not answered: ${result.kind}`);
  }
  if (result.status !== 200 || got.bytes === null) {
    throw new CaptureUsageError(`the request failed with status ${String(result.status)}`);
  }
  return { bytes: got.bytes, contentType: got.contentType ?? 'application/json', url };
}

function rowsOf(raw: Raw): Row[] {
  const json = JSON.parse(raw.bytes.toString('utf8')) as unknown;
  if (!Array.isArray(json)) {
    throw new CaptureUsageError('the answer is not a row set');
  }
  return json.filter((row): row is Row => typeof row === 'object' && row !== null);
}

function encode(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** A query of the dataset as the adapter sends it: one page of FETCH_ROWS rows from the start. */
function cf(params: Record<string, string>): string {
  return buildSoqlUrl(LAC_CF, { ...params, $limit: String(FETCH_ROWS), $offset: '0' });
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function write(
  ctx: RunContext,
  out: string,
  name: (typeof LAC_FIXTURE_NAMES)[number],
  bytes: Buffer,
  raw: Raw,
  transformations: string[] | null,
): Promise<void> {
  await writeFixture(join(out, name), bytes, {
    url: raw.url,
    fetchedAt: ctx.now.toISOString(),
    contentType: raw.contentType,
    ...(transformations === null ? {} : { originalSha256: sha256Hex(raw.bytes), transformations }),
  });
  print(`written ${name}`);
}

/** The filers of the capture year, by office text. */
function byOffice(filers: readonly LacFiler[]): Map<string, LacFiler[]> {
  const out = new Map<string, LacFiler[]>();
  for (const filer of filers) {
    const list = out.get(filer.officeText ?? '') ?? [];
    list.push(filer);
    out.set(filer.officeText ?? '', list);
  }
  return out;
}

/**
 * The campaigns cut to: two candidates of one council district who each ran in the primary and the
 * general election (two committees each), one candidate of another council district, and one
 * school board candidate.
 */
function pickCampaigns(filers: readonly LacFiler[]): LacFiler[] {
  const offices = byOffice(filers);
  const council = [...offices.entries()]
    .filter(([office]) => office.toUpperCase().startsWith('CITY COUNCIL MEMBER'))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const pairDistrict = council.find(
    ([, list]) => list.filter((filer) => filer.committeeIds.length === 2).length >= 2,
  );
  if (pairDistrict === undefined) {
    throw new CaptureUsageError('no council district has two candidates with two committees');
  }
  const pair = pairDistrict[1].filter((filer) => filer.committeeIds.length === 2).slice(0, 2);
  const other = council
    .filter(([office]) => office !== pairDistrict[0])
    .map(([, list]) => list.find((filer) => filer.committeeIds.length === 2))
    .find((filer): filer is LacFiler => filer !== undefined);
  const school = [...offices.entries()]
    .filter(([office]) => office.toUpperCase().startsWith('LAUSD BOARD MEMBER'))
    .map(([, list]) => list[0])
    .find((filer): filer is LacFiler => filer !== undefined);
  if (other === undefined || school === undefined) {
    throw new CaptureUsageError('the capture year has no second council or school board campaign');
  }
  return [...pair, other, school];
}

/**
 * The sums of the cut, at most ROWS_MAX rows in the query's order: each committee's first
 * contribution line, the first line of each kind the adapter drops (a returned contribution, a
 * zero, a loan, a miscellaneous increase), then further contribution lines.
 */
function cutSums(rows: readonly Row[], committees: readonly string[]): Row[] {
  const schedule = (row: Row): string => textOf(row, 'schedule') ?? '';
  const positive = (row: Row): boolean => textOf(row, 'positive') === 'true';
  const isContribution = (row: Row): boolean =>
    (LAC_CONTRIBUTION_SCHEDULES as readonly string[]).includes(schedule(row)) && positive(row);
  const kept = new Set<Row>();
  for (const committee of committees) {
    const first = rows.find((row) => textOf(row, 'cmt_id') === committee && isContribution(row));
    if (first !== undefined) kept.add(first);
  }
  const dropped: readonly ((row: Row) => boolean)[] = [
    (row) => !positive(row) && (textOf(row, 'amount_sum') ?? '').startsWith('-'),
    (row) => !positive(row) && /^0(\.0+)?$/u.test(textOf(row, 'amount_sum') ?? ''),
    (row) => schedule(row) === 'B',
    (row) => schedule(row) === 'I',
  ];
  for (const kind of dropped) {
    const first = rows.find(kind);
    if (first !== undefined) kept.add(first);
  }
  for (const row of rows) {
    if (kept.size >= ROWS_MAX) break;
    if (isContribution(row)) kept.add(row);
  }
  return rows.filter((row) => kept.has(row));
}

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const lastYear = Number(ctx.today.slice(0, 4));
  const years = electionYearsWhere(STATE_MONEY_FIRST_YEAR, lastYear);

  const metadata = await streamRaw(ctx, LAC_METADATA);
  const json = JSON.parse(metadata.bytes.toString('utf8')) as { columns?: unknown };
  const columns = (Array.isArray(json.columns) ? json.columns : [])
    .map((column: unknown) =>
      typeof column === 'object' && column !== null
        ? (column as Record<string, unknown>)['fieldName']
        : undefined,
    )
    .filter((field): field is string => typeof field === 'string');
  if (columns.length === 0) {
    throw new CaptureUsageError('the metadata names no column');
  }
  await write(ctx, out, 'metadata-cf.json', encode({ columns }), metadata, [
    'cut to the fieldName of every entry of columns; every other key of the metadata removed',
  ]);

  const codes = await streamRaw(
    ctx,
    cf({
      $select: 'schedule,con_type,count(*) AS row_count',
      $where: `${CANDIDATE_WHERE} AND ${years}`,
      $group: 'schedule,con_type',
      $order: 'schedule,con_type',
    }),
  );
  rowsOf(codes);
  await write(ctx, out, 'codes.json', codes.bytes, codes, null);

  const offices = await streamRaw(
    ctx,
    cf({
      $select: 'seat_desc,count(*) AS row_count',
      $where: `${CANDIDATE_WHERE} AND ${years}`,
      $group: 'seat_desc',
      $order: 'seat_desc',
    }),
  );
  if (rowsOf(offices).length > ROWS_MAX + 10) {
    throw new CaptureUsageError('more office texts than the fixture holds');
  }
  await write(ctx, out, 'offices.json', offices.bytes, offices, null);

  const filerParams = (where: string): Record<string, string> => ({
    $select: FILER_SELECT.join(','),
    $where: where,
    $group: FILER_GROUP.join(','),
    $order: FILER_GROUP.join(','),
  });
  const year = electionYearsWhere(CAPTURE_YEAR, CAPTURE_YEAR);
  const allFilers = parseFilerRows(
    rowsOf(await streamRaw(ctx, cf(filerParams(`${CANDIDATE_WHERE} AND ${year}`)))),
    lastYear,
  ).filers;
  const picked = pickCampaigns(allFilers);
  const committees = picked.flatMap((filer) => filer.committeeIds).sort();
  const ids = committeeList(committees);
  const filers = await streamRaw(
    ctx,
    cf(filerParams(`${CANDIDATE_WHERE} AND cmt_id in(${ids}) AND ${year}`)),
  );
  const filerRows = rowsOf(filers);
  if (filerRows.length > ROWS_MAX) {
    throw new CaptureUsageError('the picked campaigns hold more filer rows than the fixture holds');
  }
  await write(ctx, out, 'filers.json', filers.bytes, filers, null);

  const sums = await streamRaw(
    ctx,
    cf({
      $select: SUM_SELECT.join(','),
      $where: `${CANDIDATE_WHERE} AND cmt_id in(${ids}) AND ${year}`,
      $group: SUM_GROUP.join(','),
      $order: SUM_GROUP.join(','),
    }),
  );
  const sumRows = rowsOf(sums);
  const cut = cutSums(sumRows, committees);
  await write(ctx, out, 'sums.json', encode(cut), sums, [
    `cut to ${String(cut.length)} of ${String(sumRows.length)} rows: each committee's first contribution line, one line of each dropped kind, then contribution lines`,
  ]);
  print(`filers ${picked.map((filer) => filer.filerId).join(',')}`);
}

// ---------------------------------------------------------------------------------------------
// check-links and check-sum

async function headStatus(ctx: RunContext, url: string): Promise<string> {
  const result = await ctx.fetcher.stream({ url, class: 'adapter' }, () =>
    Promise.resolve('abort' as const),
  );
  if (result.kind === 'streamed') return String(result.status);
  if (result.kind === 'error')
    return result.status === null ? result.reason : String(result.status);
  if (result.kind === 'challenge') return `challenge ${String(result.status)}`;
  return result.kind === 'disallowed' ? `disallowed ${result.reason}` : result.kind;
}

/** The dataset rows carry no statement id: the dataset's page and the scope's search page are the links checked. */
async function checkLinks(ctx: RunContext): Promise<void> {
  print('per-report link: none (the profile links every row to state_site_url)');
  for (const url of [
    'https://data.lacity.org/d/m6g2-gc6c',
    'https://ethics.lacity.gov/data/campaigns/contributions/',
  ]) {
    print(`${url} ${await headStatus(ctx, url)}`);
  }
}

async function checkSum(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const committees = need(args, 'committees')
    .split(',')
    .filter((id) => id !== '');
  const yearText = need(args, 'year');
  if (!/^[0-9]{4}$/u.test(yearText)) {
    throw new CaptureUsageError('--year is a year of four digits');
  }
  const where = `${CANDIDATE_WHERE} AND cmt_id in(${committeeList(committees)}) AND ${electionYearsWhere(Number(yearText), Number(yearText))}`;
  const contributions = rowsOf(
    await streamRaw(
      ctx,
      cf({
        $select: 'sum(con_amount) AS amount_sum,count(*) AS row_count',
        $where: `${where} AND schedule in(${quoted(LAC_CONTRIBUTION_SCHEDULES)}) AND con_amount > 0`,
      }),
    ),
  )[0];
  const every = rowsOf(
    await streamRaw(ctx, cf({ $select: 'count(*) AS row_count', $where: where })),
  )[0];
  print(
    `contributions ${textOf(contributions ?? {}, 'amount_sum') ?? '0'} in ${textOf(contributions ?? {}, 'row_count') ?? '0'} rows of ${textOf(every ?? {}, 'row_count') ?? '0'}`,
  );
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError(
      'usage: ca-laethics-capture.ts <fixtures|check-links|check-sum> ...',
    );
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] ?? '';
    const value = rest[i + 1];
    if (!name.startsWith('--') || value === undefined) {
      throw new CaptureUsageError(`a flag needs a value: ${name}`);
    }
    flags.set(name.slice(2), value);
  }
  return { mode, flags };
}

function need(args: CaptureArgs, name: string): string {
  const value = args.flags.get(name);
  if (value === undefined || value === '') {
    throw new CaptureUsageError(`missing --${name}`);
  }
  return value;
}

const MODES: Readonly<Record<string, (ctx: RunContext, args: CaptureArgs) => Promise<void>>> = {
  fixtures: captureFixtures,
  'check-links': checkLinks,
  'check-sum': checkSum,
};

/** Runs one mode; 2 on a usage error, a refused capture, or when the bucket is the pipeline's home. */
export async function runCaLaethicsCapture(argv: readonly string[]): Promise<number> {
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ca-laethics-capture never uses the pipeline's home");
    return 2;
  }
  let args: CaptureArgs;
  try {
    args = parseCaptureArgs(argv);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'bad arguments');
    return 2;
  }
  const mode = MODES[args.mode];
  if (mode === undefined) {
    fail(`unknown mode: ${args.mode}`);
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
    await mode(ctx, args);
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
  process.exitCode = await runCaLaethicsCapture(process.argv.slice(2));
}

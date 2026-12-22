// The `ca-sfethics` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ca-sfethics-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples), `check-links` (the statuses of the
// datasets' pages, the scope's search page and the filing schedule page) and
// `check-sum --committees <id,id> --from <yyyy-mm-dd> --to <yyyy-mm-dd>` (the committees'
// contributions as the adapter reads them, the dataset's own sums of the same rows, and the
// summary pages' lines). Test and capture code only: no command imports it. Every request goes
// through the pipeline's fetcher (`stream`), with the project's user agent and every rule of the
// crawl policy. No query selects a contributor's first name, address or ZIP code; the sums carry
// an individual's employer and occupation, which are replaced by fixture values before anything
// is written, and an organisation's name with a person's shape or contact details is replaced
// too; the tool scans each file for every original value it replaced and refuses to write when
// one remains. The tool never uses the pipeline's home bucket.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  ACTIVE_GROUP,
  ACTIVE_SELECT,
  CANDIDATE_WHERE,
  CONTRIBUTION_WHERE,
  FILER_SELECT,
  NAMED_WHERE,
  ORG_SELECT,
  SF_CANDIDATE_FILER_TYPE,
  SF_CF,
  SF_CF_ID,
  SF_FILERS,
  SF_FILERS_ID,
  SF_METADATA,
  SF_RESPONSE_MAX_BYTES,
  SF_SUMMARY,
  SF_SUMMARY_FORM,
  SF_SUMMARY_ID,
  SF_TRANSFER_TYPE,
  SUMMARY_SELECT,
  SUMMED_WHERE,
  SUM_GROUP,
  SUM_SELECT,
  buildSoqlUrl,
  committeeList,
  createCaSfethicsAdapter,
  datesWhere,
  parseActiveRows,
  parseFilerRows,
  quoted,
} from './ca-sfethics.ts';
import type { SfDatasetId, SfFiler } from './ca-sfethics.ts';

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
/** The two years the fixtures' receipts are cut from: a dated window ending in a city election year. */
const CAPTURE_FROM = '2019-01-01';
const CAPTURE_TO = '2020-12-31';
const ROWS_MAX = 20;
const FETCH_ROWS = 50_000;

/** The files the fixtures mode writes. */
export const SF_FIXTURE_NAMES = [
  'metadata-cf.json',
  'metadata-summary.json',
  'metadata-filers.json',
  'codes.json',
  'committees.json',
  'active.json',
  'named.json',
  'sums.json',
  'summaries.json',
] as const;

/** The fixture values an individual's employer and occupation are replaced by. */
export const FIXTURE_EMPLOYER = 'Fixture Employer';
export const FIXTURE_OCCUPATION = 'Fixture Occupation';
/** The fixture value an organisation's name is replaced by when it has a person's shape or contact details. */
export const FIXTURE_PERSON_SHAPED = 'Fixture, Person';

export class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

function fail(message: string): void {
  process.stderr.write(`ca-sfethics-capture: ${message}\n`);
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

async function readAll(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > SF_RESPONSE_MAX_BYTES) {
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

const RESOURCE: Readonly<Record<SfDatasetId, string>> = {
  'pitq-e56w': SF_CF,
  '9ggq-m8hp': SF_SUMMARY,
  '4c8t-ngau': SF_FILERS,
};

/** A query of a dataset as the adapter sends it: one page of FETCH_ROWS rows from the start. */
function query(dataset: SfDatasetId, params: Record<string, string>): string {
  return buildSoqlUrl(RESOURCE[dataset], {
    ...params,
    $limit: String(FETCH_ROWS),
    $offset: '0',
  });
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function write(
  ctx: RunContext,
  out: string,
  name: (typeof SF_FIXTURE_NAMES)[number],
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

/** Refuses to go on when any replaced original value is still in `bytes`. */
function assertRedacted(bytes: Buffer, originals: ReadonlySet<string>): void {
  const written = bytes.toString('utf8');
  for (const value of originals) {
    if (value.length >= 3 && written.includes(value)) {
      throw new CaptureUsageError('a replaced value is still in the fixture; nothing written');
    }
  }
}

/**
 * The filers cut to: a candidate with filers for two offices (a supervisor's seat and the mayor's,
 * one of them of two committees), and a supervisor's filer whose committee names its district.
 */
function pickFilers(filers: readonly SfFiler[]): SfFiler[] {
  const byCandidate = new Map<string, SfFiler[]>();
  for (const filer of filers) {
    const list = byCandidate.get(filer.candidateName.toUpperCase()) ?? [];
    list.push(filer);
    byCandidate.set(filer.candidateName.toUpperCase(), list);
  }
  const office = (filer: SfFiler, type: string): boolean =>
    (filer.officeText ?? '').toUpperCase().includes(type);
  const twoOffices = [...byCandidate.values()]
    .filter(
      (list) =>
        list.some((filer) => office(filer, 'MAYOR')) &&
        list.some((filer) => office(filer, 'SUPERVISOR') && filer.committeeIds.length >= 2),
    )
    .sort((a, b) => (a[0]?.filerId ?? '').localeCompare(b[0]?.filerId ?? ''))[0];
  const districted = filers
    .filter((filer) => filer.district !== null && office(filer, 'SUPERVISOR'))
    .sort(
      (a, b) => b.committeeIds.length - a.committeeIds.length || a.filerId.localeCompare(b.filerId),
    )[0];
  if (twoOffices === undefined || districted === undefined) {
    throw new CaptureUsageError(
      'no candidate with two offices, or no supervisor filer with a district',
    );
  }
  return [
    ...twoOffices.filter((filer) => office(filer, 'MAYOR') || office(filer, 'SUPERVISOR')),
    districted,
  ];
}

/**
 * At most ROWS_MAX rows in the query's order: each committee's first kept row, the first row of each
 * kind `special` names, then further kept rows.
 */
function cut(
  rows: readonly Row[],
  committees: readonly string[],
  kept: (row: Row) => boolean,
  special: readonly ((row: Row) => boolean)[],
): Row[] {
  const chosen = new Set<Row>();
  for (const committee of committees) {
    const first = rows.find((row) => textOf(row, 'filer_nid') === committee && kept(row));
    if (first !== undefined) chosen.add(first);
  }
  for (const kind of special) {
    const first = rows.find(kind);
    if (first !== undefined) chosen.add(first);
  }
  for (const row of rows) {
    if (chosen.size >= ROWS_MAX) break;
    if (kept(row)) chosen.add(row);
  }
  return rows.filter((row) => chosen.has(row));
}

const isTransfer = (row: Row): boolean => textOf(row, 'transaction_type') === SF_TRANSFER_TYPE;
const isMemo = (row: Row): boolean => textOf(row, 'memo_code') === 'true';
const isNegative = (row: Row, column: string): boolean =>
  (textOf(row, column) ?? '').startsWith('-');

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const lastYear = ctx.today.slice(0, 4);
  const years = datesWhere(
    'transaction_date',
    `${String(STATE_MONEY_FIRST_YEAR)}-01-01`,
    `${lastYear}-12-31`,
  );

  const metadataNames: readonly [SfDatasetId, (typeof SF_FIXTURE_NAMES)[number]][] = [
    [SF_CF_ID, 'metadata-cf.json'],
    [SF_SUMMARY_ID, 'metadata-summary.json'],
    [SF_FILERS_ID, 'metadata-filers.json'],
  ];
  for (const [datasetId, name] of metadataNames) {
    const metadata = await streamRaw(ctx, SF_METADATA(datasetId));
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
    await write(ctx, out, name, encode({ columns }), metadata, [
      'cut to the fieldName of every entry of columns; every other key of the metadata removed',
    ]);
  }

  const codes = await streamRaw(
    ctx,
    query(SF_CF_ID, {
      $select: 'form_type,entity_code,transaction_type,count(*) AS row_count',
      $where: `${CANDIDATE_WHERE} AND ${CONTRIBUTION_WHERE} AND ${years}`,
      $group: 'form_type,entity_code,transaction_type',
      $order: 'form_type,entity_code,transaction_type',
    }),
  );
  rowsOf(codes);
  await write(ctx, out, 'codes.json', codes.bytes, codes, null);

  const activeWhere = `${CANDIDATE_WHERE} AND ${CONTRIBUTION_WHERE} AND ${years}`;
  const activeParams = (where: string): Record<string, string> => ({
    $select: ACTIVE_SELECT.join(','),
    $where: where,
    $group: ACTIVE_GROUP.join(','),
    $order: ACTIVE_GROUP.join(','),
  });
  const active = parseActiveRows(
    rowsOf(await streamRaw(ctx, query(SF_CF_ID, activeParams(activeWhere)))),
  );
  const committeeParams = (where: string): Record<string, string> => ({
    $select: FILER_SELECT.join(','),
    $where: where,
    $order: 'filer_nid',
  });
  const candidates = `filer_type=${quoted([SF_CANDIDATE_FILER_TYPE])}`;
  const allRows = rowsOf(await streamRaw(ctx, query(SF_FILERS_ID, committeeParams(candidates))));
  const parsed = parseFilerRows(allRows, active);
  const picked = pickFilers(parsed.filers);
  // One active committee whose name names no city office (a party central committee).
  const notCovered = allRows.find((row) => {
    const id = textOf(row, 'filer_nid');
    return (
      id !== null && active.has(id) && /CENTRAL COMMITTEE/iu.test(textOf(row, 'filer_name') ?? '')
    );
  });
  const committees = [
    ...picked.flatMap((filer) => filer.committeeIds),
    ...(notCovered === undefined ? [] : [textOf(notCovered, 'filer_nid') ?? '']),
  ].sort();
  const ids = committeeList(committees);
  const committeeRows = await streamRaw(
    ctx,
    query(SF_FILERS_ID, committeeParams(`${candidates} AND filer_nid in(${ids})`)),
  );
  if (rowsOf(committeeRows).length > ROWS_MAX) {
    throw new CaptureUsageError('the picked filers hold more committees than the fixture holds');
  }
  await write(ctx, out, 'committees.json', committeeRows.bytes, committeeRows, null);
  const activeRows = await streamRaw(
    ctx,
    query(SF_CF_ID, activeParams(`${activeWhere} AND filer_nid in(${ids})`)),
  );
  await write(ctx, out, 'active.json', activeRows.bytes, activeRows, null);

  const covered = committeeList(picked.flatMap((filer) => filer.committeeIds).sort());
  const where = `${CANDIDATE_WHERE} AND filer_nid in(${covered}) AND ${CONTRIBUTION_WHERE} AND ${datesWhere('transaction_date', CAPTURE_FROM, CAPTURE_TO)}`;

  const named = await streamRaw(
    ctx,
    query(SF_CF_ID, {
      $select: ORG_SELECT.join(','),
      $where: `${where} AND ${NAMED_WHERE}`,
      $order: 'filer_nid,filing_id_number,transaction_date,transaction_amount_1',
    }),
  );
  const namedRows = rowsOf(named);
  const namedCut = cut(
    namedRows,
    committees,
    (row) => !isTransfer(row) && !isMemo(row) && !isNegative(row, 'transaction_amount_1'),
    [isTransfer, isMemo, (row) => isNegative(row, 'transaction_amount_1')],
  );
  const replacedNames = new Set<string>();
  const namedOut = namedCut.map((row) => {
    const name = textOf(row, 'transaction_last_name');
    if (name !== null && (looksPersonal(name) || looksLikePersonName(name))) {
      replacedNames.add(name);
      return { ...row, transaction_last_name: FIXTURE_PERSON_SHAPED };
    }
    return row;
  });
  const namedBytes = encode(namedOut);
  assertRedacted(namedBytes, replacedNames);
  await write(ctx, out, 'named.json', namedBytes, named, [
    `cut to ${String(namedOut.length)} of ${String(namedRows.length)} rows: each committee's first contribution, the first transfer, memo entry and returned contribution, then contributions`,
    ...(replacedNames.size === 0
      ? []
      : [
          `redacted: ${String(replacedNames.size)} organisation names with a person's shape or contact details replaced by ${FIXTURE_PERSON_SHAPED}`,
        ]),
  ]);

  const sums = await streamRaw(
    ctx,
    query(SF_CF_ID, {
      $select: SUM_SELECT.join(','),
      $where: `${where} AND ${SUMMED_WHERE}`,
      $group: SUM_GROUP.join(','),
      $order: SUM_GROUP.join(','),
    }),
  );
  const sumRows = rowsOf(sums);
  const sumCut = cut(
    sumRows,
    committees,
    (row) => !isTransfer(row) && !isMemo(row) && textOf(row, 'positive') === 'true',
    [isTransfer, isMemo, (row) => textOf(row, 'positive') === 'false'],
  );
  const originals = new Set<string>();
  const employers = new Map<string, string>();
  const occupations = new Map<string, string>();
  const replaced = (
    value: string | null,
    seen: Map<string, string>,
    base: string,
  ): string | null => {
    if (value === null) return null;
    originals.add(value);
    let fixture = seen.get(value);
    if (fixture === undefined) {
      fixture = `${base} ${String(seen.size + 1)}`;
      seen.set(value, fixture);
    }
    return fixture;
  };
  const sumOut = sumCut.map((row) => {
    const copy: Row = { ...row };
    const employer = replaced(textOf(row, 'transaction_employer'), employers, FIXTURE_EMPLOYER);
    const occupation = replaced(
      textOf(row, 'transaction_occupation'),
      occupations,
      FIXTURE_OCCUPATION,
    );
    if (employer === null) delete copy['transaction_employer'];
    else copy['transaction_employer'] = employer;
    if (occupation === null) delete copy['transaction_occupation'];
    else copy['transaction_occupation'] = occupation;
    return copy;
  });
  const sumBytes = encode(sumOut);
  assertRedacted(sumBytes, originals);
  await write(ctx, out, 'sums.json', sumBytes, sums, [
    `cut to ${String(sumOut.length)} of ${String(sumRows.length)} rows: each committee's first contribution sum, the first transfer, memo and returned sum, then contribution sums`,
    `redacted: every transaction_employer and transaction_occupation replaced by ${FIXTURE_EMPLOYER} <n> and ${FIXTURE_OCCUPATION} <n>, one number per distinct value`,
  ]);

  const summaries = await streamRaw(
    ctx,
    query(SF_SUMMARY_ID, {
      $select: SUMMARY_SELECT.join(','),
      $where: `form_type=${quoted([SF_SUMMARY_FORM])} AND filer_nid in(${covered}) AND ${datesWhere('end_date', CAPTURE_FROM, CAPTURE_TO)}`,
      $order: 'filer_nid,end_date,filing_id_number',
    }),
  );
  const summaryRows = rowsOf(summaries);
  const summaryCut = summaryRows.slice(0, ROWS_MAX);
  await write(
    ctx,
    out,
    'summaries.json',
    summaryCut.length === summaryRows.length ? summaries.bytes : encode(summaryCut),
    summaries,
    summaryCut.length === summaryRows.length
      ? null
      : [`cut to the first ${String(summaryCut.length)} of ${String(summaryRows.length)} rows`],
  );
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

/** No row carries a statement page on a listed host: the datasets' pages and the scope's pages are checked. */
async function checkLinks(ctx: RunContext): Promise<void> {
  print('per-report link: none (the profile links every row to state_site_url)');
  for (const url of [
    'https://data.sf.gov/d/pitq-e56w',
    'https://data.sf.gov/d/9ggq-m8hp',
    'https://sfethics.org/disclosures/campaign-finance-disclosure/campaign-finance-disclosure-data',
    'https://sfethics.org/guidance/committee-filing-schedules',
  ]) {
    print(`${url} ${await headStatus(ctx, url)}`);
  }
}

async function checkSum(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const committees = need(args, 'committees')
    .split(',')
    .filter((id) => id !== '');
  const from = need(args, 'from');
  const to = need(args, 'to');
  for (const date of [from, to]) {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(date)) {
      throw new CaptureUsageError('--from and --to are dates YYYY-MM-DD');
    }
  }
  const ids = committeeList(committees);
  const where = `${CANDIDATE_WHERE} AND filer_nid in(${ids}) AND ${CONTRIBUTION_WHERE} AND ${datesWhere('transaction_date', from, to)}`;
  const kept = rowsOf(
    await streamRaw(
      ctx,
      query(SF_CF_ID, {
        $select: 'sum(transaction_amount_1) AS amount_sum,count(*) AS row_count',
        $where: `${where} AND transaction_amount_1 > 0 AND memo_code=false AND (transaction_type IS NULL OR transaction_type != '${SF_TRANSFER_TYPE}')`,
      }),
    ),
  )[0];
  print(
    `dataset: ${textOf(kept ?? {}, 'amount_sum') ?? '0'} in ${textOf(kept ?? {}, 'row_count') ?? '0'} rows`,
  );
  const adapter = createCaSfethicsAdapter();
  const filers = [];
  for await (const filer of adapter.filers(ctx)) filers.push(filer);
  const wanted = filers.filter((filer) => committees.includes(filer.filerId));
  const window = {
    rule: 'two_year_dated' as const,
    cycle: Number(to.slice(0, 4)),
    from,
    to,
    chamber: null,
    filerIds: wanted.map((filer) => filer.filerId).sort(),
  };
  let total = 0;
  for await (const row of adapter.contributions(ctx, window)) total += row.amountCents;
  let summaries = 0;
  for await (const row of adapter.summaries?.(ctx, window) ?? []) {
    summaries += row.contributionsCents - (row.unitemisedCents ?? 0);
  }
  print(`adapter: ${(total / 100).toFixed(2)} over filers ${window.filerIds.join(',')}`);
  print(`summaries (itemised): ${(summaries / 100).toFixed(2)}`);
  print(`dropped: ${JSON.stringify(adapter.report().rowsDropped)}`);
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError(
      'usage: ca-sfethics-capture.ts <fixtures|check-links|check-sum> ...',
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
export async function runCaSfethicsCapture(argv: readonly string[]): Promise<number> {
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ca-sfethics-capture never uses the pipeline's home");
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
  process.exitCode = await runCaSfethicsCapture(process.argv.slice(2));
}

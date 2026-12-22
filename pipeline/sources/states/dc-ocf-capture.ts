// The `dc-ocf` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/dc-ocf-capture.ts <mode> ...
// Modes: `fixtures --out <dir> [--year <yyyy>]` (the adapter's saved samples), `check-links` (the
// statuses of the dataset's page and the scope's search page) and `check-sum --committee <name>
// --year <yyyy>` (the receipts above zero a committee's table rows hold for that election year, as
// the server sums them). Test and capture code only: no command imports it. Every request goes
// through the pipeline's fetcher (`stream`), with the project's user agent and every rule of the
// crawl policy, and every body stays in memory. The receipts sample is cut and redacted before
// anything is written: every individual's, candidate's and unclassified contributor's name, and
// every organisation name of a person's shape, becomes `Fixture Person`, every employer `Fixture
// Organisation`, and the row ids are numbered from 1; the tool then looks for every value it
// replaced in what it would write and refuses to write when one is left. No address, ward,
// coordinate or employer address column is requested. The tool never uses the pipeline's home
// bucket.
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
  DC_METADATA,
  DC_RESPONSE_MAX_BYTES,
  ROW_ID,
  arcgisQueryUrl,
  dcChamberOf,
  dcCommitteeExcluded,
  dcOcfProfile,
  dcOfficeOf,
  filerQuery,
  nameKey,
  ownReportCandidate,
  parseFilerGroups,
  rowsQuery,
} from './dc-ocf.ts';
import type { DcFiler } from './dc-ocf.ts';

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
/** The election year the fixtures are cut from by default. */
const CAPTURE_YEAR = 2026;
const ROWS_MAX = 20;
const PERSON = 'Fixture Person';
const EMPLOYER = 'Fixture Organisation';

/** The files the fixtures mode writes. */
export const DC_FIXTURE_NAMES = [
  'metadata.json',
  'codes.json',
  'forms.json',
  'filers.json',
  'contributions.json',
] as const;

export class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

function fail(message: string): void {
  process.stderr.write(`dc-ocf-capture: ${message}\n`);
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

type Attributes = Record<string, unknown>;
type Raw = { bytes: Buffer; contentType: string; url: string };
type Answer = Record<string, unknown> & { features?: { attributes: Attributes }[] };

function textOf(row: Attributes, key: string): string | null {
  const value = row[key];
  if (typeof value === 'string')
    return value.trim() === '' ? null : value.replace(/\s+/gu, ' ').trim();
  if (typeof value === 'number') return String(value);
  return null;
}

async function readAll(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > DC_RESPONSE_MAX_BYTES) {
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
  const result = await ctx.fetcher.stream(
    { url, class: 'api', state: 'DC' },
    async (body, meta) => {
      got.contentType = meta.contentType;
      got.bytes = await readAll(body);
      return got.bytes === null ? 'abort' : 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`the request was not answered: ${result.kind}`);
  }
  if (result.status !== 200 || got.bytes === null) {
    throw new CaptureUsageError(`the request failed with status ${String(result.status)}`);
  }
  return { bytes: got.bytes, contentType: got.contentType ?? 'application/json', url };
}

function answerOf(raw: Raw): Answer {
  const json = JSON.parse(raw.bytes.toString('utf8')) as unknown;
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new CaptureUsageError('the answer is not an object');
  }
  const answer = json as Answer;
  if (answer['error'] !== undefined || !Array.isArray(answer.features)) {
    throw new CaptureUsageError('the answer is not a feature set');
  }
  return answer;
}

function rowsOf(answer: Answer): Attributes[] {
  return (answer.features ?? []).map((feature) => feature.attributes);
}

function encode(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** One statistics query of the floor's year to the run's year, counted by `field`. */
function countBy(field: string, lastYear: number): string {
  return arcgisQueryUrl({
    where: `ELECTIONYEAR >= ${String(STATE_MONEY_FIRST_YEAR)} AND ELECTIONYEAR <= ${String(lastYear)}`,
    outStatistics: JSON.stringify([
      { statisticType: 'count', onStatisticField: ROW_ID, outStatisticFieldName: 'row_count' },
    ]),
    groupByFieldsForStatistics: field,
    orderByFields: field,
  });
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function write(
  ctx: RunContext,
  out: string,
  name: (typeof DC_FIXTURE_NAMES)[number],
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

/** The groups the filers sample is cut to: one of each kind the adapter tells apart. */
function pickGroups(groups: readonly Attributes[]): Attributes[] {
  const committee = (row: Attributes): string => textOf(row, 'COMMITTEENAME') ?? '';
  const candidate = (row: Attributes): string | null => textOf(row, 'CANDIDATENAME');
  const campaign = (row: Attributes): boolean =>
    committee(row) !== '' && dcCommitteeExcluded(committee(row)) === null;
  const rowsOfGroup = (row: Attributes): number => {
    const value = Object.entries(row).find(([key]) => key.toUpperCase() === 'ROW_COUNT')?.[1];
    return typeof value === 'number' ? value : 0;
  };
  const kept = new Set<Attributes>();
  // A candidate with two committees in the year, and every committee of that candidate.
  const byCandidate = new Map<string, Attributes[]>();
  for (const row of groups) {
    const name = candidate(row);
    if (name === null || !campaign(row)) continue;
    const list = byCandidate.get(nameKey(name)) ?? [];
    list.push(row);
    byCandidate.set(nameKey(name), list);
  }
  const pair = [...byCandidate.values()]
    .filter(
      (list) =>
        list.length === 2 &&
        list.some((row) => dcOfficeOf(committee(row))?.kind.startsWith('council') === true),
    )
    .sort(
      (a, b) =>
        b.reduce((t, r) => t + rowsOfGroup(r), 0) - a.reduce((t, r) => t + rowsOfGroup(r), 0),
    )[0];
  for (const row of pair ?? []) kept.add(row);
  const firstOf = (test: (row: Attributes) => boolean): void => {
    const found = groups.find((row) => !kept.has(row) && test(row));
    if (found !== undefined) kept.add(found);
  };
  const kind = (row: Attributes): string | null => dcOfficeOf(committee(row))?.kind ?? null;
  firstOf((row) => candidate(row) !== null && campaign(row) && kind(row) === 'council_chair');
  firstOf((row) => candidate(row) !== null && campaign(row) && kind(row) === 'council_ward');
  firstOf((row) => candidate(row) !== null && campaign(row) && kind(row) === 'council');
  firstOf(
    (row) => candidate(row) !== null && campaign(row) && kind(row) === 'state_board_of_education',
  );
  firstOf((row) => candidate(row) !== null && campaign(row) && kind(row) === 'mayor');
  firstOf(
    (row) =>
      candidate(row) !== null && campaign(row) && kind(row) === null && rowsOfGroup(row) > 20,
  );
  firstOf((row) => candidate(row) !== null && !campaign(row));
  firstOf(
    (row) =>
      candidate(row) === null &&
      ownReportCandidate(committee(row)) !== null &&
      rowsOfGroup(row) > 1,
  );
  firstOf((row) => candidate(row) === null && ownReportCandidate(committee(row)) !== null);
  firstOf(
    (row) =>
      candidate(row) === null && ownReportCandidate(committee(row)) === null && campaign(row),
  );
  firstOf((row) => candidate(row) === null && !campaign(row));
  return groups.filter((row) => kept.has(row)).slice(0, ROWS_MAX);
}

/** True for a name that may name a person: its class is not an organisation's or a party's, or its shape is a person's. */
function namesPerson(row: Attributes): boolean {
  const filed = textOf(row, 'CONTRIBUTORTYPE') ?? '';
  const category = Object.hasOwn(dcOcfProfile.classes, filed)
    ? dcOcfProfile.classes[filed]
    : undefined;
  const name = textOf(row, 'CONTRIBUTORNAME');
  if (name === null) return false;
  if (category !== 'organisation' && category !== 'party_caucus') return true;
  return looksPersonal(name) || looksLikePersonName(name) || ownReportCandidate(name) !== null;
}

/** An organisation name's compared form: its words without the usual company endings. */
function organisationKey(name: string): string {
  return nameKey(name)
    .split(' ')
    .filter(
      (word) =>
        !['INC', 'LLC', 'CORP', 'CO', 'THE', 'CORPORATION', 'COMPANY', 'LTD'].includes(word),
    )
    .join(' ');
}

/**
 * The receipts the sample is cut to, at most ROWS_MAX in row id order: one organisation under two
 * spellings where the read holds one, then the first row of each kind the adapter tells apart
 * (an individual's per committee, the candidate's own, an in-kind receipt, a zero, a returned
 * contribution, a party's, an unclassified one), then further individuals' rows.
 */
function cutReceipts(rows: readonly Attributes[], committees: readonly string[]): Attributes[] {
  const kept = new Set<Attributes>();
  const orgs = new Map<string, Attributes[]>();
  for (const row of rows) {
    const name = textOf(row, 'CONTRIBUTORNAME');
    if (name === null || namesPerson(row)) continue;
    const list = orgs.get(organisationKey(name)) ?? [];
    if (!list.some((seen) => textOf(seen, 'CONTRIBUTORNAME') === name)) list.push(row);
    orgs.set(organisationKey(name), list);
  }
  const twoSpellings = [...orgs.values()].find((list) => list.length >= 2);
  for (const row of twoSpellings?.slice(0, 2) ?? []) kept.add(row);
  const firstOf = (test: (row: Attributes) => boolean): void => {
    const found = rows.find((row) => !kept.has(row) && test(row));
    if (found !== undefined) kept.add(found);
  };
  const type = (row: Attributes): string => textOf(row, 'CONTRIBUTORTYPE') ?? '';
  const amount = (row: Attributes): number =>
    typeof row['AMOUNT'] === 'number' ? row['AMOUNT'] : Number.NaN;
  for (const committee of committees) {
    firstOf(
      (row) =>
        textOf(row, 'COMMITTEENAME') === committee && type(row) === 'Individual' && amount(row) > 0,
    );
  }
  if (twoSpellings === undefined) firstOf((row) => !namesPerson(row) && amount(row) > 0);
  firstOf((row) => type(row) === 'Candidate');
  firstOf((row) => textOf(row, 'CONTRIBUTIONTYPE') === 'InKind');
  firstOf((row) => amount(row) === 0);
  firstOf((row) => amount(row) < 0);
  firstOf((row) => dcOcfProfile.classes[type(row)] === 'party_caucus');
  firstOf((row) => dcOcfProfile.classes[type(row)] === 'unclassified' || type(row) === '');
  firstOf((row) => type(row) === 'Individual' && (textOf(row, 'EMPLOYER') ?? '') !== '');
  for (const row of rows) {
    if (kept.size >= ROWS_MAX) break;
    if (type(row) === 'Individual' && amount(row) > 0) kept.add(row);
  }
  return rows.filter((row) => kept.has(row)).slice(0, ROWS_MAX);
}

/** The cut rows with every person's name and every employer replaced, and row ids from 1. */
function redact(rows: readonly Attributes[]): { rows: Attributes[]; replaced: Set<string> } {
  const replaced = new Set<string>();
  const out = rows.map((row, i) => {
    const copy: Attributes = { ...row, [ROW_ID]: i + 1 };
    const name = textOf(row, 'CONTRIBUTORNAME');
    if (name !== null && namesPerson(row)) {
      replaced.add(name);
      copy['CONTRIBUTORNAME'] = PERSON;
    }
    const employer = textOf(row, 'EMPLOYER');
    if (employer !== null) {
      replaced.add(employer);
      copy['EMPLOYER'] = EMPLOYER;
    }
    return copy;
  });
  return { rows: out, replaced };
}

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const lastYear = Number(ctx.today.slice(0, 4));
  const yearText = args.flags.get('year') ?? String(CAPTURE_YEAR);
  if (!/^[0-9]{4}$/u.test(yearText)) {
    throw new CaptureUsageError('--year is a year of four digits');
  }
  const year = Number(yearText);

  const metadata = await streamRaw(ctx, DC_METADATA);
  const json = JSON.parse(metadata.bytes.toString('utf8')) as { fields?: unknown };
  const fields = (Array.isArray(json.fields) ? json.fields : [])
    .map((field: unknown) =>
      typeof field === 'object' && field !== null ? (field as Record<string, unknown>) : null,
    )
    .filter((field): field is Record<string, unknown> => field !== null)
    .map((field) => ({ name: field['name'], type: field['type'] }));
  if (fields.length === 0) {
    throw new CaptureUsageError('the metadata names no field');
  }
  await write(ctx, out, 'metadata.json', encode({ fields }), metadata, [
    'cut to the name and type of every entry of fields; every other key of the metadata removed',
  ]);

  const codes = await streamRaw(ctx, countBy('CONTRIBUTORTYPE', lastYear));
  answerOf(codes);
  await write(ctx, out, 'codes.json', codes.bytes, codes, null);
  const forms = await streamRaw(ctx, countBy('CONTRIBUTIONTYPE', lastYear));
  answerOf(forms);
  await write(ctx, out, 'forms.json', forms.bytes, forms, null);

  const filersRaw = await streamRaw(ctx, filerQuery(year, 'any'));
  const filersAnswer = answerOf(filersRaw);
  const groups = rowsOf(filersAnswer);
  const picked = pickGroups(groups);
  const cutFilers = {
    ...filersAnswer,
    features: picked.map((attributes) => ({ attributes })),
  };
  await write(ctx, out, 'filers.json', encode(cutFilers), filersRaw, [
    `cut to ${String(picked.length)} of ${String(groups.length)} groups: one of each kind of committee the adapter tells apart`,
  ]);

  const filers: DcFiler[] = parseFilerGroups(picked, lastYear).filers;
  // Two Council campaigns: the candidate's with two committees, and one with a single committee.
  const council = filers.filter((filer) => dcChamberOf(filer.officeText) === 'senate');
  const two = council
    .filter((filer) => filer.committees.length >= 2)
    .slice(0, 1)
    .concat(council.filter((filer) => filer.committees.length === 1).slice(0, 1));
  const committees = [
    ...new Set(two.flatMap((filer) => filer.committees.map((c) => c.committee))),
  ].sort();
  if (committees.length === 0) {
    throw new CaptureUsageError('no campaign of the year to cut receipts from');
  }
  const receiptsRaw = await streamRaw(ctx, rowsQuery(year, committees, 0));
  const receiptsAnswer = answerOf(receiptsRaw);
  const receipts = rowsOf(receiptsAnswer);
  const cut = cutReceipts(receipts, committees);
  const redacted = redact(cut);
  const body = encode({
    ...receiptsAnswer,
    exceededTransferLimit: false,
    features: redacted.rows.map((attributes) => ({ attributes })),
  });
  // The committee's and candidate's names are public filings; every other value written is
  // searched for each value replaced.
  const written = redacted.rows
    .flatMap((row) =>
      Object.entries(row)
        .filter(([key]) => key !== 'COMMITTEENAME' && key !== 'CANDIDATENAME')
        .map(([, value]) => (typeof value === 'string' ? value : '')),
    )
    .join('\n');
  for (const value of redacted.replaced) {
    if (value !== PERSON && value !== EMPLOYER && written.includes(value)) {
      throw new CaptureUsageError('a replaced value is still in the sample; nothing written');
    }
  }
  await write(ctx, out, 'contributions.json', body, receiptsRaw, [
    `cut to ${String(redacted.rows.length)} of ${String(receipts.length)} rows of two campaigns: one of each kind of receipt, then individuals' rows`,
    "redacted: every individual's, candidate's and unclassified contributor's name, and each organisation name of a person's shape, to Fixture Person",
    'redacted: every employer to Fixture Organisation',
    'redacted: OBJECTID renumbered from 1 in row order; exceededTransferLimit set to false',
  ]);
  print(`filers ${two.map((filer) => filer.filerId).join(',')}`);
}

// ---------------------------------------------------------------------------------------------
// check-links and check-sum

async function headStatus(ctx: RunContext, url: string): Promise<string> {
  const result = await ctx.fetcher.stream({ url, class: 'adapter', state: 'DC' }, () =>
    Promise.resolve('abort' as const),
  );
  if (result.kind === 'streamed') return String(result.status);
  if (result.kind === 'error')
    return result.status === null ? result.reason : String(result.status);
  if (result.kind === 'challenge') return `challenge ${String(result.status)}`;
  return result.kind === 'disallowed' ? `disallowed ${result.reason}` : result.kind;
}

/** The table carries no report id: the dataset's page and the scope's search page are the links checked. */
async function checkLinks(ctx: RunContext): Promise<void> {
  print('per-report link: none (the profile links every row to state_site_url)');
  for (const url of [
    'https://opendata.dc.gov/datasets/84d0702e81954f918551c2f7c4355382',
    'https://efiling.ocf.dc.gov/ContributionExpenditure',
  ]) {
    print(`${url} ${await headStatus(ctx, url)}`);
  }
}

async function checkSum(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const committee = need(args, 'committee');
  const yearText = need(args, 'year');
  if (!/^[0-9]{4}$/u.test(yearText)) {
    throw new CaptureUsageError('--year is a year of four digits');
  }
  const where = `ELECTIONYEAR = ${yearText} AND COMMITTEENAME = '${committee.replace(/'/gu, "''")}'`;
  const sums = rowsOf(
    answerOf(
      await streamRaw(
        ctx,
        arcgisQueryUrl({
          where: `${where} AND AMOUNT > 0`,
          outStatistics: JSON.stringify([
            {
              statisticType: 'sum',
              onStatisticField: 'AMOUNT',
              outStatisticFieldName: 'amount_sum',
            },
            {
              statisticType: 'count',
              onStatisticField: ROW_ID,
              outStatisticFieldName: 'row_count',
            },
          ]),
        }),
      ),
    ),
  )[0];
  const entries = Object.entries(sums ?? {}).map(
    ([key, value]) => `${key.toLowerCase()} ${String(value)}`,
  );
  print(`receipts above zero: ${entries.join(', ')}`);
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError('usage: dc-ocf-capture.ts <fixtures|check-links|check-sum> ...');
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
export async function runDcOcfCapture(argv: readonly string[]): Promise<number> {
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("dc-ocf-capture never uses the pipeline's home");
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
  process.exitCode = await runDcOcfCapture(process.argv.slice(2));
}

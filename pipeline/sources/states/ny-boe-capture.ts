// The `ny-boe` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ny-boe-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples), `statewide --out <dir>` (one
// statewide campaign's saved samples beside them, and the candidates' office texts),
// `check-links` (the statuses of the two datasets' pages, the state's only stable links) and
// `check-sum --spelling "<s>" --filers
// <id,id> --year <yyyy>` (one organisation's filed dollars and rows in the two-year period ending
// that year). Test and capture code only: no command imports it. Every request goes through the
// pipeline's fetcher (`stream`), with the project's user agent and every rule of the crawl policy.
// A full-row response is redacted in memory and only the redacted copy is written; unredacted
// bytes never reach the disk. The tool never uses the pipeline's home bucket.
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, rmSync } from 'node:fs';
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
import { filerNameVariants } from '../../money/state/join.ts';
import { windowDates } from '../../money/state/scope.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  ACTIVITY_SELECT,
  FILER_SELECT,
  NY_BOE_CF,
  NY_BOE_CF_FILERS,
  NY_BOE_METADATA,
  NY_CANDIDATE_COMMITTEE_TYPES,
  NY_CONTRIBUTION_SCHEDULES,
  NY_NOT_CONTRIBUTION,
  NY_FLOOR_DATE,
  NY_INDIVIDUAL_WHERE,
  NY_ORGANISATION_WHERE,
  nyBoeProfile,
  nyClassOf,
  NY_RESPONSE_MAX_BYTES,
  NY_STATEWIDE_OFFICE_TEXTS,
  ORG_SELECT,
  REPORT_GROUP,
  REPORT_SELECT,
  buildSoqlUrl,
  windowWhere,
} from './ny-boe.ts';
import type { NyDatasetId } from './ny-boe.ts';

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';

/** The individuals' sums as the capture saves them: per filer, report and class only, with no name, ZIP code, employer or occupation. */
const CAPTURE_SUM_GROUP = [
  'filer_id',
  'election_year',
  'filing_abbrev',
  'r_amend',
  'filing_sched_abbrev',
  'cntrbr_type_desc',
] as const;
const CAPTURE_SUM_SELECT = [
  ...CAPTURE_SUM_GROUP,
  'sum(org_amt) AS amount_sum',
  'count(filer_id) AS row_count',
  'max(sched_date) AS last_date',
] as const;
const CAPTURE_CYCLE = 2024;
const CANDIDATE_TRIES = 40;
const ROWS_MAX = 20;
const FULL_MAX = 12;
const FETCH_ROWS = 50_000;
const FILER_ID = /^[0-9]{1,9}$/u;

/** The words that mark a name as an organisation's; a row whose name holds none is never kept by name. */
export const ORGANISATION_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'LLC',
  'LLP',
  'PLLC',
  'PAC',
  'ASSN',
  'ASSOCIATION',
  'COMMITTEE',
  'UNION',
  'COUNCIL',
  'CORP',
  'CORPORATION',
  'COMPANY',
  'FUND',
  'PARTY',
  'CAUCUS',
  'FOUNDATION',
  'CLUB',
  'LEAGUE',
  'SOCIETY',
  'BANK',
  'LOCAL',
  'FEDERATION',
  'GROUP',
]);

/** The legal-form words dropped when two spellings of one organisation are compared. */
const FORM_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'INCORPORATED',
  'LLC',
  'LLP',
  'PLLC',
  'CORP',
  'CORPORATION',
  'CO',
  'COMPANY',
  'THE',
  'OF',
  'AND',
  'PAC',
  'ASSN',
  'ASSOCIATION',
]);

/** The fixture files `fixtures` writes, each with its sidecar. */
export const NY_FIXTURE_NAMES = [
  'metadata-cf.json',
  'metadata-filers.json',
  'codes.json',
  'filers.json',
  'activity.json',
  'reports.json',
  'contributions-org.json',
  'contributions-full.json',
  'individual-sums.json',
] as const;

/** The fixture files `statewide` writes beside them, each with its sidecar. */
export const NY_STATEWIDE_FIXTURE_NAMES = [
  'statewide-codes.json',
  'statewide-filers.json',
  'statewide-activity.json',
  'statewide-reports.json',
  'statewide-contributions-org.json',
  'statewide-individual-sums.json',
] as const;

/** A command line the tool cannot run, or a capture it refuses to write. */
export class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

function fail(message: string): void {
  process.stderr.write(`${message}\n`);
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

type Row = Record<string, unknown>;

function upperTokens(value: string): string[] {
  return value
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

/** True when a name holds one of the organisation words as a whole token. */
export function hasOrganisationWord(name: unknown): boolean {
  return typeof name === 'string' && upperTokens(name).some((t) => ORGANISATION_WORDS.has(t));
}

function textOf(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/gu, "''")}'`).join(',');
}

function filerList(ids: readonly string[]): string {
  for (const id of ids) {
    if (!FILER_ID.test(id)) {
      throw new CaptureUsageError('a filer id is 1 to 9 digits');
    }
  }
  return ids.join(',');
}

// ---------------------------------------------------------------------------------------------
// Fetching

type Raw = { bytes: Buffer; contentType: string; url: string };

async function readAll(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > NY_RESPONSE_MAX_BYTES) {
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

// ---------------------------------------------------------------------------------------------
// Redaction

/** The transaction id columns: each value becomes FIXTURE-<n>, the same value always the same n. */
const TRANSACTION_COLUMNS: ReadonlySet<string> = new Set(['trans_number', 'filing_trans_id']);
/** The name columns of a filed entity. */
const NAME_COLUMNS: ReadonlySet<string> = new Set([
  'flng_ent_name',
  'flng_ent_first_name',
  'flng_ent_middle_name',
  'flng_ent_last_name',
]);
/** Every other column a contributor or payee can be found by: replaced by a fixture value. */
const CONTACT_COLUMNS: ReadonlySet<string> = new Set([
  'flng_ent_add1',
  'flng_ent_city',
  'flng_ent_state',
  'flng_ent_zip',
  'flng_ent_country',
  'employer',
  'emp_occupation',
  'emp_addr_addr1',
  'emp_addr_city',
  'emp_addr_state',
  'emp_addr_zip',
  'emp_country',
  'ie_cntrbr_occ',
  'ie_cntrbr_emp',
  'trans_explntn',
  'loan_other_desc',
  'pay_number',
]);

function contactFixture(column: string): string {
  if (column.endsWith('_add1') || column.endsWith('_addr1')) return '123 Fixture St';
  if (column.endsWith('_city')) return 'Testville';
  if (column.endsWith('_state')) return 'ZZ';
  if (column.endsWith('_zip')) return '00000';
  return 'Fixture';
}

function personFixture(column: string): string {
  if (column === 'flng_ent_name') return 'Fixture Person';
  if (column === 'flng_ent_last_name') return 'Person';
  return 'Fixture';
}

type Redaction = { rows: Row[]; replaced: Set<string>; ids: Set<string> };

/** Whether the profile reads a full row by name: an organisation's class, by its filed code. */
type IsOrganisation = (row: Row) => boolean;

function redactRows(rows: readonly Row[], isOrganisation: IsOrganisation): Redaction {
  const replaced = new Set<string>();
  const ids = new Set<string>();
  const seen = new Map<string, string>();
  const out = rows.map((row) => {
    const next: Row = {};
    const organisation = isOrganisation(row);
    for (const [column, value] of Object.entries(row)) {
      if (TRANSACTION_COLUMNS.has(column)) {
        const key = `${column}|${String(value)}`;
        let fixture = seen.get(key);
        if (fixture === undefined) {
          fixture = `FIXTURE-${String(seen.size + 1)}`;
          seen.set(key, fixture);
        }
        next[column] = fixture;
        ids.add(column);
        continue;
      }
      if (NAME_COLUMNS.has(column)) {
        if (organisation && column === 'flng_ent_name') {
          next[column] = hasOrganisationWord(value) ? value : 'Fixture Organisation';
          if (!hasOrganisationWord(value)) replaced.add(column);
          continue;
        }
        next[column] = organisation ? 'Fixture' : personFixture(column);
        replaced.add(column);
        continue;
      }
      if (CONTACT_COLUMNS.has(column)) {
        next[column] = contactFixture(column);
        replaced.add(column);
        continue;
      }
      next[column] = value;
    }
    return next;
  });
  return { rows: out, replaced, ids };
}

/** Columns grouped by their common head: `flng_ent_{add1,city}`. */
function columnGroups(columns: ReadonlySet<string>): string {
  return [...columns].sort().join(', ');
}

/**
 * The redaction's transformation entries: one beginning `redacted: ` that names every replaced
 * column, continued in entries beginning `and ` when it is longer than 200 characters.
 */
function redactedLines(redaction: Redaction): string[] {
  const words = `redacted: ${columnGroups(redaction.replaced)} replaced by fixture values`.split(
    ' ',
  );
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line === '' ? word : `${line} ${word}`;
    if (next.length > 200) {
      lines.push(line);
      line = `and ${word}`;
    } else {
      line = next;
    }
  }
  lines.push(line);
  return lines;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** The original values a written file still holds, each as a whole word. */
function remaining(output: string, values: ReadonlySet<string>): string[] {
  const text = output.toUpperCase();
  const hits: string[] = [];
  for (const value of values) {
    const pattern = new RegExp(
      `(?<![A-Z0-9])${escapeRegExp(value.toUpperCase())}(?![A-Z0-9])`,
      'u',
    );
    if (pattern.test(text)) hits.push(value);
  }
  return hits;
}

/**
 * Every original value the capture held that must not be written: each token of an individual's
 * name, and every contact, employer, occupation and transaction value of the response.
 */
function originalValues(rows: readonly Row[], isOrganisation: IsOrganisation): Set<string> {
  const values = new Set<string>();
  for (const row of rows) {
    const organisation = isOrganisation(row);
    for (const [column, value] of Object.entries(row)) {
      if (typeof value !== 'string' || value.trim() === '') continue;
      if (NAME_COLUMNS.has(column) && !organisation) {
        for (const token of upperTokens(value)) if (token.length >= 3) values.add(token);
      }
      if (
        (CONTACT_COLUMNS.has(column) || TRANSACTION_COLUMNS.has(column)) &&
        value.trim().length >= 4 &&
        !/^(Y|N|NY|USA|NONE|N\/A)$/iu.test(value.trim())
      ) {
        values.add(value.trim());
      }
    }
  }
  return values;
}

/**
 * Redacts the chosen rows and scans the result for every original value the response held; a
 * value still present (a contributor's name that is also the candidate's, say) drops that row and
 * the pick is made again, and a hit no row explains writes nothing.
 */
function redactWithRetry(input: {
  name: string;
  rows: readonly Row[];
  pick: (rows: readonly Row[]) => Row[];
  isOrganisation: IsOrganisation;
}): { bytes: Buffer; redaction: Redaction; kept: number } {
  const skipped = new Set<Row>();
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const chosen = input.pick(input.rows.filter((row) => !skipped.has(row)));
    const values = originalValues(chosen, input.isOrganisation);
    const redaction = redactRows(chosen, input.isOrganisation);
    const bytes = encode(redaction.rows);
    const hits = new Set(remaining(bytes.toString('utf8'), values));
    if (hits.size === 0) {
      return { bytes, redaction, kept: chosen.length };
    }
    const offenders = chosen.filter((row) =>
      [...originalValues([row], input.isOrganisation)].some((value) => hits.has(value)),
    );
    if (offenders.length === 0) break;
    for (const row of offenders) skipped.add(row);
  }
  throw new CaptureUsageError(`${input.name}: an original value remains; nothing written`);
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

type Written = { name: string };

async function write(
  ctx: RunContext,
  out: string,
  name: (typeof NY_FIXTURE_NAMES)[number] | (typeof NY_STATEWIDE_FIXTURE_NAMES)[number],
  bytes: Buffer,
  raw: Raw,
  transformations: string[] | null,
): Promise<Written> {
  await writeFixture(join(out, name), bytes, {
    url: raw.url,
    fetchedAt: ctx.now.toISOString(),
    contentType: raw.contentType,
    ...(transformations === null ? {} : { originalSha256: sha256Hex(raw.bytes), transformations }),
  });
  return { name };
}

async function captureMetadata(
  ctx: RunContext,
  out: string,
  datasetId: NyDatasetId,
  name: 'metadata-cf.json' | 'metadata-filers.json',
): Promise<Written> {
  const raw = await streamRaw(ctx, NY_BOE_METADATA(datasetId));
  const json = JSON.parse(raw.bytes.toString('utf8')) as { columns?: unknown };
  const columns = (Array.isArray(json.columns) ? json.columns : [])
    .map((column: unknown) =>
      typeof column === 'object' && column !== null
        ? (column as Record<string, unknown>)['fieldName']
        : undefined,
    )
    .filter((field): field is string => typeof field === 'string');
  if (columns.length === 0) {
    throw new CaptureUsageError(`${datasetId}: the metadata names no column`);
  }
  return write(ctx, out, name, encode({ columns }), raw, [
    'cut to the fieldName of every entry of columns; every other key of the metadata removed',
  ]);
}

function cf(params: Record<string, string>): string {
  return buildSoqlUrl(NY_BOE_CF, params);
}

function filersQuery(params: Record<string, string>): string {
  return buildSoqlUrl(NY_BOE_CF_FILERS, params);
}

const CONTRIBUTIONS = `filing_sched_abbrev in(${quoted(NY_CONTRIBUTION_SCHEDULES)})`;
const COMMITTEES = `filer_type_desc='State' AND compliance_type_desc='COMMITTEE' AND committee_type_desc in(${quoted(NY_CANDIDATE_COMMITTEE_TYPES)})`;

/** The draft-like key two spellings of one organisation share: upper-case words, legal forms dropped. */
function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

/** At most ROWS_MAX organisational rows: one organisation under two spellings first, then the rest. */
function pickOrgRows(rows: readonly Row[]): { kept: Row[]; pair: boolean } {
  const candidates = rows.filter((row) => hasOrganisationWord(row['flng_ent_name']));
  const chosen = new Set<Row>();
  const families = new Map<string, Map<string, Row[]>>();
  for (const row of candidates) {
    const name = textOf(row, 'flng_ent_name') ?? '';
    const family = spellingFamily(name);
    if (family === '') continue;
    const spellings = families.get(family) ?? new Map<string, Row[]>();
    const spelling = name.toUpperCase().replace(/\s+/gu, ' ');
    spellings.set(spelling, [...(spellings.get(spelling) ?? []), row]);
    families.set(family, spellings);
  }
  const pair = [...families.values()]
    .filter((spellings) => spellings.size >= 2)
    .sort((a, b) => [...b.values()].flat().length - [...a.values()].flat().length)[0];
  if (pair !== undefined) {
    for (const list of [...pair.values()].slice(0, 3)) {
      for (const row of list.slice(0, 2)) chosen.add(row);
    }
  }
  const schedules = new Set<string>();
  for (const row of candidates) {
    const schedule = textOf(row, 'filing_sched_abbrev') ?? '';
    if (!schedules.has(schedule) && chosen.size < ROWS_MAX) {
      schedules.add(schedule);
      chosen.add(row);
    }
  }
  for (const row of candidates) {
    if (chosen.size >= ROWS_MAX) break;
    chosen.add(row);
  }
  return { kept: rows.filter((row) => chosen.has(row)), pair: pair !== undefined };
}

type Campaign = { candidate: Row; committees: string[]; rows: number };

/**
 * A candidate's campaign in the period: the state candidate committees whose names hold its given
 * and family names and that filed contributions in the period, with their row count; null when
 * none did.
 */
async function campaignOf(
  ctx: RunContext,
  candidate: Row,
  dates: string,
): Promise<Campaign | null> {
  const variant = filerNameVariants(textOf(candidate, 'filer_name') ?? '', 'first_last')[0];
  const first = variant?.first?.toUpperCase() ?? null;
  const last = variant?.last?.toUpperCase() ?? null;
  if (first === null || last === null || !/^[A-Z]{3,}$/u.test(last)) return null;
  const committees = rowsOf(
    await streamRaw(
      ctx,
      filersQuery({
        $select: FILER_SELECT.join(','),
        $where: `${COMMITTEES} AND upper(filer_name) like '%${last}%'`,
        $order: 'filer_id',
        $limit: '50',
      }),
    ),
  ).filter((row) => {
    const tokens = new Set(upperTokens(textOf(row, 'filer_name') ?? ''));
    return tokens.has(first) && tokens.has(last);
  });
  const ids = committees
    .map((row) => textOf(row, 'filer_id'))
    .filter((id): id is string => id !== null && FILER_ID.test(id));
  if (ids.length === 0) return null;
  const active = rowsOf(
    await streamRaw(
      ctx,
      cf({
        $select: ACTIVITY_SELECT.join(','),
        $where: `filer_id in(${filerList(ids)}) AND ${CONTRIBUTIONS} AND ${dates}`,
        $group: 'filer_id',
        $order: 'filer_id',
      }),
    ),
  );
  const rows = active.reduce((sum, row) => sum + Number(textOf(row, 'row_count') ?? '0'), 0);
  const filers = active
    .map((row) => textOf(row, 'filer_id'))
    .filter((id): id is string => id !== null);
  return filers.length === 0 ? null : { candidate, committees: filers, rows };
}

/**
 * Two legislative campaigns of the capture period: an active Senate or Assembly candidate's own
 * record, and the state candidate committees whose names hold its given and family names and that
 * filed contributions in the period. Candidates are tried spread over the list; for each chamber
 * the one whose committees filed the most rows is kept.
 */
async function pickCampaigns(ctx: RunContext, dates: string): Promise<Campaign[]> {
  const candidates = rowsOf(
    await streamRaw(
      ctx,
      filersQuery({
        $select: FILER_SELECT.join(','),
        $where: `filer_type_desc='State' AND compliance_type_desc='CANDIDATE' AND office_desc in('State Senator','Member of Assembly') AND filer_status='ACTIVE'`,
        $order: 'filer_id',
        $limit: '2000',
      }),
    ),
  );
  const step = Math.max(1, Math.floor(candidates.length / CANDIDATE_TRIES));
  const best = new Map<string, Campaign>();
  for (let at = 0; at < candidates.length; at += step) {
    const candidate = candidates[at];
    if (candidate === undefined) break;
    const office = textOf(candidate, 'office_desc') ?? '';
    const campaign = await campaignOf(ctx, candidate, dates);
    if (campaign !== null && campaign.rows > (best.get(office)?.rows ?? 0)) {
      best.set(office, campaign);
    }
  }
  const found = [...best.values()].sort((a, b) => b.rows - a.rows).slice(0, 2);
  if (found.length < 2) {
    throw new CaptureUsageError(
      'two legislative campaigns with an active committee were not found',
    );
  }
  return found;
}

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const written: Written[] = [];
  const window = windowDates('two_year_dated', CAPTURE_CYCLE, null, null);
  const dates = windowWhere(window);

  // Metadata, cut to the column names.
  written.push(await captureMetadata(ctx, out, 'e9ss-239a', 'metadata-cf.json'));
  written.push(await captureMetadata(ctx, out, '7x2g-h32p', 'metadata-filers.json'));

  // The two campaigns, and the filer list's rows for them, unchanged.
  const campaigns = await pickCampaigns(ctx, dates);
  const committees = [...new Set(campaigns.flatMap((c) => c.committees))].sort();
  const candidateIds = campaigns
    .map((c) => textOf(c.candidate, 'filer_id'))
    .filter((id): id is string => id !== null);
  const filerIds = [...new Set([...candidateIds, ...committees])].sort();
  const filers = await streamRaw(
    ctx,
    filersQuery({
      $select: FILER_SELECT.join(','),
      $where: `filer_id in(${quoted(filerIds)})`,
      $order: 'filer_id',
    }),
  );
  written.push(await write(ctx, out, 'filers.json', filers.bytes, filers, null));

  // The activity counts of those filers since the floor, unchanged.
  const activity = await streamRaw(
    ctx,
    cf({
      $select: ACTIVITY_SELECT.join(','),
      $where: `filer_id in(${filerList(filerIds)}) AND ${CONTRIBUTIONS} AND sched_date >= '${NY_FLOOR_DATE}T00:00:00.000'`,
      $group: 'filer_id',
      $order: 'filer_id',
    }),
  );
  written.push(await write(ctx, out, 'activity.json', activity.bytes, activity, null));

  // The classes of every active state candidate committee's contributions since the floor, as counts.
  const codesIds = rowsOf(
    await streamRaw(
      ctx,
      filersQuery({
        $select: 'filer_id',
        $where: `${COMMITTEES} AND filer_status='ACTIVE'`,
        $order: 'filer_id',
        $limit: '250',
      }),
    ),
  )
    .map((row) => textOf(row, 'filer_id'))
    .filter((id): id is string => id !== null && FILER_ID.test(id));
  const codes = await streamRaw(
    ctx,
    cf({
      $select: 'filing_sched_abbrev,cntrbr_type_desc,count(filer_id) AS row_count',
      $where: `filer_id in(${filerList(codesIds)}) AND ${CONTRIBUTIONS} AND sched_date >= '${NY_FLOOR_DATE}T00:00:00.000'`,
      $group: 'filing_sched_abbrev,cntrbr_type_desc',
      $order: 'filing_sched_abbrev,cntrbr_type_desc',
    }),
  );
  written.push(await write(ctx, out, 'codes.json', codes.bytes, codes, null));

  // The per-report counts of the committees' receipts in the period.
  const ids = filerList(committees);
  const reports = await streamRaw(
    ctx,
    cf({
      $select: REPORT_SELECT.join(','),
      $where: `filer_id in(${ids}) AND filing_sched_abbrev in(${quoted([...NY_CONTRIBUTION_SCHEDULES, ...Object.keys(NY_NOT_CONTRIBUTION)])}) AND ${dates}`,
      $group: REPORT_GROUP.join(','),
      $order: REPORT_GROUP.join(','),
    }),
  );
  const reportRows = rowsOf(reports);
  const keptReports = reportRows.slice(0, ROWS_MAX);
  written.push(
    keptReports.length === reportRows.length
      ? await write(ctx, out, 'reports.json', reports.bytes, reports, null)
      : await write(ctx, out, 'reports.json', encode(keptReports), reports, [
          `cut to the first ${String(keptReports.length)} of ${String(reportRows.length)} rows in the query's order`,
        ]),
  );

  // Named organisational rows of the committees, cut.
  const org = await streamRaw(
    ctx,
    cf({
      $select: ORG_SELECT.join(','),
      $where: `filer_id in(${ids}) AND ${CONTRIBUTIONS} AND ${dates} AND ${NY_ORGANISATION_WHERE}`,
      $order: ':id',
      $limit: String(FETCH_ROWS),
    }),
  );
  const orgRows = rowsOf(org);
  const picked = pickOrgRows(orgRows);
  if (!picked.pair) fail('contributions-org.json: no organisation under two spellings');
  written.push(
    await write(ctx, out, 'contributions-org.json', encode(picked.kept), org, [
      `cut to ${String(picked.kept.length)} of ${String(orgRows.length)} rows: filers ${committees.join(' and ')}, ${window.from} to ${window.to}, flng_ent_name holding an organisation word`,
    ]),
  );

  // Every column of one committee's contribution rows, cut and redacted.
  const first = campaigns[0]?.committees[0] ?? '';
  const full = await streamRaw(
    ctx,
    cf({
      $select: '*',
      $where: `filer_id=${filerList([first])} AND ${CONTRIBUTIONS} AND ${dates}`,
      $order: ':id',
      $limit: '2000',
    }),
  );
  // A row is read by name only when the profile's class of its filed code is an organisation's.
  const isOrganisation: IsOrganisation = (row) => {
    const category =
      nyBoeProfile.classes[
        nyClassOf(textOf(row, 'filing_sched_abbrev') ?? '', textOf(row, 'cntrbr_type_desc'))
      ];
    return category === 'organisation' || category === 'party_caucus';
  };
  const fullOut = redactWithRetry({
    name: 'contributions-full.json',
    rows: rowsOf(full),
    isOrganisation,
    pick: (rows) => {
      const people = rows.filter((row) => !isOrganisation(row)).slice(0, FULL_MAX / 2);
      const kept = new Set([
        ...people,
        ...rows.filter(isOrganisation).slice(0, FULL_MAX - people.length),
      ]);
      return rows.filter((row) => kept.has(row));
    },
  });
  written.push(
    await write(ctx, out, 'contributions-full.json', fullOut.bytes, full, [
      `cut to ${String(fullOut.kept)} contribution rows of filer ${first}, ${window.from} to ${window.to}: the first individual and organisation rows in the query's order`,
      `${[...fullOut.redaction.ids].sort().join(' and ')} replaced by FIXTURE-<n>`,
      ...redactedLines(fullOut.redaction),
      "an individual's name became Fixture Person; an organisation name without an organisation word became Fixture Organisation",
    ]),
  );

  // The individuals' sums of the committees per report and class, with no name.
  const sums = await streamRaw(
    ctx,
    cf({
      $select: CAPTURE_SUM_SELECT.join(','),
      $where: `filer_id in(${ids}) AND ${CONTRIBUTIONS} AND ${dates} AND ${NY_INDIVIDUAL_WHERE}`,
      $group: CAPTURE_SUM_GROUP.join(','),
      $order: CAPTURE_SUM_GROUP.join(','),
      $limit: String(FETCH_ROWS),
    }),
  );
  const sumRows = rowsOf(sums);
  const keptSums = sumRows.slice(0, ROWS_MAX);
  written.push(
    keptSums.length === sumRows.length
      ? await write(ctx, out, 'individual-sums.json', sums.bytes, sums, null)
      : await write(ctx, out, 'individual-sums.json', encode(keptSums), sums, [
          `cut to the first ${String(keptSums.length)} of ${String(sumRows.length)} rows in the query's order`,
        ]),
  );

  // A made-up file the capture replaces is deleted, so no fixture is kept under both names.
  for (const { name } of written) {
    const madeUp = join(out, `zz-${name}`);
    if (existsSync(madeUp)) {
      rmSync(madeUp);
    }
  }
  print(`written ${String(written.length)}; filers ${filerIds.join(',')}`);
}

// ---------------------------------------------------------------------------------------------
// The statewide mode

/**
 * One statewide campaign's saved samples, written beside the fixtures mode's: the office texts of
 * every state candidate's own record (counts), the candidate's own record and its committees'
 * filer list rows, their activity since the floor, the committees' per-report counts, named
 * organisational rows and individuals' sums in the period. The campaign is the active statewide
 * candidate, of those tried spread over the list, whose committees filed the most rows.
 */
async function captureStatewide(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const written: Written[] = [];
  const window = windowDates('two_year_dated', CAPTURE_CYCLE, null, null);
  const dates = windowWhere(window);

  const codes = await streamRaw(
    ctx,
    filersQuery({
      $select: 'office_desc,count(filer_id) AS row_count',
      $where: `filer_type_desc='State' AND compliance_type_desc='CANDIDATE'`,
      $group: 'office_desc',
      $order: 'office_desc',
    }),
  );
  written.push(await write(ctx, out, 'statewide-codes.json', codes.bytes, codes, null));

  const candidates = rowsOf(
    await streamRaw(
      ctx,
      filersQuery({
        $select: FILER_SELECT.join(','),
        $where: `filer_type_desc='State' AND compliance_type_desc='CANDIDATE' AND office_desc in(${quoted(Object.keys(NY_STATEWIDE_OFFICE_TEXTS))}) AND filer_status='ACTIVE'`,
        $order: 'filer_id',
        $limit: '2000',
      }),
    ),
  );
  const step = Math.max(1, Math.floor(candidates.length / CANDIDATE_TRIES));
  let best: Campaign | null = null;
  for (let at = 0; at < candidates.length; at += step) {
    const candidate = candidates[at];
    if (candidate === undefined) break;
    const campaign = await campaignOf(ctx, candidate, dates);
    if (campaign !== null && campaign.rows > (best?.rows ?? 0)) best = campaign;
  }
  if (best === null) {
    throw new CaptureUsageError('no statewide campaign with an active committee was found');
  }
  const committees = [...best.committees].sort();
  const candidateId = textOf(best.candidate, 'filer_id') ?? '';
  const filerIds = [...new Set([candidateId, ...committees])].filter((id) => id !== '').sort();

  const filers = await streamRaw(
    ctx,
    filersQuery({
      $select: FILER_SELECT.join(','),
      $where: `filer_id in(${quoted(filerIds)})`,
      $order: 'filer_id',
    }),
  );
  written.push(await write(ctx, out, 'statewide-filers.json', filers.bytes, filers, null));

  const activity = await streamRaw(
    ctx,
    cf({
      $select: ACTIVITY_SELECT.join(','),
      $where: `filer_id in(${filerList(filerIds)}) AND ${CONTRIBUTIONS} AND sched_date >= '${NY_FLOOR_DATE}T00:00:00.000'`,
      $group: 'filer_id',
      $order: 'filer_id',
    }),
  );
  written.push(await write(ctx, out, 'statewide-activity.json', activity.bytes, activity, null));

  const ids = filerList(committees);
  const reports = await streamRaw(
    ctx,
    cf({
      $select: REPORT_SELECT.join(','),
      $where: `filer_id in(${ids}) AND filing_sched_abbrev in(${quoted([...NY_CONTRIBUTION_SCHEDULES, ...Object.keys(NY_NOT_CONTRIBUTION)])}) AND ${dates}`,
      $group: REPORT_GROUP.join(','),
      $order: REPORT_GROUP.join(','),
    }),
  );
  const reportRows = rowsOf(reports);
  const keptReports = reportRows.slice(0, ROWS_MAX);
  written.push(
    keptReports.length === reportRows.length
      ? await write(ctx, out, 'statewide-reports.json', reports.bytes, reports, null)
      : await write(ctx, out, 'statewide-reports.json', encode(keptReports), reports, [
          `cut to the first ${String(keptReports.length)} of ${String(reportRows.length)} rows in the query's order`,
        ]),
  );

  const org = await streamRaw(
    ctx,
    cf({
      $select: ORG_SELECT.join(','),
      $where: `filer_id in(${ids}) AND ${CONTRIBUTIONS} AND ${dates} AND ${NY_ORGANISATION_WHERE}`,
      $order: ':id',
      $limit: String(FETCH_ROWS),
    }),
  );
  const orgRows = rowsOf(org);
  const picked = pickOrgRows(orgRows);
  written.push(
    await write(ctx, out, 'statewide-contributions-org.json', encode(picked.kept), org, [
      `cut to ${String(picked.kept.length)} of ${String(orgRows.length)} rows: statewide filers ${committees.join(' and ')}, ${window.from} to ${window.to}, flng_ent_name holding an organisation word`,
    ]),
  );

  const sums = await streamRaw(
    ctx,
    cf({
      $select: CAPTURE_SUM_SELECT.join(','),
      $where: `filer_id in(${ids}) AND ${CONTRIBUTIONS} AND ${dates} AND ${NY_INDIVIDUAL_WHERE}`,
      $group: CAPTURE_SUM_GROUP.join(','),
      $order: CAPTURE_SUM_GROUP.join(','),
      $limit: String(FETCH_ROWS),
    }),
  );
  const sumRows = rowsOf(sums);
  const keptSums = sumRows.slice(0, ROWS_MAX);
  written.push(
    keptSums.length === sumRows.length
      ? await write(ctx, out, 'statewide-individual-sums.json', sums.bytes, sums, null)
      : await write(ctx, out, 'statewide-individual-sums.json', encode(keptSums), sums, [
          `cut to the first ${String(keptSums.length)} of ${String(sumRows.length)} rows in the query's order`,
        ]),
  );
  print(`written ${String(written.length)}; statewide filers ${filerIds.join(',')}`);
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

/** The Board publishes no per-report page outside its challenged host: the datasets' pages are the links checked. */
async function checkLinks(ctx: RunContext): Promise<void> {
  print('per-report link: none (the profile links every row to state_site_url)');
  for (const datasetId of ['e9ss-239a', '7x2g-h32p'] as const) {
    const url = `https://data.ny.gov/d/${datasetId}`;
    print(`dataset ${datasetId} ${url} ${await headStatus(ctx, url)}`);
  }
}

async function checkSum(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const spelling = need(args, 'spelling');
  const filers = need(args, 'filers')
    .split(',')
    .filter((id) => id !== '');
  const yearText = need(args, 'year');
  if (!/^[0-9]{4}$/u.test(yearText) || Number(yearText) % 2 !== 0) {
    throw new CaptureUsageError('--year is an even year of four digits');
  }
  const window = windowDates('two_year_dated', Number(yearText), null, null);
  const raw = await streamRaw(
    ctx,
    cf({
      $select: 'sum(org_amt) AS amount_sum,count(filer_id) AS row_count',
      $where: `filer_id in(${filerList(filers)}) AND ${CONTRIBUTIONS} AND ${windowWhere(window)} AND ${NY_ORGANISATION_WHERE} AND flng_ent_name=${quoted([spelling])}`,
    }),
  );
  const row = rowsOf(raw)[0] ?? {};
  print(`${textOf(row, 'amount_sum') ?? '0'} ${textOf(row, 'row_count') ?? '0'}`);
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError(
      'usage: ny-boe-capture.ts <fixtures|statewide|check-links|check-sum> ...',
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
  statewide: captureStatewide,
  'check-links': checkLinks,
  'check-sum': checkSum,
};

/** Runs one mode; 2 on a usage error, a refused capture, or when the bucket is the pipeline's home. */
export async function runNyBoeCapture(argv: readonly string[]): Promise<number> {
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ny-boe-capture never uses the pipeline's home");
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
  process.exitCode = await runNyBoeCapture(process.argv.slice(2));
}

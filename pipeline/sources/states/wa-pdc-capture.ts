// The `wa-pdc` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/wa-pdc-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples), `expenditure-fixtures --out <dir>
// --committees <id,id> --year <yyyy>` (the expenditure and campaign summary samples),
// `check-links [--reports <n,n,n>]` (the two report link forms' statuses) and `check-sum
// --spelling "<s>" --committees <id,id> --year <yyyy>` (one organisation's filed dollars and
// rows). Test and capture code only: no
// command imports it. Every request goes through the pipeline's fetcher (`stream`), with the
// project's user agent and every rule of the crawl policy. A full-row response is redacted in
// memory and only the redacted copy is written; unredacted bytes never reach the disk. The tool
// never uses the pipeline's home bucket.
// `fixtures --only statewide` writes the statewide files alone. `local-fixtures --out <dir>` writes
// the local campaigns' samples, `local-jurisdictions --year <yyyy> --out <dir>` one year's local
// offices and jurisdictions for the hand check of the jurisdiction names, and `check-local-filers`
// sends the adapter's local filer queries and prints each group's rows and time.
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
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  EXPENDITURE_SELECT,
  FILER_SELECT,
  IE_SELECT,
  ORG_SELECT,
  SUMMARY_SELECT,
  WA_PDC_CONTRIBUTIONS,
  WA_PDC_EXPENDITURES,
  WA_PDC_IE,
  WA_PDC_METADATA,
  WA_NOT_ITEMISED_LABEL,
  WA_LOCAL_FILER_OFFICE_GROUPS,
  WA_LOCAL_OFFICES,
  WA_PDC_SUMMARY,
  WA_POSITION_COLUMN,
  WA_RESPONSE_MAX_BYTES,
  WA_STATEWIDE_OFFICES,
  buildSoqlUrl,
  localFilerGroup,
  localFilerSelect,
  waFilerWhere,
  waLocalFilerWhere,
  waLocalOfficeOf,
  waPdcReportUrl,
  waPositionSeat,
} from './wa-pdc.ts';
import type { WaDatasetId } from './wa-pdc.ts';

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';

/**
 * The individuals' server sums as the capture saves them: per committee and class only, with no
 * name or ZIP code (the adapter's own query groups by contributor and hashes in memory, so its
 * reply is never saved).
 */
const CAPTURE_SUM_SELECT = [
  'committee_id',
  'code',
  'contributor_category',
  'sum(amount) AS amount_sum',
  'count(id) AS row_count',
  'max(receipt_date) AS last_date',
  'max(report_number) AS last_report',
] as const;
const CAPTURE_YEAR = 2024;
const CAPTURE_DISTRICTS = ['09', '20'] as const;
const FILERS_MAX = 20;
const ORG_MAX = 20;
const FULL_MAX = 12;
const IE_MAX = 20;
const IE_FULL_MAX = 5;
const FETCH_ROWS = 50_000;
const COMMITTEE_ID = /^[0-9]{1,12}$/u;
const REPORT_NUMBER = /^[0-9]{1,12}$/u;

/** The words that mark a name as an organisation's; a row whose name holds none is never kept by name. */
export const ORGANISATION_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'LLC',
  'LLP',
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
  'TRIBE',
  'NATION',
  'GROUP',
  'FOUNDATION',
  'CLUB',
  'LEAGUE',
  'SOCIETY',
  'BANK',
  'CREDIT',
]);

/** The legal-form words dropped when two spellings of one organisation are compared. */
const FORM_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'INCORPORATED',
  'LLC',
  'LLP',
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
export const WA_FIXTURE_NAMES = [
  'metadata-contributions.json',
  'metadata-ie.json',
  'codes.json',
  'filers.json',
  'contributions-org.json',
  'contributions-full.json',
  'individual-sums.json',
  'ie.json',
  'ie-full.json',
  'offices.json',
  'ie-offices.json',
  'statewide-filers.json',
] as const;

/** The statewide campaign the fixture keeps: every candidate committee of one office and year. */
const STATEWIDE_CAPTURE = { office: 'GOVERNOR', year: 2024 } as const;
const OFFICES_MAX = 1000;

/** The fixture files `expenditure-fixtures` writes, each with its sidecar. */
export const WA_EXPENDITURE_FIXTURE_NAMES = [
  'metadata-expenditures.json',
  'metadata-summary.json',
  'expenditure-codes.json',
  'expenditures.json',
  'expenditures-full.json',
  'summary.json',
] as const;

/** The fixture files `local-fixtures` writes, each with its sidecar. */
export const WA_LOCAL_FIXTURE_NAMES = [
  'local-offices.json',
  'local-filers.json',
  'local-mini.json',
  'local-mini-filers.json',
] as const;

type FixtureName =
  | (typeof WA_FIXTURE_NAMES)[number]
  | (typeof WA_EXPENDITURE_FIXTURE_NAMES)[number]
  | (typeof WA_LOCAL_FIXTURE_NAMES)[number];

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

// ---------------------------------------------------------------------------------------------
// Fetching

type Raw = { bytes: Buffer; contentType: string; url: string };

async function readAll(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > WA_RESPONSE_MAX_BYTES) {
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

function committeeList(ids: readonly string[]): string {
  for (const id of ids) {
    if (!COMMITTEE_ID.test(id)) {
      throw new CaptureUsageError('a committee id is 1 to 12 digits');
    }
  }
  return ids.map((id) => `'${id}'`).join(',');
}

// ---------------------------------------------------------------------------------------------
// Redaction

/** Replaces each id with FIXTURE-<n>, the same id always by the same n, in row order. */
function replaceIds(rows: readonly Row[]): Row[] {
  const seen = new Map<string, string>();
  return rows.map((row) => {
    const id = textOf(row, 'id') ?? '';
    let fixture = seen.get(id);
    if (fixture === undefined) {
      fixture = `FIXTURE-${String(seen.size + 1)}`;
      seen.set(id, fixture);
    }
    return { ...row, id: fixture };
  });
}

/** The fixture value of a contact or address column, by its suffix; null removes the column. */
function fixtureValue(column: string): string | null {
  if (column.endsWith('_location') || column.includes('_location.') || column === 'row_checksum') {
    return null;
  }
  if (column.endsWith('_address')) return '123 Fixture St';
  if (column.endsWith('_city')) return 'Testville';
  if (column.endsWith('_state')) return 'ZZ';
  if (column.endsWith('_zip') || column.endsWith('_zipcode')) return '00000';
  if (column.endsWith('_email')) return 'fixture@example.test';
  if (column.endsWith('_phone')) return '555-0100';
  return 'Fixture';
}

type Redaction = { rows: Row[]; replaced: Set<string>; removed: Set<string> };
type Choice = 'keep' | 'fixture' | 'person' | 'organisation';

function redactRows(rows: readonly Row[], decide: (column: string, row: Row) => Choice): Redaction {
  const replaced = new Set<string>();
  const removed = new Set<string>();
  const out = rows.map((row) => {
    const next: Row = {};
    for (const [column, value] of Object.entries(row)) {
      const choice = decide(column, row);
      if (choice === 'keep') {
        next[column] = value;
        continue;
      }
      if (choice === 'person' || choice === 'organisation') {
        next[column] = choice === 'person' ? 'Fixture Person' : 'Fixture Organisation';
        replaced.add(column);
        continue;
      }
      const fixture = fixtureValue(column);
      if (fixture === null) {
        removed.add(column);
      } else {
        next[column] = fixture;
        replaced.add(column);
      }
    }
    return next;
  });
  return { rows: out, replaced, removed };
}

/** Columns grouped by their first word: `contributor_{address,city}`. */
function columnGroups(columns: ReadonlySet<string>): string {
  const groups = new Map<string, string[]>();
  for (const column of [...columns].sort()) {
    const at = column.indexOf('_');
    const head = at < 0 ? column : column.slice(0, at);
    const tail = at < 0 ? '' : column.slice(at + 1);
    groups.set(head, [...(groups.get(head) ?? []), tail]);
  }
  return [...groups.entries()]
    .map(([head, tails]) =>
      tails.length === 1 && tails[0] === ''
        ? head
        : tails.length === 1
          ? `${head}_${tails[0] ?? ''}`
          : `${head}_{${tails.join(',')}}`,
    )
    .join(', ');
}

/**
 * The redaction's transformation entries: one beginning `redacted: ` that names every replaced
 * and removed column, continued in entries beginning `and ` when it is longer than 200 characters.
 */
function redactedLines(redaction: Redaction): string[] {
  const parts = [
    `${columnGroups(redaction.replaced)} replaced by fixture values`,
    ...(redaction.removed.size === 0 ? [] : [`${columnGroups(redaction.removed)} removed`]),
  ];
  const words = `redacted: ${parts.join('; ')}`.split(' ');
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
  if (lines.some((entry) => entry.length > 200)) {
    throw new CaptureUsageError('a redaction note word is longer than 200 characters');
  }
  return lines;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * The original values a written file still holds: every token (two or more letters or digits) of
 * an individual's name, and every address, phone and email value, each as a whole word.
 */
function remaining(
  output: string,
  tokens: ReadonlySet<string>,
  values: ReadonlySet<string>,
): string[] {
  const text = output.toUpperCase();
  const words = new Set(upperTokens(text));
  const hits = [...tokens].filter((token) => words.has(token));
  for (const value of values) {
    const pattern = new RegExp(
      `(?<![A-Z0-9])${escapeRegExp(value.toUpperCase())}(?![A-Z0-9])`,
      'u',
    );
    if (pattern.test(text)) {
      hits.push(value);
    }
  }
  return hits;
}

function nameTokens(value: string | null): string[] {
  return value === null ? [] : upperTokens(value).filter((token) => token.length >= 2);
}

/** Every address, ZIP code, phone and email value of a response, as held in memory. */
function contactValues(rows: readonly Row[]): Set<string> {
  const values = new Set<string>();
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      if (
        typeof value === 'string' &&
        value.trim() !== '' &&
        /_(address|zip|zipcode|phone|email)$/u.test(column)
      ) {
        values.add(value.trim());
      }
    }
  }
  return values;
}

/**
 * Picks rows, redacts them and scans the result. A row whose own individual name token is still
 * in the file (the candidate's name, an organisation's) is left out and the pick made again; a
 * contact value still in the file, or a hit no row explains, writes nothing.
 */
function redactWithRetry(input: {
  name: string;
  rows: readonly Row[];
  pick: (rows: readonly Row[]) => Row[];
  decide: (column: string, row: Row) => Choice;
  tokensOf: (row: Row) => string[];
}): { bytes: Buffer; redaction: Redaction; kept: number } {
  const values = contactValues(input.rows);
  const skipped = new Set<Row>();
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const chosen = input.pick(input.rows.filter((row) => !skipped.has(row)));
    const tokens = new Set(chosen.flatMap((row) => input.tokensOf(row)));
    const redaction = redactRows(replaceIds(chosen), input.decide);
    const bytes = encode(redaction.rows);
    const hits = new Set(remaining(bytes.toString('utf8'), tokens, values));
    if (hits.size === 0) {
      return { bytes, redaction, kept: chosen.length };
    }
    const offenders = chosen.filter((row) => input.tokensOf(row).some((t) => hits.has(t)));
    if (offenders.length === 0) {
      break;
    }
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
  name: FixtureName,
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
  datasetId: WaDatasetId,
  name:
    | 'metadata-contributions.json'
    | 'metadata-ie.json'
    | 'metadata-expenditures.json'
    | 'metadata-summary.json',
): Promise<Written> {
  const raw = await streamRaw(ctx, WA_PDC_METADATA(datasetId));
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

function contributionsQuery(params: Record<string, string>): string {
  return buildSoqlUrl(WA_PDC_CONTRIBUTIONS, params);
}

/** The draft-like key two spellings of one organisation share: upper-case words, legal forms dropped. */
function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

function pickOrgRows(
  rows: readonly Row[],
  inKind: ReadonlySet<string>,
): { kept: Row[]; missing: string[] } {
  const candidates = rows.filter((row) => hasOrganisationWord(row['contributor_name']));
  const chosen = new Set<Row>();
  const missing: string[] = [];
  const families = new Map<string, Map<string, Row[]>>();
  for (const row of candidates) {
    const name = textOf(row, 'contributor_name') ?? '';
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
  if (pair === undefined) {
    missing.push('two spellings of one organisation');
  } else {
    for (const list of [...pair.values()].slice(0, 3)) {
      for (const row of list.slice(0, 2)) chosen.add(row);
    }
  }
  const negative = candidates.find((row) => (textOf(row, 'amount') ?? '').startsWith('-'));
  if (negative === undefined) missing.push('a negative correction');
  else chosen.add(negative);
  const kind = candidates.find((row) => inKind.has(textOf(row, 'id') ?? ''));
  if (kind === undefined) missing.push('an in-kind row');
  else chosen.add(kind);
  for (const row of candidates) {
    if (chosen.size >= ORG_MAX) break;
    chosen.add(row);
  }
  return { kept: rows.filter((row) => chosen.has(row)), missing };
}

/**
 * The two committees of the capture year in filers.json: first the one with an in-kind
 * organisational row and the most rows, then the one with the most rows of the rest.
 */
async function captureCommittees(ctx: RunContext, groups: readonly Row[]): Promise<string[]> {
  const rowsOfCommittee = new Map<string, number>();
  for (const row of groups) {
    const id = textOf(row, 'committee_id');
    if (id !== null && COMMITTEE_ID.test(id)) {
      rowsOfCommittee.set(
        id,
        (rowsOfCommittee.get(id) ?? 0) + Number(textOf(row, 'row_count') ?? 0),
      );
    }
  }
  const byRows = [...rowsOfCommittee.keys()].sort(
    (a, b) => (rowsOfCommittee.get(b) ?? 0) - (rowsOfCommittee.get(a) ?? 0) || (a < b ? -1 : 1),
  );
  if (byRows.length < 2) {
    throw new CaptureUsageError(
      `filers.json holds fewer than two ${String(CAPTURE_YEAR)} campaigns`,
    );
  }
  const inKind = rowsOf(
    await streamRaw(
      ctx,
      contributionsQuery({
        $select: 'committee_id,count(id) AS row_count',
        $where: `election_year=${String(CAPTURE_YEAR)} AND committee_id in(${committeeList(byRows)}) AND contributor_category='Organization' AND cash_or_in_kind='In-kind'`,
        $group: 'committee_id',
      }),
    ),
  ).map((row) => textOf(row, 'committee_id'));
  const first = byRows.find((id) => inKind.includes(id)) ?? byRows[0] ?? '';
  const second = byRows.find((id) => id !== first) ?? '';
  return [first, second];
}

const IE_WANTED: readonly (readonly [string, string])[] = [
  ['for_or_against', 'For'],
  ['for_or_against', 'Against'],
  ['report_type', 'Independent Expenditure'],
  ['report_type', 'Independent Expenditure Ad'],
  ['report_type', 'Electioneering Communication'],
];

/** Rows whose sponsor holds an organisation word, both positions and every report type first. */
function pickIeRows(rows: readonly Row[], max: number): { kept: Row[]; missing: string[] } {
  const candidates = rows.filter((row) => hasOrganisationWord(row['sponsor_name']));
  const chosen = new Set<Row>();
  const missing: string[] = [];
  for (const [column, value] of IE_WANTED) {
    const have = [...chosen].some((row) => textOf(row, column) === value);
    const row = have
      ? undefined
      : candidates.find((candidate) => textOf(candidate, column) === value);
    if (!have && row === undefined) missing.push(`${column} ${value}`);
    else if (row !== undefined && chosen.size < max) chosen.add(row);
  }
  for (const row of candidates) {
    if (chosen.size >= max) break;
    chosen.add(row);
  }
  return { kept: rows.filter((row) => chosen.has(row)), missing };
}

/**
 * The candidates for the one more campaign of ie.json: the capture year's legislative campaigns
 * other than the two, by the number of report types and positions they hold, then by rows.
 */
async function extraCampaigns(ctx: RunContext, committees: readonly string[]): Promise<string[]> {
  const rows = rowsOf(
    await streamRaw(
      ctx,
      buildSoqlUrl(WA_PDC_IE, {
        $select: 'candidate_committee_id,report_type,for_or_against,count(id) AS row_count',
        $where: `election_year=${String(CAPTURE_YEAR)} AND candidate_office_type='Legislative' AND candidate_committee_id IS NOT NULL`,
        $group: 'candidate_committee_id,report_type,for_or_against',
        $order: 'candidate_committee_id',
        $limit: '5000',
      }),
    ),
  );
  const combos = new Map<string, { kinds: number; rows: number }>();
  for (const row of rows) {
    const id = textOf(row, 'candidate_committee_id');
    if (id === null || !COMMITTEE_ID.test(id) || committees.includes(id)) continue;
    const known = combos.get(id) ?? { kinds: 0, rows: 0 };
    combos.set(id, {
      kinds: known.kinds + 1,
      rows: known.rows + Number(textOf(row, 'row_count') ?? 0),
    });
  }
  return [...combos.entries()]
    .sort(([a, x], [b, y]) => y.kinds - x.kinds || y.rows - x.rows || (a < b ? -1 : 1))
    .slice(0, 5)
    .map(([id]) => id);
}

/**
 * The statewide files, each unchanged: the `office` values of candidates' rows since the floor with
 * their row counts, the spending dataset's office types and offices, and the filer query's groups
 * of one statewide office and year.
 */
async function captureStatewide(ctx: RunContext, out: string): Promise<Written[]> {
  const fromYear = String(STATE_MONEY_FIRST_YEAR);
  const offices = await streamRaw(
    ctx,
    contributionsQuery({
      $select: 'office,count(id) AS row_count',
      $where: `type='Candidate' AND election_year >= ${fromYear}`,
      $group: 'office',
      $order: 'office',
      $limit: String(OFFICES_MAX),
    }),
  );
  const ieOffices = await streamRaw(
    ctx,
    buildSoqlUrl(WA_PDC_IE, {
      $select: 'candidate_office_type,candidate_office,count(id) AS row_count',
      $where: `election_year >= ${fromYear}`,
      $group: 'candidate_office_type,candidate_office',
      $order: 'candidate_office_type,candidate_office',
      $limit: String(OFFICES_MAX),
    }),
  );
  if (!Object.hasOwn(WA_STATEWIDE_OFFICES, STATEWIDE_CAPTURE.office)) {
    throw new CaptureUsageError(
      `${STATEWIDE_CAPTURE.office} is not a statewide office of the adapter`,
    );
  }
  const statewide = await streamRaw(
    ctx,
    contributionsQuery({
      $select: FILER_SELECT.join(','),
      $where: `${waFilerWhere()} AND office='${STATEWIDE_CAPTURE.office}' AND election_year=${String(STATEWIDE_CAPTURE.year)}`,
      $group: 'committee_id,filer_id,filer_name,office,legislative_district,election_year',
      $order: 'committee_id,filer_name',
      $limit: String(FILERS_MAX),
    }),
  );
  if (rowsOf(statewide).length === 0) {
    throw new CaptureUsageError('statewide-filers.json: the statewide campaign lists no filer');
  }
  return [
    await write(ctx, out, 'offices.json', offices.bytes, offices, null),
    await write(ctx, out, 'ie-offices.json', ieOffices.bytes, ieOffices, null),
    await write(ctx, out, 'statewide-filers.json', statewide.bytes, statewide, null),
  ];
}

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  const only = args.flags.get('only') ?? null;
  if (only !== null && only !== 'statewide') {
    throw new CaptureUsageError('--only names statewide or is left out');
  }
  await mkdir(out, { recursive: true });
  if (only !== null) {
    const statewide = await captureStatewide(ctx, out);
    print(`written ${String(statewide.length)}`);
    return;
  }
  const written: Written[] = [];
  const year = String(CAPTURE_YEAR);

  // Metadata, cut to the column names.
  written.push(await captureMetadata(ctx, out, 'kv7h-kjye', 'metadata-contributions.json'));
  written.push(await captureMetadata(ctx, out, '67cp-h962', 'metadata-ie.json'));

  // The grouped codes of the capture year, unchanged.
  const codes = await streamRaw(
    ctx,
    contributionsQuery({
      $select: 'code,contributor_category,count(id) AS row_count',
      $where: `election_year=${year}`,
      $group: 'code,contributor_category',
      $order: 'code,contributor_category',
    }),
  );
  written.push(await write(ctx, out, 'codes.json', codes.bytes, codes, null));

  // The filers of two districts, unchanged.
  const fromYear = STATE_MONEY_FIRST_YEAR;
  const filers = await streamRaw(
    ctx,
    contributionsQuery({
      $select: FILER_SELECT.join(','),
      $where: `type='Candidate' AND office in('STATE REPRESENTATIVE','STATE SENATOR') AND election_year >= ${String(fromYear)} AND legislative_district in(${CAPTURE_DISTRICTS.map((d) => `'${d}'`).join(',')})`,
      $group: 'committee_id,filer_id,filer_name,office,legislative_district,election_year',
      $order: 'committee_id,filer_name',
      $limit: String(FILERS_MAX),
    }),
  );
  written.push(await write(ctx, out, 'filers.json', filers.bytes, filers, null));
  const groups = rowsOf(filers).filter((row) => textOf(row, 'election_year') === year);
  const committees = await captureCommittees(ctx, groups);
  const ids = committeeList(committees);
  const pdcFilerIds = [
    ...new Set(
      groups
        .filter((row) => committees.includes(textOf(row, 'committee_id') ?? ''))
        .map((row) => textOf(row, 'filer_id'))
        .filter((id): id is string => id !== null),
    ),
  ];

  // Named organisational rows of the two committees, cut.
  const orgWhere = `election_year=${year} AND committee_id in(${ids}) AND contributor_category='Organization'`;
  const org = await streamRaw(
    ctx,
    contributionsQuery({
      $select: ORG_SELECT.join(','),
      $where: orgWhere,
      $order: 'id',
      $limit: String(FETCH_ROWS),
      $offset: '0',
    }),
  );
  const inKindIds = rowsOf(
    await streamRaw(
      ctx,
      contributionsQuery({
        $select: 'id',
        $where: `${orgWhere} AND cash_or_in_kind='In-kind'`,
        $order: 'id',
        $limit: '1000',
      }),
    ),
  ).map((row) => textOf(row, 'id') ?? '');
  const orgRows = rowsOf(org);
  const picked = pickOrgRows(orgRows, new Set(inKindIds));
  for (const lack of picked.missing) fail(`contributions-org.json: no ${lack} among the rows`);
  written.push(
    await write(ctx, out, 'contributions-org.json', encode(replaceIds(picked.kept)), org, [
      `cut to ${String(picked.kept.length)} of ${String(orgRows.length)} rows: committees ${committees.join(' and ')}, election year ${year}, contributor_name holding an organisation word`,
      'ids replaced by FIXTURE-<n>',
    ]),
  );

  // Every column of one committee's rows, cut and redacted.
  const full = await streamRaw(
    ctx,
    contributionsQuery({
      $select: '*',
      $where: `election_year=${year} AND committee_id='${committees[0] ?? ''}'`,
      $order: 'id',
      $limit: '2000',
    }),
  );
  const isIndividual = (row: Row): boolean =>
    textOf(row, 'contributor_category') !== 'Organization';
  const fullOut = redactWithRetry({
    name: 'contributions-full.json',
    rows: rowsOf(full),
    pick: (rows) => {
      const people = rows.filter(isIndividual).slice(0, FULL_MAX / 2);
      const kept = new Set([
        ...people,
        ...rows.filter((row) => !isIndividual(row)).slice(0, FULL_MAX - people.length),
      ]);
      return rows.filter((row) => kept.has(row));
    },
    decide: (column, row) => {
      if (column === 'contributor_name') {
        if (isIndividual(row)) return 'person';
        return hasOrganisationWord(row[column]) ? 'keep' : 'organisation';
      }
      if (column === 'contributor_category' || column === 'id') return 'keep';
      return column.startsWith('contributor_') ||
        column === 'description' ||
        column === 'memo' ||
        column === 'row_checksum'
        ? 'fixture'
        : 'keep';
    },
    tokensOf: (row) => (isIndividual(row) ? nameTokens(textOf(row, 'contributor_name')) : []),
  });
  written.push(
    await write(ctx, out, 'contributions-full.json', fullOut.bytes, full, [
      `cut to ${String(fullOut.kept)} rows of committee ${committees[0] ?? ''}, election year ${year}: the first individual and organisation rows by id`,
      'ids replaced by FIXTURE-<n>',
      ...redactedLines(fullOut.redaction),
      'an individual contributor_name became Fixture Person; an organisation name without an organisation word became Fixture Organisation',
    ]),
  );

  // The individuals' server sums of the two committees, unchanged.
  const sums = await streamRaw(
    ctx,
    contributionsQuery({
      $select: CAPTURE_SUM_SELECT.join(','),
      $where: `election_year=${year} AND committee_id in(${ids}) AND (contributor_category='Individual' OR contributor_category IS NULL)`,
      $group: 'committee_id,code,contributor_category',
      $order: 'committee_id,code',
      $limit: String(FETCH_ROWS),
      $offset: '0',
    }),
  );
  written.push(await write(ctx, out, 'individual-sums.json', sums.bytes, sums, null));

  // Spending on the two campaigns and one more: the first candidate whose rows hold both
  // positions and every report type under organisational sponsors.
  const ieWhereFor = (extra: string): string =>
    `election_year=${year} AND candidate_office_type='Legislative' AND (candidate_committee_id in(${committeeList([...committees, extra])})` +
    (pdcFilerIds.length === 0
      ? ')'
      : ` OR candidate_filer_id in(${pdcFilerIds.map((id) => `'${id.replace(/'/gu, "''")}'`).join(',')}))`);
  let ie: { raw: Raw; rows: Row[]; kept: Row[]; extra: string; where: string } | null = null;
  for (const extra of await extraCampaigns(ctx, committees)) {
    const where = ieWhereFor(extra);
    const raw = await streamRaw(
      ctx,
      buildSoqlUrl(WA_PDC_IE, {
        $select: IE_SELECT.join(','),
        $where: where,
        $order: 'id',
        $limit: String(FETCH_ROWS),
        $offset: '0',
      }),
    );
    const rows = rowsOf(raw);
    const pickedIe = pickIeRows(rows, IE_MAX);
    if (pickedIe.missing.length === 0) {
      ie = { raw, rows, kept: pickedIe.kept, extra, where };
      break;
    }
  }
  if (ie === null) {
    throw new CaptureUsageError('ie.json: no campaign gives both positions and every report type');
  }
  const ieCommittees = [...committees, ie.extra];
  written.push(
    await write(ctx, out, 'ie.json', encode(replaceIds(ie.kept)), ie.raw, [
      `cut to ${String(ie.kept.length)} of ${String(ie.rows.length)} rows: campaigns ${ieCommittees.join(', ')}, election year ${year}, sponsor_name holding an organisation word`,
      'ids replaced by FIXTURE-<n>',
    ]),
  );

  // Every column of a few spending rows, redacted.
  const ieFull = await streamRaw(
    ctx,
    buildSoqlUrl(WA_PDC_IE, { $select: '*', $where: ie.where, $order: 'id', $limit: '2000' }),
  );
  const personColumn = (column: string): boolean =>
    /^(vendor|funders?)_/u.test(column) && /name$/u.test(column);
  const ieFullOut = redactWithRetry({
    name: 'ie-full.json',
    rows: rowsOf(ieFull),
    pick: (rows) => pickIeRows(rows, IE_FULL_MAX).kept,
    decide: (column, row) => {
      if (column === 'id') return 'keep';
      if (column === 'sponsor_name') {
        return hasOrganisationWord(row[column]) ? 'keep' : 'organisation';
      }
      if (personColumn(column)) return 'person';
      if (/^sponsor_(address|city|state|zip|email|phone|location)$/u.test(column)) return 'fixture';
      if (/^vendor_(address|city|state|zip|zipcode|location)$/u.test(column)) return 'fixture';
      if (/^funders?_/u.test(column)) return 'fixture';
      return 'keep';
    },
    tokensOf: (row) =>
      Object.entries(row).flatMap(([column, value]) =>
        personColumn(column) && typeof value === 'string'
          ? nameTokens(value).filter((token) => !ORGANISATION_WORDS.has(token))
          : [],
      ),
  });
  written.push(
    await write(ctx, out, 'ie-full.json', ieFullOut.bytes, ieFull, [
      `cut to ${String(ieFullOut.kept)} rows of the ie.json campaigns whose sponsor_name holds an organisation word`,
      'ids replaced by FIXTURE-<n>',
      ...redactedLines(ieFullOut.redaction),
      'vendor and funder names became Fixture Person; a sponsor_name without an organisation word became Fixture Organisation',
    ]),
  );

  // The statewide files.
  written.push(...(await captureStatewide(ctx, out)));

  // A made-up file the capture replaces is deleted, so no fixture is kept under both names.
  for (const { name } of written) {
    const madeUp = join(out, `zz-${name}`);
    if (existsSync(madeUp)) {
      rmSync(madeUp);
    }
  }
  print(`written ${String(written.length)}`);
}

// ---------------------------------------------------------------------------------------------
// The expenditure-fixtures mode

const EXPENDITURES_MAX = 20;
const EXPENDITURES_FULL_MAX = 8;

/**
 * Rows of every kind the adapter's cases need first (a negative correction, an in-kind row, an
 * itemised row with no code, a non-itemised row, a code filed with a trailing space), then one row
 * per further code, up to `max`, in the answer's order.
 */
function pickExpenditureRows(
  rows: readonly Row[],
  max: number,
): { kept: Row[]; missing: string[] } {
  const raw = (row: Row, key: string): string | null =>
    typeof row[key] === 'string' ? row[key] : null;
  const wanted: readonly (readonly [string, (row: Row) => boolean])[] = [
    ['a negative correction', (row) => (textOf(row, 'amount') ?? '').startsWith('-')],
    ['an in-kind row', (row) => textOf(row, 'code') === 'Inkind contribution'],
    [
      'an itemised row with no code',
      (row) =>
        textOf(row, 'itemized_or_non_itemized') === 'Itemized' && textOf(row, 'code') === null,
    ],
    ['a non-itemised row', (row) => textOf(row, 'itemized_or_non_itemized') === 'Non-itemized'],
    [
      'a small-expenses total flagged itemised',
      (row) =>
        textOf(row, 'itemized_or_non_itemized') === 'Itemized' &&
        WA_NOT_ITEMISED_LABEL.test(textOf(row, 'recipient_name') ?? ''),
    ],
    ['a code with a trailing space', (row) => (raw(row, 'code') ?? '').endsWith(' ')],
  ];
  const chosen = new Set<Row>();
  const missing: string[] = [];
  for (const [label, test] of wanted) {
    const row = rows.find((candidate) => !chosen.has(candidate) && test(candidate));
    if (row === undefined) missing.push(label);
    else if (chosen.size < max) chosen.add(row);
  }
  const codes = new Set([...chosen].map((row) => textOf(row, 'code')));
  for (const row of rows) {
    if (chosen.size >= max) break;
    const code = textOf(row, 'code');
    if (!codes.has(code)) {
      codes.add(code);
      chosen.add(row);
    }
  }
  return { kept: rows.filter((row) => chosen.has(row)), missing };
}

/** The name tokens of a payee that may be a person's: never the non-itemised label or a code's word. */
function payeeTokens(row: Row, codeWords: ReadonlySet<string>): string[] {
  const name = textOf(row, 'recipient_name');
  if (name === null || WA_NOT_ITEMISED_LABEL.test(name)) return [];
  return nameTokens(name).filter(
    (token) => !ORGANISATION_WORDS.has(token) && !codeWords.has(token),
  );
}

/** Every recipient name became Fixture Person, whether a person's or a vendor's (none is typed). */
function expenditureDecide(column: string, row: Row): Choice {
  if (column === 'id') return 'keep';
  if (column === 'recipient_name') {
    return WA_NOT_ITEMISED_LABEL.test(textOf(row, column) ?? '') ? 'keep' : 'person';
  }
  if (column === 'payee' || column === 'creditor') return 'person';
  if (column.startsWith('recipient_')) return 'fixture';
  if (column === 'description' || column === 'row_checksum') return 'fixture';
  return 'keep';
}

async function captureExpenditureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  const committees = need(args, 'committees')
    .split(',')
    .filter((id) => id !== '');
  const year = need(args, 'year');
  if (!/^[0-9]{4}$/u.test(year)) {
    throw new CaptureUsageError('--year is four digits');
  }
  const ids = committeeList(committees);
  await mkdir(out, { recursive: true });
  const written: Written[] = [];

  written.push(await captureMetadata(ctx, out, 'tijg-9zyp', 'metadata-expenditures.json'));
  written.push(await captureMetadata(ctx, out, '3h9x-7bvm', 'metadata-summary.json'));

  // The legislative campaigns' expenditure codes since the state money floor, unchanged.
  const codes = await streamRaw(
    ctx,
    buildSoqlUrl(WA_PDC_EXPENDITURES, {
      $select: 'code,itemized_or_non_itemized,count(id) AS row_count',
      $where: `election_year >= ${String(STATE_MONEY_FIRST_YEAR)} AND type='Candidate' AND office in('STATE REPRESENTATIVE','STATE SENATOR')`,
      $group: 'code,itemized_or_non_itemized',
      $order: 'code,itemized_or_non_itemized',
    }),
  );
  written.push(await write(ctx, out, 'expenditure-codes.json', codes.bytes, codes, null));
  const codeWords = new Set(rowsOf(codes).flatMap((row) => upperTokens(textOf(row, 'code') ?? '')));

  // The adapter's own query for the committees, cut and redacted.
  const expenditures = await streamRaw(
    ctx,
    buildSoqlUrl(WA_PDC_EXPENDITURES, {
      $select: EXPENDITURE_SELECT.join(','),
      $where: `election_year=${year} AND committee_id in(${ids})`,
      $order: 'id,origin',
      $limit: String(FETCH_ROWS),
      $offset: '0',
    }),
  );
  const expenditureRows = rowsOf(expenditures);
  const picked = redactWithRetry({
    name: 'expenditures.json',
    rows: expenditureRows,
    pick: (rows) => {
      const choice = pickExpenditureRows(rows, EXPENDITURES_MAX);
      for (const lack of choice.missing) fail(`expenditures.json: no ${lack} among the rows`);
      return choice.kept;
    },
    decide: expenditureDecide,
    tokensOf: (row) => payeeTokens(row, codeWords),
  });
  written.push(
    await write(ctx, out, 'expenditures.json', picked.bytes, expenditures, [
      `cut to ${String(picked.kept)} of ${String(expenditureRows.length)} rows: committees ${committees.join(', ')}, election year ${year}, rows of every kind and code first`,
      'ids replaced by FIXTURE-<n>',
      ...redactedLines(picked.redaction),
      'every recipient_name but the non-itemised label became Fixture Person; description became Fixture',
    ]),
  );

  // Every column of a few rows of the first committee, cut and redacted.
  const full = await streamRaw(
    ctx,
    buildSoqlUrl(WA_PDC_EXPENDITURES, {
      $select: '*',
      $where: `election_year=${year} AND committee_id='${committees[0] ?? ''}'`,
      $order: 'id,origin',
      $limit: '2000',
    }),
  );
  const fullOut = redactWithRetry({
    name: 'expenditures-full.json',
    rows: rowsOf(full),
    pick: (rows) => pickExpenditureRows(rows, EXPENDITURES_FULL_MAX).kept,
    decide: expenditureDecide,
    tokensOf: (row) => payeeTokens(row, codeWords),
  });
  written.push(
    await write(ctx, out, 'expenditures-full.json', fullOut.bytes, full, [
      `cut to ${String(fullOut.kept)} rows of committee ${committees[0] ?? ''}, election year ${year}: rows of every kind first`,
      'ids replaced by FIXTURE-<n>',
      ...redactedLines(fullOut.redaction),
      'every recipient_name but the non-itemised label, the payee and the creditor became Fixture Person',
    ]),
  );

  // The campaign summaries of the committees, unchanged: no contact column is requested.
  const summary = await streamRaw(
    ctx,
    buildSoqlUrl(WA_PDC_SUMMARY, {
      $select: SUMMARY_SELECT.join(','),
      $where: `election_year=${year} AND filer_type='CA' AND committee_id in(${committees.join(',')})`,
      $order: 'id',
      $limit: String(FETCH_ROWS),
      $offset: '0',
    }),
  );
  written.push(await write(ctx, out, 'summary.json', summary.bytes, summary, null));
  print(`written ${String(written.length)}`);
}

// ---------------------------------------------------------------------------------------------
// check-links and check-sum

/** The latest even year at or before today. */
function latestEvenYear(today: string): number {
  const year = Number.parseInt(today.slice(0, 4), 10);
  return year % 2 === 0 ? year : year - 1;
}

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

async function checkLinks(ctx: RunContext, args: CaptureArgs): Promise<void> {
  let reports =
    args.flags
      .get('reports')
      ?.split(',')
      .filter((n) => n !== '') ?? null;
  if (reports === null) {
    const raw = await streamRaw(
      ctx,
      contributionsQuery({
        $select: 'report_number',
        $where: `election_year=${String(latestEvenYear(ctx.today))} AND office in('STATE REPRESENTATIVE','STATE SENATOR')`,
        $order: 'report_number DESC',
        $limit: '3',
      }),
    );
    reports = rowsOf(raw)
      .map((row) => textOf(row, 'report_number'))
      .filter((n): n is string => n !== null);
  }
  for (const report of reports) {
    if (!REPORT_NUMBER.test(report)) {
      throw new CaptureUsageError('a report number is 1 to 12 digits');
    }
    print(`campaign-finance-report ${report} ${await headStatus(ctx, waPdcReportUrl(report))}`);
    print(
      `document ${report} ${await headStatus(ctx, `https://my.pdc.wa.gov/public/document?repno=${report}`)}`,
    );
  }
}

async function checkSum(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const spelling = need(args, 'spelling');
  const committees = need(args, 'committees')
    .split(',')
    .filter((id) => id !== '');
  const yearText = need(args, 'year');
  if (!/^[0-9]{4}$/u.test(yearText)) {
    throw new CaptureUsageError('--year is four digits');
  }
  const raw = await streamRaw(
    ctx,
    contributionsQuery({
      $select: 'sum(amount) AS amount_sum,count(id) AS row_count',
      $where: `election_year=${yearText} AND committee_id in(${committeeList(committees)}) AND contributor_category='Organization' AND contributor_name='${spelling.replace(/'/gu, "''")}'`,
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
      'usage: wa-pdc-capture.ts <fixtures|expenditure-fixtures|local-fixtures|local-jurisdictions|check-links|check-sum|check-local-filers> ...',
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

// ---------------------------------------------------------------------------------------------
// The local-fixtures mode

/** The election year of the local samples: local offices are elected in odd years. */
const LOCAL_CAPTURE_YEAR = 2023;
/** The offices of the two local campaigns the fixture keeps, one campaign each. */
const LOCAL_CAPTURE_OFFICES = ['CITY COUNCIL MEMBER', 'SCHOOL DIRECTOR'] as const;
const LOCAL_MINI_MAX = 3;
const LOCAL_MINI_CANDIDATES = 20;

/** The local filer query of the adapter, with the position, for the listed offices and a condition. */
function localFilerQuery(offices: readonly string[], extra: string, limit: number): string {
  return contributionsQuery({
    $select: localFilerSelect(WA_POSITION_COLUMN).join(','),
    $where: `${waLocalFilerWhere(offices)} AND ${extra}`,
    $group: localFilerGroup(WA_POSITION_COLUMN).join(','),
    $order: 'committee_id,filer_name',
    $limit: String(limit),
  });
}

/**
 * The first committee among `rows` whose every group names a covered local office of a filed
 * jurisdiction and one seat, and whose candidate's name shares no word with any other value of its
 * rows, so the redacted copy holds none of it.
 */
function pickLocalCommittee(rows: readonly Row[]): string | null {
  const byCommittee = new Map<string, Row[]>();
  for (const row of rows) {
    const id = textOf(row, 'committee_id');
    if (id !== null && COMMITTEE_ID.test(id)) {
      byCommittee.set(id, [...(byCommittee.get(id) ?? []), row]);
    }
  }
  for (const [id, groups] of byCommittee) {
    const usable = groups.every((row) => {
      const office = textOf(row, 'office');
      const jurisdiction = textOf(row, 'jurisdiction');
      const seat = waPositionSeat(textOf(row, WA_POSITION_COLUMN));
      if (waLocalOfficeOf(office, jurisdiction) === null || seat === null) {
        return false;
      }
      const tokens = new Set(nameTokens(textOf(row, 'filer_name')));
      const others = [office, jurisdiction, textOf(row, WA_POSITION_COLUMN)].flatMap((value) =>
        value === null ? [] : upperTokens(value),
      );
      return tokens.size > 0 && others.every((token) => !tokens.has(token));
    });
    if (usable) {
      return id;
    }
  }
  return null;
}

async function captureLocalFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const written: Written[] = [];
  const year = String(LOCAL_CAPTURE_YEAR);
  const allLocal = Object.keys(WA_LOCAL_OFFICES);

  // The office values of candidates' campaigns since the floor by jurisdiction type, unchanged.
  const offices = await streamRaw(
    ctx,
    contributionsQuery({
      $select: 'office,jurisdiction_type,count(id) AS row_count',
      $where: `type='Candidate' AND election_year >= ${String(STATE_MONEY_FIRST_YEAR)}`,
      $group: 'office,jurisdiction_type',
      $order: 'office,jurisdiction_type',
      $limit: String(OFFICES_MAX),
    }),
  );
  written.push(await write(ctx, out, 'local-offices.json', offices.bytes, offices, null));

  // One campaign of each capture office: its filer groups, the candidate's name redacted.
  const committees: string[] = [];
  for (const office of LOCAL_CAPTURE_OFFICES) {
    const group = WA_LOCAL_FILER_OFFICE_GROUPS.find((offices) => offices.includes(office)) ?? [];
    const candidates = await streamRaw(
      ctx,
      localFilerQuery(
        group,
        `office='${office}' AND election_year=${year} AND ${WA_POSITION_COLUMN} IS NOT NULL`,
        FILERS_MAX,
      ),
    );
    const picked = pickLocalCommittee(rowsOf(candidates));
    if (picked === null) {
      throw new CaptureUsageError(`local-filers.json: no ${office} campaign of ${year} fits`);
    }
    committees.push(picked);
  }
  const filers = await streamRaw(
    ctx,
    localFilerQuery(allLocal, `committee_id in(${committeeList(committees)})`, FILERS_MAX),
  );
  const filerRows = rowsOf(filers);
  const nameTokensOf = new Set(filerRows.flatMap((row) => nameTokens(textOf(row, 'filer_name'))));
  const redaction = redactRows(filerRows, (column) =>
    column === 'filer_name' ? 'person' : column === 'filer_id' ? 'fixture' : 'keep',
  );
  const filerBytes = encode(redaction.rows);
  if (remaining(filerBytes.toString('utf8'), nameTokensOf, new Set()).length > 0) {
    throw new CaptureUsageError('local-filers.json: an original value remains; nothing written');
  }
  written.push(
    await write(ctx, out, 'local-filers.json', filerBytes, filers, [
      `the filer groups of committees ${committees.join(' and ')}: one ${LOCAL_CAPTURE_OFFICES.join(' and one ')} campaign of ${year}`,
      ...redactedLines(redaction),
      "a candidate's filer_name became Fixture Person",
    ]),
  );

  // Mini-reporting campaigns of the capture offices that filed no contribution row.
  const mini = await streamRaw(
    ctx,
    buildSoqlUrl(WA_PDC_SUMMARY, {
      $select:
        'committee_id,filer_type,reporting_option,office,jurisdiction,jurisdiction_type,election_year',
      $where: `filer_type='CA' AND reporting_option='mini' AND election_year=${year} AND office in(${LOCAL_CAPTURE_OFFICES.map((o) => `'${o}'`).join(',')})`,
      $order: 'committee_id',
      $limit: String(LOCAL_MINI_CANDIDATES),
    }),
  );
  const miniRows = rowsOf(mini).filter((row) =>
    COMMITTEE_ID.test(textOf(row, 'committee_id') ?? ''),
  );
  const miniIds = miniRows.map((row) => textOf(row, 'committee_id') ?? '');
  if (miniIds.length === 0) {
    throw new CaptureUsageError('local-mini.json: no mini-reporting campaign');
  }
  const withRows = new Set(
    rowsOf(
      await streamRaw(
        ctx,
        contributionsQuery({
          $select: 'committee_id,count(id) AS row_count',
          $where: `committee_id in(${committeeList(miniIds)})`,
          $group: 'committee_id',
          $order: 'committee_id',
          $limit: String(LOCAL_MINI_CANDIDATES),
        }),
      ),
    ).map((row) => textOf(row, 'committee_id')),
  );
  const keptMini = miniRows
    .filter((row) => !withRows.has(textOf(row, 'committee_id')))
    .slice(0, LOCAL_MINI_MAX);
  if (keptMini.length === 0) {
    throw new CaptureUsageError('local-mini.json: every mini-reporting campaign filed rows');
  }
  const keptIds = keptMini.map((row) => textOf(row, 'committee_id') ?? '');
  written.push(
    await write(ctx, out, 'local-mini.json', encode(keptMini), mini, [
      `cut to ${String(keptMini.length)} of ${String(miniRows.length)} rows: the first mini-reporting campaigns with no row in the contributions dataset`,
    ]),
  );
  const miniFilers = await streamRaw(
    ctx,
    localFilerQuery(allLocal, `committee_id in(${committeeList(keptIds)})`, FILERS_MAX),
  );
  if (rowsOf(miniFilers).length !== 0) {
    throw new CaptureUsageError('local-mini-filers.json: a mini-reporting campaign has filer rows');
  }
  written.push(await write(ctx, out, 'local-mini-filers.json', miniFilers.bytes, miniFilers, null));
  print(`written ${String(written.length)}`);
}

// ---------------------------------------------------------------------------------------------
// The check-local-filers mode

/** Sends the adapter's local filer queries (no position) and prints each group's rows and time. */
async function checkLocalFilers(ctx: RunContext): Promise<void> {
  for (const offices of WA_LOCAL_FILER_OFFICE_GROUPS) {
    const started = Date.now();
    let rows = 0;
    for (let offset = 0; ; offset += FETCH_ROWS) {
      const raw = await streamRaw(
        ctx,
        contributionsQuery({
          $select: localFilerSelect(null).join(','),
          $where: waLocalFilerWhere(offices),
          $group: localFilerGroup(null).join(','),
          $order: 'committee_id,filer_name',
          $limit: String(FETCH_ROWS),
          $offset: String(offset),
        }),
      );
      const page = rowsOf(raw).length;
      rows += page;
      if (page < FETCH_ROWS) {
        break;
      }
    }
    print(
      `${String(offices.length)} offices: ${String(rows)} rows in ${String(Date.now() - started)} ms`,
    );
  }
}

// ---------------------------------------------------------------------------------------------
// The local-jurisdictions mode

/**
 * The jurisdictions of candidates' campaigns of one election year, by office and jurisdiction type,
 * with their row counts: public place names only, written to `--out` for the hand check of the
 * local office and jurisdiction readers. No fixture is written by this mode.
 */
async function captureLocalJurisdictions(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  const year = need(args, 'year');
  if (!/^[0-9]{4}$/u.test(year)) {
    throw new CaptureUsageError('--year is a four-digit year');
  }
  await mkdir(out, { recursive: true });
  const raw = await streamRaw(
    ctx,
    contributionsQuery({
      $select: 'jurisdiction_type,office,jurisdiction,count(id) AS row_count',
      $where: `type='Candidate' AND election_year=${year}`,
      $group: 'jurisdiction_type,office,jurisdiction',
      $order: 'jurisdiction_type,office,jurisdiction',
      $limit: String(FETCH_ROWS),
    }),
  );
  await writeFixture(join(out, `local-jurisdictions-${year}.json`), raw.bytes, {
    url: raw.url,
    fetchedAt: ctx.now.toISOString(),
    contentType: raw.contentType,
  });
  print(`written 1 (${String(rowsOf(raw).length)} rows)`);
}

const MODES: Readonly<Record<string, (ctx: RunContext, args: CaptureArgs) => Promise<void>>> = {
  fixtures: captureFixtures,
  'local-fixtures': captureLocalFixtures,
  'local-jurisdictions': captureLocalJurisdictions,
  'check-local-filers': checkLocalFilers,
  'expenditure-fixtures': captureExpenditureFixtures,
  'check-links': checkLinks,
  'check-sum': checkSum,
};

/** Runs one mode; 2 on a usage error, a refused capture, or when the bucket is the pipeline's home. */
export async function runWaPdcCapture(argv: readonly string[]): Promise<number> {
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("wa-pdc-capture never uses the pipeline's home");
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
  process.exitCode = await runWaPdcCapture(process.argv.slice(2));
}

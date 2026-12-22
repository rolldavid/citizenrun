// The `mn-cfb` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/mn-cfb-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples and the file's codes), `statewide
// --out <dir>` (one statewide campaign's saved rows beside them, and the statewide office words'
// counts), `check-sum` (the period's itemised counts; the Board publishes no report summary, so
// there is no second source to compare) and `check-links` (the status of the MN scope's search page and of the
// downloads page; the adapter links no report page). Test and capture code only: no command
// imports it. Every request goes through the pipeline's fetcher (`stream`), with the project's
// user agent and every rule of the crawl policy. The file is requested once per mode and held in
// memory, never written to disk, the cache or the bucket; rows are redacted in memory and only the
// redacted copy is written. The tool never uses the pipeline's home bucket.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadFundingFiles } from '../../lib/data-files.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  MN_CONTRIBUTION_COLUMNS,
  MN_CONTRIBUTION_RECEIPT_TYPES,
  MN_CSV_MAX_BYTES,
  MN_DOWNLOADS_PAGE,
  MN_DOWNLOADS_SECTION,
  MN_NOT_CONTRIBUTION,
  MN_PAGE_MAX_BYTES,
  addRecipient,
  cleanAmount,
  columnsOf,
  extractMnDownloadLink,
  mnCfbEntry,
  mnCfbProfile,
  mnFilersOf,
  mnRecipientSeat,
  parseMnDate,
  parseMnRecipient,
  readMnCsv,
} from './mn-cfb.ts';
import type { Columns, CsvCounts, RecipientNames } from './mn-cfb.ts';

export const SOURCE_IDS = ['mn-cfb-cf'] as const;

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
const ROWS_MAX = 20;
/** The families of organisations under two spellings whose filer pairs the choice compares. */
const FAMILIES_MAX = 200;

/** The fixture files `fixtures` writes, each with its sidecar. */
export const MN_FIXTURE_NAMES = ['downloads.html', 'contributions.csv', 'codes.json'] as const;

/** The fixture files `statewide` writes beside them, each with its sidecar. */
export const MN_STATEWIDE_FIXTURE_NAMES = [
  'statewide-contributions.csv',
  'statewide-codes.json',
] as const;
/** The statewide fixture's rows: organisations', individuals', a party unit's and the candidate's own. */
const STATEWIDE_ROWS_MAX = 8;

/** The words that mark a name as an organisation's; a row whose name holds none is kept by name only with a registration number. */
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
  'CAMPAIGN',
  'FEDERATION',
  'FIREFIGHTERS',
  'ASSOCIATES',
  'DFL',
  'REPUBLICAN',
  'DEMOCRATIC',
  'LOCAL',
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
]);

/** The values the redaction writes; never scanned for as originals. */
const FIXTURE_WORDS: ReadonlySet<string> = new Set([
  'FIXTURE',
  'PERSON',
  'ORGANISATION',
  'TESTVILLE',
  'ZZ',
  'EXAMPLE',
  'TEST',
  '00000',
]);

/** The columns kept as filed on every row: the recipient, codes, dates and amounts. */
const KEPT: ReadonlySet<string> = new Set([
  'Recipient reg num',
  'Recipient',
  'Recipient type',
  'Recipient subtype',
  'Amount',
  'Receipt date',
  'Year',
  'Contrib type',
  'Receipt type',
  'In kind?',
]);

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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function upperTokens(value: string): string[] {
  return value
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

export function hasOrganisationWord(name: string): boolean {
  return upperTokens(name).some((token) => ORGANISATION_WORDS.has(token));
}

/** The last complete two-year period before the one `today` is in: the fixture's window. */
export function lastCompletePeriod(today: string): { from: string; to: string; cycle: number } {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

/** A body read whole into memory through `stream`; never written anywhere. */
async function readBody(ctx: RunContext, url: string, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const got = { bytes: 0, tooLarge: false };
  const result = await ctx.fetcher.stream({ url, class: 'dataset', maxBytes }, async (body) => {
    for await (const chunk of body) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      got.bytes += buffer.length;
      if (got.bytes > maxBytes) {
        got.tooLarge = true;
        return 'abort';
      }
      chunks.push(buffer);
    }
    return 'done';
  });
  if (got.tooLarge) {
    throw new CaptureUsageError('the body is larger than the adapter reads');
  }
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(
      `the request was not answered: ${result.kind}${result.kind === 'error' ? ` ${result.reason}` : ''}`,
    );
  }
  if (result.status !== 200 || result.aborted) {
    throw new CaptureUsageError(`the request failed with status ${String(result.status)}`);
  }
  fail(`downloaded ${String(got.bytes)} bytes`);
  return Buffer.concat(chunks);
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

function count(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

function sorted(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b)));
}

// ---------------------------------------------------------------------------------------------
// Reading the file

type Row = {
  readonly values: string[];
  readonly filerId: string;
  readonly office: string;
  readonly date: string | null;
  readonly cents: number | null;
  readonly year: string;
  readonly type: string;
  readonly receipt: string;
  readonly name: string;
  readonly regNum: string;
};

type FilePass = {
  readonly header: readonly string[];
  readonly sha256: string;
  readonly bytes: number;
  readonly names: RecipientNames;
  /** Rows of a chamber candidate's committee dated in or up to two years before the period. */
  readonly rows: Row[];
  readonly codes: Record<string, Record<string, number>>;
  readonly counts: CsvCounts;
  readonly rowsRead: number;
};

/** The downloads page's link to the candidates' file. */
async function fileLink(ctx: RunContext): Promise<{ link: string; page: Buffer }> {
  const page = await readBody(ctx, MN_DOWNLOADS_PAGE, MN_PAGE_MAX_BYTES);
  const link = extractMnDownloadLink(page.toString('utf8'), MN_DOWNLOADS_PAGE);
  if (link === null) {
    throw new CaptureUsageError('the downloads page links no candidates file');
  }
  return { link, page };
}

async function readFile(
  ctx: RunContext,
  link: string,
  period: { from: string; to: string },
): Promise<FilePass> {
  const body = await readBody(ctx, link, MN_CSV_MAX_BYTES);
  const sha256 = createHash('sha256').update(body).digest('hex');
  const codes: Record<string, Record<string, number>> = {
    recipientTypes: {},
    recipientOfficeWords: {},
    contribTypes: {},
    receiptTypes: {},
    inKind: {},
    years: {},
    amounts: {},
    dates: {},
    chamberPeriodContribTypes: {},
    chamberPeriodReceiptTypes: {},
  };
  const at = (cols: Columns, record: readonly string[], column: string): string =>
    (record[cols.at(column)] ?? '').trim();
  const names: RecipientNames = new Map();
  const seenRecipients = new Set<string>();
  const kept: { values: string[]; filerId: string }[] = [];
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  let header: readonly string[] = [];
  let cols: Columns | null = null;
  let rowsRead = 0;
  const earliest = `${String(Number.parseInt(period.from.slice(0, 4), 10) - 2)}-01-01`;
  const missing = await readMnCsv(
    Readable.from([body]),
    counts,
    (head) => {
      header = head;
      cols = columnsOf(head, MN_CONTRIBUTION_COLUMNS);
      return cols.missing;
    },
    (record) => {
      if (cols === null) return;
      rowsRead += 1;
      count(codes.recipientTypes ?? {}, at(cols, record, 'Recipient type'));
      count(codes.contribTypes ?? {}, at(cols, record, 'Contrib type'));
      count(codes.receiptTypes ?? {}, at(cols, record, 'Receipt type'));
      count(codes.inKind ?? {}, at(cols, record, 'In kind?'));
      count(codes.years ?? {}, at(cols, record, 'Year'));
      const cents = centsOf(at(cols, record, 'Amount'));
      count(
        codes.amounts ?? {},
        cents === null ? 'unreadable' : cents < 0 ? 'negative' : cents === 0 ? 'zero' : 'positive',
      );
      const date = parseMnDate(at(cols, record, 'Receipt date'));
      count(codes.dates ?? {}, date === null ? 'unreadable' : 'readable');
      const recipient = parseMnRecipient(record, cols);
      const recipientName = at(cols, record, 'Recipient');
      if (!seenRecipients.has(recipientName)) {
        seenRecipients.add(recipientName);
        const words = recipientName.split(/\s+/u);
        const last = words.at(-1) === 'Committee' ? (words.at(-2) ?? '') : '(no Committee)';
        count(codes.recipientOfficeWords ?? {}, last);
      }
      if (recipient === null) return;
      addRecipient(names, recipient);
      if (date !== null && date >= earliest && date <= period.to) {
        kept.push({ values: [...record], filerId: recipient.filerId });
      }
    },
  );
  if (missing !== null) {
    throw new CaptureUsageError(`the file lacks ${missing}`);
  }
  const columns = cols as Columns | null;
  if (columns === null) {
    throw new CaptureUsageError('the file has no header');
  }
  const { filers } = mnFilersOf(names);
  const office = new Map(filers.map((filer) => [filer.filerId, filer.officeText ?? '']));
  const rows: Row[] = [];
  for (const row of kept) {
    const officeText = office.get(row.filerId);
    if (officeText === undefined) continue;
    const date = parseMnDate(at(columns, row.values, 'Receipt date'));
    const parsed: Row = {
      values: row.values,
      filerId: row.filerId,
      office: officeText,
      date,
      cents: centsOf(at(columns, row.values, 'Amount')),
      year: at(columns, row.values, 'Year'),
      type: at(columns, row.values, 'Contrib type'),
      receipt: at(columns, row.values, 'Receipt type'),
      name: at(columns, row.values, 'Contributor'),
      regNum: at(columns, row.values, 'Contrib Reg Num'),
    };
    rows.push(parsed);
    if (date !== null && date >= period.from && mnCfbProfile.chamberOf(officeText) !== null) {
      count(codes.chamberPeriodContribTypes ?? {}, parsed.type);
      count(codes.chamberPeriodReceiptTypes ?? {}, parsed.receipt);
    }
  }
  fail(
    `file: ${String(rowsRead)} rows, ${String(filers.length)} chamber and statewide filers, ${String(rows.length)} rows kept for the choice`,
  );
  return { header, sha256, bytes: body.length, names, rows, codes, counts, rowsRead };
}

// ---------------------------------------------------------------------------------------------
// Choosing and redacting the fixture rows

function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

function spellingKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').toUpperCase();
}

type Choice = {
  readonly filers: readonly string[];
  readonly rows: Row[];
  readonly unmet: string[];
};

const classes = mnCfbEntry.profile.classes;

function organisationClass(row: Row): boolean {
  const category = classes[row.type];
  return category === 'organisation' || category === 'party_caucus';
}

/** True when the row's contributor name is kept as filed: an entity's, with an organisation word or a registration. */
function nameKept(row: Row): boolean {
  return organisationClass(row) && (hasOrganisationWord(row.name) || row.regNum !== '');
}

/**
 * The fixture's two filers (a House and a Senate committee) and at most 20 of their rows: one
 * organisation under two spellings, organisations' rows, three individuals' rows and a lobbyist's
 * of each filer, a party unit's, the candidate's own, another candidate committee's, an `Other`
 * contributor's and a row that files no type, a loan, miscellaneous income and a row dated before
 * the period.
 */
export function chooseRows(rows: readonly Row[], period: { from: string; to: string }): Choice {
  const usable = (row: Row): boolean =>
    MN_CONTRIBUTION_RECEIPT_TYPES.includes(row.receipt) &&
    row.cents !== null &&
    /^[0-9]{4}$/u.test(row.year) &&
    row.date !== null &&
    row.date >= period.from &&
    row.date <= period.to;
  const orgRow = (row: Row): boolean =>
    usable(row) && classes[row.type] === 'organisation' && hasOrganisationWord(row.name);
  const byFiler = new Map<string, Row[]>();
  for (const row of rows) {
    byFiler.set(row.filerId, [...(byFiler.get(row.filerId) ?? []), row]);
  }
  // The families of organisations filed under two or more spellings, by filer.
  const families = new Map<string, Map<string, Row>>();
  for (const row of rows.filter(orgRow)) {
    const family = spellingFamily(row.name);
    if (family === '') continue;
    const spellings = families.get(family) ?? new Map<string, Row>();
    const key = `${spellingKey(row.name)}\u0000${row.filerId}`;
    if (!spellings.has(key)) spellings.set(key, row);
    families.set(family, spellings);
  }
  const needs: readonly ((row: Row) => boolean)[] = [
    (row) => usable(row) && row.type === 'Individual',
    (row) => usable(row) && row.type === 'Lobbyist',
    (row) => usable(row) && row.type === 'Self',
    (row) => usable(row) && classes[row.type] === 'party_caucus',
    (row) => usable(row) && row.type === 'Candidate Committee',
    (row) => usable(row) && row.type === 'Other',
    (row) => usable(row) && row.type === '',
    (row) => Object.hasOwn(MN_NOT_CONTRIBUTION, row.receipt),
  ];
  const coverage = (a: string, b: string): number => {
    const both = [...(byFiler.get(a) ?? []), ...(byFiler.get(b) ?? [])];
    return needs.filter((need) => both.some(need)).length;
  };
  let best: { a: string; b: string; spellings: [Row, Row]; score: number } | null = null;
  const familyList = [...families]
    .filter(
      ([, spellings]) => new Set([...spellings.values()].map((r) => spellingKey(r.name))).size >= 2,
    )
    .sort(([a], [b]) => byteOrder(a, b))
    .slice(0, FAMILIES_MAX);
  for (const [, spellings] of familyList) {
    const list = [...spellings.values()];
    for (const first of list) {
      for (const second of list) {
        if (spellingKey(first.name) === spellingKey(second.name)) continue;
        if (first.office !== 'House' || second.office !== 'Senate') continue;
        const score = coverage(first.filerId, second.filerId);
        if (best === null || score > best.score) {
          best = { a: first.filerId, b: second.filerId, spellings: [first, second], score };
        }
      }
    }
  }
  if (best === null) {
    throw new CaptureUsageError(
      'no organisation filed under two spellings by a House and a Senate committee in the period',
    );
  }
  const picked: Row[] = [];
  const unmet: string[] = [];
  const add = (row: Row | undefined, need: string): void => {
    if (row === undefined) unmet.push(need);
    else if (!picked.includes(row)) picked.push(row);
  };
  for (const row of best.spellings) add(row, 'spelling');
  for (const filerId of [best.a, best.b]) {
    const own = byFiler.get(filerId) ?? [];
    add(
      own.find((row) => orgRow(row) && !picked.includes(row)),
      `an organisation's row of ${filerId}`,
    );
    own
      .filter((row) => usable(row) && row.type === 'Individual')
      .slice(0, 3)
      .forEach((row) => {
        add(row, 'individual');
      });
    add(
      own.find((row) => usable(row) && row.type === 'Lobbyist'),
      `a lobbyist's row of ${filerId}`,
    );
  }
  const both = [...(byFiler.get(best.a) ?? []), ...(byFiler.get(best.b) ?? [])];
  add(
    both.find((row) => usable(row) && classes[row.type] === 'party_caucus'),
    "a party unit's row",
  );
  add(
    both.find((row) => usable(row) && row.type === 'Self'),
    "the candidate's own row",
  );
  add(
    both.find((row) => usable(row) && row.type === 'Candidate Committee'),
    "another candidate committee's row",
  );
  add(
    both.find((row) => usable(row) && row.type === 'Other'),
    "an Other contributor's row",
  );
  add(
    both.find((row) => usable(row) && row.type === ''),
    'a row that files no type',
  );
  add(
    both.find((row) => row.receipt.startsWith('Loan')),
    'a loan',
  );
  add(
    both.find((row) => row.receipt.startsWith('Miscellaneous')),
    'miscellaneous income',
  );
  add(
    both.find(
      (row) =>
        MN_CONTRIBUTION_RECEIPT_TYPES.includes(row.receipt) &&
        row.date !== null &&
        row.date < period.from,
    ),
    'a row dated before the period',
  );
  return { filers: [best.a, best.b], rows: picked.slice(0, ROWS_MAX), unmet };
}

type Redaction = { readonly replaced: Set<string>; readonly emptied: Set<string> };

/** The fixture value of a column not kept as filed; '' empties it. */
function fixtureValue(column: string, individual: boolean): string {
  if (column === 'Contributor') return individual ? 'Fixture Person' : 'Fixture Organisation';
  if (column === 'Contrib zip') return '00000';
  if (column === 'Contrib Employer name') return 'Fixture';
  return '';
}

function redactRow(header: readonly string[], row: Row, redaction: Redaction): string[] {
  const individual = !organisationClass(row);
  return header.map((column, i) => {
    const original = row.values[i] ?? '';
    if (keptCell(row, column) || original.trim() === '') {
      return original;
    }
    const fixture = fixtureValue(column, individual);
    (fixture === '' ? redaction.emptied : redaction.replaced).add(column);
    return fixture;
  });
}

function keptCell(row: Row, column: string): boolean {
  return (
    KEPT.has(column) ||
    (column === 'Contributor' && nameKept(row)) ||
    (column === 'Contrib Reg Num' && organisationClass(row))
  );
}

/** One CSV field: quoted when it holds a comma, a quote or a line break. */
function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

function csv(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(
    `${[header, ...rows].map((row) => row.map(csvField).join(',')).join('\n')}\n`,
    'utf8',
  );
}

/** The original tokens of three or more letters or digits outside the kept cells. */
function originalTokens(header: readonly string[], rows: readonly Row[]): Set<string> {
  const tokens = new Set<string>();
  for (const row of rows) {
    header.forEach((column, c) => {
      if (keptCell(row, column)) return;
      for (const token of upperTokens(row.values[c] ?? '')) {
        if (token.length >= 3 && !FIXTURE_WORDS.has(token)) tokens.add(token);
      }
    });
  }
  return tokens;
}

/** How many original tokens the written rows still hold outside their kept cells. */
function remaining(
  header: readonly string[],
  rows: readonly Row[],
  written: readonly (readonly string[])[],
  originals: ReadonlySet<string>,
): number {
  const words = new Set<string>();
  written.forEach((values, r) => {
    const row = rows[r];
    header.forEach((column, c) => {
      if (row !== undefined && keptCell(row, column)) return;
      upperTokens(values[c] ?? '').forEach((token) => words.add(token));
    });
  });
  return [...originals].filter((token) => words.has(token)).length;
}

function redactedLines(redaction: Redaction): string[] {
  const lines: string[] = [];
  const replaced = [...redaction.replaced].sort();
  const emptied = [...redaction.emptied].sort();
  if (replaced.length > 0)
    lines.push(`redacted: replaced by fixture values: ${replaced.join(', ')}`);
  if (emptied.length > 0) lines.push(`redacted: emptied: ${emptied.join(', ')}`);
  return lines;
}

/** The downloads page cut to the heading of the contributions received and its table. */
export function cutDownloadsPage(html: string): string {
  const $ = load(html);
  const heading = $('h1, h2, h3')
    .filter((_, element) => $(element).text().replace(/\s+/gu, ' ').trim() === MN_DOWNLOADS_SECTION)
    .first();
  if (heading.length === 0) {
    throw new CaptureUsageError('the downloads page has no contributions received heading');
  }
  const table = heading.nextAll('table').first();
  // Each link's download number has ten figures, which read as a phone number in a saved file:
  // each is replaced by its link's place in the table.
  let place = 0;
  const cut = `${$.html(heading)}${$.html(table)}`.replace(
    /(\?download=)-?[0-9]+/gu,
    (_, query: string) => {
      place += 1;
      return `${query}${String(place)}`;
    },
  );
  return `<!DOCTYPE html>\n<html><body><section>${cut}</section></body></html>\n`;
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);
  const { link, page } = await fileLink(ctx);
  const html = page.toString('utf8');
  const file = await readFile(ctx, link, period);
  const choice = chooseRows(file.rows, period);
  for (const need of choice.unmet) fail(`contributions.csv: no row found for ${need}`);
  const fetchedAt = ctx.now.toISOString();

  const redaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const written = choice.rows.map((row) => redactRow(file.header, row, redaction));
  const originals = originalTokens(file.header, choice.rows);
  if (remaining(file.header, choice.rows, written, originals) > 0) {
    throw new CaptureUsageError('contributions: an original value remains; nothing written');
  }

  // Clear made-up files the capture replaces.
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }

  // downloads.html: a public page that names no contributor.
  await writeFixture(join(out, 'downloads.html'), Buffer.from(cutDownloadsPage(html), 'utf8'), {
    url: MN_DOWNLOADS_PAGE,
    fetchedAt,
    contentType: 'text/html',
    originalSha256: createHash('sha256').update(page).digest('hex'),
    transformations: [
      `cut to the heading "${MN_DOWNLOADS_SECTION}" and its table, as served`,
      "redacted: replaced by fixture values: each link's download number, by the link's place in the table",
    ],
  });

  // contributions.csv
  await writeFixture(join(out, 'contributions.csv'), csv(file.header, written), {
    url: link,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: file.sha256,
    transformations: [
      `cut to ${String(written.length)} rows of filers ${choice.filers.join(', ')} (rows dated to ${period.to})`,
      ...redactedLines(redaction),
      'recipient names, contributor types, codes, dates and amounts are as filed; entities keep their names; lines end in LF',
    ],
  });

  // codes.json
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          rows: file.rowsRead,
          bytes: file.bytes,
          malformedLines: file.counts.malformed,
          csvErrors: file.counts.csvErrors,
          ...Object.fromEntries(
            Object.entries(file.codes).map(([key, counts]) => [key, sorted(counts)]),
          ),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: link, fetchedAt, contentType: 'application/json' },
  );
  print(
    `wrote ${String(MN_FIXTURE_NAMES.length)} fixtures: ${String(written.length)} rows, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The statewide mode

/**
 * The statewide fixture's filer and at most STATEWIDE_ROWS_MAX of its contribution rows dated in
 * the rows kept for the choice: organisations' rows by an organisation word, individuals' rows, a
 * party unit's and the candidate's own. The filer is the one with the most such organisations'
 * rows (then the lowest registration number).
 */
export function chooseStatewideRows(rows: readonly Row[]): {
  filer: string;
  rows: Row[];
  unmet: string[];
} {
  const usable = (row: Row): boolean =>
    MN_CONTRIBUTION_RECEIPT_TYPES.includes(row.receipt) &&
    row.cents !== null &&
    /^[0-9]{4}$/u.test(row.year) &&
    row.date !== null;
  const orgRow = (row: Row): boolean =>
    usable(row) && classes[row.type] === 'organisation' && hasOrganisationWord(row.name);
  const byFiler = new Map<string, Row[]>();
  for (const row of rows) {
    if ((mnCfbProfile.statewideOfficeOf?.(row.office) ?? null) === null) continue;
    byFiler.set(row.filerId, [...(byFiler.get(row.filerId) ?? []), row]);
  }
  const best = [...byFiler]
    .map(([filerId, own]) => ({ filerId, own, orgs: own.filter(orgRow).length }))
    .sort(
      (a, b) =>
        b.orgs - a.orgs || a.filerId.length - b.filerId.length || byteOrder(a.filerId, b.filerId),
    )[0];
  if (best === undefined) {
    throw new CaptureUsageError('no statewide filer with rows in the period');
  }
  const picked: Row[] = [];
  const unmet: string[] = [];
  const add = (row: Row | undefined, need: string): void => {
    if (row === undefined) unmet.push(need);
    else if (!picked.includes(row)) picked.push(row);
  };
  const orgs = best.own.filter(orgRow).slice(0, 3);
  if (orgs.length === 0) unmet.push("an organisation's row");
  for (const row of orgs) add(row, 'organisation');
  const people = best.own.filter((row) => usable(row) && row.type === 'Individual');
  if (people.length === 0) unmet.push("an individual's row");
  for (const row of people.slice(0, 3)) add(row, 'individual');
  add(
    best.own.find((row) => usable(row) && classes[row.type] === 'party_caucus'),
    "a party unit's row",
  );
  add(
    best.own.find((row) => usable(row) && row.type === 'Self'),
    "the candidate's own row",
  );
  return { filer: best.filerId, rows: picked.slice(0, STATEWIDE_ROWS_MAX), unmet };
}

/**
 * One statewide campaign's rows, redacted as the fixtures mode's, in a file of its own beside
 * them, and the counts of the statewide office words of the candidates' committees' registered
 * names. Each committee whose name reads as no chamber or statewide office is shown to the
 * operator, who checks the office words against them; none is written.
 */
async function captureStatewide(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);
  const { link } = await fileLink(ctx);
  const file = await readFile(ctx, link, period);
  const offices: Record<string, number> = {};
  let unread = 0;
  for (const byName of file.names.values()) {
    for (const name of [...byName.keys()].sort(byteOrder)) {
      const seat = mnRecipientSeat(name);
      if (seat !== null && mnCfbProfile.chamberOf(seat.officeText) !== null) continue;
      if (seat !== null && (mnCfbProfile.statewideOfficeOf?.(seat.officeText) ?? null) !== null) {
        count(offices, seat.officeText);
        continue;
      }
      unread += 1;
      fail(`no chamber or statewide office: ${name}`);
    }
  }
  const choice = chooseStatewideRows(file.rows);
  for (const unmet of choice.unmet) fail(`statewide-contributions.csv: no row found for ${unmet}`);
  const fetchedAt = ctx.now.toISOString();
  const redaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const written = choice.rows.map((row) => redactRow(file.header, row, redaction));
  const originals = originalTokens(file.header, choice.rows);
  if (remaining(file.header, choice.rows, written, originals) > 0) {
    throw new CaptureUsageError(
      'statewide contributions: an original value remains; nothing written',
    );
  }
  await writeFixture(join(out, 'statewide-contributions.csv'), csv(file.header, written), {
    url: link,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: file.sha256,
    transformations: [
      `cut to ${String(written.length)} rows of statewide filer ${choice.filer} (rows dated to ${period.to})`,
      ...redactedLines(redaction),
      'recipient names, contributor types, codes, dates and amounts are as filed; entities keep their names; lines end in LF',
    ],
  });
  await writeFixture(
    join(out, 'statewide-codes.json'),
    Buffer.from(
      `${JSON.stringify({ statewideOfficeNames: sorted(offices), unreadNames: unread }, null, 2)}\n`,
      'utf8',
    ),
    { url: link, fetchedAt, contentType: 'application/json' },
  );
  print(
    `wrote ${String(MN_STATEWIDE_FIXTURE_NAMES.length)} fixtures: ${String(written.length)} rows of filer ${choice.filer}, ${String(choice.unmet.length)} unmet, ${String(unread)} names unread`,
  );
}

// ---------------------------------------------------------------------------------------------
// The check-sum mode

/**
 * The period's itemised rows of the chamber committees, counted by receipt type and contributor
 * type: counts only, no name and no figure of a filer. The Board publishes no report summary, so
 * there is no second source to compare (D-944).
 */
async function checkSum(ctx: RunContext): Promise<void> {
  const period = lastCompletePeriod(ctx.today);
  const { link } = await fileLink(ctx);
  const file = await readFile(ctx, link, period);
  print('summaries none');
  for (const [key, value] of Object.entries(sorted(file.codes.chamberPeriodReceiptTypes ?? {}))) {
    print(`period receipt_type ${key === '' ? '(none)' : key} ${String(value)}`);
  }
  for (const [key, value] of Object.entries(sorted(file.codes.chamberPeriodContribTypes ?? {}))) {
    print(`period contrib_type ${key === '' ? '(none)' : key} ${String(value)}`);
  }
  print(`malformed_lines ${String(file.counts.malformed)}`);
  print(`csv_errors ${String(file.counts.csvErrors)}`);
}

// ---------------------------------------------------------------------------------------------
// The check-links mode

/** The MN scope's search page and the downloads page: status and final host of each. */
async function checkLinks(ctx: RunContext): Promise<void> {
  const entry = loadFundingFiles(repoRoot()).scopes.find(
    (scope) => scope.scope === mnCfbEntry.state,
  );
  if (entry === undefined || entry.scope === 'federal') {
    print('no_scope_entry');
    throw new NoScopeEntry();
  }
  for (const url of [entry.state_site_url, MN_DOWNLOADS_PAGE]) {
    const result = await ctx.fetcher.stream({ url, class: 'dataset' }, () =>
      Promise.resolve('abort'),
    );
    if (result.kind !== 'streamed') {
      print(`${result.kind} ${new URL(url).host}`);
      continue;
    }
    print(`${String(result.status)} ${new URL(result.finalUrl).host}`);
  }
}

/** check-links found no MN scope entry; the tool exits 2 having made no request. */
class NoScopeEntry extends Error {
  override readonly name = 'NoScopeEntry';
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError(
      'usage: mn-cfb-capture.ts <fixtures|statewide|check-sum|check-links> ...',
    );
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] ?? '';
    const flagValue = rest[i + 1];
    if (!name.startsWith('--') || flagValue === undefined) {
      throw new CaptureUsageError(`a flag needs a value: ${name}`);
    }
    flags.set(name.slice(2), flagValue);
  }
  return { mode, flags };
}

function need(args: CaptureArgs, name: string): string {
  const flagValue = args.flags.get(name);
  if (flagValue === undefined || flagValue === '') {
    throw new CaptureUsageError(`missing --${name}`);
  }
  return flagValue;
}

const MODES: Readonly<Record<string, (ctx: RunContext, args: CaptureArgs) => Promise<void>>> = {
  fixtures: captureFixtures,
  statewide: captureStatewide,
  'check-sum': checkSum,
  'check-links': checkLinks,
};

/** Runs one mode; 2 on a usage error, a refused capture, no MN scope entry, or the pipeline's home bucket. */
export async function runMnCfbCapture(argv: readonly string[]): Promise<number> {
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
  if (
    args.mode === 'check-links' &&
    !loadFundingFiles(repoRoot()).scopes.some((scope) => scope.scope === mnCfbEntry.state)
  ) {
    print('no_scope_entry');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("mn-cfb-capture never uses the pipeline's home");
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
    if (error instanceof NoScopeEntry) {
      return 2;
    }
    throw error;
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runMnCfbCapture(process.argv.slice(2));
}

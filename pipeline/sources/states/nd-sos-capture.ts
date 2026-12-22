// The `nd-sos` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/nd-sos-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples: the files list, the candidates of the
// cut, one year's contributions cut to a candidate of each chamber and a statewide candidate, and
// the codes file of every year since the floor's) and `check-links` (the statuses of the home page
// and the files list). Test and capture code only: no command imports it. Every list and file is
// asked for through the fetcher's `stream()`, with the project's user agent and every rule of the
// crawl policy; the files are read in memory, redacted in memory, and only the redacted cut is
// written. No agency is contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { openFormSession } from '../../lib/fetch/form-export.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { spellingKey } from '../../money/state/rows.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  ND_CANDIDATES_URL,
  ND_CANDIDATE_KEYS,
  ND_DOWNLOAD_LIST_URL,
  ND_FILE_HOST,
  ND_HOME_PAGE,
  ND_LIST_MAX_BYTES,
  ND_MAX_BYTES,
  ND_OFFICES,
  ND_PAGE_SIZE,
  ND_STATE_CODE,
  ndContributionFiles,
  ndDownloadFileUrl,
  ndDownloadOf,
  ndFilerOf,
  ndSosProfile,
  parseNdPage,
  readNdCsv,
} from './nd-sos.ts';
import type { CsvCounts, NdDownload } from './nd-sos.ts';

export const SOURCE_IDS = ['nd-sos-cf'] as const;

const ROWS_MAX = 20;
const ROWS_PER_FILER = 3;
const HOME_BUCKET = 'data';

/** The keys of a candidates list item the fixture keeps: the adapter's, and the registrant's type. */
const CANDIDATE_FIXTURE_KEYS = [...ND_CANDIDATE_KEYS, 'orgType', 'election'] as const;

/** On a row of anyone but an organisation or a party, these columns take fixture values. */
const PERSON_VALUES: Readonly<Record<string, string>> = {
  ContributorPayeeName: 'Person, Fixture',
  EmployerName: 'Fixture Organisation',
};
/** On every row the address takes a fixture value (an empty one stays empty). */
const EVERY_ROW_VALUES: Readonly<Record<string, string>> = {
  ContributorAddress: '1 Fixture St, Testville, ZZ, 00000',
};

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

async function body(
  ctx: RunContext,
  url: string,
  maxBytes: number,
  post?: string,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'dataset',
      state: ND_STATE_CODE,
      maxBytes,
      ...(post === undefined
        ? {}
        : {
            method: 'POST' as const,
            headers: { 'Content-Type': 'application/json' },
            body: new TextEncoder().encode(post),
          }),
    },
    async (stream) => {
      for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(chunk);
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`request refused or failed: ${result.kind}`);
  }
  return Buffer.concat(chunks);
}

type Grid = { bytes: Buffer; items: Record<string, unknown>[] };

/** One grid in one page (both measured far below ND_PAGE_SIZE). */
async function grid(ctx: RunContext, url: string): Promise<Grid> {
  const bytes = await body(
    ctx,
    url,
    ND_LIST_MAX_BYTES,
    JSON.stringify({ pageNumber: 1, pageSize: ND_PAGE_SIZE }),
  );
  const page = parseNdPage(bytes.toString('utf8'));
  if (page === null) throw new CaptureUsageError('a list is not a grid page');
  if (page.items.length < page.total) throw new CaptureUsageError('a list has a second page');
  return { bytes, items: [...page.items] };
}

type Table = { header: string[]; rows: string[][]; bytes: Buffer; address: string };

async function contributions(ctx: RunContext, file: NdDownload): Promise<Table> {
  const answer = JSON.parse(
    (await body(ctx, ndDownloadFileUrl(file.id), ND_LIST_MAX_BYTES, '')).toString('utf8'),
  ) as { responseData?: { fileUrl?: unknown } };
  const address = answer.responseData?.fileUrl;
  if (typeof address !== 'string' || new URL(address).hostname !== ND_FILE_HOST) {
    throw new CaptureUsageError('the file address is not on the recorded host');
  }
  const bytes = await body(ctx, address, ND_MAX_BYTES);
  const table: Table = { header: [], rows: [], bytes, address };
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  await readNdCsv(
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
  return table;
}

function at(table: Table, row: readonly string[], column: string): string {
  return (row[table.header.indexOf(column)] ?? '').trim();
}

function categoryOf(table: Table, row: readonly string[]): string | undefined {
  const type = at(table, row, 'ContributorPayeeType');
  const code = type === '' ? 'UNCLASSIFIED' : type;
  return Object.hasOwn(ndSosProfile.classes, code) ? ndSosProfile.classes[code] : undefined;
}

type Group = 'house' | 'senate' | 'statewide';

function groupOf(office: string | null): Group | null {
  const found = office !== null && Object.hasOwn(ND_OFFICES, office) ? ND_OFFICES[office] : null;
  if (found === null || found === undefined) return null;
  return found.chamber ?? 'statewide';
}

/** The redacted copy of each row, and per row each original value the redaction removed. */
function redact(
  table: Table,
  rows: readonly string[][],
): { text: string; perRow: Set<string>[]; originals: Set<string> } {
  const originals = new Set<string>();
  const perRow: Set<string>[] = [];
  const written = rows.map((row) => {
    const out = [...row];
    const removed = new Set<string>();
    perRow.push(removed);
    const category = categoryOf(table, row);
    const named = category === 'organisation' || category === 'party_caucus';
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
    const type = at(table, row, 'ContributorPayeeType');
    const name = at(table, row, 'ContributorPayeeName');
    if (!named) {
      for (const [column, value] of Object.entries(PERSON_VALUES)) replace(column, value);
    } else {
      replace('EmployerName', 'Fixture Organisation');
      // Another candidate's name, or one that reads as an address, is never kept.
      if (type === 'Candidate' || looksPersonal(name)) {
        replace('ContributorPayeeName', 'Fixture Candidate Committee');
      }
    }
    return out;
  });
  return { text: csv(table.header, written), perRow, originals };
}

function redactUntilClean(
  table: Table,
  rows: readonly string[][],
): { text: string; originals: Set<string>; kept: number } {
  let cut = [...rows];
  for (;;) {
    const { text, perRow, originals } = redact(table, cut);
    const leaking = new Set(
      perRow.flatMap((values, i) => ([...values].some((value) => text.includes(value)) ? [i] : [])),
    );
    if (leaking.size === 0) return { text, originals, kept: cut.length };
    print(`left out ${String(leaking.size)} rows whose removed values appear in kept fields`);
    cut = cut.filter((_, i) => !leaking.has(i));
  }
}

/** The covered filer of a group with most distinct category and type pairs, and a row of each. */
function pickFiler(
  table: Table,
  filers: ReadonlyMap<string, Group>,
  group: Group,
): { filerId: string; rows: string[][] } | null {
  const kinds = new Map<string, Map<string, string[]>>();
  for (const row of table.rows) {
    const filerId = at(table, row, 'RegistrantID');
    if (filers.get(filerId) !== group) continue;
    const byKind = kinds.get(filerId) ?? new Map<string, string[]>();
    const kind = `${at(table, row, 'TransactionCategory')}|${at(table, row, 'ContributorPayeeType')}`;
    if (!byKind.has(kind)) byKind.set(kind, row);
    kinds.set(filerId, byKind);
  }
  const best = [...kinds].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))[0];
  return best === undefined
    ? null
    : { filerId: best[0], rows: [...best[1].values()].slice(0, ROWS_PER_FILER) };
}

async function captureFixtures(ctx: RunContext, out: string): Promise<void> {
  await mkdir(out, { recursive: true });
  const fetchedAt = ctx.now.toISOString();
  const candidates = await grid(ctx, ND_CANDIDATES_URL);
  const downloads = await grid(ctx, ND_DOWNLOAD_LIST_URL);
  const listed = downloads.items.map((item) => {
    const download = ndDownloadOf(item);
    if (download === null) throw new CaptureUsageError('a files list item is not a file');
    return download;
  });
  const covered = new Map<string, Group>();
  const offices = new Map<string, number>();
  for (const item of candidates.items) {
    bump(offices, typeof item.office === 'string' ? item.office : '');
    const filer = ndFilerOf(item);
    const group = filer === null ? null : groupOf(filer.officeText);
    if (filer !== null && group !== null) covered.set(filer.filerId, group);
  }

  const types = new Map<string, number>();
  const categories = new Map<string, number>();
  const contributorTypes = new Map<string, number>();
  const years: Record<string, { id: number; rows: number; bytes: number }> = {};
  let header: string[] = [];
  let latest: { file: NdDownload; table: Table } | null = null;
  for (const file of ndContributionFiles(listed, ctx.today)) {
    const table = await contributions(ctx, file);
    if (table.header.length > 0) header = table.header;
    for (const row of table.rows) {
      bump(types, at(table, row, 'TransactionType'));
      bump(categories, at(table, row, 'TransactionCategory'));
      bump(contributorTypes, at(table, row, 'ContributorPayeeType'));
    }
    years[String(file.year)] = { id: file.id, rows: table.rows.length, bytes: table.bytes.length };
    print(`${String(file.year)}: ${String(table.rows.length)} rows`);
    if (table.rows.length > 0) latest = { file, table };
  }
  if (latest === null) throw new CaptureUsageError('no contributions file has rows');
  const { file, table } = latest;

  // The cut: a candidate of each chamber and a statewide candidate, and one organisation under two
  // spellings.
  const picks: { filerId: string; rows: string[][] }[] = [];
  for (const group of ['house', 'senate', 'statewide'] as const) {
    const pick = pickFiler(table, covered, group);
    if (pick === null) throw new CaptureUsageError(`no ${group} candidate has rows`);
    picks.push(pick);
  }
  const cut = picks.flatMap((pick) => pick.rows);
  // Every category and contributor type pair of a covered candidate once, the picked candidates'
  // rows first, leaving room for the two spellings.
  const kindOf = (row: readonly string[]): string =>
    `${at(table, row, 'TransactionCategory')}|${at(table, row, 'ContributorPayeeType')}`;
  const picked = new Set(picks.map((pick) => pick.filerId));
  const seenKinds = new Set(cut.map(kindOf));
  const byPicked = [...table.rows].sort(
    (a, b) =>
      Number(!picked.has(at(table, a, 'RegistrantID'))) -
      Number(!picked.has(at(table, b, 'RegistrantID'))),
  );
  for (const row of byPicked) {
    if (cut.length >= ROWS_MAX - 2) break;
    if (!covered.has(at(table, row, 'RegistrantID')) || seenKinds.has(kindOf(row))) continue;
    seenKinds.add(kindOf(row));
    cut.push(row);
  }
  const spellings = new Map<string, Map<string, string[]>>();
  for (const row of table.rows) {
    if (!covered.has(at(table, row, 'RegistrantID'))) continue;
    const type = at(table, row, 'ContributorPayeeType');
    if (categoryOf(table, row) !== 'organisation' || type === 'Candidate') continue;
    const name = at(table, row, 'ContributorPayeeName');
    if (name === '' || looksPersonal(name)) continue;
    const forms = spellings.get(nameKey(name)) ?? new Map<string, string[]>();
    if (!forms.has(spellingKey(name))) forms.set(spellingKey(name), row);
    spellings.set(nameKey(name), forms);
  }
  const two = [...spellings].find(([, forms]) => forms.size > 1);
  if (two === undefined) fail('no organisation filed under two spellings');
  for (const row of two === undefined ? [] : [...two[1].values()].slice(0, 2)) {
    if (!cut.includes(row)) cut.push(row);
  }
  if (cut.length > ROWS_MAX) cut.splice(ROWS_MAX);

  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  const { text, originals, kept } = redactUntilClean(table, cut);
  const left = [...originals].filter((value) => text.includes(value));
  if (left.length > 0) {
    throw new CaptureUsageError(`${String(left.length)} original values remain; nothing written`);
  }
  const name = `contributions-${String(file.year)}.csv`;
  await writeFixture(join(out, name), Buffer.from(text, 'utf8'), {
    url: ndDownloadFileUrl(file.id),
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: sha256(table.bytes),
    transformations: [
      `cut to ${String(kept)} rows of the ${String(file.year)} contributions file: a candidate of each chamber, a statewide candidate, further category and type pairs, an organisation's spellings`,
      "redacted: individuals' and the candidates' own names and employers, and other candidates' names as contributors, replaced by fixture values",
      'redacted: every address replaced by a fixture value',
      'registrants, committees, candidates, types, categories, dates, amounts and filed dates as filed; lines end in LF',
    ],
  });

  // The candidates of the cut, one district judge (not covered) and one committee, with the keys
  // the adapter reads and the registrant's type only.
  const wanted = new Set(cut.map((row) => at(table, row, 'RegistrantID')));
  const kept2: Record<string, unknown>[] = [];
  let judge = false;
  let committee = false;
  for (const item of candidates.items) {
    const id = typeof item.entityId === 'string' ? item.entityId : '';
    const isJudge: boolean = item.office === 'District Court Judge' && !judge;
    const isCommittee: boolean = item.office === null && !committee;
    if (!wanted.has(id) && !isJudge && !isCommittee) continue;
    judge ||= isJudge;
    committee ||= isCommittee;
    kept2.push(Object.fromEntries(CANDIDATE_FIXTURE_KEYS.map((key) => [key, item[key] ?? null])));
  }
  const candidatesText = `${JSON.stringify(
    { isSuccess: true, responseData: { totalRecords: kept2.length, data: kept2 } },
    null,
    2,
  )}\n`;
  await writeFixture(join(out, 'candidates.json'), Buffer.from(candidatesText, 'utf8'), {
    url: ND_CANDIDATES_URL,
    fetchedAt,
    contentType: 'application/json',
    originalSha256: sha256(candidates.bytes),
    transformations: [
      `cut to ${String(kept2.length)} registrants: the candidates of the contributions cut, a district judge and a committee`,
      "redacted: every key but the registrant's id, type, candidate, office, district and election dropped (officers, addresses and committee names)",
    ],
  });
  await writeFixture(join(out, 'downloads.json'), downloads.bytes, {
    url: ND_DOWNLOAD_LIST_URL,
    fetchedAt,
    contentType: 'application/json',
  });

  const codes = {
    header,
    years,
    downloads: listed,
    candidateKeys: Object.keys(candidates.items[0] ?? {}),
    offices: sorted(offices),
    transactionTypes: sorted(types),
    transactionCategories: sorted(categories),
    contributorTypes: sorted(contributorTypes),
    fixture: { year: file.year, downloadId: file.id },
  };
  await writeFixture(join(out, 'codes.json'), Buffer.from(`${JSON.stringify(codes, null, 2)}\n`), {
    url: ND_DOWNLOAD_LIST_URL,
    fetchedAt,
    contentType: 'application/json',
  });
  print('wrote 4 fixtures');
}

async function checkLinks(ctx: RunContext): Promise<void> {
  // The home page is the register's browser-mode entry: it is read as a document in the form
  // session, never with a plain request.
  const session = await openFormSession(ctx.fetcher as PipelineFetcher, ctx.log);
  try {
    const page = await session.readDocument({
      url: ND_HOME_PAGE,
      state: ND_STATE_CODE,
      maxBytes: 5_000_000,
    });
    print(`${String(page.status)} ${ND_HOME_PAGE}`);
  } finally {
    await session.close();
  }
  const downloads = await grid(ctx, ND_DOWNLOAD_LIST_URL);
  print(`${String(downloads.items.length)} files ${ND_DOWNLOAD_LIST_URL}`);
}

export async function runNdSosCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt >= 0 ? (rest[outAt + 1] ?? null) : null;
  if (mode !== 'check-links' && !(mode === 'fixtures' && out !== null)) {
    fail('usage: nd-sos-capture.ts fixtures --out <dir> | check-links');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("nd-sos-capture never uses the pipeline's home");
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
  process.exitCode = await runNdSosCapture(process.argv.slice(2));
}
